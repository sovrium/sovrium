/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac, generateKeyPairSync } from 'node:crypto'
import { request as playwrightRequest } from '@playwright/test'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import {
  CONSENT_STATEMENT,
  IRIS,
  KOFI,
  SEED_PASSWORD,
  apiAs,
  asStranger,
  listRecords,
  removeResponses,
  scaffoldFile,
  sendAsVolunteer,
  signIn,
  signatureOf,
  useSeededTemplate,
} from './northlight'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the survey template: accounts, roles and sign-in (area ACC)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-007)
 * Rows: docs/user-stories/template-apps/survey/stories.md, ACC-01 to ACC-03
 *
 * Every criterion asserts what the template does, and the regression replays them all. The app
 * boots with NORTHLIGHT_SSO_CERT set, the identity provider's certificate, and against the E2E AI
 * mock.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-063 — ACC-01 */
async function expectTwoRoles(url: string): Promise<void> {
  for (const [email, role] of [
    [IRIS, 'admin'],
    [KOFI, 'member'],
  ] as const) {
    const api = await apiAs(url, email)
    try {
      // No session answers a null body: read its user through a nullable session
      const session = (await (await api.get(`${url}/api/auth/get-session`)).json()) as {
        user?: { role?: string }
      } | null
      expect(session?.user?.role, email).toBe(role)
    } finally {
      await api.dispose()
    }
  }
  // The member reads the responses but cannot delete one
  const kofi = await apiAs(url, KOFI)
  try {
    const list = await kofi.get(`${url}/api/tables/research_survey_responses/records?limit=1`)
    expect(list.status()).toBe(200)
    const [first] = ((await list.json()) as { records: readonly { id: string | number }[] }).records
    const deleted = await kofi.delete(
      `${url}/api/tables/research_survey_responses/records/${first?.id}`
    )
    expect(deleted.status()).toBe(404)
  } finally {
    await kofi.dispose()
  }
}

/** APP-TEMPLATE-SURVEY-064 — ACC-02 */
async function expectTwoFactor(browser: Browser, url: string): Promise<void> {
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    // Kofi, a member, reaches his Account page from the sidebar's footer
    await signIn(page, url, KOFI)
    await page.goto(`${url}/research_survey_responses`)
    await page.getByRole('link', { name: 'Account', exact: true }).click()
    await expect(page).toHaveURL(`${url}/account`)
    const twoStep = page.getByRole('region', { name: 'Two-step sign-in' })
    await waitForIslandReady(page, '[aria-label="Two-step sign-in"] [data-island="auth-form"]')
    // He turns on two-step sign-in, confirming with his password
    await twoStep.getByLabel('Password').fill(SEED_PASSWORD)
    await twoStep.getByRole('button', { name: 'Turn on two-step sign-in' }).click()
    // And is shown the QR code for his authenticator app, and the key to type instead
    await expect(
      page.getByRole('img', { name: 'QR code for your authenticator app' })
    ).toBeVisible()
    await expect(page.getByTestId('totp-secret')).not.toBeEmpty()
  } finally {
    // Turned off again, so the other criteria sign him in with his password alone
    await page.request.post(`${url}/api/auth/two-factor/disable`, {
      data: { password: SEED_PASSWORD },
    })
    await context.close()
  }
}

/** The bytes a base32 authenticator key stands for. */
const base32Bytes = (key: string): Buffer => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = [...key.replace(/=+$/, '').toUpperCase()]
    .map((ch) => alphabet.indexOf(ch).toString(2).padStart(5, '0'))
    .join('')
  const bytes: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}

/** The six-digit code an authenticator app shows for `key` now (RFC 6238, 30 s, SHA-1). */
const totpNow = (key: string): string => {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)))
  const hash = createHmac('sha1', base32Bytes(key)).update(counter).digest()
  const offset = (hash[hash.length - 1] ?? 0) & 15
  return String((hash.readUInt32BE(offset) & 0x7f_ff_ff_ff) % 1_000_000).padStart(6, '0')
}

/** Sign in through the sign-in page's form, as a person does. */
async function signInOnThePage(page: Page, url: string, email: string): Promise<void> {
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).first().fill(email)
  await page
    .getByLabel(/password/i)
    .first()
    .fill(SEED_PASSWORD)
  await page
    .getByRole('button', { name: /^sign in$/i })
    .first()
    .click()
}

/** Turn Kofi's two-step sign-in off, signing in again with a code when it is on. */
async function turnTwoStepOff(url: string, key: string): Promise<void> {
  const api = await playwrightRequest.newContext({ baseURL: url })
  try {
    const signedIn = await api.post('/api/auth/sign-in/email', {
      data: { email: KOFI, password: SEED_PASSWORD },
    })
    if (key !== '' && JSON.stringify(await signedIn.json()).includes('twoFactorRedirect')) {
      await api.post('/api/auth/two-factor/verify-totp', { data: { code: totpNow(key) } })
    }
    await api.post('/api/auth/two-factor/disable', { data: { password: SEED_PASSWORD } })
  } finally {
    await api.dispose()
  }
}

/**
 * Turn two-step sign-in on for the account signed in on `page`, at /account, confirming it with the
 * first code, and return the key typed into the authenticator app and the ten recovery codes shown.
 */
async function turnTwoStepOn(
  page: Page,
  url: string
): Promise<{ readonly key: string; readonly codes: readonly string[] }> {
  await page.goto(`${url}/account`)
  await waitForIslandReady(page, '[aria-label="Two-step sign-in"] [data-island="auth-form"]')
  const twoStep = page.getByRole('region', { name: 'Two-step sign-in' })
  await twoStep.getByLabel('Password').fill(SEED_PASSWORD)
  await twoStep.getByRole('button', { name: 'Turn on two-step sign-in' }).click()
  const secret = page.getByTestId('totp-secret')
  await expect(secret).not.toBeEmpty()
  const key = (await secret.innerText()).trim()
  await page.getByLabel('Verification code').fill(totpNow(key))
  await page.getByRole('button', { name: 'Verify', exact: true }).click()
  // The recovery codes follow, shown once
  const recoveryCodes = page.getByLabel(/recovery codes/i)
  await expect(recoveryCodes).toBeVisible()
  const codes = (await recoveryCodes.getByRole('listitem').allInnerTexts()).map((c) => c.trim())
  expect(codes).toHaveLength(10)
  return { key, codes }
}

/** APP-TEMPLATE-SURVEY-099 — ACC-02 */
async function expectTwoStepRoundTrip(browser: Browser, url: string): Promise<void> {
  const context = await browser.newContext()
  const page = await context.newPage()
  const held: { key: string } = { key: '' }
  try {
    // Kofi turns two-step sign-in on at /account, and confirms it with the first code
    await signIn(page, url, KOFI)
    held.key = (await turnTwoStepOn(page, url)).key

    // He signs out, then back in: his password is no longer enough
    await page.context().clearCookies()
    await signInOnThePage(page, url, KOFI)
    await expect(page).toHaveURL(`${url}/two-step`)
    await expect(page.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toHaveCount(0)
    // The code from his authenticator app lets him in, on the Summary
    await waitForIslandReady(page, '[data-island="auth-form"]')
    await page.getByLabel('Verification code').fill(totpNow(held.key))
    await page.getByRole('button', { name: 'Verify', exact: true }).click()
    await expect(page).toHaveURL(`${url}/`)
    await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()
    // And the Account page now says two-step sign-in is on
    await page.goto(`${url}/account`)
    await expect(page.getByText('Two-step sign-in is on for your account.')).toBeVisible()
  } finally {
    // Turned off again, so the other criteria sign him in with his password alone
    await context.close()
    await turnTwoStepOff(url, held.key)
  }
}

/** Type a recovery code into the second step's Use a recovery code region, and send it. */
async function sendRecoveryCode(page: Page, code: string): Promise<void> {
  const recovery = page.getByRole('region', { name: 'Use a recovery code' })
  await waitForIslandReady(page, '[aria-label="Use a recovery code"] [data-island="auth-form"]')
  await recovery.getByLabel('Recovery code').fill(code)
  await recovery.getByRole('button', { name: 'Sign in with a recovery code', exact: true }).click()
}

/** APP-TEMPLATE-SURVEY-101 — ACC-02 */
async function expectRecoveryCodeSignIn(browser: Browser, url: string): Promise<void> {
  const context = await browser.newContext()
  const page = await context.newPage()
  const held: { key: string } = { key: '' }
  try {
    // Kofi turns two-step sign-in on and is given his ten recovery codes
    await signIn(page, url, KOFI)
    const enrolled = await turnTwoStepOn(page, url)
    held.key = enrolled.key
    const code = enrolled.codes[0] ?? ''

    // He loses his phone: signed out, his password takes him to the second step
    await page.context().clearCookies()
    await signInOnThePage(page, url, KOFI)
    await expect(page).toHaveURL(`${url}/two-step`)
    const recovery = page.getByRole('region', { name: 'Use a recovery code' })
    await expect(
      recovery.getByRole('heading', { level: 2, name: 'Lost your phone?' })
    ).toBeVisible()
    // One of his recovery codes lets him in, on the Summary
    await sendRecoveryCode(page, code)
    await expect(page).toHaveURL(`${url}/`)
    await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()

    // The same code does not let him in a second time
    await page.context().clearCookies()
    await signInOnThePage(page, url, KOFI)
    await expect(page).toHaveURL(`${url}/two-step`)
    await sendRecoveryCode(page, code)
    await expect(recovery.getByText('Invalid backup code')).toBeVisible()
    await expect(page).toHaveURL(`${url}/two-step`)
    await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toHaveCount(0)
  } finally {
    // Turned off again, so the other criteria sign him in with his password alone
    await context.close()
    await turnTwoStepOff(url, held.key)
  }
}

/** APP-TEMPLATE-SURVEY-100 — ACC-02 */
async function expectTwoStepLinkLeadsToSignIn(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (page) => {
    // A visitor opens the second step with no sign-in waiting for a code
    const opened = await page.goto(`${url}/two-step`)
    expect(opened?.status()).toBe(200)
    await waitForIslandReady(page, '[data-island="auth-form"]')
    // The link the engine draws back to signing in, as it reads on the screen
    const back = page.getByRole('link', { name: 'Back to sign in', exact: true })
    await expect(back).toBeVisible()
    await expect(back).toHaveAttribute('href', '/sign-in')
    // Followed, it reaches the template's own sign-in page, never the engine's /login
    const [answered] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === '/sign-in'),
      back.click(),
    ])
    expect(answered.status()).toBe(200)
    await expect(page).toHaveURL(`${url}/sign-in`)
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  })
}

/** APP-TEMPLATE-SURVEY-065 — ACC-03 */
async function expectSingleSignOn(browser: Browser, url: string): Promise<void> {
  // The scaffold names the variable the operator fills with the identity provider's certificate
  expect(await scaffoldFile('.env.example')).toContain('NORTHLIGHT_SSO_CERT=')
  await asStranger(browser, async (page) => {
    await page.goto(`${url}/sign-in`)
    await waitForIslandReady(page, '[data-island="auth-form"]')
    await expect(page.getByRole('button', { name: 'Sign in with SSO' })).toBeVisible()
  })
}

/** The seeded viewer: a stakeholder who reads the results and changes nothing. */
const LENA = 'lena.park@northlight.example'

/** APP-TEMPLATE-SURVEY-092 — ACC-01 */
async function expectViewerSeat(page: Page, url: string): Promise<void> {
  const lena = await apiAs(url, LENA)
  try {
    // A third role, viewer, for a stakeholder who reads
    const session = (await (await lena.get(`${url}/api/auth/get-session`)).json()) as {
      user?: { role?: string }
    } | null
    expect(session?.user?.role).toBe('viewer')
    // She reads the six responses and the panel
    expect(await listRecords(lena, url, 'research_survey_responses')).toHaveLength(6)
    const [panelist] = await listRecords(lena, url, 'panel')
    // But cannot change a panelist, which a member may: her edit answers 404
    const edited = await lena.patch(`${url}/api/tables/panel/records/${panelist?.id}`, {
      data: { fields: { notes: 'Seen by Lena.' } },
    })
    expect(edited.status()).toBe(404)
  } finally {
    await lena.dispose()
  }
  // And the Summary opens for her, a landing page she may read
  await signIn(page, url, LENA)
  const summary = await page.goto(`${url}/`)
  expect(summary?.status()).toBe(200)
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

/** The six tables of the template. */
const TABLES = [
  'research_survey_responses',
  'panel',
  'interviews',
  'researchers',
  'research_maturity_responses',
  'interview_check_in_responses',
] as const

/** The tables a viewer reads; the four others answer her as if they did not exist. */
const VIEWER_TABLES: ReadonlySet<string> = new Set(['research_survey_responses', 'panel'])

/** The answers that say who a respondent is: the research team reads them, a viewer never. */
const PERSONAL_ANSWERS = [
  'volunteer_name',
  'email',
  'company_street',
  'company_city',
  'company_country',
  'research_plan',
  'video_answer',
  'interview_consent',
] as const

/** Who a panelist is, and the interviewers' notes: the research team's alone. */
const PERSONAL_PANEL = ['name', 'email', 'notes'] as const

/** A fresh browser signed in as `email`, closed once `run` is done. */
async function asAccount(
  browser: Browser,
  url: string,
  email: string,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signIn(page, url, email)
    await run(page)
  } finally {
    await context.close()
  }
}

/** APP-TEMPLATE-SURVEY-093 — ACC-01 */
async function expectReadsByRole(browser: Browser, url: string): Promise<void> {
  // Lena, the viewer, reads two tables, the bookings and the three others answering her 404
  const lena = await apiAs(url, LENA)
  try {
    for (const table of TABLES) {
      const read = await lena.get(`${url}/api/tables/${table}/records?limit=100`)
      expect(read.status(), table).toBe(VIEWER_TABLES.has(table) ? 200 : 404)
    }
    // The responses' answers, never who gave them
    const responses = await listRecords(lena, url, 'research_survey_responses')
    expect(responses).toHaveLength(6)
    for (const field of PERSONAL_ANSWERS) {
      expect(
        responses.some((row) => field in row.fields),
        field
      ).toBe(false)
    }
    expect(responses.every((row) => typeof row.fields['role'] === 'string')).toBe(true)
    // Where each panelist stands, never who she is nor the notes
    const panel = await listRecords(lena, url, 'panel')
    expect(panel).toHaveLength(4)
    for (const field of PERSONAL_PANEL) {
      expect(
        panel.some((row) => field in row.fields),
        field
      ).toBe(false)
    }
    expect(panel.every((row) => typeof row.fields['status'] === 'string')).toBe(true)
  } finally {
    await lena.dispose()
  }
  // Kofi, a member, reads all six, who each respondent and panelist is and the notes included
  const kofi = await apiAs(url, KOFI)
  try {
    for (const table of TABLES) {
      const read = await kofi.get(`${url}/api/tables/${table}/records?limit=100`)
      expect(read.status(), table).toBe(200)
    }
    const panel = await listRecords(kofi, url, 'panel')
    for (const field of PERSONAL_PANEL) {
      expect(
        panel.some((row) => field in row.fields),
        field
      ).toBe(true)
    }
    const responses = await listRecords(kofi, url, 'research_survey_responses')
    expect(
      responses.some((row) => row.fields['email'] === 'maya.lindgren@harbourline.example')
    ).toBe(true)
  } finally {
    await kofi.dispose()
  }
  // A caller with no session reads none
  for (const table of TABLES) {
    const read = await fetch(`${url}/api/tables/${table}/records`)
    expect([401, 404], table).toContain(read.status)
  }
  // Her pages: the forms, the interviews calendar and the bookings are not hers, her sidebar
  // lists the three she reads, and the toolbar that searches, imports and adds is not drawn
  await asAccount(browser, url, LENA, async (page) => {
    for (const path of ['/all-forms', '/all-forms/answers', '/panel/calendar', '/interviews']) {
      expect((await page.goto(`${url}${path}`))?.status(), path).toBe(404)
    }
    await page.goto(`${url}/research_survey_responses`)
    await expect(page.getByRole('navigation').getByRole('link')).toHaveText([
      'Summary',
      'Responses',
      'Panelists',
    ])
    await expect(page.getByRole('heading', { level: 1, name: 'Responses' })).toBeVisible()
    await expect(page.getByRole('group', { name: 'Response controls' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New response' })).toHaveCount(0)
    // Her grid of the answers has no Email column
    const responses = page.locator('[data-component-type="data-table"]')
    await expect(responses.getByRole('columnheader', { name: 'Role' }).first()).toBeVisible()
    await expect(responses.getByRole('columnheader', { name: 'Email' })).toHaveCount(0)
    await expect(responses).not.toContainText('harbourline.example')
    await page.goto(`${url}/panel`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('group', { name: 'Panel controls' })).toHaveCount(0)
    // Her Panelists grid: where each stands, never who
    const panel = page.locator('[data-component-type="data-table"]')
    await expect(panel.getByRole('columnheader', { name: 'Status' }).first()).toBeVisible()
    for (const column of ['Email', 'Name', 'Notes']) {
      await expect(
        panel.getByRole('columnheader', { name: column, exact: true }),
        column
      ).toHaveCount(0)
    }
    await expect(panel).not.toContainText('Maya Lindgren')
  })
  // While Kofi's page carries that toolbar, and the Forms page takes him to the quiz answers
  await asAccount(browser, url, KOFI, async (page) => {
    await page.goto(`${url}/research_survey_responses`)
    await expect(page.getByRole('group', { name: 'Response controls' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New response' })).toBeVisible()
    await page.goto(`${url}/all-forms`)
    await page.getByRole('link', { name: 'Read the quiz answers', exact: true }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/all-forms/answers')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Quiz answers and check-ins' })
    ).toBeVisible()
    await expect(page.locator('[data-component-type="data-table"]')).toHaveCount(2)
  })
}

/** APP-TEMPLATE-SURVEY-098 — ACC-01 */
async function expectPromiseHeldByTheApi(browser: Browser, url: string): Promise<void> {
  const volunteer = {
    name: 'Kwame Asante',
    email: 'kwame.asante@harbourgate.example',
    pain: 'Our research plan dies in a slide deck nobody opens.',
    street: '3 Tin Whistle Walk',
    city: 'Leith',
    country: 'United Kingdom',
  }
  const iris = await apiAs(url, IRIS)
  try {
    // A volunteer, signed out, sends the survey with a research plan, a video and her signature
    await asStranger(browser, async (respondent) => {
      await sendAsVolunteer(respondent, url, volunteer, { files: true })
    })
    // The research team reads all eight answers that say who she is, stored by the public survey
    let id = ''
    await expect
      .poll(
        async () => {
          const row = (await listRecords(iris, url, 'research_survey_responses')).find(
            (r) => r.fields['biggest_pain'] === volunteer.pain
          )
          id = row === undefined ? '' : String(row.id)
          return id
        },
        { timeout: 20_000 }
      )
      .not.toBe('')
    const stored = (await listRecords(iris, url, 'research_survey_responses')).find(
      (r) => String(r.id) === id
    )
    expect(stored?.fields['volunteer_name']).toBe(volunteer.name)
    expect(stored?.fields['email']).toBe(volunteer.email)
    expect(stored?.fields['company_street']).toBe(volunteer.street)
    expect(stored?.fields['company_city']).toBe(volunteer.city)
    expect(stored?.fields['company_country']).toBe(volunteer.country)
    expect(stored?.fields['research_plan']).toBeTruthy()
    expect(stored?.fields['video_answer']).toBeTruthy()
    expect(
      signatureOf(stored?.fields['interview_consent']).statement,
      JSON.stringify(stored?.fields['interview_consent'])
    ).toBe(CONSENT_STATEMENT)
    // Lena, the viewer, reads that response's answers and none of the eight
    const lena = await apiAs(url, LENA)
    try {
      const seen = (await listRecords(lena, url, 'research_survey_responses')).find(
        (r) => String(r.id) === id
      )
      expect(seen?.fields['biggest_pain']).toBe(volunteer.pain)
      for (const field of PERSONAL_ANSWERS) {
        expect(Object.keys(seen?.fields ?? {}), field).not.toContain(field)
      }
      const one = await lena.get(`${url}/api/tables/research_survey_responses/records/${id}`)
      expect(one.status()).toBe(200)
      const body = await one.text()
      for (const value of [volunteer.name, volunteer.email, volunteer.street, CONSENT_STATEMENT]) {
        expect(body, value).not.toContain(value)
      }
    } finally {
      await lena.dispose()
    }
  } finally {
    await removeResponses(iris, url, volunteer.pain)
    await iris.dispose()
  }
}

/** The E2E AI mock: the Responses page draws its AI button only once a provider is set. */
const ai = new AiTestHelper()

/** The words that open the insights agent's prompt. */
const INSIGHTS_PROMPT = 'You are the research assistant of Northlight'

/** APP-TEMPLATE-SURVEY-094 — ACC-01 */
async function expectAgentByRole(browser: Browser, url: string): Promise<void> {
  // The agents listed to Kofi, a member, include insights and its prompt
  const kofi = await apiAs(url, KOFI)
  try {
    const listed = await kofi.get(`${url}/api/agents`)
    expect(listed.status()).toBe(200)
    const body = await listed.text()
    expect(body).toContain('"insights"')
    expect(body).toContain(INSIGHTS_PROMPT)
  } finally {
    await kofi.dispose()
  }
  // Those listed to Lena, the lowest role, name neither the agent nor its prompt
  const lena = await apiAs(url, LENA)
  try {
    const listed = await lena.get(`${url}/api/agents`)
    const body = await listed.text()
    expect(body).not.toContain('"insights"')
    expect(body).not.toContain(INSIGHTS_PROMPT)
  } finally {
    await lena.dispose()
  }
  // And the Responses page draws its Summarise the responses button for Kofi, not for Lena
  await asAccount(browser, url, KOFI, async (page) => {
    await page.goto(`${url}/research_survey_responses`)
    await expect(page.getByRole('button', { name: 'Summarise the responses' })).toBeVisible()
  })
  await asAccount(browser, url, LENA, async (page) => {
    await page.goto(`${url}/research_survey_responses`)
    await expect(page.getByRole('heading', { level: 1, name: 'Responses' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Summarise the responses' })).toHaveCount(0)
  })
}

/** The identity provider's signing certificate, as the operator pastes it into the environment. */
const idpCertificate = (): string => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return selfSignedCertificatePem(privateKey, publicKey, 'idp.northlight.example')
}

test.describe('US-TEMPLATE-SURVEY-007: Accounts, roles and sign-in', () => {
  // Booted with the identity provider's certificate, so the sign-in page offers single sign-on,
  // and against the E2E AI mock, so the Responses page draws its AI button to whom it may
  const app = useSeededTemplate(() => ({
    ...ai.getEnv(),
    NORTHLIGHT_SSO_CERT: idpCertificate(),
  }))

  test(
    'APP-TEMPLATE-SURVEY-063: ACC-01 · the team signs in as an admin and a member, the member reading the responses but deleting none',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the seeded accounts
      // WHEN: Iris and Kofi sign in, and Kofi tries to delete a response
      // THEN: an admin and a member, and the delete answers 404
      await expectTwoRoles(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-064: ACC-02 · a member turns on two-step sign-in himself, from the Account page his sidebar links, Turn on two-step sign-in with his password, and is shown the QR code for his authenticator app',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, whose auth declares two-factor sign-in and its Account page draws the enableTwoFactor form
      // WHEN: Kofi follows Account from his sidebar, types his password and presses Turn on two-step sign-in
      // THEN: the QR code for his authenticator app and its key on the screen
      await expectTwoFactor(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-099: ACC-02 · a member who turns on two-step sign-in at /account and confirms it with a code is asked for a code after his password at the next sign-in, on /two-step Enter your code, and reaches the Summary only with the code from his authenticator app',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, whose sign-in form sends a second step to /two-step and that page draws a verifyTwoFactor form
      // WHEN: Kofi turns two-step on at /account, verifies the first code, signs out and signs in again with his password
      // THEN: /two-step, Enter your code, then the Summary once he types the current code, and the Account page says it is on
      await expectTwoStepRoundTrip(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-101: ACC-02 · a member who lost his phone signs in with one of the ten recovery codes the Account page gave him, typed under Lost your phone? on /two-step and sent with Sign in with a recovery code, reaches the Summary, and the same code refused the second time with Invalid backup code',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, its /two-step page drawing a second verifyTwoFactor form for a recovery code in a Use a recovery code region
      // WHEN: Kofi turns two-step on at /account and keeps his recovery codes, signs out, signs in with his password and sends one recovery code, then does it again with the same code
      // THEN: the Summary the first time; the second time Invalid backup code in that region and still /two-step
      await expectRecoveryCodeSignIn(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-100: ACC-02 · the sign-in link Sovrium draws on the second step, Back to sign in on /two-step opened with no sign-in waiting, leads to the template sign-in page /sign-in and its Sign in heading, never to /login',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, its auth naming /sign-in as its sign-in page
      // WHEN: a visitor opens /two-step with no sign-in waiting and follows Back to sign in
      // THEN: /sign-in answers 200 with its Sign in heading, and the link never points at /login
      await expectTwoStepLinkLeadsToSignIn(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-092: ACC-01 · the template seeds a viewer, Lena Park, who signs in to the Summary and reads the responses and the panel but whose edit of a panelist answers 404',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose auth declares a viewer role and its seed the account lena.park@northlight.example
      // WHEN: Lena signs in, lists the responses and the panel, and edits a panelist
      // THEN: role viewer, six responses, the edit answered 404, and the Summary as her landing
      await expectViewerSeat(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-065: ACC-03 · the template offers single sign-on on its sign-in page, a Sign in with SSO button, once the operator gives the identity provider certificate in NORTHLIGHT_SSO_CERT, named in its .env.example',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, its auth declaring a SAML provider whose certificate is read from the environment, booted with NORTHLIGHT_SSO_CERT set
      // WHEN: the scaffold's .env.example is read, and a visitor opens the sign-in page
      // THEN: the variable named, and Sign in with SSO
      await expectSingleSignOn(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-093: ACC-01 · each role reads its own share: the viewer Lena Park the answers and where each panelist stands but never who gave or is them, the bookings and three other tables 404, the forms, quiz answers, interviews and bookings pages 404, three pages in her sidebar and no toolbar; the member Kofi Mensah all six tables, names, emails and notes included, and the quiz answers and check-ins from the Forms page; a caller with no session none',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the seeded template, its field rules keeping who a respondent or panelist is to the admin and the member, its viewer, its member and a caller with no session
      // WHEN: each lists the six tables, Lena opens the forms, quiz answers, interviews and bookings pages, the Responses and the Panelists, and Kofi follows Read the quiz answers on the Forms page
      // THEN: Lena 200 on the responses and the panel without the eight personal answers, the names, the emails or the notes, 404 on the other four and on those four pages, three links, no toolbar and no Email column; Kofi 200 on all six with them, and Quiz answers and check-ins with its two grids; no session refused
      await expectReadsByRole(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-098: ACC-01 · the survey keeps the study page promise: a volunteer signed out stores her name, email, company address, research plan, video and signed consent, which the admin reads and the viewer Lena Park never does, her answers read without them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey's personal answers ruled read by the admin and the member and written by anyone
      // WHEN: a signed-out volunteer sends the survey in her browser with every one of them, then Iris and Lena read her response
      // THEN: Iris reads all eight as given, and Lena's answer for that response, listed or alone, holds none of them
      await expectPromiseHeldByTheApi(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-094: ACC-01 · the insights agent is listed with its prompt to a member and never to the viewer, whose Responses page draws no Summarise the responses button',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the insights agent, which only the admin and the member may run
      // WHEN: Kofi and Lena list the agents, and each opens the Responses
      // THEN: insights and its prompt listed to Kofi only, and the button drawn for him and not for her
      await expectAgentByRole(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-ACC-REGRESSION: the team signs in with the roles the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SURVEY-098: the promise held by the API', async () => {
        await expectPromiseHeldByTheApi(browser, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-064: two-factor sign-in', async () => {
        await expectTwoFactor(browser, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-099: the two-step round trip', async () => {
        await expectTwoStepRoundTrip(browser, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-101: a recovery code in place of the phone', async () => {
        await expectRecoveryCodeSignIn(browser, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-100: the second step leads back to /sign-in', async () => {
        await expectTwoStepLinkLeadsToSignIn(browser, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-063: two roles', async () => {
        await expectTwoRoles(app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-092: the viewer seat', async () => {
        await expectViewerSeat(page, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-065: single sign-on', async () => {
        await expectSingleSignOn(browser, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-093: reads by role', async () => {
        await expectReadsByRole(browser, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-094: the agent by role', async () => {
        await expectAgentByRole(browser, app.url())
      })
    }
  )
})
