/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { expectTokenValue, isTokenBound } from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

/** One component of a page, as an author writes it. */
type PageComponent = NonNullable<NonNullable<AppEncoded['pages']>[number]['components']>[number]

/** The keys the compact-chart criteria add to a chart. */
interface ChartExtras {
  readonly height?: number
  readonly chartVariant?: 'full' | 'strip'
  readonly yAxis?: { readonly field: string; readonly gridLines?: boolean }
  readonly legend?: { readonly position: 'top' | 'bottom' | 'left' | 'right' | 'none' }
}

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the **chart shapes** a declared `chartType` must actually draw.
 *
 * Source: src/presentation/islands/chart/chart-island.tsx
 * Source story: docs/user-stories/as-developer/pages/data-components/data-chart.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CHART-SHAPES
 *
 * `ChartTypeSchema` accepts six values — `bar`, `line`, `pie`, `area`, `donut`, `scatter` — and
 * each one draws its own mark, whichever canvas `chart-island.tsx` routes it to.
 *
 * A wrong mark would be silent in an attribute assertion: the SSR wrapper carries
 * `data-chart-type="pie"` — `islandChartComponent` copies it straight off the CONFIG — so an
 * attribute assertion on the declared type passes whatever the canvas below it draws.
 * `data-chart-type` is therefore NOT an oracle here and is deliberately never asserted in this
 * file.
 *
 * THE CONTRACT THESE SPECS PIN:
 *
 *  - A `pie` slice is an SVG `<path>` carrying `data-arc-key="<category>"` —
 *    one per category, addressable by its key exactly as a bar is addressable
 *    by `data-bar-key` (`bar-chart.tsx`) and a line vertex by `data-point-key`
 *    (`multi-line-chart.tsx`). Its `d` carries an elliptical-arc command
 *    (`A`/`a`), which is what makes it an arc rather than a re-labelled bar.
 *  - A `donut` slice is the same arc with a HOLE. The hole is observable in the
 *    path data: a d3-style arc generator with `innerRadius: 0` sweeps the outer
 *    edge and closes through the centre (ONE arc command per slice), while a
 *    non-zero inner radius sweeps the outer edge and then sweeps back along the
 *    inner edge (TWO). Counting arc commands is the DOM-observable form of
 *    "this slice has an inner radius", so `002` compares a donut against a pie
 *    drawn from the same rows on the same page.
 *  - A `scatter` series is its point marks and NOTHING joining them: the
 *    `g[data-series-field]` group holds `circle[data-point-key]` vertices and
 *    ZERO `<path>` elements.
 *
 * VACUITY: every test carries an in-page POSITIVE CONTROL — a second chart over
 * the SAME rows whose shape the engine does draw. `001` pairs the pie with a
 * bar chart so `rect[data-bar-key]` is proved present before it is asserted
 * absent; `003` pairs the scatter with a line chart so the connecting-path
 * locator is proved to match something before zero is demanded of it. Without
 * those controls a typo in a selector would read as a passing absence.
 */

// ---------------------------------------------------------------------------
// Shared fixture
// ---------------------------------------------------------------------------

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** Three channels with distinct amounts — enough slices to tell a pie from a bar. */
const SEED_ROWS = [
  "INSERT INTO sales (channel, amount) VALUES ('Retail', 4200)",
  "INSERT INTO sales (channel, amount) VALUES ('Online', 3100)",
  "INSERT INTO sales (channel, amount) VALUES ('Wholesale', 1700)",
]

const SALES_TABLE = {
  id: 1,
  name: 'sales',
  permissions: FULL_ACCESS,
  fields: [
    { name: 'channel', type: 'single-line-text' },
    { name: 'amount', type: 'number' },
  ],
} as const

/**
 * How many elliptical-arc commands a path's `d` carries. `A`/`a` is the only
 * arc command in the SVG path grammar and no other token in a `d` uses either
 * letter, so a plain character count is exact.
 */
function countArcCommands(d: string): number {
  return (d.match(/[Aa]/g) ?? []).length
}

/** Reads the `d` of every element the locator matches, in document order. */
async function pathData(locator: Locator): Promise<readonly string[]> {
  return locator.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('d') ?? ''))
}

/** A summed chart of one channel's sales (or every channel's), styled by one series. */
const summed = (testId: string, chartType: 'line' | 'area', channel?: string) => ({
  type: 'chart' as const,
  props: { 'data-testid': testId },
  dataSource: {
    table: 'sales',
    ...(channel === undefined
      ? {}
      : { filter: [{ field: 'channel', operator: 'eq' as const, value: channel }] }),
  },
  chartType,
  chartAggregate: { function: 'sum' as const, field: 'amount', groupBy: 'channel' },
  series: [{ field: 'amount', label: 'Amount' }],
})

// ── A compact chart: a fixed height, the marks alone, bars coloured by record ──
//
// A health header draws two small figures beside its KPIs: 24 hourly bars of occurrences, 32 px
// tall, and a strip of the last 30 uptime checks. A chart takes a height and can drop its axes, so
// both are charts.

/** A page of occurrences and uptime checks for one deployed app. */
const healthApp = (components: readonly PageComponent[]): AppEncoded => ({
  name: 'app-health',
  tables: [
    {
      id: 1,
      name: 'occurrences',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'message', type: 'single-line-text' as const },
        { id: 2, name: 'seen_at', type: 'datetime' as const },
      ],
    },
    {
      id: 2,
      name: 'checks',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'checked_at', type: 'datetime' as const },
        { id: 2, name: 'latency_ms', type: 'integer' as const },
        { id: 3, name: 'ok', type: 'checkbox' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'health',
      path: '/health',
      meta: { lang: 'en-US', title: 'Health', description: 'One app, its errors and checks' },
      components,
    },
  ],
})

/** Twelve occurrences over three hours of one day. */
const OCCURRENCE_ROWS = [
  `INSERT INTO occurrences (message, seen_at) VALUES ${[
    ...Array.from({ length: 7 }, () => `('TimeoutError', '2026-10-21T09:12:00.000Z')`),
    ...Array.from({ length: 4 }, () => `('TimeoutError', '2026-10-21T13:40:00.000Z')`),
    `('DatabaseConnectionError', '2026-10-21T17:05:00.000Z')`,
  ].join(', ')}`,
]

/** Thirty checks a minute apart, the 12th and the 25th failed. */
const CHECK_ROWS = [
  `INSERT INTO checks (checked_at, latency_ms, ok) VALUES ${Array.from({ length: 30 }, (_, i) => {
    const minute = String(i).padStart(2, '0')
    const failed = i === 11 || i === 24
    return `('2026-10-21T10:${minute}:00.000Z', ${failed ? 5000 : 80 + i}, ${failed ? 'false' : 'true'})`
  }).join(', ')}`,
]

/** The error tone a bar colour rule paints, and the first series colour. */
const ERROR_INK = ['--color-error', '--error'] as const
const SERIES_INK = ['--chart-1'] as const

/** Occurrences counted per hour, drawn as bars. */
const perHour = (testId: string, extra: ChartExtras = {}): PageComponent => ({
  type: 'chart',
  props: { 'data-testid': testId, 'aria-label': 'Occurrences per hour' },
  dataSource: { table: 'occurrences' },
  chartType: 'bar',
  chartAggregate: { function: 'count', groupBy: 'seen_at', interval: 'hour' },
  ...extra,
})

/** The rendered height of a chart's plot surface, in CSS pixels. */
const plotHeight = async (page: Page, testId: string): Promise<number> => {
  const surface = page.getByTestId(testId).locator('svg[role="img"]').first()
  await expect(surface).toBeVisible()
  return surface.evaluate((node) => node.getBoundingClientRect().height)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-SHAPES: Chart Shapes', () => {
  test(
    'APP-PAGES-CHART-SHAPE-001: a pie chart draws one addressable arc per category, not bars',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: one page carrying a pie chart and — as the positive control — a
      // bar chart over the SAME three rows, so the bar locator is known to match
      // before the pie is asserted to avoid it.
      await startServerWithSchema({
        name: 'chart-shapes',
        tables: [SALES_TABLE],
        pages: [
          {
            name: 'mix',
            path: '/mix/pie',
            components: [
              {
                type: 'chart',
                props: { 'data-testid': 'pie-chart' },
                dataSource: { table: 'sales' },
                chartType: 'pie',
                xAxis: { field: 'channel' },
                yAxis: { field: 'amount' },
              },
              {
                type: 'chart',
                props: { 'data-testid': 'bar-chart' },
                dataSource: { table: 'sales' },
                chartType: 'bar',
                xAxis: { field: 'channel' },
                yAxis: { field: 'amount' },
              },
            ],
          },
        ],
      })
      await executeQuery([...SEED_ROWS])

      // WHEN: the page renders and both chart islands have hydrated
      await page.goto('/mix/pie')
      await waitForIslandReady(page, '[data-testid="pie-chart"]')
      await waitForIslandReady(page, '[data-testid="bar-chart"]')

      // THEN (control): the bar chart draws one addressable bar per channel, so
      // the rows arrived and `rect[data-bar-key]` is a locator that matches.
      await expect(page.locator('[data-testid="bar-chart"] rect[data-bar-key]')).toHaveCount(3)

      // THEN: the pie chart draws one addressable arc per channel
      const slices = page.locator('[data-testid="pie-chart"] path[data-arc-key]')
      await expect(slices).toHaveCount(3)

      // AND: each slice is a real arc — its path data carries an arc command
      for (const d of await pathData(slices)) {
        expect(countArcCommands(d)).toBeGreaterThan(0)
      }

      // AND: the pie is not the bar canvas wearing a `pie` label
      await expect(page.locator('[data-testid="pie-chart"] rect[data-bar-key]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CHART-SHAPE-002: a donut chart draws arcs with an inner radius, a pie draws arcs without one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a donut and a pie built from the same three rows, so the only
      // variable between the two shapes is the declared `chartType`.
      await startServerWithSchema({
        name: 'chart-shapes',
        tables: [SALES_TABLE],
        pages: [
          {
            name: 'mix',
            path: '/mix/donut',
            components: [
              {
                type: 'chart',
                props: { 'data-testid': 'donut-chart' },
                dataSource: { table: 'sales' },
                chartType: 'donut',
                xAxis: { field: 'channel' },
                yAxis: { field: 'amount' },
              },
              {
                type: 'chart',
                props: { 'data-testid': 'pie-chart' },
                dataSource: { table: 'sales' },
                chartType: 'pie',
                xAxis: { field: 'channel' },
                yAxis: { field: 'amount' },
              },
            ],
          },
        ],
      })
      await executeQuery([...SEED_ROWS])

      // WHEN: the page renders and both chart islands have hydrated
      await page.goto('/mix/donut')
      await waitForIslandReady(page, '[data-testid="donut-chart"]')
      await waitForIslandReady(page, '[data-testid="pie-chart"]')

      // THEN: the donut draws one arc per channel
      const donutSlices = page.locator('[data-testid="donut-chart"] path[data-arc-key]')
      await expect(donutSlices).toHaveCount(3)

      // AND: every donut slice has a hole — its outline sweeps the outer edge
      // and then sweeps back along the inner one, so it carries TWO arc commands
      for (const d of await pathData(donutSlices)) {
        expect(countArcCommands(d)).toBeGreaterThanOrEqual(2)
      }

      // AND: the pie built from the same rows has NO hole — one outer sweep per
      // slice, closed through the centre. This is what makes the assertion above
      // a statement about the inner radius rather than about arcs in general.
      const pieSlices = page.locator('[data-testid="pie-chart"] path[data-arc-key]')
      await expect(pieSlices).toHaveCount(3)
      for (const d of await pathData(pieSlices)) {
        expect(countArcCommands(d)).toBe(1)
      }
    }
  )

  test(
    'APP-PAGES-CHART-SHAPE-003: a scatter chart draws its points unjoined, while a line chart joins them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a scatter and — as the positive control — a line chart, both over
      // the same declared series, so the connecting-path locator is known to
      // match something before zero is demanded of the scatter.
      await startServerWithSchema({
        name: 'chart-shapes',
        tables: [SALES_TABLE],
        pages: [
          {
            name: 'mix',
            path: '/mix/scatter',
            components: [
              {
                type: 'chart',
                props: { 'data-testid': 'scatter-chart' },
                dataSource: { table: 'sales' },
                chartType: 'scatter',
                xAxis: { field: 'channel' },
                series: [{ field: 'amount', label: 'Amount' }],
              },
              {
                type: 'chart',
                props: { 'data-testid': 'line-chart' },
                dataSource: { table: 'sales' },
                chartType: 'line',
                xAxis: { field: 'channel' },
                series: [{ field: 'amount', label: 'Amount' }],
              },
            ],
          },
        ],
      })
      await executeQuery([...SEED_ROWS])

      // WHEN: the page renders and both chart islands have hydrated
      await page.goto('/mix/scatter')
      await waitForIslandReady(page, '[data-testid="scatter-chart"]')
      await waitForIslandReady(page, '[data-testid="line-chart"]')

      // THEN (control): the line chart joins its points, so a `<path>` inside the
      // series group is a locator that matches when a connecting line is drawn.
      await expect(
        page.locator('[data-testid="line-chart"] g[data-series-field="amount"] path')
      ).not.toHaveCount(0)

      // THEN: the scatter plots one point mark per channel
      await expect(
        page.locator('[data-testid="scatter-chart"] circle[data-point-key]')
      ).toHaveCount(3)

      // AND: nothing joins them — the series group holds marks only
      await expect(
        page.locator('[data-testid="scatter-chart"] g[data-series-field="amount"] path')
      ).toHaveCount(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  //
  // Its own regression, over one page carrying every shape under test and its controls.
  test(
    'APP-PAGES-CHART-SHAPES-REGRESSION: each declared chartType draws its own mark rather than falling back to bars or lines',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: one page carrying every shape under test plus the two controls
      await startServerWithSchema({
        name: 'chart-shapes',
        tables: [SALES_TABLE],
        pages: [
          {
            name: 'mix',
            path: '/mix/all',
            components: [
              {
                type: 'chart',
                props: { 'data-testid': 'pie-chart' },
                dataSource: { table: 'sales' },
                chartType: 'pie',
                xAxis: { field: 'channel' },
                yAxis: { field: 'amount' },
              },
              {
                type: 'chart',
                props: { 'data-testid': 'donut-chart' },
                dataSource: { table: 'sales' },
                chartType: 'donut',
                xAxis: { field: 'channel' },
                yAxis: { field: 'amount' },
              },
              {
                type: 'chart',
                props: { 'data-testid': 'bar-chart' },
                dataSource: { table: 'sales' },
                chartType: 'bar',
                xAxis: { field: 'channel' },
                yAxis: { field: 'amount' },
              },
              {
                type: 'chart',
                props: { 'data-testid': 'scatter-chart' },
                dataSource: { table: 'sales' },
                chartType: 'scatter',
                xAxis: { field: 'channel' },
                series: [{ field: 'amount', label: 'Amount' }],
              },
              {
                type: 'chart',
                props: { 'data-testid': 'line-chart' },
                dataSource: { table: 'sales' },
                chartType: 'line',
                xAxis: { field: 'channel' },
                series: [{ field: 'amount', label: 'Amount' }],
              },
              summed('single-line', 'line', 'Retail'),
              summed('single-area', 'area', 'Retail'),
            ],
          },
        ],
      })
      await executeQuery([...SEED_ROWS])

      await page.goto('/mix/all')
      const charts = ['pie-chart', 'donut-chart', 'bar-chart', 'scatter-chart', 'line-chart']
      for (const id of [...charts, 'single-line', 'single-area']) {
        await waitForIslandReady(page, `[data-testid="${id}"]`)
      }

      await test.step('APP-PAGES-CHART-SHAPE-001: a pie chart draws one addressable arc per category, not bars', async () => {
        await expect(page.locator('[data-testid="bar-chart"] rect[data-bar-key]')).toHaveCount(3)
        const slices = page.locator('[data-testid="pie-chart"] path[data-arc-key]')
        await expect(slices).toHaveCount(3)
        for (const d of await pathData(slices)) {
          expect(countArcCommands(d)).toBeGreaterThan(0)
        }
        await expect(page.locator('[data-testid="pie-chart"] rect[data-bar-key]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CHART-SHAPE-002: a donut chart draws arcs with an inner radius, a pie draws arcs without one', async () => {
        const donutSlices = page.locator('[data-testid="donut-chart"] path[data-arc-key]')
        await expect(donutSlices).toHaveCount(3)
        for (const d of await pathData(donutSlices)) {
          expect(countArcCommands(d)).toBeGreaterThanOrEqual(2)
        }
        for (const d of await pathData(
          page.locator('[data-testid="pie-chart"] path[data-arc-key]')
        )) {
          expect(countArcCommands(d)).toBe(1)
        }
      })

      await test.step('APP-PAGES-CHART-SHAPE-003: a scatter chart draws its points unjoined, while a line chart joins them', async () => {
        await expect(
          page.locator('[data-testid="line-chart"] g[data-series-field="amount"] path')
        ).not.toHaveCount(0)
        await expect(
          page.locator('[data-testid="scatter-chart"] circle[data-point-key]')
        ).toHaveCount(3)
        await expect(
          page.locator('[data-testid="scatter-chart"] g[data-series-field="amount"] path')
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-CHART-SHAPE-004: an axis-bound line chart draws a line, not bars', async () => {
        // Both charts on this page are AXIS-BOUND, the other binding beside the aggregate path.
        //
        // CONTROL first: the bar chart draws its three bars, so the rows
        // arrived and `rect[data-bar-key]` is a locator that matches on this
        // data. That is what makes the line chart's ABSENCE of bars a fact
        // about the line chart.
        await expect(page.locator('[data-testid="bar-chart"] rect[data-bar-key]')).toHaveCount(3)

        // One addressable vertex per channel — the same grammar the aggregate path publishes.
        await expect(page.locator('[data-testid="line-chart"] [data-point-key]')).toHaveCount(3)

        // AND IT DRAWS NO BARS.
        await expect(
          page.locator('[data-testid="line-chart"] rect[data-bar-key]'),
          'the line chart drew bars'
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-CHART-SHAPES-REGRESSION-2 + APP-PAGES-CHART-SHAPE-005: a single point is drawn as a visible dot on a line and on an area', async () => {
        for (const testId of ['single-line', 'single-area']) {
          await expect(
            page.locator(`[data-testid="${testId}"] [data-point-key="Retail"]`)
          ).toBeVisible()
        }
      })

      {
        // ── Story: a compact chart (-006 .. -009), one health page drawing every shape
        const dressed = {
          yAxis: { field: 'seen_at', gridLines: true },
          legend: { position: 'bottom' as const },
        }
        const checksChart = (testId: string, extra: Readonly<Record<string, unknown>>) => ({
          type: 'chart' as const,
          props: { 'data-testid': testId, 'aria-label': 'Last 30 checks' },
          dataSource: { table: 'checks' },
          chartType: 'bar' as const,
          xAxis: { field: 'checked_at' },
          series: [{ field: 'latency_ms', label: 'Latency' }],
          ...extra,
        })

        await test.step('APP-PAGES-CHART-SHAPE-006: a chart with a height keeps it at every width', async () => {
          await startServerWithSchema(
            healthApp([
              perHour('compact', { height: 32 }),
              perHour('derived'),
              perHour('strip', { ...dressed, chartVariant: 'strip', height: 32 }),
              perHour('full', dressed),
              checksChart('checks', {
                chartVariant: 'strip',
                height: 32,
                barColor: [{ when: { field: 'ok', eq: false }, tone: 'error' }],
              }),
              checksChart('plain-checks', {}),
            ] as PageComponent[]),
            { freshDatabase: true }
          )
          await executeQuery(OCCURRENCE_ROWS)
          await executeQuery(CHECK_ROWS)
          const heights: { compact: number; derived: number }[] = []
          for (const width of [480, 1280]) {
            await page.setViewportSize({ width, height: 900 })
            await page.goto('/health')
            await waitForIslandReady(page, '[data-testid="compact"]')
            await waitForIslandReady(page, '[data-testid="derived"]')
            await expect(page.locator('[data-testid="compact"] rect[data-bar-key]')).toHaveCount(3)
            heights.push({
              compact: await plotHeight(page, 'compact'),
              derived: await plotHeight(page, 'derived'),
            })
          }
          expect(heights[1]!.derived).toBeGreaterThan(heights[0]!.derived)
          expect(Math.round(heights[0]!.compact)).toBe(32)
          expect(Math.round(heights[1]!.compact)).toBe(32)
        })

        await test.step('APP-PAGES-CHART-SHAPE-007: a strip draws its marks alone, keeps its tooltip and names its figure', async () => {
          await waitForIslandReady(page, '[data-testid="strip"]')
          await waitForIslandReady(page, '[data-testid="full"]')
          const strip = page.getByTestId('strip')
          const full = page.getByTestId('full')
          await expect(full.locator('.recharts-cartesian-axis')).not.toHaveCount(0)
          await expect(strip.locator('rect[data-bar-key]')).toHaveCount(3)
          await expect(strip.locator('.recharts-cartesian-axis')).toHaveCount(0)
          await expect(strip.locator('svg text')).toHaveCount(0)
          await expect(strip.locator('[data-chart-gridline]')).toHaveCount(0)
          await expect(strip.locator('[data-chart-legend]')).toHaveCount(0)
          await strip.locator('rect[data-bar-key]').first().hover()
          await expect(strip.locator('[data-chart-tooltip]')).toContainText('7')
          await expect(strip.getByRole('img')).toHaveAccessibleName(
            /^Occurrences per hour\b.*\b12\b/
          )
        })

        await test.step('APP-PAGES-CHART-SHAPE-008: barColor paints exactly the matching bars in its tone', async () => {
          await waitForIslandReady(page, '[data-testid="checks"]')
          const bars = page.locator('[data-testid="checks"] rect[data-bar-key]')
          await expect(bars).toHaveCount(30)
          const bound = async (tokens: readonly string[]): Promise<readonly boolean[]> =>
            Promise.all((await bars.all()).map((bar) => isTokenBound(bar, 'fill', tokens)))
          const red = await bound(ERROR_INK)
          expect(red.filter(Boolean)).toHaveLength(2)
          const series = await bound(SERIES_INK)
          expect(series.filter(Boolean)).toHaveLength(28)
        })

        await test.step('APP-PAGES-CHART-SHAPE-009: a chart declaring none of the keys draws the default shape', async () => {
          await waitForIslandReady(page, '[data-testid="plain-checks"]')
          const chart = page.getByTestId('plain-checks')
          const bars = chart.locator('rect[data-bar-key]')
          await expect(bars).toHaveCount(30)
          await expect(chart.locator('.recharts-cartesian-axis')).not.toHaveCount(0)
          for (const bar of await bars.all()) {
            expect(await isTokenBound(bar, 'fill', SERIES_INK)).toBe(true)
          }
          const box = await chart.locator('svg[role="img"]').first().boundingBox()
          expect(box?.height ?? 0).toBeGreaterThan(100)
        })
      }

      await test.step('APP-PAGES-CHART-SHAPE-010: a status-tone bar paints its `-fg` ink, error as destructive, and the author colour when declared', async () => {
        // Two boots: the default theme, then an app declaring its success colour.
        await startServerWithSchema(probesApp(), { freshDatabase: true })
        await executeQuery(PROBE_ROWS)
        await page.goto('/uptime')
        await waitForIslandReady(page, '[data-testid="probes"]')
        for (const bar of await probeBars(page, 'up')) {
          expect(await isTokenBound(bar, 'fill', ['--color-success-fg'])).toBe(true)
        }
        for (const bar of await probeBars(page, 'degraded')) {
          expect(await isTokenBound(bar, 'fill', ['--color-warning-fg'])).toBe(true)
        }
        for (const bar of await probeBars(page, 'down')) {
          expect(await isTokenBound(bar, 'fill', ['--destructive'])).toBe(true)
        }
        await startServerWithSchema(probesApp({ colors: { success: AUTHOR_SUCCESS } }), {
          freshDatabase: true,
        })
        await executeQuery(PROBE_ROWS)
        await page.goto('/uptime')
        await waitForIslandReady(page, '[data-testid="probes"]')
        await expectAuthorSuccessOnUpBars(page)
      })
    }
  )

  /**
   * An AXIS-BOUND `line` chart draws a line.
   *
   * A chart declaring `chartType: 'line'` with an `xAxis` and a `yAxis` draws the same mark as one
   * bound through an aggregate.
   *
   * With it, every value `ChartTypeSchema` accepts draws its own mark on both bindings.
   *
   * The bar chart beside it is the positive control the other criteria in this
   * file use: it proves `rect[data-bar-key]` is a locator that matches on this
   * data, so the line chart's ABSENCE of bars is a fact about the line chart.
   */
  test(
    'APP-PAGES-CHART-SHAPE-004: an axis-bound line chart draws a line, not bars',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a line chart and a bar chart over the SAME three rows, both axis-bound
      await startServerWithSchema({
        name: 'chart-shapes',
        tables: [SALES_TABLE],
        pages: [
          {
            name: 'mix',
            path: '/mix/line',
            components: [
              {
                type: 'chart',
                props: { 'data-testid': 'line-chart' },
                dataSource: { table: 'sales' },
                chartType: 'line',
                xAxis: { field: 'channel' },
                yAxis: { field: 'amount' },
              },
              {
                type: 'chart',
                props: { 'data-testid': 'bar-chart' },
                dataSource: { table: 'sales' },
                chartType: 'bar',
                xAxis: { field: 'channel' },
                yAxis: { field: 'amount' },
              },
            ],
          },
        ],
      })
      await executeQuery([...SEED_ROWS])

      // WHEN: the page renders and both islands have hydrated
      await page.goto('/mix/line')
      await waitForIslandReady(page, '[data-testid="line-chart"]')
      await waitForIslandReady(page, '[data-testid="bar-chart"]')

      // THEN (control): the bar chart draws its three bars, so the rows arrived
      // and the bar locator matches on this data
      await expect(page.locator('[data-testid="bar-chart"] rect[data-bar-key]')).toHaveCount(3)

      // THEN: the line chart draws one addressable vertex per channel — the same
      // grammar `multi-line-chart.tsx` publishes for the aggregate path
      await expect(page.locator('[data-testid="line-chart"] [data-point-key]')).toHaveCount(3)

      // AND — IT DRAWS NO BARS. A chart that merely added vertices on top of bars would fail here.
      await expect(
        page.locator('[data-testid="line-chart"] rect[data-bar-key]'),
        'the line chart drew bars'
      ).toHaveCount(0)
    }
  )

  /**
   * A first measurement must be seen. A monitoring page charts response time as
   * a line or an area, and on the minute its first check lands the chart holds
   * ONE point: a line needs two points to draw a segment and an area two to
   * close a shape, so without a mark of its own the single point is an empty
   * plot that reads as "no data".
   *
   * The contract: a single point is drawn as a dot, addressable by its key as
   * every line vertex already is (`data-point-key`), with a non-zero size. The
   * three-point line on the same page is the control: it proves the locator
   * matches a drawn vertex on this data.
   */
  test(
    'APP-PAGES-CHART-SHAPE-005: a line or area chart over a single point draws that point as a visible dot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: one line and one area chart whose filter keeps a single channel,
      // and a control line over all three channels
      await startServerWithSchema({
        name: 'chart-shapes',
        tables: [SALES_TABLE],
        pages: [
          {
            name: 'first',
            path: '/first-point',
            components: [
              summed('single-line', 'line', 'Retail'),
              summed('single-area', 'area', 'Retail'),
              summed('control-line', 'line'),
            ],
          },
        ],
      })
      await executeQuery([...SEED_ROWS])

      // WHEN: the page renders and the islands have hydrated
      await page.goto('/first-point')
      for (const testId of ['single-line', 'single-area', 'control-line']) {
        await waitForIslandReady(page, `[data-testid="${testId}"]`)
      }

      // THEN (control): the three-channel line draws its three vertices
      await expect(page.locator('[data-testid="control-line"] [data-point-key]')).toHaveCount(3)

      // THEN: each single-point chart draws its one point, at a size a reader sees
      for (const testId of ['single-line', 'single-area']) {
        const point = page.locator(`[data-testid="${testId}"] [data-point-key="Retail"]`)
        await expect(point, `${testId} drew no mark for its only point`).toHaveCount(1)
        const box = await point.boundingBox()
        expect(box?.width ?? 0, testId).toBeGreaterThan(0)
        expect(box?.height ?? 0, testId).toBeGreaterThan(0)
      }
    }
  )

  test(
    'APP-PAGES-CHART-SHAPE-006: a chart with a height draws its plot at that height at every width, where a chart without one grows with its width',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: occurrences per hour drawn twice — once 32 px tall, once
      // without a height as the control
      await startServerWithSchema(
        healthApp([perHour('compact', { height: 32 }), perHour('derived')])
      )
      await executeQuery(OCCURRENCE_ROWS)

      const heights: { compact: number; derived: number }[] = []
      for (const width of [480, 1280]) {
        // WHEN: the page is read at a narrow and a wide viewport
        await page.setViewportSize({ width, height: 900 })
        await page.goto('/health')
        await waitForIslandReady(page, '[data-testid="compact"]')
        await waitForIslandReady(page, '[data-testid="derived"]')
        await expect(page.locator('[data-testid="compact"] rect[data-bar-key]')).toHaveCount(3)
        heights.push({
          compact: await plotHeight(page, 'compact'),
          derived: await plotHeight(page, 'derived'),
        })
      }

      // THEN (control): a chart without a height grows with its width
      expect(heights[1]!.derived).toBeGreaterThan(heights[0]!.derived)

      // THEN: the chart with a height is 32 px tall at both widths
      expect(Math.round(heights[0]!.compact)).toBe(32)
      expect(Math.round(heights[1]!.compact)).toBe(32)
    }
  )

  test(
    'APP-PAGES-CHART-SHAPE-007: a strip chart draws its marks with no axis, tick label, grid line or legend, keeps its tooltip, and is named by its label and its figure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: occurrences per hour as a strip, and the same chart drawn in
      // full as the control — both asking for grid lines and a legend
      const dressed = {
        yAxis: { field: 'seen_at', gridLines: true },
        legend: { position: 'bottom' as const },
      }
      await startServerWithSchema(
        healthApp([
          perHour('strip', { ...dressed, chartVariant: 'strip', height: 32 }),
          perHour('full', dressed),
        ])
      )
      await executeQuery(OCCURRENCE_ROWS)

      // WHEN: the operator opens the health page
      await page.goto('/health')
      await waitForIslandReady(page, '[data-testid="strip"]')
      await waitForIslandReady(page, '[data-testid="full"]')
      const strip = page.getByTestId('strip')
      const full = page.getByTestId('full')

      // THEN (control): the full chart draws axes with tick labels
      await expect(full.locator('.recharts-cartesian-axis')).not.toHaveCount(0)
      await expect(full.locator('svg text')).not.toHaveCount(0)

      // THEN: the strip draws one bar per hour holding occurrences
      await expect(strip.locator('rect[data-bar-key]')).toHaveCount(3)

      // AND: nothing around them — no axis, no tick label, no grid line, no legend
      await expect(strip.locator('.recharts-cartesian-axis')).toHaveCount(0)
      await expect(strip.locator('svg text')).toHaveCount(0)
      await expect(strip.locator('[data-chart-gridline]')).toHaveCount(0)
      await expect(strip.locator('[data-chart-legend]')).toHaveCount(0)

      // AND: a hover still reads the bar
      await strip.locator('rect[data-bar-key]').first().hover()
      await expect(strip.locator('[data-chart-tooltip]')).toContainText('7')

      // AND: the strip is named by its label and the figure it draws — 12 in all
      await expect(strip.getByRole('img')).toHaveAccessibleName(/^Occurrences per hour\b.*\b12\b/)
    }
  )

  test(
    'APP-PAGES-CHART-SHAPE-008: barColor paints exactly the bars whose record matches its rule in the rule tone, the rest in the series colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the last 30 uptime checks as a strip of bars, a failed check
      // painted in the error tone — and two of the thirty failed
      await startServerWithSchema(
        healthApp([
          {
            type: 'chart',
            props: { 'data-testid': 'checks', 'aria-label': 'Last 30 checks' },
            dataSource: { table: 'checks' },
            chartType: 'bar',
            chartVariant: 'strip',
            height: 32,
            xAxis: { field: 'checked_at' },
            series: [{ field: 'latency_ms', label: 'Latency' }],
            barColor: [{ when: { field: 'ok', eq: false }, tone: 'error' }],
          },
        ])
      )
      await executeQuery(CHECK_ROWS)

      // WHEN: the operator opens the health page
      await page.goto('/health')
      await waitForIslandReady(page, '[data-testid="checks"]')
      const bars = page.locator('[data-testid="checks"] rect[data-bar-key]')
      await expect(bars).toHaveCount(30)

      // THEN: exactly two bars are painted in the error tone. (A bound read
      // needs the token to resolve on the bar, so this cannot pass on a page
      // that never emitted the error colour.)
      const bound = async (tokens: readonly string[]): Promise<readonly boolean[]> =>
        Promise.all((await bars.all()).map((bar) => isTokenBound(bar, 'fill', tokens)))
      const red = await bound(ERROR_INK)
      expect(red.filter(Boolean)).toHaveLength(2)

      // AND: the other 28 keep the series colour
      const series = await bound(SERIES_INK)
      expect(series.filter(Boolean)).toHaveLength(28)
      expect(red.map((isRed, i) => isRed && series[i])).not.toContain(true)

      // AND: the two red bars are the two failed checks, the tallest ones
      const heights = await bars.evaluateAll((nodes) =>
        nodes.map((node) => Number(node.getAttribute('height')))
      )
      const tallest = Math.max(...heights)
      expect(heights.flatMap((height, i) => (red[i] ? [height] : []))).toEqual([tallest, tallest])
    }
  )

  // A GUARD: what a chart without the three keys draws must not move.
  test(
    'APP-PAGES-CHART-SHAPE-009: a chart declaring neither height, chartVariant nor barColor draws the default shape — axes, ticks, one series colour, a height that follows the width',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the uptime checks as a plain bar chart, with none of the three keys
      await startServerWithSchema(
        healthApp([
          {
            type: 'chart',
            props: { 'data-testid': 'checks' },
            dataSource: { table: 'checks' },
            chartType: 'bar',
            xAxis: { field: 'checked_at' },
            series: [{ field: 'latency_ms', label: 'Latency' }],
          },
        ])
      )
      await executeQuery(CHECK_ROWS)

      // WHEN: the operator opens the health page
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/health')
      await waitForIslandReady(page, '[data-testid="checks"]')
      const chart = page.getByTestId('checks')
      const bars = chart.locator('rect[data-bar-key]')
      await expect(bars).toHaveCount(30)

      // THEN: its axes and their tick labels are drawn
      await expect(chart.locator('.recharts-cartesian-axis')).not.toHaveCount(0)
      await expect(chart.locator('svg text')).not.toHaveCount(0)

      // AND: every bar is in the one series colour, failed checks included
      for (const bar of await bars.all()) {
        expect(await isTokenBound(bar, 'fill', SERIES_INK)).toBe(true)
      }

      // AND: the plot keeps the derived height, wider than tall and well over 32 px
      const box = await chart.locator('svg[role="img"]').first().boundingBox()
      expect(box?.height ?? 0).toBeGreaterThan(100)
      expect(box?.width ?? 0).toBeGreaterThan(box?.height ?? 0)
    }
  )

  test(
    'APP-PAGES-CHART-SHAPE-010: a bar in a status tone paints that status in its readable `-fg` ink on the default theme — error as destructive — and in the author colour when the app declares one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an uptime strip of twelve probes, each bar coloured by the
      // probe's outcome — up in the success tone, degraded in the warning
      // tone, down in the error tone
      await startServerWithSchema(probesApp())
      await executeQuery(PROBE_ROWS)

      // WHEN: the operator opens the uptime page on the default theme
      await page.goto('/uptime')
      await waitForIslandReady(page, '[data-testid="probes"]')

      // THEN: the up bars paint the success ink at its readable `-fg`
      // strength, never the `-solid` strength that fills a button
      for (const bar of await probeBars(page, 'up')) {
        expect(await isTokenBound(bar, 'fill', ['--color-success-fg'])).toBe(true)
        expect(await isTokenBound(bar, 'fill', ['--color-success-solid'])).toBe(false)
      }

      // AND: the degraded bars paint the warning ink at the same strength
      for (const bar of await probeBars(page, 'degraded')) {
        expect(await isTokenBound(bar, 'fill', ['--color-warning-fg'])).toBe(true)
        expect(await isTokenBound(bar, 'fill', ['--color-warning-solid'])).toBe(false)
      }

      // AND: the down bar paints the destructive role, which error aliases
      for (const bar of await probeBars(page, 'down')) {
        expect(await isTokenBound(bar, 'fill', ['--destructive'])).toBe(true)
      }

      // GIVEN: the same strip in an app that declares its own success colour
      await startServerWithSchema(probesApp({ colors: { success: AUTHOR_SUCCESS } }), {
        freshDatabase: true,
      })
      await executeQuery(PROBE_ROWS)

      // WHEN: the page is opened again
      await page.goto('/uptime')
      await waitForIslandReady(page, '[data-testid="probes"]')

      // THEN: the author's colour wins on every up bar
      await expectAuthorSuccessOnUpBars(page)
    }
  )
})

/** The author colour `-010` declares for the success role. */
const AUTHOR_SUCCESS = 'oklch(0.52 0.12 155)'

/** Twelve probe outcomes a minute apart: nine up, two degraded, one down. */
const PROBE_OUTCOMES = [
  'up',
  'up',
  'up',
  'degraded',
  'up',
  'up',
  'up',
  'up',
  'degraded',
  'up',
  'down',
  'up',
] as const

const PROBE_ROWS = [
  `INSERT INTO probes (probed_at, latency_ms, outcome) VALUES ${PROBE_OUTCOMES.map(
    (outcome, i) =>
      `('2026-10-21T10:${String(i).padStart(2, '0')}:00.000Z', ${outcome === 'up' ? 90 + i : 1800}, '${outcome}')`
  ).join(', ')}`,
]

/** An uptime page whose strip colours each probe's bar by its outcome. */
const probesApp = (design?: AppEncoded['design']): AppEncoded => ({
  name: 'uptime',
  ...(design === undefined ? {} : { design }),
  tables: [
    {
      id: 1,
      name: 'probes',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'probed_at', type: 'datetime' as const },
        { id: 2, name: 'latency_ms', type: 'integer' as const },
        { id: 3, name: 'outcome', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'uptime',
      path: '/uptime',
      meta: { lang: 'en-US', title: 'Uptime', description: 'Probe outcomes' },
      components: [
        {
          type: 'chart',
          props: { 'data-testid': 'probes', 'aria-label': 'Last 12 probes' },
          dataSource: { table: 'probes' },
          chartType: 'bar',
          chartVariant: 'strip',
          height: 32,
          xAxis: { field: 'probed_at' },
          series: [{ field: 'latency_ms', label: 'Latency' }],
          barColor: [
            { when: { field: 'outcome', eq: 'up' }, tone: 'success' },
            { when: { field: 'outcome', eq: 'degraded' }, tone: 'warning' },
            { when: { field: 'outcome', eq: 'down' }, tone: 'error' },
          ],
        },
      ],
    },
  ],
})

/** The drawn bars of the probes whose outcome is `outcome`, in time order. */
const probeBars = async (
  page: Page,
  outcome: (typeof PROBE_OUTCOMES)[number]
): Promise<readonly Locator[]> => {
  const bars = page.locator('[data-testid="probes"] rect[data-bar-key]')
  await expect(bars).toHaveCount(PROBE_OUTCOMES.length)
  return (await bars.all()).filter((_, i) => PROBE_OUTCOMES[i] === outcome)
}

/** The author's success colour reached the token, and every up bar paints it. */
const expectAuthorSuccessOnUpBars = async (page: Page): Promise<void> => {
  const up = await probeBars(page, 'up')
  const [first] = up
  if (first === undefined) throw new Error('no up bar drawn')
  await expectTokenValue(first, ['--color-success'], AUTHOR_SUCCESS)
  for (const bar of up) {
    expect(await isTokenBound(bar, 'fill', ['--color-success'])).toBe(true)
  }
}
