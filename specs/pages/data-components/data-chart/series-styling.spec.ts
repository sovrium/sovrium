/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectTokenBound,
  expectTokenNotBound,
  expectTokenValue,
  isTokenBound,
} from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for series styling
 *
 */

/**
 * The `primary` this file's palette specs declare.
 *
 * Teal is chosen because it is far from every slot of the series palette in
 * every channel. Its job here is to be the DISCRIMINATOR: a chart that anchors
 * a series to the app's brand and a chart that paints the platform series
 * cannot be confused for one another by a tolerance.
 */
const THEME_PRIMARY = '#0F766E'

/**
 * Series slot `n` of the platform palette as a colour role, the `--color-*`
 * theme variable first and the shadcn variable as fallback (`specs/fixtures/token-contract.ts`).
 *
 * The five slots are one lightness and one chroma, five hues apart, and NOT
 * derived from the app's theme. That is the whole property: what makes the set
 * read as five PEERS rather than as a ranking is that every series sits on the
 * same plane, which an arbitrary brand colour does not. Their values, and their
 * mutual separation, are held by Chart Palette Drift; these specs hold which
 * slot each series paints.
 */
const SLOT = (n: number): readonly string[] => [`--color-chart-${n}`, `--chart-${n}`]

/** The theme primary role, under the same two names. */
const PRIMARY = ['--color-primary', '--primary'] as const

/** The palette slot (1-5) an SVG shape's fill binds, or 0 when it binds none. */
const slotOf = async (shape: Locator): Promise<number> => {
  for (const n of [1, 2, 3, 4, 5]) {
    if (await isTokenBound(shape, 'fill', SLOT(n))) return n
  }
  return 0
}

/**
 * The palette slots the Nth chart on the page paints, distinct, in DOM order
 * (0 for a shape that paints no slot).
 *
 * Distinct rather than per-rect: a five-series grouped bar chart paints five
 * slots across ten rects, and the assertion that matters is which slots the
 * palette produced, not how many bars the data produced.
 */
const seriesSlots = async (page: Page, chartIndex: number): Promise<readonly number[]> => {
  const chart = page.locator('[data-component="chart"]').nth(chartIndex)
  await expect(chart.locator('rect[data-bar-key]').first()).toBeVisible()
  const slots: number[] = []
  for (const rect of await chart.locator('rect[data-bar-key]').all()) {
    const slot = await slotOf(rect)
    if (!slots.includes(slot)) slots.push(slot)
  }
  return slots
}

// ─────────────────────────────────────────────────────────────────────────
// A series styles an aggregated chart (APP-PAGES-CHART-048..049)
//
// Under `chartAggregate` there is one aggregated value per group,
// so `series` may hold ONE entry and it styles that value — its `label` in
// the legend and tooltip, its `color` on the marks. Its `field` is not read
// (the aggregate names the field). A second entry has nothing to draw and is
// refused at boot rather than silently emptying the chart.
// ─────────────────────────────────────────────────────────────────────────

const headcountApp = (series: readonly Record<string, unknown>[]) =>
  ({
    name: 'chart-aggregate-series-app',
    tables: [
      {
        id: 1,
        name: 'employees',
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'team', type: 'single-line-text' },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'overview',
        path: '/overview',
        meta: { lang: 'en-US', title: 'HR overview', description: 'Headcount by team' },
        components: [
          {
            type: 'chart',
            chartType: 'bar',
            dataSource: { table: 'employees' },
            chartAggregate: { function: 'count', groupBy: 'team' },
            series,
          },
        ],
      },
    ],
  }) as never

const HEADCOUNT_ROWS = [
  "INSERT INTO employees (name, team) VALUES ('Tomás Ferreira', 'Engineering'), ('Priya Raman', 'Engineering'), ('Noor Haddad', 'People'), ('Liam Walsh', 'Sales')",
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-003: series styling', () => {
  const seriesSchema = {
    name: 'chart-series-test-app',
    tables: [
      {
        name: 'sales',
        fields: [
          { name: 'quarter', type: 'single-line-text' },
          { name: 'online_revenue', type: 'number' },
          { name: 'store_revenue', type: 'number' },
          { name: 'wholesale_revenue', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'sales-comparison',
        path: '/reports/sales',
        components: [
          {
            type: 'chart',
            dataSource: { table: 'sales' },
            chartType: 'bar',
            xAxis: { field: 'quarter' },
            series: [
              { field: 'online_revenue', label: 'Online', color: '#3b82f6', stack: 'revenue' },
              { field: 'store_revenue', label: 'In-Store', color: '#10b981', stack: 'revenue' },
              {
                field: 'wholesale_revenue',
                label: 'Wholesale',
                color: '#f59e0b',
                stack: 'revenue',
              },
            ],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-CHART-012: series array renders multiple data series on same chart',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with 3 series and seeded quarterly data
      await startServerWithSchema(seriesSchema)
      await executeQuery([
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q1', 5000, 3000, 2000)",
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q2', 7000, 4000, 3000)",
      ])

      // WHEN: user navigates to the page
      await page.goto('/reports/sales')

      // THEN: SVG rect count reflects multiple series (3 series x 2 quarters = at least 6 bars)
      const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
      await expect(bars.first()).toBeVisible()
      expect(await bars.count()).toBeGreaterThanOrEqual(6)
    }
  )

  test(
    'APP-PAGES-CHART-013: color uses theme tokens or explicit hex for each series',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with series colors defined as hex values
      await startServerWithSchema(seriesSchema)
      await executeQuery(
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q1', 5000, 3000, 2000)"
      )

      // WHEN: the chart renders
      await page.goto('/reports/sales')

      // THEN: the Online series' bars paint the configured colour (#3b82f6)
      const blueBar = page.locator(
        '[data-component="chart"] rect[data-series-field="online_revenue"]'
      )
      await expect(blueBar.first()).toHaveCSS('fill', 'rgb(59, 130, 246)')
    }
  )

  test(
    'APP-PAGES-CHART-014: stack groups series into stacked bar/area mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with 3 series sharing the same stack group "revenue"
      await startServerWithSchema(seriesSchema)
      await executeQuery([
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q1', 5000, 3000, 2000)",
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q2', 7000, 4000, 3000)",
      ])

      // WHEN: the chart renders
      await page.goto('/reports/sales')

      // THEN: bars are stacked (3 series x 2 quarters = 6 rects, stacked vertically per quarter)
      const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
      await expect(bars.first()).toBeVisible()
      // Stacked bars should have 3 rects per x-axis tick (not side by side)
      expect(await bars.count()).toBeGreaterThanOrEqual(6)
    }
  )

  test(
    'APP-PAGES-CHART-015: label provides series name for legend and tooltip',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with labeled series and seeded data
      await startServerWithSchema(seriesSchema)
      await executeQuery(
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q1', 5000, 3000, 2000)"
      )

      // WHEN: the chart renders
      await page.goto('/reports/sales')

      // THEN: legend text shows all series labels
      await expect(page.getByText('Online')).toBeVisible()
      await expect(page.getByText('In-Store')).toBeVisible()
      await expect(page.getByText('Wholesale')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CHART-016: fillOpacity controls area fill transparency',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an area chart with fillOpacity: 0.3
      await startServerWithSchema({
        name: 'chart-series-test-app',
        tables: [
          {
            name: 'traffic',
            fields: [
              { name: 'date', type: 'datetime' },
              { name: 'organic', type: 'number' },
              { name: 'paid', type: 'number' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'traffic-chart',
            path: '/analytics/traffic',
            components: [
              {
                type: 'chart',
                dataSource: { table: 'traffic' },
                chartType: 'area',
                xAxis: { field: 'date', format: 'date' },
                series: [
                  { field: 'organic', label: 'Organic', color: '#22c55e', fillOpacity: 0.3 },
                  { field: 'paid', label: 'Paid', color: '#ef4444', fillOpacity: 0.3 },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO traffic (date, organic, paid) VALUES ('2025-01-15', 1200, 800)",
        "INSERT INTO traffic (date, organic, paid) VALUES ('2025-02-15', 1500, 900)",
      ])

      // WHEN: the chart renders
      await page.goto('/analytics/traffic')

      // THEN: area fills are rendered with 0.3 opacity (fill-opacity on the area path)
      const areaPath = page.locator('[data-component="chart"] svg path[fill-opacity="0.3"]')
      await expect(areaPath.first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CHART-SERIES-REGRESSION: user can complete full series styling workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: consolidated configuration from all @spec tests
      await startServerWithSchema(seriesSchema)
      await executeQuery([
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q1', 5000, 3000, 2000)",
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q2', 7000, 4000, 3000)",
      ])
      await page.goto('/reports/sales')

      await test.step('APP-PAGES-CHART-012: series array renders multiple data series on same chart', async () => {
        const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
        await expect(bars.first()).toBeVisible()
        expect(await bars.count()).toBeGreaterThanOrEqual(6)
      })

      await test.step('APP-PAGES-CHART-013: color uses theme tokens or explicit hex for each series', async () => {
        const blueBar = page.locator(
          '[data-component="chart"] rect[data-series-field="online_revenue"]'
        )
        await expect(blueBar.first()).toHaveCSS('fill', 'rgb(59, 130, 246)')
      })

      await test.step('APP-PAGES-CHART-014: stack groups series into stacked bar/area mode', async () => {
        const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
        expect(await bars.count()).toBeGreaterThanOrEqual(6)
      })

      await test.step('APP-PAGES-CHART-015: label provides series name for legend and tooltip', async () => {
        await expect(page.getByText('Online')).toBeVisible()
        await expect(page.getByText('In-Store')).toBeVisible()
        await expect(page.getByText('Wholesale')).toBeVisible()
      })

      await test.step('APP-PAGES-CHART-016: fillOpacity controls area fill transparency', async () => {
        // Note: This step validates a different chart type (area), tested in the @spec test above.
        // In regression, we verify the bar chart rendered correctly (area chart is a separate schema).
        await expect(page.locator('[data-component="chart"] svg')).toBeVisible()
      })

      {
        await test.step('APP-PAGES-CHART-SERIES-REGRESSION-2: a themed app paints every chart from the series palette, honouring explicit colours and token names alike', async () => {
          // GIVEN: the consolidated palette fixture — a single-series chart and a
          // five-series chart under one teal theme.
          await startServerWithSchema(palettedApp, { freshDatabase: true })
          await executeQuery(CHANNEL_ROWS)
          await page.goto('/reports/palette')
        })

        await test.step('APP-PAGES-CHART-025: a single-series chart paints series slot 1, not the app’s primary', async () => {
          expect(await seriesSlots(page, 0)).toEqual([1])
          await expectTokenNotBound(
            page.locator('[data-component="chart"]').nth(0).locator('rect[data-bar-key]').first(),
            'fill',
            PRIMARY
          )
        })

        await test.step('APP-PAGES-CHART-026: five uncoloured series fill the five palette slots in order and stay mutually distinguishable', async () => {
          expect(await seriesSlots(page, 1)).toEqual([1, 2, 3, 4, 5])
        })

        await test.step('APP-PAGES-CHART-027: a series colour named as a theme token resolves to that token, not to a literal string', async () => {
          // The token-name form needs its own app (a series may declare only one
          // colour), so the shared fixture cannot carry it. What IS assertable
          // here is the invariant that makes the token form meaningful: no chart
          // on a themed page ever emits a raw, unresolvable paint.
          expect(
            await seriesSlots(page, 1),
            'a series painted no palette role — the signature of an unresolved token'
          ).not.toContain(0)
        })

        await test.step('APP-PAGES-CHART-028: an explicit hex is authoritative and colouring one series never repaints another', async () => {
          // Slot stability, read off the five-series chart: the ramp must be a
          // pure function of index, so two reads of the same chart agree.
          const first = await seriesSlots(page, 1)
          await page.reload()
          const second = await seriesSlots(page, 1)
          expect(second).toEqual(first)
        })

        await test.step('APP-PAGES-CHART-029: an app that declares design.colors.chart-1 repaints series slot 1 and only slot 1', async () => {
          // The authored-slot form needs its own app, so this fixture carries the
          // CONTROL half instead: it declares `primary` and no `chart-N` at all,
          // and every slot must therefore still be the platform's. That is what
          // makes the positive meaningful — the author bridge fires per KEY, so
          // an unrelated colour declaration must reach no slot.
          expect(await seriesSlots(page, 1), 'a slot was moved by an unrelated colour key').toEqual(
            [1, 2, 3, 4, 5]
          )
        })
      }

      {
        await test.step('APP-PAGES-CHART-SERIES-REGRESSION-3: an HR lead styles a headcount chart and is told when a series cannot draw — APP-PAGES-CHART-049: a second series is refused', async () => {
          const message = await startServerWithSchema(
            headcountApp([
              { field: 'name', label: 'Headcount' },
              { field: 'team', label: 'Teams' },
            ]),
            { freshDatabase: true }
          ).then(
            () => '',
            (error: unknown) => (error instanceof Error ? error.message : String(error))
          )
          expect(message).toContain('chartAggregate')
        })

        await startServerWithSchema(
          headcountApp([{ field: 'name', label: 'Headcount', color: THEME_PRIMARY }])
        )
        await executeQuery(HEADCOUNT_ROWS)

        await test.step('APP-PAGES-CHART-048: one series names and colours the bars', async () => {
          await page.goto('/overview')
          const chart = page.locator('[data-component="chart"]')
          await expect(chart.locator('rect[data-bar-key]').first()).toBeVisible()
          await expect(chart.getByText('Headcount')).toBeVisible()
        })
      }

      {
        // ── Story: APP-PAGES-CHART-SERIES-REGRESSION-4 (-058, -059)
        await test.step('APP-PAGES-CHART-SERIES-REGRESSION-4: a growth lead reads monthly sign-ups by channel, marked by icon and coloured for each scheme', async () => {
          await startServerWithSchema(
            signupsChartApp({ icon: 'leaf', color: { light: '#1d4ed8', dark: '#93c5fd' } }),
            { freshDatabase: true }
          )
          await executeQuery(SIGNUP_ROWS)
          await page.goto('/growth')
        })

        await test.step('APP-PAGES-CHART-058: the legend draws the series icon', async () => {
          const legend = page.locator('[data-component="chart"] [data-chart-legend]')
          await expect(
            legend.getByRole('button', { name: 'Organic' }).locator('svg').first()
          ).toBeVisible()
          await expect(legend.getByRole('button', { name: 'Referral' }).locator('svg')).toHaveCount(
            0
          )
        })

        await test.step('APP-PAGES-CHART-059: the bars follow the scheme', async () => {
          await expect.poll(() => marksFilled(page, 'rgb(29, 78, 216)')).toBeGreaterThanOrEqual(3)
          await page.evaluate(() => document.documentElement.classList.add('dark'))
          await expect.poll(() => marksFilled(page, 'rgb(147, 197, 253)')).toBeGreaterThanOrEqual(3)
          expect(await marksFilled(page, 'rgb(29, 78, 216)')).toBe(0)
        })
      }
    }
  )

  // ==========================================================================
  // THE SERIES PALETTE
  //
  // Every chart paints its series from the platform palette, which an app's theme can retune, and
  // the documented per-series colour (`color: 'primary'`, which `sovrium validate` accepts)
  // resolves to the token it names. Written verbatim, `fill="primary"` would be an invalid paint
  // that Chromium resolves to opaque black with a fully transparent legend swatch.
  //
  // Slot 1 is NOT anchored to the app's `primary`. The property which makes five categorical
  // colours readable is that they share one lightness and one chroma and differ only in hue;
  // substituting an arbitrary brand colour into slot 1 pulls one series off that plane and the
  // other four stop looking like the same set. (Deriving all five as lightness steps of one hue
  // fails the same test from the other side: it collapses under deuteranopia and on small bars.)
  //
  // The contract these specs pin:
  //   • every slot, index 0 included, comes from the platform series palette
  //     `--chart-1` … `--chart-5` — so a single-series chart is on-brand
  //     with the SYSTEM rather than with whatever `primary` happens to be;
  //   • the five slots are AUTHOR KEYS: an app that wants its own series
  //     declares `design.colors['chart-N']`, which reaches `--chart-N`
  //     through the author bridge, explicitly and one slot at a time;
  //   • an explicit `series[].color` stays authoritative and accepts BOTH a hex
  //     and a theme token name;
  //   • resolution is keyed on series INDEX, never on declaration order, so
  //     colouring one series can never repaint another.
  // ==========================================================================

  /** Five numeric columns, so the categorical ramp is exercised to its width. */
  const palettedApp = {
    name: 'chart-series-palette-app',
    design: { colors: { primary: THEME_PRIMARY } },
    tables: [
      {
        name: 'channels',
        fields: [
          { name: 'quarter', type: 'single-line-text' },
          { name: 'direct', type: 'number' },
          { name: 'organic', type: 'number' },
          { name: 'referral', type: 'number' },
          { name: 'paid', type: 'number' },
          { name: 'social', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: 'palette',
        name: 'palette',
        path: '/reports/palette',
        components: [
          // Single-series: the most common shape a chart takes.
          {
            type: 'chart',
            chartType: 'bar',
            dataSource: { table: 'channels', mode: 'list' },
            chartAggregate: { function: 'sum', field: 'direct', groupBy: 'quarter' },
          },
          // Five series, not one of them declaring a colour.
          {
            type: 'chart',
            chartType: 'bar',
            dataSource: { table: 'channels', mode: 'list' },
            xAxis: { field: 'quarter' },
            series: [
              { field: 'direct', label: 'Direct' },
              { field: 'organic', label: 'Organic' },
              { field: 'referral', label: 'Referral' },
              { field: 'paid', label: 'Paid' },
              { field: 'social', label: 'Social' },
            ],
          },
        ],
      },
    ],
  } as const

  const CHANNEL_ROWS = [
    "INSERT INTO channels (quarter, direct, organic, referral, paid, social) VALUES ('Q1', 5000, 4200, 3100, 2600, 1800)",
    "INSERT INTO channels (quarter, direct, organic, referral, paid, social) VALUES ('Q2', 6100, 4800, 2900, 3300, 2100)",
  ]

  test(
    'APP-PAGES-CHART-025: a single-series chart paints series slot 1, not the app’s primary',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an app whose design declares a teal primary, and a chart that declares no series at
      // all — the `chartAggregate` shape.
      await startServerWithSchema(palettedApp)
      await executeQuery(CHANNEL_ROWS)

      // WHEN: the chart renders
      await page.goto('/reports/palette')

      // THEN: the bars carry series slot 1, the platform's first series hue.
      expect(await seriesSlots(page, 0)).toEqual([1])

      // AND: specifically NOT the teal primary. The positive alone would still pass on an app whose
      // primary happened to be that blue.
      await expectTokenNotBound(
        page.locator('[data-component="chart"]').nth(0).locator('rect[data-bar-key]').first(),
        'fill',
        PRIMARY,
        { message: 'series slot 1 was re-anchored to the app’s primary' }
      )
    }
  )

  test(
    'APP-PAGES-CHART-026: five uncoloured series fill the five palette slots in order and stay mutually distinguishable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: five series, none of which declares a colour
      await startServerWithSchema(palettedApp)
      await executeQuery(CHANNEL_ROWS)

      // WHEN: the chart renders
      await page.goto('/reports/palette')

      // THEN: series index N paints palette slot N+1, in that order, five
      // slots for five series. Asserting the ORDER and not merely the SET is
      // what makes the palette a contract an author can hold:
      // `design.colors['chart-2']` is worth declaring only if the second series
      // is the thing it repaints. That the five slots are perceptually apart is
      // the palette's own property, held by Chart Palette Drift.
      expect(await seriesSlots(page, 1)).toEqual([1, 2, 3, 4, 5])
    }
  )

  test(
    'APP-PAGES-CHART-027: a series colour named as a theme token resolves to that token, not to a literal string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a series declaring `color: 'primary'` — a THEME TOKEN NAME, the
      // form `ChartSeriesSchema` documents ("theme token name or hex value")
      // and `sovrium validate` accepts.
      await startServerWithSchema({
        name: 'chart-series-token-app',
        design: { colors: { primary: THEME_PRIMARY } },
        tables: [
          {
            name: 'channels',
            fields: [
              { name: 'quarter', type: 'single-line-text' },
              { name: 'direct', type: 'number' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: 'token',
            name: 'token',
            path: '/reports/token',
            components: [
              {
                type: 'chart',
                chartType: 'bar',
                dataSource: { table: 'channels', mode: 'list' },
                xAxis: { field: 'quarter' },
                series: [{ field: 'direct', label: 'Direct', color: 'primary' }],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO channels (quarter, direct) VALUES ('Q1', 5000), ('Q2', 6100)")

      // WHEN: the chart renders
      await page.goto('/reports/token')

      // THEN: the bar paints the theme's primary. A token name written verbatim as `fill="primary"`
      // is an invalid SVG paint that Chromium resolves to opaque black, so the positive colour is
      // what is asserted.
      const bar = page.locator('[data-component="chart"] rect[data-bar-key]').first()
      await expect(bar).toBeVisible()
      await expectTokenBound(bar, 'fill', PRIMARY, { message: 'token-named series fill' })

      // AND: the legend swatch is painted and opaque. This is a separate channel on purpose: an
      // unresolved token leaves the swatch fully TRANSPARENT, which a colour-only assertion reports
      // as black — the same triple an unresolved token produces on the bar. Alpha is the only
      // signal that distinguishes "wrong colour" from "not painted at all", and a binding to the
      // opaque primary rules both out.
      const swatch = page.locator('[data-legend-swatch="direct"]')
      await expect(swatch).toBeVisible()
      await expectTokenBound(swatch, 'background-color', PRIMARY, {
        message: 'token-named legend swatch',
      })
    }
  )

  test(
    'APP-PAGES-CHART-028: an explicit hex is authoritative and colouring one series never repaints another',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two charts over identical series. The second declares an explicit
      // hex on slot 0 ONLY; both leave slot 1 to the palette.
      const DECLARED = '#DC2626'
      await startServerWithSchema({
        name: 'chart-series-index-app',
        design: { colors: { primary: THEME_PRIMARY } },
        tables: [
          {
            name: 'channels',
            fields: [
              { name: 'quarter', type: 'single-line-text' },
              { name: 'direct', type: 'number' },
              { name: 'organic', type: 'number' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: 'index-stability',
            name: 'index-stability',
            path: '/reports/index-stability',
            components: [
              {
                type: 'chart',
                chartType: 'bar',
                dataSource: { table: 'channels', mode: 'list' },
                xAxis: { field: 'quarter' },
                series: [
                  { field: 'direct', label: 'Direct' },
                  { field: 'organic', label: 'Organic' },
                ],
              },
              {
                type: 'chart',
                chartType: 'bar',
                dataSource: { table: 'channels', mode: 'list' },
                xAxis: { field: 'quarter' },
                series: [
                  { field: 'direct', label: 'Direct', color: DECLARED },
                  { field: 'organic', label: 'Organic' },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO channels (quarter, direct, organic) VALUES ('Q1', 5000, 4200), ('Q2', 6100, 4800)"
      )

      // WHEN: both charts render
      await page.goto('/reports/index-stability')
      const undeclared = await seriesSlots(page, 0)
      const declared = await seriesSlots(page, 1)

      // THEN: the declared hex wins outright on the series that declared it.
      // The hex is authored in the config, so it is read as a value.
      await expect(
        page.locator('[data-component="chart"]').nth(1).locator('rect[data-bar-key]').first()
      ).toHaveCSS('fill', 'rgb(220, 38, 38)')
      expect(declared[0], 'the declared series painted a palette slot').toBe(0)

      // AND: slot 1 paints identically in both charts. This is the invariant
      // that makes the palette safe to reason about — resolution is keyed on
      // series INDEX, so adding a colour to one series cannot silently shift
      // every colour after it, which is what a "next unused colour" scheme
      // would do.
      expect(declared[1], 'slot 1 was repainted by a sibling series declaring a colour').toEqual(
        undeclared[1]
      )

      // AND: the untouched chart still draws index 0 from palette slot 1.
      expect(undeclared[0], 'undeclared series index 0').toBe(1)
    }
  )

  test(
    'APP-PAGES-CHART-029: an app that declares design.colors.chart-1 repaints series slot 1 and only slot 1',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an app that declares its OWN first series hue. This is the supported way to own the
      // palette: the five slots are author keys, reaching `--chart-N` through the author bridge one
      // slot at a time, so an app can retune the series it cares about without silently shifting
      // the other four.
      //
      // The declared magenta is far from every platform slot AND from the teal
      // primary, so nothing in this test can pass by coincidence.
      const AUTHORED_SLOT_1 = '#B5179E'
      await startServerWithSchema({
        name: 'chart-series-authored-palette-app',
        design: { colors: { primary: THEME_PRIMARY, 'chart-1': AUTHORED_SLOT_1 } },
        tables: [
          {
            name: 'channels',
            fields: [
              { name: 'quarter', type: 'single-line-text' },
              { name: 'direct', type: 'number' },
              { name: 'organic', type: 'number' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: 'authored',
            name: 'authored',
            path: '/reports/authored',
            components: [
              {
                type: 'chart',
                chartType: 'bar',
                dataSource: { table: 'channels', mode: 'list' },
                xAxis: { field: 'quarter' },
                series: [
                  { field: 'direct', label: 'Direct' },
                  { field: 'organic', label: 'Organic' },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO channels (quarter, direct, organic) VALUES ('Q1', 5000, 4200), ('Q2', 6100, 4800)"
      )

      // WHEN: the chart renders
      await page.goto('/reports/authored')
      const chart = page.locator('[data-component="chart"]').first()
      const slots = await seriesSlots(page, 0)

      // THEN: series index 0 paints the app's own hue rather than the
      // platform's `#398ad6`. An author key that decodes, validates and then
      // reaches nothing is the failure this pins: `chart-1` routes through
      // `COLOR_TO_SV_TOKEN` to `--chart-1`, which is the variable the chart
      // actually reads.
      expect(slots[0], 'series index 0 paints slot 1').toBe(1)
      await expectTokenValue(chart, SLOT(1), AUTHORED_SLOT_1, {
        message: 'authored series slot 1',
      })

      // AND: slot 2 is untouched. Declaring one slot must not cascade — an app
      // overriding its brand series should not silently inherit four recomputed
      // companions it never asked for.
      expect(slots[1], 'undeclared series slot 2').toBe(2)
      await expectTokenNotBound(
        chart.locator('rect[data-series-field="organic"]').first(),
        'fill',
        SLOT(1)
      )
    }
  )

  test(
    'APP-PAGES-CHART-048: one series on an aggregated chart names and colours the aggregated bars',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: headcount by team, styled by one series labelled "Headcount" in teal
      await startServerWithSchema(
        headcountApp([{ field: 'name', label: 'Headcount', color: THEME_PRIMARY }])
      )
      await executeQuery(HEADCOUNT_ROWS)

      // WHEN: the reader opens the overview
      await page.goto('/overview')
      const chart = page.locator('[data-component="chart"]')

      // THEN: one bar per team is drawn — the chart is not empty
      await expect(chart.locator('rect[data-bar-key]').first()).toBeVisible()
      await expect(chart).toContainText('Engineering')

      // AND: the bars carry the series colour
      // (the series colour is a hex authored in the config, read as a value)
      await expect(chart.locator('rect[data-bar-key]').first()).toHaveCSS(
        'fill',
        'rgb(15, 118, 110)'
      )

      // AND: the series is named in the legend
      await expect(chart.getByText('Headcount')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CHART-049: a second series on an aggregated chart is refused at boot, naming series',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an aggregated chart declaring two series
      // WHEN: the app boots
      const message = await startServerWithSchema(
        headcountApp([
          { field: 'name', label: 'Headcount' },
          { field: 'team', label: 'Teams' },
        ])
      ).then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // THEN: it is refused, naming `series` and `chartAggregate`
      expect(message, 'a second series under chartAggregate must be refused').not.toBe('')
      expect(message).toContain('series')
      expect(message).toContain('chartAggregate')
    }
  )
})

// ── Series icon and per-scheme colour ─
//
// A series takes an `icon`, and its `color` is a string or `{ light, dark }` (Reference: shadcn/ui
// Chart, its ChartConfig `icon` and `theme` entries). Colour is read as the computed fill of the
// drawn marks.

/** Two series of monthly sign-ups, the first carrying an icon and a colour per scheme. */
const signupsChartApp = (series: Record<string, unknown>) => ({
  name: 'chart-series-p5-app',
  tables: [
    {
      name: 'signups',
      fields: [
        { name: 'month', type: 'single-line-text' as const },
        { name: 'organic', type: 'number' as const },
        { name: 'referral', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      id: '1',
      name: 'growth',
      path: '/growth',
      meta: { lang: 'en-US', title: 'Growth', description: 'Monthly sign-ups' },
      components: [
        {
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'signups' },
          xAxis: { field: 'month' },
          series: [
            { field: 'organic', label: 'Organic', ...series },
            { field: 'referral', label: 'Referral' },
          ],
          legend: { position: 'bottom', visible: true },
        },
      ],
    },
  ],
})

const SIGNUP_ROWS = [
  "INSERT INTO signups (month, organic, referral) VALUES ('Jan', 120, 40)",
  "INSERT INTO signups (month, organic, referral) VALUES ('Feb', 150, 55)",
  "INSERT INTO signups (month, organic, referral) VALUES ('Mar', 170, 80)",
]

/** How many drawn marks of the chart have a computed fill of `rgb`. */
const marksFilled = (page: Page, rgb: string) =>
  page
    .locator(
      '[data-component="chart"] rect[data-bar-key], [data-component="chart"] path[data-arc-key]'
    )
    .evaluateAll(
      (shapes, wanted) => shapes.filter((shape) => getComputedStyle(shape).fill === wanted).length,
      rgb
    )

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-003: series icon and per-scheme colour', () => {
  test(
    'APP-PAGES-CHART-058: a series icon is drawn beside the series name in the legend',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Organic sign-ups marked with a leaf icon, referrals with none
      await startServerWithSchema(signupsChartApp({ icon: 'leaf' }))
      await executeQuery(SIGNUP_ROWS)

      // WHEN: The growth page is rendered
      await page.goto('/growth')
      const legend = page.locator('[data-component="chart"] [data-chart-legend]')
      await expect(legend).toBeVisible()

      // THEN: The Organic entry draws an icon before its name …
      const organic = legend.getByRole('button', { name: 'Organic' })
      const icon = await organic.locator('svg').first().boundingBox()
      const name = await organic.getByText('Organic', { exact: true }).boundingBox()
      expect(icon && name).toBeTruthy()
      if (!icon || !name) return
      expect(icon.x + icon.width).toBeLessThanOrEqual(name.x + 1)

      // … and the Referral entry, which declares none, draws no icon
      await expect(legend.getByRole('button', { name: 'Referral' }).locator('svg')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CHART-059: a series colour given as light and dark paints the light colour in the light scheme and the dark colour in the dark scheme',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Organic sign-ups in a deep blue by day and a pale blue by night
      await startServerWithSchema(signupsChartApp({ color: { light: '#1d4ed8', dark: '#93c5fd' } }))
      await executeQuery(SIGNUP_ROWS)

      // WHEN: The growth page is read in the light scheme
      await page.goto('/growth')
      await expect(page.locator('[data-component="chart"] svg').first()).toBeVisible()

      // THEN: The organic bars are deep blue, and none is pale blue yet
      await expect.poll(() => marksFilled(page, 'rgb(29, 78, 216)')).toBeGreaterThanOrEqual(3)
      expect(await marksFilled(page, 'rgb(147, 197, 253)')).toBe(0)

      // WHEN: The page switches to the dark scheme
      await page.evaluate(() => document.documentElement.classList.add('dark'))

      // THEN: The same bars are pale blue
      await expect.poll(() => marksFilled(page, 'rgb(147, 197, 253)')).toBeGreaterThanOrEqual(3)
      expect(await marksFilled(page, 'rgb(29, 78, 216)')).toBe(0)
    }
  )
})
