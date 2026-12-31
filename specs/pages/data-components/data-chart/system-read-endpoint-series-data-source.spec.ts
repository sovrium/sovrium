/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { recordAnswers, waitForAnswer } from '@/specs/helpers/first-answers'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC `chart` **system data-source** binding (rows/series).
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-chart.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CHART-SYSTEM-SOURCE
 *     (title "System Read Endpoint Series Data Source" → this file's slug)
 *
 * The `chart` component binds to a DB table and renders `series`/`xAxis`
 * over those rows:
 *   `dataSource: { table, view?, filter?, sort? }` (cross-validated against
 *   app.tables); the chart island fetches `/api/tables/:t/records` and renders
 *   `series`/`xAxis`/`chartType` over the DB rows.
 *
 * With the DISCRIMINATED `dataSource.system` variant a `chart` reads its ROWS from a system read
 * endpoint (any `/api/admin/*`, `/api/analytics/*`, or system read route) instead of a DB table:
 *
 *   dataSource:
 *     system:
 *       endpoint: /api/analytics/overview      # required — the read endpoint path
 *       rowsKey: timeSeries                     # array key in the envelope (default 'items')
 *       query: { from: ..., to: ..., granularity: day }   # optional STATIC query params
 *   chartType: area
 *   xAxis: { field: period, format: date }
 *   series:
 *     - { field: pageViews, label: Pages vues }
 *     - { field: uniqueVisitors, label: Visiteurs uniques }
 *     - { field: sessions, label: Sessions }
 *
 * The chart fetches `system.endpoint` (merging `system.query`), reads the rows
 * array at `rowsKey`, normalizes `{ [rowsKey]: [...rows] }` to the chart's
 * records, and renders the existing `series`/`xAxis`/`chartType` config over
 * those rows. `app.tables` cross-validation is SKIPPED (no declared table).
 *
 * Contract this spec locks:
 *  1. With `dataSource.system`, the chart FETCHES `system.endpoint` (rows at
 *     `rowsKey`) instead of `/api/tables/:t/records`, and renders `series`/`xAxis`
 *     over the endpoint rows. `dataSource.table` is NOT required and the
 *     `app.tables` cross-validation is SKIPPED for a system source — the chart
 *     must NOT fall into the "missing dataSource.table binding" warning state.
 *  2. `dataSource.system.query` static params are merged into the endpoint
 *     request (the analytics overview endpoint REQUIRES a from/to/granularity
 *     window — the static query carries it).
 *  3. An endpoint that returns zero rows → the existing empty state
 *     (`emptyMessage` / `ChartEmpty`), exactly as on the DB-table path.
 *  4. The chart's accessible-name / role behaviour is the SAME as for a
 *     table-bound chart of the same `chartType` + `series` (a multi-series area
 *     chart renders `<svg role="img" aria-label="Area chart">`).
 *  5. The normal `{ table }` DB-table binding fetches `/api/tables/:t/records` and renders over
 *    DB records (discriminated-union regression).
 *  6. A read that is refused or fails shows a plain notice ("Couldn’t load the
 *     chart.") and NEVER the empty state, the response body, its machine code or
 *     its status. The failure is made where the read happens: the server reads
 *     the endpoint as the reader while drawing the page, so a refusal (a reader
 *     the endpoint answers 404) is carried in the page and the chart starts from
 *     it, and a server failure (5xx) is left out and read again after load,
 *     where it fails in turn. A browser-side stub of the endpoint would never be
 *     used.
 *
 * The chart island (`src/presentation/islands/chart/chart-island.tsx` + `use-chart-records.ts`)
 * accepts a discriminated `dataSource` and fetches `system.endpoint` (rows at `rowsKey`) instead of
 * `/api/tables/:t/records` for a system source.
 *
 * The system source is exercised against the REAL analytics overview read endpoint `GET
 * /api/analytics/overview` (envelope `{ summary:{pageViews,uniqueVisitors,sessions},
 * timeSeries:[{period,pageViews,uniqueVisitors,sessions}] }`), on an `analytics: true` auth-enabled
 * app where an admin is signed in. The whole `/api/analytics/*` group is registered ONLY when the
 * app declares an `analytics` block, and the overview endpoint REQUIRES a `from`/`to` window
 * (`granularity` defaults to `day`) — so the chart's `system.query` carries the window a real
 * audience dashboard declares: the last thirty days, up to tomorrow, computed when the spec loads
 * so the views seeded during the test always land inside it. A daily series over that window is
 * small, so the server carries its answer in the page; the spec observes the answer by whichever
 * door brought it (`specs/helpers/first-answers.ts`), never by waiting for a browser request the
 * page no longer has to send. Page-views are seeded via the public `POST /api/analytics/collect`,
 * mirroring `specs/admin/console/dashboard/pages-analytics.spec.ts`.
 *
 * The EMPTY case (CHART-SYSTEM-005 + the regression's first step) deliberately
 * binds to a DIFFERENT endpoint — `GET /api/admin/automations/runs` (rowsKey
 * `items`) — because the analytics overview self-pollutes: Sovrium auto-injects an
 * inline analytics collect beacon into every rendered page (`DynamicPage`), so
 * visiting the chart's OWN analytics route self-seeds one page-view before the
 * chart reads the overview, making `timeSeries: []` unreachable there. The runs
 * endpoint has no such self-collection (visiting a page never creates a run), so an
 * app that declares an automation but triggers no run returns `{ items: [] }` →
 * `ChartEmpty`. This mirrors how the sibling table system-source spec proves
 * its empty case. The empty-rows → `ChartEmpty` path is identical regardless of
 * which system endpoint backs it.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Chart System Admin' }

const DAY_MS = 86_400_000
const startOfUtcDay = (ms: number): string =>
  new Date(Math.floor(ms / DAY_MS) * DAY_MS).toISOString()

/**
 * The analytics window carried in `system.query`: the last thirty days up to
 * the end of tomorrow (UTC), the window an audience dashboard declares. Any view
 * seeded during the test lands inside it, at any hour, and its daily series (32
 * points) fits the page's data block, so the server carries the answer.
 */
const ANALYTICS_WINDOW = {
  from: startOfUtcDay(Date.now() - 30 * DAY_MS),
  to: startOfUtcDay(Date.now() + 2 * DAY_MS),
  granularity: 'day',
} as const

/** Seed `count` page-views for `path` via the public collect endpoint (204 each). */
async function seedPageViews(
  request: { post: (url: string, opts: { data: unknown }) => Promise<{ status: () => number }> },
  path: string,
  count: number
): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await request.post('/api/analytics/collect', {
      data: { p: path, t: `Page ${path}`, sw: 1280, sh: 800 },
    })
  }
}

/**
 * An auth-enabled, analytics-enabled app whose dashboard page renders a
 * multi-series AREA chart bound to the analytics overview SYSTEM endpoint via
 * `dataSource.system`. The chart describes the ENDPOINT envelope shape
 * (`xAxis.field: period`; series fields `pageViews`/`uniqueVisitors`/`sessions`),
 * NOT a declared table — so `app.tables` cross-validation must be skipped. The
 * STATIC `system.query` carries the required analytics window.
 */
const chartSystemApp = {
  name: 'chart-system-source-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  analytics: true,
  pages: [
    {
      id: '1',
      name: 'audience-dashboard',
      path: '/audience',
      components: [
        {
          type: 'chart',
          dataSource: {
            system: {
              endpoint: '/api/analytics/overview',
              rowsKey: 'timeSeries',
              query: ANALYTICS_WINDOW,
            },
          },
          chartType: 'area',
          xAxis: { field: 'period', format: 'date' },
          series: [
            { field: 'pageViews', label: 'Pages vues' },
            { field: 'uniqueVisitors', label: 'Visiteurs uniques' },
            { field: 'sessions', label: 'Sessions' },
          ],
          emptyMessage: 'No audience data yet',
        },
      ],
    },
  ],
} as const

/**
 * The empty-state app — a system-source chart bound to the admin automation-runs
 * endpoint (`/api/admin/automations/runs`, rowsKey `items`), which is genuinely
 * empty on a fresh app and (unlike the analytics overview) does NOT self-pollute.
 *
 * Why NOT `/api/analytics/overview` here: Sovrium auto-injects an inline analytics
 * collect beacon into every rendered page (`DynamicPage`), so visiting the chart's
 * own route self-collects ONE page-view for that path BEFORE the chart reads the
 * overview — `timeSeries` is therefore never empty on an analytics page's OWN
 * route, making "zero rows" unachievable there. The runs endpoint has no such
 * self-collection: visiting a page never creates an automation run, so an app that
 * declares an automation but TRIGGERS no run returns `{ items: [] }` → `ChartEmpty`.
 * This is the exact dodge the sibling table system-source spec uses for its
 * empty case (`specs/pages/data-components/data-table/system-read-endpoint-data-source.spec.ts`).
 *
 * The chart is a bar chart of run duration by automation name over the runs rows.
 * The declared `articles` table + automation exist only to register a (never-fired)
 * automation; no run is triggered, so the endpoint stays empty.
 */
const chartSystemEmptyApp = {
  name: 'chart-system-source-empty-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'views', type: 'number' as const },
        { name: 'noted', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'bump-views-on-update',
      trigger: {
        type: 'record' as const,
        table: 'articles',
        events: ['update' as const],
        watchFields: ['views'],
      },
      actions: [
        {
          name: 'noteUpdate',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'articles',
            data: { noted: 'yes' },
            filter: {
              conditions: [{ field: 'views', operator: 'greaterThanOrEqual' as const, value: 0 }],
            },
          },
        },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'runs-dashboard',
      path: '/runs',
      components: [
        {
          type: 'chart',
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
            },
          },
          chartType: 'bar',
          xAxis: { field: 'automationName' },
          series: [{ field: 'durationMs', label: 'Durée' }],
          emptyMessage: 'Aucune exécution',
        },
      ],
    },
  ],
} as const

/**
 * The DB-table binding — declared alongside the system source to prove the `{ table }` chart path
 * fetches `/api/tables/:t/records` and renders over DB records (regression guard for the
 * discriminated union). A single-series bar chart of revenue by category over a real `orders`
 * table.
 */
const dbChartApp = {
  name: 'chart-db-source-app',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'category', type: 'single-line-text' as const },
        { name: 'revenue', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'sales-dashboard',
      path: '/dashboard/sales',
      components: [
        {
          type: 'chart',
          dataSource: { table: 'orders' },
          chartType: 'bar',
          xAxis: { field: 'category' },
          yAxis: { field: 'revenue', format: 'currency' },
          emptyMessage: 'No sales data available',
        },
      ],
    },
  ],
} as const

// ---------------------------------------------------------------------------
// Schema-ADDITIVE regression-only app variants.
//
// The harness keys per-test DB reuse on `testInfo` (NOT on the app), so the
// regression's steps boot SUCCESSIVE apps against the SAME reused database. The
// empty step boots `chartSystemEmptyApp` (which owns an `articles` table + a
// `bump-views-on-update` automation); a later boot of the bare `chartSystemApp`
// (no tables) would ask the migrator to DROP `articles` — a destructive op the
// schema initializer rejects, crashing the boot. So the regression variants are
// schema-ADDITIVE: each carries `articles` (and the automation) forward, making
// every reused-DB migration a pure ADD with no destructive drop. The standalone
// CHART-SYSTEM-001..006 tests still boot the bare apps on their OWN fresh DBs to
// prove each binding in isolation. (Mirrors the sibling table system spec's
// `dbTableRegressionApp` pattern.)
// ---------------------------------------------------------------------------

/** Analytics app carrying `articles` + the automation forward (additive). */
const chartSystemRegressionApp = {
  name: chartSystemApp.name,
  auth: chartSystemApp.auth,
  analytics: true,
  tables: chartSystemEmptyApp.tables,
  automations: chartSystemEmptyApp.automations,
  pages: chartSystemApp.pages,
} as const

/** DB-table app carrying `articles` + the automation forward (additive). */
const dbChartRegressionApp = {
  name: dbChartApp.name,
  auth: chartSystemApp.auth,
  tables: [...chartSystemEmptyApp.tables, ...dbChartApp.tables],
  automations: chartSystemEmptyApp.automations,
  pages: dbChartApp.pages,
} as const

/** The overview endpoint the audience chart reads, whichever door its answer took. */
const OVERVIEW = '/api/analytics/overview'

/**
 * The analytics store, made unreadable for the length of `run` and restored
 * after: every overview read the server makes then fails (a 5xx), the one it
 * makes while drawing the page and those the chart makes after load alike.
 */
const withAnalyticsStoreUnreadable = async (
  executeQuery: (sql: string) => Promise<unknown>,
  run: () => Promise<void>
): Promise<void> => {
  await executeQuery('ALTER TABLE system.analytics_events RENAME TO analytics_events_unreadable')
  try {
    await run()
  } finally {
    await executeQuery('ALTER TABLE system.analytics_events_unreadable RENAME TO analytics_events')
  }
}

/**
 * The audience chart, opened by the signed-in reader, shows its error state in
 * words, after an overview answer of `status` (or above, for a server failure)
 * reached the page by any door; never the empty state, the answer's body, its
 * machine code or its status.
 */
const expectFailedOverviewWordedAsNotice = async (
  page: Page,
  failure: { readonly status: number; readonly code: string }
): Promise<void> => {
  const answers = recordAnswers(page, OVERVIEW)
  await page.goto('/audience')

  // THEN: the chart shows its error state, in words a reader can act on (a
  // server failure that names no wait is shown at once, never asked again)
  const notice = page.locator('[data-chart-state="error"]')
  await expect(notice, `no error state for a ${failure.status} read`).toBeVisible({
    timeout: 15_000,
  })
  await expect(notice).toContainText(/Couldn.t load the chart/)
  expect(
    (await answers.answers()).some((answer) =>
      failure.status >= 500 ? answer.status >= 500 : answer.status === failure.status
    ),
    `no ${failure.status} answer of the overview reached the page`
  ).toBe(true)

  // AND: never the empty state: a refusal is not "no data"
  await expect(page.locator('[data-chart-state="empty"]')).toHaveCount(0)
  await expect(page.getByText('No audience data yet')).toHaveCount(0)

  // AND: none of the answer reaches the reader: not the envelope, not its
  // machine code, not its status. The details stay in the network panel.
  await expect(notice).not.toContainText('{"success"')
  await expect(notice).not.toContainText(failure.code)
  await expect(notice).not.toContainText(/Failed to (fetch|load) chart/)
  await expect(notice).not.toContainText(String(failure.status))
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-SYSTEM-SOURCE: generic system rows/series binding for chart', () => {
  // ==========================================================================
  // 1) Validation + fetch + rows/series: read the endpoint rows array, skip
  //    app.tables cross-validation, and never fetch /api/tables/:t/records.
  // ==========================================================================
  test(
    'APP-PAGES-CHART-SYSTEM-001: a system-source chart (no dataSource.table) boots and renders — app.tables cross-validation is skipped, no "missing table" warning',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: a chart bound to the analytics overview endpoint via
      // `dataSource.system` with NO `dataSource.table`. For a DB-table source a
      // missing table would fail validation / render the "missing table" warning;
      // for a system source the table cross-check must be skipped entirely. Seed
      // a few views so the endpoint returns non-empty timeSeries rows.
      await startServerWithSchema(chartSystemApp, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 4)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders (boot already succeeded — startServerWithSchema
      // resolved, meaning AppSchema validation passed for the system source).
      await page.goto('/audience')

      // THEN: the chart container renders and is NOT in the missing-table warning
      // state — the system source is accepted with no declared table.
      await expect(page.locator('[data-component="chart"]')).toBeVisible()
      await expect(page.locator('[data-chart-state="missing-table"]')).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText(
        /missing a dataSource\.table binding|table .* not found/i
      )
    }
  )

  test(
    'APP-PAGES-CHART-SYSTEM-002: the chart fetches dataSource.system.endpoint, reads rows at rowsKey, and renders series — it never fetches /api/tables/:t/records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: a signed-in admin and seeded page-views so the overview endpoint's
      // `timeSeries` array has at least one row.
      await startServerWithSchema(chartSystemApp, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 5)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Record every records-API answer the page receives, by any door, so we
      // can assert none is read for a system source (the chart must not fall
      // through to the DB-table read).
      const recordsReads = recordAnswers(page, /^\/api\/tables\/[^/]+\/records/)

      // WHEN: the dashboard opens, the chart's first answer is the system
      // endpoint's, whichever door brought it (the page's data block, or a read
      // after load).
      const overview = waitForAnswer(page, OVERVIEW)
      await page.goto('/audience')
      const answer = await overview

      // THEN: the endpoint answered with rows at `timeSeries`, the chart island
      // renders an SVG area chart over them (the area canvas emits
      // `<svg role="img">`), and NO records-API answer reached the page — the
      // chart read the endpoint rows, it did not read a DB table.
      expect(answer.status).toBe(200)
      expect((answer.body as { timeSeries: unknown[] }).timeSeries.length).toBeGreaterThan(0)
      await waitForIslandReady(page, '[data-island="chart"]')
      const svg = page.locator('[data-component="chart"] svg')
      await expect(svg.first()).toBeVisible()
      expect(await recordsReads.answers()).toEqual([])
    }
  )

  test(
    'APP-PAGES-CHART-SYSTEM-003: dataSource.system.query static params are merged into the endpoint request (the required analytics window rides along)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: a system-source chart whose STATIC `system.query` carries the
      // required analytics `from`/`to`/`granularity` window. Seed a view so the
      // window-bounded query returns rows.
      await startServerWithSchema(chartSystemApp, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 3)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the dashboard opens, the configured static params must ride along
      // on the read of the system endpoint, whichever door carried its answer
      // (without them the overview endpoint would refuse the read for a missing
      // from/to window).
      const overview = waitForAnswer(page, OVERVIEW)
      await page.goto('/audience')
      const answer = await overview

      // THEN: the read carried the configured static query window, and the
      // endpoint accepted it.
      expect(answer.query).toMatchObject(ANALYTICS_WINDOW)
      expect(answer.status).toBe(200)
    }
  )

  test(
    'APP-PAGES-CHART-SYSTEM-004: a multi-series system chart has the SAME accessible name/role as a table-bound chart of the same chartType + series',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: a signed-in admin and seeded views, so the 3-series area chart
      // renders over the endpoint's timeSeries rows.
      await startServerWithSchema(chartSystemApp, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 4)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the dashboard renders the area chart.
      await page.goto('/audience')
      await waitForIslandReady(page, '[data-island="chart"]')

      // THEN: the chart-type marker is `area` (set from config pre-hydration) and
      // the rendered SVG carries the SAME accessible name/role a table-bound area
      // chart would — `<svg role="img" aria-label="Area chart">`. The accessible
      // surface is identical regardless of whether the rows came from a DB table
      // or a system endpoint.
      await expect(page.locator('[data-chart-type="area"]')).toBeVisible()
      await expect(page.getByRole('img', { name: 'Area chart' })).toBeVisible()
    }
  )

  // ==========================================================================
  // 2) Empty endpoint → existing empty state.
  // ==========================================================================
  // Bound to `/api/admin/automations/runs` (NOT `/api/analytics/overview`) on an
  // app that declares an automation but triggers no run, so the endpoint returns
  // `{ items: [] }`. The runs endpoint does NOT self-pollute (visiting a page
  // never creates a run), so zero rows is genuinely reachable here — unlike the
  // analytics overview, where the inline `DynamicPage` collect beacon self-seeds a
  // view for the chart's own path before the chart reads the endpoint. See the
  // `chartSystemEmptyApp` rationale above; this mirrors the sibling table
  // system-source spec's empty case.
  test(
    'APP-PAGES-CHART-SYSTEM-005: an endpoint returning zero rows shows the existing emptyMessage (ChartEmpty), exactly as a DB-table chart with no records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth app whose chart binds to the runs endpoint, with an
      // automation declared but NO run triggered — so `/api/admin/automations/runs`
      // returns `{ items: [] }` (zero rows). Admin signed in.
      await startServerWithSchema(chartSystemEmptyApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the dashboard renders with an empty endpoint rows array.
      await page.goto('/runs')

      // THEN: the chart shows its configured emptyMessage via the existing empty
      // state — the SAME ChartEmpty branch the DB-table path uses for zero records.
      await expect(page.getByText('Aucune exécution')).toBeVisible()
      await expect(page.locator('[data-chart-state="empty"]')).toBeVisible()
      await expect(page.locator('[data-chart-state="missing-table"]')).toHaveCount(0)
    }
  )

  // ==========================================================================
  // 3) The DB-table binding works beside it (discriminated-union regression).
  // ==========================================================================
  test(
    'APP-PAGES-CHART-SYSTEM-006: the existing dataSource.table binding still fetches /api/tables/:t/records and renders over DB records (union regression)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an app whose chart uses the `{ table }` binding (revenue
      // by category over a real orders table), with seeded DB rows.
      await startServerWithSchema(dbChartApp)
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
        "INSERT INTO orders (category, revenue) VALUES ('Food', 1200)",
      ])

      // WHEN: the chart loads, it must read the DB-table records endpoint (NOT a system endpoint,
      // whichever door brought its answer) and render over the DB rows.
      const recordsAnswer = waitForAnswer(page, '/api/tables/orders/records')
      await page.goto('/dashboard/sales')
      expect((await recordsAnswer).status).toBe(200)

      // THEN: the bar chart renders the 3 seeded categories (mirrors basic-chart
      // APP-PAGES-CHART-003).
      await waitForIslandReady(page, '[data-island="chart"]')
      const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
      await expect(bars.first()).toBeVisible()
      expect(await bars.count()).toBeGreaterThanOrEqual(3)
    }
  )

  // ==========================================================================
  // 4) A refused or failed read says so in words, never in the response body.
  // ==========================================================================
  test(
    'APP-PAGES-CHART-SYSTEM-007: a system-source chart whose read is refused or fails shows a plain notice, never the empty state or the response body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the audience dashboard, whose overview read is admin-only
      await startServerWithSchema(chartSystemApp, { adminBootstrap: ADMIN })

      // WHEN: a member opens it: the overview refuses her as it refuses any
      // caller without the capability (404), and the page carries that answer
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Chart Member',
      })
      // THEN: the chart words the refusal, never as "no data"
      await expectFailedOverviewWordedAsNotice(page, { status: 404, code: 'NOT_FOUND' })

      // WHEN: the admin opens it while the analytics store cannot be read: the
      // overview fails on the server (5xx), at draw time and after load
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await withAnalyticsStoreUnreadable(executeQuery, async () => {
        // THEN: the chart words the failure
        await expectFailedOverviewWordedAsNotice(page, {
          status: 500,
          code: 'INTERNAL_ERROR',
        })
      })
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the system source.
  // ==========================================================================
  // The empty step binds to the non-self-polluting runs endpoint (zero rows are
  // genuinely reachable there); the populated steps switch to the seeded analytics
  // overview. Each boot uses a schema-ADDITIVE variant so the reused-DB migration
  // never asks for a destructive drop (see the regression-app rationale above).
  test(
    'APP-PAGES-CHART-SYSTEM-REGRESSION: a system-source chart validates, fetches its endpoint with the static window, reads rows at rowsKey into series, shows the empty state on zero rows, and leaves the DB-table binding intact',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      request,
      executeQuery,
      createAuthenticatedMember,
    }) => {
      const recordsReads = recordAnswers(page, /^\/api\/tables\/[^/]+\/records/)

      await test.step('APP-PAGES-CHART-SYSTEM-005: a runs-endpoint chart with no triggered runs shows the empty state (zero endpoint rows, no self-pollution)', async () => {
        // Empty case FIRST on the runs-endpoint app (declares an automation but
        // triggers none → `{ items: [] }`). Carries `articles` + the automation,
        // which the later additive boots keep, so the reused-DB migration is a pure
        // ADD (no destructive drop).
        await startServerWithSchema(chartSystemEmptyApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/runs')
        await expect(page.getByText('Aucune exécution')).toBeVisible()
        await expect(page.locator('[data-chart-state="missing-table"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CHART-SYSTEM-001 + APP-PAGES-CHART-SYSTEM-003: on an analytics app, seed views — the chart boots (no missing-table warning) and the static analytics window rides along on the endpoint request', async () => {
        // Additive analytics variant (carries `articles` + the automation forward).
        await startServerWithSchema(chartSystemRegressionApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedPageViews(request, '/', 5)
        const overview = waitForAnswer(page, OVERVIEW)
        await page.goto('/audience')
        const answer = await overview
        expect(answer.query).toMatchObject(ANALYTICS_WINDOW)
        expect(answer.status).toBe(200)
        await expect(page.locator('[data-component="chart"]')).toBeVisible()
        await expect(page.locator('[data-chart-state="missing-table"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CHART-SYSTEM-002 + APP-PAGES-CHART-SYSTEM-004: the chart renders the area SVG over the endpoint rows with the same accessible name, and never fetches /api/tables/:t/records', async () => {
        await waitForIslandReady(page, '[data-island="chart"]')
        await expect(page.locator('[data-chart-type="area"]')).toBeVisible()
        await expect(page.getByRole('img', { name: 'Area chart' })).toBeVisible()
        expect(await recordsReads.answers()).toEqual([])
      })

      await test.step('APP-PAGES-CHART-SYSTEM-007: a refused or failed system read shows a plain notice, never the empty state or the response body', async () => {
        // Still on the analytics app the steps above booted, before the DB-table
        // step replaces it: no reboot, so no migration has to drop a seeded table.
        // A member is refused the admin-only overview (404, carried in the page)
        await createAuthenticatedMember({
          email: 'member@example.com',
          password: 'MemberPass123!',
          name: 'Chart Member',
        })
        await expectFailedOverviewWordedAsNotice(page, { status: 404, code: 'NOT_FOUND' })
        // The admin, while the analytics store cannot be read (5xx on the server)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await withAnalyticsStoreUnreadable(executeQuery, async () => {
          await expectFailedOverviewWordedAsNotice(page, { status: 500, code: 'INTERNAL_ERROR' })
        })
      })

      await test.step('APP-PAGES-CHART-SYSTEM-006: the DB-table binding still fetches /api/tables/:t/records and renders over DB records', async () => {
        // Additive DB variant (carries `articles` + the automation forward).
        await startServerWithSchema(dbChartRegressionApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery([
          "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
          "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
          "INSERT INTO orders (category, revenue) VALUES ('Food', 1200)",
        ])
        const recordsAnswer = waitForAnswer(page, '/api/tables/orders/records')
        await page.goto('/dashboard/sales')
        expect((await recordsAnswer).status).toBe(200)
        await waitForIslandReady(page, '[data-island="chart"]')
        const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
        await expect(bars.first()).toBeVisible()
        expect(await bars.count()).toBeGreaterThanOrEqual(3)
      })
    }
  )
})
