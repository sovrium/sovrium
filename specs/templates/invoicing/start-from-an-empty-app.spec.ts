/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { AGATHE, openAs, useOffice } from './fernoise'
import type { Office } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: start from an empty app
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-010),
 * the first day, without the demo.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** APP-TEMPLATE-INVOICING-048 */
async function expectFirstDayPages(office: Office, page: Page): Promise<void> {
  for (const [path, said] of [
    ['/who-owes-me', 'Nobody owes you anything today.'],
    ['/quotes', 'No quote yet.'],
    ['/invoices', 'No invoice yet.'],
    ['/clients', 'Your clients appear here'],
    ['/products', 'Save what you sell often'],
    ['/bills', 'Drop a bill here'],
  ] as const) {
    await openAs(page, office, AGATHE, path)
    await expect(page.getByText(said).first(), path).toBeVisible()
  }
}

test.describe('US-TEMPLATE-INVOICING-010: Start from an empty app', () => {
  const office = useOffice({ demo: false })

  test(
    'APP-TEMPLATE-INVOICING-048: each page with nothing in it yet says what to do next',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the app without its demo
      // WHEN: Agathe opens each page
      // THEN: each says in words what goes there and how to start
      await expectFirstDayPages(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-START-FROM-AN-EMPTY-APP-REGRESSION: Start from an empty app',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-048: each page with nothing in it yet says what to do next', async () => {
        await expectFirstDayPages(office(), page)
      })
    }
  )
})
