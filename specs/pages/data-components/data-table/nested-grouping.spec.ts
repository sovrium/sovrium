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
 * E2E specs for the table's **nested (multi-level) grouping**.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-NESTED-GROUP
 *
 * ## Why nested groups need an address
 *
 * A grid groups up to three levels deep (one group plus two subgroups): `groupBy.thenBy` on the
 * view declares the extra levels.
 *
 * **At depth ≥ 2 a group's value is not a unique key.** Two regions can each contain a `Prospect`
 * group. `tbody[data-group="Prospect"]` would resolve to two different groups, and a total written
 * into "the Prospect group" would be ambiguous about which one it describes.
 *
 * ## The contract these specs encode
 *
 * Each group, at every level, carries:
 *
 * - `data-group-level` — `1` for the primary level, `2`/`3` for nested ones.
 * - `data-group-path` — the JSON array of ancestor values ending in its own, e.g. `["EMEA"]`,
 *   `["EMEA","Prospect"]`, `["EMEA","Prospect","ana"]`. This is what makes a nested group
 *   addressable; a delimited string would not do, because any delimiter can appear inside a field
 *   value.
 * - `data-group` — its own value, unchanged, so every existing one-level
 *   selector keeps working.
 *
 * A `<tbody>` per group keeps the innermost rows addressable (`tbody[data-group-path='…']
 * tr[data-row-id]`); nesting `<tbody>` is invalid HTML, so the wrappers are siblings in document
 * order rather than nested. **-007 pins that a one-level grid keeps the plain one-level DOM**, the
 * regression guard for every grid that groups one level deep.
 *
 * ## The five rules, and where each is pinned
 *
 * 1. **A declared `summary` answers at EVERY level, not only the innermost.** A summary describes
 *   the grid as a whole and additionally each group, and "each group" acquires no exception at
 *   depth 2: the reason to nest at all is to compare a parent's total against its children's, and
 *   showing only the innermost destroys exactly that comparison. Pinned by **-004**, which
 *   additionally asserts the invariant that makes it falsifiable: a `sum` over the inner groups
 *   must equal their parent's, and the parents' must equal the footer's.
 * 2. **Whole-view counting holds at every level.** A level-2 group spanning a page boundary
 *   counts the view, not the page. Pinned by **-002**.
 * 3. **Declared-option ordering applies per level, independently.** The rule is a
 *    property of the FIELD, not of the depth, and `direction` is per level.
 *    Pinned by **-003**, which asserts in both directions — an inner `desc` must
 *    not reverse the outer level, and an outer `asc` must not override the inner.
 * 4. **A nested level may name a field that is not a visible column** (the group
 *    header carries the value; the rule is identical at level 1, and making
 *    nested levels stricter would be incoherent). Pinned by **-005**. The
 *    converse — the same field named by two levels — is REFUSED at validation,
 *    since every record in a group shares the value the group was formed on, so
 *    a repeated level partitions nothing. That refusal is a decode-time verdict
 *    with no rendered surface, so it is pinned by unit tests
 *    (`…/data-table/schema.test.ts`) rather than duplicated here as an E2E that
 *    could only assert a boot failure.
 * 5. **`collapsed` is per level.** "Fold everything to compare top-level totals"
 *    and "show every stage but fold the owners inside" are different requests,
 *    both useful, and one grid-wide flag expresses only one of them. Pinned by
 *    **-006**.
 *
 * ## How the fixture makes every assertion falsifiable
 *
 * Nine deals over three pages at `pageSize: 3`, sorted by reference:
 *
 * | scope                    | page 1 rows | view rows | view amount |
 * | ------------------------ | ----------- | --------- | ----------- |
 * | `EMEA`                   | 2           | **5**     | **210**     |
 * | `EMEA › Prospect`        | 2           | **4**     | **160**     |
 * | `EMEA › Won`             | **0**       | 1         | 50          |
 * | `AMER`                   | 1           | **3**     | **160**     |
 * | `AMER › Won`             | 1           | **2**     | **90**      |
 * | `APAC`                   | **0**       | 1         | 80          |
 * | whole view               | 3           | **9**     | **450**     |
 *
 * Every group at every level disagrees with its own page-1 slice, so no
 * client-side reduction over the loaded rows can pass. `EMEA › Won` and `APAC`
 * are absent from page 1 entirely — the absent-group rule at level 2 and level 1
 * respectively. 160 + 50 = 210 and 90 + 70 = 160 and 210 + 160 + 80 = 450, so
 * -004's reconciliation is arithmetic rather than a coincidence of one fixture.
 *
 * Both grouping fields declare options in a NON-alphabetical order, and the two
 * orders disagree with each other, which is what keeps -003's three candidate
 * behaviours (encounter order, alphabetical, declared) distinguishable at each
 * level independently.
 *
 * **-007 is the control**: it catches a nested renderer breaking the
 * one-level grids, so its DOM contract must hold whatever the levels below the first one do.
 *
 * Single-dialect (postgres default): the partition runs over rows the repository
 * has already returned, over plain portable column types.
 */

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

const DEAL_FIELDS = [
  { name: 'reference', type: 'single-line-text' },
  // Declared order is EMEA → AMER → APAC. Alphabetical would be AMER, APAC,
  // EMEA, and encounter order (page 1) would be EMEA, AMER — three
  // distinguishable answers.
  { name: 'region', type: 'single-select', options: ['EMEA', 'AMER', 'APAC'] },
  // Declared order is Prospect → Won → Lost; alphabetical would be Lost,
  // Prospect, Won. Deliberately a DIFFERENT permutation from `region`, so a
  // level that borrowed the other level's ordering rule would be caught.
  { name: 'stage', type: 'single-select', options: ['Prospect', 'Won', 'Lost'] },
  { name: 'owner', type: 'single-line-text' },
  { name: 'amount', type: 'integer' },
] as const

const DEAL_COLUMNS = [
  { field: 'reference', label: 'Reference' },
  { field: 'region', label: 'Region' },
  { field: 'stage', label: 'Stage' },
  { field: 'amount', label: 'Amount' },
] as const

/** Page 1 holds D-1..D-3, page 2 D-4..D-6, page 3 D-7..D-9. */
const DEAL_ROWS = [
  `INSERT INTO deals (reference, region, stage, owner, amount) VALUES
     ('D-1', 'EMEA', 'Prospect', 'ana', 10),
     ('D-2', 'EMEA', 'Prospect', 'bo',  20),
     ('D-3', 'AMER', 'Won',      'ana', 30),
     ('D-4', 'EMEA', 'Prospect', 'ana', 40),
     ('D-5', 'EMEA', 'Won',      'bo',  50),
     ('D-6', 'AMER', 'Won',      'ana', 60),
     ('D-7', 'AMER', 'Prospect', 'bo',  70),
     ('D-8', 'APAC', 'Lost',     'ana', 80),
     ('D-9', 'EMEA', 'Prospect', 'bo',  90)`,
]

/**
 * Grouping is declared on a view of the table and the grid binds that view. Every view here keeps
 * one order, so the page boundaries the assertions rely on are fixed.
 */
type GroupLevel = {
  readonly field: string
  readonly direction?: 'asc' | 'desc'
  readonly collapsed?: boolean
}
const groupedView = (
  id: string,
  groupBy: GroupLevel & { readonly thenBy?: readonly GroupLevel[] }
) => ({
  id,
  name: id,
  sorts: [{ field: 'reference', direction: 'asc' as const }],
  groupBy,
})

/**
 * The grid config every spec shares — everything except the view it binds.
 *
 * Each app below is a plain `as const` literal spreading this, rather than the output of a builder
 * taking a loosely-typed `groupBy`. That is deliberate: a builder would need a cast to satisfy the
 * fixture's parameter type, and a cast on a test app config silently accepts a `groupBy` shape
 * AppSchema would reject. Written as literals, TypeScript checks every config in this file against
 * AppSchema.
 */
const GRID_BASE = {
  type: 'table',
  dataSource: { table: 'deals', view: 'deals_grouped' },
  columns: DEAL_COLUMNS,
  pagination: { pageSize: 3 },
} as const

const SUMMARY = [
  { field: 'reference', function: 'count', label: 'Deals' },
  { field: 'amount', function: 'sum', label: 'Value' },
] as const

const PAGE_META = { lang: 'en-US', title: 'Deals', description: 'Deal pipeline' } as const

/** Region, then stage within each region. The plainest two-level shape. */
const twoLevelApp = {
  name: 'data-table-nested-grouping-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      views: [groupedView('deals_grouped', { field: 'region', thenBy: [{ field: 'stage' }] })],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [{ ...GRID_BASE }],
    },
  ],
} as const

/** Two levels wanting OPPOSITE directions — the per-level independence fixture. */
const opposedDirectionsApp = {
  name: 'data-table-nested-grouping-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      views: [
        groupedView('deals_grouped', {
          field: 'region',
          direction: 'asc',
          thenBy: [{ field: 'stage', direction: 'desc' }],
        }),
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          ...GRID_BASE,
        },
      ],
    },
  ],
} as const

/** Two levels plus a declared summary. */
const twoLevelSummaryApp = {
  name: 'data-table-nested-grouping-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      views: [groupedView('deals_grouped', { field: 'region', thenBy: [{ field: 'stage' }] })],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          ...GRID_BASE,
          summary: SUMMARY,
        },
      ],
    },
  ],
} as const

/** The deepest grid the schema allows; `owner` is deliberately not a column. */
const threeLevelApp = {
  name: 'data-table-nested-grouping-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      views: [
        groupedView('deals_grouped', {
          field: 'region',
          thenBy: [{ field: 'stage' }, { field: 'owner' }],
        }),
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          ...GRID_BASE,
          summary: SUMMARY,
        },
      ],
    },
  ],
} as const

/** Regions open, stages folded inside them. */
const perLevelCollapseApp = {
  name: 'data-table-nested-grouping-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      views: [
        groupedView('deals_grouped', {
          field: 'region',
          collapsed: false,
          thenBy: [{ field: 'stage', collapsed: true }],
        }),
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          ...GRID_BASE,
          summary: SUMMARY,
        },
      ],
    },
  ],
} as const

/** No `thenBy` at all — a one-level grid. */
const oneLevelApp = {
  name: 'data-table-nested-grouping-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      views: [groupedView('deals_grouped', { field: 'region', direction: 'asc' })],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [{ ...GRID_BASE, summary: SUMMARY }],
    },
  ],
} as const

/** Three levels, per-level directions, and a summary — one grid for the rollup. */
const regressionApp = {
  name: 'data-table-nested-grouping-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      views: [
        groupedView('deals_grouped', {
          field: 'region',
          direction: 'asc',
          thenBy: [{ field: 'stage', direction: 'desc' }, { field: 'owner' }],
        }),
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          ...GRID_BASE,
          summary: SUMMARY,
        },
      ],
    },
  ],
} as const

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * A group's own row, addressed by its full ancestor PATH.
 *
 * The path is what disambiguates `EMEA › Prospect` from `AMER › Prospect`: at
 * depth ≥ 2 the value alone names two different groups, so every assertion below
 * addresses groups this way rather than by `data-group`.
 */
const groupRow = (page: Page, path: readonly string[]): Locator =>
  page.locator(`[data-group-header][data-group-path='${JSON.stringify(path)}']`)

/** The `<tbody>` wrapping one group — for an innermost group, its data rows. */
const groupBody = (page: Page, path: readonly string[]): Locator =>
  page.locator(`tbody[data-group-path='${JSON.stringify(path)}']`)

/** Data rows (not header rows) rendered inside an innermost group on this page. */
const groupDataRows = (page: Page, path: readonly string[]): Locator =>
  groupBody(page, path).locator('tr[data-row-id]')

/**
 * The value one group displays for one declared summary.
 *
 * Returns the trailing token rather than a substring match so a failure reads as
 * `160 vs 30`. The optional `label: ` prefix is stripped — whether the group row
 * repeats the footer's label or leans on the column header above it is a
 * presentation choice these specs leave open.
 */
const groupSummaryValue = async (
  page: Page,
  path: readonly string[],
  field: string
): Promise<string> => {
  const cell = groupRow(page, path).locator(`[data-group-summary-field="${field}"]`)
  await expect(cell).toHaveCount(1)
  const text = (await cell.innerText()).trim()
  const match = /:\s*(.+)$/.exec(text)
  return (match?.[1] ?? text).trim()
}

const footerSummaryValue = async (page: Page, field: string): Promise<string> => {
  const cell = page.locator(`[data-summary] [data-summary-field="${field}"]`)
  await expect(cell).toHaveCount(1)
  const text = (await cell.innerText()).trim()
  const match = /:\s*(.+)$/.exec(text)
  return (match?.[1] ?? text).trim()
}

/**
 * Every group header on the page, in document order, as `level ▸ value` — the
 * shape that makes an ordering failure readable as a sequence rather than as a
 * count. The collapse chevron and the `(n)` suffix are stripped so the assertion
 * is about ORDER and not about presentation.
 */
const headerSequence = async (page: Page): Promise<readonly string[]> =>
  page.locator('[data-group-header]').evaluateAll((rows) =>
    rows.map((row) => {
      const level = row.getAttribute('data-group-level') ?? '?'
      const label = (row.textContent ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^[▶▼]\s*/, '')
        .replace(/\s*\(\d+\).*$/, '')
        .trim()
      return `${level} ${label}`
    })
  )

/**
 * Open the grid and wait until the hydrated island has replaced the SSR
 * skeleton, so no assertion below reads a half-drawn table.
 *
 * The default landmark is the last row of page 1 (D-1..D-3). `readyLandmark`
 * exists for the one fixture where that signal is unreachable BY THE BEHAVIOUR
 * UNDER TEST: -006 folds every level-2 group on arrival, so the grid legitimately
 * shows no data row at all and waiting for one would time out on a correct
 * implementation. Its landmark is a group header carrying a whole-view count,
 * which no SSR placeholder can produce — the server response is needed for the
 * number — so it proves hydration on exactly the same terms.
 */
const gridReady = async (page: Page, readyLandmark?: Locator): Promise<void> => {
  await page.goto('/deals')
  await expect(page.getByRole('table')).toBeVisible()
  await expect(readyLandmark ?? page.getByRole('row').filter({ hasText: 'D-3' })).toBeVisible()
}

const nextPage = async (page: Page, landmarkRow: string): Promise<void> => {
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('row').filter({ hasText: landmarkRow })).toBeVisible()
}

// ---------------------------------------------------------------------------
// Fixture — grouping by a RELATIONSHIP (-008 .. -012)
//
// A relationship stores the related row's key, so a grid grouped on one opens
// on `41 (3)` where the reader expects "Acme Robotics (3)". These specs pin
// that each group is NAMED by the related record's label while it is still
// ADDRESSED by the key: `data-group-path` keeps the key, and so do the counts
// that hang off it.
//
// Company keys are 40/41 on purpose: a key reading like a count ("1") would
// let a header that prints the key pass a text assertion by accident. And the
// keys run the OPPOSITE way to the labels — Zephyr is 40, Acme is 41 — so an
// order taken from the key and an order taken from the label disagree (-010).
//
// | deal | stage    | company (labelled) | referrer (no label) |
// | ---- | -------- | ------------------ | ------------------- |
// | D-1  | Prospect | 40 Zephyr          | 41                  |
// | D-2  | Won      | 41 Acme            | 40                  |
// | D-3  | Prospect | 41 Acme            | 40                  |
// | D-4  | Prospect | 41 Acme            | 40                  |
// | D-5  | Won      | none               | none                |
//
// By company: Acme (3), Zephyr (1), and one deal with no company (1). By
// stage then company: Prospect › Acme (2), Prospect › Zephyr (1), Won › Acme
// (1), Won › none (1).
// ---------------------------------------------------------------------------

const COMPANY_FIELDS = [{ name: 'name', type: 'single-line-text', required: true }] as const

const LABELLED_DEAL_FIELDS = [
  { name: 'reference', type: 'single-line-text' },
  { name: 'stage', type: 'single-select', options: ['Prospect', 'Won'] },
  // Declares its label: a group on it must read the company's name.
  {
    name: 'company',
    type: 'relationship',
    relatedTable: 'companies',
    relationType: 'many-to-one',
    displayField: 'name',
  },
  // Declares NO label: a group on it must keep the key (-009).
  {
    name: 'referrer',
    type: 'relationship',
    relatedTable: 'companies',
    relationType: 'many-to-one',
  },
  { name: 'amount', type: 'integer' },
] as const

const LABELLED_DEAL_COLUMNS = [
  { field: 'reference', label: 'Reference' },
  { field: 'stage', label: 'Stage' },
  { field: 'company', label: 'Company' },
  { field: 'amount', label: 'Amount' },
] as const

const LABELLED_GRID_BASE = {
  type: 'table',
  columns: LABELLED_DEAL_COLUMNS,
} as const

const LABELLED_PAGE_META = {
  lang: 'en-US',
  title: 'Deals by company',
  description: 'Deal pipeline grouped by account',
} as const

/** One app, three grids: by company, by referrer, and by stage then company. */
const companyGroupedApp = {
  name: 'data-table-relationship-grouping-app',
  tables: [
    {
      name: 'companies',
      fields: COMPANY_FIELDS,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'deals',
      fields: LABELLED_DEAL_FIELDS,
      views: [
        groupedView('deals_by_company', { field: 'company', direction: 'asc' }),
        groupedView('deals_by_referrer', { field: 'referrer', direction: 'asc' }),
        groupedView('deals_by_stage_company', {
          field: 'stage',
          thenBy: [{ field: 'company', direction: 'asc' }],
        }),
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals-by-company',
      name: 'deals-by-company',
      path: '/deals-by-company',
      meta: LABELLED_PAGE_META,
      components: [
        { ...LABELLED_GRID_BASE, dataSource: { table: 'deals', view: 'deals_by_company' } },
      ],
    },
    {
      id: 'deals-by-referrer',
      name: 'deals-by-referrer',
      path: '/deals-by-referrer',
      meta: LABELLED_PAGE_META,
      components: [
        { ...LABELLED_GRID_BASE, dataSource: { table: 'deals', view: 'deals_by_referrer' } },
      ],
    },
    {
      id: 'deals-by-stage-then-company',
      name: 'deals-by-stage-then-company',
      path: '/deals-by-stage-then-company',
      meta: LABELLED_PAGE_META,
      components: [
        {
          ...LABELLED_GRID_BASE,
          dataSource: { table: 'deals', view: 'deals_by_stage_company' },
        },
      ],
    },
  ],
} as const

const COMPANY_DEAL_ROWS = [
  "INSERT INTO companies (id, name) VALUES (40, 'Zephyr Logistics'), (41, 'Acme Robotics')",
  `INSERT INTO deals (reference, stage, company, referrer, amount) VALUES
     ('D-1', 'Prospect', 40,   41,   100),
     ('D-2', 'Won',      41,   40,   200),
     ('D-3', 'Prospect', 41,   40,   300),
     ('D-4', 'Prospect', 41,   40,   400),
     ('D-5', 'Won',      NULL, NULL, 500)`,
]

/**
 * Two DIFFERENT companies registered under the same name — the Lyon and the
 * Nantes branches of "Acme Robotics" — for -012. A grid that keyed its groups
 * by the label would fold them into one group of three.
 */
const HOMONYM_DEAL_ROWS = [
  "INSERT INTO companies (id, name) VALUES (41, 'Acme Robotics'), (42, 'Acme Robotics')",
  `INSERT INTO deals (reference, stage, company, referrer, amount) VALUES
     ('D-1', 'Prospect', 41, NULL, 100),
     ('D-2', 'Prospect', 42, NULL, 200),
     ('D-3', 'Won',      42, NULL, 300)`,
]

/** Open one of the relationship grids and wait for the hydrated island. */
const openRelationshipGrid = async (
  page: Page,
  path: string,
  lastReference: string
): Promise<void> => {
  await page.goto(path)
  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: lastReference })).toBeVisible()
}

/** The `data-group-path` of every header at one level, in document order. */
const levelPaths = async (page: Page, level: number): Promise<readonly string[]> =>
  page
    .locator(`[data-group-header][data-group-level="${level}"]`)
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-group-path') ?? ''))

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-NESTED-GROUP: nested grouping', () => {
  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-001: a two-level groupBy renders a subgroup inside each group, addressable by its full path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid grouped by region, then by stage within each region
      await startServerWithSchema(twoLevelApp)
      await executeQuery(DEAL_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: both levels are present, and each carries the level it sits at.
      await expect(groupRow(page, ['EMEA'])).toHaveAttribute('data-group-level', '1')
      await expect(groupRow(page, ['EMEA', 'Prospect'])).toHaveAttribute('data-group-level', '2')

      // AND: a subgroup's rows sit under it — the two EMEA rows on this page are
      // both Prospect, so the subgroup owns them rather than the region doing so.
      await expect(groupDataRows(page, ['EMEA', 'Prospect'])).toHaveCount(2)

      // AND: the same value under a DIFFERENT parent is a DIFFERENT group. This
      // is the property that forces the path contract: `AMER` also contains a
      // `Prospect` group in this fixture, so a `data-group="Prospect"` selector
      // would resolve to two groups and no per-group total could be attributed.
      // On page 3 both are on screen at once.
      await nextPage(page, 'D-4')
      await nextPage(page, 'D-7')
      await expect(groupRow(page, ['AMER', 'Prospect'])).toHaveCount(1)
      await expect(groupRow(page, ['EMEA', 'Prospect'])).toHaveCount(1)
      await expect(page.locator('[data-group-header][data-group="Prospect"]')).toHaveCount(2)

      // AND: each holds only its own rows — D-7 is AMER's, D-9 is EMEA's.
      await expect(groupDataRows(page, ['AMER', 'Prospect'])).toHaveCount(1)
      await expect(groupDataRows(page, ['AMER', 'Prospect'])).toContainText('D-7')
      await expect(groupDataRows(page, ['EMEA', 'Prospect'])).toContainText('D-9')
    }
  )

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-002: a subgroup header counts every matching record in the VIEW, not only those on the loaded page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: `EMEA › Prospect` holds four rows, only two of which are on page 1
      await startServerWithSchema(twoLevelApp)
      await executeQuery(DEAL_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: the subgroup counts its whole-view membership. The mechanism is left open: any
      // correct whole-view partition satisfies this.
      await expect(groupRow(page, ['EMEA', 'Prospect'])).toHaveText(/Prospect\s*\(4\)/i)

      // AND: the page really is showing only two of them, so the assertion above
      // measures the gap between page and view rather than a subgroup that
      // happens to fit on one screen.
      await expect(groupDataRows(page, ['EMEA', 'Prospect'])).toHaveCount(2)

      // AND: the level above still counts correctly — EMEA holds five rows in the
      // view and two on this page. A nested implementation that recomputed the
      // parent from its loaded children would report `(2)` here.
      await expect(groupRow(page, ['EMEA'])).toHaveText(/EMEA\s*\(5\)/i)

      // AND: a subgroup with no row on the open page renders no header. `EMEA › Won` holds one row,
      // D-5, on page 2. Conjuring `Won (1)` over an empty body is a worse answer than its absence —
      // the level-1 rule, restated where nesting makes it easy to lose.
      await expect(groupRow(page, ['EMEA', 'Won'])).toHaveCount(0)

      // WHEN: the reader pages to where that row lives
      await nextPage(page, 'D-4')

      // THEN: the subgroup appears, and the counts have not moved — a summary
      // describes a set, so it is invariant under paging.
      await expect(groupRow(page, ['EMEA', 'Won'])).toHaveText(/Won\s*\(1\)/i)
      await expect(groupRow(page, ['EMEA', 'Prospect'])).toHaveText(/Prospect\s*\(4\)/i)
      await expect(groupRow(page, ['EMEA'])).toHaveText(/EMEA\s*\(5\)/i)
    }
  )

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-003: each level orders its own headers independently, with no direction leaking between levels',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: region ordered by its DECLARED options ascending, and stage
      // ordered DESCENDING within each region. The two levels therefore want
      // opposite directions, which a single grid-wide direction cannot express.
      await startServerWithSchema(opposedDirectionsApp)
      await executeQuery(DEAL_ROWS)

      // WHEN: the reader opens page 2, the page where EMEA holds BOTH a Prospect
      // (D-4) and a Won (D-5) row — the only page on which the inner level's
      // order is observable at all.
      await gridReady(page)
      await nextPage(page, 'D-4')

      // THEN: the inner level reads DESC over its declared order. Declared stage
      // order is Prospect → Won → Lost, so the two present values in declared
      // order are [Prospect, Won] and `desc` reverses that to [Won, Prospect].
      //
      // Three candidate behaviours stay distinguishable: inner direction ignored → Prospect, Won;
      // outer `asc` applied to both → Prospect, Won; inner `desc` honoured → Won, Prospect
      // (correct)
      //
      // AND the outer level must still read EMEA before AMER: declared region
      // order is EMEA → AMER → APAC and the outer level asked for `asc`, so an
      // inner `desc` that leaked upward would flip this to AMER, EMEA.
      expect(await headerSequence(page)).toEqual([
        '1 EMEA',
        '2 Won',
        '2 Prospect',
        '1 AMER',
        '2 Won',
      ])

      // AND: the ordering rule is the FIELD's at each level, not the depth's.
      // Region's declared order is a different permutation from stage's, so a
      // level that borrowed its parent's rule — or fell back to alphabetical,
      // which would put AMER first and Prospect before Won — is excluded by the
      // sequence above rather than by a separate assertion.
      await expect(groupRow(page, ['EMEA'])).toBeVisible()
      await expect(groupRow(page, ['EMEA', 'Won'])).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-004: a declared summary answers at every level, and each level reconciles with the one above it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a two-level grid that also declares a summary
      await startServerWithSchema(twoLevelSummaryApp)
      await executeQuery(DEAL_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: the SUBGROUP carries the declared summaries, over its whole-view
      // rows. This is the half that is easiest to get wrong by stopping at the
      // level the rows hang off.
      expect(await groupSummaryValue(page, ['EMEA', 'Prospect'], 'amount')).toBe('160')
      expect(await groupSummaryValue(page, ['EMEA', 'Prospect'], 'reference')).toBe('4')

      // AND: so does the level ABOVE it. Showing only the innermost destroys the
      // parent-versus-child comparison that is the whole reason to nest.
      expect(await groupSummaryValue(page, ['EMEA'], 'amount')).toBe('210')
      expect(await groupSummaryValue(page, ['AMER'], 'amount')).toBe('160')

      // AND: the levels RECONCILE. This is the assertion that cannot be satisfied
      // by a plausible-looking wrong answer: EMEA's subgroups are Prospect (160)
      // and Won (50), and 160 + 50 = 210. A parent computed over its loaded
      // children, or a child that silently echoed its parent, breaks the identity
      // even though each number alone would look reasonable.
      await nextPage(page, 'D-4')
      const emeaChildren = [
        Number(await groupSummaryValue(page, ['EMEA', 'Prospect'], 'amount')),
        Number(await groupSummaryValue(page, ['EMEA', 'Won'], 'amount')),
      ]
      expect(emeaChildren.reduce((a, b) => a + b, 0)).toBe(
        Number(await groupSummaryValue(page, ['EMEA'], 'amount'))
      )

      // AND: the whole-view footer survives nesting and stays distinct from every group: the server
      // response carries both the `aggregate` and the `groupBy` blocks.
      expect(await footerSummaryValue(page, 'amount')).toBe('450')
      expect(await footerSummaryValue(page, 'reference')).toBe('9')

      // AND: the three scopes are pairwise different by construction, so a footer
      // that had started echoing a group is caught rather than looking plausible.
      const scopes = [
        await footerSummaryValue(page, 'amount'),
        await groupSummaryValue(page, ['EMEA'], 'amount'),
        await groupSummaryValue(page, ['EMEA', 'Prospect'], 'amount'),
      ]
      expect(new Set(scopes).size).toBe(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-005: three levels render, and a nested level may group by a field that is not a visible column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the deepest grid the schema allows — region, then stage, then
      // owner. `owner` is NOT among the declared columns, which is the point: a
      // grouping field need not be shown, because the group header carries its
      // value. The rule is identical at level 1, and making nested levels
      // stricter would be incoherent.
      await startServerWithSchema(threeLevelApp)
      await executeQuery(DEAL_ROWS)

      // WHEN: the first page renders. It holds D-1 (EMEA/Prospect/ana) and D-2
      // (EMEA/Prospect/bo), so a single branch is three levels deep AND forks at
      // the third — a fixture with one leaf could not tell "renders level 3" from
      // "renders level 2 with a relabelled header".
      await gridReady(page)

      // THEN: all three levels are present on one branch
      await expect(groupRow(page, ['EMEA'])).toHaveAttribute('data-group-level', '1')
      await expect(groupRow(page, ['EMEA', 'Prospect'])).toHaveAttribute('data-group-level', '2')
      await expect(groupRow(page, ['EMEA', 'Prospect', 'ana'])).toHaveAttribute(
        'data-group-level',
        '3'
      )

      // AND: the third level really partitions — two leaves, one row each here
      await expect(groupRow(page, ['EMEA', 'Prospect', 'bo'])).toHaveCount(1)
      await expect(groupDataRows(page, ['EMEA', 'Prospect', 'ana'])).toContainText('D-1')
      await expect(groupDataRows(page, ['EMEA', 'Prospect', 'bo'])).toContainText('D-2')

      // AND: `owner` is not a column, so the grid shows no owner cell — the value
      // reaches the reader only through the group header. Without this the spec
      // would pass against an implementation that quietly added the column.
      await expect(page.getByRole('columnheader', { name: 'Owner' })).toHaveCount(0)
      await expect(groupRow(page, ['EMEA', 'Prospect', 'ana'])).toContainText('ana')

      // AND: the deepest level still answers over the VIEW — `ana` holds D-1 and
      // D-4 within EMEA › Prospect, only one of which is on this page.
      await expect(groupRow(page, ['EMEA', 'Prospect', 'ana'])).toHaveText(/ana\s*\(2\)/i)
      expect(await groupSummaryValue(page, ['EMEA', 'Prospect', 'ana'], 'amount')).toBe('50')

      // AND: the three levels reconcile — 50 (ana) + 110 (bo) = 160 (Prospect).
      expect(await groupSummaryValue(page, ['EMEA', 'Prospect', 'bo'], 'amount')).toBe('110')
      expect(await groupSummaryValue(page, ['EMEA', 'Prospect'], 'amount')).toBe('160')
    }
  )

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-006: collapsed is per level, and collapsing a group folds the subgroups beneath it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: regions open, stages folded inside them — the "show every region
      // but fold the stages" request that a single grid-wide flag cannot express
      // alongside its opposite.
      await startServerWithSchema(perLevelCollapseApp)
      await executeQuery(DEAL_ROWS)

      // WHEN: the first page renders. Readiness is a group header rather than a
      // data row: this fixture folds every stage on arrival, so a correct grid
      // shows NO data row here and the usual landmark could never appear.
      await gridReady(page, groupRow(page, ['EMEA', 'Prospect']).filter({ hasText: /\(4\)/ }))

      // THEN: the outer level is open and the inner level is folded — the two
      // flags are read independently rather than the last one winning.
      await expect(groupRow(page, ['EMEA']).getByRole('button')).toHaveAttribute(
        'aria-expanded',
        'true'
      )
      await expect(groupRow(page, ['EMEA', 'Prospect']).getByRole('button')).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // AND: the folded subgroup is still VISIBLE as a header — it is folded, not
      // removed — while its rows are not.
      await expect(groupRow(page, ['EMEA', 'Prospect'])).toBeVisible()
      await expect(groupDataRows(page, ['EMEA', 'Prospect']).filter({ visible: true })).toHaveCount(
        0
      )

      // AND: its totals survive the fold. A reader folds precisely in order to
      // compare totals, so totals that vanish with the rows answer the wrong
      // question — the property that put them in the group's own row.
      expect(await groupSummaryValue(page, ['EMEA', 'Prospect'], 'amount')).toBe('160')

      // WHEN: the reader folds the region itself
      await groupRow(page, ['EMEA']).locator('td').first().click()

      // THEN: everything beneath it folds, subgroup headers included. Collapse
      // nests: a folded parent hides its children's headers, not merely its own
      // data rows — otherwise "collapse all" would leave a page of orphan
      // subgroup headers with no parent context.
      await expect(groupRow(page, ['EMEA']).getByRole('button')).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await expect(groupRow(page, ['EMEA', 'Prospect']).filter({ visible: true })).toHaveCount(0)

      // AND: the region keeps its own totals and count while folded
      expect(await groupSummaryValue(page, ['EMEA'], 'amount')).toBe('210')
      await expect(groupRow(page, ['EMEA'])).toHaveText(/EMEA\s*\(5\)/i)

      // AND: the neighbouring region is untouched — folding one group neither
      // folds nor recomputes another.
      await expect(groupRow(page, ['AMER']).getByRole('button')).toHaveAttribute(
        'aria-expanded',
        'true'
      )
      expect(await groupSummaryValue(page, ['AMER'], 'amount')).toBe('160')
    }
  )

  /**
   * The control for one-level grids.
   *
   * A grid that declares a one-level `groupBy` must not change when a nested one is drawn
   * differently. This asserts the DOM other specs depend on (`tbody[data-group="…"]`, one header
   * per group, data rows inside the group's own tbody).
   *
   * It therefore addresses groups by `data-group` ONLY, never by the `data-group-path` the specs
   * above use: a control reaching for the nested contract would not be a control at all.
   */
  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-007: a one-level groupBy renders one header and one body per group on the page, and no nested one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid grouped one level deep, with no `thenBy` at all
      await startServerWithSchema(oneLevelApp)
      await executeQuery(DEAL_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: the one-level selector resolves each group, and each group's tbody holds its own data
      // rows. This is the shape every one-level grouping spec is written against.
      await expect(page.locator('tbody[data-group="EMEA"]')).toHaveCount(1)
      await expect(page.locator('tbody[data-group="EMEA"] tr[data-row-id]')).toHaveCount(2)

      // AND: exactly the groups with a row on this page render a header, one each
      await expect(page.locator('[data-group-header]')).toHaveCount(2)
      await expect(page.locator('tbody[data-group="APAC"]')).toHaveCount(0)

      // AND: the declared option order still drives the headers, and the
      // whole-view count and totals still describe the view rather than the page
      await expect(page.getByTestId('group-header').first()).toContainText('EMEA')
      await expect(page.locator('[data-group-header][data-group="EMEA"]')).toHaveText(
        /EMEA\s*\(5\)/i
      )
      const legacyGroupTotal = page.locator(
        'tbody[data-group="EMEA"] [data-group-summary-field="amount"]'
      )
      await expect(legacyGroupTotal).toHaveCount(1)
      expect((await legacyGroupTotal.innerText()).trim()).toMatch(/(^|:\s*)210$/)
      expect(await footerSummaryValue(page, 'amount')).toBe('450')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one pass over the nested grid.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-REGRESSION: a nested grid addresses, counts, orders, summarises and folds every level independently',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(regressionApp)
      await executeQuery(DEAL_ROWS)
      await gridReady(page)

      await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-001: each level is addressable by its full path', async () => {
        await expect(groupRow(page, ['EMEA'])).toHaveAttribute('data-group-level', '1')
        await expect(groupRow(page, ['EMEA', 'Prospect'])).toHaveAttribute('data-group-level', '2')
        await expect(groupDataRows(page, ['EMEA', 'Prospect', 'ana'])).toContainText('D-1')
      })

      await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-005: three levels render, grouping by a field that is not a column', async () => {
        await expect(groupRow(page, ['EMEA', 'Prospect', 'bo'])).toHaveAttribute(
          'data-group-level',
          '3'
        )
        await expect(page.getByRole('columnheader', { name: 'Owner' })).toHaveCount(0)
        await expect(groupRow(page, ['EMEA', 'Prospect', 'ana'])).toContainText('ana')
      })

      await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-002: every level counts across the whole view', async () => {
        await expect(groupRow(page, ['EMEA'])).toHaveText(/EMEA\s*\(5\)/i)
        await expect(groupRow(page, ['EMEA', 'Prospect'])).toHaveText(/Prospect\s*\(4\)/i)
        await expect(groupRow(page, ['EMEA', 'Prospect', 'ana'])).toHaveText(/ana\s*\(2\)/i)
        await expect(groupRow(page, ['EMEA', 'Won'])).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-004: every level summarises, and the levels reconcile', async () => {
        expect(await groupSummaryValue(page, ['EMEA'], 'amount')).toBe('210')
        expect(await groupSummaryValue(page, ['EMEA', 'Prospect'], 'amount')).toBe('160')
        expect(await groupSummaryValue(page, ['EMEA', 'Prospect', 'ana'], 'amount')).toBe('50')
        expect(await footerSummaryValue(page, 'amount')).toBe('450')
      })

      await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-003: each level orders its own headers, with no leak between levels', async () => {
        await nextPage(page, 'D-4')
        const sequence = await headerSequence(page)
        expect(sequence.filter((entry) => entry.startsWith('1 '))).toEqual(['1 EMEA', '1 AMER'])
        expect(sequence.filter((entry) => entry.startsWith('2 ')).slice(0, 2)).toEqual([
          '2 Won',
          '2 Prospect',
        ])
      })

      await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-006: folding a group folds the subgroups beneath it and keeps its totals', async () => {
        await groupRow(page, ['EMEA']).locator('td').first().click()
        await expect(groupRow(page, ['EMEA']).getByRole('button')).toHaveAttribute(
          'aria-expanded',
          'false'
        )
        await expect(groupRow(page, ['EMEA', 'Prospect']).filter({ visible: true })).toHaveCount(0)
        expect(await groupSummaryValue(page, ['EMEA'], 'amount')).toBe('210')
        await expect(groupRow(page, ['AMER']).getByRole('button')).toHaveAttribute(
          'aria-expanded',
          'true'
        )
      })

      await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-007: a one-level grid is unaffected by the widening', async () => {
        // Re-asserted against the SAME nested grid deliberately: the level-1 wrapper and its
        // one-level selector must survive nesting, which is the half of -007 a separate one-level
        // boot cannot observe.
        await expect(page.locator('tbody[data-group="AMER"]')).toHaveCount(1)
        await expect(page.locator('[data-group-header][data-group="AMER"]')).toHaveCount(1)
      })

      {
        await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-LABELS-REGRESSION: a grid grouped by a relationship names, orders, nests and separates its groups by the related records', async () => {
          await startServerWithSchema(companyGroupedApp, { freshDatabase: true })
          await executeQuery(COMPANY_DEAL_ROWS)
        })

        await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-008: each group is named by the related record label', async () => {
          await openRelationshipGrid(page, '/deals-by-company', 'D-5')
          await expect(groupRow(page, ['41'])).toHaveText(/Acme Robotics\s*\(3\)/)
          await expect(groupRow(page, ['40'])).toHaveText(/Zephyr Logistics\s*\(1\)/)
          await expect(groupDataRows(page, [''])).toContainText('D-5')
        })

        await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-010: the groups are ordered by the label', async () => {
          expect(await levelPaths(page, 1)).toEqual(['[""]', '["41"]', '["40"]'])
        })

        await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-009: a relationship with no displayField keeps the key', async () => {
          await openRelationshipGrid(page, '/deals-by-referrer', 'D-5')
          await expect(groupRow(page, ['40'])).toHaveText(/40\s*\(3\)/)
          await expect(groupRow(page, ['41'])).not.toContainText('Acme Robotics')
        })

        await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-011: a nested relationship level is labelled too', async () => {
          await openRelationshipGrid(page, '/deals-by-stage-then-company', 'D-5')
          await expect(groupRow(page, ['Prospect', '41'])).toHaveText(/Acme Robotics\s*\(2\)/)
          await expect(groupRow(page, ['Won', '41'])).toHaveText(/Acme Robotics\s*\(1\)/)
        })

        await test.step('APP-PAGES-DATATABLE-NESTEDGROUP-012: two records sharing a label stay two groups', async () => {
          await executeQuery([
            "INSERT INTO companies (id, name) VALUES (42, 'Acme Robotics')",
            "INSERT INTO deals (reference, stage, company, amount) VALUES ('D-6', 'Won', 42, 600)",
          ])
          await openRelationshipGrid(page, '/deals-by-company', 'D-6')
          await expect(groupRow(page, ['41'])).toHaveText(/Acme Robotics\s*\(3\)/)
          await expect(groupRow(page, ['42'])).toHaveText(/Acme Robotics\s*\(1\)/)
          await expect(
            page.locator('[data-group-header]').filter({ hasText: 'Acme Robotics' })
          ).toHaveCount(2)
        })
      }
    }
  )

  // ==========================================================================
  // Grouping by a relationship (-008 .. -012). -009 is the control: a
  // relationship with no displayField keeps its key.
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-008: grouping by a relationship that declares a displayField names each group by the related record label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: deals grouped by `company`, whose relationship declares
      // `displayField: name`
      await startServerWithSchema(companyGroupedApp)
      await executeQuery(COMPANY_DEAL_ROWS)

      // WHEN: the grid renders
      await openRelationshipGrid(page, '/deals-by-company', 'D-5')

      // THEN: the label is already on the response — the company CELL reads it.
      // This is what makes the header assertion below a fair one: the name the
      // header should show is on screen one row down, and the header only has
      // to use it.
      await expect(
        page.getByRole('row').filter({ hasText: 'D-2' }).locator('[data-field="company"]')
      ).toHaveText('Acme Robotics')

      // AND: each group header reads the company's name, not its key
      await expect(groupRow(page, ['41'])).toContainText('Acme Robotics')
      await expect(groupRow(page, ['41'])).not.toContainText('41')
      await expect(groupRow(page, ['40'])).toContainText('Zephyr Logistics')
      await expect(groupRow(page, ['40'])).not.toContainText('40')

      // AND: the counts still belong to the right company. The group is
      // ADDRESSED by its key (the path above) and NAMED by its label, so a label
      // that detached from its key would put Zephyr's count under Acme.
      await expect(groupRow(page, ['41'])).toHaveText(/Acme Robotics\s*\(3\)/)
      await expect(groupRow(page, ['40'])).toHaveText(/Zephyr Logistics\s*\(1\)/)
      await expect(groupDataRows(page, ['41'])).toHaveCount(3)

      // AND: the deal with no company keeps its own group of one, with no label
      // to show and no key to leak
      await expect(groupRow(page, [''])).toHaveText(/\(1\)/)
      await expect(groupDataRows(page, [''])).toContainText('D-5')
    }
  )

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-009: grouping by a relationship with no displayField keeps the key in the group header',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same deals grouped by `referrer`, a relationship to the SAME
      // companies table that declares no `displayField`
      await startServerWithSchema(companyGroupedApp)
      await executeQuery(COMPANY_DEAL_ROWS)

      // WHEN: the grid renders
      await openRelationshipGrid(page, '/deals-by-referrer', 'D-5')

      // THEN: the header shows the key. A label nobody declared is never guessed — the rule the
      // relationship's cells and a board's lanes follow. It is the control that fails if labelling
      // reaches a relationship that declared nothing.
      await expect(groupRow(page, ['40'])).toHaveText(/40\s*\(3\)/)
      await expect(groupRow(page, ['41'])).toHaveText(/41\s*\(1\)/)
      await expect(groupRow(page, ['41'])).not.toContainText('Acme Robotics')
      await expect(groupRow(page, ['40'])).not.toContainText('Zephyr Logistics')
    }
  )

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-010: groups over a labelled relationship are ordered by the label, not by the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: deals grouped by `company` with `direction: asc`. Zephyr's key
      // (40) sorts BEFORE Acme's (41), while its name sorts after — so an order
      // taken from the key and one taken from the label cannot coincide.
      await startServerWithSchema(companyGroupedApp)
      await executeQuery(COMPANY_DEAL_ROWS)

      // WHEN: the grid renders
      await openRelationshipGrid(page, '/deals-by-company', 'D-5')

      // THEN: the headers read in the label's order — the order the reader sees.
      // The deal with no company still leads, as an empty value always has
      // under `asc`; only the two named groups trade places.
      //   ordered by key   → [none, 40 Zephyr, 41 Acme]   (wrong)
      //   ordered by label → [none, 41 Acme, 40 Zephyr]   (correct)
      expect(await levelPaths(page, 1)).toEqual(['[""]', '["41"]', '["40"]'])

      // AND: in the text the reader scans top to bottom, Acme comes first
      const headers = page.locator('[data-group-header][data-group-level="1"]')
      await expect(headers.nth(1)).toContainText('Acme Robotics')
      await expect(headers.nth(2)).toContainText('Zephyr Logistics')
    }
  )

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-011: a nested level grouping by a relationship shows the related record label too',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: deals grouped by stage, then by company within each stage
      await startServerWithSchema(companyGroupedApp)
      await executeQuery(COMPANY_DEAL_ROWS)

      // WHEN: the grid renders
      await openRelationshipGrid(page, '/deals-by-stage-then-company', 'D-5')

      // THEN: the outer level is untouched — a select reads its own value
      await expect(groupRow(page, ['Prospect'])).toHaveText(/Prospect\s*\(3\)/)
      await expect(groupRow(page, ['Won'])).toHaveText(/Won\s*\(2\)/)

      // AND: the inner level names each company, at the address its key gives it
      await expect(groupRow(page, ['Prospect', '41'])).toHaveText(/Acme Robotics\s*\(2\)/)
      await expect(groupRow(page, ['Prospect', '40'])).toHaveText(/Zephyr Logistics\s*\(1\)/)
      await expect(groupRow(page, ['Won', '41'])).toHaveText(/Acme Robotics\s*\(1\)/)

      // AND: the same company under two stages is two groups, each with its own
      // rows — the label repeats, the path does not
      await expect(groupDataRows(page, ['Prospect', '41'])).toHaveCount(2)
      await expect(groupDataRows(page, ['Won', '41'])).toContainText('D-2')

      // AND: the inner level orders by the label as well: within Prospect, Acme
      // (41) precedes Zephyr (40)
      expect(await levelPaths(page, 2)).toEqual([
        '["Prospect","41"]',
        '["Prospect","40"]',
        '["Won",""]',
        '["Won","41"]',
      ])
    }
  )

  test(
    'APP-PAGES-DATATABLE-NESTEDGROUP-012: two related records sharing a label stay two groups, each with its own count',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two DIFFERENT companies both named "Acme Robotics" (keys 41 and
      // 42), one deal with the first and two with the second
      await startServerWithSchema(companyGroupedApp)
      await executeQuery(HOMONYM_DEAL_ROWS)

      // WHEN: the deals are grouped by company
      await openRelationshipGrid(page, '/deals-by-company', 'D-3')

      // THEN: both groups read the shared name
      await expect(groupRow(page, ['41'])).toContainText('Acme Robotics')
      await expect(groupRow(page, ['42'])).toContainText('Acme Robotics')

      // AND: they are still two groups, not one of three. The label is what the
      // reader sees; the related RECORD is what the group is — so a grid keyed
      // by the label would merge two customers who merely share a name.
      await expect(
        page.locator('[data-group-header]').filter({ hasText: 'Acme Robotics' })
      ).toHaveCount(2)
      await expect(groupRow(page, ['41'])).toHaveText(/Acme Robotics\s*\(1\)/)
      await expect(groupRow(page, ['42'])).toHaveText(/Acme Robotics\s*\(2\)/)
      await expect(groupDataRows(page, ['42'])).toHaveCount(2)
    }
  )
})
