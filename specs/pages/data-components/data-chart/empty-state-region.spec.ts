/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'

/**
 * E2E specs for the GENERIC `chart` **named empty-state region** — when a chart's
 * data source returns ZERO rows AND the chart declares an `emptyState`, the empty
 * branch renders an accessible ARIA landmark `region` (role + configurable
 * accessible name) instead of the default UNNAMED empty placeholder.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-chart.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CHART-EMPTY-STATE-REGION
 *     (title "Empty State Region" → this file's slug)
 *
 * WHY this exists: when a chart is empty its `<svg role="img">` is not rendered, so its accessible
 * name goes with it. A NAMED `region` lets a screen-reader user navigate to the "no data" landmark.
 * The operator console's page-analytics surface uses it: when analytics is ENABLED but no views are
 * recorded, it shows a visible `region "Aucune donnée"` carrying the body text `"Aucune visite sur
 * la période"`.
 *
 * WHY the chart carries it: when analytics is enabled but no page is viewed, the analytics overview
 * `timeSeries` is a `GROUP BY period` over events, which returns ZERO rows (an empty array), so the
 * chart's empty branch fires. The KPI strip renders zeros and the top-pages table renders its own
 * in-cell empty.
 *
 * A chart WITHOUT `emptyState` keeps the plain unnamed placeholder (`emptyMessage`), the zero-rows
 * contract of `system-read-endpoint-series-data-source.spec.ts` APP-PAGES-CHART-SYSTEM-005.
 *
 * Contract this spec locks:
 *  1. A system-bound chart with `emptyState` whose endpoint returns ZERO rows
 *     renders a `role="region"` with the configured accessible name, carrying the
 *     `emptyState.title` body text — replacing the default unnamed empty placeholder.
 *     The empty branch still fires (`data-chart-state="empty"`), it is just NAMED.
 *  2. The SAME chart whose endpoint returns POPULATED rows renders the normal chart
 *     SVG and NO empty region — the named region is present-when-empty,
 *     absent-when-populated.
 *
 * Harness: the chart's `dataSource.system` rows come from a REAL read endpoint of
 * the app — a webhook automation answering `GET` with a fixed envelope, empty or
 * populated per boot (no auth; the empty-region rendering is dialect-agnostic, so
 * this spec is NOT wrapped in `eachDialect`, mirroring the sibling
 * `accessible-name.spec.ts`). The capability is proven against the REAL
 * `dataSource.system` binding the analytics dashboard uses, with full control over
 * the empty vs populated payload — without depending on analytics seeding or the
 * overview self-pollution (`DynamicPage` injects a collect beacon, so an analytics
 * page's own route never returns zero rows). The server reads the endpoint as the
 * reader while drawing the page and the chart starts from that answer, so a
 * browser-side stub of the endpoint would never be used.
 */

/** The configured named empty-region a config author would choose. */
const REGION_NAME = 'Aucune donnée'
const REGION_TITLE = 'Aucune visite sur la période'

/** The system-source read endpoint: a webhook automation answering GET (rowsKey `rows`). */
const SERIES_ENDPOINT = '/api/automations/audience-series/webhook'
/** Populated rows — three timeseries points so the area chart renders. */
const POPULATED_ROWS = {
  rows: [
    { period: '2026-01-01', value: 5 },
    { period: '2026-01-02', value: 8 },
    { period: '2026-01-03', value: 6 },
  ],
}
/** Zero rows — the endpoint returns an empty rows array (the empty case). */
const EMPTY_ROWS = { rows: [] }

/** The read model behind the endpoint: answers every GET with `envelope`. */
const seriesReadModel = (envelope: typeof POPULATED_ROWS | typeof EMPTY_ROWS) =>
  [
    {
      name: 'audience-series',
      trigger: { type: 'webhook', method: 'GET' },
      actions: [
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: envelope },
        },
      ],
    },
  ] as const

/**
 * A plain app whose page renders a single-series AREA `chart` bound to a system
 * read endpoint (the series read model, empty unless a step boots it populated)
 * and declaring a NAMED `emptyState` region (role + accessible name + body title).
 * It also keeps an `emptyMessage` so the contrast is explicit: the unnamed
 * `emptyMessage` is what a chart WITHOUT `emptyState` shows, the named region is
 * what `emptyState` adds. The chart renders the empty region (when zero rows) or
 * the area SVG (when populated).
 */
const emptyRegionChartApp = {
  name: 'chart-empty-state-region-app',
  automations: seriesReadModel(EMPTY_ROWS),
  pages: [
    {
      id: '1',
      name: 'audience',
      path: '/audience',
      components: [
        {
          type: 'chart',
          dataSource: { system: { endpoint: SERIES_ENDPOINT, rowsKey: 'rows' } },
          chartType: 'area',
          xAxis: { field: 'period', format: 'date' },
          series: [{ field: 'value', label: 'Vues' }],
          emptyMessage: 'No audience data yet',
          emptyState: {
            role: 'region',
            name: REGION_NAME,
            title: REGION_TITLE,
          },
        },
      ],
    },
  ],
} as const

/** The SAME chart, its endpoint now answering populated rows. */
const populatedRegionChartApp = {
  ...emptyRegionChartApp,
  automations: seriesReadModel(POPULATED_ROWS),
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-EMPTY-STATE-REGION: named chart empty-state region', () => {
  test(
    'APP-PAGES-CHART-EMPTY-STATE-001: a system-bound chart with emptyState whose endpoint returns ZERO rows renders a named role="region" with the configured name + title (not the unnamed default empty)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an area chart bound to a system endpoint that returns ZERO rows, and
      // declaring a named empty-state region (role + accessible name + body title).
      await startServerWithSchema(emptyRegionChartApp)

      // WHEN: the page renders and the chart island hydrates over the empty endpoint.
      await page.goto('/audience')
      await waitForIslandReady(page, '[data-island="chart"]')

      // THEN (precondition): the chart reached its empty branch (zero rows).
      await expect(page.locator('[data-chart-state="empty"]')).toBeVisible()

      // THEN (the capability): the empty branch is a NAMED accessible region — a screen-reader user
      // can navigate to the "Aucune donnée" landmark, and the body text reads "Aucune visite sur la
      // période".
      await expect(page.getByRole('region', { name: REGION_NAME })).toBeVisible()
      await expect(page.getByText(REGION_TITLE)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CHART-EMPTY-STATE-002: the SAME chart whose endpoint returns POPULATED rows renders the normal chart SVG and NO empty region (present-when-empty, absent-when-populated)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the SAME emptyState-declaring chart, but the endpoint now returns rows.
      await startServerWithSchema(populatedRegionChartApp)

      // WHEN: the page renders and the chart hydrates over the populated endpoint.
      await page.goto('/audience')
      await waitForIslandReady(page, '[data-island="chart"]')

      // THEN: the normal area chart renders (its per-type default accessible name,
      // since this chart sets no props['aria-label']) and the empty-state region is
      // ABSENT — the named region is rendered ONLY when the chart is empty.
      await expect(page.getByRole('img', { name: 'Area chart' })).toBeVisible()
      await expect(page.getByRole('region', { name: REGION_NAME })).toHaveCount(0)
      await expect(page.locator('[data-chart-state="empty"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CHART-EMPTY-STATE-003: a chart whose emptyState declares a description draws it as a guidance line under the title, inside the named region',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same empty chart, its region now saying what the reader can do
      const guidance = 'Les visites apparaissent ici une fois les statistiques activées.'
      const [chart] = emptyRegionChartApp.pages[0].components
      await startServerWithSchema({
        ...emptyRegionChartApp,
        pages: [
          {
            ...emptyRegionChartApp.pages[0],
            components: [{ ...chart, emptyState: { ...chart.emptyState, description: guidance } }],
          },
        ],
      })

      // WHEN: the page renders over the empty endpoint
      await page.goto('/audience')
      await waitForIslandReady(page, '[data-island="chart"]')
      const region = page.getByRole('region', { name: REGION_NAME })
      await expect(region).toBeVisible()

      // THEN: the region states the fact, then the next step, in that order
      const title = region.getByText(REGION_TITLE)
      const line = region.getByText(guidance)
      await expect(title).toBeVisible()
      await expect(line).toBeVisible()
      const [titleBox, lineBox] = [await title.boundingBox(), await line.boundingBox()]
      expect(lineBox?.y ?? 0).toBeGreaterThan(titleBox?.y ?? Number.POSITIVE_INFINITY)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over both states.
  // ==========================================================================
  test(
    'APP-PAGES-CHART-EMPTY-STATE-REGRESSION: a chart with emptyState shows a named role="region" (name + title) on zero endpoint rows, and renders the normal SVG with no region when the endpoint is populated',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('APP-PAGES-CHART-EMPTY-STATE-001: zero endpoint rows render the named "Aucune donnée" region with its body title', async () => {
        await startServerWithSchema(emptyRegionChartApp)
        await page.goto('/audience')
        await waitForIslandReady(page, '[data-island="chart"]')
        await expect(page.locator('[data-chart-state="empty"]')).toBeVisible()
        await expect(page.getByRole('region', { name: REGION_NAME })).toBeVisible()
        await expect(page.getByText(REGION_TITLE)).toBeVisible()
      })

      await test.step('APP-PAGES-CHART-EMPTY-STATE-002: populated endpoint rows render the normal area SVG with NO empty region', async () => {
        await startServerWithSchema(populatedRegionChartApp)
        await page.goto('/audience')
        await waitForIslandReady(page, '[data-island="chart"]')
        await expect(page.getByRole('img', { name: 'Area chart' })).toBeVisible()
        await expect(page.getByRole('region', { name: REGION_NAME })).toHaveCount(0)
      })

      await test.step('APP-PAGES-CHART-EMPTY-STATE-003: an emptyState description draws a guidance line under the title, inside the named region', async () => {
        const guidance = 'Les visites apparaissent ici une fois les statistiques activées.'
        const [chart] = emptyRegionChartApp.pages[0].components
        await startServerWithSchema({
          ...emptyRegionChartApp,
          pages: [
            {
              ...emptyRegionChartApp.pages[0],
              components: [
                { ...chart, emptyState: { ...chart.emptyState, description: guidance } },
              ],
            },
          ],
        })
        await page.goto('/audience')
        await waitForIslandReady(page, '[data-island="chart"]')
        const region = page.getByRole('region', { name: REGION_NAME })
        const [title, line] = [region.getByText(REGION_TITLE), region.getByText(guidance)]
        await expect(title).toBeVisible()
        await expect(line).toBeVisible()
        const [titleBox, lineBox] = [await title.boundingBox(), await line.boundingBox()]
        expect(lineBox?.y ?? 0).toBeGreaterThan(titleBox?.y ?? Number.POSITIVE_INFINITY)
      })
    }
  )
})
