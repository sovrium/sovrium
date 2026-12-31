/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateSync } from 'otplib'
import { expect, test } from '@/specs/fixtures/hermetic'
import { ARI, LOU, SEED_PASSWORD, apiAs, listRecords, signIn, useSeededTemplate } from './birch'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: accounts, roles and access (area ACC)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-009)
 * Rows: docs/user-stories/template-apps/automations/stories.md, ACC-01 to ACC-06
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

/** The password the shop gives its stockists for the wholesale reorder form. */
const WHOLESALE_FORM_PASSWORD = 'birch-stockists-2026'

/** The team's pages, each behind a sign-in. */
const TEAM_PAGES = [
  '/',
  '/workflows',
  '/runs',
  '/orders',
  '/orders/board',
  '/digests',
  '/failures',
  '/exports',
]

/** Create a record as `api`, returning its id, or fail with the status it answered. */
async function create(
  api: APIRequestContext,
  url: string,
  table: string,
  fields: Record<string, unknown>
): Promise<string> {
  const response = await api.post(`${url}/api/tables/${table}/records`, { data: { fields } })
  expect(response.status(), `create ${table}`).toBe(201)
  return String(((await response.json()) as { id: string | number }).id)
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-063 — ACC-01 */
async function expectAdminDeletesMemberCannot(page: Page, url: string): Promise<void> {
  const ari = await apiAs(url, ARI)
  try {
    // A member asking to delete an order is answered 404, and the order stays
    const order = (await listRecords(ari, url, 'orders'))[0]
    expect((await ari.delete(`${url}/api/tables/orders/records/${order?.id}`)).status()).toBe(404)
    expect((await listRecords(page.request, url, 'orders')).some((r) => r.id === order?.id)).toBe(
      true
    )

    // The admin deletes one
    const id = await create(page.request, url, 'orders', {
      order_ref: 'BC-7301',
      channel: 'Web shop',
      status: 'New',
    })
    expect((await page.request.delete(`${url}/api/tables/orders/records/${id}`)).ok()).toBe(true)
    expect(
      (await listRecords(page.request, url, 'orders')).some(
        (r) => r.fields['order_ref'] === 'BC-7301'
      )
    ).toBe(false)
  } finally {
    await ari.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-064 — ACC-02 */
async function expectMemberRightsPerTable(page: Page, url: string): Promise<void> {
  const ari = await apiAs(url, ARI)
  const created: [string, string][] = []
  try {
    // Orders: a member adds and edits, never deletes
    const order = await create(ari, url, 'orders', {
      order_ref: 'BC-7302',
      channel: 'Web shop',
      status: 'New',
    })
    created.push(['orders', order])
    const packed = await ari.patch(`${url}/api/tables/orders/records/${order}`, {
      data: { fields: { status: 'Packed' } },
    })
    expect(packed.status(), 'edit orders').toBe(200)
    expect((await ari.delete(`${url}/api/tables/orders/records/${order}`)).status()).toBe(404)

    // Failures: the workflow (or an admin) writes one, a member does not
    const failure = { workflow: 'New sale → order', error: 'HTTP 504', attempts: 3, status: 'Open' }
    expect(
      (await ari.post(`${url}/api/tables/failures/records`, { data: { fields: failure } })).status()
    ).toBe(404)
    const logged = await create(page.request, url, 'failures', failure)
    created.push(['failures', logged])

    // A member marks it resolved: its status is the one field he changes
    const resolved = await ari.patch(`${url}/api/tables/failures/records/${logged}`, {
      data: { fields: { status: 'Resolved' } },
    })
    expect(resolved.status(), 'mark resolved').toBe(200)
    for (const change of [{ workflow: 'Daily digest' }, { error: 'nothing went wrong' }]) {
      const rewritten = await ari.patch(`${url}/api/tables/failures/records/${logged}`, {
        data: { fields: change },
      })
      expect(rewritten.ok(), `member writes ${Object.keys(change)[0]}`).toBe(false)
    }
    const kept = (await listRecords(page.request, url, 'failures')).find(
      (r) => String(r.id) === logged
    )
    expect(kept?.fields['status']).toBe('Resolved')
    expect(kept?.fields['workflow']).toBe('New sale → order')
    expect(kept?.fields['error']).toBe('HTTP 504')
    expect((await ari.delete(`${url}/api/tables/failures/records/${logged}`)).status()).toBe(404)

    // Digests: the workflow writes them; a member adds none, changes none and deletes none
    const digest = { day: '2026-01-02', orders: 4, revenue: 88, sent_to: 'team@birchandco.example' }
    expect(
      (await ari.post(`${url}/api/tables/digests/records`, { data: { fields: digest } })).status()
    ).toBe(404)
    const sent = await create(page.request, url, 'digests', digest)
    created.push(['digests', sent])
    const changed = await ari.patch(`${url}/api/tables/digests/records/${sent}`, {
      data: { fields: { orders: 5 } },
    })
    expect(changed.status()).toBe(404)
    expect((await ari.delete(`${url}/api/tables/digests/records/${sent}`)).status()).toBe(404)
  } finally {
    for (const [table, id] of created) {
      await page.request.delete(`${url}/api/tables/${table}/records/${id}`)
    }
    await ari.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-065 — ACC-03 */
async function expectEveryPageAsksForAnAccount(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  // A stranger is sent to sign in from every team page
  for (const path of TEAM_PAGES) {
    await page.goto(`${url}${path}`)
    await expect(page, path).toHaveURL(/\/sign-in/)
  }
  // And cannot open an account of their own
  await expect(page.getByRole('link', { name: /sign up/i })).toHaveCount(0)
  const signUp = await page.request.post(`${url}/api/auth/sign-up/email`, {
    data: { email: 'stranger@example.com', password: 'Stranger-Password-1', name: 'Stranger' },
  })
  expect(signUp.ok()).toBe(false)
}

/** APP-TEMPLATE-AUTOMATIONS-066 — ACC-04 */
async function expectTwoFactorOffered(page: Page, url: string): Promise<void> {
  const enabled = await page.request.post(`${url}/api/auth/two-factor/enable`, {
    data: { password: SEED_PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  expect(((await enabled.json()) as { totpURI?: string }).totpURI).toMatch(/^otpauth:\/\/totp\//)
}

/** APP-TEMPLATE-AUTOMATIONS-093 — ACC-03 */
async function expectWholesaleFormBehindPassword(page: Page, url: string): Promise<void> {
  // A stockist with no account opens the wholesale reorder form
  await page.context().clearCookies()
  await page.goto(`${url}/forms/wholesale`)
  await expect(page.getByRole('heading', { level: 1, name: 'Enter the password' })).toBeVisible()
  const password = page.getByLabel('Password', { exact: true })
  await expect(password).toBeVisible()
  // Nothing of the form shows before the password
  await expect(page.getByLabel(/^Company/)).toHaveCount(0)
  await expect(page.getByLabel(/^Email/)).toHaveCount(0)

  // A wrong password is refused on its field, at the form's own address
  await password.fill('not-the-password')
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('alert')).toContainText('That password is not right')
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('aria-invalid', 'true')
  await expect(page).toHaveURL(`${url}/forms/wholesale`)

  // The password the shop gave opens the form
  await page.getByLabel('Password', { exact: true }).fill(WHOLESALE_FORM_PASSWORD)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByLabel(/^Company/)).toBeVisible()
  await expect(page.getByLabel(/^Email/)).toBeVisible()
}

/** Sign in through the app's own sign-in page, with a password, as a person would. */
async function signInOnThePage(page: Page, url: string, email: string): Promise<void> {
  await page.goto(`${url}/sign-in`)
  const form = page.locator('#sign-in-form')
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Password', { exact: true }).fill(SEED_PASSWORD)
  await form.getByRole('button', { name: /^sign in$/i }).click()
}

/** Whether the server reports two-step sign-in on for the person signed in on the page. */
const twoStepOn = async (page: Page, url: string): Promise<boolean | undefined> =>
  (
    (await (await page.request.get(`${url}/api/auth/get-session`)).json()) as {
      user?: { twoFactorEnabled?: boolean }
    } | null
  )?.user?.twoFactorEnabled

/** APP-TEMPLATE-AUTOMATIONS-103 — ACC-04 */
async function expectMemberTurnsOnTwoStep(page: Page, url: string): Promise<void> {
  const enrolled: { secret: string } = { secret: '' }
  try {
    // Ari, a member, signs in with his password and lands on the Overview
    await page.context().clearCookies()
    await signInOnThePage(page, url, ARI)
    await expect(page).toHaveURL(`${url}/`)

    // He turns two-step sign-in on himself on his Account page, with his password, a code to
    // scan and a first code from his authenticator app
    await page.goto(`${url}/account`)
    const turnOn = page.getByRole('form', { name: 'Turn on two-step sign-in' })
    await turnOn.getByLabel('Your password').fill(SEED_PASSWORD)
    await turnOn.getByRole('button', { name: 'Turn on two-step sign-in' }).click()
    await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible()
    enrolled.secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
    expect(enrolled.secret).not.toBe('')
    await page.getByLabel('Verification code').fill(generateSync({ secret: enrolled.secret }))
    await page.getByRole('button', { name: 'Verify' }).click()
    await expect(
      page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')
    ).toHaveCount(10)
    await expect.poll(() => twoStepOn(page, url)).toBe(true)

    // Signed out, his password alone now leads to the second step, and a fresh code lets him in
    await page.context().clearCookies()
    await signInOnThePage(page, url, ARI)
    await expect(page).toHaveURL(`${url}/two-step`)
    await page.getByLabel('Verification code').fill(generateSync({ secret: enrolled.secret }))
    await page.getByRole('button', { name: 'Verify', exact: true }).click()
    await expect(page).toHaveURL(`${url}/`)

    // He turns it off on his Account page, with his password
    await page.goto(`${url}/account`)
    const turnOff = page.getByRole('form', { name: 'Turn off two-step sign-in' })
    await turnOff.getByLabel('Your password').fill(SEED_PASSWORD)
    await turnOff.getByRole('button', { name: 'Turn off two-step sign-in' }).click()
    await expect.poll(() => twoStepOn(page, url)).toBe(false)
  } finally {
    // Leave the shared app as the seed made it: Ari without two-step, Lou on the page
    await page.context().clearCookies()
    const signedIn = await page.request.post(`${url}/api/auth/sign-in/email`, {
      data: { email: ARI, password: SEED_PASSWORD },
    })
    const answer = (await signedIn.json().catch(() => ({}))) as { twoFactorRedirect?: boolean }
    if (answer.twoFactorRedirect === true && enrolled.secret !== '') {
      await page.request.post(`${url}/api/auth/two-factor/verify-totp`, {
        data: { code: generateSync({ secret: enrolled.secret }) },
      })
    }
    await page.request.post(`${url}/api/auth/two-factor/disable`, {
      data: { password: SEED_PASSWORD },
    })
    await page.context().clearCookies()
    await signIn(page, url, LOU)
  }
}

/** APP-TEMPLATE-AUTOMATIONS-115 — ACC-05 */
async function expectMemberRevokesAKey(page: Page, url: string): Promise<void> {
  const readOrders = async (key: string): Promise<number> =>
    (await fetch(`${url}/api/tables/orders/records?limit=1`, { headers: { 'x-api-key': key } }))
      .status
  const keys: { id?: string } = {}
  try {
    // Ari, a member, has a key for a script of his, which reads the orders as he does
    await page.context().clearCookies()
    await signIn(page, url, ARI)
    const created = await page.request.post(`${url}/api/auth/api-key/create`, {
      data: { name: 'Ari on his packing script' },
    })
    expect(created.ok()).toBe(true)
    const { id, key } = (await created.json()) as { id: string; key: string }
    keys.id = id
    expect(await readOrders(key)).toBe(200)

    // His Account page lists it by its name, and never shows the key again
    await page.goto(`${url}/account`)
    const row = page
      .getByRole('table', { name: 'Your API keys' })
      .getByRole('row', { name: /Ari on his packing script/ })
    await expect(row).toHaveCount(1)
    expect(await page.content()).not.toContain(key)

    // He revokes it, once he has confirmed: it leaves the list and reads nothing any more
    await row.getByRole('button', { name: 'Revoke' }).click()
    const confirm = page.getByRole('alertdialog', { name: 'Revoke this key?' })
    await expect(confirm).toBeVisible()
    expect(await readOrders(key)).toBe(200)
    await confirm.getByRole('button', { name: 'Revoke' }).click()
    await expect.poll(() => readOrders(key)).toBe(401)
    await expect(row).toHaveCount(0)
    keys.id = undefined
  } finally {
    if (keys.id !== undefined) {
      await page.request.post(`${url}/api/auth/api-key/delete`, { data: { keyId: keys.id } })
    }
    await page.context().clearCookies()
    await signIn(page, url, LOU)
  }
}

/** APP-TEMPLATE-AUTOMATIONS-116 — ACC-06 */
async function expectForgottenPasswordHasAWayBack(page: Page, url: string): Promise<void> {
  try {
    // Signed out, the page that asks for a new password answers, with its form
    await page.context().clearCookies()
    const response = await page.goto(`${url}/forgot-password`)
    expect(response?.status()).toBe(200)
    await expect(page).toHaveURL(`${url}/forgot-password`)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Forgot your password' })
    ).toBeVisible()
    await expect(page.getByLabel('Email')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Email me a link' })).toBeVisible()
    // It leads back to the sign-in page, and so does the page that asks for a code
    for (const path of ['/forgot-password', '/two-step']) {
      await page.goto(`${url}${path}`)
      await page.getByRole('link', { name: 'Back to sign in' }).first().click()
      await expect(page, path).toHaveURL(`${url}/sign-in`)
    }
  } finally {
    await signIn(page, url, LOU)
  }
}

test.describe('US-TEMPLATE-AUTOMATIONS-009: Accounts, roles and access', () => {
  const app = useSeededTemplate({ WHOLESALE_FORM_PASSWORD })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-063: ACC-01 · two roles: the admin deletes an order, a member is answered 404 and the order stays',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou, the admin, and Ari, a member
      // WHEN: Ari asks to delete an order, and Lou deletes one
      // THEN: Ari is answered 404 and the order stays, Lou's is gone
      await expectAdminDeletesMemberCannot(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-064: ACC-02 · a member adds and edits orders, marks a failure resolved but rewrites nothing else of it, adds no failure and no digest, and deletes nothing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ari, a member
      // WHEN: he adds, edits and deletes orders, failures and digests, and Lou logs a failure for him to resolve
      // THEN: the table and field permissions answer each request as the template declares, 404 for what she may not do
      await expectMemberRightsPerTable(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-065: ACC-03 · a stranger is sent to sign in from every team page, and cannot open an account of their own',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no session
      // WHEN: they open each team page, then try to sign up
      // THEN: every page sends them to sign in, and the sign-up is refused
      await expectEveryPageAsksForAnAccount(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-066: ACC-04 · the template offers two-factor sign-in, which a person turns on for their account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth declares the two-factor plugin
      // WHEN: Lou turns two-factor on with her password
      // THEN: she is given a TOTP address to scan
      await expectTwoFactorOffered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-093: ACC-03 · the template puts the wholesale reorder form behind a password the shop gives its stockists, read from WHOLESALE_FORM_PASSWORD',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the wholesale-reorder form at /forms/wholesale declares access.password from the environment
      // WHEN: a visitor with no account opens it, types a wrong password, then the right one
      // THEN: she sees only the prompt, the wrong one is refused on the field, the right one shows the form
      await expectWholesaleFormBehindPassword(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-103: ACC-04 · a member turns two-step sign-in on himself from his Account page, then signs in with a code from his app, and turns it off again',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose Account page lets each person turn two-step sign-in on, and whose sign-in page sends a person with it on to /two-step
      // WHEN: Ari turns it on at /account, signs in again with his password and a fresh code, then turns it off
      // THEN: his ten recovery codes are shown and two-step is on; his password sign-in stops at /two-step until the code lets him onto the Overview; once off, it reads off
      await expectMemberTurnsOnTwoStep(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-115: ACC-05 · a member finds his API keys listed on his Account page and revokes one there, and the revoked key reads nothing any more',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ari, a member, with a key that reads the orders
      // WHEN: he opens his Account page and revokes it, confirming
      // THEN: the key was listed by its name and never shown again; revoked, it leaves the list
      // and is answered 401
      await expectMemberRevokesAKey(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-116: ACC-06 · someone who forgot a password opens a page, without an account open, that asks for an email to send a link to, and it and the code page both lead back to the sign-in page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no session
      // WHEN: they open /forgot-password, then follow Back to sign in from it and from /two-step
      // THEN: the page asks for an email, and both links lead to /sign-in
      await expectForgottenPasswordHasAWayBack(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-ACC-REGRESSION: each role does what the template allows it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-066: offers two-factor sign-in, which a person turns on for their account', async () => {
        await expectTwoFactorOffered(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-063: admin and member', async () => {
        await expectAdminDeletesMemberCannot(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-064: a member never deletes', async () => {
        await expectMemberRightsPerTable(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-065: pages for signed-in people', async () => {
        await expectEveryPageAsksForAnAccount(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-093: puts the wholesale reorder form behind a password the shop gives its stockists, read from WHOLESALE_FORM_PASSWORD', async () => {
        await expectWholesaleFormBehindPassword(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-103: a member turns two-step sign-in on himself, signs in with it, and off', async () => {
        await expectMemberTurnsOnTwoStep(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-115: a member revokes one of his API keys', async () => {
        await expectMemberRevokesAKey(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-116: a forgotten password, and the way back', async () => {
        await expectForgottenPasswordHasAWayBack(page, url)
      })
    }
  )
})
