/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC `chart` **configurable accessible name** — the
 * chart honours its component-level `props['aria-label']` as the rendered SVG's
 * accessible name, overriding the per-`chartType` default.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-chart.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CHART-ACCESSIBLE-NAME
 *     (title "Accessible Name" → this file's slug)
 *
 * WHY this exists: by default a chart's `<svg role="img">` announces a generic per-type label
 * (`"Area chart"`, `"Bar chart"`). A config author gives it a MEANINGFUL name through
 * `props['aria-label']` (e.g. "Évolution de l'audience" for a page-analytics timeseries), the key
 * every other data-bound component takes its accessible name from.
 *
 * Contract this spec locks:
 *  1. A chart with `props['aria-label']` set renders `<svg role="img">` with THAT
 *     accessible name (overriding the per-type default). The accessible name is
 *     config-controlled, exactly as for `table`.
 *  2. A chart WITHOUT `props['aria-label']` keeps the existing per-`chartType` default (`"Area
 *    chart"` for an area chart). This is the SAME default the system-source spec locks
 *    (`system-read-endpoint-series-data-source.spec.ts` APP-PAGES-CHART-SYSTEM-004,
 *    `getByRole('img', { name: 'Area chart' })`): the configured name is an override, never a
 *    change to the default.
 *
 * This is a GENERIC platform capability, proven here on a PLAIN app. The operator console's
 * page-analytics chart announces as `img "Évolution de l'audience"` through it.
 *
 * Harness: the chart's `dataSource.system` rows come from a REAL read endpoint
 * of the app — a webhook automation answering `GET` with a fixed series — so the
 * spec proves the capability against the system-source binding the analytics
 * dashboard uses, without seeding analytics. The server reads that endpoint as
 * the reader while drawing the page and the chart starts from its answer; a
 * browser-side stub of the endpoint would never be used.
 */

/** A custom, meaningful accessible name a config author would choose. */
const CUSTOM_NAME = 'Évolution de l’audience'

/** The system-source read endpoint: a webhook automation answering GET. */
const SERIES_ENDPOINT = '/api/automations/audience-series/webhook'
/** The rows envelope it answers (rowsKey `rows`). */
const SERIES_ROWS = {
  rows: [
    { period: '2026-01-01', value: 5 },
    { period: '2026-01-02', value: 8 },
    { period: '2026-01-03', value: 6 },
  ],
}

/** The read model behind the endpoint: answers every GET with the series. */
const seriesReadModel = [
  {
    name: 'audience-series',
    trigger: { type: 'webhook', method: 'GET' },
    actions: [
      {
        name: 'answer',
        type: 'webhook',
        operator: 'response',
        props: { status: 200, body: SERIES_ROWS },
      },
    ],
  },
] as const

/**
 * A plain app whose page renders a single-series AREA `chart` bound to a system
 * read endpoint (the series read model above) and carrying a custom accessible
 * name in `props['aria-label']`.
 */
const namedChartApp = {
  name: 'chart-accessible-name-app',
  automations: seriesReadModel,
  pages: [
    {
      id: '1',
      name: 'audience',
      path: '/audience',
      components: [
        {
          type: 'chart',
          props: { 'aria-label': CUSTOM_NAME },
          dataSource: { system: { endpoint: SERIES_ENDPOINT, rowsKey: 'rows' } },
          chartType: 'area',
          xAxis: { field: 'period', format: 'date' },
          series: [{ field: 'value', label: 'Vues' }],
          emptyMessage: 'Aucune donnée',
        },
      ],
    },
  ],
} as const

/** The SAME chart WITHOUT `props['aria-label']` — keeps the per-type default. */
const defaultNameChartApp = {
  name: 'chart-default-name-app',
  automations: seriesReadModel,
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
          emptyMessage: 'Aucune donnée',
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-ACCESSIBLE-NAME: configurable chart accessible name', () => {
  test(
    'APP-PAGES-CHART-ACCESSIBLE-NAME-001: a chart with props[\'aria-label\'] renders <svg role="img"> with that custom accessible name (overriding the per-type default)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an area chart bound to a system endpoint answering a three-day
      // series, that declares a meaningful accessible name in its component-level
      // props['aria-label'].
      await startServerWithSchema(namedChartApp)

      // WHEN: the page renders and the chart island hydrates over the endpoint rows.
      await page.goto('/audience')
      await waitForIslandReady(page, '[data-island="chart"]')

      // THEN: the rendered area chart announces with the CONFIGURED name, not the
      // generic per-type "Area chart" default — the accessible name is
      // config-controlled exactly as for a table's props['aria-label'].
      await expect(page.getByRole('img', { name: CUSTOM_NAME })).toBeVisible()
      await expect(page.getByRole('img', { name: 'Area chart' })).toHaveCount(0)
    }
  )

  test(
    "APP-PAGES-CHART-ACCESSIBLE-NAME-002: a chart WITHOUT props['aria-label'] keeps the per-chartType default accessible name (additive — the default is unchanged)",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the SAME area chart but with NO props['aria-label'] override.
      await startServerWithSchema(defaultNameChartApp)

      // WHEN: the page renders and the chart hydrates over the same endpoint rows.
      await page.goto('/audience')
      await waitForIslandReady(page, '[data-island="chart"]')

      // THEN: the chart keeps the existing per-type default name ("Area chart") —
      // the configurable name is purely an OVERRIDE, never a change to the default.
      await expect(page.getByRole('img', { name: 'Area chart' })).toBeVisible()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over both states.
  // ==========================================================================
  test(
    'APP-PAGES-CHART-ACCESSIBLE-NAME-REGRESSION: a chart honours props[aria-label] as its SVG accessible name when set, and falls back to the per-chartType default when omitted',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step("APP-PAGES-CHART-ACCESSIBLE-NAME-001: props['aria-label'] becomes the SVG accessible name (overriding the per-type default)", async () => {
        await startServerWithSchema(namedChartApp)
        await page.goto('/audience')
        await waitForIslandReady(page, '[data-island="chart"]')
        await expect(page.getByRole('img', { name: CUSTOM_NAME })).toBeVisible()
        await expect(page.getByRole('img', { name: 'Area chart' })).toHaveCount(0)
      })

      await test.step("APP-PAGES-CHART-ACCESSIBLE-NAME-002: with no props['aria-label'], the per-chartType default name ('Area chart') is preserved", async () => {
        await startServerWithSchema(defaultNameChartApp)
        await page.goto('/audience')
        await waitForIslandReady(page, '[data-island="chart"]')
        await expect(page.getByRole('img', { name: 'Area chart' })).toBeVisible()
      })
    }
  )
})
