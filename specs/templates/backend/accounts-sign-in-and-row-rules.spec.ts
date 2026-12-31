/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import { OAuthTestHelper, generatePkcePair } from '@/specs/fixtures/oauth'
import { createLocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import { createLocalSamlIdp } from '@/specs/fixtures/sso-saml-idp'
import {
  INES,
  MARTA,
  PRIYA,
  SAM,
  SEED_PASSWORD,
  anonymousClient,
  freePort,
  gridRows,
  keyClientAs,
  listRecords,
  recordBy,
  scaffoldNotes,
  scaffoldTemplate,
  sessionAs,
  signInPage,
  startEditedTemplate,
  startReceiver,
  totpNow,
  useEditedTemplate,
  useSeededTemplate,
} from './wrenfield'
import type { OperatorEdit } from './wrenfield'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the backend template: accounts, sign-in and row rules (area ACC)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-008)
 * Rows: docs/user-stories/template-apps/backend/stories.md, ACC-01 to ACC-19
 *
 * Each criterion asserts what the template does today, and the regression folds
 * it; the one criterion of a host row stays `test.fixme`, out of the regression.
 */

async function authYaml(): Promise<string> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    return await readFile(join(scaffold.dir, 'config', 'auth.yaml'), 'utf8')
  } finally {
    await scaffold.cleanup()
  }
}

/**
 * The outside services this file's copy is booted with: the Mailpit the harness
 * runs (the operator's SMTP), a JSON SMS gateway, the team's OpenID Connect
 * provider and the client company's SAML identity provider, all local.
 */
const mailpit = new MailpitHelper()
const sms: { gateway?: Awaited<ReturnType<typeof startReceiver>> } = {}
const oidc: { provider?: Awaited<ReturnType<typeof createLocalOidcProvider>> } = {}
const saml: { idp?: Awaited<ReturnType<typeof createLocalSamlIdp>> } = {}
const boot: { port: number } = { port: 0 }

test.beforeAll(async () => {
  sms.gateway = await startReceiver()
  oidc.provider = await createLocalOidcProvider()
  saml.idp = await createLocalSamlIdp()
  boot.port = await freePort()
})

test.afterAll(async () => {
  await sms.gateway?.close()
  await oidc.provider?.close()
  await saml.idp?.close()
})

/** The variables the template names in its `.env.example`, set to the local stand-ins. */
const outsideServices = (): Record<string, string> => ({
  ...mailpit.getSmtpEnv('accounts@wrenfield.example', { fromName: 'Wrenfield' }),
  BASE_URL: `http://127.0.0.1:${boot.port}`,
  SMS_GATEWAY_URL: `${sms.gateway?.url ?? ''}/sms`,
  SMS_ALLOWED_COUNTRY_CODES: '44',
  GITHUB_CLIENT_ID: 'wrenfield-spec-github-client',
  GITHUB_CLIENT_SECRET: 'wrenfield-spec-github-secret',
  WRENFIELD_OIDC_CLIENT_ID: oidc.provider?.clientId ?? '',
  WRENFIELD_OIDC_CLIENT_SECRET: oidc.provider?.clientSecret ?? '',
  AUTH0_CLIENT_ID: oidc.provider?.clientId ?? '',
  AUTH0_CLIENT_SECRET: oidc.provider?.clientSecret ?? '',
  CLIENT_SAML_ENTITY_ID: saml.idp?.entityId ?? '',
  CLIENT_SAML_CERT: saml.idp?.certificate ?? '',
  SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
})

/**
 * The mails sent to `to` since `since`, newest first, read in full. Mailpit is
 * one mailbox every worker's server writes to, and the seeded addresses are
 * the same on every copy, so a criterion also checks what the mail says.
 */
async function mailsTo(to: string, since: number) {
  const listed = (await mailpit.getAllEmails())
    .filter((e) => e.To[0]?.Address === to && new Date(e.Created).getTime() >= since - 1000)
    .toSorted((a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime())
  return Promise.all(listed.map((e) => mailpit.getEmailById(e.ID)))
}

/** The newest mail to `to` since `since` that carries this server's address. */
async function mailFromServer(url: string, to: string, since: number) {
  const port = `:${new URL(url).port}`
  const found: { mail?: Awaited<ReturnType<typeof mailsTo>>[number] } = {}
  await expect
    .poll(
      async () => {
        found.mail = (await mailsTo(to, since)).find((m) => `${m.HTML}${m.Text}`.includes(port))
        return found.mail !== undefined
      },
      { timeout: 20_000 }
    )
    .toBe(true)
  if (found.mail === undefined) throw new Error(`no mail to ${to} from ${url}`)
  return found.mail
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-037 — ACC-01 */
async function expectOpenSignUp(page: Page, url: string): Promise<void> {
  await expectResetFromTheSignInPage(page, url)

  const email = `walker.${randomUUID().slice(0, 8)}@wrenfield.example`
  const password = 'Walker-Password-2026'
  const visitor = await request.newContext({ baseURL: url })
  try {
    // Anyone opens an account, then signs in from another browser
    expect(
      (
        await visitor.post('/api/auth/sign-up/email', { data: { email, password, name: 'Walker' } })
      ).ok()
    ).toBe(true)
    const browser = await request.newContext({ baseURL: url })
    try {
      expect(
        (await browser.post('/api/auth/sign-in/email', { data: { email, password } })).ok()
      ).toBe(true)
      // and, signed in there, asks to reset the password and to change the email
      const reset = await browser.post('/api/auth/request-password-reset', {
        data: { email, redirectTo: '/' },
      })
      expect(reset.status()).toBe(200)
      const changed = await browser.post('/api/auth/change-email', {
        data: { newEmail: `moved.${email}` },
      })
      expect(changed.status()).toBe(200)
    } finally {
      await browser.dispose()
    }
    // A password shorter than eight is refused
    const short = await visitor.post('/api/auth/sign-up/email', {
      data: { email: `short.${email}`, password: 'abc123', name: 'Short' },
    })
    expect(short.ok()).toBe(false)
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-037 — ACC-01, the web path: a forgotten password from the sign-in page */
async function expectResetFromTheSignInPage(page: Page, url: string): Promise<void> {
  const email = `rowan.${randomUUID().slice(0, 8)}@wrenfield.example`
  const visitor = await anonymousClient(url)
  try {
    expect(
      (
        await visitor.post('/api/auth/sign-up/email', {
          data: { email, password: 'Rowan-Password-2026', name: 'Rowan' },
        })
      ).ok()
    ).toBe(true)
  } finally {
    await visitor.dispose()
  }
  await page.context().clearCookies()
  // The sign-in page links the forgotten password to its own page
  await page.goto(`${url}/login`)
  await page.getByRole('link', { name: 'Forgot your password?' }).click()
  await expect(page).toHaveURL(/\/reset-password$/u)
  const asked = Date.now()
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Email me a reset link' }).click()
  // The mail's link opens the page that sets the new password
  const mail = await mailFromServer(url, email, asked)
  const link = /https?:\/\/\S+reset-password\S*/u.exec(mail.Text)?.[0]
  expect(link).toBeDefined()
  await page.goto(String(link))
  await expect(page).toHaveURL(/\/reset-password\/new\?.*token=/u)
  await page.getByLabel('Password').fill('Rowan-New-Password-2026')
  await page.getByRole('button', { name: 'Save the new password' }).click()
  await expect(page).toHaveURL(/\/login/u)
  // The new password signs in, the old one no longer does
  const browser = await anonymousClient(url)
  try {
    expect(
      (
        await browser.post('/api/auth/sign-in/email', {
          data: { email, password: 'Rowan-Password-2026' },
        })
      ).ok()
    ).toBe(false)
    expect(
      (
        await browser.post('/api/auth/sign-in/email', {
          data: { email, password: 'Rowan-New-Password-2026' },
        })
      ).ok()
    ).toBe(true)
  } finally {
    await browser.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-038 — ACC-11 */
async function expectRowRules(page: Page, url: string): Promise<void> {
  const [sam, priya, marta] = [
    await keyClientAs(url, SAM),
    await keyClientAs(url, PRIYA),
    await keyClientAs(url, MARTA),
  ]
  try {
    // Priya's own note stays hers; the team note is read by Sam, written only by her
    const own = await recordBy(priya, 'notes', ['title', 'Sample bags are running low'])
    expect((await sam.get(`/api/tables/notes/records/${own.id}`)).status()).toBe(404)
    const shared = await recordBy(priya, 'notes', ['title', 'Purple loosestrife along the bank'])
    expect((await sam.get(`/api/tables/notes/records/${shared.id}`)).status()).toBe(200)
    expect(
      (
        await sam.patch(`/api/tables/notes/records/${shared.id}`, {
          data: { fields: { title: 'Edited by Sam' } },
        })
      ).status()
    ).toBe(404)
    expect(await listRecords(sam, 'notes')).toHaveLength(4)

    // The owner is the session's: Sam is told he may not write it
    const permissions = await sam.get('/api/tables/notes/permissions')
    expect(permissions.status()).toBe(200)
    const { fields } = (await permissions.json()) as {
      fields: Readonly<Record<string, { read: boolean; write: boolean }>>
    }
    expect(fields['owner']?.write).toBe(false)
    // and handing his own note to Priya is refused, the owner left as it was
    const priyaId = (
      (await (await sessionAs(url, PRIYA)).get('/api/auth/get-session').then((r) => r.json())) as {
        user: { id: string }
      }
    ).user.id
    const created = await sam.post('/api/tables/notes/records', {
      data: { fields: { title: 'Gauge 4 reads 31 cm', body: 'Taken after the morning rain.' } },
    })
    expect(created.status()).toBe(201)
    const mine = (await created.json()) as { id: string | number }
    try {
      const ownerBefore = JSON.stringify(
        (
          (await (await sam.get(`/api/tables/notes/records/${mine.id}`)).json()) as {
            fields: Readonly<Record<string, unknown>>
          }
        ).fields['owner']
      )
      expect(ownerBefore).not.toContain(priyaId)
      // He edits his own note's title, but not its owner
      expect(
        (
          await sam.patch(`/api/tables/notes/records/${mine.id}`, {
            data: { fields: { title: 'Gauge 4 reads 32 cm' } },
          })
        ).status()
      ).toBe(200)
      expect(
        (
          await sam.patch(`/api/tables/notes/records/${mine.id}`, {
            data: { fields: { owner: priyaId } },
          })
        ).status()
      ).toBe(404)
      const after = (await (await sam.get(`/api/tables/notes/records/${mine.id}`)).json()) as {
        fields: Readonly<Record<string, unknown>>
      }
      expect(JSON.stringify(after.fields['owner'])).toBe(ownerBefore)
    } finally {
      await sam.delete(`/api/tables/notes/records/${mine.id}`)
    }

    // The reviewer reads every team, so the notes she reads name theirs
    const { records } = (await (
      await marta.get('/api/tables/notes/records?limit=100&expand=team')
    ).json()) as {
      records: readonly {
        fields: Readonly<Record<string, unknown>>
        _expanded?: { team?: { fields?: Readonly<Record<string, unknown>> } | null }
      }[]
    }
    const culvert = records.find(
      (r) => r.fields['title'] === 'Culvert under the north track is half blocked'
    )
    expect(culvert?._expanded?.team?.fields?.['name']).toBe('River survey')
    // and only the admin forms teams and keeps their members
    expect(
      (
        await sam.post('/api/tables/teams/records', { data: { fields: { name: 'Night walk' } } })
      ).status()
    ).toBe(404)
    const river = await recordBy(sam, 'teams', ['name', 'River survey'])
    expect(
      (
        await sam.patch(`/api/tables/teams/records/${river.id}`, {
          data: { fields: { name: 'Sam survey' } },
        })
      ).status()
    ).toBe(404)
    expect((await recordBy(priya, 'teams', ['name', 'River survey'])).id).toBe(river.id)
  } finally {
    await sam.dispose()
    await priya.dispose()
    await marta.dispose()
  }

  // The New note sheet offers no Owner field, so no list of the app's accounts
  await signInPage(page, url, SAM)
  await page.goto(`${url}/notes?record=new&drawer=notes-record`)
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByLabel('Title')).toBeVisible()
  await expect(sheet.getByLabel('Owner')).toHaveCount(0)
  await expect(sheet.getByText(INES)).toHaveCount(0)
  // The admin, who hands notes over, is offered the field
  await signInPage(page, url, INES)
  await page.goto(`${url}/notes?record=new&drawer=notes-record`)
  await expect(page.getByRole('dialog').getByLabel('Owner')).toBeVisible()

  // A guest, the lowest role, is offered no Owner field either, nor anyone's name
  await page.context().clearCookies()
  expect((await page.request.post(`${url}/api/auth/sign-in/anonymous`)).status()).toBe(200)
  const guest = (
    (await (await page.request.get(`${url}/api/auth/get-session`)).json()) as {
      user: { id: string; isAnonymous?: boolean }
    }
  ).user
  expect(guest.isAnonymous).toBe(true)
  await page.goto(`${url}/notes?record=new&drawer=notes-record`)
  const guestSheet = page.getByRole('dialog')
  await expect(guestSheet.getByLabel('Title')).toBeVisible()
  await expect(guestSheet.getByLabel('Owner')).toHaveCount(0)
  for (const name of ['Ines Moreau', 'Marta Lind', 'Priya Nair', 'Sam Okafor']) {
    await expect(guestSheet.getByText(name)).toHaveCount(0)
  }
  // and the note she saves from the sheet lands in the grid as hers
  await guestSheet.getByLabel('Title').fill('Heron on the weir at dawn')
  await guestSheet.getByRole('button', { name: 'Save' }).click()
  await expect(gridRows(page).filter({ hasText: 'Heron on the weir at dawn' })).toHaveCount(1)
  const { records: guestNotes } = (await (
    await page.request.get(`${url}/api/tables/notes/records?limit=100`)
  ).json()) as { records: readonly { id: string | number; fields: Record<string, unknown> }[] }
  const heron = guestNotes.find((n) => n.fields['title'] === 'Heron on the weir at dawn')
  expect(JSON.stringify(heron?.fields['owner'])).toContain(guest.id)
  await page.request.delete(`${url}/api/tables/notes/records/${String(heron?.id)}`)
}

/** APP-TEMPLATE-BACKEND-039 — ACC-13 */
async function expectApiKeys(url: string): Promise<void> {
  // A key minted on a session reads as its owner, with no cookie
  const sam = await keyClientAs(url, SAM)
  const visitor = await anonymousClient(url)
  try {
    expect((await sam.get('/api/tables/notes/records')).status()).toBe(200)
    expect((await visitor.get('/api/tables/notes/records')).status()).toBe(401)
    const bogus = await visitor.get('/api/tables/notes/records', {
      headers: { 'x-api-key': 'not-a-key-of-this-app' },
    })
    expect(bogus.status()).toBe(401)
  } finally {
    await sam.dispose()
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-040 — ACC-19 */
async function expectUsersListed(page: Page, url: string): Promise<void> {
  const { cookies } = await (await sessionAs(url, INES)).storageState()
  await page.context().addCookies(cookies)
  await page.goto(`${url}/_admin/users`)
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
  for (const email of [INES, SAM, PRIYA]) {
    await expect(page.getByText(email).first()).toBeVisible()
  }
  // A member is kept out of the list
  expect((await (await sessionAs(url, SAM)).get('/api/admin/users')).status()).toBe(404)
}

/** APP-TEMPLATE-BACKEND-041 — ACC-02 */
async function expectLinkAndCodeByEmail(page: Page, url: string): Promise<void> {
  const visitor = await anonymousClient(url)
  try {
    // A sign-in link is mailed to Sam, and following it signs him in
    const asked = Date.now()
    expect(
      (
        await visitor.post('/api/auth/sign-in/magic-link', {
          data: { email: SAM, callbackURL: '/notes' },
        })
      ).status()
    ).toBe(200)
    const linkMail = await mailFromServer(url, SAM, asked)
    // The template writes the mail as text, the link on its own
    const link = /https?:\/\/\S+magic-link\/verify\S*/u.exec(linkMail.Text)?.[0]
    expect(link).toBeDefined()
    await page.goto(String(link))
    expect((await (await page.request.get(`${url}/api/auth/get-session`)).json()).user.email).toBe(
      SAM
    )
    // A six-digit sign-in code is mailed too, and signs Priya in
    const codeAsked = Date.now()
    expect(
      (
        await visitor.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: PRIYA, type: 'sign-in' },
        })
      ).status()
    ).toBe(200)
    // Another copy may have mailed Priya a code too: the one this server sent signs her in
    await expect
      .poll(
        async () => {
          for (const mail of await mailsTo(PRIYA, codeAsked)) {
            const code = /\b(\d{6})\b/u.exec(mail.Text)?.[1]
            if (code === undefined) continue
            const signedIn = await visitor.post('/api/auth/sign-in/email-otp', {
              data: { email: PRIYA, otp: code },
            })
            if (signedIn.status() === 200) return 200
          }
          return 0
        },
        { timeout: 20_000 }
      )
      .toBe(200)
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-042 — ACC-04 */
async function expectGitHubButton(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/login`)
  // The variables are set, so the sign-in page offers GitHub, and asking for it leaves for github.com
  const github = page.getByRole('button', { name: 'Continue with GitHub' })
  await expect(github).toBeVisible()
  const started = await (
    await anonymousClient(url)
  ).post('/api/auth/sign-in/social', {
    data: { provider: 'github', callbackURL: '/notes' },
  })
  expect(started.status()).toBe(200)
  expect(String(((await started.json()) as { url?: string }).url)).toMatch(
    /^https:\/\/github\.com\/login\/oauth\/authorize\?/u
  )
}

/** APP-TEMPLATE-BACKEND-043 — ACC-07 */
async function expectAuth0Button(page: Page, url: string): Promise<void> {
  // A second OpenID Connect provider, labelled for a team that keeps its people in Auth0
  await page.goto(`${url}/login`)
  await expect(page.getByRole('button', { name: 'Continue with Auth0' })).toBeVisible()
  expect(await authYaml()).toMatch(
    /id:\s*auth0[\s\S]*?issuer:\s*https:\/\/your-tenant\.eu\.auth0\.com\/[\s\S]*?clientId:\s*\$env\.AUTH0_CLIENT_ID/u
  )
}

/** APP-TEMPLATE-BACKEND-044 — ACC-08 */
async function expectCompanySsoSignsIn(page: Page, url: string): Promise<void> {
  // The team's own OpenID Connect provider signs a new person in from the sign-in page
  oidc.provider?.signInAs({
    sub: 'fb-oidc-7',
    email: 'rhea.oduya@wrenfield.example',
    name: 'Rhea Oduya',
    email_verified: true,
  })
  await page.context().clearCookies()
  await page.goto(`${url}/login`)
  await page.getByRole('button', { name: 'Continue with Wrenfield SSO' }).click()
  await page.waitForURL(`${url}/notes`)
  const session = (await (await page.request.get(`${url}/api/auth/get-session`)).json()) as {
    user?: { email?: string }
  } | null
  expect(session?.user?.email).toBe('rhea.oduya@wrenfield.example')
}

/** APP-TEMPLATE-BACKEND-045 — ACC-09 */
async function expectTwoStepFromAccountPage(page: Page, url: string): Promise<void> {
  // The code page opened with no sign-in waiting sends the visitor back to the
  // template's own sign-in page, through the link the engine draws there
  await page.context().clearCookies()
  await page.goto(`${url}/two-step`)
  await page.getByRole('link', { name: 'Back to sign in' }).click()
  await expect(page).toHaveURL(`${url}/login`)
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in to Wrenfield' })).toBeVisible()
  expect((await page.request.get(`${url}/login`)).status()).toBe(200)
  await signInPage(page, url, PRIYA)
  await page.goto(`${url}/account`)
  // Priya turns on two-step sign-in herself, from her own account page
  await page.getByLabel('Password').fill(SEED_PASSWORD)
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click()
  const setupKey = (await page.getByTestId('totp-secret').innerText()).replace(/\s+/gu, '')
  await page.getByLabel('Verification code').fill(totpNow(setupKey))
  await page.getByRole('button', { name: 'Verify' }).click()
  // Her recovery codes are shown once, until she says she has saved them
  await expect(page.getByText(/Keep these codes somewhere safe/u)).toBeVisible()
  await page.getByRole('checkbox', { name: 'I have saved these codes' }).check()
  await page.getByRole('button', { name: 'Done' }).click()
  try {
    // Her next password sign-in waits for a code from the app
    const fresh = await anonymousClient(url)
    const signIn = await fresh.post('/api/auth/sign-in/email', {
      data: { email: PRIYA, password: SEED_PASSWORD },
    })
    expect(JSON.stringify(await signIn.json())).toContain('twoFactorRedirect')
    await fresh.dispose()
  } finally {
    await page.request.post(`${url}/api/auth/two-factor/disable`, {
      data: { password: SEED_PASSWORD },
    })
  }
}

/** APP-TEMPLATE-BACKEND-046 — ACC-10 */
async function expectClientCompanySaml(page: Page, url: string): Promise<void> {
  // The service-provider metadata names this app, for the client company's identity provider
  const metadata = await fetch(`${url}/api/auth/sso/saml2/sp/metadata?providerId=client-company`)
  expect(metadata.status).toBe(200)
  expect(await metadata.text()).toContain('EntityDescriptor')
  // And the sign-in page offers it
  await page.goto(`${url}/login`)
  await expect(page.getByRole('button', { name: 'Sign in with your company' })).toBeVisible()
}

/** APP-TEMPLATE-BACKEND-047 — ACC-12 */
async function expectSigningKeysPublished(url: string): Promise<void> {
  // Another service reads the public keys that sign the app's tokens, signed out
  const visitor = await anonymousClient(url)
  try {
    // The discovery document names where the keys are published
    const discovery = (await (await visitor.get('/.well-known/openid-configuration')).json()) as {
      jwks_uri?: string
    }
    const jwks = new URL(String(discovery.jwks_uri))
    const response = await visitor.get(`${jwks.pathname}${jwks.search}`)
    expect(response.status()).toBe(200)
    const { keys } = (await response.json()) as { keys: readonly { kid?: string; kty?: string }[] }
    expect(keys.length).toBeGreaterThanOrEqual(1)
    expect(keys[0]?.kty).toBeTruthy()
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-048 — ACC-14 */
async function expectWrenfieldMail(url: string): Promise<void> {
  const visitor = await anonymousClient(url)
  try {
    const asked = Date.now()
    await visitor.post('/api/auth/request-password-reset', {
      data: { email: SAM, redirectTo: '/reset-password' },
    })
    const mail = await mailFromServer(url, SAM, asked)
    // The template's own words, sent from the operator's server in Wrenfield's name
    expect(mail.Subject).toBe('Reset your Wrenfield password')
    expect(mail.From.Name).toBe('Wrenfield')
    expect(mail.Text).toContain('the phone you survey with')
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-049 — ACC-17 */
async function expectIdentityProviderPublished(url: string): Promise<void> {
  // Another app finds the sign-in, token and keys endpoints in the discovery document
  const visitor = await anonymousClient(url)
  try {
    const response = await visitor.get('/.well-known/openid-configuration')
    expect(response.status()).toBe(200)
    const discovery = (await response.json()) as Record<string, unknown>
    expect(String(discovery['authorization_endpoint'])).toContain('/api/auth/oauth2/authorize')
    expect(String(discovery['token_endpoint'])).toContain('/api/auth/oauth2/token')
    expect(discovery['jwks_uri']).toBeTruthy()
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-050 — ACC-18 */
async function expectFrameworkHelpersExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/Next\.js|SvelteKit|Remix/)
}

/** APP-TEMPLATE-BACKEND-083 — ACC-15 */
async function expectSessionLimitsAndBreachNote(url: string): Promise<void> {
  const email = `rowan.${randomUUID().slice(0, 8)}@wrenfield.example`
  const password = 'Rowan-Field-Notes-2026'
  const laptop = await request.newContext({ baseURL: url })
  const phone = await request.newContext({ baseURL: url })
  try {
    // Rowan opens an account, then signs in on his laptop
    const signedUp = await laptop.post('/api/auth/sign-up/email', {
      data: { email, password, name: 'Rowan' },
    })
    expect(signedUp.ok()).toBe(true)
    const onLaptop = await laptop.post('/api/auth/sign-in/email', { data: { email, password } })
    expect(onLaptop.status()).toBe(200)
    // Signing in on his phone ends the laptop's session: one session per account
    const onPhone = await phone.post('/api/auth/sign-in/email', { data: { email, password } })
    expect(onPhone.status()).toBe(200)
    expect(await (await laptop.get('/api/auth/get-session')).json()).toBeNull()
    const current = (await (await phone.get('/api/auth/get-session')).json()) as {
      readonly user?: { readonly email?: string }
    } | null
    expect(current?.user?.email).toBe(email)
  } finally {
    await laptop.dispose()
    await phone.dispose()
  }
  // A session left unused for 30 minutes ends, and the notes say how to refuse breached passwords
  expect(await authYaml()).toMatch(/idleTimeout:\s*30m/)
  expect((await scaffoldNotes()).template).toContain('SOVRIUM_BREACHED_PASSWORDS_FILE')
}

/** APP-TEMPLATE-BACKEND-084 — ACC-05 */
async function expectGuestKeepsNotesOnSignUp(url: string): Promise<void> {
  const visitor = await anonymousClient(url)
  const email = `wren.${randomUUID().slice(0, 8)}@wrenfield.example`
  try {
    // A visitor tries Wrenfield as a guest, with no address and no password
    const guest = await visitor.post('/api/auth/sign-in/anonymous')
    expect(guest.status()).toBe(200)
    const asGuest = (await (await visitor.get('/api/auth/get-session')).json()) as {
      readonly user?: { readonly id: string; readonly isAnonymous?: boolean }
    } | null
    expect(asGuest?.user?.isAnonymous).toBe(true)
    // She writes a note as a guest
    const written = await visitor.post('/api/tables/notes/records', {
      data: { fields: { title: 'Kingfisher at the weir', body: 'Seen at dawn, twice.' } },
    })
    expect(written.ok()).toBe(true)
    // Signing up from the guest session keeps the same account
    const signedUp = await visitor.post('/api/auth/sign-up/email', {
      data: { email, password: 'Wren-Field-Notes-2026', name: 'Wren' },
    })
    expect(signedUp.status()).toBe(200)
    const asMember = (await (await visitor.get('/api/auth/get-session')).json()) as {
      readonly user?: { readonly id: string; readonly isAnonymous?: boolean }
    } | null
    expect(asMember?.user?.id).toBe(asGuest?.user?.id)
    expect(asMember?.user?.isAnonymous).toBe(false)
    // And the note she wrote as a guest is still hers
    const note = await recordBy(visitor, 'notes', ['title', 'Kingfisher at the weir'])
    expect(JSON.stringify(note.fields['owner'])).toContain(String(asGuest?.user?.id))
    await visitor.delete(`/api/tables/notes/records/${note.id}`)
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-085 — ACC-03 */
async function expectPhoneCodeSignsIn(url: string): Promise<void> {
  const phone = await anonymousClient(url)
  try {
    // A surveyor with no address asks a code for her number, which the gateway texts
    const number = '+447700900123'
    const before = (sms.gateway?.received ?? []).length
    const texts = () => (sms.gateway?.received ?? []).slice(before).join('\n')
    expect(
      (
        await phone.post('/api/auth/phone-number/send-otp', { data: { phoneNumber: number } })
      ).status()
    ).toBe(200)
    await expect.poll(texts, { timeout: 15_000 }).toMatch(/\b\d{6}\b/u)
    const code = /\b(\d{6})\b/u.exec(texts())?.[1]
    // The code signs her in, with a new member account
    const verified = await phone.post('/api/auth/phone-number/verify', {
      data: { phoneNumber: number, code },
    })
    expect(verified.status()).toBe(200)
    expect(
      ((await (await phone.get('/api/auth/get-session')).json()) as { user?: { role?: string } })
        .user?.role
    ).toBe('member')
    // A number outside the calling codes the instance texts is refused, and nothing is sent
    const abroad = await phone.post('/api/auth/phone-number/send-otp', {
      data: { phoneNumber: '+33639985678' },
    })
    expect(abroad.status()).toBe(400)
    expect(texts()).not.toContain('33639985678')
  } finally {
    await phone.dispose()
  }
  // And the scaffold names the gateway and the calling codes
  const { env } = await scaffoldNotes()
  expect(env).toMatch(/^#?\s*SMS_GATEWAY_URL=/mu)
  expect(env).toMatch(/^#?\s*SMS_ALLOWED_COUNTRY_CODES=/mu)
}

/** APP-TEMPLATE-BACKEND-093 — ACC-06 */
async function expectWalletNonce(url: string): Promise<void> {
  // With BASE_URL naming this app, the wallet route prepares a single-use nonce
  const visitor = await anonymousClient(url)
  try {
    const first = await visitor.post('/api/auth/wallet/nonce', { data: { chain: 'ethereum' } })
    expect(first.status()).toBe(200)
    const second = await visitor.post('/api/auth/wallet/nonce', { data: { chain: 'solana' } })
    expect(second.status()).toBe(200)
    expect(JSON.stringify(await first.json())).not.toBe(JSON.stringify(await second.json()))
  } finally {
    await visitor.dispose()
  }
  // And the scaffold names BASE_URL, which wallet sign-in needs outside a dev session
  expect((await scaffoldNotes()).env).toMatch(/^#?\s*BASE_URL=/mu)
}

/** APP-TEMPLATE-BACKEND-100 — ACC-13 */
async function expectKeyFromAccountPage(page: Page, url: string): Promise<void> {
  // A fresh browser: signing in again on one already signed in as her would end both sessions
  await page.context().clearCookies()
  await signInPage(page, url, PRIYA)
  await page.goto(`${url}/account`)
  // Priya creates a key for her script herself, named, shown once
  await page.getByLabel('Name').fill('Sample-bag counter')
  await page.getByRole('button', { name: 'Create an API key' }).click()
  const key = (await page.getByTestId('api-key-secret').innerText()).trim()
  await page.getByRole('checkbox', { name: 'I have copied this key' }).check()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('Sample-bag counter')).toBeVisible()
  // The key reads her notes as her
  const script = await request.newContext({ baseURL: url, extraHTTPHeaders: { 'x-api-key': key } })
  try {
    expect(
      (await listRecords(script, 'notes')).some(
        (n) => n.fields['title'] === 'Sample bags are running low'
      )
    ).toBe(true)
    // She revokes it from the same page, and the key stops working
    await page
      .getByRole('row', { name: /Sample-bag counter/u })
      .getByRole('button', { name: 'Revoke' })
      .click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke' }).click()
    await expect
      .poll(async () => (await script.get('/api/tables/notes/records')).status())
      .toBe(401)
  } finally {
    await script.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-101 — ACC-17 */
async function expectOtherAppSignsInWithWrenfield(url: string): Promise<void> {
  // Ines registers the team's field-map app as a client of Wrenfield
  const sam = await sessionAs(url, SAM)
  const oauth = new OAuthTestHelper(sam, () => sessionAs(url, INES))
  const client = await oauth.registerClient({
    redirectUris: ['https://map.wrenfield.example/callback'],
    clientName: 'Field map',
    // The map sends its secret in the token request's body
    tokenEndpointAuthMethod: 'client_secret_post',
  })
  // Sam, signed in to Wrenfield, lets the map sign him in, and the map reads who he is
  const { codeVerifier, codeChallenge } = await generatePkcePair()
  const { code } = await oauth.getAuthorizationCodeWithPkce({
    clientId: client.client_id,
    redirectUri: 'https://map.wrenfield.example/callback',
    codeChallenge,
    codeChallengeMethod: 'S256',
    scope: 'openid email profile',
  })
  const tokens = await oauth.exchangeCode({
    clientId: client.client_id,
    clientSecret: client.client_secret,
    code,
    redirectUri: 'https://map.wrenfield.example/callback',
    codeVerifier,
  })
  expect((await oauth.fetchUserInfo(tokens.access_token)).email).toBe(SAM)
}

test.describe('US-TEMPLATE-BACKEND-008: Accounts, sign-in and row rules', () => {
  const app = useSeededTemplate(outsideServices, () => boot.port)

  test(
    'APP-TEMPLATE-BACKEND-037: ACC-01 · anyone opens an account with an email and a password of eight or more, resets a forgotten password from the sign-in page through the mailed link, and changes the email',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the open sign-up, outgoing mail set, and the two reset pages
      // WHEN: Rowan follows Forgot your password? from /login, asks for the link, opens the mailed link and saves a new password; Walker signs up, signs in, asks for a reset and an email change, and someone tries a short password
      // THEN: the new password signs Rowan in and the old one does not, each of Walker's calls is accepted, and the short password refused
      await expectOpenSignUp(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-038: ACC-11 · the row rules keep each note with its owner and its team: a member reads the team note, writes only their own, cannot hand a note to someone else or change a team, and the reviewer reads each note with its team named',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Priya own note and her River survey note, the owner field written by the admin alone, the teams kept by the admin
      // WHEN: Sam reads and edits them, reads his permissions, hands his own note to Priya, creates and renames a team and opens the New note sheet; Marta reads the notes with their team; a guest opens the New note sheet and saves a note from it
      // THEN: her own is 404, the team note reads and refuses his edit, he lists four, owner is not writable for him and the hand-over is 404 with the owner unchanged, the team writes are 404, the sheet has no Owner field, and Marta reads River survey; the guest's sheet has Title but no Owner field and no seeded name, and her note lands in the grid as hers
      await expectRowRules(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-039: ACC-13 · a key minted on a session reads as its owner, and a call without a valid key is 401',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Sam key and a visitor
      // WHEN: each lists the notes, the visitor also with a made-up key
      // THEN: Sam reads; the visitor is 401 both times
      await expectApiKeys(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-040: ACC-19 · the admin finds every account in the console, and a member is kept out of it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines signed in
      // WHEN: she opens /_admin/users, and Sam asks for the list
      // THEN: the three accounts are there, Sam is answered 404
      await expectUsersListed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-041: ACC-02 · the template signs people in with a link mailed to them and with a six-digit code mailed to them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the magicLink strategy and the emailOtp template, mail through the operator SMTP
      // WHEN: Sam asks a link and follows it, Priya asks a code and gives it
      // THEN: Sam is signed in by the link, Priya by the code
      await expectLinkAndCodeByEmail(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-042: ACC-04 · with its GitHub variables set, the template sign-in page offers Continue with GitHub, which leaves for GitHub',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the github provider, GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET set
      // WHEN: a visitor opens /login and asks for the GitHub sign-in
      // THEN: the button is there and the answer sends the browser to github.com
      await expectGitHubButton(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-043: ACC-07 · with the Auth0 variables set, the template sign-in page offers Continue with Auth0, an OpenID Connect provider for a team whose people live in Auth0',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the auth0 provider declared over AUTH0_ISSUER, AUTH0_CLIENT_ID and AUTH0_CLIENT_SECRET
      // WHEN: a visitor opens /login, and auth.yaml is read
      // THEN: the button is there, and the provider reads its issuer from AUTH0_ISSUER
      await expectAuth0Button(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-045: ACC-09 · on her own account page a member turns on two-step sign-in with an authenticator app, her next password sign-in asks for its code, and the code page with no sign-in waiting leads back to the sign-in page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: auth.twoFactor and the /account page with its enableTwoFactor form
      // WHEN: a visitor opens /two-step and follows Back to sign in; Priya turns it on with her password and a code from the setup key, then signs in again
      // THEN: the visitor lands on /login headed Sign in to Wrenfield; her recovery codes are shown, and the new sign-in waits for a code
      await expectTwoStepFromAccountPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-046: ACC-10 · with its SAML variables set, the template serves the metadata a client company identity provider needs, and its sign-in page offers Sign in with your company',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the client-company SAML provider over CLIENT_SAML_ENTITY_ID, CLIENT_SAML_ENTRY_POINT and CLIENT_SAML_CERT
      // WHEN: its service-provider metadata and /login are read
      // THEN: the metadata is served and the button is there
      await expectClientCompanySaml(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-047: ACC-12 · another service reads the public keys that sign the app tokens at the address its discovery document names',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted, its sign-in declared
      // WHEN: a signed-out client follows the jwks_uri of /.well-known/openid-configuration
      // THEN: it is answered with at least one public key
      await expectSigningKeysPublished(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-048: ACC-14 · the template mails its own reset message in the name of Wrenfield through the operator SMTP server',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the resetPassword template of auth.yaml, SMTP set
      // WHEN: Sam asks to reset his password
      // THEN: the mail reads Reset your Wrenfield password, from Wrenfield, in the template words
      await expectWrenfieldMail(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-049: ACC-17 · another app finds where to sign its users in with Wrenfield accounts in the OpenID discovery document',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted, its sign-in declared
      // WHEN: a signed-out client requests /.well-known/openid-configuration
      // THEN: it names the authorization, token and keys endpoints
      await expectIdentityProviderPublished(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-050: ACC-18 · the template tells, in its own notes, how a Next.js or SvelteKit app keeps the session on its server',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the framework note
      // WHEN: the template part of its notes are read
      // THEN: it names a framework
      await expectFrameworkHelpersExplained()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-083: ACC-15 · the template keeps one session per account, so a sign-in on a second device ends the first, ends a session left unused for 30 minutes, and tells in its own notes how to refuse breached passwords with SOVRIUM_BREACHED_PASSWORDS_FILE',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.yaml declares its session limits and template.yaml the breach note
      // WHEN: a new account signs in on a laptop, then on a phone, and the scaffold is read
      // THEN: the laptop's session has ended, the idle timeout is 30 minutes and the note names the list variable
      await expectSessionLimitsAndBreachNote(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-084: ACC-05 · the template lets a visitor try Wrenfield as a guest, with no address, and a sign-up from that guest session keeps the same account and the notes she wrote',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.yaml declares the anonymous strategy and a guest role that may write notes
      // WHEN: a visitor signs in as a guest, writes a note, then signs up from the same session
      // THEN: the account keeps its id, is no longer a guest, and the note is still hers
      await expectGuestKeepsNotesOnSignUp(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-093: ACC-06 · with BASE_URL set, the template prepares a single-use nonce for an Ethereum or a Solana wallet sign-in, and its environment example names BASE_URL',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the wallet strategy for ethereum and solana, BASE_URL naming the app
      // WHEN: a visitor asks a nonce for each chain
      // THEN: each is answered, and the two differ
      await expectWalletNonce(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-100: ACC-13 · on her own account page a member creates a named API key, shown once, which reads as her until she revokes it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the /account page with its createApiKey and revokeApiKey forms
      // WHEN: Priya creates Sample-bag counter, uses it, then revokes it
      // THEN: the key reads her notes, is listed by name, and answers 401 once revoked
      await expectKeyFromAccountPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-101: ACC-17 · another app registered by the admin signs a Wrenfield member in through Wrenfield and reads who she is',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the OAuth 2.1 server every app with accounts serves, and the /login page its consent falls back on
      // WHEN: Ines registers Field map, Sam authorizes it with PKCE, and Field map exchanges the code
      // THEN: the userinfo Field map reads is Sam
      await expectOtherAppSignsInWithWrenfield(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-ACC-REGRESSION: the accounts and the row rules the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      // The last steps boot a second, edited copy
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-BACKEND-042: GitHub sign-in', async () => {
        await expectGitHubButton(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-043: Auth0 sign-in', async () => {
        await expectAuth0Button(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-046: a client company over SAML', async () => {
        await expectClientCompanySaml(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-040: users in the console', async () => {
        await expectUsersListed(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-045: two-step sign-in', async () => {
        await expectTwoStepFromAccountPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-100: an API key from the account page', async () => {
        await expectKeyFromAccountPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-041: a link and a code by mail', async () => {
        await expectLinkAndCodeByEmail(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-084: a guest keeps her notes', async () => {
        await expectGuestKeepsNotesOnSignUp(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-083: one session per account', async () => {
        await expectSessionLimitsAndBreachNote(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-037: open sign-up', async () => {
        await expectOpenSignUp(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-048: the Wrenfield mail', async () => {
        await expectWrenfieldMail(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-101: another app signs in with Wrenfield', async () => {
        await expectOtherAppSignsInWithWrenfield(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-093: a wallet nonce', async () => {
        await expectWalletNonce(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-038: row rules', async () => {
        await expectRowRules(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-039: API keys', async () => {
        await expectApiKeys(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-047: the signing keys', async () => {
        await expectSigningKeysPublished(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-049: the identity provider', async () => {
        await expectIdentityProviderPublished(app.url())
      })

      // A copy the operator edited, booted for the two settings it ships as lines to edit
      const edited = await startEditedTemplate(operatorEdits(), operatorEnv())
      try {
        await test.step('APP-TEMPLATE-BACKEND-044: the team own provider', async () => {
          await expectCompanySsoSignsIn(page, edited.url)
        })

        await test.step('APP-TEMPLATE-BACKEND-085: sign-in by text', async () => {
          await expectPhoneCodeSignsIn(edited.url)
        })
      } finally {
        await edited.stop()
      }
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-BACKEND-050
    }
  )
})

/**
 * Two settings the template ships as lines the operator edits: the team's own
 * identity provider, whose issuer is an example address to replace, and the
 * sign-in by text, commented out until a gateway is set. This copy is
 * scaffolded and both edited, as an operator would.
 */
const operatorEdits = (): readonly OperatorEdit[] => [
  {
    file: 'config/auth.yaml',
    from: 'issuer: https://sso.wrenfield.example',
    to: `issuer: ${oidc.provider?.issuer ?? ''}`,
  },
  { file: 'config/auth.yaml', from: '  # - type: phone', to: '  - type: phone' },
  { file: 'config/auth.yaml', from: '  #   allowSignUp: true', to: '    allowSignUp: true' },
]

/** The variables those two settings read, set to the local stand-ins. */
const operatorEnv = (): Record<string, string> => ({
  WRENFIELD_OIDC_CLIENT_ID: oidc.provider?.clientId ?? '',
  WRENFIELD_OIDC_CLIENT_SECRET: oidc.provider?.clientSecret ?? '',
  SMS_GATEWAY_URL: `${sms.gateway?.url ?? ''}/sms`,
  SMS_ALLOWED_COUNTRY_CODES: '44',
  SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
})

test.describe('US-TEMPLATE-BACKEND-008: Accounts, sign-in and row rules, once the operator edits them', () => {
  const app = useEditedTemplate(operatorEdits, operatorEnv)

  test(
    'APP-TEMPLATE-BACKEND-044: ACC-08 · once the operator puts her provider address in place of the example one, the template signs a person in through the team own OpenID Connect provider',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the wrenfield-sso provider, its issuer edited to the provider address, its client id and secret set
      // WHEN: Rhea signs in at the provider from Continue with Wrenfield SSO
      // THEN: she comes back to Wrenfield signed in with her address
      await expectCompanySsoSignsIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-085: ACC-03 · once the operator sets its SMS gateway and uncomments the phone strategy it ships, the template signs a person in with a code texted to her phone, only to the calling codes it names',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the phone strategy of auth.yaml uncommented, SMS_GATEWAY_URL set and SMS_ALLOWED_COUNTRY_CODES 44
      // WHEN: a visitor asks a code for a UK number, gives it, then asks one for a French number
      // THEN: the code signs her in as a member, the French number is refused and not texted, and the scaffold names both variables
      await expectPhoneCodeSignsIn(app.url())
    }
  )
})
