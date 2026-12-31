/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@/specs/fixtures/hermetic'
import { FORM, useSeededTemplate } from './riverside'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template: an accessible form (area REC)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-003)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, REC-01
 *
 * The criterion of the one row of this area in scope asserts what the template does, and the
 * regression replays it.
 */

const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-REGISTRATIONS-021 — REC-01 */
async function expectFormAccessible(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${FORM}`)
  await expect(page.locator('[data-step="about-you"][data-step-active="true"]')).toBeVisible()
  await page.waitForLoadState('load')
  // Every question is named for a screen reader
  await expect(page.getByLabel(/^Email/).first()).toBeVisible()
  await expect(page.getByLabel(/^Your name/).first()).toBeVisible()
  const results = await new AxeBuilder({ page }).withTags(WCAG_AA_TAGS).analyze()
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
  ).toEqual([])
}

test.describe('US-TEMPLATE-REGISTRATIONS-003: An accessible form', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-REGISTRATIONS-021: REC-01 · the registration form names every question for a screen reader and passes the WCAG 2.1 AA checks',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a stranger with no session
      // WHEN: they open the registration form
      // THEN: its questions are labelled, and the WCAG 2.1 AA checks find no violation
      await expectFormAccessible(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-REC-REGRESSION: the form is usable with a screen reader',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-REGISTRATIONS-021: an accessible form', async () => {
        await expectFormAccessible(page, app.url())
      })
    }
  )
})
