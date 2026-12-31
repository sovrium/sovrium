/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for legend tooltip
 *
 * Source: src/presentation/islands/chart/chart-frame.tsx
 * Source: src/presentation/islands/chart/chart-canvas.tsx
 * Source: src/presentation/islands/parts/chart-primitives.tsx
 * Source: src/domain/models/app/pages/components/component-types/data/chart/legend.ts
 * Source: src/domain/models/app/pages/components/component-types/data/chart/tooltip.ts
 */

/**
 * The two boxes whose relative placement IS `legend.position`.
 *
 * `data-chart-legend` marks the `<ul>`. `data-chart-body` marks the measured interior the SVG draws
 * into — the element the legend is positioned RELATIVE TO. Without a hook on it there is nothing to
 * compare a legend against, and a "position" assertion could only restate that the legend exists.
 */
const chartBoxes = async (
  page: Page,
  chartIndex: number
): Promise<{
  readonly legend: { x: number; y: number; width: number; height: number }
  readonly body: { x: number; y: number; width: number; height: number }
}> => {
  const chart = page.locator('[data-component="chart"]').nth(chartIndex)
  const legend = chart.locator('[data-chart-legend]')
  const body = chart.locator('[data-chart-body]')
  await expect(legend).toBeVisible()
  await expect(body).toBeVisible()
  const legendBox = await legend.boundingBox()
  const bodyBox = await body.boundingBox()
  if (!legendBox || !bodyBox) throw new Error('legend or chart body has no layout box')
  return { legend: legendBox, body: bodyBox }
}

/** Do two 1-D intervals overlap by at least `min` pixels? */
const overlaps = (aStart: number, aLength: number, bStart: number, bLength: number): boolean =>
  Math.min(aStart + aLength, bStart + bLength) - Math.max(aStart, bStart) > 0

/**
 * The chart's hover callout — the shared `ChartTooltipContent` layer
 * (`src/presentation/islands/parts/chart-primitives.tsx`), which marks itself
 * `data-chart-tooltip` and carries `role="tooltip"`.
 *
 * Scoped to ONE chart by test id, so a sibling chart's callout can never satisfy
 * an assertion made about this one — which is what lets two charts differing in
 * exactly one declared option be read apart.
 */
const calloutOf = (page: Page, testId: string): Locator =>
  page.locator(`[data-testid="${testId}"] [data-chart-tooltip]`)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-004: legend tooltip', () => {
  const legendSchema = {
    name: 'chart-legend-test-app',
    tables: [
      {
        name: 'sales',
        fields: [
          { name: 'month', type: 'single-line-text' },
          { name: 'revenue', type: 'number' },
          { name: 'expenses', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'financial-report',
        path: '/reports/financial',
        components: [
          {
            type: 'chart',
            dataSource: { table: 'sales' },
            chartType: 'line',
            xAxis: { field: 'month' },
            series: [
              { field: 'revenue', label: 'Revenue' },
              { field: 'expenses', label: 'Expenses' },
            ],
            legend: { position: 'bottom', visible: true },
            tooltip: { format: '{label}: {value}' },
          },
        ],
      },
      {
        // A second page, so the regression can reach the two SIDE placements
        // without putting three legends on the page whose `Revenue` button
        // `-020` clicks by accessible name.
        id: '2',
        name: 'legend-sides',
        path: '/reports/legend-sides',
        components: [
          {
            type: 'chart',
            dataSource: { table: 'sales' },
            chartType: 'line',
            xAxis: { field: 'month' },
            series: [
              { field: 'revenue', label: 'Revenue' },
              { field: 'expenses', label: 'Expenses' },
            ],
            legend: { position: 'left' },
          },
          {
            type: 'chart',
            dataSource: { table: 'sales' },
            chartType: 'line',
            xAxis: { field: 'month' },
            series: [
              { field: 'revenue', label: 'Revenue' },
              { field: 'expenses', label: 'Expenses' },
            ],
            legend: { position: 'right' },
          },
        ],
      },
    ],
  } as const

  /**
   * One page, one chart per vertical `legend.position` value, so the three
   * placements are compared under identical data and identical width.
   */
  const stackedPositionsApp = {
    name: 'chart-legend-stacked-app',
    tables: [
      {
        name: 'sales',
        fields: [
          { name: 'month', type: 'single-line-text' },
          { name: 'revenue', type: 'number' },
          { name: 'expenses', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: 'stacked',
        name: 'stacked',
        path: '/reports/legend-stacked',
        components: [
          {
            type: 'chart',
            dataSource: { table: 'sales' },
            chartType: 'line',
            xAxis: { field: 'month' },
            series: [
              { field: 'revenue', label: 'Revenue' },
              { field: 'expenses', label: 'Expenses' },
            ],
            legend: { position: 'top' },
          },
          {
            type: 'chart',
            dataSource: { table: 'sales' },
            chartType: 'line',
            xAxis: { field: 'month' },
            series: [
              { field: 'revenue', label: 'Revenue' },
              { field: 'expenses', label: 'Expenses' },
            ],
            legend: { position: 'bottom' },
          },
          {
            type: 'chart',
            dataSource: { table: 'sales' },
            chartType: 'line',
            xAxis: { field: 'month' },
            series: [
              { field: 'revenue', label: 'Revenue' },
              { field: 'expenses', label: 'Expenses' },
            ],
            legend: { position: 'none' },
          },
        ],
      },
    ],
  } as const

  const SALES_ROWS = [
    "INSERT INTO sales (month, revenue, expenses) VALUES ('Jan', 10000, 5000)",
    "INSERT INTO sales (month, revenue, expenses) VALUES ('Feb', 12000, 6000)",
  ]

  /**
   * A chart declaring one horizontal `legend.position`, on a page of its own so
   * a side legend is measured against the full page width rather than against a
   * sibling's column.
   */
  const sideLegendApp = (position: 'left' | 'right') =>
    ({
      name: `chart-legend-${position}-app`,
      tables: [
        {
          name: 'sales',
          fields: [
            { name: 'month', type: 'single-line-text' },
            { name: 'revenue', type: 'number' },
            { name: 'expenses', type: 'number' },
          ],
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        },
      ],
      pages: [
        {
          id: 'side',
          name: 'side',
          path: '/reports/legend-side',
          components: [
            {
              type: 'chart',
              dataSource: { table: 'sales' },
              chartType: 'line',
              xAxis: { field: 'month' },
              series: [
                { field: 'revenue', label: 'Revenue' },
                { field: 'expenses', label: 'Expenses' },
              ],
              legend: { position },
            },
          ],
        },
      ],
    }) as const

  test(
    'APP-PAGES-CHART-017: legend.position top and bottom place the legend above and below the plot, and none removes it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: three charts over one dataset, differing only in `legend.position`
      await startServerWithSchema(stackedPositionsApp)
      await executeQuery(SALES_ROWS)

      // WHEN: user navigates to the report
      await page.goto('/reports/legend-stacked')

      // THEN: `top` puts the whole legend above the plot area.
      //
      // A test that only asserted a VISIBLE legend would pass on all five values and could not
      // report on any of them, so the claim is the placement itself.
      const top = await chartBoxes(page, 0)
      expect(
        top.legend.y + top.legend.height,
        'position: top — the legend does not sit above the plot area'
      ).toBeLessThanOrEqual(top.body.y + 1)
      expect(
        overlaps(top.legend.x, top.legend.width, top.body.x, top.body.width),
        'position: top — the legend is not stacked over the plot area'
      ).toBe(true)

      // AND: `bottom` puts the whole legend below it.
      const bottom = await chartBoxes(page, 1)
      expect(
        bottom.legend.y,
        'position: bottom — the legend is still rendered above the plot area'
      ).toBeGreaterThanOrEqual(bottom.body.y + bottom.body.height - 1)

      // AND: `none` renders no legend at all — the control that keeps the two
      // placement assertions from passing on a chart that simply always draws
      // its legend in one place.
      await expect(
        page.locator('[data-component="chart"]').nth(2).locator('[data-chart-legend]')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CHART-031: legend.position left places the legend beside the plot, on its left',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart declaring a left-hand legend
      await startServerWithSchema(sideLegendApp('left'))
      await executeQuery(SALES_ROWS)

      // WHEN: the chart renders
      await page.goto('/reports/legend-side')
      const { legend, body } = await chartBoxes(page, 0)

      // THEN: the legend ends before the plot area begins.
      expect(
        legend.x + legend.width,
        'position: left — the legend is not beside the plot area'
      ).toBeLessThanOrEqual(body.x + 1)

      // AND: the two share a horizontal band. Without this, a legend stacked
      // above and merely narrower than the body would satisfy the clause above.
      expect(
        overlaps(legend.y, legend.height, body.y, body.height),
        'position: left — the legend is stacked above the plot rather than beside it'
      ).toBe(true)
    }
  )

  test(
    'APP-PAGES-CHART-032: legend.position right places the legend beside the plot, on its right',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart declaring a right-hand legend
      await startServerWithSchema(sideLegendApp('right'))
      await executeQuery(SALES_ROWS)

      // WHEN: the chart renders
      await page.goto('/reports/legend-side')
      const { legend, body } = await chartBoxes(page, 0)

      // THEN: the legend begins after the plot area ends
      expect(
        legend.x,
        'position: right — the legend is not beside the plot area'
      ).toBeGreaterThanOrEqual(body.x + body.width - 1)

      // AND: the two share a horizontal band
      expect(
        overlaps(legend.y, legend.height, body.y, body.height),
        'position: right — the legend is stacked above the plot rather than beside it'
      ).toBe(true)
    }
  )

  test(
    'APP-PAGES-CHART-018: tooltip displays field values on data point hover',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a line chart with seeded data points
      await startServerWithSchema(legendSchema)
      await executeQuery([
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Jan', 10000, 5000)",
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Feb', 12000, 6000)",
      ])

      // WHEN: user hovers over a data point on the chart
      await page.goto('/reports/financial')
      // Hover over the chart area where data points exist (the chart draws circles or line paths)
      const chartArea = page.locator(
        '[data-component="chart"] svg circle, [data-component="chart"] svg path'
      )
      await chartArea.first().hover()

      // THEN: a tooltip wrapper becomes visible with data values
      const tooltip = page.getByRole('tooltip')
      await expect(tooltip).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CHART-019: tooltip.format customizes tooltip text template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with tooltip format "{label}: {value}" and seeded data
      await startServerWithSchema(legendSchema)
      await executeQuery([
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Jan', 10000, 5000)",
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Feb', 12000, 6000)",
      ])

      // WHEN: the user hovers over a data point
      await page.goto('/reports/financial')
      const chartArea = page.locator(
        '[data-component="chart"] svg circle, [data-component="chart"] svg path'
      )
      await chartArea.first().hover()

      // THEN: the tooltip shows formatted text matching the "{label}: {value}" template
      const tooltip = page.getByRole('tooltip')
      await expect(tooltip).toBeVisible()
      await expect(tooltip).toContainText(':')
    }
  )

  test(
    'APP-PAGES-CHART-020: should toggle series visibility when clicking legend item',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with multiple series, interactive legend, and seeded data
      await startServerWithSchema(legendSchema)
      await executeQuery([
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Jan', 10000, 5000)",
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Feb', 12000, 6000)",
      ])

      // WHEN: clicking on the "Revenue" legend item
      await page.goto('/reports/financial')
      // Wait for the data-bound chart island to hydrate and render its series
      // paths before counting (the legend button only exists post-hydration).
      const revenueLegend = page.getByRole('button', { name: 'Revenue' })
      await expect(revenueLegend).toBeVisible()
      const seriesPaths = page.locator('[data-component="chart"] svg path')
      const pathsBefore = await seriesPaths.count()
      await revenueLegend.click()

      // THEN: the Revenue series is hidden, reducing the number of rendered paths
      const pathsAfter = await seriesPaths.count()
      expect(pathsAfter).toBeLessThan(pathsBefore)
    }
  )

  // A legend toggle clears the 24px floor of WCAG 2.2 SC 2.5.8 (DEC-1689). A target is the
  // control's own box: a layer drawn around it would add scroll overflow to the frame it sits in.
  test(
    'APP-PAGES-CHART-087: each legend toggle is a target at least 24px tall and wide in its own box, and the legend adds no scroll to the chart',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a two-series chart whose legend toggles its series, on a laptop
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema(legendSchema)
      await executeQuery([
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Jan', 10000, 5000)",
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Feb', 12000, 6000)",
      ])

      // WHEN: the reader opens the report
      await page.goto('/reports/financial')
      const chart = page.locator('[data-component="chart"]').first()
      const legend = chart.locator('[data-chart-legend]')
      await expect(legend.getByRole('button', { name: 'Revenue' })).toBeVisible()

      // THEN: each toggle's own box is at least 24 × 24px
      for (const name of ['Revenue', 'Expenses']) {
        const box = await legend.getByRole('button', { name }).boundingBox()
        expect
          .soft(Math.round(box?.height ?? 0), `${name} is under 24px tall`)
          .toBeGreaterThanOrEqual(24)
        expect
          .soft(Math.round(box?.width ?? 0), `${name} is under 24px wide`)
          .toBeGreaterThanOrEqual(24)
      }

      // AND: neither the legend nor the chart around it scrolls for it
      const overflow = await chart.evaluate((root) =>
        [root, ...Array.from(root.querySelectorAll('[data-chart-legend]'))].map((box) =>
          Math.max(box.scrollHeight - box.clientHeight, box.scrollWidth - box.clientWidth)
        )
      )
      expect(
        overflow.filter((extra) => extra > 0),
        'a box scrolls around the legend'
      ).toEqual([])
    }
  )

  test(
    'APP-PAGES-CHART-LEGEND-REGRESSION: user can complete full legend tooltip workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: consolidated configuration from all @spec tests
      await startServerWithSchema(legendSchema)
      await executeQuery([
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Jan', 10000, 5000)",
        "INSERT INTO sales (month, revenue, expenses) VALUES ('Feb', 12000, 6000)",
      ])
      await page.goto('/reports/financial')

      await test.step('APP-PAGES-CHART-017: legend.position top and bottom place the legend above and below the plot, and none removes it', async () => {
        await expect(page.getByText('Revenue')).toBeVisible()
        await expect(page.getByText('Expenses')).toBeVisible()
        // The fixture declares `bottom`, so this is the half the shared config
        // can carry: the legend is under the plot area, not over it.
        const { legend, body } = await chartBoxes(page, 0)
        expect(legend.y).toBeGreaterThanOrEqual(body.y + body.height - 1)
      })

      await test.step('APP-PAGES-CHART-018: tooltip displays field values on data point hover', async () => {
        const chartArea = page.locator(
          '[data-component="chart"] svg circle, [data-component="chart"] svg path'
        )
        await chartArea.first().hover()
        const tooltip = page.getByRole('tooltip')
        await expect(tooltip).toBeVisible()
      })

      await test.step('APP-PAGES-CHART-019: tooltip.format customizes tooltip text template', async () => {
        const tooltip = page.getByRole('tooltip')
        await expect(tooltip).toContainText(':')
      })

      await test.step('APP-PAGES-CHART-020: should toggle series visibility when clicking legend item', async () => {
        const seriesPaths = page.locator('[data-component="chart"] svg path')
        const pathsBefore = await seriesPaths.count()
        await page.getByRole('button', { name: 'Revenue' }).click()
        const pathsAfter = await seriesPaths.count()
        expect(pathsAfter).toBeLessThan(pathsBefore)
      })

      await test.step('APP-PAGES-CHART-087: each legend toggle is a 24px target in its own box, and the legend adds no scroll', async () => {
        const chart = page.locator('[data-component="chart"]').first()
        const legend = chart.locator('[data-chart-legend]')
        for (const name of ['Revenue', 'Expenses']) {
          const box = await legend.getByRole('button', { name }).boundingBox()
          expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(24)
          expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(24)
        }
        const overflow = await chart.evaluate((root) =>
          [root, ...Array.from(root.querySelectorAll('[data-chart-legend]'))].map((box) =>
            Math.max(box.scrollHeight - box.clientHeight, box.scrollWidth - box.clientWidth)
          )
        )
        expect(overflow.filter((extra) => extra > 0)).toEqual([])
      })

      await test.step('APP-PAGES-CHART-031: legend.position left places the legend beside the plot, on its left', async () => {
        await page.goto('/reports/legend-sides')
        const { legend, body } = await chartBoxes(page, 0)
        expect(legend.x + legend.width).toBeLessThanOrEqual(body.x + 1)
        expect(overlaps(legend.y, legend.height, body.y, body.height)).toBe(true)
      })

      await test.step('APP-PAGES-CHART-032: legend.position right places the legend beside the plot, on its right', async () => {
        const { legend, body } = await chartBoxes(page, 1)
        expect(legend.x).toBeGreaterThanOrEqual(body.x + body.width - 1)
        expect(overlaps(legend.y, legend.height, body.y, body.height)).toBe(true)
      })

      {
        await test.step('APP-PAGES-CHART-LEGEND-REGRESSION-2: an author reads an aggregate-bound chart through its declared tooltip', async () => {
          // GIVEN: the two aggregate-bound charts, identical but for `tooltip`
          await startServerWithSchema(aggregateTooltipApp, { freshDatabase: true })
          await executeQuery([...AGGREGATE_ROWS])
          await page.goto('/reports/aggregate-tooltip')
          await waitForIslandReady(page, '[data-testid="chart-tooltip-declared"]')
          await waitForIslandReady(page, '[data-testid="chart-tooltip-absent"]')
        })

        await test.step('APP-PAGES-CHART-TOOLTIP-001: a chart bound through chartAggregate renders its tooltip.format callout on bar hover', async () => {
          await expect(
            page.locator('[data-testid="chart-tooltip-declared"] rect[data-bar-key]')
          ).toHaveCount(2)
          await page
            .locator('[data-testid="chart-tooltip-declared"] rect[data-bar-key="Electronics"]')
            .hover()
          await expect(calloutOf(page, 'chart-tooltip-declared')).toHaveText(
            'Electronics totals 800 EUR'
          )
        })

        await test.step('APP-PAGES-CHART-TOOLTIP-002: an aggregate-bound chart declaring no tooltip draws no callout on hover', async () => {
          await page
            .locator('[data-testid="chart-tooltip-absent"] rect[data-bar-key="Clothing"]')
            .hover()
          await expect(calloutOf(page, 'chart-tooltip-absent')).toHaveCount(0)
        })
      }

      {
        // ── Story: APP-PAGES-CHART-LEGEND-REGRESSION-3 (-060..-063)
        await test.step('APP-PAGES-CHART-LEGEND-REGRESSION-3: a sales director reads regional revenue and plan seats through callouts named in full — APP-PAGES-CHART-060: a line indicator is drawn', async () => {
          await startServerWithSchema(
            regionalRevenueApp({ indicator: 'line', labelKey: 'region_name' }),
            { freshDatabase: true }
          )
          await executeQuery(REGION_ROWS)
          await page.goto('/reports/regions')
          const callout = await hoverFirstMark(page)
          await expect(callout.locator('[data-indicator]').first()).toHaveAttribute(
            'data-indicator',
            'line'
          )
        })

        await test.step('APP-PAGES-CHART-062: the heading is the region name', async () => {
          const callout = page.locator('[data-component="chart"] [data-chart-tooltip]')
          await expect(callout).toContainText('Île-de-France')
          await expect(callout).not.toContainText('IDF')
        })

        await test.step('APP-PAGES-CHART-061: a callout without heading or indicator', async () => {
          await startServerWithSchema(
            regionalRevenueApp({ hideLabel: true, hideIndicator: true }),
            {
              freshDatabase: true,
            }
          )
          await executeQuery(REGION_ROWS)
          await page.goto('/reports/regions')
          const callout = await hoverFirstMark(page)
          await expect(callout).toContainText('Revenue')
          await expect(callout.locator('[data-indicator]')).toHaveCount(0)
          await expect(callout).not.toContainText('IDF')
        })

        await test.step('APP-PAGES-CHART-063: the plans are named in the legend', async () => {
          await startServerWithSchema(planSeatsApp, { freshDatabase: true })
          await executeQuery(PLAN_ROWS)
          await page.goto('/reports/plans')
          const legend = page.locator('[data-component="chart"] [data-chart-legend]')
          await expect(legend).toContainText('Team plan')
          await expect(legend).not.toContainText(/\bsolo\b|\bteam\b/)
        })
      }

      {
        // ── Story: APP-PAGES-CHART-LEGEND-REGRESSION-4 (-064, -065)
        await test.step('APP-PAGES-CHART-LEGEND-REGRESSION-4: an analyst reads browser share and regional revenue through the callouts of round charts — APP-PAGES-CHART-064: a pie and a donut read the hovered slice through tooltip.format', async () => {
          await startServerWithSchema(browserShareApp, { freshDatabase: true })
          await executeQuery(BROWSER_ROWS)
          await page.goto('/reports/browsers')
          await waitForIslandReady(page, '[data-testid="share-pie"]')
          await waitForIslandReady(page, '[data-testid="share-donut"]')
          await page.locator('[data-testid="share-pie"] path[data-arc-key="Chrome"]').hover()
          await expect(calloutOf(page, 'share-pie')).toHaveText('Chrome: 42')
          await page.locator('[data-testid="share-donut"] path[data-arc-key="Safari"]').hover()
          await expect(calloutOf(page, 'share-donut')).toHaveText('Safari: 31')
        })

        await test.step('APP-PAGES-CHART-065: a radar and a radial chart declaring a tooltip draw the callout, and none without one', async () => {
          await startServerWithSchema(polarTooltipApp, { freshDatabase: true })
          await executeQuery(POLAR_REGION_ROWS)
          await page.goto('/reports/polar')
          await hoverPolarCategory(page, 'radar-declared', 'North', 0.5)
          await expect(calloutOf(page, 'radar-declared')).toContainText('North')
          await expect(calloutOf(page, 'radar-declared')).toContainText(REVENUE_42K)
          await hoverPolarCategory(page, 'radial-declared', 'North', 1)
          await expect(calloutOf(page, 'radial-declared')).toContainText('North')
          await expect(calloutOf(page, 'radial-declared')).toContainText(REVENUE_42K)
          await hoverPolarCategory(page, 'radar-absent', 'North', 0.5)
          await expect(calloutOf(page, 'radar-absent')).toHaveCount(0)
          await hoverPolarCategory(page, 'radial-absent', 'North', 1)
          await expect(calloutOf(page, 'radial-absent')).toHaveCount(0)
        })
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  // ───────────────────────────────────────────────────────────────────────────
  // `tooltip` on an AGGREGATE-bound chart
  //
  // `-018`/`-019` above both bind their chart through a `series[]` array, which routes to
  // `MultiLineChart`. An author who binds through `chartAggregate` instead reaches
  // `BarChartCanvas`, another canvas, which reads `tooltip.format` too.
  //
  // The US-004 configuration example declares `tooltip.format` beside a `chartAggregate` on a `bar`
  // chart, and `sovrium validate` accepts it. These two criteria hold the engine to it.
  // ───────────────────────────────────────────────────────────────────────────

  /** Electronics sums to 800, Clothing to 200 — two categories, three rows. */
  const AGGREGATE_ROWS = [
    "INSERT INTO orders (category, amount) VALUES ('Electronics', 500)",
    "INSERT INTO orders (category, amount) VALUES ('Electronics', 300)",
    "INSERT INTO orders (category, amount) VALUES ('Clothing', 200)",
  ]

  /**
   * Two bar charts over the SAME rows and the SAME `chartAggregate`, differing
   * in one declared option: the first carries `tooltip`, the second carries
   * none. Neither declares `series`, so both reach the single-series bar canvas.
   *
   * The template is deliberately unlike the engine's own `label: value`
   * fallback and unlike any axis tick, so a callout carrying it proves the
   * author's template was read and interpolated — not merely that some callout
   * exists.
   */
  const aggregateTooltipApp = {
    name: 'chart-aggregate-tooltip-app',
    tables: [
      {
        name: 'orders',
        fields: [
          { name: 'category', type: 'single-line-text' },
          { name: 'amount', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: 'aggregate-tooltip',
        name: 'aggregate-tooltip',
        path: '/reports/aggregate-tooltip',
        components: [
          {
            type: 'chart',
            props: { 'data-testid': 'chart-tooltip-declared' },
            dataSource: { table: 'orders' },
            chartType: 'bar',
            xAxis: { field: 'category' },
            chartAggregate: { function: 'sum', field: 'amount', groupBy: 'category' },
            tooltip: { format: '{label} totals {value} EUR' },
          },
          {
            type: 'chart',
            props: { 'data-testid': 'chart-tooltip-absent' },
            dataSource: { table: 'orders' },
            chartType: 'bar',
            xAxis: { field: 'category' },
            chartAggregate: { function: 'sum', field: 'amount', groupBy: 'category' },
          },
          {
            // The locator's positive control: a chart bound the OTHER way, over the same rows and
            // declaring the same template. It proves the callout locator matches something in this
            // engine — without which the two absences above could be a mis-spelled selector rather
            // than a missing layer.
            type: 'chart',
            props: { 'data-testid': 'chart-series-bound' },
            dataSource: { table: 'orders' },
            chartType: 'line',
            xAxis: { field: 'category' },
            series: [{ field: 'amount', label: 'Amount' }],
            tooltip: { format: '{label} totals {value} EUR' },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-CHART-TOOLTIP-001: a chart bound through chartAggregate renders its tooltip.format callout on bar hover',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a bar chart bound through `chartAggregate` — NOT through a
      // `series[]` array — declaring a tooltip template of its own
      await startServerWithSchema(aggregateTooltipApp)
      await executeQuery([...AGGREGATE_ROWS])
      await page.goto('/reports/aggregate-tooltip')
      await waitForIslandReady(page, '[data-testid="chart-tooltip-declared"]')

      // AND (control): the aggregate reduced the three rows to two addressable
      // bars. Without this the hover below could fail because the rows never
      // arrived, and a missing callout would be indistinguishable from a
      // missing chart.
      const bars = page.locator('[data-testid="chart-tooltip-declared"] rect[data-bar-key]')
      await expect(bars).toHaveCount(2)

      // AND (control): the SERIES-bound chart on the same page, declaring the same template over
      // the same rows, draws a callout the locator below matches and interpolates the template into
      // it. This is the clause that makes a failure below about this binding rather than about the
      // selector.
      await waitForIslandReady(page, '[data-testid="chart-series-bound"]')
      await page.locator('[data-testid="chart-series-bound"] svg circle').first().hover()
      await expect(calloutOf(page, 'chart-series-bound')).toHaveText(/^Amount totals \d+ EUR$/)

      // WHEN: the user hovers the bar drawn for `Electronics` (500 + 300)
      await page
        .locator('[data-testid="chart-tooltip-declared"] rect[data-bar-key="Electronics"]')
        .hover()

      // THEN: a callout appears over that chart carrying the author's template, interpolated — the
      // hovered category in `{label}` and its aggregated total in `{value}`.
      const callout = calloutOf(page, 'chart-tooltip-declared')
      await expect(
        callout,
        'hovering a bar on an aggregate-bound chart drew no tooltip callout'
      ).toBeVisible()
      await expect(callout).toHaveText('Electronics totals 800 EUR')
    }
  )

  test(
    'APP-PAGES-CHART-TOOLTIP-002: an aggregate-bound chart declaring no tooltip draws no callout on hover',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the two aggregate-bound charts, identical but for `tooltip`
      await startServerWithSchema(aggregateTooltipApp)
      await executeQuery([...AGGREGATE_ROWS])
      await page.goto('/reports/aggregate-tooltip')
      await waitForIslandReady(page, '[data-testid="chart-tooltip-declared"]')
      await waitForIslandReady(page, '[data-testid="chart-tooltip-absent"]')

      // WHEN: the user hovers the `Clothing` bar on the chart that DOES declare
      // a tooltip
      await page
        .locator('[data-testid="chart-tooltip-declared"] rect[data-bar-key="Clothing"]')
        .hover()

      // THEN (control): that chart shows its callout. This clause is what keeps
      // the absence below from passing vacuously — an engine that draws no
      // callout anywhere satisfies a bare `toHaveCount(0)`, and only a positive
      // on the neighbouring chart separates "the declared option drives it"
      // from "nothing does".
      await expect(calloutOf(page, 'chart-tooltip-declared')).toHaveText('Clothing totals 200 EUR')

      // WHEN: the user hovers the matching bar on the chart declaring NO tooltip
      await page
        .locator('[data-testid="chart-tooltip-absent"] rect[data-bar-key="Clothing"]')
        .hover()

      // THEN: no callout is drawn over it — a hover callout is what declaring
      // `tooltip` buys, not something every chart shows by default.
      await expect(calloutOf(page, 'chart-tooltip-absent')).toHaveCount(0)
    }
  )
})

// ── Tooltip indicator, hiding, and name keys
//
// `tooltip` takes `indicator: dot | line | dashed` (default `dot`), `hideLabel`, `hideIndicator`,
// `nameKey` and `labelKey`, and `legend` takes `nameKey` (Reference: shadcn/ui Chart —
// ChartTooltipContent and ChartLegendContent). The callout is `[data-chart-tooltip]`; each of its
// rows carries one indicator, `[data-indicator]`, whose value is the indicator drawn.

/** Revenue by region, keyed by a short code and carrying the region's full name. */
const regionalRevenueApp = (tooltip: Record<string, unknown>) => ({
  name: 'chart-tooltip-p5-app',
  tables: [
    {
      name: 'regional_revenue',
      fields: [
        { name: 'region_code', type: 'single-line-text' as const },
        { name: 'region_name', type: 'single-line-text' as const },
        { name: 'revenue', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      id: '1',
      name: 'regions',
      path: '/reports/regions',
      meta: { lang: 'en-US', title: 'Regions', description: 'Revenue by region' },
      components: [
        {
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'regional_revenue' },
          xAxis: { field: 'region_code' },
          series: [{ field: 'revenue', label: 'Revenue' }],
          tooltip,
        },
      ],
    },
  ],
})

const REGION_ROWS = [
  "INSERT INTO regional_revenue (region_code, region_name, revenue) VALUES ('IDF', 'Île-de-France', 48000)",
  "INSERT INTO regional_revenue (region_code, region_name, revenue) VALUES ('ARA', 'Auvergne-Rhône-Alpes', 31000)",
]

/** Seats sold per plan, keyed by a plan code and carrying the plan's display name. */
const planSeatsApp = {
  name: 'chart-legend-p5-app',
  tables: [
    {
      name: 'plan_seats',
      fields: [
        { name: 'plan_code', type: 'single-line-text' as const },
        { name: 'plan_name', type: 'single-line-text' as const },
        { name: 'seats', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      id: '1',
      name: 'plans',
      path: '/reports/plans',
      meta: { lang: 'en-US', title: 'Plans', description: 'Seats per plan' },
      components: [
        {
          type: 'chart',
          chartType: 'pie',
          dataSource: { table: 'plan_seats' },
          xAxis: { field: 'plan_code' },
          yAxis: { field: 'seats' },
          legend: { position: 'bottom', visible: true, nameKey: 'plan_name' },
          tooltip: { nameKey: 'plan_name' },
        },
      ],
    },
  ],
}

const PLAN_ROWS = [
  "INSERT INTO plan_seats (plan_code, plan_name, seats) VALUES ('solo', 'Solo plan', 140)",
  "INSERT INTO plan_seats (plan_code, plan_name, seats) VALUES ('team', 'Team plan', 320)",
]

/** Hover the first drawn mark and return the callout it opens. */
const hoverFirstMark = async (page: Page): Promise<Locator> => {
  await waitForIslandReady(page, '[data-island="chart"]')
  await page
    .locator(
      '[data-component="chart"] rect[data-bar-key], [data-component="chart"] path[data-arc-key]'
    )
    .first()
    .hover()
  const callout = page.locator('[data-component="chart"] [data-chart-tooltip]')
  await expect(callout).toBeVisible()
  return callout
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-004: tooltip indicator, hiding and name keys', () => {
  test(
    'APP-PAGES-CHART-060: tooltip indicator draws a dot by default, and a line or a dashed mark when asked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      for (const [indicator, expected] of [
        [undefined, 'dot'],
        ['line', 'line'],
        ['dashed', 'dashed'],
      ] as const) {
        // GIVEN: The regional revenue chart, with or without an indicator
        await startServerWithSchema(regionalRevenueApp(indicator ? { indicator } : {}))
        await executeQuery(REGION_ROWS)

        // WHEN: The reader hovers a bar
        await page.goto('/reports/regions')
        const callout = await hoverFirstMark(page)

        // THEN: The row's indicator is the one asked for
        const mark = callout.locator('[data-indicator]').first()
        await expect(mark).toHaveAttribute('data-indicator', expected)

        // AND: A dot is as wide as it is tall, a line is taller than it is wide
        const box = await mark.boundingBox()
        expect(box).not.toBeNull()
        if (!box) return
        if (expected === 'dot') expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1)
        if (expected === 'line') expect(box.height).toBeGreaterThan(box.width)
      }
    }
  )

  test(
    'APP-PAGES-CHART-061: hideLabel drops the callout heading and hideIndicator drops the indicator, while the value stays',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: The regional chart with both parts of the callout hidden
      await startServerWithSchema(regionalRevenueApp({ hideLabel: true, hideIndicator: true }))
      await executeQuery(REGION_ROWS)

      // WHEN: The reader hovers a bar
      await page.goto('/reports/regions')
      const callout = await hoverFirstMark(page)

      // THEN: The callout still reads the series and its value …
      await expect(callout).toContainText('Revenue')
      await expect(callout).toContainText(/48[,\s.]?000/)

      // … with no heading naming the region and no indicator
      await expect(callout).not.toContainText('IDF')
      await expect(callout.locator('[data-indicator]')).toHaveCount(0)

      // AND — THE CONTROL: the same chart without the switches shows both
      await startServerWithSchema(regionalRevenueApp({}))
      await executeQuery(REGION_ROWS)
      await page.goto('/reports/regions')
      const full = await hoverFirstMark(page)
      await expect(full).toContainText('IDF')
      await expect(full.locator('[data-indicator]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-CHART-062: tooltip labelKey takes the callout heading from a named field of the row instead of the axis value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Bars keyed by region code, whose callout is headed by the region's name
      await startServerWithSchema(regionalRevenueApp({ labelKey: 'region_name' }))
      await executeQuery(REGION_ROWS)

      // WHEN: The reader hovers the Île-de-France bar
      await page.goto('/reports/regions')
      const callout = await hoverFirstMark(page)

      // THEN: The heading is the region's name, not its code
      await expect(callout).toContainText('Île-de-France')
      await expect(callout).not.toContainText('IDF')
    }
  )

  test(
    'APP-PAGES-CHART-063: nameKey names each slice from a named field of the row, in the tooltip and in the legend',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Seats per plan keyed by a plan code, named by the plan's display name
      await startServerWithSchema(planSeatsApp)
      await executeQuery(PLAN_ROWS)

      // WHEN: The plans report is rendered
      await page.goto('/reports/plans')
      const legend = page.locator('[data-component="chart"] [data-chart-legend]')

      // THEN: The legend lists the plans by name, not by code
      await expect(legend).toContainText('Solo plan')
      await expect(legend).toContainText('Team plan')
      await expect(legend).not.toContainText(/\bsolo\b|\bteam\b/)

      // WHEN: The reader hovers a slice
      const callout = await hoverFirstMark(page)

      // THEN: The callout names the plan the same way
      await expect(callout).toContainText(/Solo plan|Team plan/)
      await expect(callout).not.toContainText(/\bsolo\b|\bteam\b/)
    }
  )
})

// ── Tooltip on the round charts: pie, donut, radar and radial
//
// Every cartesian mark draws its declared `tooltip` through the shared callout and reads
// `tooltip.format`. The two criteria below hold the round charts to the same contract: the declared
// option is what buys the callout, and its template is what the callout reads.

/** Browser share of a site's visits, in percent. */
const browserShareApp = {
  name: 'chart-round-tooltip-app',
  tables: [
    {
      name: 'browser_share',
      fields: [
        { name: 'browser', type: 'single-line-text' as const },
        { name: 'share', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      id: '1',
      name: 'browsers',
      path: '/reports/browsers',
      meta: { lang: 'en-US', title: 'Browsers', description: 'Visits by browser' },
      components: [
        {
          type: 'chart',
          props: { 'data-testid': 'share-pie' },
          chartType: 'pie',
          dataSource: { table: 'browser_share' },
          xAxis: { field: 'browser' },
          yAxis: { field: 'share' },
          tooltip: { format: '{label}: {value}' },
        },
        {
          type: 'chart',
          props: { 'data-testid': 'share-donut' },
          chartType: 'donut',
          dataSource: { table: 'browser_share' },
          xAxis: { field: 'browser' },
          yAxis: { field: 'share' },
          tooltip: { format: '{label}: {value}' },
        },
      ],
    },
  ],
}

const BROWSER_ROWS = [
  "INSERT INTO browser_share (browser, share) VALUES ('Chrome', 42)",
  "INSERT INTO browser_share (browser, share) VALUES ('Safari', 31)",
  "INSERT INTO browser_share (browser, share) VALUES ('Firefox', 17)",
  "INSERT INTO browser_share (browser, share) VALUES ('Edge', 10)",
]

/** A polar chart of regional revenue, with or without a declared tooltip. */
const polarChart = (testId: string, chartType: 'radar' | 'radial', declared: boolean) => ({
  type: 'chart' as const,
  props: { 'data-testid': testId },
  chartType,
  dataSource: { table: 'regional_sales' },
  xAxis: { field: 'region' },
  yAxis: { field: 'revenue' },
  // Declaring the option, every setting at its default, is what buys a callout.
  ...(declared ? { tooltip: {} } : {}),
})

/** Four regions of revenue, drawn as a radar and as a radial chart, each with and without a tooltip. */
const polarTooltipApp = {
  name: 'chart-polar-tooltip-app',
  tables: [
    {
      name: 'regional_sales',
      fields: [
        { name: 'region', type: 'single-line-text' as const },
        { name: 'revenue', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      id: '1',
      name: 'polar',
      path: '/reports/polar',
      meta: { lang: 'en-US', title: 'Regions', description: 'Revenue by region' },
      components: [
        polarChart('radar-declared', 'radar', true),
        polarChart('radial-declared', 'radial', true),
        polarChart('radar-absent', 'radar', false),
        polarChart('radial-absent', 'radial', false),
      ],
    },
  ],
}

const POLAR_REGION_ROWS = [
  "INSERT INTO regional_sales (region, revenue) VALUES ('North', 42000)",
  "INSERT INTO regional_sales (region, revenue) VALUES ('South', 31000)",
  "INSERT INTO regional_sales (region, revenue) VALUES ('East', 27000)",
  "INSERT INTO regional_sales (region, revenue) VALUES ('West', 38000)",
]

/** North's revenue, in whatever grouping the callout's number format uses. */
const REVENUE_42K = /42[\s,.\u202f\u00a0]?000/

/**
 * Hover one category of a polar chart, located by the label that names it.
 *
 * A polar chart picks the hovered category from the pointer's POSITION, not
 * from the element under it: a radar by the pointer's angle from the centre,
 * a radial chart by its distance from the centre. So the pointer is placed on
 * the line from the chart's centre to the category's own label, at `fraction`
 * of the way out:
 *
 * - radar, `0.5`: the spoke's name sits just outside the outer ring, so
 *   halfway along its spoke is inside the plot and on that spoke's angle,
 *   whatever order the categories were drawn in;
 * - radial, `1`: the arc's name is drawn inside the arc itself, at its start,
 *   so the label's own centre is on that category's ring.
 *
 * Both read the label, never a library's markup, and neither depends on the
 * row order the chart received.
 */
const hoverPolarCategory = async (
  page: Page,
  testId: string,
  category: string,
  fraction: number
): Promise<void> => {
  await waitForIslandReady(page, `[data-testid="${testId}"]`)
  const surface = page.locator(`[data-testid="${testId}"] [data-slot="chart"] svg`).first()
  const label = surface
    .locator('text')
    .filter({ hasText: new RegExp(`^${category}$`) })
    .first()
  await surface.scrollIntoViewIfNeeded()
  const surfaceBox = await surface.boundingBox()
  const labelBox = await label.boundingBox()
  if (!surfaceBox || !labelBox)
    throw new Error(`${testId}: the chart or its ${category} label has no layout box`)
  const centre = { x: surfaceBox.x + surfaceBox.width / 2, y: surfaceBox.y + surfaceBox.height / 2 }
  const tip = { x: labelBox.x + labelBox.width / 2, y: labelBox.y + labelBox.height / 2 }
  // Leave the chart first, so a callout still open from a previous hover cannot answer for this one.
  await page.mouse.move(0, 0)
  await page.mouse.move(
    centre.x + (tip.x - centre.x) * fraction,
    centre.y + (tip.y - centre.y) * fraction,
    { steps: 4 }
  )
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-004: tooltip on pie, donut, radar and radial charts', () => {
  test(
    'APP-PAGES-CHART-064: a pie and a donut chart read the hovered slice through tooltip.format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a site's visits by browser, drawn as a pie and as a donut, both
      // declaring the template `{label}: {value}`
      await startServerWithSchema(browserShareApp)
      await executeQuery(BROWSER_ROWS)
      await page.goto('/reports/browsers')
      await waitForIslandReady(page, '[data-testid="share-pie"]')
      await waitForIslandReady(page, '[data-testid="share-donut"]')

      // WHEN: the reader hovers the Chrome slice of the pie
      await page.locator('[data-testid="share-pie"] path[data-arc-key="Chrome"]').hover()

      // THEN: the callout reads the slice through the author's template, and nothing else.
      await expect(calloutOf(page, 'share-pie')).toBeVisible()
      await expect(calloutOf(page, 'share-pie')).toHaveText('Chrome: 42')

      // WHEN: the reader hovers the Safari slice of the donut
      await page.locator('[data-testid="share-donut"] path[data-arc-key="Safari"]').hover()

      // THEN: the donut reads it the same way — the hole changes the shape, not the callout
      await expect(calloutOf(page, 'share-donut')).toHaveText('Safari: 31')
    }
  )

  test(
    'APP-PAGES-CHART-065: a radar and a radial chart declaring a tooltip draw the callout naming the hovered category and its value, and none without one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: four regions of revenue drawn as a radar and as a radial chart,
      // each once declaring a tooltip and once declaring none
      await startServerWithSchema(polarTooltipApp)
      await executeQuery(POLAR_REGION_ROWS)
      await page.goto('/reports/polar')

      // WHEN: the reader points at North's spoke on the radar declaring a tooltip
      await hoverPolarCategory(page, 'radar-declared', 'North', 0.5)

      // THEN: the shared callout names North and its revenue
      const radar = calloutOf(page, 'radar-declared')
      await expect(radar, 'the radar drew no callout for its declared tooltip').toBeVisible()
      await expect(radar).toContainText('North')
      await expect(radar).toContainText(REVENUE_42K)

      // WHEN: the reader points at North's arc on the radial chart declaring a tooltip
      await hoverPolarCategory(page, 'radial-declared', 'North', 1)

      // THEN: the callout names North and its revenue there too
      const radial = calloutOf(page, 'radial-declared')
      await expect(
        radial,
        'the radial chart drew no callout for its declared tooltip'
      ).toBeVisible()
      await expect(radial).toContainText('North')
      await expect(radial).toContainText(REVENUE_42K)

      // WHEN: the reader points at the same places on the two charts declaring no tooltip
      // THEN: neither draws a callout — the two positives above are what keep
      // these absences from passing on an engine that draws none anywhere
      await hoverPolarCategory(page, 'radar-absent', 'North', 0.5)
      await expect(calloutOf(page, 'radar-absent')).toHaveCount(0)
      await hoverPolarCategory(page, 'radial-absent', 'North', 1)
      await expect(calloutOf(page, 'radial-absent')).toHaveCount(0)
    }
  )
})
