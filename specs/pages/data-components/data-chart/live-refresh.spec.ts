/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a chart's live refresh: a `chart` bound to a table follows it for a
 * signed-in reader, over the page's one connection, with no key.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-chart/live-refresh.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CHART-LIVE-REFRESH
 *
 * No key asks for this, and a table is never polled on a timer.
 *
 * A new category is the change asserted: it adds a bar, which is countable,
 * where a taller bar would need a pixel reading.
 *
 * "Without a reload" is checked, not assumed: a marker is set on `window`
 * before the change, and a reload would erase it.
 */

const CATEGORIES = ['Travel', 'Meals', 'Software', 'Training'] as const

const spendApp = () =>
  ({
    name: 'chart-live-refresh',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'expenses',
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          update: 'authenticated' as const,
        },
        fields: [
          { name: 'description', type: 'single-line-text' as const },
          { name: 'category', type: 'single-select' as const, options: [...CATEGORIES] },
          { name: 'amount', type: 'decimal' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'spend',
        path: '/spend',
        meta: { lang: 'en-US', title: 'Spend', description: 'Expenses by category' },
        components: [
          {
            type: 'chart' as const,
            props: { 'data-testid': 'spend-by-category', className: 'h-64' },
            dataSource: { table: 'expenses' },
            chartType: 'bar' as const,
            chartAggregate: { function: 'count' as const, groupBy: 'category' },
          },
        ],
      },
    ],
  }) as const

const SEED = [
  `INSERT INTO expenses (description, category, amount) VALUES
    ('Train to Lyon', 'Travel', 86.4),
    ('Client lunch', 'Meals', 64.5),
    ('Design tool seat', 'Software', 15)`,
]

/** Opens the spend page, waits for its three bars, and marks the document. */
const openSpend = async (page: Page) => {
  await page.goto('/spend')
  const bars = page.getByTestId('spend-by-category').locator('rect[data-bar-key]')
  await expect(bars).toHaveCount(3)
  await page.evaluate(() => {
    ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
  })
  return bars
}

const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-LIVE-REFRESH: Live refresh', () => {
  test(
    'APP-CHART-LIVE-REFRESH-001: a chart follows its table for a signed-in reader and draws a new category recorded elsewhere, without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a bar chart of expenses per category, three bars
      await startServerWithSchema(spendApp())
      await executeQuery(SEED)
      await createAuthenticatedMember({ email: 'ines@finance.example' })

      // AND: the page's connection, which carries the changes to `expenses` is awaited before writing
      const bars = await openSpend(page)
      await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)

      // WHEN: a training expense is recorded through the records API
      const created = await page.request.post('/api/tables/expenses/records', {
        data: { description: 'Accessibility course', category: 'Training', amount: 420 },
      })
      expect(created.ok(), `create failed: ${created.status()}`).toBe(true)

      // THEN: the chart draws a fourth bar for it, in the same document
      await expect(bars).toHaveCount(4, { timeout: 10_000 })
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
    }
  )

  test(
    'APP-CHART-LIVE-REFRESH-REGRESSION: a spend chart follows new expenses live',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await test.step('APP-CHART-LIVE-REFRESH-001: a chart draws a new category recorded elsewhere', async () => {
        await startServerWithSchema(spendApp())
        await executeQuery(SEED)
        await createAuthenticatedMember({ email: 'ines@finance.example' })
        const bars = await openSpend(page)
        await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)
        const created = await page.request.post('/api/tables/expenses/records', {
          data: { description: 'Accessibility course', category: 'Training', amount: 420 },
        })
        expect(created.ok()).toBe(true)
        await expect(bars).toHaveCount(4, { timeout: 10_000 })
        expect(await isSameDocument(page)).toBe(true)
      })
    }
  )
})
