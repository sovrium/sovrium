/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AMARA,
  INES,
  NOOR,
  TOMAS,
  apiAs,
  asStranger,
  signIn,
  useSeededTemplate,
} from './brightwell'
import type { Browser } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: roles and access (area ACC)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-009)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, ACC-01
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-080 — ACC-01 */
async function expectThreeAccountsTwoRoles(url: string): Promise<void> {
  // One admin and two members, each signed in with the seeded password
  for (const [email, role] of [
    [INES, 'admin'],
    [TOMAS, 'member'],
    [AMARA, 'member'],
  ] as const) {
    const api = await apiAs(url, email)
    try {
      // The route answers null until a session exists: read it guarded
      const session = (await (await api.get(`${url}/api/auth/get-session`)).json()) as {
        user?: { email?: string; role?: string }
      } | null
      expect(session?.user?.email).toBe(email)
      expect(session?.user?.role, email).toBe(role)
    } finally {
      await api.dispose()
    }
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-109 — ACC-01 */
async function expectRolesAndTeam(browser: Browser, url: string): Promise<void> {
  // A third role beside admin and member: the front desk's read-only seat
  const noor = await apiAs(url, NOOR)
  try {
    const session = (await (await noor.get(`${url}/api/auth/get-session`)).json()) as {
      user?: { role?: string }
    } | null
    expect(session?.user?.role).toBe('receptionist')
  } finally {
    await noor.dispose()
  }
  // And a team: the physiotherapy team's own page. Tomas joins the group from his row of the
  // staff directory, by a workflow the first start runs in the background, so wait for it on
  // one session (signing in again on every try would run into the sign-in rate limit)
  const physiotherapyStatusFor = async (email: string): Promise<number> => {
    const api = await apiAs(url, email)
    try {
      return (await api.get(`${url}/physiotherapy`, { maxRedirects: 0 })).status()
    } finally {
      await api.dispose()
    }
  }
  const tomasApi = await apiAs(url, TOMAS)
  try {
    await expect
      .poll(
        async () => (await tomasApi.get(`${url}/physiotherapy`, { maxRedirects: 0 })).status(),
        {
          timeout: 30_000,
          intervals: [500, 1000, 2000],
        }
      )
      .toBe(200)
  } finally {
    await tomasApi.dispose()
  }
  // Once he is in, Amara, of another team, is still answered 404
  expect(await physiotherapyStatusFor(AMARA)).toBe(404)
  // And Tomas reads his team's intakes there
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signIn(page, url, TOMAS)
    expect((await page.goto(`${url}/physiotherapy`))?.status()).toBe(200)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Physiotherapy intakes' })
    ).toBeVisible()
  } finally {
    await context.close()
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-114 — ACC-01 */
async function expectTwoStepLeadsBackToSignIn(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (page) => {
    // With no sign-in waiting for a code, the two-step page says the sign-in has expired and
    // offers one way back, to the clinic's own sign-in page
    await page.goto(`${url}/two-step`)
    const back = page.getByRole('link', { name: 'Back to sign in' })
    await expect(back).toHaveCount(1)
    await expect(back).toHaveAttribute('href', /^\/sign-in(\?|$)/)
    await back.click()
    await expect(page).toHaveURL(/\/sign-in(\?|$)/)
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  })
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-009: Roles and access', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-080: ACC-01 · the clinical team signs in as one admin and two members, the front desk seat beside them being 109',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the seeded accounts
      // WHEN: Ines, Tomas and Amara sign in
      // THEN: Ines is an admin, Tomas and Amara members
      await expectThreeAccountsTwoRoles(app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-109: ACC-01 · the template declares a third role, receptionist, and a physiotherapy team whose own page at /physiotherapy opens for Tomas, in the team, and answers 404 to Amara, outside it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares the receptionist role, a page gated on a physiotherapy group, and a workflow putting each Physiotherapy row of the staff directory in that group on the first start and on every change
      // WHEN: Noor's session is read, then Tomas opens /physiotherapy until the first-start run has put him in, then Amara does
      // THEN: Noor is a receptionist; the page opens for Tomas under Physiotherapy intakes and answers 404 to Amara
      await expectRolesAndTeam(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-114: ACC-01 · the template sends the Back to sign in link of its two-step page, opened with no sign-in waiting, to its own sign-in page at /sign-in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, whose auth names /sign-in as its login page
      // WHEN: a visitor with no sign-in waiting opens /two-step and follows its one Back to sign in link
      // THEN: the link points at /sign-in and lands there, under the h1 Sign in
      await expectTwoStepLeadsBackToSignIn(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-ACC-REGRESSION: the team holds the roles the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ browser }) => {
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-080: three accounts, two roles', async () => {
        await expectThreeAccountsTwoRoles(app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-109: a third role and a team', async () => {
        await expectRolesAndTeam(browser, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-114: the two-step page leads back to sign-in', async () => {
        await expectTwoStepLeadsBackToSignIn(browser, app.url())
      })
    }
  )
})
