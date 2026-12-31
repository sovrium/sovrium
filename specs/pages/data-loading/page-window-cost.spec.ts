/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the cost of a page drawing a window of a table with computed
 * columns.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/page-window-cost.md
 *   → US-PAGES-DATA-LOADING-PAGE-WINDOW-COST
 * Decision: DEC-1763 (amendments A1 and A2)
 *
 * A table with lookups, rollups, counts or formulas is read through a database
 * view that computes them. The records list chooses its window on the stored rows first and
 * computes the view's columns for that window only (`specs/records-api/query-cost.spec.ts`,
 * `API-RECORDS-QUERY-COST-009` to `-014`). These criteria hold the same promise for the PAGE:
 * whatever door a page's grid reads by (the document's own drawing, its data block, a read after
 * load, the console's grid), drawing 100 projects opens the table the rollups read no more often
 * over 5,000 projects than over 200.
 *
 * The instrument is the one the list criteria use. PostgreSQL counts every
 * scan of a table itself (`pg_stat_user_tables`), whoever makes it, so the
 * cost criteria open the page in a browser, wait for its window to be drawn,
 * and read the scans of `time_entries` before and after, once the count has
 * held still. They observe the outcome, never the transport: no criterion
 * names a request the page makes. SQLite keeps no such count: on SQLite the
 * page is held by the parity guards, which run on both engines.
 *
 * It has a file of its own because its parity guards boot both engines (`page-data-plan.spec.ts`,
 * the home of the page data plan, is pinned to the in-process server, which binds one engine per
 * worker).
 */

/** The window the cost criteria draw, and the two table sizes they compare. */
const COST_WINDOW = 100
const SMALL_LEDGER = 200
const LARGE_LEDGER = 5000

/**
 * The most scans of the entries table one drawn row may cost: one per computed
 * column that reads it (the entries list, the hours rollup, the entry count,
 * the formula over the hours), with room to spare. The same ceiling as the
 * list criteria.
 */
const ENTRY_SCANS_PER_DRAWN_ROW = 8

/** The window the parity guards draw, smaller than the ledger so a pager shows its total. */
const PARITY_WINDOW = 25

type PageSize = typeof COST_WINDOW | typeof PARITY_WINDOW

/** The grid every ledger page draws: the budget column is the admin's alone. */
const ledgerGrid = (
  dataSource: Readonly<Record<string, unknown>>,
  pageSize: PageSize,
  style?: 'loadMore'
) => ({
  type: 'table' as const,
  props: { 'data-testid': 'ledger-grid' },
  dataSource,
  columns: [
    { field: 'name', label: 'Project' },
    { field: 'client_tier', label: 'Tier' },
    { field: 'hours', label: 'Hours' },
    { field: 'minutes_logged', label: 'Minutes' },
    { field: 'budget', label: 'Budget' },
  ],
  pagination: { pageSize, ...(style === undefined ? {} : { style }) },
})

/**
 * An agency's project ledger: clients with a tier, projects billed to a
 * client, and the hours logged against each project. A project shows its
 * client's tier (a lookup), its total hours (a rollup), its number of entries
 * (a count) and those hours in minutes (a formula over the rollup). A member
 * reads every project that is not archived, never its budget and never its
 * entry count; the admin reads everything.
 *
 * Its pages draw the same grid five ways: every project, the projects with the
 * most hours first (a sort on the rollup), the projects of gold clients (a
 * filter on the lookup), a view of the gold clients' projects by hours, every
 * project with the hours logged in all below the grid (a summary), and every
 * project in a feed that loads more on demand; one more page shows only a
 * figure, the hours logged in all.
 */
const projectLedgerApp = (pageSize: PageSize) => ({
  name: 'agency-project-pages',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'tier', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'budget', type: 'decimal' as const },
        {
          id: 4,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'client_tier',
          type: 'lookup' as const,
          relationshipField: 'client',
          relatedField: 'tier',
        },
        {
          id: 6,
          name: 'entries',
          type: 'relationship' as const,
          relatedTable: 'time_entries',
          relationType: 'one-to-many' as const,
          reciprocalField: 'project',
        },
        {
          id: 7,
          name: 'hours',
          type: 'rollup' as const,
          relationshipField: 'entries',
          relatedField: 'hours',
          aggregation: 'sum' as const,
        },
        { id: 8, name: 'entry_count', type: 'count' as const, relationshipField: 'entries' },
        {
          id: 9,
          name: 'minutes_logged',
          type: 'formula' as const,
          formula: 'hours * 60',
          resultType: 'decimal' as const,
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [
          { field: 'budget', read: ['admin'] },
          { field: 'entry_count', read: ['admin'] },
        ],
      },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'neq' as const, value: 'archived' } },
      },
      views: [
        {
          id: 'gold_by_hours',
          name: 'Gold clients, most hours first',
          filters: { and: [{ field: 'client_tier', operator: 'equals', value: 'gold' }] },
          sorts: [{ field: 'hours', direction: 'desc' as const }],
          permissions: { read: ['admin', 'member'] },
        },
      ],
    },
    {
      id: 3,
      name: 'time_entries',
      fields: [
        {
          id: 1,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'hours', type: 'decimal' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'clients',
      path: '/clients',
      components: [
        {
          type: 'table' as const,
          props: { 'data-testid': 'clients-grid' },
          dataSource: { table: 'clients' },
          columns: [
            { field: 'name', label: 'Client' },
            { field: 'tier', label: 'Tier' },
          ],
        },
      ],
    },
    {
      name: 'projects',
      path: '/projects',
      components: [ledgerGrid({ table: 'projects' }, pageSize)],
    },
    {
      name: 'busiest-projects',
      path: '/busiest-projects',
      components: [
        ledgerGrid(
          { table: 'projects', sort: [{ field: 'hours', direction: 'desc' as const }] },
          pageSize
        ),
      ],
    },
    {
      name: 'gold-projects',
      path: '/gold-projects',
      components: [
        ledgerGrid(
          {
            table: 'projects',
            filter: [{ field: 'client_tier', operator: 'eq' as const, value: 'gold' }],
          },
          pageSize
        ),
      ],
    },
    {
      name: 'gold-by-hours',
      path: '/gold-by-hours',
      components: [ledgerGrid({ table: 'projects', view: 'gold_by_hours' }, pageSize)],
    },
    {
      name: 'projects-with-totals',
      path: '/projects-with-totals',
      components: [
        {
          ...ledgerGrid({ table: 'projects' }, pageSize),
          summary: [{ field: 'hours', function: 'sum' as const, label: 'Hours logged' }],
        },
      ],
    },
    {
      name: 'hours-logged',
      path: '/hours-logged',
      components: [
        {
          type: 'kpi' as const,
          label: 'Hours logged',
          dataSource: { table: 'projects' },
          kpiAggregate: { function: 'sum' as const, field: 'hours' },
          kpiFormat: { type: 'number' as const },
        },
      ],
    },
    {
      name: 'project-feed',
      path: '/project-feed',
      components: [ledgerGrid({ table: 'projects' }, pageSize, 'loadMore')],
    },
    {
      name: 'atlas-share',
      path: '/atlas-share',
      components: [
        {
          type: 'kpi' as const,
          label: 'Projects billed to Atlas',
          dataSource: { table: 'projects' },
          kpiAggregate: {
            function: 'ratio' as const,
            numerator: { filter: [{ field: 'client', operator: 'eq' as const, value: 1 }] },
            denominator: { filter: [{ field: 'status', operator: 'isNotEmpty' as const }] },
          },
          kpiFormat: { type: 'percentage' as const },
        },
      ],
    },
  ],
})

/** Atlas and Cobalt are gold clients, Borealis silver. */
const LEDGER_CLIENTS = [
  { id: 1, name: 'Atlas', tier: 'gold' },
  { id: 2, name: 'Borealis', tier: 'silver' },
  { id: 3, name: 'Cobalt', tier: 'gold' },
] as const

/**
 * What project `n` holds. Every tenth project is archived; project `n` is
 * billed to client `n % 3 + 1` and logs two entries, `(7n mod 61)` hours and
 * one hour, so up to 60 projects every total is distinct (7 and 61 are
 * coprime) and a sort on the total has no ties to break.
 */
const ledgerProject = (n: number) => {
  const totalHours = ((7 * n) % 61) + 1
  const client = (n % 3) + 1
  return {
    n,
    name: `Project ${n}`,
    status: n % 10 === 0 ? 'archived' : 'active',
    budget: n * 1000,
    client,
    tier: LEDGER_CLIENTS[client - 1]?.tier ?? 'silver',
    entryHours: [(7 * n) % 61, 1] as const,
    totalHours,
    minutesLogged: totalHours * 60,
  }
}

type ExecuteQuery = (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>

/** Seed projects `from + 1` to `to` and their entries, each in one INSERT. */
const seedLedger = async (executeQuery: ExecuteQuery, from: number, to: number): Promise<void> => {
  if (from === 0) {
    const clients = LEDGER_CLIENTS.map((c) => `('${c.name}', '${c.tier}')`).join(', ')
    await executeQuery(`INSERT INTO clients (name, tier) VALUES ${clients}`)
  }
  const projects = Array.from({ length: to - from }, (_, i) => ledgerProject(from + i + 1))
  await executeQuery(
    `INSERT INTO projects (name, status, budget, client) VALUES ${projects
      .map((p) => `('${p.name}', '${p.status}', ${p.budget}, ${p.client})`)
      .join(', ')}`
  )
  await executeQuery(
    `INSERT INTO time_entries (project, hours) VALUES ${projects
      .flatMap((p) => p.entryHours.map((hours) => `(${p.n}, ${hours})`))
      .join(', ')}`
  )
}

/**
 * Seed the cost ledger as {@link seedLedger} does, then have PostgreSQL gather
 * its statistics at once. A cost criterion counts how many times a page reads
 * its window, not which plan PostgreSQL picks for a table it has never
 * analyzed: before its first statistics it plans the window sorted on the
 * hours with a plan that opens the logged hours twice per project (401 scans
 * where 201 suffice), and its own background analysis comes some seconds
 * later, so a comparison taken across it would depend on the clock. Every
 * counted opening therefore runs on the same statistics. The parity criteria
 * (007, 008, 012) count no scans and run on both engines: SQLite has no
 * background analysis, so its plans do not move under them, and its ledger is
 * seeded without this.
 */
const seedCostLedger = async (executeQuery: ExecuteQuery, from: number, to: number) => {
  await seedLedger(executeQuery, from, to)
  await executeQuery('ANALYZE')
}

/**
 * How many times PostgreSQL has opened `time_entries`, by a sequential or an
 * index scan, whoever asked. A server publishes its counts when it goes idle,
 * within ten seconds, so a reading is taken once the count has held still
 * longer than that.
 */
const ENTRY_TABLE_SCANS = `SELECT CAST(COALESCE(seq_scan, 0) + COALESCE(idx_scan, 0) AS INTEGER) AS scans
  FROM pg_stat_user_tables WHERE relname = 'time_entries'`

const settledEntryScans = async (executeQuery: ExecuteQuery): Promise<number> => {
  const read = async (): Promise<number> =>
    Number((await executeQuery(ENTRY_TABLE_SCANS)).rows[0]?.scans ?? 0)
  const state = { last: await read(), stillSince: Date.now() }
  await expect
    .poll(
      async () => {
        const now = await read()
        if (now !== state.last) Object.assign(state, { last: now, stillSince: Date.now() })
        return Date.now() - state.stillSince
      },
      { timeout: 90_000, intervals: [2000] }
    )
    .toBeGreaterThanOrEqual(12_000)
  return state.last
}

/** The body rows of the page's ledger grid (the header row excluded). */
const ledgerRows = (page: Page): Locator =>
  page.getByTestId('ledger-grid').getByRole('rowgroup').nth(1).getByRole('row')

/** The console's records grid of a table: its body rows. */
const consoleRows = (page: Page): Locator =>
  page.getByRole('grid').first().getByRole('rowgroup').nth(1).getByRole('row')

/** A page opened once, as its reader sees it, and the entry-table scans it cost. */
interface DrawnPage {
  readonly drawnRows: number
  readonly entryScans: number
}

/**
 * Open `path` in the browser and wait until its window is drawn, counting the
 * scans of the entries table everything the page read cost, between two
 * settled readings. Nothing else reaches the server in between.
 */
const openAndCount = async (
  page: Page,
  executeQuery: ExecuteQuery,
  path: string,
  window: DrawnWindow
): Promise<DrawnPage> => {
  const rows = window.rows
  const before = await settledEntryScans(executeQuery)
  await page.goto(path)
  await expect(rows(page).nth(window.size - 1)).toBeVisible({ timeout: 120_000 })
  const drawnRows = await rows(page).count()
  const after = await settledEntryScans(executeQuery)
  return { drawnRows, entryScans: after - before }
}

/** A page's opening in the browser, and what its document alone costs. */
interface DrawnOnce extends DrawnPage {
  /** The scans of the entries table the page's document alone costs, read live. */
  readonly documentAlone: number
}

/**
 * APP-PAGES-WINDOW-COST-004's half that holds whatever the timing (DEC-1780
 * A7): open `path` in the browser and count its scans as {@link openAndCount}
 * does, then request the same page's document alone, its answers read live
 * again (a client saved as it stands voids what the server kept), and count
 * that. The document does every read of the page, whether it waits for it or
 * not: a read it did not wait for still runs to its end. So an opening costs
 * more than its document only when a widget read again after load what the
 * page had already read. The page is opened once first, its work let end, and
 * what it kept voided, so the counted opening is a later one, as the
 * document's request is. Both run on the statistics {@link seedCostLedger}
 * gathered: without them, PostgreSQL plans the first opening differently from the document that
 * follows, and the counts would differ although the window is read once.
 */
const openOnceAndCount = async (
  page: Page,
  executeQuery: ExecuteQuery,
  path: string,
  window: DrawnWindow
): Promise<DrawnOnce> => {
  const voidKept = () => executeQuery("UPDATE clients SET tier = tier WHERE name = 'Cobalt'")
  await page.goto(path)
  await expect(window.rows(page).nth(window.size - 1)).toBeVisible({ timeout: 120_000 })
  await settledEntryScans(executeQuery)
  await voidKept()
  const opened = await openAndCount(page, executeQuery, path, window)
  await voidKept()
  const before = await settledEntryScans(executeQuery)
  const document = await page.request.get(path)
  expect(document.status(), path).toBe(200)
  const after = await settledEntryScans(executeQuery)
  return { ...opened, documentAlone: after - before }
}

/** The opening of `path` cost what its document alone costs: its window was read once. */
const expectWindowReadOnce = (path: string, opening: DrawnOnce): void => {
  expect(
    opening.documentAlone,
    `the document of ${path} opened no entry: the oracle measures nothing`
  ).toBeGreaterThan(0)
  expect(
    opening.entryScans,
    `${path} opened the entries table ${opening.entryScans} times where its document alone opens ` +
      `it ${opening.documentAlone} times: a widget read its window again after load`
  ).toBeLessThanOrEqual(opening.documentAlone)
}

/** The admin of the agency, seeded at boot so she can open the console as well. */
const NADIA = { email: 'nadia@agency.example', password: 'Ledger-Admin-2026!', name: 'Nadia' }

type CostFixtures = Pick<ServerFixtures, 'startServerWithSchema' | 'signIn'> & {
  readonly page: Page
  readonly executeQuery: ExecuteQuery
}

/**
 * Boot the ledger on PostgreSQL with 200 projects, sign in as the admin, and
 * burn the process's one-time warm-up on a page that reads no project.
 */
const bootCostLedger = async (fixtures: CostFixtures, freshDatabase = false): Promise<void> => {
  const { startServerWithSchema, signIn, page, executeQuery } = fixtures
  await startServerWithSchema(projectLedgerApp(COST_WINDOW), {
    databaseEngine: 'postgres',
    adminBootstrap: NADIA,
    freshDatabase,
  })
  await signIn({ email: NADIA.email, password: NADIA.password })
  await seedCostLedger(executeQuery, 0, SMALL_LEDGER)
  await page.goto('/clients')
  await expect(page.getByTestId('clients-grid').getByText('Cobalt', { exact: true })).toBeVisible()
}

/** How a cost criterion finds the window its page draws. */
interface DrawnWindow {
  readonly rows: (page: Page) => Locator
  readonly size: number
  /** The most entry-table scans one drawn row may cost. */
  readonly scansPerRow: number
}

const LEDGER_WINDOW: DrawnWindow = {
  rows: ledgerRows,
  size: COST_WINDOW,
  scansPerRow: ENTRY_SCANS_PER_DRAWN_ROW,
}

/**
 * The console's grid draws 25 records and reads the next 25 ahead of its
 * reader, so its ceiling covers two windows.
 */
const CONSOLE_WINDOW: DrawnWindow = {
  rows: consoleRows,
  size: PARITY_WINDOW,
  scansPerRow: 2 * ENTRY_SCANS_PER_DRAWN_ROW,
}

/**
 * The cost half of every cost criterion: the page opened over 200 projects
 * and again once the ledger holds 5,000. The entries table is opened no more
 * often the second time, and at most 8 times per drawn row.
 */
const expectPageCostBoundedByWindow = async (
  fixtures: CostFixtures,
  path: string,
  window: DrawnWindow = LEDGER_WINDOW
): Promise<void> => {
  const { page, executeQuery } = fixtures
  const small = await openAndCount(page, executeQuery, path, window)
  await seedCostLedger(executeQuery, SMALL_LEDGER, LARGE_LEDGER)
  const large = await openAndCount(page, executeQuery, path, window)
  expectDrawnWindowBounded(path, window, small, large)
}

/** The two openings of one page, compared: no growth, and at most the window's ceiling. */
const expectDrawnWindowBounded = (
  path: string,
  window: DrawnWindow,
  small: DrawnPage,
  large: DrawnPage
): void => {
  // The oracle is live: the page drew its window and the drawing read the entries
  expect(small.drawnRows).toBeGreaterThanOrEqual(window.size)
  expect(large.drawnRows).toBeGreaterThanOrEqual(window.size)
  expect(
    small.entryScans,
    'no scan of the entries table: the oracle measures nothing'
  ).toBeGreaterThan(0)
  expect(
    large.entryScans,
    'no scan of the entries table: the oracle measures nothing'
  ).toBeGreaterThan(0)

  const ceiling = window.scansPerRow * large.drawnRows
  expect(
    large.entryScans,
    `${path} drew ${large.drawnRows} projects and opened the entries table ${small.entryScans} times ` +
      `over ${SMALL_LEDGER} projects and ${large.entryScans} times over ${LARGE_LEDGER}; growth means ` +
      'the computed columns of projects the page does not draw were computed'
  ).toBeLessThanOrEqual(small.entryScans)
  expect(
    large.entryScans,
    `${large.entryScans} scans for ${large.drawnRows} drawn projects; the ceiling is ${ceiling}`
  ).toBeLessThanOrEqual(ceiling)
}

/** The seven page reads the cost guards (001 to 006, then 009) open, in criterion order. */
const GUARDED_PAGES = [
  ['/projects', LEDGER_WINDOW],
  ['/busiest-projects', LEDGER_WINDOW],
  ['/gold-projects', LEDGER_WINDOW],
  ['/gold-by-hours', LEDGER_WINDOW],
  ['/project-feed', LEDGER_WINDOW],
  ['/_admin/records/projects', CONSOLE_WINDOW],
  ['/projects-with-totals', LEDGER_WINDOW],
] as const

/** The page whose figure the cost criterion 010 opens. */
const FIGURE_PAGE = '/hours-logged'

/** The guarded page criterion 004 also holds to its document alone. */
const ONCE_PAGE = '/gold-by-hours'

/** One page's two openings, and the figure page's scans at each size. */
interface GuardedReadings {
  readonly pages: Readonly<Record<string, { small: DrawnPage; large: DrawnPage }>>
  readonly once: { readonly small: DrawnOnce; readonly large: DrawnOnce }
  readonly figure: { readonly small: number; readonly large: number }
  readonly share: { readonly small: LiveAndAgain; readonly large: LiveAndAgain }
}

/**
 * The regression's cost half: every guarded page, the figure page and the share page
 * (twice: live, then asked again) opened over 200 projects, then, once the
 * ledger holds 5,000, every one again. One boot for nine pages. The page
 * bound to the gold view is opened as {@link openOnceAndCount} opens it, so
 * its opening is also weighed against its document alone.
 */
const openGuardedPagesAtTwoSizes = async (fixtures: CostFixtures): Promise<GuardedReadings> => {
  const { page, executeQuery } = fixtures
  const open = async (size: number) => {
    const readings: DrawnPage[] = []
    const onceOf: DrawnOnce[] = []
    for (const [path, window] of GUARDED_PAGES) {
      if (path === ONCE_PAGE) {
        const opening = await openOnceAndCount(page, executeQuery, path, window)
        onceOf.push(opening)
        readings.push(opening)
      } else {
        readings.push(await openAndCount(page, executeQuery, path, window))
      }
    }
    const figure = await openFigureAndCount(page, executeQuery, FIGURE_PAGE, size)
    const share = await openShareLiveAndAgain(page, executeQuery, size)
    return { readings, once: onceOf[0]!, figure, share }
  }
  const small = await open(SMALL_LEDGER)
  await seedCostLedger(executeQuery, SMALL_LEDGER, LARGE_LEDGER)
  const large = await open(LARGE_LEDGER)
  return {
    pages: Object.fromEntries(
      GUARDED_PAGES.map(([path], i) => [
        path,
        { small: small.readings[i]!, large: large.readings[i]! },
      ])
    ),
    once: { small: small.once, large: large.once },
    figure: { small: small.figure, large: large.figure },
    share: { small: small.share, large: large.share },
  }
}

/** The hours logged by projects 1 to `size`, as an en-US figure. */
const hoursLoggedFigure = (size: number): string =>
  Array.from({ length: size }, (_, i) => ledgerProject(i + 1).totalHours)
    .reduce((sum, hours) => sum + hours, 0)
    .toLocaleString('en-US')

/** The value line of the KPI card carrying exactly `label`. */
const kpiValue = (page: Page, label: string): Locator =>
  page
    .locator('[data-component="kpi"]')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('[data-role="kpi-value"]')

/**
 * The cost of a figure over every project: the page showing the hours logged
 * in all, opened over 200 projects and again over 5,000. Summing the hours of
 * every project reads the entries table as a whole, but once, never once per
 * project: the second opening costs no more scans than the first.
 */
const expectFigureCostConstant = async (fixtures: CostFixtures, path: string): Promise<void> => {
  const { page, executeQuery } = fixtures
  const small = await openFigureAndCount(page, executeQuery, path, SMALL_LEDGER)
  await seedCostLedger(executeQuery, SMALL_LEDGER, LARGE_LEDGER)
  const large = await openFigureAndCount(page, executeQuery, path, LARGE_LEDGER)
  expectFigureCostBounded(small, large)
}

/**
 * Open the figure page over a ledger of `size` projects, wait for its exact
 * sum, and count the scans of the entries table the opening cost.
 */
const openFigureAndCount = async (
  page: Page,
  executeQuery: ExecuteQuery,
  path: string,
  size: number
): Promise<number> => {
  const before = await settledEntryScans(executeQuery)
  await page.goto(path)
  // The figure is right: the sum of the hours of every project, archived ones included
  await expect(kpiValue(page, 'Hours logged')).toHaveText(hoursLoggedFigure(size), {
    timeout: 120_000,
  })
  return (await settledEntryScans(executeQuery)) - before
}

/** The figure page's two openings, compared: no growth. */
const expectFigureCostBounded = (small: number, large: number): void => {
  expect(small, 'no scan of the entries table: the oracle measures nothing').toBeGreaterThan(0)
  expect(
    large,
    `the hours logged opened the entries table ${small} times over ${SMALL_LEDGER} projects and ` +
      `${large} times over ${LARGE_LEDGER}; growth means the hours were summed project by project`
  ).toBeLessThanOrEqual(small)
}

/** The page showing the ratio the criteria 011 and 012 open. */
const SHARE_PAGE = '/atlas-share'
const SHARE_LABEL = 'Projects billed to Atlas'

/** The projects of a ledger of `size` billed to Atlas (client 1), archived ones included. */
const atlasProjects = (size: number): number =>
  Array.from({ length: size }, (_, i) => ledgerProject(i + 1)).filter((p) => p.client === 1).length

/** A whole number as a pattern, its thousands separator optional. */
const countPattern = (n: number): string =>
  n >= 1000 ? `${Math.floor(n / 1000)},?${String(n % 1000).padStart(3, '0')}` : String(n)

/** The caption of the KPI card carrying exactly `label`: a ratio's two counts. */
const kpiCaption = (page: Page, label: string): Locator =>
  page
    .locator('[data-component="kpi"]')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('[data-role="kpi-caption"]')

/**
 * Open the share page over a ledger of `size` projects, wait for the ratio's
 * two counts (Atlas's projects over every project), and count the scans of the
 * entries table the opening cost.
 */
const openShareAndCount = async (
  page: Page,
  executeQuery: ExecuteQuery,
  size: number
): Promise<number> => {
  const before = await settledEntryScans(executeQuery)
  await page.goto(SHARE_PAGE)
  await expect(kpiCaption(page, SHARE_LABEL)).toHaveText(
    new RegExp(`^${countPattern(atlasProjects(size))} / ${countPattern(size)}$`),
    { timeout: 120_000 }
  )
  return (await settledEntryScans(executeQuery)) - before
}

/** The share page opened twice over one size: right after a write, then with nothing written. */
interface LiveAndAgain {
  readonly live: number
  readonly again: number
}

/**
 * The share page opened right after the last write (live) and again with
 * nothing written since (asked again), over a ledger of `size` projects.
 */
const openShareLiveAndAgain = async (
  page: Page,
  executeQuery: ExecuteQuery,
  size: number
): Promise<LiveAndAgain> => ({
  live: await openShareAndCount(page, executeQuery, size),
  again: await openShareAndCount(page, executeQuery, size),
})

/**
 * APP-PAGES-WINDOW-COST-011, shared by its @spec and the regression step.
 * Read live, the ratio's two counts open the logged hours no more often over
 * 5,000 projects than over 200: they count stored rows, never every rollup of
 * the table. Asked again, no more often than live. `instrument` is the scans
 * the figure of the hours logged cost in the same boot: it proves the count of
 * scans counts, whatever the ratio costs.
 */
const expectRatioCostBounded = (
  instrument: number,
  small: LiveAndAgain,
  large: LiveAndAgain
): void => {
  expect(instrument, 'no scan of the entries table: the oracle measures nothing').toBeGreaterThan(0)
  expect(
    large.live,
    `the ratio opened the entries table ${small.live} times over ${SMALL_LEDGER} projects and ` +
      `${large.live} times over ${LARGE_LEDGER}; growth means its counts computed every ` +
      'computed column of every project'
  ).toBeLessThanOrEqual(small.live)
  expect(small.again).toBeLessThanOrEqual(small.live)
  expect(large.again).toBeLessThanOrEqual(large.live)
}

/** APP-PAGES-WINDOW-COST-011: the figure of the hours logged, then the share page, at two sizes. */
const expectRatioCostConstant = async (fixtures: CostFixtures): Promise<void> => {
  const { page, executeQuery } = fixtures
  const instrument = await openFigureAndCount(page, executeQuery, FIGURE_PAGE, SMALL_LEDGER)
  const small = await openShareLiveAndAgain(page, executeQuery, SMALL_LEDGER)
  await seedCostLedger(executeQuery, SMALL_LEDGER, LARGE_LEDGER)
  const large = await openShareLiveAndAgain(page, executeQuery, LARGE_LEDGER)
  expectRatioCostBounded(instrument, small, large)
}

/**
 * APP-PAGES-WINDOW-COST-012, shared by its @spec and the regression step:
 * Theo opens the share page; its two counts are the database's own counts of
 * the live projects his row rule admits, Atlas's over all of them.
 */
async function expectMemberRatioCountedByTheDatabase(
  page: Page,
  executeQuery: ExecuteQuery
): Promise<void> {
  const liveCount = async (condition: string): Promise<number> =>
    Number(
      (
        await executeQuery(
          `SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL AND status <> 'archived' AND ${condition}`
        )
      ).rows[0]?.n
    )
  const atlas = await liveCount('client = 1')
  const every = await liveCount('1 = 1')
  // The database agrees with the seed: the counts are not vacuous
  expect(atlas).toBe(memberProjects().filter((p) => p.client === 1).length)
  expect(every).toBe(memberProjects().length)
  await page.goto(SHARE_PAGE)
  await expect(kpiCaption(page, SHARE_LABEL)).toHaveText(`${atlas} / ${every}`)
  // The percentage is their quotient, as the card writes it
  const shown = (await kpiValue(page, SHARE_LABEL).textContent()) ?? ''
  expect(shown).toMatch(/%$/)
  expect(Math.abs(Number.parseFloat(shown) - (100 * atlas) / every)).toBeLessThan(0.01)
}

// ---------------------------------------------------------------------------
// Parity: what a member reads on each page, on both engines
// ---------------------------------------------------------------------------

/** The ledger's parity seed: 60 projects, two of them trashed by the admin. */
const PARITY_LEDGER = 60
const PARITY_TRASHED = [7, 13] as const

/** The projects a member reads: not archived, not trashed. */
const memberProjects = (): readonly ReturnType<typeof ledgerProject>[] =>
  Array.from({ length: PARITY_LEDGER }, (_, i) => ledgerProject(i + 1)).filter(
    (p) => p.status !== 'archived' && !(PARITY_TRASHED as readonly number[]).includes(p.n)
  )

const byHoursDesc = (
  a: ReturnType<typeof ledgerProject>,
  b: ReturnType<typeof ledgerProject>
): number => b.totalHours - a.totalHours

/** What each page shows a member, in its order, every page of it. */
const MEMBER_PAGES = {
  '/projects': () => memberProjects(),
  '/busiest-projects': () => [...memberProjects()].sort(byHoursDesc),
  '/gold-projects': () => memberProjects().filter((p) => p.tier === 'gold'),
  '/gold-by-hours': () =>
    memberProjects()
      .filter((p) => p.tier === 'gold')
      .sort(byHoursDesc),
  '/project-feed': () => memberProjects(),
} as const

/** A drawn row as a member reads it: no budget, the computed values as numbers. */
const memberRowOf = (p: ReturnType<typeof ledgerProject>): readonly string[] => [
  p.name,
  p.tier,
  String(p.totalHours),
  String(p.minutesLogged),
]

/** The cells of every drawn row of the page's grid. */
const drawnCells = async (page: Page): Promise<readonly (readonly string[])[]> =>
  ledgerRows(page).evaluateAll((rows) =>
    rows.map((row) =>
      Array.from(row.querySelectorAll('td')).map((cell) => (cell.textContent ?? '').trim())
    )
  )

type ParityFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember'
> & {
  readonly page: Page
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQuery
}

/**
 * Boot the parity ledger on `dialect`: 60 projects, two trashed by the admin,
 * then sign in as Theo, a member, who reads every project not archived.
 */
const bootParityLedger = async (
  fixtures: ParityFixtures,
  dialect: 'postgres' | 'sqlite',
  freshDatabase = false
): Promise<void> => {
  const { startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember } = fixtures
  await startServerWithSchema(projectLedgerApp(PARITY_WINDOW), {
    databaseEngine: dialect,
    freshDatabase,
  })
  await createAuthenticatedAdmin({ email: 'nadia@agency.example' })
  await seedLedger(fixtures.executeQuery, 0, PARITY_LEDGER)
  for (const id of PARITY_TRASHED) {
    expect((await fixtures.request.delete(`/api/tables/projects/records/${id}`)).status()).toBe(204)
  }
  await createAuthenticatedMember({ email: 'theo@agency.example' })
}

/** APP-PAGES-WINDOW-COST-007, shared by its @spec and the regression step. */
async function expectMemberPagesDrawnAsToday(page: Page): Promise<void> {
  for (const [path, expected] of Object.entries(MEMBER_PAGES)) {
    await page.goto(path)
    const firstWindow = expected().slice(0, PARITY_WINDOW).map(memberRowOf)
    await expect(ledgerRows(page).nth(firstWindow.length - 1)).toBeVisible()
    // Values and order: the member's first window, exactly
    expect(await drawnCells(page), `${path}: values and order`).toEqual(firstWindow)
    // Masks: the budget is the admin's alone, on no page of hers
    const grid = page.getByTestId('ledger-grid')
    await expect(grid.getByRole('columnheader', { name: 'Project' })).toBeVisible()
    await expect(grid.getByRole('columnheader', { name: 'Budget' })).toHaveCount(0)
  }
}

/** APP-PAGES-WINDOW-COST-008, shared by its @spec and the regression step. */
async function expectDrawnTotalsCountedByTheDatabase(
  page: Page,
  executeQuery: ExecuteQuery
): Promise<void> {
  const liveCount = async (condition: string): Promise<number> =>
    Number(
      (
        await executeQuery(
          `SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL AND status <> 'archived' AND ${condition}`
        )
      ).rows[0]?.n
    )
  const goldClients = LEDGER_CLIENTS.filter((c) => c.tier === 'gold').map((c) => c.id)
  const totals = {
    '/projects': await liveCount('1 = 1'),
    '/busiest-projects': await liveCount('1 = 1'),
    '/gold-projects': await liveCount(`client IN (${goldClients.join(', ')})`),
    '/gold-by-hours': await liveCount(`client IN (${goldClients.join(', ')})`),
  } as const
  // The database agrees with the seed: the counts are not vacuous
  expect(totals['/projects']).toBe(MEMBER_PAGES['/projects']().length)
  expect(totals['/gold-projects']).toBe(MEMBER_PAGES['/gold-projects']().length)
  for (const [path, total] of Object.entries(totals)) {
    await page.goto(path)
    await expect(
      page.getByTestId('ledger-grid').getByText(`1–${PARITY_WINDOW} of ${total}`, { exact: true }),
      `${path}: the drawn total is the database count of what Theo may read`
    ).toBeVisible()
  }
}

test.describe('US-PAGES-DATA-LOADING-PAGE-WINDOW-COST: A page drawing a window of a computed table computes that window only', () => {
  test(
    'APP-PAGES-WINDOW-COST-001: a page drawing 100 projects of a ledger with lookups, rollups, counts and a formula opens the logged hours no more often over 5,000 projects than over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: Nadia's agency ledger on PostgreSQL, 200 projects with their logged hours
      const fixtures = { page, startServerWithSchema, signIn, executeQuery }
      await bootCostLedger(fixtures)

      // WHEN: she opens the projects page over 200 projects, then over 5,000
      // THEN: the hours of the projects it does not draw are never computed
      await expectPageCostBoundedByWindow(fixtures, '/projects')
    }
  )

  test(
    'APP-PAGES-WINDOW-COST-002: a page drawing the 100 projects with the most hours opens the logged hours no more often over 5,000 projects than over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: Nadia's agency ledger on PostgreSQL, 200 projects with their logged hours
      const fixtures = { page, startServerWithSchema, signIn, executeQuery }
      await bootCostLedger(fixtures)

      // WHEN: she opens the busiest projects, sorted on the hours rollup, over 200 then 5,000
      // THEN: the sort reads the hours once, grouped, never once per project of the table
      await expectPageCostBoundedByWindow(fixtures, '/busiest-projects')
    }
  )

  test(
    'APP-PAGES-WINDOW-COST-003: a page drawing 100 projects of gold clients opens the logged hours no more often over 5,000 projects than over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: Nadia's agency ledger on PostgreSQL, 200 projects with their logged hours
      const fixtures = { page, startServerWithSchema, signIn, executeQuery }
      await bootCostLedger(fixtures)

      // WHEN: she opens the gold clients' projects, filtered on the tier lookup, over 200 then 5,000
      // THEN: the hours of the projects it does not draw are never computed
      await expectPageCostBoundedByWindow(fixtures, '/gold-projects')
    }
  )

  // DEC-1780 A7: an opening costs one read of its window, whatever the timing.
  test(
    'APP-PAGES-WINDOW-COST-004: a page drawing a view of gold clients’ projects by hours opens the logged hours as one read of its window does, never twice, whatever the timing, and no more often over 5,000 projects than over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: Nadia's agency ledger on PostgreSQL, 200 projects with their logged hours
      const fixtures = { page, startServerWithSchema, signIn, executeQuery }
      await bootCostLedger(fixtures)

      // WHEN: she opens the page bound to the view, over 200 then 5,000 projects
      const small = await openOnceAndCount(page, executeQuery, '/gold-by-hours', LEDGER_WINDOW)
      await seedCostLedger(executeQuery, SMALL_LEDGER, LARGE_LEDGER)
      const large = await openOnceAndCount(page, executeQuery, '/gold-by-hours', LEDGER_WINDOW)

      // THEN: each opening costs one read of the window, whether the page
      // carried the grid's answer or the grid read it after load …
      expectWindowReadOnce('/gold-by-hours', small)
      expectWindowReadOnce('/gold-by-hours', large)

      // … and the view's filter and sort cost what the page's own would
      expectDrawnWindowBounded('/gold-by-hours', LEDGER_WINDOW, small, large)
    }
  )

  test(
    'APP-PAGES-WINDOW-COST-005: a page whose grid loads more projects on demand opens the logged hours no more often over 5,000 projects than over 200 for its first 100 (PostgreSQL)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: Nadia's agency ledger on PostgreSQL, 200 projects with their logged hours
      const fixtures = { page, startServerWithSchema, signIn, executeQuery }
      await bootCostLedger(fixtures)

      // WHEN: she opens the project feed, over 200 then 5,000 projects
      // THEN: its first 100 projects cost what the same window costs on any other grid
      await expectPageCostBoundedByWindow(fixtures, '/project-feed')
    }
  )

  test(
    'APP-PAGES-WINDOW-COST-006: the console’s records page of the projects opens the logged hours no more often over 5,000 projects than over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: Nadia's agency ledger on PostgreSQL, 200 projects, Nadia the console's operator
      const fixtures = { page, startServerWithSchema, signIn, executeQuery }
      await bootCostLedger(fixtures)

      // WHEN: she opens the projects in the console's records, over 200 then 5,000 projects
      // THEN: its grid computes the hours of the projects it draws, and of no other
      await expectPageCostBoundedByWindow(fixtures, '/_admin/records/projects', CONSOLE_WINDOW)
    }
  )

  test(
    'APP-PAGES-WINDOW-COST-009: a page drawing 100 projects above the hours logged in all opens the logged hours no more often over 5,000 projects than over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: Nadia's agency ledger on PostgreSQL, 200 projects with their logged hours
      const fixtures = { page, startServerWithSchema, signIn, executeQuery }
      await bootCostLedger(fixtures)

      // WHEN: she opens the projects with the hours logged in all summed below the grid,
      // over 200 then 5,000 projects
      // THEN: the sum reads the hours once, as a whole, never once per project of the table
      await expectPageCostBoundedByWindow(fixtures, '/projects-with-totals')
    }
  )

  test(
    'APP-PAGES-WINDOW-COST-010: a figure of the hours logged by every project opens the logged hours no more often over 5,000 projects than over 200, and shows their exact sum (PostgreSQL)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: Nadia's agency ledger on PostgreSQL, 200 projects with their logged hours
      const fixtures = { page, startServerWithSchema, signIn, executeQuery }
      await bootCostLedger(fixtures)

      // WHEN: she opens the page showing the hours logged in all, over 200 then 5,000 projects
      // THEN: the figure is the exact sum, read once as a whole, never project by project
      await expectFigureCostConstant(fixtures, '/hours-logged')
    }
  )

  test(
    'APP-PAGES-WINDOW-COST-011: a figure showing the share of projects billed to one client opens the logged hours no more often over 5,000 projects than over 200, opened right after a write and again with nothing written, and shows its two exact counts (PostgreSQL)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: Nadia's agency ledger on PostgreSQL, 200 projects with their logged hours
      const fixtures = { page, startServerWithSchema, signIn, executeQuery }
      await bootCostLedger(fixtures)

      // WHEN: she opens the page showing the share of projects billed to Atlas,
      // right after the seed and again, then the same once the ledger holds 5,000
      // THEN: each opening shows Atlas's projects over every project, counted
      // exactly, and the counts open the logged hours no more often over 5,000
      // projects than over 200, and asked again no more often than live
      await expectRatioCostConstant(fixtures)
    }
  )

  eachDialect('Ledger pages drawn as today', (dialect) => {
    test(
      'APP-PAGES-WINDOW-COST-007: a member reads each ledger page: its values in their order, and never a hidden field',
      { tag: ['@spec', '@domain:pages'] },
      async ({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        executeQuery,
      }) => {
        // GIVEN: the ledger with 60 projects, 6 archived and 2 trashed, and Theo, a member
        await bootParityLedger(
          {
            page,
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            executeQuery,
          },
          dialect
        )

        // WHEN: Theo opens every page drawing the projects
        // THEN: each draws his first 25 projects, in its order, with their tier, hours and
        // minutes, never a budget, never an archived or trashed project
        await expectMemberPagesDrawnAsToday(page)
      }
    )

    test(
      'APP-PAGES-WINDOW-COST-008: the total each ledger page draws for a member is the database count of the projects he may read',
      { tag: ['@spec', '@domain:pages'] },
      async ({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        executeQuery,
      }) => {
        // GIVEN: the ledger with 60 projects, 6 archived and 2 trashed, and Theo, a member
        await bootParityLedger(
          {
            page,
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            executeQuery,
          },
          dialect
        )

        // WHEN: Theo opens each paged page drawing the projects
        // THEN: its pager counts exactly the live projects his row rule and its filter admit
        await expectDrawnTotalsCountedByTheDatabase(page, executeQuery)
      }
    )

    test(
      'APP-PAGES-WINDOW-COST-012: a figure showing the share of projects billed to one client counts, for a member, exactly the live projects he may read, on both engines',
      { tag: ['@spec', '@domain:pages'] },
      async ({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        executeQuery,
      }) => {
        // GIVEN: the ledger with 60 projects, 6 archived and 2 trashed, and Theo, a member
        await bootParityLedger(
          {
            page,
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            executeQuery,
          },
          dialect
        )

        // WHEN: Theo opens the page showing the share of projects billed to Atlas
        // THEN: its two counts are the database's counts of the projects his row
        // rule admits, Atlas's over all of them, and its percentage their quotient
        await expectMemberRatioCountedByTheDatabase(page, executeQuery)
      }
    )

    test(
      'APP-PAGES-WINDOW-COST-REGRESSION: a page drawing a window of a computed table computes that window only, and draws exactly what it drew',
      { tag: ['@regression', '@domain:pages'] },
      async ({
        page,
        request,
        startServerWithSchema,
        signIn,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        executeQuery,
      }) => {
        test.setTimeout(900_000)
        const parity = {
          page,
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          executeQuery,
        }

        // the parity half, on both engines: one ledger, read by Theo
        await test.step('APP-PAGES-WINDOW-COST-007: a member reads the values and the order of each ledger page', async () => {
          await bootParityLedger(parity, dialect)
          await expectMemberPagesDrawnAsToday(page)
        })

        await test.step('APP-PAGES-WINDOW-COST-008: each total a member is drawn is the database count of what he may read', async () => {
          await expectDrawnTotalsCountedByTheDatabase(page, executeQuery)
        })

        await test.step('APP-PAGES-WINDOW-COST-012: the share of projects billed to one client counts exactly what a member may read', async () => {
          await expectMemberRatioCountedByTheDatabase(page, executeQuery)
        })

        // the cost half: PostgreSQL counts every scan of a table, so these read
        // on PostgreSQL only, eight pages over one fresh ledger at two sizes
        if (dialect === 'postgres') {
          const cost = { page, startServerWithSchema, signIn, executeQuery }
          await bootCostLedger(cost, true)
          const readings = await openGuardedPagesAtTwoSizes(cost)
          const expectGuarded = (index: number): void => {
            const [path, window] = GUARDED_PAGES[index]!
            const reading = readings.pages[path]!
            expectDrawnWindowBounded(path, window, reading.small, reading.large)
          }

          await test.step('APP-PAGES-WINDOW-COST-001: a page of 100 projects opens the hours as often over 5,000 projects as over 200', async () => {
            expectGuarded(0)
          })

          await test.step('APP-PAGES-WINDOW-COST-002: a page of the 100 busiest projects opens the hours as often over 5,000 as over 200', async () => {
            expectGuarded(1)
          })

          await test.step('APP-PAGES-WINDOW-COST-003: a page of 100 gold clients’ projects opens the hours as often over 5,000 as over 200', async () => {
            expectGuarded(2)
          })

          await test.step('APP-PAGES-WINDOW-COST-004: a page bound to the gold view opens the hours as one read of its window does, and as often over 5,000 as over 200', async () => {
            expectWindowReadOnce(ONCE_PAGE, readings.once.small)
            expectWindowReadOnce(ONCE_PAGE, readings.once.large)
            expectGuarded(3)
          })

          await test.step('APP-PAGES-WINDOW-COST-005: a feed’s first 100 projects open the hours as often over 5,000 as over 200', async () => {
            expectGuarded(4)
          })

          await test.step('APP-PAGES-WINDOW-COST-006: the console’s records of the projects open the hours as often over 5,000 as over 200', async () => {
            expectGuarded(5)
          })

          await test.step('APP-PAGES-WINDOW-COST-009: a page of 100 projects above the hours logged in all opens the hours as often over 5,000 as over 200', async () => {
            expectGuarded(6)
          })

          await test.step('APP-PAGES-WINDOW-COST-010: the figure of the hours logged in all opens the hours as often over 5,000 as over 200, and shows their exact sum', async () => {
            // The figure over 5,000 projects was read from the database, not
            // answered from memory: a reading of 0 would pass the bound below
            expect(
              readings.figure.large,
              'no scan of the entries table over 5,000 projects: the figure came from memory'
            ).toBeGreaterThan(0)
            expectFigureCostBounded(readings.figure.small, readings.figure.large)
          })

          await test.step('APP-PAGES-WINDOW-COST-011: the share of projects billed to one client opens the hours as often over 5,000 as over 200, live and asked again', async () => {
            expectRatioCostBounded(
              readings.figure.small,
              readings.share.small,
              readings.share.large
            )
          })
        }
      }
    )
  })
})
