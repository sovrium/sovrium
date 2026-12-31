/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  HUGO,
  ONBOARDING_FORM,
  TIME_OFF_FORM,
  scaffoldFile,
  signIn,
  useSeededTemplate,
} from './meridian'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the staff-requests template: administration (area ADM)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-008)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, ADM-01 to ADM-04
 *
 * The three rows with a criterion are wired: each criterion asserts what the
 * template does, and the regression folds them.
 *
 * Phishing protection (ADM-03) has no criterion: the engine cannot offer it today.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/**
 * The Microsoft application the boot is given, placeholders the provider never sees:
 * the criterion stops at the address the button sends a person to.
 */
const MICROSOFT_ENV = {
  MICROSOFT_CLIENT_ID: 'meridian-desk-spec-client-id',
  MICROSOFT_CLIENT_SECRET: 'meridian-desk-spec-client-secret',
} as const

/** APP-TEMPLATE-STAFF-REQUESTS-044 — ADM-01 */
async function expectMicrosoftSignIn(page: Page, url: string): Promise<void> {
  // The scaffold names the application's two variables, with placeholders
  const env = await scaffoldFile('.env.example')
  expect(env).toMatch(/^#?\s*MICROSOFT_CLIENT_ID=/m)
  expect(env).toMatch(/^#?\s*MICROSOFT_CLIENT_SECRET=/m)
  // The sign-in page offers Microsoft beside the email and password
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await expect(page.getByRole('button', { name: 'Sign in with Microsoft' })).toBeVisible()
  // And the button sends a person to Microsoft's sign-in, for this application
  const started = await page.request.post(`${url}/api/auth/sign-in/social`, {
    data: { provider: 'microsoft', callbackURL: '/' },
  })
  expect(started.status()).toBe(200)
  const { url: address } = (await started.json()) as { readonly url?: string }
  expect(address ?? '').toMatch(/^https:\/\/login\.microsoftonline\.com\//)
  expect(address ?? '').toContain(`client_id=${MICROSOFT_ENV.MICROSOFT_CLIENT_ID}`)
}

/** APP-TEMPLATE-STAFF-REQUESTS-045 — ADM-02 */
async function expectOutsideSharingExplained(url: string): Promise<void> {
  // The scaffold names the switch that keeps every form to signed-in accounts
  const env = await scaffoldFile('.env.example')
  expect(env).toMatch(/^#?\s*SOVRIUM_FORMS_AUDIENCE=signed-in\b/m)
  // The template boots with it on, since every form it declares asks for a sign-in,
  // and a visitor who is not signed in is sent to sign in
  const anonymous = await fetch(`${url}${TIME_OFF_FORM}`, { redirect: 'manual' })
  expect(anonymous.status).toBeGreaterThanOrEqual(300)
  expect(anonymous.status).toBeLessThan(400)
  expect(anonymous.headers.get('location') ?? '').toContain('/sign-in')
}

/** APP-TEMPLATE-STAFF-REQUESTS-060 — ADM-04 */
async function expectOnboardingCheckLabelled(page: Page, url: string): Promise<void> {
  await signIn(page, url, HUGO)
  await page.goto(`${url}${ONBOARDING_FORM}`)
  const label = page.getByRole('complementary', { name: 'Classification' })
  // The label the company gave the check, and how its answers are handled
  await expect(label).toContainText('Internal')
  await expect(label).toContainText(/manager/i)
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-008: Administration', () => {
  const app = useSeededTemplate({ ...MICROSOFT_ENV, SOVRIUM_FORMS_AUDIENCE: 'signed-in' })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-044: ADM-01 · the template offers the staff a sign-in with their Microsoft work account, its application named by MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth declares the microsoft provider and template.yaml names its two variables, booted with placeholders
      // WHEN: a visitor opens the sign-in page and presses Sign in with Microsoft
      // THEN: the two variables in .env.example, the button offered, and a redirect to Microsoft for this application
      await expectMicrosoftSignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-045: ADM-02 · the template names SOVRIUM_FORMS_AUDIENCE=signed-in, which keeps every form of the instance to signed-in accounts, and runs with it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where template.yaml names SOVRIUM_FORMS_AUDIENCE=signed-in, booted with it
      // WHEN: its .env.example is read and a visitor who is not signed in opens the time-off form
      // THEN: the variable in .env.example, the instance up, the visitor sent to sign in
      await expectOutsideSharingExplained(app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-060: ADM-04 · the template labels the onboarding check Internal, shown to the person on the form with how its answers are handled',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the onboarding check declares a classification label
      // WHEN: Hugo opens the onboarding check
      // THEN: the Internal label is shown with the sentence on who reads his answers
      await expectOnboardingCheckLabelled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-ADM-REGRESSION: company sign-in, the forms audience switch and the classification label',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-044: Microsoft sign-in', async () => {
        await expectMicrosoftSignIn(page, app.url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-045: outside sharing', async () => {
        await expectOutsideSharingExplained(app.url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-060: the classification label', async () => {
        await expectOnboardingCheckLabelled(page, app.url())
      })
    }
  )
})
