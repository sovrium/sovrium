/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for basic chart
 *
 */

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-001: basic chart', () => {
  const chartSchema = {
    name: 'chart-test-app',
    tables: [
      {
        name: 'orders',
        fields: [
          { name: 'category', type: 'single-line-text' },
          { name: 'revenue', type: 'number' },
          { name: 'date', type: 'datetime' },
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

  test(
    "APP-PAGES-CHART-001: type: 'chart' is a valid component type in page components",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a server with a page containing a chart component and seeded data
      await startServerWithSchema(chartSchema)
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
      ])

      // WHEN: the page is rendered
      await page.goto('/dashboard/sales')

      // THEN: the chart component container is recognized and rendered
      await expect(page.locator('[data-component="chart"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CHART-002: chartType supports bar, line, pie, area, donut, scatter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a server with a bar chart and seeded data
      await startServerWithSchema(chartSchema)
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
      ])

      // WHEN: the page is rendered
      await page.goto('/dashboard/sales')

      // THEN: a bar chart is rendered with one SVG rect per bar, each carrying its key.
      // The chart island SSR-renders only a skeleton; the real <rect> bars come from
      // the chart measuring its container client-side AFTER hydration.
      await expect(page.locator('[data-chart-type="bar"]')).toBeVisible()
      await waitForIslandReady(page, '[data-island="chart"]')
      const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
      await expect(bars.first()).toBeVisible()
      expect(await bars.count()).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-CHART-003: dataSource binds chart to table data (reuses DataSourceSchema)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a server with a chart bound to the orders table with 3 distinct categories
      await startServerWithSchema(chartSchema)
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
        "INSERT INTO orders (category, revenue) VALUES ('Food', 1200)",
      ])

      // WHEN: the page is rendered
      await page.goto('/dashboard/sales')

      // THEN: chart renders bars matching the 3 seeded categories — wait for the chart
      // island to hydrate (the actual bars render once the container is measured).
      await waitForIslandReady(page, '[data-island="chart"]')
      const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
      await expect(bars.first()).toBeVisible()
      expect(await bars.count()).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'APP-PAGES-CHART-004: xAxis.field and yAxis.field map table fields to chart axes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a server with a chart mapping category to X and revenue to Y
      await startServerWithSchema(chartSchema)
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
      ])

      // WHEN: the page is rendered
      await page.goto('/dashboard/sales')

      // THEN: SVG text elements contain the seeded category names on the X axis —
      // the axis labels are rendered client-side by the chart island.
      await waitForIslandReady(page, '[data-island="chart"]')
      const svgTexts = page.locator('[data-component="chart"] svg text')
      await expect(svgTexts.first()).toBeVisible()
      await expect(page.locator('[data-component="chart"] svg')).toContainText('Electronics')
      await expect(page.locator('[data-component="chart"] svg')).toContainText('Clothing')
    }
  )

  test(
    'APP-PAGES-CHART-006: emptyMessage displays when data source returns no records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a server with an empty orders table and chart with emptyMessage
      await startServerWithSchema(chartSchema)

      // WHEN: the page is rendered with no data
      await page.goto('/dashboard/sales')

      // THEN: the empty message is displayed instead of a chart
      await expect(page.getByText('No sales data available')).toBeVisible()
    }
  )

  /**
   * Two charts, one page, one column — so both are measured at the SAME width —
   * differing ONLY in whether they declare `series[]`. That key is what picks the
   * canvas: `ChartCanvas` (`chart-canvas.tsx`) routes a declared series to the
   * multi-series shell and everything else to a single-series canvas.
   *
   * A chart's height is not something the operator asks for here — neither chart declares one — so
   * it is the engine's to keep consistent across both paths: the same `chartType: 'bar'` over the
   * same rows draws one height, whatever a key that says nothing about size selects.
   *
   * There is ONE height constant in the chart subtree, and `computeChartShellClasses()` carries
   * none, so no caller can append a second.
   *
   * DELIBERATELY NOT ASSERTED BELOW: what that height RESOLVES to. A spec naming a number or a
   * class would go red on a change that fixes nothing and breaks nothing. The invariant is that
   * equal width gives equal plot height, whichever canvas drew it.
   */
  const equalWidthSchema = {
    name: 'chart-plot-height-app',
    tables: [
      {
        name: 'orders',
        fields: [
          { name: 'category', type: 'single-line-text' },
          { name: 'revenue', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'plot-height',
        path: '/dashboard/plot-height',
        components: [
          // No `series[]` → single-series canvas (`BarChartCanvas`).
          {
            type: 'chart',
            props: { 'data-testid': 'chart-without-series' },
            dataSource: { table: 'orders' },
            chartType: 'bar',
            xAxis: { field: 'category' },
            yAxis: { field: 'revenue' },
            emptyMessage: 'No orders',
          },
          // A declared `series[]` → multi-series shell (`MultiBarChart`).
          {
            type: 'chart',
            props: { 'data-testid': 'chart-with-series' },
            dataSource: { table: 'orders' },
            chartType: 'bar',
            xAxis: { field: 'category' },
            series: [{ field: 'revenue', label: 'Revenue' }],
            emptyMessage: 'No orders',
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-CHART-033: two charts of equal width draw equal-height plot areas',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: one page holding two bar charts over the same rows, differing only
      // in whether a `series[]` is declared — the key that picks the canvas
      await startServerWithSchema(equalWidthSchema)
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
        "INSERT INTO orders (category, revenue) VALUES ('Food', 1200)",
      ])

      // WHEN: the page is rendered and both chart islands have drawn
      await page.goto('/dashboard/plot-height')
      await waitForIslandReady(page, '[data-testid="chart-without-series"]')
      await waitForIslandReady(page, '[data-testid="chart-with-series"]')

      const plotOf = (testId: string) => page.locator(`[data-testid="${testId}"] svg`).first()

      const withoutSeries = plotOf('chart-without-series')
      const withSeries = plotOf('chart-with-series')

      // POSITIVE CONTROL — both plots must actually be on the page with a real
      // size before any comparison between them means anything. Without this a
      // page that rendered NO chart at all would compare two nulls and pass.
      await expect(withoutSeries).toBeVisible()
      await expect(withSeries).toBeVisible()

      const boxOf = async (locator: ReturnType<typeof plotOf>) => {
        const box = await locator.boundingBox()
        expect(box).not.toBeNull()
        return box as NonNullable<typeof box>
      }

      const plotA = await boxOf(withoutSeries)
      const plotB = await boxOf(withSeries)

      expect(plotA.height).toBeGreaterThan(0)
      expect(plotB.height).toBeGreaterThan(0)

      // Both charts are full-width siblings in one column, so the comparison is
      // only fair if they really did get the same width. Assert it rather than
      // assume it — a width difference would explain a height difference and
      // make the real assertion below say nothing.
      expect(Math.abs(plotA.width - plotB.width)).toBeLessThanOrEqual(1)

      // THEN: equal width gives equal plot height. Which constant the two settle
      // on is a design question this spec deliberately does not decide — it pins
      // only that the engine must not draw two different heights for a size the
      // operator never declared. 1px of tolerance for sub-pixel layout.
      expect(Math.abs(plotA.height - plotB.height)).toBeLessThanOrEqual(1)
    }
  )

  /**
   * A chart's shape at phone width, on the DEFAULT form: legend stacked above the plot, or absent.
   *
   * Two charts, because the interesting width is not the page's. A full-width chart on a phone is
   * still a few hundred pixels across; the narrow case is a chart sharing a row. A two-up grid
   * reproduces it.
   *
   * EXCLUDED, and not a defect: a chart whose legend is placed to the SIDE. That
   * body is 152px wide at phone width, and the 160px floor makes it 0.95:1 —
   * very slightly taller than wide. No floor can make a 152px box landscape
   * without collapsing the plot into its own axis labels, which is geometry
   * rather than something to fix. The side placements are `-031` / `-032`.
   */
  const phoneWidthSchema = {
    name: 'chart-phone-shape-app',
    tables: [
      {
        name: 'orders',
        fields: [
          { name: 'category', type: 'single-line-text' },
          { name: 'revenue', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'phone-shape',
        path: '/dashboard/phone-shape',
        components: [
          // Full width — the chart owns the page column.
          {
            type: 'chart',
            props: { 'data-testid': 'chart-full-width' },
            dataSource: { table: 'orders' },
            chartType: 'bar',
            xAxis: { field: 'category' },
            yAxis: { field: 'revenue' },
            emptyMessage: 'No orders',
          },
          // Two up — the narrow column, and the one that matters.
          {
            type: 'grid',
            props: { columns: 2 },
            children: [
              {
                type: 'chart',
                props: { 'data-testid': 'chart-narrow-column' },
                dataSource: { table: 'orders' },
                chartType: 'bar',
                xAxis: { field: 'category' },
                yAxis: { field: 'revenue' },
                emptyMessage: 'No orders',
              },
              {
                type: 'chart',
                props: { 'data-testid': 'chart-narrow-sibling' },
                dataSource: { table: 'orders' },
                chartType: 'bar',
                xAxis: { field: 'category' },
                yAxis: { field: 'revenue' },
                emptyMessage: 'No orders',
              },
            ],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-CHART-038: a chart stays landscape at phone width, full width and in a narrow column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same bar chart twice on one page — once owning the column,
      // once sharing it with a sibling
      await startServerWithSchema(phoneWidthSchema)
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
        "INSERT INTO orders (category, revenue) VALUES ('Food', 1200)",
      ])

      // WHEN: the page is read on a current phone. 430 is the CSS width of the largest iPhone; a
      // smaller phone only narrows the column further.
      await page.setViewportSize({ width: 430, height: 932 })
      await page.goto('/dashboard/phone-shape')
      await waitForIslandReady(page, '[data-testid="chart-full-width"]')
      await waitForIslandReady(page, '[data-testid="chart-narrow-column"]')

      const boxOf = async (testId: string) => {
        const plot = page.locator(`[data-testid="${testId}"] svg`).first()
        // POSITIVE CONTROL — a plot that never drew has no box at all, and two
        // nulls would satisfy any comparison between them.
        await expect(plot).toBeVisible()
        const box = await plot.boundingBox()
        expect(box).not.toBeNull()
        return box as NonNullable<typeof box>
      }

      const fullWidth = await boxOf('chart-full-width')
      const narrow = await boxOf('chart-narrow-column')

      // THEN: both are wider than they are tall. Read off the rendered box, not
      // off a class: the height is resolved by an aspect ratio above a floor, so
      // no single class or pixel figure is true at every width and a spec naming
      // one would pin the mechanism rather than the promise.
      expect(fullWidth.width).toBeGreaterThan(fullWidth.height)
      expect(narrow.width).toBeGreaterThan(narrow.height)

      // AND (the oracle that makes the narrow reading say something): that column really is
      // narrower than 288px, a width at which a chart comes out landscape whatever the rule is.
      // Below it, a fixed 288px height would draw a portrait chart.
      expect(narrow.width).toBeLessThan(288)
    }
  )

  test(
    'APP-PAGES-CHART-005: chart renders as SVG element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a server with seeded chart data
      await startServerWithSchema(chartSchema)
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
      ])

      // WHEN: user navigates to the page
      await page.goto('/dashboard/sales')

      // THEN: the chart renders as an SVG element with child group elements — wait
      // for the chart island to hydrate before counting children, since the chart renders
      // the SVG body client-side after it measures the container.
      await waitForIslandReady(page, '[data-island="chart"]')
      const svg = page.locator('[data-component="chart"] svg')
      await expect(svg).toBeVisible()
      const groups = svg.locator('g')
      expect(await groups.count()).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-CHART-070: a chart with no dataSource draws its missing-binding notice, in the page language, and the page raises no error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French draft dashboard whose chart names no dataSource yet —
      // an author mid-way through wiring it up
      await startServerWithSchema(unboundChartApp)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))

      // WHEN: a visitor opens the draft dashboard
      await page.goto('/brouillon')

      // THEN: the chart host holds the missing-binding notice, in French
      const host = page.getByTestId('draft-chart')
      const notice = host.locator('[data-chart-state="missing-table"]')
      await expect(notice).toBeVisible()
      await expect(notice).toHaveAttribute('role', 'alert')
      await expect(notice).toContainText('Il manque la liaison dataSource.table à ce graphique.')
      await expect(page.getByText(/Chart is missing/)).toHaveCount(0)

      // AND: the island did not throw on the absent binding
      expect(errors).toEqual([])
    }
  )

  test(
    'APP-PAGES-CHART-071: a chart bound to a table with records but no axes, aggregate or series draws its missing-axes notice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart bound to the orders table, its axes not yet chosen
      await startServerWithSchema(axislessChartApp)
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
      ])
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))

      // WHEN: a visitor opens the page
      await page.goto('/dashboard/axisless')

      // THEN: the chart host says which configuration is missing, and draws no plot
      const host = page.getByTestId('axisless-chart')
      const notice = host.locator('[data-chart-state="missing-axes"]')
      await expect(notice).toBeVisible()
      await expect(notice).toContainText('Chart is missing xAxis or yAxis configuration.')
      await expect(host.locator('[data-chart-body]')).toHaveCount(0)
      expect(errors).toEqual([])
    }
  )

  test(
    'APP-PAGES-CHART-072: a height given to the chart through props.className caps the card, with or without a legend, and the next element is not overlapped',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: three bar charts on a wide page, each given 220px of height by
      // its author and each followed by a caption — one with no legend, one
      // with its legend on the right, one with its legend at the bottom
      await startServerWithSchema(cappedHeightApp)
      await seedExpenses(executeQuery)

      // WHEN: the page is read on a desktop, where the 2:1 ratio of a full-width
      // chart would ask for far more than 220px
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/expenses/overview')

      // THEN: each card, and the plot inside it, ends inside its host, and
      // the caption below it is not overlapped
      for (const variant of CAPPED_VARIANTS) await expectCardWithinHost(page, variant)
    }
  )

  test(
    'APP-PAGES-CHART-BASIC-REGRESSION: user can complete full basic chart workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: consolidated configuration from all @spec tests
      await startServerWithSchema(chartSchema)

      await test.step('APP-PAGES-CHART-006: emptyMessage displays when data source returns no records', async () => {
        await page.goto('/dashboard/sales')
        await expect(page.getByText('No sales data available')).toBeVisible()
      })

      // Seed data for remaining assertions
      await executeQuery([
        "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
        "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
        "INSERT INTO orders (category, revenue) VALUES ('Food', 1200)",
      ])

      await page.goto('/dashboard/sales')

      await test.step("APP-PAGES-CHART-001: type: 'chart' is a valid component type in page components", async () => {
        await expect(page.locator('[data-component="chart"]')).toBeVisible()
      })

      await test.step('APP-PAGES-CHART-002: chartType supports bar, line, pie, area, donut, scatter', async () => {
        await expect(page.locator('[data-chart-type="bar"]')).toBeVisible()
        // The chart island renders only a skeleton during SSR; bars appear after
        // hydration once the chart measures its container. `data-island-ready`
        // fires after React's `flushSync`, but the measurement happens inside an effect
        // that runs ONE frame later — so a synchronous `.count()` read can still observe
        // zero `<rect>` children. Use auto-retrying assertions so Playwright polls until
        // the bars actually appear (5s default timeout absorbs the measurement tick).
        await waitForIslandReady(page, '[data-island="chart"]')
        const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
        await expect(bars).not.toHaveCount(0)
      })

      await test.step('APP-PAGES-CHART-003: dataSource binds chart to table data (reuses DataSourceSchema)', async () => {
        const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
        // Auto-retrying — `ParentSize` may still be measuring when this step runs.
        await expect(bars.nth(2)).toBeAttached()
      })

      await test.step('APP-PAGES-CHART-004: xAxis.field and yAxis.field map table fields to chart axes', async () => {
        await expect(page.locator('[data-component="chart"] svg')).toContainText('Electronics')
        await expect(page.locator('[data-component="chart"] svg')).toContainText('Clothing')
      })

      await test.step('APP-PAGES-CHART-005: chart renders as SVG element', async () => {
        const svg = page.locator('[data-component="chart"] svg')
        await expect(svg).toBeVisible()
        expect(await svg.locator('g').count()).toBeGreaterThan(0)
      })

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step("APP-PAGES-CHART-BASIC-REGRESSION-2: the engine decides a chart's shape — equal width gives equal plot height, and a phone keeps it landscape", async () => {
          // GIVEN: both shape pages — each criterion is a COMPARISON over a layout of
          // its own, so neither can use the single-chart schema above
          await startServerWithSchema(shapeRegressionSchema, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)",
            "INSERT INTO orders (category, revenue) VALUES ('Clothing', 800)",
          ])
        })

        await test.step('APP-PAGES-CHART-033: two charts of equal width draw equal-height plot areas', async () => {
          await page.goto('/dashboard/plot-height')
          await waitForIslandReady(page, '[data-testid="chart-without-series"]')
          await waitForIslandReady(page, '[data-testid="chart-with-series"]')

          const withoutSeries = page.locator('[data-testid="chart-without-series"] svg').first()
          const withSeries = page.locator('[data-testid="chart-with-series"] svg').first()
          await expect(withoutSeries).toBeVisible()
          await expect(withSeries).toBeVisible()

          const plotA = await withoutSeries.boundingBox()
          const plotB = await withSeries.boundingBox()
          expect(plotA).not.toBeNull()
          expect(plotB).not.toBeNull()
          expect(plotA?.height ?? 0).toBeGreaterThan(0)
          expect(plotB?.height ?? 0).toBeGreaterThan(0)
          expect(Math.abs((plotA?.width ?? 0) - (plotB?.width ?? 0))).toBeLessThanOrEqual(1)
          expect(Math.abs((plotA?.height ?? 0) - (plotB?.height ?? 0))).toBeLessThanOrEqual(1)
        })

        await test.step('APP-PAGES-CHART-038: a chart stays landscape at phone width, full width and in a narrow column', async () => {
          await page.setViewportSize({ width: 430, height: 932 })
          await page.goto('/dashboard/phone-shape')
          await waitForIslandReady(page, '[data-testid="chart-full-width"]')
          await waitForIslandReady(page, '[data-testid="chart-narrow-column"]')

          const fullWidth = page.locator('[data-testid="chart-full-width"] svg').first()
          const narrow = page.locator('[data-testid="chart-narrow-column"] svg').first()
          await expect(fullWidth).toBeVisible()
          await expect(narrow).toBeVisible()

          const boxA = await fullWidth.boundingBox()
          const boxB = await narrow.boundingBox()
          expect(boxA).not.toBeNull()
          expect(boxB).not.toBeNull()
          expect(boxA?.width ?? 0).toBeGreaterThan(boxA?.height ?? 0)
          expect(boxB?.width ?? 0).toBeGreaterThan(boxB?.height ?? 0)
          // The oracle: the narrow column is below 288px, so a fixed height of that size could not
          // pass this reading.
          expect(boxB?.width ?? 0).toBeLessThan(288)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-CHART-PERMISSION-REGRESSION: a chart shows nothing of a table its visitor may not read', async () => {
          await startServerWithSchema(hrChartsApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'omar@hr-charts.example' })
        })

        await test.step('APP-PAGES-CHART-052: a chart over a table the visitor may not read renders nothing of that table', async () => {
          const html = await (await page.request.get('/charts')).text()
          expect(html.match(/data-island="chart"/g) ?? []).toHaveLength(1)
          expect(html).not.toContain('settlement_outcome')
          expect(html).not.toContain('Dismissal hearing')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-CHART-HIDDEN-FIELD-REGRESSION: a member reads a deal chart that names no field she may not read', async () => {
          await startServerWithSchema(chartHiddenFieldApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, risk_band, close_on, audit_on, amount) VALUES ('Harbor renewal', 'Prospect', 'Escalated to legal', '2026-11-03', '2026-12-01', 48000)"
          )
          await createAuthenticatedMember({
            email: 'theo@pipeline.example',
            password: 'MemberPass123!',
          })
        })

        await test.step('APP-PAGES-CHART-053: a chart over a readable table carries neither the name nor the options of a category field its reader may not read', async () => {
          const memberProps = await chartIslandPropsOf(page)
          expect(memberProps).not.toContain('"table":"deals"')
          expect(memberProps).not.toContain('risk_band')
          expect(memberProps).not.toContain('Escalated to legal')
          expect(memberProps).not.toContain('Low exposure')
        })
      }

      {
        // ── Story: APP-PAGES-CHART-RADAR-RADIAL-REGRESSION (-056, -057)
        await test.step('APP-PAGES-CHART-RADAR-RADIAL-REGRESSION: a sales lead compares four regions on a radar and on a radial chart — APP-PAGES-CHART-056: a radar names its spokes and closes its shape', async () => {
          // The story before signed a member in; the radar criteria read as a visitor
          await page.context().clearCookies()
          await startServerWithSchema(regionalChartApp('radar'), { freshDatabase: true })
          await seedRegions(executeQuery)
          await page.goto('/dashboard/regions')
          await expect(page.locator('[data-chart-type="radar"]')).toBeVisible()
          await waitForIslandReady(page, '[data-island="chart"]')
          const svg = page.locator('[data-component="chart"] svg').first()
          for (const region of REGIONS) await expect(svg).toContainText(region)
          expect(await svg.locator('polygon, path[d$="Z"], path[d$="z"]').count()).toBeGreaterThan(
            0
          )
        })

        await test.step('APP-PAGES-CHART-057: a radial chart draws one labelled arc per region', async () => {
          await startServerWithSchema(regionalChartApp('radial'), { freshDatabase: true })
          await seedRegions(executeQuery)
          await page.goto('/dashboard/regions')
          await expect(page.locator('[data-chart-type="radial"]')).toBeVisible()
          await waitForIslandReady(page, '[data-island="chart"]')
          const svg = page.locator('[data-component="chart"] svg').first()
          for (const region of REGIONS) await expect(svg).toContainText(region)
          expect(await svg.locator('path').count()).toBeGreaterThanOrEqual(REGIONS.length)
        })
      }

      {
        // ── Story: a chart an author is still wiring up, and one she sized herself
        await test.step('APP-PAGES-CHART-BASIC-REGRESSION-3: an author drafts a French dashboard and sizes an expense chart — APP-PAGES-CHART-070: a chart with no dataSource names the missing binding in French', async () => {
          await startServerWithSchema(unboundChartApp, { freshDatabase: true })
          const errors: string[] = []
          page.on('pageerror', (error) => errors.push(error.message))
          await page.goto('/brouillon')
          const notice = page
            .getByTestId('draft-chart')
            .locator('[data-chart-state="missing-table"]')
          await expect(notice).toContainText(
            'Il manque la liaison dataSource.table à ce graphique.'
          )
          expect(errors).toEqual([])
        })

        await test.step('APP-PAGES-CHART-071: a chart with no axes names the missing axes', async () => {
          await startServerWithSchema(axislessChartApp, { freshDatabase: true })
          await executeQuery("INSERT INTO orders (category, revenue) VALUES ('Electronics', 1500)")
          await page.goto('/dashboard/axisless')
          await expect(
            page.getByTestId('axisless-chart').locator('[data-chart-state="missing-axes"]')
          ).toBeVisible()
        })

        await test.step('APP-PAGES-CHART-072: a chart given a height keeps its card inside it', async () => {
          await startServerWithSchema(cappedHeightApp, { freshDatabase: true })
          await seedExpenses(executeQuery)
          await page.setViewportSize({ width: 1280, height: 900 })
          await page.goto('/expenses/overview')
          for (const variant of CAPPED_VARIANTS) await expectCardWithinHost(page, variant)
        })
      }
    }
  )

  // ── second @regression test ──────────────────────────────────────────────
  //
  // The two SHAPE criteria get their own regression rather than steps inside
  // APP-PAGES-CHART-BASIC-REGRESSION.
  //
  // Both pages are booted from one consolidated config, because a regression
  // boots a server once and the two criteria read different layouts.
  const shapeRegressionSchema = {
    ...equalWidthSchema,
    name: 'chart-shape-regression-app',
    pages: [...equalWidthSchema.pages, ...phoneWidthSchema.pages.map((p) => ({ ...p, id: '2' }))],
  } as const

  // ── @regression test ─────────────────────────────────────────────────────
  // ── A chart over a table its visitor may not read ─────────────────────────
  //
  // A chart mounts an island whose props are written into the page. Over a
  // table the records API refuses its visitor, it must render nothing of that
  // table — as a grid already does: no island, no field name, no category
  // option. A chart over a readable table on the same page is the control that
  // the island would otherwise be there.

  test(
    'APP-PAGES-CHART-052: a chart over a table the visitor may not read renders nothing of that table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a sales chart every signed-in person may read, and a chart of
      // disciplinary settlements only an admin may read, on one page
      await startServerWithSchema(hrChartsApp)
      await createAuthenticatedMember({ email: 'omar@hr-charts.example' })

      // AND: the records API lists the sales to Omar, a member, and refuses him
      // the settlements
      expect((await page.request.get('/api/tables/sales/records')).status()).toBe(200)
      expect((await page.request.get('/api/tables/settlements/records')).status()).toBe(404)

      // WHEN: Omar opens the charts page
      const html = await (await page.request.get('/charts')).text()

      // THEN: the sales chart mounts, its category field in its props
      expect(html.match(/data-island="chart"/g) ?? []).toHaveLength(1)
      expect(html).toContain('product_line')

      // AND: nothing of the settlements table is named anywhere in the page
      expect(html).not.toContain('settlement_outcome')
      expect(html).not.toContain('settlement_amount')
      expect(html).not.toContain('Dismissal hearing')
      expect(html).not.toContain('Formal warning')
    }
  )
})

/**
 * Two charts on one page (APP-PAGES-CHART-052): `sales` is readable by every
 * signed-in person, `settlements` by an admin alone. The settlements' field
 * names and outcome options appear nowhere else in the app.
 */
const hrChartsApp = {
  name: 'hr-charts',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'sales',
      fields: [
        { name: 'product_line', type: 'single-select', options: ['Hardware', 'Services'] },
        { name: 'revenue', type: 'integer' },
      ],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'settlements',
      fields: [
        {
          name: 'settlement_outcome',
          type: 'single-select',
          options: ['Formal warning', 'Dismissal hearing'],
        },
        { name: 'settlement_amount', type: 'integer' },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'charts',
      path: '/charts',
      meta: { lang: 'en-US', title: 'Charts', description: 'Team charts' },
      components: [
        {
          type: 'chart',
          dataSource: { table: 'sales' },
          chartType: 'bar',
          xAxis: { field: 'product_line' },
          yAxis: { field: 'revenue' },
        },
        {
          type: 'chart',
          dataSource: { table: 'settlements' },
          chartType: 'bar',
          xAxis: { field: 'settlement_outcome' },
          yAxis: { field: 'settlement_amount' },
        },
      ],
    },
  ],
} as const

/**
 * A chart over a readable table names no field its reader may not read
 * (`APP-PAGES-CHART-053`). It sums the deals by risk band, which only an admin
 * may read. A chart cannot be drawn without its category, so for a member it
 * is withheld, as over a table she may not read: no island, no field name, no
 * option of the risk band.
 */
const chartHiddenFieldApp = {
  name: 'deal-chart',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'stage', type: 'single-select' as const, options: ['Prospect', 'Won'] },
        {
          name: 'risk_band',
          type: 'single-select' as const,
          options: [
            { value: 'Low exposure', color: '#22C55E' },
            { value: 'Escalated to legal', color: '#EF4444' },
          ],
        },
        { name: 'close_on', type: 'date' as const },
        { name: 'audit_on', type: 'date' as const },
        { name: 'amount', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'risk_band', read: ['admin'] },
          { field: 'audit_on', read: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Open deals' },
      components: [
        {
          type: 'chart' as const,
          dataSource: { table: 'deals' },
          chartType: 'bar' as const,
          xAxis: { field: 'risk_band' },
          yAxis: { field: 'amount' },
        },
      ],
    },
  ],
} as const

/** The island props a page hands its reader, decoded. */
const chartIslandPropsOf = async (page: Page): Promise<string> => {
  const html = await (await page.request.get('/pipeline')).text()
  return [...html.matchAll(/data-island-props="([^"]*)"/g)]
    .map((match) => (match[1] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
    .join(' ')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-001: a chart names no field its reader may not read', () => {
  test(
    'APP-PAGES-CHART-053: a chart over a readable table carries neither the name nor the options of a category field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a deal pipeline every member reads, whose risk band and audit
      // date only an admin may read
      await startServerWithSchema(chartHiddenFieldApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, risk_band, close_on, audit_on, amount) VALUES ('Harbor renewal', 'Prospect', 'Escalated to legal', '2026-11-03', '2026-12-01', 48000)"
      )

      // AND (control): an admin's page carries the chart over the deals and the
      // risk band's options — so the member's assertions below can fail
      await createAuthenticatedAdmin({ email: 'ines@pipeline.example', password: 'AdminPass123!' })
      const adminProps = await chartIslandPropsOf(page)
      expect(adminProps).toContain('"table":"deals"')
      expect(adminProps).toContain('Escalated to legal')

      // AND (control): the records API hands a member the deal without its risk band
      await createAuthenticatedMember({
        email: 'theo@pipeline.example',
        password: 'MemberPass123!',
      })
      const records = await (await page.request.get('/api/tables/deals/records')).json()
      expect(records.records[0].fields.name).toBe('Harbor renewal')
      expect(records.records[0].fields.risk_band).toBeUndefined()

      // WHEN: the member opens the pipeline page — the page itself is served
      // to her; only the chart is withheld
      expect((await page.request.get('/pipeline')).status()).toBe(200)
      const memberProps = await chartIslandPropsOf(page)

      // THEN: the chart, which cannot be drawn without its category, is
      // withheld: no island carries the deals' table...
      expect(memberProps).not.toContain('"table":"deals"')

      // AND: carries neither the name nor the options of a field the member
      // may not read
      expect(memberProps).not.toContain('risk_band')
      expect(memberProps).not.toContain('Escalated to legal')
      expect(memberProps).not.toContain('Low exposure')
    }
  )
})

// ── Radar and radial ─────────────────
//
// `chartType` takes `radar` and `radial` (Reference: shadcn/ui Chart). The tests below read
// `data-chart-type`, the category labels and the drawn geometry, never a class or a library's own
// markup.

const REGIONS = ['North', 'South', 'East', 'West'] as const

/** Four regions of quarterly revenue, drawn with the given chart type. */
const regionalChartApp = (chartType: string) => ({
  name: 'chart-test-app',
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
      name: 'regions',
      path: '/dashboard/regions',
      components: [
        {
          type: 'chart',
          chartType,
          dataSource: { table: 'regional_sales' },
          xAxis: { field: 'region' },
          yAxis: { field: 'revenue' },
        } as unknown,
      ],
    },
  ],
})

const seedRegions = (executeQuery: ExecuteQueryFn) =>
  executeQuery([
    "INSERT INTO regional_sales (region, revenue) VALUES ('North', 42000)",
    "INSERT INTO regional_sales (region, revenue) VALUES ('South', 31000)",
    "INSERT INTO regional_sales (region, revenue) VALUES ('East', 27000)",
    "INSERT INTO regional_sales (region, revenue) VALUES ('West', 38000)",
  ])

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-001: radar and radial charts', () => {
  test(
    'APP-PAGES-CHART-056: chartType radar draws one labelled spoke per category and a closed shape for the values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Four regions of revenue drawn as a radar
      await startServerWithSchema(regionalChartApp('radar'))
      await seedRegions(executeQuery)

      // WHEN: The page is rendered and the chart island has drawn
      await page.goto('/dashboard/regions')
      await expect(page.locator('[data-chart-type="radar"]')).toBeVisible()
      await waitForIslandReady(page, '[data-island="chart"]')
      const svg = page.locator('[data-component="chart"] svg').first()

      // THEN: Every region names its spoke
      for (const region of REGIONS) {
        await expect(svg).toContainText(region)
      }

      // AND: The values are joined into one closed shape — a polygon, or a
      // path whose outline is closed
      const closedShapes = svg.locator('polygon, path[d$="Z"], path[d$="z"]')
      expect(await closedShapes.count()).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-CHART-057: chartType radial draws one labelled arc per category around a common centre',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: The same four regions drawn as a radial chart
      await startServerWithSchema(regionalChartApp('radial'))
      await seedRegions(executeQuery)

      // WHEN: The page is rendered and the chart island has drawn
      await page.goto('/dashboard/regions')
      await expect(page.locator('[data-chart-type="radial"]')).toBeVisible()
      await waitForIslandReady(page, '[data-island="chart"]')
      const svg = page.locator('[data-component="chart"] svg').first()

      // THEN: Every region is labelled …
      for (const region of REGIONS) {
        await expect(svg).toContainText(region)
      }

      // … and at least one arc is drawn per region
      expect(await svg.locator('path').count()).toBeGreaterThanOrEqual(REGIONS.length)
    }
  )
})

/**
 * A French draft dashboard (APP-PAGES-CHART-070): its chart names no
 * `dataSource` yet. The notice it must draw comes through the island's
 * `uiStrings`, so a French page proves the words are the catalogue's and not a
 * hard-coded English fallback.
 */
const unboundChartApp = {
  name: 'atelier-lumen-draft',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
  },
  tables: [
    {
      name: 'factures',
      fields: [
        { name: 'client', type: 'single-line-text' },
        { name: 'montant', type: 'integer' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'brouillon',
      path: '/brouillon',
      meta: { lang: 'fr-FR', title: 'Brouillon', description: 'Un tableau de bord inachevé' },
      components: [
        {
          type: 'chart',
          props: { 'data-testid': 'draft-chart' },
          chartType: 'bar',
          xAxis: { field: 'client' },
          yAxis: { field: 'montant' },
        },
      ],
    },
  ],
} as const

/**
 * A chart bound to a table with rows, but with neither axes nor an aggregate
 * nor a series (APP-PAGES-CHART-071).
 */
const axislessChartApp = {
  name: 'chart-axisless-app',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'category', type: 'single-line-text' },
        { name: 'revenue', type: 'number' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'axisless',
      path: '/dashboard/axisless',
      components: [
        {
          type: 'chart',
          props: { 'data-testid': 'axisless-chart' },
          dataSource: { table: 'orders' },
          chartType: 'bar',
        },
      ],
    },
  ],
} as const

/** The three legend placements APP-PAGES-CHART-072 caps. */
const CAPPED_VARIANTS = ['no-legend', 'legend-right', 'legend-bottom'] as const

/** One capped expense chart and the caption that follows it. */
const cappedChart = (
  variant: (typeof CAPPED_VARIANTS)[number],
  legend: { readonly position: 'right' | 'bottom' } | undefined
) =>
  [
    {
      type: 'chart',
      props: { 'data-testid': `capped-${variant}`, className: 'h-[220px]' },
      dataSource: { table: 'expenses' },
      chartType: 'bar',
      xAxis: { field: 'category' },
      series: [
        { field: 'amount', label: 'Spent' },
        { field: 'budget', label: 'Budget' },
      ],
      ...(legend ? { legend } : {}),
    },
    {
      type: 'text',
      element: 'p',
      content: 'Figures for the current quarter.',
      props: { 'data-testid': `caption-${variant}` },
    },
  ] as const

/**
 * An expense overview (APP-PAGES-CHART-072) whose author gave each chart a fixed 220px, on a page
 * wide enough that the 2:1 ratio alone would draw the plot far taller than that.
 */
const cappedHeightApp = {
  name: 'expenses-overview',
  tables: [
    {
      name: 'expenses',
      fields: [
        { name: 'category', type: 'single-line-text' },
        { name: 'amount', type: 'integer' },
        { name: 'budget', type: 'integer' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'overview',
      path: '/expenses/overview',
      components: [
        ...cappedChart('no-legend', undefined),
        ...cappedChart('legend-right', { position: 'right' }),
        ...cappedChart('legend-bottom', { position: 'bottom' }),
      ],
    },
  ],
} as const

/** Three expense categories, each with its spend and its budget. */
const seedExpenses = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery([
    "INSERT INTO expenses (category, amount, budget) VALUES ('Travel', 1200, 1500)",
    "INSERT INTO expenses (category, amount, budget) VALUES ('Meals', 450, 600)",
    "INSERT INTO expenses (category, amount, budget) VALUES ('Software', 980, 900)",
  ])
}

/**
 * The card a capped chart draws, and the plot inside it, end inside the host
 * the author sized, and the caption that follows starts below the card.
 */
const expectCardWithinHost = async (
  page: Page,
  variant: (typeof CAPPED_VARIANTS)[number]
): Promise<void> => {
  await waitForIslandReady(page, `[data-testid="capped-${variant}"]`)
  const host = page.getByTestId(`capped-${variant}`)
  const body = host.locator('[data-chart-body]').first()
  // POSITIVE CONTROL — the plot drew, so there is a card to measure
  await expect(body.locator('svg').first()).toBeVisible()

  const boxOf = async (locator: ReturnType<Page['locator']>) => {
    const box = await locator.boundingBox()
    expect(box, `${variant}: a measured box`).not.toBeNull()
    return box as NonNullable<typeof box>
  }
  const hostBox = await boxOf(host)
  const cardBox = await boxOf(host.locator(':scope > *').first())
  const bodyBox = await boxOf(body)
  const captionBox = await boxOf(page.getByTestId(`caption-${variant}`))
  const hostBottom = hostBox.y + hostBox.height
  const cardBottom = cardBox.y + cardBox.height

  // The host took the author's height — the oracle that a cap was asked for
  expect(Math.abs(hostBox.height - 220), `${variant}: host height`).toBeLessThanOrEqual(1)
  // The card, and the plot inside it, end inside the host
  expect(cardBottom, `${variant}: card bottom`).toBeLessThanOrEqual(hostBottom + 1)
  expect(bodyBox.y + bodyBox.height, `${variant}: plot bottom`).toBeLessThanOrEqual(hostBottom + 1)
  // The caption starts below the card, not under it
  expect(captionBox.y, `${variant}: caption top`).toBeGreaterThanOrEqual(cardBottom - 1)
}
