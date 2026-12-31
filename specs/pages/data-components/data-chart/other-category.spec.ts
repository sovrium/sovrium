/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for folding a chart's smallest categories into one
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-CHART-OTHER-CATEGORY
 * Source: src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts
 *         → limit, otherLabel
 *
 * Revenue by product line over seven lines. With `limit: 3`, the donut draws
 * the three largest lines and one "Autres" slice holding the sum of the four
 * smallest; the legend is the oracle, read as text, because it names each
 * slice and its share in a form a test can hold exactly.
 */

const SALES_SEED = [
  "INSERT INTO sales (id, line, amount) VALUES (100, 'Bookbinding', 5200)",
  "INSERT INTO sales (id, line, amount) VALUES (101, 'Restoration', 3100)",
  "INSERT INTO sales (id, line, amount) VALUES (102, 'Gilding', 1800)",
  "INSERT INTO sales (id, line, amount) VALUES (103, 'Boxes', 600)",
  "INSERT INTO sales (id, line, amount) VALUES (104, 'Workshops', 500)",
  "INSERT INTO sales (id, line, amount) VALUES (105, 'Paper', 300)",
  "INSERT INTO sales (id, line, amount) VALUES (106, 'Repairs', 200)",
]

const salesApp = (aggregate: Record<string, unknown>) => ({
  name: 'bindery-sales',
  tables: [
    {
      id: 1,
      name: 'sales',
      fields: [
        { id: 1, name: 'line', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'sales',
      path: '/sales',
      meta: { lang: 'fr-FR', title: 'Ventes', description: 'Ventes par ligne' },
      components: [
        {
          type: 'chart',
          chartType: 'donut',
          props: { 'aria-label': 'Revenue by line' },
          dataSource: { table: 'sales' },
          chartAggregate: { function: 'sum', field: 'amount', groupBy: 'line', ...aggregate },
          legend: { visible: true },
        },
      ],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-OTHER-CATEGORY: The Other category', () => {
  test(
    'APP-PAGES-DATA-CHART-OTHER-001: should draw the largest categories up to the limit and fold the rest into one named category holding their sum',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: seven product lines and a donut limited to three
      await startServerWithSchema(salesApp({ limit: 3, otherLabel: 'Autres' }))
      for (const statement of SALES_SEED) await executeQuery(statement)

      // WHEN: the page loads
      await page.goto('/sales')

      // THEN: the legend names four slices, the last one "Autres"
      const legend = page.locator('[data-component-type="chart"]').getByRole('list')
      await expect(legend.getByRole('listitem')).toHaveText([
        /Bookbinding/,
        /Restoration/,
        /Gilding/,
        /Autres/,
      ])

      // AND: the four smallest lines are not slices of their own
      await expect(legend).not.toContainText('Paper')
      await expect(legend).not.toContainText('Repairs')
    }
  )

  test(
    'APP-PAGES-DATA-CHART-OTHER-002: should draw every category when no limit is set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the same donut with no limit
      await startServerWithSchema(salesApp({}))
      for (const statement of SALES_SEED) await executeQuery(statement)

      // WHEN: the page loads
      await page.goto('/sales')

      // THEN: seven slices are listed and none is "Other"
      const legend = page.locator('[data-component-type="chart"]').getByRole('list')
      await expect(legend.getByRole('listitem')).toHaveCount(7)
      await expect(legend).not.toContainText('Other')
    }
  )

  test(
    'APP-PAGES-DATA-CHART-OTHER-REGRESSION: a manager reads revenue by line as its biggest parts and the rest',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      await test.step('APP-PAGES-DATA-CHART-OTHER-002: without a limit every line is drawn', async () => {
        await startServerWithSchema(salesApp({}))
        for (const statement of SALES_SEED) await executeQuery(statement)
        await page.goto('/sales')
        await expect(
          page.locator('[data-component-type="chart"]').getByRole('listitem')
        ).toHaveCount(7)
      })

      await test.step('APP-PAGES-DATA-CHART-OTHER-001: with a limit the tail is folded', async () => {
        // A second boot inside one test keeps the database: the seven lines are still there.
        await startServerWithSchema(salesApp({ limit: 3, otherLabel: 'Autres' }))
        await page.goto('/sales')
        await expect(
          page.locator('[data-component-type="chart"]').getByRole('listitem')
        ).toHaveCount(4)
      })
    }
  )
})
