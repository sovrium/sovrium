/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { INES, SEED_PASSWORD, signIn, useSeededTemplate } from './meridian'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the staff-requests template: sign-in protection (area ACC)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-007)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, ACC-01
 *
 * The one row in scope is wired: its criterion asserts what the template does,
 * and the regression folds it.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-STAFF-REQUESTS-043 — ACC-01 */
async function expectTwoFactorOffered(page: Page, url: string): Promise<void> {
  const enabled = await page.request.post(`${url}/api/auth/two-factor/enable`, {
    data: { password: SEED_PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  expect(((await enabled.json()) as { totpURI?: string }).totpURI).toMatch(/^otpauth:\/\/totp\//)
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-007: Sign-in protection', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-043: ACC-01 · the template offers two-factor sign-in, which a person turns on for their account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth declares two-factor sign-in
      // WHEN: Ines turns it on
      // THEN: she receives the code-generator link
      await expectTwoFactorOffered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-ACC-REGRESSION: a second factor protects the sign-in',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-043: two-factor sign-in', async () => {
        await expectTwoFactorOffered(page, app.url())
      })
    }
  )
})
