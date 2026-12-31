/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the table's **per-group summary aggregates**.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUP-SUMMARY
 *
 * ## What a group's numbers describe
 *
 * A grouped grid renders a header per group with its value and its count. Both the count and the
 * group's aggregates describe the whole VIEW, not the rows of that group that happened to land on
 * the open page: otherwise a stage's size would move on every page turn.
 *
 * The server computes them over the full filtered record list, before the page is cut from it
 * (`groups: [{ name, count, aggregations }]`).
 *
 * ## The rule these specs encode
 *
 * **A declared `summary` describes whatever the grid presents as a whole; when the grid is grouped,
 * it additionally describes each group.** There is no extra key: the per-group row is emergent from
 * `groupBy` + `summary`.
 *
 * Two consequences carry their own specs because both are easy to get wrong:
 *
 * - **The footer survives grouping** (-004). A grouped request must bring back the whole-view
 *   aggregates as well as the groups', or every footer cell would render `—` (`PENDING_VALUE`).
 * - **Groups follow the page; numbers follow the view** (-005). A group with no
 *   row on the open page renders no header: `lost (1)` with nothing beneath it is
 *   a worse answer than its absence.
 *
 * ## How the fixture makes every assertion falsifiable
 *
 * Eight rows at `pageSize: 3`, sorted by reference, so page 1 holds ORD-1..3:
 *
 * | scope             | Orders | Net units | Top discount | Revenue    |
 * | ----------------- | ------ | --------- | ------------ | ---------- |
 * | `open` on page 1  | 2      | 30        | 3            | $30.30     |
 * | `open` in view    | **4**  | **75**    | **9**        | **$71.30** |
 * | `won` on page 1   | 1      | 30        | 2            | $30.30     |
 * | `won` in view     | **3**  | **145**   | **8**        | **$146.50**|
 * | whole view        | **8**  | **227**   | 9            | **$225.50**|
 *
 * Every group disagrees with its own page slice on every function, so a client-side reduction over
 * the page's rows cannot pass. Both discount extremes sit off page 1 deliberately — a `max` fixture
 * whose extreme happens to land on the first page cannot fail. The `lost` group is absent from page
 * 1 entirely, which is what -005 measures. The whole-view totals differ from every group's on
 * Orders, Net units and Revenue, so -004's distinctness assertion cannot be satisfied by a footer
 * that has silently started echoing one group.
 *
 * `open`'s revenue is also the float trap: 10.10 + 20.20 + 0.40 + 40.60
 * accumulated left to right in IEEE-754 is 71.29999999999999, which is what a
 * raw `{value}` prints (-006).
 *
 * These specs state the required OUTCOME and leave the mechanism open: any correct whole-view
 * partition satisfies them.
 *
 * Single-dialect (postgres default): the partition runs over rows the repository
 * has already returned, and the columns involved are plain portable types.
 */

// ---------------------------------------------------------------------------
// Fixture — 8 rows over 3 pages, every group disagreeing with its page slice.
// ---------------------------------------------------------------------------

const groupSummaryApp = {
  name: 'data-table-group-summary-app',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'stage', type: 'single-line-text' },
        { name: 'units', type: 'integer' },
        { name: 'discount', type: 'integer' },
        { name: 'price', type: 'decimal', precision: 2 },
      ],
      // Grouping is configuration on the table: the grid binds this view.
      views: [
        {
          id: 'orders_by_stage',
          name: 'Orders by stage',
          sorts: [{ field: 'reference', direction: 'asc' }],
          groupBy: { field: 'stage', direction: 'asc' },
        },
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
          dataSource: { table: 'orders', view: 'orders_by_stage' },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'stage', label: 'Stage' },
            { field: 'units', label: 'Units' },
            { field: 'discount', label: 'Discount' },
            { field: 'price', label: 'Price', format: 'currency' },
          ],
          pagination: { pageSize: 3 },
          // One summary per column: a second summary on the same column cannot be
          // aligned within a single group row, and the group's totals have to live
          // in the row that survives collapse (-007).
          summary: [
            { field: 'reference', function: 'count', label: 'Orders' },
            { field: 'units', function: 'sum', label: 'Net units' },
            { field: 'discount', function: 'max', label: 'Top discount' },
            { field: 'price', function: 'sum', label: 'Revenue' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Stage membership and amounts are chosen so each group's page-1 slice disagrees
 * with its whole-view answer on every declared function, and so `lost` has no row
 * on page 1 at all.
 */
const ORDER_ROWS = [
  `INSERT INTO orders (reference, stage, units, discount, price) VALUES
     ('ORD-1', 'open', 10, 3, 10.10),
     ('ORD-2', 'open', 20, 1, 20.20),
     ('ORD-3', 'won',  30, 2, 30.30),
     ('ORD-4', 'open',  5, 9, 0.40),
     ('ORD-5', 'won', 100, 8, 100.50),
     ('ORD-6', 'open', 40, 4, 40.60),
     ('ORD-7', 'won',  15, 6, 15.70),
     ('ORD-8', 'lost',  7, 5, 7.70)`,
]

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The `<tbody>` wrapping one group — its header row plus that group's data rows. */
const groupBody = (page: Page, stage: string): Locator =>
  page.locator(`tbody[data-group="${stage}"]`)

/** The group's own row: the one that names it, counts it, and survives collapse. */
const groupHeader = (page: Page, stage: string): Locator =>
  groupBody(page, stage).locator('[data-group-header]')

/**
 * The value one group displays for one declared summary.
 *
 * Returns the trailing token rather than asserting a substring of the cell, so a
 * failure reads as `75 vs 30` instead of "text not found". The optional `label: `
 * prefix is stripped when present: whether the group row repeats the footer's
 * label or leans on the column header above it is a presentation choice these
 * specs deliberately leave open.
 */
const groupSummaryValue = async (page: Page, stage: string, field: string): Promise<string> => {
  const cell = groupBody(page, stage).locator(`[data-group-summary-field="${field}"]`)
  await expect(cell).toHaveCount(1)
  const text = (await cell.innerText()).trim()
  const match = /:\s*(.+)$/.exec(text)
  return (match?.[1] ?? text).trim()
}

/** The footer's value for one declared summary — the whole-view answer. */
const footerSummaryValue = async (page: Page, field: string): Promise<string> => {
  const cell = page.locator(`[data-summary] [data-summary-field="${field}"]`)
  await expect(cell).toHaveCount(1)
  const text = (await cell.innerText()).trim()
  const match = /:\s*(.+)$/.exec(text)
  return (match?.[1] ?? text).trim()
}

/**
 * Whether a cell sits under a column, measured geometrically rather than by DOM
 * index. The group-name cell is free to span several columns, which makes
 * `cellIndex` disagree with the visual column — so the honest reading of "under
 * the column it describes" is where the pixels land.
 */
const sitsUnderColumn = async (cell: Locator, header: Locator): Promise<boolean> => {
  const cellBox = await cell.boundingBox()
  const headerBox = await header.boundingBox()
  if (!cellBox || !headerBox) return false
  const centre = cellBox.x + cellBox.width / 2
  return centre >= headerBox.x && centre <= headerBox.x + headerBox.width
}

const gridReady = async (page: Page): Promise<void> => {
  await page.goto('/orders')
  await expect(page.getByRole('table')).toBeVisible()
  // Page 1 holds exactly ORD-1..3; wait for the last of them so the hydrated
  // island has replaced the SSR skeleton before any group is read.
  await expect(page.getByRole('row').filter({ hasText: 'ORD-3' })).toBeVisible()
}

const nextPage = async (page: Page, landmarkRow: string): Promise<void> => {
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('row').filter({ hasText: landmarkRow })).toBeVisible()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUP-SUMMARY: per-group summary aggregates', () => {
  test(
    'APP-PAGES-DATATABLE-GROUPSUMMARY-001: each group renders the declared summaries over its whole-view rows, under the column each describes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid grouped by stage, declaring four summaries, paged 3 at a time
      await startServerWithSchema(groupSummaryApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: the `open` group carries every declared summary, answered over its four rows in the
      // view rather than the two on this page.
      expect(await groupSummaryValue(page, 'open', 'units')).toBe('75')
      expect(await groupSummaryValue(page, 'open', 'discount')).toBe('9')

      // AND: the page really is showing only two of that group's rows, so the
      // assertion above measures the gap between page and view rather than a
      // group that happens to fit on one screen.
      await expect(groupBody(page, 'open').locator('tr[data-row-id]')).toHaveCount(2)

      // AND: a second group answers for itself, not for the grid. A single total
      // repeated in every group header would satisfy `open` alone.
      expect(await groupSummaryValue(page, 'won', 'units')).toBe('145')

      // AND: each value sits under the column it describes. Measured from the
      // rendered geometry so a group-name cell spanning several columns — the
      // shape the collapse toggle already uses — stays free to do so.
      const unitsCell = groupBody(page, 'open').locator('[data-group-summary-field="units"]')
      const unitsHeader = page.getByRole('columnheader', { name: 'Units' })
      expect(await sitsUnderColumn(unitsCell, unitsHeader)).toBe(true)
    }
  )

  test(
    'APP-PAGES-DATATABLE-GROUPSUMMARY-002: a declared count summary answers per group and agrees with the group header',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: `open` holds four rows, two of which are on later pages
      await startServerWithSchema(groupSummaryApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: a declared `count` summary answers for the group, over the view.
      // This is the half this spec owns — that the count beside the group NAME
      // describes the view rather than the page belongs to
      // `APP-PAGES-DATATABLE-065` and is not restated here.
      expect(await groupSummaryValue(page, 'open', 'reference')).toBe('4')

      // AND: the smaller group is counted for itself rather than sharing a
      // number — `won` has one row on this page and three in the view.
      expect(await groupSummaryValue(page, 'won', 'reference')).toBe('3')

      // AND: the two renderings of that one fact agree. The group row carries
      // both a name-and-count and a declared count summary; leaving them free to
      // disagree would put two different answers to "how big is this group" in
      // one row, which is worse than either alone. This borrows -065's guarantee
      // rather than re-proving it: what is asserted here is the AGREEMENT.
      await expect(groupHeader(page, 'open')).toHaveText(/open\s*\(4\)/i)
      await expect(groupHeader(page, 'won')).toHaveText(/won\s*\(3\)/i)
    }
  )

  test(
    'APP-PAGES-DATATABLE-GROUPSUMMARY-003: paging through the grid leaves each group aggregate unchanged',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the grid on page 1, where `open` shows ORD-1 and ORD-2
      await startServerWithSchema(groupSummaryApp)
      await executeQuery(ORDER_ROWS)
      await gridReady(page)

      const onFirstPage = {
        count: await groupSummaryValue(page, 'open', 'reference'),
        sum: await groupSummaryValue(page, 'open', 'units'),
        max: await groupSummaryValue(page, 'open', 'discount'),
      }

      // WHEN: the reader moves to page 2, where `open` shows its OTHER two rows
      await nextPage(page, 'ORD-4')
      await expect(groupBody(page, 'open').locator('tr[data-row-id]')).toHaveCount(2)
      await expect(page.getByRole('row').filter({ hasText: 'ORD-1' })).toHaveCount(0)

      // THEN: the group's aggregates have not moved. A summary describes a set,
      // so it is invariant under paging — and a page-scoped reduction would
      // change here even though the group is the same group.
      expect(await groupSummaryValue(page, 'open', 'reference')).toBe(onFirstPage.count)
      expect(await groupSummaryValue(page, 'open', 'units')).toBe(onFirstPage.sum)
      expect(await groupSummaryValue(page, 'open', 'discount')).toBe(onFirstPage.max)

      // AND: they are still the view's values, not merely stable at a wrong one.
      // Without this, an implementation that froze the first page's numbers and
      // never recomputed would pass the three comparisons above.
      expect(await groupSummaryValue(page, 'open', 'units')).toBe('75')
      expect(await groupSummaryValue(page, 'open', 'discount')).toBe('9')
    }
  )

  test(
    'APP-PAGES-DATATABLE-GROUPSUMMARY-004: the whole-view footer survives grouping and stays distinct from the group totals',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid that is both grouped and summarised
      await startServerWithSchema(groupSummaryApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: the footer still answers for the whole view. A request carrying both `aggregate` and
      // `groupBy` must come back with the top-level `aggregations` as well as the `groups`; without
      // them every footer cell would render the `—` placeholder.
      expect(await footerSummaryValue(page, 'reference')).toBe('8')
      expect(await footerSummaryValue(page, 'units')).toBe('227')
      expect(await footerSummaryValue(page, 'price')).toBe('$225.50')

      // AND: the groups answer for themselves at the same time. Both must hold in one render — the
      // two blocks ride the same response, and neither may replace the other.
      expect(await groupSummaryValue(page, 'open', 'units')).toBe('75')
      expect(await groupSummaryValue(page, 'won', 'units')).toBe('145')

      // AND: the footer is not one of the groups wearing a footer's clothes. The
      // three scopes are pairwise different on this fixture by construction, so a
      // footer that had silently started echoing a group would be caught here
      // rather than looking plausible.
      const scopes = [
        await footerSummaryValue(page, 'units'),
        await groupSummaryValue(page, 'open', 'units'),
        await groupSummaryValue(page, 'won', 'units'),
      ]
      expect(new Set(scopes).size).toBe(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-GROUPSUMMARY-005: a group with no row on the open page renders no header, and carries its totals where its rows are',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: `lost` holds a single row, ORD-8, which is on the last page
      await startServerWithSchema(groupSummaryApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: `lost` is not on it. Whole-view aggregates must not conjure a group
      // header over an empty body — `lost (1)` with nothing beneath it is a worse
      // answer than its absence, and the grid's rows and its group headers have
      // to describe the same set.
      await expect(groupBody(page, 'lost')).toHaveCount(0)
      await expect(page.locator('tbody[data-group]')).toHaveCount(2)

      // WHEN: the reader pages through to where that row lives
      await nextPage(page, 'ORD-4')
      await nextPage(page, 'ORD-8')

      // THEN: the group appears, with its own totals. Its one row is on this page,
      // so page and view agree for `lost` — which is exactly why the assertion
      // above about `open` on page 1 is the one carrying the weight.
      await expect(groupBody(page, 'lost')).toHaveCount(1)
      expect(await groupSummaryValue(page, 'lost', 'reference')).toBe('1')
      expect(await groupSummaryValue(page, 'lost', 'units')).toBe('7')

      // AND: `won` is still answering for its whole self on this page, so the
      // arrival of a late group has not reset the others to page scope.
      expect(await groupSummaryValue(page, 'won', 'units')).toBe('145')
    }
  )

  test(
    'APP-PAGES-DATATABLE-GROUPSUMMARY-006: a group aggregate over a formatted column renders in that format, free of float artefacts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: `open` holds prices of 10.10, 20.20, 0.40 and 40.60 on a column
      // declaring `format: currency`
      await startServerWithSchema(groupSummaryApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: the group's revenue is formatted like the column it summarises. The exact total is
      // 71.30; accumulated left to right in IEEE-754 it is 71.29999999999999, which is what a raw
      // `{value}` would print.
      expect(await groupSummaryValue(page, 'open', 'price')).toBe('$71.30')

      // AND: a second group is formatted too, so the rule is the column's and not
      // a special case someone wrote for the first group.
      expect(await groupSummaryValue(page, 'won', 'price')).toBe('$146.50')

      // AND: the cells the group total is drawn from are themselves formatted, so
      // the group row agrees with the rows above it rather than merely rounding.
      await expect(
        page.getByRole('row').filter({ hasText: 'ORD-1' }).locator('[data-field="price"]')
      ).toHaveText('$10.10')

      // AND: the unformatted column is left alone — `units` carries no `format`,
      // so imposing the currency of a neighbouring column on it would be worse
      // than not formatting it at all.
      expect(await groupSummaryValue(page, 'open', 'units')).toBe('75')
    }
  )

  test(
    'APP-PAGES-DATATABLE-GROUPSUMMARY-007: collapsing a group keeps its totals visible',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the `open` group expanded, showing two of its rows on this page
      await startServerWithSchema(groupSummaryApp)
      await executeQuery(ORDER_ROWS)
      await gridReady(page)
      await expect(groupBody(page, 'open').locator('tr[data-row-id]')).toHaveCount(2)

      // WHEN: the reader collapses it. The group name leads the row and the row
      // itself is the toggle (`GroupHeaderRow` renders no inner button on
      // purpose), so the first cell is the click target.
      await groupHeader(page, 'open').locator('td').first().click()

      // THEN: its rows are gone
      await expect(groupHeader(page, 'open').getByRole('button')).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await expect(groupBody(page, 'open').locator('tr[data-row-id]:visible')).toHaveCount(0)

      // AND: its totals are still readable. This is the property that makes group
      // summaries worth having — a reader collapses everything precisely in order
      // to compare the totals, so totals that vanish with the rows answer the
      // wrong question. It is also why they belong in the group's own row rather
      // than in a per-group footer row beneath the data.
      expect(await groupSummaryValue(page, 'open', 'units')).toBe('75')
      expect(await groupSummaryValue(page, 'open', 'price')).toBe('$71.30')
      await expect(groupHeader(page, 'open')).toHaveText(/open\s*\(4\)/i)

      // AND: the neighbouring group is untouched — collapsing one group does not
      // recompute or hide another's.
      await expect(groupBody(page, 'won').locator('tr[data-row-id]')).toHaveCount(1)
      expect(await groupSummaryValue(page, 'won', 'units')).toBe('145')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized pass over the same grid.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-GROUPSUMMARY-REGRESSION: grouped totals describe the view, survive paging and collapse, and leave the footer intact',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(groupSummaryApp)
      await executeQuery(ORDER_ROWS)
      await gridReady(page)

      await test.step('APP-PAGES-DATATABLE-GROUPSUMMARY-001: each group summarises its whole-view rows, under the right column', async () => {
        expect(await groupSummaryValue(page, 'open', 'units')).toBe('75')
        expect(await groupSummaryValue(page, 'open', 'discount')).toBe('9')
        expect(await groupSummaryValue(page, 'won', 'units')).toBe('145')
        await expect(groupBody(page, 'open').locator('tr[data-row-id]')).toHaveCount(2)
        expect(
          await sitsUnderColumn(
            groupBody(page, 'open').locator('[data-group-summary-field="units"]'),
            page.getByRole('columnheader', { name: 'Units' })
          )
        ).toBe(true)
      })

      await test.step('APP-PAGES-DATATABLE-GROUPSUMMARY-002: a declared count summary answers per group and agrees with the header', async () => {
        expect(await groupSummaryValue(page, 'open', 'reference')).toBe('4')
        expect(await groupSummaryValue(page, 'won', 'reference')).toBe('3')
        await expect(groupHeader(page, 'open')).toHaveText(/open\s*\(4\)/i)
        await expect(groupHeader(page, 'won')).toHaveText(/won\s*\(3\)/i)
      })

      await test.step('APP-PAGES-DATATABLE-GROUPSUMMARY-004: the footer survives grouping and stays distinct', async () => {
        expect(await footerSummaryValue(page, 'reference')).toBe('8')
        expect(await footerSummaryValue(page, 'units')).toBe('227')
        expect(await footerSummaryValue(page, 'price')).toBe('$225.50')
        const scopes = [
          await footerSummaryValue(page, 'units'),
          await groupSummaryValue(page, 'open', 'units'),
          await groupSummaryValue(page, 'won', 'units'),
        ]
        expect(new Set(scopes).size).toBe(3)
      })

      await test.step('APP-PAGES-DATATABLE-GROUPSUMMARY-006: a formatted column formats its group totals', async () => {
        expect(await groupSummaryValue(page, 'open', 'price')).toBe('$71.30')
        expect(await groupSummaryValue(page, 'won', 'price')).toBe('$146.50')
      })

      await test.step('APP-PAGES-DATATABLE-GROUPSUMMARY-007: collapsing a group keeps its totals visible', async () => {
        await groupHeader(page, 'open').locator('td').first().click()
        await expect(groupHeader(page, 'open').getByRole('button')).toHaveAttribute(
          'aria-expanded',
          'false'
        )
        await expect(groupBody(page, 'open').locator('tr[data-row-id]:visible')).toHaveCount(0)
        expect(await groupSummaryValue(page, 'open', 'units')).toBe('75')
        await groupHeader(page, 'open').locator('td').first().click()
        await expect(groupHeader(page, 'open').getByRole('button')).toHaveAttribute(
          'aria-expanded',
          'true'
        )
      })

      await test.step('APP-PAGES-DATATABLE-GROUPSUMMARY-005: an absent group renders no header, and carries its totals where its rows are', async () => {
        await expect(groupBody(page, 'lost')).toHaveCount(0)
        await expect(page.locator('tbody[data-group]')).toHaveCount(2)
        await nextPage(page, 'ORD-4')
        await nextPage(page, 'ORD-8')
        await expect(groupBody(page, 'lost')).toHaveCount(1)
        expect(await groupSummaryValue(page, 'lost', 'units')).toBe('7')
      })

      await test.step('APP-PAGES-DATATABLE-GROUPSUMMARY-003: paging leaves each group aggregate unchanged', async () => {
        expect(await groupSummaryValue(page, 'won', 'units')).toBe('145')
        expect(await footerSummaryValue(page, 'units')).toBe('227')
      })
    }
  )
})
