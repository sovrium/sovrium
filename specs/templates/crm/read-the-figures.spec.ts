/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { RUTH, say, useTemplate } from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: the figures
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-015)
 *
 * This file only reads, so the figures are the ones of the demo.
 */

const app = useTemplate()

async function expectFiguresOfTheDemo(page: Page): Promise<void> {
  const ruth = await app.as(page, RUTH)
  await ruth.open('/figures')
  const figure = (key: string) =>
    page
      .locator('[data-component-type="kpi"]')
      .filter({ hasText: say(key) })
      .locator('[data-role="kpi-value"]')
  await expect(figure('figures.open')).toHaveText('6')
  await expect(figure('figures.won')).toHaveText('55,200')
  await expect(figure('figures.rate')).toHaveText('33%')
  const chart = (key: string) => page.getByRole('main').getByRole('region', { name: say(key) })
  await expect(chart('figures.by-stage')).toContainText(say('stage.negotiating'))
  await expect(chart('figures.why')).toContainText(say('why.price'))
  await expect(chart('figures.why')).toContainText(say('why.not-feasible'))
}

test(
  'APP-TEMPLATE-CRM-207: the figures count the deals in play, the amount won in ninety days, the share won and the reasons for the losses',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: the demo, with 6 deals in play, 1 won and 2 lost for two different reasons
    // WHEN: a reader opens the figures
    // THEN: they count them, add up what was won lately, and say why the others were lost
    await expectFiguresOfTheDemo(page)
  }
)

test(
  'APP-TEMPLATE-CRM-READ-THE-FIGURES-REGRESSION: a reader knows where the business stands',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-207: the figures', () => expectFiguresOfTheDemo(page))
  }
)
