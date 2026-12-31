/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { NORA, opened, part, press, say, useTemplate } from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: the app without its demo
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-014)
 *
 * These criteria only read: the app stays empty from the first to the last.
 */

const app = useTemplate({ demo: false })

async function expectTodaySaysWhereToStart(page: Page): Promise<void> {
  const nora = await app.as(page, NORA)
  const start = part(page, say('start.title'))
  await nora.open('/today')
  await press(start, say('bring.title'))
  await expect(page).toHaveURL(/\/bring-in/)
  await nora.open('/today')
  await press(start, say('action.add-contact'))
  await expect(page).toHaveURL(/\/contacts\?/)
  await expect(opened(page).getByRole('textbox', { name: say('field.name') })).toBeVisible()
}

async function expectEmptyListsSayWhatToDo(page: Page): Promise<void> {
  const nora = await app.as(page, NORA)
  const pages = {
    '/tasks': 'tasks.empty',
    '/calls': 'activities.empty',
    '/contacts': 'contacts.empty',
    '/companies': 'companies.empty',
    '/deals': 'deals.column-empty',
    '/deals/list': 'deals.empty',
    '/enquiries': 'enquiries.empty',
    '/figures': 'figures.stage-empty',
    '/bin': 'bin.empty',
  }
  for (const [path, message] of Object.entries(pages)) {
    await nora.open(path)
    await expect(page.getByRole('main').getByText(say(message)).first()).toBeVisible()
  }
}

test(
  'APP-TEMPLATE-CRM-205: with no demo, Today says to start with the people I know, and leads to both ways of adding them',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: an app with nobody in it
    // WHEN: its owner opens Today
    // THEN: it says to start with the people she knows, from a file or by hand
    await expectTodaySaysWhereToStart(page)
  }
)

test(
  'APP-TEMPLATE-CRM-206: with no demo, every list says what it is for and what to do next',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: an app with nothing in it
    // WHEN: its owner opens each list, the board, the figures and the bin
    // THEN: each says so in a sentence, with what to do next
    await expectEmptyListsSayWhatToDo(page)
  }
)

test(
  'APP-TEMPLATE-CRM-START-WITH-NOTHING-REGRESSION: the owner of an empty app is told where to start',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-205: Today says where to start', () =>
      expectTodaySaysWhereToStart(page))

    await test.step('APP-TEMPLATE-CRM-206: every list says what to do', () =>
      expectEmptyListsSayWhatToDo(page))
  }
)
