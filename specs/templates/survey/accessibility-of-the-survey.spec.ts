/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@/specs/fixtures/hermetic'
import { SURVEY, asStranger, useSeededTemplate } from './northlight'
import type { Browser } from '@playwright/test'

/**
 * E2E Tests for the survey template: accessibility of the survey (area REC)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-003)
 * Rows: docs/user-stories/template-apps/survey/stories.md, REC-01
 *
 * The criterion of the one row in scope asserts what the template does, and the regression replays
 * it.
 */

const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-016 — REC-01 */
async function expectAccessibleSurvey(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    await expect(page.locator('[data-step="role"][data-step-active="true"]')).toBeVisible()
    const results = await new AxeBuilder({ page }).withTags(WCAG_AA_TAGS).analyze()
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
  })
}

test.describe('US-TEMPLATE-SURVEY-003: Accessibility of the survey', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-SURVEY-016: REC-01 · the survey passes the WCAG 2.1 AA checks',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, opened by a respondent
      // WHEN: the accessibility checks run on it
      // THEN: no violation
      await expectAccessibleSurvey(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-REC-REGRESSION: the survey stays accessible as the template ships it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ browser }) => {
      await test.step('APP-TEMPLATE-SURVEY-016: accessible', async () => {
        await expectAccessibleSurvey(browser, app.url())
      })
    }
  )
})
