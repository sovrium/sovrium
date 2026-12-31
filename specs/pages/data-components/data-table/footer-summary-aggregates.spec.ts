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
 * E2E specs for the table's **footer summary aggregates**.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-SUMMARY
 *
 * ## What a summary describes
 *
 * The grid pages server-side (`manualPagination: true`, and the query sends `page` + `limit`), so
 * the records the island holds are the rows of the CURRENT PAGE. A summary describes the whole
 * VIEW: a footer that reported one page of it would be wrong in the direction that looks plausible,
 * since nothing on screen would say so.
 *
 * `APP-PAGES-DATATABLE-022` (`display-and-layout.spec.ts`) asserts that the footer is visible and
 * carries its LABELS. **These specs assert the whole-view number.**
 *
 * ## The fixture is built so page 1 disagrees with the view on every function
 *
 * Seven rows at `pageSize: 3`. Amounts are 10, 20, 30, 5, 100, 30, 15 in row
 * order, so page 1 holds 10, 20, 30:
 *
 * | function | page 1 | whole view |
 * | -------- | ------ | ---------- |
 * | `count`  | 3      | **7**      |
 * | `sum`    | 60     | **210**    |
 * | `avg`    | 20     | **30**     |
 * | `min`    | 10     | **5**      |
 * | `max`    | 30     | **100**    |
 *
 * Both extremes sit on page 2 deliberately: a `min`/`max` fixture whose extreme happens to fall on
 * the first page cannot fail.
 *
 * ## Where the figure is computed
 *
 * `?aggregate=field:op,…` is parsed (`param-parsers.ts`), reaches `repo.computeAggregations`, and
 * runs as SQL over the whole filtered table. These specs state the required OUTCOME and leave the
 * mechanism open: any correct whole-view reduction satisfies them.
 *
 * Single-dialect (postgres default): the footer is drawn client-side.
 */

/**
 * The value a named summary cell displays.
 *
 * The footer renders `{label}: {value}` into one `<td>` per declared summary
 * item, with no per-column alignment and no field attribute, so the label is the
 * only handle. Returning the trailing token — rather than asserting a substring
 * of the whole cell — means `expect` compares the rendered number itself and a
 * failure reads as `210 vs 60` instead of "text not found".
 */
const summaryValue = async (page: Page, label: string): Promise<string> => {
  const cell = page.locator('[data-summary] td').filter({ hasText: label })
  await expect(cell).toHaveCount(1)
  const text = (await cell.innerText()).trim()
  const match = /:\s*(.+)$/.exec(text)
  if (!match?.[1]) throw new Error(`Summary "${label}" rendered no value: "${text}"`)
  return match[1].trim()
}

// ---------------------------------------------------------------------------
// Fixture — 7 rows over 3 pages, every aggregate differing between page and view.
// ---------------------------------------------------------------------------

const summaryApp = {
  name: 'data-table-summary-app',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'units', type: 'integer' },
        { name: 'price', type: 'decimal', precision: 2 },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'orders',
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Order directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders', sort: [{ field: 'reference', direction: 'asc' }] },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'units', label: 'Units' },
            { field: 'price', label: 'Price', format: 'currency' },
          ],
          pagination: { pageSize: 3 },
          summary: [
            { field: 'reference', function: 'count', label: 'Orders' },
            { field: 'units', function: 'sum', label: 'Total units' },
            { field: 'units', function: 'avg', label: 'Average units' },
            { field: 'units', function: 'min', label: 'Smallest order' },
            { field: 'units', function: 'max', label: 'Largest order' },
            { field: 'price', function: 'sum', label: 'Revenue' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Amounts chosen so page 1 (ORD-1..3) disagrees with the view on all five functions, and both
 * extremes fall on page 2. Prices are chosen so their exact sum is 207.80 while the IEEE-754
 * running total is 207.79999999999995 — a float artefact the footer must not print.
 */
const ORDER_ROWS = [
  `INSERT INTO orders (reference, units, price) VALUES
     ('ORD-1', 10, 10.1),
     ('ORD-2', 20, 20.2),
     ('ORD-3', 30, 30.3),
     ('ORD-4', 5, 0.4),
     ('ORD-5', 100, 100.5),
     ('ORD-6', 30, 30.6),
     ('ORD-7', 15, 15.7)`,
]

const gridReady = async (page: Page): Promise<void> => {
  await page.goto('/orders')
  await expect(page.getByRole('table')).toBeVisible()
  // Page 1 holds exactly the first three rows; wait for the last of them so the
  // hydrated island has replaced the SSR skeleton before the footer is read.
  await expect(page.getByRole('row').filter({ hasText: 'ORD-3' })).toBeVisible()
}

/** The specimen-rows endpoint is admin-gated, so the system binding needs a caller. */
const ADMIN_USER = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Summary Admin',
}

/**
 * The read-endpoint counterpart of {@link summaryApp}: no tables of its own, one
 * grid bound to a system endpoint, one `sum` over a numeric column.
 *
 * The design-system fixture rows are used because they are a platform constant
 * with a real number on every row — three amounts of three different magnitudes,
 * so a sum cannot coincide with a count, a max, or any one row's value.
 */
const endpointSummaryApp = {
  name: 'summary-endpoint-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  pages: [
    {
      id: '1',
      name: 'report',
      path: '/',
      meta: { lang: 'en-US', title: 'Report', description: 'Report' },
      components: [
        {
          type: 'table' as const,
          props: { 'data-testid': 'grid' },
          dataSource: {
            system: { endpoint: '/api/admin/design-system/specimen-rows' },
          },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'amount', label: 'Amount' },
          ],
          summary: [{ field: 'amount', function: 'sum' as const, label: 'Total' }],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-SUMMARY: footer summary aggregates', () => {
  test(
    'APP-PAGES-DATATABLE-SUMMARY-001: count reports every row in the view, not the rows on the current page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 7 orders in a grid paginated 3 to a page, with a count summary
      await startServerWithSchema(summaryApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: the footer counts the VIEW. The length of the page would be indistinguishable from a
      // correct answer to anyone who has not counted the table by hand.
      expect(await summaryValue(page, 'Orders')).toBe('7')

      // AND: the page really is showing only 3 of them, so the assertion above is
      // measuring the gap between page and view rather than a table that happens
      // to fit on one screen.
      await expect(page.getByRole('row').filter({ hasText: /ORD-\d/ })).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SUMMARY-002: sum totals every row in the view, not the rows on the current page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: units of 10, 20, 30, 5, 100, 30, 15 — page 1 holds the first three
      await startServerWithSchema(summaryApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: the total is the view's 210, not the page's 60.
      expect(await summaryValue(page, 'Total units')).toBe('210')
    }
  )

  test(
    'APP-PAGES-DATATABLE-SUMMARY-003: avg, min and max are taken across the view, including rows on later pages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the smallest order (5) and the largest (100) both sit on page 2
      await startServerWithSchema(summaryApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: the average is the view's 30, not the page's 20.
      expect(await summaryValue(page, 'Average units')).toBe('30')

      // AND: the extremes are the view's. Both are off page 1 on purpose — a fixture whose min and
      // max happen to land on the first page cannot fail.
      expect(await summaryValue(page, 'Smallest order')).toBe('5')
      expect(await summaryValue(page, 'Largest order')).toBe('100')
    }
  )

  test(
    'APP-PAGES-DATATABLE-SUMMARY-004: paging through the grid leaves every summary unchanged',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the grid on page 1
      await startServerWithSchema(summaryApp)
      await executeQuery(ORDER_ROWS)
      await gridReady(page)

      const onFirstPage = {
        count: await summaryValue(page, 'Orders'),
        sum: await summaryValue(page, 'Total units'),
        max: await summaryValue(page, 'Largest order'),
      }

      // WHEN: the reader moves to the second page
      await page.getByRole('button', { name: 'Next page' }).click()
      await expect(page.getByRole('row').filter({ hasText: 'ORD-4' })).toBeVisible()

      // THEN: the summaries have not moved. A summary describes the view, so it is invariant under
      // paging.
      expect(await summaryValue(page, 'Orders')).toBe(onFirstPage.count)
      expect(await summaryValue(page, 'Total units')).toBe(onFirstPage.sum)
      expect(await summaryValue(page, 'Largest order')).toBe(onFirstPage.max)

      // AND: they are still the view's values, not merely stable at the wrong one.
      expect(await summaryValue(page, 'Orders')).toBe('7')
      expect(await summaryValue(page, 'Total units')).toBe('210')
      expect(await summaryValue(page, 'Largest order')).toBe('100')
    }
  )

  test(
    'APP-PAGES-DATATABLE-SUMMARY-005: a summary over a formatted column is displayed in that column format, free of float artefacts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: prices of 10.1, 20.2, 30.3, 0.4, 100.5, 30.6 and 15.7 on a column
      // declaring `format: currency`
      await startServerWithSchema(summaryApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the total is formatted like the column it summarises, `format: currency` included.
      // The exact sum is 207.80; accumulated left to right in IEEE-754 it is 207.79999999999995,
      // which is what a raw `{value}` would print.
      expect(await summaryValue(page, 'Revenue')).toBe('$207.80')

      // AND: the cells the summary is derived from are themselves formatted, so
      // the footer is consistent with the column above it rather than merely
      // rounded.
      await expect(
        page.getByRole('row').filter({ hasText: 'ORD-1' }).locator('[data-field="price"]')
      ).toHaveText('$10.10')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized pass over the same grid.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-SUMMARY-REGRESSION: every summary function describes the whole view, stays invariant under paging, and renders in its column format',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      await startServerWithSchema(summaryApp)
      await executeQuery(ORDER_ROWS)
      await gridReady(page)

      await test.step('APP-PAGES-DATATABLE-SUMMARY-001: count reports the view', async () => {
        expect(await summaryValue(page, 'Orders')).toBe('7')
        await expect(page.getByRole('row').filter({ hasText: /ORD-\d/ })).toHaveCount(3)
      })

      await test.step('APP-PAGES-DATATABLE-SUMMARY-002: sum totals the view', async () => {
        expect(await summaryValue(page, 'Total units')).toBe('210')
      })

      await test.step('APP-PAGES-DATATABLE-SUMMARY-003: avg, min and max span later pages', async () => {
        expect(await summaryValue(page, 'Average units')).toBe('30')
        expect(await summaryValue(page, 'Smallest order')).toBe('5')
        expect(await summaryValue(page, 'Largest order')).toBe('100')
      })

      await test.step('APP-PAGES-DATATABLE-SUMMARY-005: a formatted column formats its summary', async () => {
        expect(await summaryValue(page, 'Revenue')).toBe('$207.80')
      })

      await test.step('APP-PAGES-DATATABLE-SUMMARY-004: paging leaves every summary unchanged', async () => {
        await page.getByRole('button', { name: 'Next page' }).click()
        await expect(page.getByRole('row').filter({ hasText: 'ORD-4' })).toBeVisible()
        expect(await summaryValue(page, 'Orders')).toBe('7')
        expect(await summaryValue(page, 'Total units')).toBe('210')
        expect(await summaryValue(page, 'Largest order')).toBe('100')
        expect(await summaryValue(page, 'Revenue')).toBe('$207.80')
      })

      {
        await test.step('APP-PAGES-DATATABLE-SUMMARY-REGRESSION-2: a summary over a read endpoint totals the feed the endpoint serves', async () => {
          await startServerWithSchema(endpointSummaryApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN_USER,
          })
          await signIn({ email: ADMIN_USER.email, password: ADMIN_USER.password })
          await page.goto('/')
        })

        await test.step('APP-PAGES-DATATABLE-SUMMARY-006: the footer carries the endpoint total, not a placeholder', async () => {
          const grid = page.getByTestId('grid')
          await expect(grid.getByRole('row')).not.toHaveCount(0)

          const body = (await (
            await page.request.get('/api/admin/design-system/specimen-rows')
          ).json()) as { items: readonly Record<string, unknown>[] }
          const expectedTotal = body.items.reduce((sum, row) => sum + Number(row['amount'] ?? 0), 0)
          expect(
            expectedTotal,
            'the fixture carried no amounts, so this proves nothing'
          ).toBeGreaterThan(0)

          const footer = grid.locator('[data-summary-row], tfoot').first()
          await expect(footer).toContainText('Total')
          await expect(
            footer,
            'the summary drew a placeholder where the aggregate belongs'
          ).not.toContainText('—')
          await expect(footer).toContainText(String(expectedTotal))
        })
      }
    }
  )

  /**
   * `summary[]` over a read-endpoint binding resolves its figure as it does over a table.
   *
   * ─── WHY THIS AGGREGATES RATHER THAN REFUSING ──────────────────────────────
   *
   * `kpi.sparkline` on a system binding is refused, and the difference between the two is worth
   * stating.
   *
   * A KPI's system arm is `{ endpoint, valuePath }` — it reads ONE SCALAR and
   * has no rows at all, so a sparkline's `field` and `groupBy` name nothing that
   * could exist, and the honest answer is to refuse the combination at decode.
   *
   * A table's system arm fetches ROWS. `summary[]` names a `field` and a `function`, and the rows
   * it reduces are sitting in the response.
   *
   * ─── AND WHAT THE FIGURE CLAIMS ────────────────────────────────────────────
   *
   * The aggregate of what the endpoint serves for this binding WITHOUT the
   * grid's page window: same endpoint, same static params, same sort, same
   * search term, no `page` / `limit` / `cursor` of the grid's own. So it is the
   * whole feed rather than the page on screen, and it does not move when the
   * reader turns the page.
   *
   * Two windows deliberately survive, and neither is the grid's paging: a
   * `limit` the BINDING declares (`system.query.limit`) is the author naming the
   * feed's size, and a feed walked by CURSOR keeps its cursor, since dropping one
   * asks for the first page rather than for everything.
   *
   * This asserts it the way the criterion has to be asserted — by reading the
   * endpoint back UNWINDOWED and comparing digit for digit — so a figure that
   * merely appeared would not satisfy it.
   */
  test(
    'APP-PAGES-DATATABLE-SUMMARY-006: should aggregate over the rows a read endpoint returned, not print an em-dash',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a grid bound to a read endpoint, with a summary over a numeric
      // column
      await startServerWithSchema(endpointSummaryApp, { adminBootstrap: ADMIN_USER })
      await signIn({ email: ADMIN_USER.email, password: ADMIN_USER.password })
      await page.goto('/')

      const grid = page.getByTestId('grid')
      await expect(grid.getByRole('row')).not.toHaveCount(0)

      // WHEN: the rows the endpoint actually returned are read back
      const body = (await (
        await page.request.get('/api/admin/design-system/specimen-rows')
      ).json()) as { items: readonly Record<string, unknown>[] }
      const expectedTotal = body.items.reduce((sum, row) => sum + Number(row['amount'] ?? 0), 0)
      expect(
        expectedTotal,
        'the fixture carried no amounts, so this proves nothing'
      ).toBeGreaterThan(0)

      // THEN: the footer carries the figure, not an em-dash beside a label.
      const footer = grid.locator('[data-summary-row], tfoot').first()
      await expect(footer, 'the grid drew no summary row').toBeVisible()
      await expect(footer).toContainText('Total')
      await expect(
        footer,
        'the summary drew a placeholder where the aggregate belongs'
      ).not.toContainText('—')

      // AND: the figure is the aggregate of what came back, digit for digit. A
      // number that merely appeared would satisfy the em-dash assertion above
      // and still be wrong.
      await expect(footer).toContainText(String(expectedTotal))
    }
  )
})
