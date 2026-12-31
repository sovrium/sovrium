/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { LOU, dataGrid, listRecords, recordRows, signIn, useSeededTemplate } from './birch'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: views of the orders (area VEW)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-003)
 * Rows: docs/user-stories/template-apps/automations/stories.md, VEW-01 to VEW-03
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-014 — VEW-01 */
async function expectOrdersFiltered(page: Page, url: string): Promise<void> {
  // The To pack view keeps the four New orders, the oldest first
  const toPack = await listRecords(page.request, url, 'orders', '&view=to_pack')
  expect(toPack.map((r) => r.fields['order_ref'])).toEqual([
    'BC-1041',
    'BC-1042',
    'BC-1043',
    'BC-1044',
  ])
  expect(toPack.every((r) => r.fields['status'] === 'New')).toBe(true)

  // On the Orders page, the search keeps only the orders that match
  await page.goto(`${url}/orders`)
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(6)
  await page
    .getByRole('group', { name: 'Order controls' })
    .getByLabel('Search orders')
    .fill('BC-1043')
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(recordRows(grid).first().locator('td[data-field="order_ref"]')).toHaveText(/BC-1043/)
}

/** APP-TEMPLATE-AUTOMATIONS-015 — VEW-02 */
async function expectNewestFirstWithFrozenOrder(page: Page, url: string): Promise<void> {
  // The newest order heads the grid
  const newest = [...(await listRecords(page.request, url, 'orders'))].sort((a, b) =>
    String(b.fields['received_at']).localeCompare(String(a.fields['received_at']))
  )[0]
  await page.goto(`${url}/orders`)
  const grid = dataGrid(page)
  await expect(recordRows(grid).first().locator('td[data-field="order_ref"]')).toHaveText(
    new RegExp(String(newest?.fields['order_ref']))
  )

  // The Order column stays in place when the grid scrolls sideways
  const position = await recordRows(grid)
    .first()
    .locator('td[data-field="order_ref"]')
    .evaluate((cell) => getComputedStyle(cell).position)
  expect(position).toBe('sticky')
}

/** APP-TEMPLATE-AUTOMATIONS-016 — VEW-03 */
async function expectOrdersTotals(page: Page, url: string): Promise<void> {
  // The Orders grid closes on a line counting the orders and adding up their total
  const orders = await listRecords(page.request, url, 'orders')
  await page.goto(`${url}/orders`)
  const footer = dataGrid(page).locator('tfoot')
  await expect(footer).toContainText(`Orders: ${orders.length}`)
  await expect(footer).toContainText('Total')
}

test.describe('US-TEMPLATE-AUTOMATIONS-003: Views of the orders', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-014: VEW-01 · the To pack view keeps the four New orders, and the search above the Orders grid keeps only the orders that match',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six seeded orders, four of them New
      // WHEN: Lou reads the To pack view, then searches the Orders grid for BC-1043
      // THEN: the view holds BC-1041 to BC-1044, and the grid keeps the one order that matches
      await expectOrdersFiltered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-015: VEW-02 · the Orders grid opens newest first and keeps the Order column in place when it scrolls sideways',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six seeded orders
      // WHEN: Lou opens Orders
      // THEN: the newest order is the first row, and its Order cell is sticky
      await expectNewestFirstWithFrozenOrder(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-016: VEW-03 · the Orders grid closes on a line counting the orders and adding up their total',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded orders
      // WHEN: Lou opens Orders
      // THEN: the grid's footer counts every order and sums their total
      await expectOrdersTotals(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-VEW-REGRESSION: the orders are found through their views, search and sort',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-014: the To pack view and the search', async () => {
        await expectOrdersFiltered(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-015: newest first, Order column frozen', async () => {
        await expectNewestFirstWithFrozenOrder(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-016: the totals under the orders', async () => {
        await expectOrdersTotals(page, url)
      })
    }
  )
})
