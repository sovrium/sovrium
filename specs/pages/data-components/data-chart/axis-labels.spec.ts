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
 * E2E Tests for axis labels
 *
 */

/** The rendered pixel height of one bar, addressed by its `data-bar-key`. */
const barHeight = async (chart: Locator, key: string): Promise<number> => {
  const raw = await chart.locator(`[data-bar-key="${key}"]`).getAttribute('height')
  return Number(raw ?? NaN)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-002: axis labels', () => {
  const axisSchema = {
    name: 'chart-axis-test-app',
    tables: [
      {
        name: 'revenue',
        fields: [
          { name: 'month', type: 'datetime' },
          { name: 'amount', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'revenue-report',
        path: '/reports/revenue',
        components: [
          {
            type: 'chart',
            dataSource: { table: 'revenue' },
            chartType: 'bar',
            xAxis: { field: 'month', label: 'Month', format: 'date' },
            yAxis: {
              field: 'amount',
              label: 'Revenue ($)',
              format: 'currency',
              scale: 'linear',
              gridLines: true,
            },
          },
        ],
      },
    ],
  } as const

  /**
   * The same axis contract, declared on a chart bound through `series[]`
   * instead of through a bare `xAxis`/`yAxis` field pair.
   *
   * Two charts that differ in NOTHING but their `yAxis`: chart 0 declares the
   * full display set, chart 1 declares the bound field and nothing else. The
   * pair is what keeps the assertions below honest — an implementation that
   * drew a title or a grid unconditionally would satisfy chart 0 and fail
   * chart 1, so each spec pins the CONFIGURED behaviour rather than the mere
   * presence of an element.
   *
   * The seeded quarters deliberately span two orders of magnitude (100 to
   * 50000). That spread is what makes `scale` observable at all, and it is the
   * shape a real revenue series takes when one quarter is a pilot and the next
   * is a rollout.
   */
  const seriesAxisApp = {
    name: 'chart-series-axis-test-app',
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
        id: '1',
        name: 'channel-report',
        path: '/reports/channels',
        components: [
          // Chart 0 — the full `yAxis` display set on a series-bound chart.
          {
            type: 'chart',
            dataSource: { table: 'channels' },
            chartType: 'bar',
            xAxis: { field: 'quarter' },
            yAxis: {
              field: 'direct',
              label: 'Amount',
              format: 'currency',
              gridLines: true,
            },
            series: [
              { field: 'direct', label: 'Direct' },
              { field: 'organic', label: 'Organic' },
            ],
          },
          // Chart 1 — the control. Same binding, same data, no display keys.
          {
            type: 'chart',
            dataSource: { table: 'channels' },
            chartType: 'bar',
            xAxis: { field: 'quarter' },
            yAxis: { field: 'direct' },
            series: [
              { field: 'direct', label: 'Direct' },
              { field: 'organic', label: 'Organic' },
            ],
          },
        ],
      },
      {
        id: '2',
        name: 'channel-scale',
        path: '/reports/scale',
        components: [
          // Chart 0 — linear. Chart 1 — logarithmic. Nothing else differs.
          //
          // One series apiece, not two: the claim under test is about where the
          // VALUE AXIS places a number, and a single mark per column keeps the
          // measured geometry unambiguous.
          {
            type: 'chart',
            dataSource: { table: 'channels' },
            chartType: 'bar',
            xAxis: { field: 'quarter' },
            yAxis: { field: 'direct', scale: 'linear' },
            series: [{ field: 'direct', label: 'Direct' }],
          },
          {
            type: 'chart',
            dataSource: { table: 'channels' },
            chartType: 'bar',
            xAxis: { field: 'quarter' },
            yAxis: { field: 'direct', scale: 'logarithmic' },
            series: [{ field: 'direct', label: 'Direct' }],
          },
        ],
      },
    ],
  } as const

  /**
   * Three quarters spanning two orders of magnitude. Q2 is the load-bearing
   * row: it is the MIDDLE magnitude, so its placement moves under every
   * plausible logarithmic implementation while the smallest row's placement
   * depends on where that implementation floors a domain that cannot reach
   * zero.
   */
  const CHANNEL_SPREAD_ROWS = [
    "INSERT INTO channels (quarter, direct, organic) VALUES ('Q1', 100, 80)",
    "INSERT INTO channels (quarter, direct, organic) VALUES ('Q2', 1000, 900)",
    "INSERT INTO channels (quarter, direct, organic) VALUES ('Q3', 50000, 40000)",
  ]

  test(
    'APP-PAGES-CHART-007: xAxis.field and yAxis.field bind axes to table fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with axes bound to month and amount fields, with seeded data
      await startServerWithSchema(axisSchema)
      await executeQuery([
        "INSERT INTO revenue (month, amount) VALUES ('2025-01-15', 12000)",
        "INSERT INTO revenue (month, amount) VALUES ('2025-02-15', 15000)",
        "INSERT INTO revenue (month, amount) VALUES ('2025-03-15', 9500)",
      ])

      // WHEN: user navigates to the report
      await page.goto('/reports/revenue')

      // THEN: SVG text elements contain month names from the seeded dates
      const svgText = page.locator('[data-component="chart"] svg text')
      await expect(svgText.first()).toBeVisible()
      // X-axis should display date-formatted month labels
      const chartSvg = page.locator('[data-component="chart"] svg')
      await expect(chartSvg).toContainText(/Jan|Feb|Mar|2025/)
    }
  )

  test(
    'APP-PAGES-CHART-008: label provides custom axis title text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with yAxis label set to "Revenue ($)" and seeded data
      await startServerWithSchema(axisSchema)
      await executeQuery("INSERT INTO revenue (month, amount) VALUES ('2025-01-15', 12000)")

      // WHEN: user navigates to the report
      await page.goto('/reports/revenue')

      // THEN: the custom axis label text is displayed in the chart
      await expect(page.getByText('Revenue ($)')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CHART-009: format applies display formatting (date, currency, number, percent)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with yAxis format set to currency and seeded data
      await startServerWithSchema(axisSchema)
      await executeQuery([
        "INSERT INTO revenue (month, amount) VALUES ('2025-01-15', 12000)",
        "INSERT INTO revenue (month, amount) VALUES ('2025-02-15', 15000)",
      ])

      // WHEN: the chart renders
      await page.goto('/reports/revenue')

      // THEN: Y-axis values are formatted as currency (contain $ symbol)
      const svgTexts = page.locator('[data-component="chart"] svg text')
      await expect(svgTexts.first()).toBeVisible()
      // At least one Y-axis text element should contain a dollar sign
      await expect(page.locator('[data-component="chart"] svg')).toContainText('$')
    }
  )

  test(
    'APP-PAGES-CHART-010: should toggle grid lines with gridLines property',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with gridLines enabled and seeded data
      await startServerWithSchema(axisSchema)
      await executeQuery("INSERT INTO revenue (month, amount) VALUES ('2025-01-15', 12000)")

      // WHEN: the chart renders
      await page.goto('/reports/revenue')

      // THEN: grid lines are visible in the chart area (the grid is drawn as <line> elements)
      const gridLines = page.locator(
        '[data-component="chart"] svg line, [data-component="chart"] svg g line'
      )
      await expect(gridLines.first()).toBeAttached()
      expect(await gridLines.count()).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-CHART-011: scale supports linear and logarithmic axis scaling',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with linear scale and extreme value range
      await startServerWithSchema(axisSchema)
      await executeQuery([
        "INSERT INTO revenue (month, amount) VALUES ('2025-01-15', 100)",
        "INSERT INTO revenue (month, amount) VALUES ('2025-02-15', 50000)",
        "INSERT INTO revenue (month, amount) VALUES ('2025-03-15', 25000)",
      ])

      // WHEN: the chart renders with linear scaling
      await page.goto('/reports/revenue')

      // THEN: the chart renders and SVG contains bars that visually represent the data
      const svg = page.locator('[data-component="chart"] svg')
      await expect(svg).toBeVisible()
      const bars = svg.locator('rect[data-bar-key]')
      expect(await bars.count()).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-CHART-AXIS-REGRESSION: user can complete full axis labels workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: consolidated configuration from all @spec tests
      await startServerWithSchema(axisSchema)
      await executeQuery([
        "INSERT INTO revenue (month, amount) VALUES ('2025-01-15', 12000)",
        "INSERT INTO revenue (month, amount) VALUES ('2025-02-15', 15000)",
        "INSERT INTO revenue (month, amount) VALUES ('2025-03-15', 9500)",
      ])
      await page.goto('/reports/revenue')

      await test.step('APP-PAGES-CHART-007: xAxis.field and yAxis.field bind axes to table fields', async () => {
        const chartSvg = page.locator('[data-component="chart"] svg')
        await expect(chartSvg).toContainText(/Jan|Feb|Mar|2025/)
      })

      await test.step('APP-PAGES-CHART-008: label provides custom axis title text', async () => {
        await expect(page.getByText('Revenue ($)')).toBeVisible()
      })

      await test.step('APP-PAGES-CHART-009: format applies display formatting (date, currency, number, percent)', async () => {
        await expect(page.locator('[data-component="chart"] svg')).toContainText('$')
      })

      await test.step('APP-PAGES-CHART-010: should toggle grid lines with gridLines property', async () => {
        const gridLines = page.locator(
          '[data-component="chart"] svg line, [data-component="chart"] svg g line'
        )
        expect(await gridLines.count()).toBeGreaterThan(0)
      })

      await test.step('APP-PAGES-CHART-011: scale supports linear and logarithmic axis scaling', async () => {
        const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
        expect(await bars.count()).toBeGreaterThan(0)
      })

      {
        const { titled, bare } =
          await test.step('APP-PAGES-CHART-AXIS-REGRESSION-2: a series-bound chart honours its full yAxis display configuration', async () => {
            // GIVEN: consolidated configuration from the series-binding @spec tests
            await startServerWithSchema(seriesAxisApp, { freshDatabase: true })
            await executeQuery(CHANNEL_SPREAD_ROWS)
            await page.goto('/reports/channels')

            const titled = page.locator('[data-component="chart"]').nth(0)
            const bare = page.locator('[data-component="chart"]').nth(1)
            await expect(titled.locator('svg')).toBeVisible()

            return { titled, bare }
          })

        await test.step('APP-PAGES-CHART-034: yAxis.label titles the value axis of a series-bound chart', async () => {
          await expect(titled.locator('[data-chart-axis-title="y"]')).toHaveText('Amount')
          await expect(bare.locator('[data-chart-axis-title="y"]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-CHART-035: yAxis.gridLines draws reference lines on a series-bound chart, and only when asked', async () => {
          expect(await titled.locator('[data-chart-gridline]').count()).toBeGreaterThan(0)
          await expect(bare.locator('[data-chart-gridline]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-CHART-036: a series-bound chart labels its value axis with ticks in the declared format', async () => {
          const texts = await titled.locator('svg text').allTextContents()
          expect(
            texts.filter((t) => /^\$[\d,.]+[KMB]?$/.test(t.trim())).length
          ).toBeGreaterThanOrEqual(2)
        })

        await test.step('APP-PAGES-CHART-037: yAxis.scale logarithmic re-places values against a linear axis', async () => {
          await page.goto('/reports/scale')
          const linear = page.locator('[data-component="chart"]').nth(0)
          const logarithmic = page.locator('[data-component="chart"]').nth(1)
          await expect(linear.locator('[data-bar-key="Q3-direct"]')).toBeVisible()
          const linearMax = await barHeight(linear, 'Q3-direct')
          const logMax = await barHeight(logarithmic, 'Q3-direct')
          const linearMid = (await barHeight(linear, 'Q2-direct')) / linearMax
          const logMid = (await barHeight(logarithmic, 'Q2-direct')) / logMax
          expect(logMid - linearMid).toBeGreaterThan(0.15)
        })
      }

      {
        await test.step('APP-PAGES-CHART-AXIS-REGRESSION-3: a finance lead reads monthly spend by month name and in compact euros', async () => {
          await startServerWithSchema(monthlySpendApp, { freshDatabase: true })
          await executeQuery([SUMMER_EXPENSES])
          await page.goto('/spend')
        })

        await test.step('APP-PAGES-CHART-050: the months read as Jul, Aug, Sep', async () => {
          expect(categoryLabels(await chartTexts(page))).toEqual(['Jul', 'Aug', 'Sep'])
        })

        await test.step('APP-PAGES-CHART-051: the ticks read in compact euros', async () => {
          expect(valueTicks(await chartTexts(page))).toContain('€3.5K')
        })
      }

      {
        await test.step('APP-PAGES-CHART-054: an aggregate area chart names its series after the field and ticks in euros', async () => {
          await startServerWithSchema(aggregateSpendApp, { freshDatabase: true })
          await executeQuery([SUMMER_EXPENSES])
          await page.goto('/spend-area')
          const chart = page.locator('[data-component="chart"]').first()
          const ticks = valueTicks(await drawnChartTexts(page))
          expect(ticks).toContain('€3.5K')
          expect(ticks.some((tick) => tick.includes('$'))).toBe(false)
          await expect(chart.locator('[data-chart-legend]')).toContainText(/amount/i)
          await expect(chart).not.toContainText('__aggregate')
        })

        await test.step('APP-PAGES-CHART-055: a coloured aggregate line chart ticks in euros and hides its value key', async () => {
          await page.goto('/spend-line')
          const chart = page.locator('[data-component="chart"]').first()
          const ticks = valueTicks(await drawnChartTexts(page))
          expect(ticks).toContain('€3.5K')
          expect(ticks.some((tick) => tick.includes('$'))).toBe(false)
          await expect(chart).not.toContainText('__aggregate')
        })
      }

      await test.step('APP-PAGES-CHART-073: the tick labels read at 4.5:1 in the light and in the dark scheme', async () => {
        await startServerWithSchema(monthlySpendApp, { freshDatabase: true })
        await executeQuery([SUMMER_EXPENSES])
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/spend')
        await expectAxisTicksLegible(page, 'light')
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.evaluate(() => document.documentElement.classList.add('dark'))
        await expectAxisTicksLegible(page, 'dark')
      })

      await test.step('APP-PAGES-CHART-074 + APP-PAGES-CHART-075: a count axis ticks in whole numbers, and week and day buckets read as days', async () => {
        await page.emulateMedia({ colorScheme: 'light' })
        await startServerWithSchema(siteVisitsChartApp, { freshDatabase: true })
        await executeQuery([OCTOBER_VISITS])
        await page.goto('/visits-by-outcome')
        for (const tick of countTicks(await drawnBarTexts(page))) expect(tick).toMatch(/^\d+$/)
        await page.goto('/visits-per-week')
        expect(bucketLabels(await drawnBarTexts(page))).toEqual(['5 Oct', '12 Oct'])
        await page.goto('/visites-par-semaine')
        expect(bucketLabels(await drawnBarTexts(page))).toEqual(['5 oct.', '12 oct.'])
        await page.goto('/visits-per-day')
        expect(bucketLabels(await drawnBarTexts(page))).toEqual(['6 Oct', '7 Oct', '14 Oct'])
      })

      await test.step('APP-PAGES-CHART-076: a cartesian chart draws no axis baseline, with or without grid lines — its only rules are the grid', async () => {
        // GIVEN: two series-bound bar charts over the same channels, the first
        // declaring `yAxis.gridLines: true`, the second declaring none
        await startServerWithSchema(seriesAxisApp, { freshDatabase: true })
        await executeQuery(CHANNEL_SPREAD_ROWS)

        // WHEN: the author opens the report
        await page.goto('/reports/channels')
        const withGrid = page.locator('[data-component="chart"]').nth(0)
        const withoutGrid = page.locator('[data-component="chart"]').nth(1)

        // Control: both charts drew their marks and their tick labels, so a zero
        // count below is a real absence rather than an unrendered canvas.
        await expect(withGrid.locator('[data-bar-key="Q3-direct"]')).toBeVisible()
        await expect(withoutGrid.locator('[data-bar-key="Q3-direct"]')).toBeVisible()
        await expect(withoutGrid.locator('svg text').first()).toBeAttached()

        // THEN: neither chart draws recharts' axis baseline element
        await expect(withGrid.locator('.recharts-cartesian-axis-line')).toHaveCount(0)
        await expect(withoutGrid.locator('.recharts-cartesian-axis-line')).toHaveCount(0)

        // AND: every `<line>` the gridded chart draws is a grid rule — the tick
        // labels sit on the plot with no stroke beneath or beside them
        const gridRules = await withGrid.locator('[data-chart-gridline]').count()
        expect(gridRules, 'the gridded chart still draws its grid rules').toBeGreaterThan(0)
        await expect(withGrid.locator('svg line:not([data-chart-gridline])')).toHaveCount(0)

        // AND: the chart without grid lines draws no line at all
        await expect(withoutGrid.locator('svg line')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CHART-079: a narrow chart of twelve months draws only the month labels that fit, and a wide one draws all twelve', async () => {
        await startServerWithSchema(monthlySalesApp, { freshDatabase: true })
        await executeQuery([monthlySales(12)])
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/tableau')
        const narrow = await categoryTickBoxes(page)
        expect(overlappingLabels(narrow), JSON.stringify(narrow.map((b) => b.text))).toEqual([])
        expect(narrow.length).toBeGreaterThanOrEqual(2)
        expect(narrow[0]?.text).toBe('sept. 2025')
        await page.setViewportSize({ width: 1400, height: 900 })
        await page.goto('/ventes')
        expect((await categoryTickBoxes(page)).map((box) => box.text)).toEqual(MONTHS_FR)
      })

      await test.step('APP-PAGES-CHART-080: when the chart is resized, the month labels it draws follow the new width', async () => {
        await page.setViewportSize({ width: 1920, height: 1000 })
        await page.goto('/tableau')
        const wide = await categoryTickBoxes(page)
        const wideWidth = await salesChartWidth(page)
        await page.setViewportSize({ width: 1024, height: 800 })
        await expect.poll(() => salesChartWidth(page)).toBeLessThan(wideWidth)
        await expect.poll(async () => overlappingLabels(await categoryTickBoxes(page))).toEqual([])
        expect((await categoryTickBoxes(page)).length).toBeLessThanOrEqual(wide.length)
        await page.setViewportSize({ width: 1920, height: 1000 })
        await expect
          .poll(async () => (await categoryTickBoxes(page)).map((box) => box.text))
          .toEqual(wide.map((box) => box.text))
      })

      await test.step('APP-PAGES-CHART-081: on a phone, a chart of six months draws no two month labels over each other', async () => {
        await startServerWithSchema(monthlySalesApp, { freshDatabase: true })
        await executeQuery([monthlySales(6)])
        await page.setViewportSize({ width: 375, height: 800 })
        await page.goto('/ventes')
        const boxes = await categoryTickBoxes(page)
        expect(overlappingLabels(boxes), JSON.stringify(boxes.map((b) => b.text))).toEqual([])
        expect(boxes[0]?.text).toBe('sept. 2025')
      })
    }
  )

  // ── Series-bound charts: the same `yAxis` contract, on the other binding ──
  //
  // Everything above binds through a bare `xAxis`/`yAxis` field pair. A chart that declares
  // `series[]` instead is dispatched to a different canvas, which honours the same `yAxis`
  // contract. The four specs below pin `label`, `format`, `gridLines` and `scale` on the series
  // binding.

  test(
    'APP-PAGES-CHART-034: yAxis.label titles the value axis of a series-bound chart',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two series-bound charts over the same data, one declaring
      // `yAxis.label` and one declaring no label at all
      await startServerWithSchema(seriesAxisApp)
      await executeQuery(CHANNEL_SPREAD_ROWS)

      // WHEN: the author opens the report
      await page.goto('/reports/channels')

      const titled = page.locator('[data-component="chart"]').nth(0)
      const untitled = page.locator('[data-component="chart"]').nth(1)

      // Control: the chart actually drew. Without this, an assertion about a
      // missing title would also pass on a page that rendered nothing.
      await expect(titled.locator('svg')).toBeVisible()
      await expect(titled.locator('svg')).toContainText('Q1')

      // THEN: the declared label titles the value axis
      await expect(titled.locator('[data-chart-axis-title="y"]')).toHaveText('Amount')

      // AND: the chart that declared no label carries no value-axis title — so
      // the title is driven by `label`, not emitted for every chart.
      await expect(untitled.locator('[data-chart-axis-title="y"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CHART-035: yAxis.gridLines draws reference lines on a series-bound chart, and only when asked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two series-bound charts, one declaring `yAxis.gridLines: true`
      await startServerWithSchema(seriesAxisApp)
      await executeQuery(CHANNEL_SPREAD_ROWS)

      // WHEN: the author opens the report
      await page.goto('/reports/channels')

      const withGrid = page.locator('[data-component="chart"]').nth(0)
      const withoutGrid = page.locator('[data-component="chart"]').nth(1)

      // Control: both charts drew their marks, so a zero grid count below is a
      // real absence rather than an unrendered canvas.
      await expect(withGrid.locator('[data-bar-key="Q3-direct"]')).toBeVisible()
      await expect(withoutGrid.locator('[data-bar-key="Q3-direct"]')).toBeVisible()

      // THEN: the chart that asked for grid lines has them.
      //
      // The marker is asserted rather than a bare `svg line`, so no other line of the chart can
      // pass for a grid rule.
      const drawn = await withGrid.locator('[data-chart-gridline]').count()
      expect(drawn, 'the chart declared gridLines: true and drew no grid line').toBeGreaterThan(0)

      // AND: the chart that did not ask has none.
      await expect(withoutGrid.locator('[data-chart-gridline]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CHART-036: a series-bound chart labels its value axis with ticks in the declared format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a series-bound chart whose `yAxis` declares `format: 'currency'`
      await startServerWithSchema(seriesAxisApp)
      await executeQuery(CHANNEL_SPREAD_ROWS)

      // WHEN: the author opens the report
      await page.goto('/reports/channels')

      const chart = page.locator('[data-component="chart"]').nth(0)
      await expect(chart.locator('svg')).toBeVisible()

      const texts = await chart.locator('svg text').allTextContents()

      // Control: the category axis IS labelled. This is what makes the filter
      // below meaningful — it proves `svg text` is a populated set, so an empty
      // result is a missing VALUE axis and not a missing chart.
      expect(texts.map((t) => t.trim())).toEqual(expect.arrayContaining(['Q1', 'Q2', 'Q3']))

      // THEN: the value axis carries its own ticks, rendered as currency.
      // Category labels are quarters, so nothing but a value tick can match.
      const valueTicks = texts.filter((t) => /^\$[\d,.]+[KMB]?$/.test(t.trim()))
      expect(
        valueTicks.length,
        `the value axis drew no currency ticks; every <text> in the chart was ${JSON.stringify(texts)}`
      ).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'APP-PAGES-CHART-037: yAxis.scale logarithmic re-places values against a linear axis',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two series-bound charts over one data set spanning two orders of
      // magnitude, differing only in `yAxis.scale`
      await startServerWithSchema(seriesAxisApp)
      await executeQuery(CHANNEL_SPREAD_ROWS)

      // WHEN: the author opens the comparison
      await page.goto('/reports/scale')

      const linear = page.locator('[data-component="chart"]').nth(0)
      const logarithmic = page.locator('[data-component="chart"]').nth(1)
      await expect(linear.locator('[data-bar-key="Q3-direct"]')).toBeVisible()
      await expect(logarithmic.locator('[data-bar-key="Q3-direct"]')).toBeVisible()

      const linearMax = await barHeight(linear, 'Q3-direct')
      const logMax = await barHeight(logarithmic, 'Q3-direct')

      // Control: the two canvases are the same size and both drew to full
      // height, so the difference measured below is the SCALE mapping and not a
      // layout accident between two differently-sized plots.
      expect(linearMax, 'the linear chart drew no bar to measure against').toBeGreaterThan(0)
      expect(
        Math.abs(linearMax - logMax) / linearMax,
        'the two charts are not the same size, so their bar heights are not comparable'
      ).toBeLessThan(0.1)

      const linearMid = (await barHeight(linear, 'Q2-direct')) / linearMax
      const logMid = (await barHeight(logarithmic, 'Q2-direct')) / logMax

      // THEN: the mid-magnitude quarter sits materially higher under a
      // logarithmic axis.
      //
      // Linear puts 1000 at 2% of 50000 — a sliver on the baseline, which is
      // exactly the unreadability a logarithmic axis exists to fix. Every
      // logarithmic mapping lifts it past a third of the plot, whatever floor
      // it picks for a domain that cannot reach zero; that is why the MIDDLE
      // magnitude is measured and not the smallest, whose placement does depend
      // on that choice.
      expect(
        logMid - linearMid,
        `both charts placed the mid-magnitude value at the same height (${String(linearMid)} vs ${String(logMid)} of the maximum bar), so yAxis.scale changed nothing`
      ).toBeGreaterThan(0.15)
    }
  )

  test(
    'APP-PAGES-CHART-076: a cartesian chart draws no axis baseline, with or without grid lines — its only rules are the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two series-bound bar charts over the same channels, the first
      // declaring `yAxis.gridLines: true`, the second declaring none
      await startServerWithSchema(seriesAxisApp)
      await executeQuery(CHANNEL_SPREAD_ROWS)

      // WHEN: the author opens the report
      await page.goto('/reports/channels')
      const withGrid = page.locator('[data-component="chart"]').nth(0)
      const withoutGrid = page.locator('[data-component="chart"]').nth(1)

      // Control: both charts drew their marks and their tick labels, so a zero
      // count below is a real absence rather than an unrendered canvas.
      await expect(withGrid.locator('[data-bar-key="Q3-direct"]')).toBeVisible()
      await expect(withoutGrid.locator('[data-bar-key="Q3-direct"]')).toBeVisible()
      await expect(withoutGrid.locator('svg text').first()).toBeAttached()

      // THEN: neither chart draws recharts' axis baseline element
      await expect(withGrid.locator('.recharts-cartesian-axis-line')).toHaveCount(0)
      await expect(withoutGrid.locator('.recharts-cartesian-axis-line')).toHaveCount(0)

      // AND: every `<line>` the gridded chart draws is a grid rule — the tick
      // labels sit on the plot with no stroke beneath or beside them
      const gridRules = await withGrid.locator('[data-chart-gridline]').count()
      expect(gridRules, 'the gridded chart still draws its grid rules').toBeGreaterThan(0)
      await expect(withGrid.locator('svg line:not([data-chart-gridline])')).toHaveCount(0)

      // AND: the chart without grid lines draws no line at all
      await expect(withoutGrid.locator('svg line')).toHaveCount(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
})

// ============================================================================
// A month axis reads as months; a currency axis reads in compact amounts
// (APP-PAGES-CHART-050, -051)
//
// DEC-254: a month key prints as the short month in the page language, its year added when the axis
// spans more than one year; a currency tick prints in the page language's compact notation with the
// field's currency (`€3.5K`). A KPI over the same field prints `€5,584.50`, the field's own
// precision; the KPI's `compact` format is the page language's compact notation (`5.6K`).
// ============================================================================

const monthlySpendPage = (id: string, path: string, lang: string) => ({
  id,
  name: id,
  path,
  meta: { lang, title: 'Spend by month', description: 'Approved spend per month' },
  components: [
    {
      type: 'chart',
      chartType: 'bar',
      dataSource: { table: 'expenses' },
      chartAggregate: {
        function: 'sum',
        field: 'amount',
        groupBy: 'expense_date',
        interval: 'month',
      },
      yAxis: { field: 'amount', format: 'currency' },
    },
  ],
})

const monthlySpendApp = {
  name: 'chart-monthly-spend-app',
  tables: [
    {
      name: 'expenses',
      permissions: { read: 'all' },
      fields: [
        { name: 'description', type: 'single-line-text' },
        { name: 'expense_date', type: 'date' },
        { name: 'amount', type: 'currency', currency: 'EUR', precision: 2 },
      ],
    },
  ],
  pages: [
    monthlySpendPage('spend', '/spend', 'en-US'),
    monthlySpendPage('depenses', '/depenses', 'fr-FR'),
  ],
} as const

/** A summer quarter of expenses: €1,200 in July, €3,500 in August, €884.50 in September. */
const SUMMER_EXPENSES =
  "INSERT INTO expenses (description, expense_date, amount) VALUES ('Train to Lyon', '2025-07-04', 1200), ('Hotel for the offsite', '2025-08-12', 3500), ('Client dinner', '2025-09-02', 820.5), ('Taxi to the airport', '2025-09-20', 64)"

/** Two expenses either side of New Year. */
const NEW_YEAR_EXPENSES =
  "INSERT INTO expenses (description, expense_date, amount) VALUES ('Year-end party', '2025-12-18', 2400), ('Trade fair stand', '2026-01-22', 3100)"

/** Every label of the chart on the page, in document order. */
const chartTexts = async (page: Page): Promise<readonly string[]> => {
  const chart = page.locator('[data-component="chart"]').first()
  await expect(chart.locator('rect[data-bar-key]').first()).toBeVisible()
  return (await chart.locator('svg text').allTextContents()).map((text) => text.trim())
}

/** The category labels: every text that is not an amount. */
const categoryLabels = (texts: readonly string[]): readonly string[] =>
  texts.filter((text) => !/\d.*[€$]|[€$].*\d/.test(text))

/** The value ticks: every text that carries a currency sign. */
const valueTicks = (texts: readonly string[]): readonly string[] =>
  texts.filter((text) => /[€$]/.test(text))

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-002: axis labels a reader reads', () => {
  test(
    'APP-PAGES-CHART-050: a month axis names each month in the page language, adding the year only when the axis spans more than one year',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: expenses in July, August and September 2025
      await startServerWithSchema(monthlySpendApp)
      await executeQuery([SUMMER_EXPENSES])

      // WHEN: the English report is read
      await page.goto('/spend')

      // THEN: the months read as months, with no year — they share one
      expect(categoryLabels(await chartTexts(page))).toEqual(['Jul', 'Aug', 'Sep'])

      // WHEN: the same report is read on a French page
      await page.goto('/depenses')

      // THEN: the months read in French
      expect(categoryLabels(await chartTexts(page))).toEqual(['juil.', 'août', 'sept.'])

      // WHEN: the expenses reach either side of New Year
      await executeQuery(['DELETE FROM expenses', NEW_YEAR_EXPENSES])
      await page.goto('/spend')

      // THEN: each month names its year
      expect(categoryLabels(await chartTexts(page))).toEqual(['Dec 2025', 'Jan 2026'])
    }
  )

  test(
    'APP-PAGES-CHART-051: a currency value axis writes its ticks in compact amounts with the field currency, never with cents',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a summer of expenses whose largest month is €3,500
      await startServerWithSchema(monthlySpendApp)
      await executeQuery([SUMMER_EXPENSES])

      // WHEN: the English report is read
      await page.goto('/spend')
      const ticks = valueTicks(await chartTexts(page))

      // THEN (control): the value axis is drawn
      expect(ticks.length).toBeGreaterThanOrEqual(3)

      // THEN: the top tick reads €3.5K, and no tick carries cents
      expect(ticks).toContain('€3.5K')
      for (const tick of ticks) {
        expect(tick, `tick "${tick}"`).toMatch(/^€\d+(\.\d)?K?$/)
      }

      // WHEN: the same report is read on a French page
      await page.goto('/depenses')

      // THEN: the ticks follow the French compact notation
      const frenchTicks = valueTicks(await chartTexts(page))
      expect(
        frenchTicks.some((tick) => /^3,5\s?k\s?€$/.test(tick)),
        `French ticks ${JSON.stringify(frenchTicks)}`
      ).toBe(true)
    }
  )
})

// ============================================================================
// An aggregate drawn as an area or a line reads like the same aggregate drawn
// as bars (APP-PAGES-CHART-054, -055)
//
// On the summer expenses above, the bar chart of APP-PAGES-CHART-051 writes `€3.5K`. The same
// `chartAggregate` drawn with `chartType: area`, or as a line given a `chartAggregate.color`, takes
// the styled path: its legend names the summed field, never the internal key that path stores each
// group's value under, and its value axis writes the field's currency.
// ============================================================================

const aggregateSpendApp = {
  name: 'chart-aggregate-area-spend-app',
  tables: monthlySpendApp.tables,
  pages: [
    {
      id: 'spend-area',
      name: 'spend-area',
      path: '/spend-area',
      meta: { lang: 'en-US', title: 'Spend by month', description: 'Approved spend per month' },
      components: [
        {
          type: 'chart',
          chartType: 'area',
          dataSource: { table: 'expenses' },
          chartAggregate: {
            function: 'sum',
            field: 'amount',
            groupBy: 'expense_date',
            interval: 'month',
          },
          yAxis: { field: 'amount', format: 'currency' },
        },
      ],
    },
    {
      id: 'spend-line',
      name: 'spend-line',
      path: '/spend-line',
      meta: { lang: 'en-US', title: 'Spend by month', description: 'Approved spend per month' },
      components: [
        {
          type: 'chart',
          chartType: 'line',
          dataSource: { table: 'expenses' },
          chartAggregate: {
            function: 'sum',
            field: 'amount',
            groupBy: 'expense_date',
            interval: 'month',
            color: '#0f766e',
          },
          yAxis: { field: 'amount', format: 'currency' },
        },
      ],
    },
  ],
} as const

/** Every SVG label of the page's chart, once the chart has drawn its axes. */
const drawnChartTexts = async (page: Page): Promise<readonly string[]> => {
  const chart = page.locator('[data-component="chart"]').first()
  await expect(chart.locator('svg text').first()).toBeVisible()
  return (await chart.locator('svg text').allTextContents()).map((text) => text.trim())
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-002: an aggregate reads alike in every chart type', () => {
  test(
    'APP-PAGES-CHART-054: an aggregate area chart of a euro field names its series after the field and writes its ticks in euros',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a summer of expenses in a EUR currency field, summed by month and
      // drawn as an area
      await startServerWithSchema(aggregateSpendApp)
      await executeQuery([SUMMER_EXPENSES])

      // WHEN: the report is read
      await page.goto('/spend-area')
      const chart = page.locator('[data-component="chart"]').first()
      const ticks = valueTicks(await drawnChartTexts(page))

      // THEN (control): the value axis is drawn
      expect(ticks.length).toBeGreaterThanOrEqual(3)

      // AND: its ticks are in euros, compact, never in dollars — as the bar chart's are
      expect(ticks).toContain('€3.5K')
      for (const tick of ticks) {
        expect(tick, `tick "${tick}"`).not.toContain('$')
      }

      // AND: the legend names the summed field, never the internal value key
      const legend = chart.locator('[data-chart-legend]')
      await expect(legend).toBeVisible()
      await expect(legend).toContainText(/amount/i)
      await expect(chart).not.toContainText('__aggregate')
    }
  )

  test(
    'APP-PAGES-CHART-055: a coloured aggregate line chart of a euro field names its series after the field and writes its ticks in euros',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same expenses, summed by month and drawn as a line in a
      // declared colour — the other chart type that takes the styled path
      await startServerWithSchema(aggregateSpendApp)
      await executeQuery([SUMMER_EXPENSES])

      // WHEN: the report is read
      await page.goto('/spend-line')
      const chart = page.locator('[data-component="chart"]').first()
      const ticks = valueTicks(await drawnChartTexts(page))

      // THEN (control): the value axis is drawn
      expect(ticks.length).toBeGreaterThanOrEqual(3)

      // AND: its ticks are in euros, never in dollars
      expect(ticks).toContain('€3.5K')
      for (const tick of ticks) {
        expect(tick, `tick "${tick}"`).not.toContain('$')
      }

      // AND: nothing on the chart reads the internal value key
      await expect(chart).not.toContainText('__aggregate')
      await expect(chart.locator('[data-chart-legend]')).not.toContainText('__aggregate')
    }
  )
})

/** A tick label's contrast against the surface behind it, as a reader sees it. */
interface TickContrast {
  readonly ratio: number
  readonly fill: string
  readonly surface: string
}

/**
 * The WCAG contrast of the first tick label of one axis against the chart card
 * behind it. The surface is every ancestor background composited from the page
 * root down through a canvas, so a translucent card over the page reads as the
 * colour a reader sees; the label's own `fill-opacity` is applied the same way.
 */
const measureTickContrast = async (page: Page, axis: 'xAxis' | 'yAxis'): Promise<TickContrast> => {
  const tick = page.locator(`[data-component="chart"] .recharts-${axis}-tick-labels text`).first()
  // POSITIVE CONTROL — a tick was drawn, so there is a label to measure
  await expect(tick).toBeVisible()
  return tick.evaluate((text) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('2d canvas context unavailable')
    const paint = (layers: readonly { color: string; alpha: number }[]) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.globalAlpha = 1
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, 1, 1)
      for (const layer of layers) {
        ctx.globalAlpha = layer.alpha
        ctx.fillStyle = 'rgba(0, 0, 0, 0)'
        ctx.fillStyle = layer.color
        ctx.fillRect(0, 0, 1, 1)
      }
      const data = ctx.getImageData(0, 0, 1, 1).data
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0] as const
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the browser
    const luminance = (rgb: readonly [number, number, number]): number => {
      // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the browser
      const channel = (v: number): number => {
        const c = v / 255
        // eslint-disable-next-line unicorn/numeric-separators-style -- WCAG constant
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
      }
      return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
    }
    const ancestors: Element[] = []
    for (let node: Element | null = text.parentElement; node; node = node.parentElement) {
      ancestors.unshift(node)
    }
    const surface = ancestors
      .map((node) => getComputedStyle(node).backgroundColor)
      .filter((color) => color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent')
      .map((color) => ({ color, alpha: 1 }))
    const style = getComputedStyle(text)
    const fill = style.fill
    const fillOpacity = Number(style.fillOpacity || '1') * Number(style.opacity || '1')
    const l1 = luminance(paint([...surface, { color: fill, alpha: fillOpacity }]))
    const l2 = luminance(paint(surface))
    const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1]
    return {
      ratio: (lighter + 0.05) / (darker + 0.05),
      fill: `${fill} @ ${fillOpacity}`,
      surface: surface.map((layer) => layer.color).join(' under '),
    }
  })
}

/** Both axes' first tick clears 4.5:1 — the bar for 12px body text — in `scheme`. */
const expectAxisTicksLegible = async (page: Page, scheme: 'light' | 'dark'): Promise<void> => {
  for (const axis of ['xAxis', 'yAxis'] as const) {
    const reading = await measureTickContrast(page, axis)
    expect(
      reading.ratio,
      `${axis} tick in the ${scheme} scheme: ${reading.ratio.toFixed(2)}:1 — fill ${reading.fill} on ${reading.surface}`
    ).toBeGreaterThanOrEqual(4.5)
  }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-002: axis labels in either colour scheme', () => {
  test(
    'APP-PAGES-CHART-073: a bar chart’s category and value tick labels read at 4.5:1 against the chart card, in the light and in the dark scheme',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a monthly spend report drawn as a bar chart
      await startServerWithSchema(monthlySpendApp)
      await executeQuery([SUMMER_EXPENSES])

      // WHEN: the report is read in the light scheme
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/spend')

      // THEN: both axes' tick labels clear 4.5:1 against the card
      await expectAxisTicksLegible(page, 'light')

      // WHEN: the reader switches to the dark scheme — the system preference
      // and the `.dark` class the scheme toggle sets
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      // AND (oracle that the scheme really changed): the card is now dark
      await expect
        .poll(() => page.evaluate(() => document.documentElement.classList.contains('dark')))
        .toBe(true)

      // THEN: both axes' tick labels still clear 4.5:1 against the dark card
      await expectAxisTicksLegible(page, 'dark')
    }
  )
})

// ============================================================================
// A count axis counts in whole numbers; a week or a day axis reads as dates
// (APP-PAGES-CHART-074, -075)
//
// A bar chart counting records labels its value axis in whole numbers: a fraction of a record is
// nothing a reader can count. And a chart grouped by week or by day (`chartAggregate: { function:
// count, groupBy: sent, interval: week }`) names each bucket as the day and the short month of the
// day it starts on, in the page language, with the year only when the axis spans more than one year
// — as a month axis reads `Jul`, `juil.` (APP-PAGES-CHART-050).
// ============================================================================

const siteVisitsChartPage = (
  id: string,
  path: string,
  lang: string,
  chartAggregate: Readonly<Record<string, string>>
) => ({
  id,
  name: id,
  path,
  meta: { lang, title: 'Site visits', description: 'Site visits over time' },
  components: [
    {
      type: 'chart',
      chartType: 'bar',
      dataSource: { table: 'site_visits' },
      chartAggregate,
    },
  ],
})

const siteVisitsChartApp = {
  name: 'chart-site-visits-buckets-app',
  tables: [
    {
      name: 'site_visits',
      permissions: { read: 'all' },
      fields: [
        { name: 'client', type: 'single-line-text' },
        { name: 'visited_on', type: 'date' },
        { name: 'outcome', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    siteVisitsChartPage('visits-by-outcome', '/visits-by-outcome', 'en-GB', {
      function: 'count',
      groupBy: 'outcome',
    }),
    siteVisitsChartPage('visits-per-week', '/visits-per-week', 'en-GB', {
      function: 'count',
      groupBy: 'visited_on',
      interval: 'week',
    }),
    siteVisitsChartPage('visites-par-semaine', '/visites-par-semaine', 'fr-FR', {
      function: 'count',
      groupBy: 'visited_on',
      interval: 'week',
    }),
    siteVisitsChartPage('visits-per-day', '/visits-per-day', 'en-GB', {
      function: 'count',
      groupBy: 'visited_on',
      interval: 'day',
    }),
  ],
} as const

/**
 * Three site visits in October 2026: two in the week starting Monday 5 October
 * (the 6th and the 7th), one in the week starting Monday 12 October (the 14th).
 */
const OCTOBER_VISITS =
  "INSERT INTO site_visits (client, visited_on, outcome) VALUES ('Atelier Nord', '2026-10-06', 'Quote sent'), ('Boulangerie Martin', '2026-10-07', 'Quote sent'), ('Cabinet Rousseau', '2026-10-14', 'Signed')"

/** Two visits either side of New Year, a week apart. */
const NEW_YEAR_VISITS =
  "INSERT INTO site_visits (client, visited_on, outcome) VALUES ('Atelier Nord', '2025-12-30', 'Quote sent'), ('Cabinet Rousseau', '2026-01-06', 'Signed')"

/** Every text the drawn bar chart holds, in document order, once its first bar is drawn. */
const drawnBarTexts = async (page: Page): Promise<readonly string[]> => {
  const chart = page.locator('[data-component="chart"]').first()
  await expect(chart.locator('rect[data-bar-key]').first()).toBeVisible()
  return (await chart.locator('svg text').allTextContents()).map((text) => text.trim())
}

/** The value ticks of a count chart: every text that is a bare number. */
const countTicks = (texts: readonly string[]): readonly string[] =>
  texts.filter((text) => /^-?\d+([.,]\d+)?$/.test(text))

/** The category labels of a count chart: every text that is not a bare number. */
const bucketLabels = (texts: readonly string[]): readonly string[] =>
  texts.filter((text) => text !== '' && !/^-?\d+([.,]\d+)?$/.test(text))

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-002: counts and date buckets a reader reads', () => {
  test(
    'APP-PAGES-CHART-074: a value axis over whole numbers never prints a fractional tick — a busiest bar of one reads 0 and 1',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: one site visit, so the busiest outcome counts exactly one
      await startServerWithSchema(siteVisitsChartApp)
      await executeQuery([
        "INSERT INTO site_visits (client, visited_on, outcome) VALUES ('Atelier Nord', '2026-10-06', 'Quote sent')",
      ])

      // WHEN: the chart of visits per outcome is read
      await page.goto('/visits-by-outcome')

      // THEN: the value axis counts 0 and 1, and nothing in between
      expect(countTicks(await drawnBarTexts(page))).toEqual(['0', '1'])

      // WHEN: two more visits land, so the busiest outcome counts three
      await executeQuery([
        "INSERT INTO site_visits (client, visited_on, outcome) VALUES ('Boulangerie Martin', '2026-10-07', 'Quote sent'), ('Cabinet Rousseau', '2026-10-14', 'Quote sent')",
      ])
      await page.goto('/visits-by-outcome')

      // THEN: every tick is a whole number, and the axis reaches the three
      const ticks = countTicks(await drawnBarTexts(page))
      expect(ticks.length, `ticks ${JSON.stringify(ticks)}`).toBeGreaterThanOrEqual(2)
      for (const tick of ticks) {
        expect(tick, `tick "${tick}" of ${JSON.stringify(ticks)}`).toMatch(/^\d+$/)
      }
      expect(ticks.map(Number)).toContain(3)
    }
  )

  test(
    'APP-PAGES-CHART-075: a week or a day axis names each bucket by the day and the short month it starts on, in the page language, never by its ISO key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two visits in the week of Monday 5 October 2026 and one in the
      // week of Monday 12 October
      await startServerWithSchema(siteVisitsChartApp)
      await executeQuery([OCTOBER_VISITS])

      // WHEN: the weekly chart is read on a British English page
      await page.goto('/visits-per-week')

      // THEN: each week reads as the day it starts on, day first, as en-GB writes it
      expect(bucketLabels(await drawnBarTexts(page))).toEqual(['5 Oct', '12 Oct'])

      // WHEN: the same chart is read on a French page
      await page.goto('/visites-par-semaine')

      // THEN: the weeks read in French
      expect(bucketLabels(await drawnBarTexts(page))).toEqual(['5 oct.', '12 oct.'])

      // WHEN: the visits are counted per day
      await page.goto('/visits-per-day')

      // THEN: each day reads as its day and short month
      expect(bucketLabels(await drawnBarTexts(page))).toEqual(['6 Oct', '7 Oct', '14 Oct'])

      // WHEN: the visits reach either side of New Year
      await executeQuery(['DELETE FROM site_visits', NEW_YEAR_VISITS])
      await page.goto('/visits-per-week')

      // THEN: each week names its year, and no label is an ISO key
      const labels = bucketLabels(await drawnBarTexts(page))
      expect(labels).toEqual(['29 Dec 2025', '5 Jan 2026'])
      for (const label of labels) {
        expect(label).not.toMatch(/^\d{4}-\d{2}-\d{2}/)
      }
    }
  )
})

// ============================================================================
// Category labels thinned to the width they are drawn in
// (APP-PAGES-CHART-079, -080, -081)
//
// A label is drawn when it fits beside its neighbours, whatever the number of categories: a monthly
// bar chart on a French dashboard, one of three side by side, has room for only some of its twelve
// month labels. The oracle is geometric: no two drawn labels' boxes overlap, and enough of them are
// drawn that "draw none" cannot pass.
// ============================================================================

const monthlySalesChart = {
  type: 'chart',
  chartType: 'bar',
  props: { 'aria-label': 'Ventes mensuelles' },
  dataSource: { table: 'entries' },
  chartAggregate: { function: 'sum', field: 'amount', groupBy: 'day', interval: 'month' },
  xAxis: { field: 'day', format: 'date' },
  yAxis: { field: 'amount', format: 'number', gridLines: true },
} as const

const monthlySalesApp = {
  name: 'chart-month-ticks-app',
  tables: [
    {
      name: 'entries',
      permissions: { read: 'all' },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'day', type: 'date' },
        { name: 'amount', type: 'number' },
      ],
    },
  ],
  pages: [
    {
      id: 'tableau',
      name: 'tableau',
      path: '/tableau',
      meta: { lang: 'fr-FR', title: 'Tableau de bord', description: 'Trois indicateurs' },
      components: [
        {
          type: 'grid',
          props: { className: 'grid grid-cols-3 gap-6' },
          children: [
            monthlySalesChart,
            { type: 'text', element: 'p', content: 'Panier moyen' },
            { type: 'text', element: 'p', content: 'Nouveaux clients' },
          ],
        },
      ],
    },
    {
      id: 'ventes',
      name: 'ventes',
      path: '/ventes',
      meta: { lang: 'fr-FR', title: 'Ventes', description: 'Ventes par mois' },
      components: [monthlySalesChart],
    },
  ],
} as const

/** One sale on the 10th of each of `months` months, from September 2025. */
const monthlySales = (months: number): string =>
  `INSERT INTO entries (title, day, amount)
   SELECT 'Vente ' || g, (DATE '2025-09-10' + (g || ' month')::interval)::date, 10 + g * 7
   FROM generate_series(0, ${String(months - 1)}) AS g`

/** The twelve month labels from September 2025, as a French axis spanning two years writes them. */
const MONTHS_FR = [
  'sept. 2025',
  'oct. 2025',
  'nov. 2025',
  'déc. 2025',
  'janv. 2026',
  'févr. 2026',
  'mars 2026',
  'avr. 2026',
  'mai 2026',
  'juin 2026',
  'juil. 2026',
  'août 2026',
]

interface TickBox {
  readonly text: string
  readonly left: number
  readonly right: number
}

/** The drawn category labels of the sales chart, left to right, with their boxes. */
const categoryTickBoxes = async (page: Page): Promise<readonly TickBox[]> => {
  const chart = page
    .locator('[data-component="chart"]')
    .filter({ has: page.getByRole('img', { name: 'Ventes mensuelles' }) })
  await expect(chart.locator('rect[data-bar-key]').first()).toBeVisible()
  const boxes = await chart.locator('.recharts-xAxis-tick-labels text').evaluateAll((texts) =>
    texts.map((text) => {
      const box = text.getBoundingClientRect()
      return { text: (text.textContent ?? '').trim(), left: box.left, right: box.right }
    })
  )
  return boxes.filter((box) => box.text !== '').toSorted((a, b) => a.left - b.left)
}

/** The pairs of neighbouring labels whose boxes overlap, named for a readable failure. */
const overlappingLabels = (boxes: readonly TickBox[]): readonly string[] =>
  boxes.slice(1).flatMap((box, index) => {
    const previous = boxes[index]
    return previous !== undefined && previous.right > box.left
      ? [`${previous.text} / ${box.text}`]
      : []
  })

/** The width of the sales chart's drawing, in CSS pixels. */
const salesChartWidth = async (page: Page): Promise<number> =>
  (await page.getByRole('img', { name: 'Ventes mensuelles' }).boundingBox())?.width ?? 0

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-002: labels that fit the chart', () => {
  test(
    'APP-PAGES-CHART-079: a narrow chart of twelve months draws only the month labels that fit, and a wide one draws all twelve',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: twelve months of sales, September 2025 to August 2026
      await startServerWithSchema(monthlySalesApp)
      await executeQuery([monthlySales(12)])

      // WHEN: the dashboard is read at 1280 px, the chart one of three columns
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/tableau')
      expect(await salesChartWidth(page)).toBeLessThan(450)

      // THEN: the labels it draws stand clear of each other.
      const narrow = await categoryTickBoxes(page)
      expect(overlappingLabels(narrow), JSON.stringify(narrow.map((b) => b.text))).toEqual([])

      // AND: the axis still names months — the first one among them — in order
      expect(narrow.length).toBeGreaterThanOrEqual(2)
      expect(narrow[0]?.text).toBe('sept. 2025')
      const drawn = narrow.map((box) => box.text)
      expect(drawn).toEqual(MONTHS_FR.filter((month) => drawn.includes(month)))

      // WHEN (control): the same chart is read alone on a wide screen
      await page.setViewportSize({ width: 1400, height: 900 })
      await page.goto('/ventes')
      expect(await salesChartWidth(page)).toBeGreaterThan(1100)

      // THEN: there is room for every month, and every month is named
      expect((await categoryTickBoxes(page)).map((box) => box.text)).toEqual(MONTHS_FR)
    }
  )

  test(
    'APP-PAGES-CHART-080: when the chart is resized, the month labels it draws follow the new width',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the twelve-month chart in the three-column dashboard, read on a
      // large screen
      await startServerWithSchema(monthlySalesApp)
      await executeQuery([monthlySales(12)])
      await page.setViewportSize({ width: 1920, height: 1000 })
      await page.goto('/tableau')
      const wide = await categoryTickBoxes(page)
      expect(overlappingLabels(wide), JSON.stringify(wide.map((b) => b.text))).toEqual([])

      // WHEN: the window narrows, and the chart with it
      const wideWidth = await salesChartWidth(page)
      await page.setViewportSize({ width: 1024, height: 800 })
      await expect.poll(() => salesChartWidth(page)).toBeLessThan(wideWidth)

      // THEN: the drawn labels are re-chosen for the narrower chart — still
      // clear of each other, and no more of them than the wider chart drew
      await expect.poll(async () => overlappingLabels(await categoryTickBoxes(page))).toEqual([])
      const narrow = await categoryTickBoxes(page)
      expect(narrow.length).toBeGreaterThanOrEqual(2)
      expect(narrow.length).toBeLessThanOrEqual(wide.length)

      // WHEN: the window widens again
      await page.setViewportSize({ width: 1920, height: 1000 })

      // THEN: the labels the wide chart drew come back
      await expect
        .poll(async () => (await categoryTickBoxes(page)).map((box) => box.text))
        .toEqual(wide.map((box) => box.text))
    }
  )

  test(
    'APP-PAGES-CHART-081: on a phone, a chart of six months draws no two month labels over each other',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: six months of sales, September 2025 to February 2026, so every
      // label carries its year
      await startServerWithSchema(monthlySalesApp)
      await executeQuery([monthlySales(6)])

      // WHEN: the sales page is read on a 375 px phone
      await page.setViewportSize({ width: 375, height: 800 })
      await page.goto('/ventes')

      // THEN: the labels it draws stand clear of each other.
      const boxes = await categoryTickBoxes(page)
      expect(overlappingLabels(boxes), JSON.stringify(boxes.map((b) => b.text))).toEqual([])
      expect(boxes.length).toBeGreaterThanOrEqual(2)
      expect(boxes[0]?.text).toBe('sept. 2025')
    }
  )
})
