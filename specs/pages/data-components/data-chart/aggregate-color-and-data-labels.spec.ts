/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the colour of an aggregate chart's one series
 * (`chartAggregate.color`) and for a pie or donut's slice labels (`dataLabels`).
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-chart.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CHART-AGGREGATE-COLOR
 */

const CATEGORIES = ['Travel', 'Meals', 'Software'] as const

const spendApp = (charts: readonly Readonly<Record<string, unknown>>[]) =>
  ({
    name: 'chart-aggregate-color',
    design: {
      colors: {
        success: 'oklch(0.52 0.12 155)',
        warning: 'oklch(0.5 0.12 75)',
        error: 'oklch(0.53 0.17 25)',
      },
    },
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'expenses',
        fields: [
          { name: 'description', type: 'single-line-text' as const },
          { name: 'category', type: 'single-select' as const, options: [...CATEGORIES] },
          { name: 'amount', type: 'decimal' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'review',
        path: '/review',
        meta: { lang: 'en-US', title: 'Spend review', description: 'Spend by category' },
        components: [
          ...charts.map((chart, index) => ({
            type: 'chart' as const,
            props: { 'data-testid': `chart-${index}`, className: 'h-64' },
            dataSource: { table: 'expenses' },
            ...chart,
          })),
        ],
      },
    ],
  }) as const

const SEED = [
  "INSERT INTO expenses (description, category, amount) VALUES ('Train to Lyon', 'Travel', 86.4)",
  "INSERT INTO expenses (description, category, amount) VALUES ('Hotel, two nights', 'Travel', 212)",
  "INSERT INTO expenses (description, category, amount) VALUES ('Client lunch', 'Meals', 64.5)",
  "INSERT INTO expenses (description, category, amount) VALUES ('Design tool seat', 'Software', 15)",
]

/** The success colour role a `color: 'success'` aggregate paints. */
const SUCCESS = ['--color-success'] as const

/** The ink and the ground roles a value label is drawn in. */
const FOREGROUND = ['--color-foreground', '--foreground'] as const
const BACKGROUND = ['--color-background', '--background'] as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-AGGREGATE-COLOR: aggregate colour and slice labels', () => {
  test(
    'APP-CHART-AGGREGATE-COLOR-001: an aggregate bar chart paints every bar in its chartAggregate colour, and one without it keeps the palette colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a bar chart counting expenses per category, coloured with the
      // success role, beside the same chart with no colour declared
      const counted = {
        chartType: 'bar',
        chartAggregate: { function: 'count', groupBy: 'category' },
      }
      await startServerWithSchema(
        spendApp([
          { ...counted, chartAggregate: { ...counted.chartAggregate, color: 'success' } },
          counted,
        ])
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the review page loads
      await page.goto('/review')
      const bars = page.getByTestId('chart-0').locator('rect[data-bar-key]')
      const control = page.getByTestId('chart-1').locator('rect[data-bar-key]')
      await expect(bars).toHaveCount(3)
      await expect(control).toHaveCount(3)

      // THEN: each of the three bars is filled with the success colour
      for (const index of [0, 1, 2]) {
        await expectTokenBound(bars.nth(index), 'fill', SUCCESS)
      }

      // AND: the control chart's bars are not — the colour came from the key
      await expectTokenNotBound(control.first(), 'fill', SUCCESS)
    }
  )

  test(
    'APP-CHART-AGGREGATE-COLOR-002: dataLabels false keeps the slice labels off a donut, and a donut without it keeps them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two donuts of spend per category, the first with its slice labels off
      const donut = {
        chartType: 'donut',
        chartAggregate: { function: 'sum', field: 'amount', groupBy: 'category' },
        legend: { visible: true, position: 'right' },
      }
      await startServerWithSchema(spendApp([{ ...donut, dataLabels: false }, donut]))
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the review page loads
      await page.goto('/review')

      // THEN: both donuts have drawn their three slices — the rows have arrived
      await expect(page.getByTestId('chart-0').locator('path[data-arc-key]')).toHaveCount(3)
      await expect(page.getByTestId('chart-1').locator('path[data-arc-key]')).toHaveCount(3)

      // AND: the control donut writes the category names on its ring, which is
      // what proves the absence asserted next is not a locator that matches nothing
      await expect(
        page.getByTestId('chart-1').locator('svg text', { hasText: 'Travel' })
      ).toHaveCount(1)

      // AND: the first donut's ring carries no category name
      for (const category of CATEGORIES) {
        await expect(
          page.getByTestId('chart-0').locator('svg text', { hasText: category })
        ).toHaveCount(0)
      }

      // AND: its legend still names every category
      for (const category of CATEGORIES) {
        await expect(
          page.getByTestId('chart-0').getByRole('listitem').filter({ hasText: category })
        ).toBeVisible()
      }
    }
  )

  test(
    'APP-CHART-AGGREGATE-COLOR-003: a coloured aggregate bar chart keeps the aggregate drawing — its month axis, its currency axis and no series legend',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two bar charts of the claims summed per month and read in
      // euros, the first coloured with the success role, the second not
      const monthly = {
        chartType: 'bar' as const,
        chartAggregate: {
          function: 'sum' as const,
          field: 'amount',
          groupBy: 'spent_on',
          interval: 'month' as const,
        },
        yAxis: { field: 'amount', format: 'currency' as const },
      }
      await startServerWithSchema({
        name: 'chart-aggregate-color-axes',
        design: { colors: { success: 'oklch(0.52 0.12 155)' } },
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            name: 'claims',
            fields: [
              { name: 'description', type: 'single-line-text' as const },
              { name: 'spent_on', type: 'date' as const },
              { name: 'amount', type: 'decimal' as const },
            ],
          },
        ],
        pages: [
          {
            name: 'review',
            path: '/review',
            meta: { lang: 'en-US', title: 'Claims review', description: 'Claims by month' },
            components: [
              {
                type: 'chart' as const,
                props: { 'data-testid': 'chart-coloured', className: 'h-64' },
                dataSource: { table: 'claims' },
                ...monthly,
                chartAggregate: { ...monthly.chartAggregate, color: 'success' as const },
              },
              {
                type: 'chart' as const,
                props: { 'data-testid': 'chart-plain', className: 'h-64' },
                dataSource: { table: 'claims' },
                ...monthly,
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO claims (description, spent_on, amount) VALUES ('Train to Lyon', '2026-07-08', 86.4)",
        "INSERT INTO claims (description, spent_on, amount) VALUES ('Hotel, two nights', '2026-08-19', 212)",
        "INSERT INTO claims (description, spent_on, amount) VALUES ('Client lunch', '2026-09-03', 64.5)",
      ])

      // WHEN: the review page loads
      await page.goto('/review')
      const coloured = page.getByTestId('chart-coloured')
      const plain = page.getByTestId('chart-plain')
      await expect(plain.locator('rect[data-bar-key]')).toHaveCount(3)
      await expect(coloured.locator('rect[data-bar-key]')).toHaveCount(3)

      // THEN: the coloured chart's bars are in the success colour
      await expectTokenBound(coloured.locator('rect[data-bar-key]').first(), 'fill', SUCCESS)

      // AND: it writes exactly the axis labels the uncoloured chart writes —
      // the months by name and the amounts as currency
      const labels = (chart: typeof plain) =>
        chart
          .locator('svg text')
          .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
      const plainLabels = await labels(plain)
      expect(plainLabels).toContain('Jul')
      expect(plainLabels).toContain('$200')
      expect(await labels(coloured)).toEqual(plainLabels)

      // AND: no series name leaks into it as a legend
      await expect(coloured.getByText('__aggregate')).toHaveCount(0)
    }
  )

  // ── A bar chart writes its values on its bars ─────────────────────
  //
  // `dataLabels` writes a pie or donut's slice names, and a bar chart's values: each bar writes its
  // value at its end, formatted as the tooltip formats it, and a stacked segment writes its own
  // when it has room. The default for a bar chart is off.

  test(
    "APP-CHART-AGGREGATE-COLOR-004: a bar chart with dataLabels true writes each bar's value just above its end, and one without it writes none",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: spend summed per category as bars, once with its values written
      // on the bars and once without
      const summed = {
        chartType: 'bar',
        chartAggregate: { function: 'sum', field: 'amount', groupBy: 'category' },
      }
      await startServerWithSchema(spendApp([{ ...summed, dataLabels: true }, summed]))
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the review page loads
      await page.goto('/review')
      const labelled = page.getByTestId('chart-0')
      const plain = page.getByTestId('chart-1')
      await expect(labelled.locator('rect[data-bar-key]')).toHaveCount(3)
      await expect(plain.locator('rect[data-bar-key]')).toHaveCount(3)

      // THEN: each of the three totals is written in the chart: 298.4 for
      // travel, 64.5 for meals and 15 for software
      const travel = labelled.locator('svg text', { hasText: /298[.,]4/ })
      await expect(travel).toHaveCount(1)
      await expect(labelled.locator('svg text', { hasText: /64[.,]5/ })).toHaveCount(1)
      await expect(labelled.locator('svg text', { hasText: /^\s*15\s*$/ })).toHaveCount(1)

      // AND: the travel total sits just above the tallest bar, over its middle
      const tallest = await labelled.locator('rect[data-bar-key]').evaluateAll((rects) =>
        rects
          .map((rect) => rect.getBoundingClientRect())
          .reduce((a, b) => (b.height > a.height ? b : a))
          .toJSON()
      )
      const label = await travel.boundingBox()
      expect(label).not.toBeNull()
      expect(label!.y + label!.height).toBeLessThanOrEqual(tallest.y + 2)
      expect(tallest.y - (label!.y + label!.height)).toBeLessThan(16)
      const middle = label!.x + label!.width / 2
      expect(middle).toBeGreaterThan(tallest.x)
      expect(middle).toBeLessThan(tallest.x + tallest.width)

      // AND (the control): the chart without the key writes no total
      await expect(plain.locator('svg text', { hasText: /298[.,]4/ })).toHaveCount(0)
    }
  )

  test(
    "APP-CHART-AGGREGATE-COLOR-005: a stacked bar chart with dataLabels true writes each segment's value inside it, and none in a segment too thin to hold it",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: quarterly revenue stacked by channel, where wholesale sold 40 in
      // Q1, a sliver of an 8 340 bar, and 2 700 in Q2
      await startServerWithSchema({
        name: 'chart-stacked-labels',
        tables: [
          {
            name: 'sales',
            fields: [
              { name: 'quarter', type: 'single-line-text' as const },
              { name: 'online_revenue', type: 'number' as const },
              { name: 'store_revenue', type: 'number' as const },
              { name: 'wholesale_revenue', type: 'number' as const },
            ],
            permissions: { read: 'all' as const },
          },
        ],
        pages: [
          {
            name: 'revenue',
            path: '/revenue',
            meta: { lang: 'en-US', title: 'Revenue', description: 'Revenue by channel' },
            components: [
              {
                type: 'chart' as const,
                props: { 'data-testid': 'revenue', className: 'h-80' },
                dataSource: { table: 'sales' },
                chartType: 'bar' as const,
                xAxis: { field: 'quarter' },
                dataLabels: true,
                series: [
                  { field: 'online_revenue', label: 'Online', stack: 'revenue' },
                  { field: 'store_revenue', label: 'In-store', stack: 'revenue' },
                  { field: 'wholesale_revenue', label: 'Wholesale', stack: 'revenue' },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q1', 5200, 3100, 40)",
        "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q2', 6800, 4300, 2700)",
      ])

      // WHEN: the revenue page loads
      await page.goto('/revenue')
      const chart = page.getByTestId('revenue')
      await expect(chart.locator('rect[data-bar-key]')).toHaveCount(6)

      // THEN: every segment with room writes its own value
      for (const value of [
        /5[,.\s\u202f]?200/,
        /3[,.\s\u202f]?100/,
        /6[,.\s\u202f]?800/,
        /4[,.\s\u202f]?300/,
      ]) {
        await expect(chart.locator('svg text', { hasText: value }), String(value)).toHaveCount(1)
      }

      // AND: the Q2 wholesale value sits inside its own segment
      const wholesaleQ2 = chart.locator('svg text', { hasText: /2[,.\s\u202f]?700/ })
      await expect(wholesaleQ2).toHaveCount(1)
      const segments = await chart
        .locator('rect[data-series-field="wholesale_revenue"]')
        .evaluateAll((rects) => rects.map((rect) => rect.getBoundingClientRect().toJSON()))
      const box = await wholesaleQ2.boundingBox()
      expect(box).not.toBeNull()
      const centre = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
      expect(
        segments.some(
          (s) =>
            centre.x > s.x &&
            centre.x < s.x + s.width &&
            centre.y > s.y &&
            centre.y < s.y + s.height
        )
      ).toBe(true)

      // AND: the Q1 wholesale sliver writes nothing over its neighbours
      await expect(chart.locator('svg text', { hasText: /^\s*40\s*$/ })).toHaveCount(0)
    }
  )

  // A value written inside a stacked segment is drawn in the foreground colour over a halo of the
  // background, so it reads on any fill a palette or an author picks.
  test(
    "APP-CHART-AGGREGATE-COLOR-006: a value written inside a stacked segment is drawn in the foreground colour over a halo of the background, whatever the segment's colour",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: quarterly revenue stacked by channel, one series in the
      // default palette and one in an author's pale yellow
      await startServerWithSchema({
        name: 'chart-stacked-halo',
        tables: [
          {
            name: 'sales',
            fields: [
              { name: 'quarter', type: 'single-line-text' as const },
              { name: 'online_revenue', type: 'number' as const },
              { name: 'store_revenue', type: 'number' as const },
            ],
            permissions: { read: 'all' as const },
          },
        ],
        pages: [
          {
            name: 'revenue',
            path: '/revenue',
            meta: { lang: 'en-US', title: 'Revenue', description: 'Revenue by channel' },
            components: [
              {
                type: 'chart' as const,
                props: { 'data-testid': 'revenue', className: 'h-80' },
                dataSource: { table: 'sales' },
                chartType: 'bar' as const,
                xAxis: { field: 'quarter' },
                dataLabels: true,
                series: [
                  { field: 'online_revenue', label: 'Online', stack: 'revenue' },
                  { field: 'store_revenue', label: 'In-store', color: '#fde047', stack: 'revenue' },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO sales (quarter, online_revenue, store_revenue) VALUES ('Q1', 5200, 3100)",
        "INSERT INTO sales (quarter, online_revenue, store_revenue) VALUES ('Q2', 6800, 4300)",
      ])

      // WHEN: the revenue page loads
      await page.goto('/revenue')
      const chart = page.getByTestId('revenue')
      await expect(chart.locator('rect[data-bar-key]')).toHaveCount(4)

      for (const value of [/5[,.\s\u202f]?200/, /4[,.\s\u202f]?300/]) {
        const text = chart.locator('svg text', { hasText: value })
        await expect(text, String(value)).toHaveCount(1)

        // THEN: its ink is the foreground colour, never the segment's or the background's
        await expectTokenBound(text, 'fill', FOREGROUND)

        // AND: it is outlined in the background colour, painted under the ink, wide enough to read as a halo
        await expectTokenBound(text, 'stroke', BACKGROUND)
        const paint = await text.evaluate((node) => {
          const style = getComputedStyle(node)
          return { order: style.paintOrder, width: Number.parseFloat(style.strokeWidth) }
        })
        expect(paint.order.startsWith('stroke'), String(value)).toBe(true)
        expect(paint.width, String(value)).toBeGreaterThanOrEqual(2)
      }
    }
  )

  // The cartesian chart is one image named by its title, which tells a screen-reader user none of
  // the figures a sighted reader reads on the bars. The figures are therefore also given as a
  // table, hidden on screen, named as the chart is.
  test(
    'APP-CHART-AGGREGATE-COLOR-007: a bar chart gives its values to assistive technology as a table named as the chart is, hidden on screen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: spend summed per category as bars
      await startServerWithSchema(
        spendApp([
          {
            chartType: 'bar',
            chartAggregate: { function: 'sum', field: 'amount', groupBy: 'category' },
            props: {
              'data-testid': 'chart-0',
              'aria-label': 'Spend by category',
              className: 'h-64',
            },
          },
        ])
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the review page loads
      await page.goto('/review')
      const chart = page.getByTestId('chart-0')
      await expect(chart.locator('rect[data-bar-key]')).toHaveCount(3)
      await expect(chart.getByRole('img', { name: 'Spend by category' })).toBeVisible()

      // THEN: a table named as the chart is lists each category with its total
      const table = chart.getByRole('table', { name: 'Spend by category' })
      await expect(table).toHaveCount(1)
      await expect(table.getByRole('row', { name: /Travel.*298[.,]4/ })).toHaveCount(1)
      await expect(table.getByRole('row', { name: /Meals.*64[.,]5/ })).toHaveCount(1)
      await expect(table.getByRole('row', { name: /Software.*15/ })).toHaveCount(1)

      // AND: it takes no room on screen
      const box = await table.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.width * box!.height).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-CHART-AGGREGATE-COLOR-REGRESSION: a spend review paints its bars in a declared colour and keeps slice labels off a legend-led donut',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin, executeQuery }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-CHART-AGGREGATE-COLOR-001: an aggregate bar chart paints every bar in its chartAggregate colour, and one without it keeps the palette colour', async () => {
        // GIVEN: a bar chart counting expenses per category, coloured with the
        // success role, beside the same chart with no colour declared
        const counted = {
          chartType: 'bar',
          chartAggregate: { function: 'count', groupBy: 'category' },
        }
        await startServerWithSchema(
          spendApp([
            { ...counted, chartAggregate: { ...counted.chartAggregate, color: 'success' } },
            counted,
          ])
        )
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery(SEED)

        // WHEN: the review page loads
        await page.goto('/review')
        const bars = page.getByTestId('chart-0').locator('rect[data-bar-key]')
        const control = page.getByTestId('chart-1').locator('rect[data-bar-key]')
        await expect(bars).toHaveCount(3)
        await expect(control).toHaveCount(3)

        // THEN: each of the three bars is filled with the success colour
        for (const index of [0, 1, 2]) {
          await expectTokenBound(bars.nth(index), 'fill', SUCCESS)
        }

        // AND: the control chart's bars are not — the colour came from the key
        await expectTokenNotBound(control.first(), 'fill', SUCCESS)
      })

      await test.step('APP-CHART-AGGREGATE-COLOR-002: dataLabels false keeps the slice labels off a donut, and a donut without it keeps them', async () => {
        // GIVEN: two donuts of spend per category, the first with its slice labels off
        const donut = {
          chartType: 'donut',
          chartAggregate: { function: 'sum', field: 'amount', groupBy: 'category' },
          legend: { visible: true, position: 'right' },
        }
        await startServerWithSchema(spendApp([{ ...donut, dataLabels: false }, donut]))
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        // SEED is already in the database the first step seeded.

        // WHEN: the review page loads
        await page.goto('/review')

        // THEN: both donuts have drawn their three slices — the rows have arrived
        await expect(page.getByTestId('chart-0').locator('path[data-arc-key]')).toHaveCount(3)
        await expect(page.getByTestId('chart-1').locator('path[data-arc-key]')).toHaveCount(3)

        // AND: the control donut writes the category names on its ring, which is
        // what proves the absence asserted next is not a locator that matches nothing
        await expect(
          page.getByTestId('chart-1').locator('svg text', { hasText: 'Travel' })
        ).toHaveCount(1)

        // AND: the first donut's ring carries no category name
        for (const category of CATEGORIES) {
          await expect(
            page.getByTestId('chart-0').locator('svg text', { hasText: category })
          ).toHaveCount(0)
        }

        // AND: its legend still names every category
        for (const category of CATEGORIES) {
          await expect(
            page.getByTestId('chart-0').getByRole('listitem').filter({ hasText: category })
          ).toBeVisible()
        }
      })

      await test.step("APP-CHART-AGGREGATE-COLOR-004: a bar chart with dataLabels true writes each bar's value just above its end", async () => {
        const summed = {
          chartType: 'bar',
          chartAggregate: { function: 'sum', field: 'amount', groupBy: 'category' },
        }
        await startServerWithSchema(spendApp([{ ...summed, dataLabels: true }, summed]))
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await page.goto('/review')
        const labelled = page.getByTestId('chart-0')
        const plain = page.getByTestId('chart-1')
        await expect(labelled.locator('rect[data-bar-key]')).toHaveCount(3)
        await expect(plain.locator('rect[data-bar-key]')).toHaveCount(3)
        const travel = labelled.locator('svg text', { hasText: /298[.,]4/ })
        await expect(travel).toHaveCount(1)
        await expect(labelled.locator('svg text', { hasText: /64[.,]5/ })).toHaveCount(1)
        await expect(labelled.locator('svg text', { hasText: /^\s*15\s*$/ })).toHaveCount(1)
        const tallest = await labelled.locator('rect[data-bar-key]').evaluateAll((rects) =>
          rects
            .map((rect) => rect.getBoundingClientRect())
            .reduce((a, b) => (b.height > a.height ? b : a))
            .toJSON()
        )
        const label = await travel.boundingBox()
        expect(label).not.toBeNull()
        expect(label!.y + label!.height).toBeLessThanOrEqual(tallest.y + 2)
        expect(tallest.y - (label!.y + label!.height)).toBeLessThan(16)
        const middle = label!.x + label!.width / 2
        expect(middle).toBeGreaterThan(tallest.x)
        expect(middle).toBeLessThan(tallest.x + tallest.width)
        await expect(plain.locator('svg text', { hasText: /298[.,]4/ })).toHaveCount(0)
      })

      await test.step('APP-CHART-AGGREGATE-COLOR-007: a bar chart gives its values as a hidden table named as the chart is', async () => {
        await startServerWithSchema(
          spendApp([
            {
              chartType: 'bar',
              chartAggregate: { function: 'sum', field: 'amount', groupBy: 'category' },
              props: {
                'data-testid': 'chart-0',
                'aria-label': 'Spend by category',
                className: 'h-64',
              },
            },
          ])
        )
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await page.goto('/review')
        const chart = page.getByTestId('chart-0')
        await expect(chart.locator('rect[data-bar-key]')).toHaveCount(3)
        await expect(chart.getByRole('img', { name: 'Spend by category' })).toBeVisible()
        const table = chart.getByRole('table', { name: 'Spend by category' })
        await expect(table).toHaveCount(1)
        await expect(table.getByRole('row', { name: /Travel.*298[.,]4/ })).toHaveCount(1)
        await expect(table.getByRole('row', { name: /Meals.*64[.,]5/ })).toHaveCount(1)
        await expect(table.getByRole('row', { name: /Software.*15/ })).toHaveCount(1)
        const box = await table.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.width * box!.height).toBeLessThanOrEqual(1)
      })

      await test.step('APP-CHART-AGGREGATE-COLOR-003: a coloured aggregate bar chart keeps the aggregate drawing — its month axis, its currency axis and no series legend', async () => {
        await emptyAppTables(executeQuery)
        // GIVEN: two bar charts of the claims summed per month and read in
        // euros, the first coloured with the success role, the second not
        const monthly = {
          chartType: 'bar' as const,
          chartAggregate: {
            function: 'sum' as const,
            field: 'amount',
            groupBy: 'spent_on',
            interval: 'month' as const,
          },
          yAxis: { field: 'amount', format: 'currency' as const },
        }
        await startServerWithSchema({
          name: 'chart-aggregate-color-axes',
          design: { colors: { success: 'oklch(0.52 0.12 155)' } },
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              name: 'claims',
              fields: [
                { name: 'description', type: 'single-line-text' as const },
                { name: 'spent_on', type: 'date' as const },
                { name: 'amount', type: 'decimal' as const },
              ],
            },
          ],
          pages: [
            {
              name: 'review',
              path: '/review',
              meta: { lang: 'en-US', title: 'Claims review', description: 'Claims by month' },
              components: [
                {
                  type: 'chart' as const,
                  props: { 'data-testid': 'chart-coloured', className: 'h-64' },
                  dataSource: { table: 'claims' },
                  ...monthly,
                  chartAggregate: { ...monthly.chartAggregate, color: 'success' as const },
                },
                {
                  type: 'chart' as const,
                  props: { 'data-testid': 'chart-plain', className: 'h-64' },
                  dataSource: { table: 'claims' },
                  ...monthly,
                },
              ],
            },
          ],
        })
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery([
          "INSERT INTO claims (description, spent_on, amount) VALUES ('Train to Lyon', '2026-07-08', 86.4)",
          "INSERT INTO claims (description, spent_on, amount) VALUES ('Hotel, two nights', '2026-08-19', 212)",
          "INSERT INTO claims (description, spent_on, amount) VALUES ('Client lunch', '2026-09-03', 64.5)",
        ])

        // WHEN: the review page loads
        await page.goto('/review')
        const coloured = page.getByTestId('chart-coloured')
        const plain = page.getByTestId('chart-plain')
        await expect(plain.locator('rect[data-bar-key]')).toHaveCount(3)
        await expect(coloured.locator('rect[data-bar-key]')).toHaveCount(3)

        // THEN: the coloured chart's bars are in the success colour
        await expectTokenBound(coloured.locator('rect[data-bar-key]').first(), 'fill', SUCCESS)

        // AND: it writes exactly the axis labels the uncoloured chart writes —
        // the months by name and the amounts as currency
        const labels = (chart: typeof plain) =>
          chart
            .locator('svg text')
            .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
        const plainLabels = await labels(plain)
        expect(plainLabels).toContain('Jul')
        expect(plainLabels).toContain('$200')
        expect(await labels(coloured)).toEqual(plainLabels)

        // AND: no series name leaks into it as a legend
        await expect(coloured.getByText('__aggregate')).toHaveCount(0)
      })

      await test.step("APP-CHART-AGGREGATE-COLOR-005: a stacked bar chart writes each segment's value inside it when it fits", async () => {
        await startServerWithSchema(
          {
            name: 'chart-stacked-labels',
            tables: [
              {
                name: 'sales',
                fields: [
                  { name: 'quarter', type: 'single-line-text' as const },
                  { name: 'online_revenue', type: 'number' as const },
                  { name: 'store_revenue', type: 'number' as const },
                  { name: 'wholesale_revenue', type: 'number' as const },
                ],
                permissions: { read: 'all' as const },
              },
            ],
            pages: [
              {
                name: 'revenue',
                path: '/revenue',
                meta: { lang: 'en-US', title: 'Revenue', description: 'Revenue by channel' },
                components: [
                  {
                    type: 'chart' as const,
                    props: { 'data-testid': 'revenue', className: 'h-80' },
                    dataSource: { table: 'sales' },
                    chartType: 'bar' as const,
                    xAxis: { field: 'quarter' },
                    dataLabels: true,
                    series: [
                      { field: 'online_revenue', label: 'Online', stack: 'revenue' },
                      { field: 'store_revenue', label: 'In-store', stack: 'revenue' },
                      { field: 'wholesale_revenue', label: 'Wholesale', stack: 'revenue' },
                    ],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery([
          "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q1', 5200, 3100, 40)",
          "INSERT INTO sales (quarter, online_revenue, store_revenue, wholesale_revenue) VALUES ('Q2', 6800, 4300, 2700)",
        ])
        await page.goto('/revenue')
        const chart = page.getByTestId('revenue')
        await expect(chart.locator('rect[data-bar-key]')).toHaveCount(6)
        for (const value of [
          /5[,.\s\u202f]?200/,
          /3[,.\s\u202f]?100/,
          /6[,.\s\u202f]?800/,
          /4[,.\s\u202f]?300/,
        ]) {
          await expect(chart.locator('svg text', { hasText: value }), String(value)).toHaveCount(1)
        }
        const wholesaleQ2 = chart.locator('svg text', { hasText: /2[,.\s\u202f]?700/ })
        await expect(wholesaleQ2).toHaveCount(1)
        const segments = await chart
          .locator('rect[data-series-field="wholesale_revenue"]')
          .evaluateAll((rects) => rects.map((rect) => rect.getBoundingClientRect().toJSON()))
        const box = await wholesaleQ2.boundingBox()
        expect(box).not.toBeNull()
        const centre = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
        expect(
          segments.some(
            (segment) =>
              centre.x > segment.x &&
              centre.x < segment.x + segment.width &&
              centre.y > segment.y &&
              centre.y < segment.y + segment.height
          )
        ).toBe(true)
        await expect(chart.locator('svg text', { hasText: /^\s*40\s*$/ })).toHaveCount(0)
      })

      await test.step('APP-CHART-AGGREGATE-COLOR-006: a value inside a segment is foreground ink over a background halo', async () => {
        await startServerWithSchema(
          {
            name: 'chart-stacked-halo',
            tables: [
              {
                name: 'sales',
                fields: [
                  { name: 'quarter', type: 'single-line-text' as const },
                  { name: 'online_revenue', type: 'number' as const },
                  { name: 'store_revenue', type: 'number' as const },
                ],
                permissions: { read: 'all' as const },
              },
            ],
            pages: [
              {
                name: 'revenue',
                path: '/revenue',
                meta: { lang: 'en-US', title: 'Revenue', description: 'Revenue by channel' },
                components: [
                  {
                    type: 'chart' as const,
                    props: { 'data-testid': 'revenue', className: 'h-80' },
                    dataSource: { table: 'sales' },
                    chartType: 'bar' as const,
                    xAxis: { field: 'quarter' },
                    dataLabels: true,
                    series: [
                      { field: 'online_revenue', label: 'Online', stack: 'revenue' },
                      {
                        field: 'store_revenue',
                        label: 'In-store',
                        color: '#fde047',
                        stack: 'revenue',
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery([
          "INSERT INTO sales (quarter, online_revenue, store_revenue) VALUES ('Q1', 5200, 3100)",
          "INSERT INTO sales (quarter, online_revenue, store_revenue) VALUES ('Q2', 6800, 4300)",
        ])
        await page.goto('/revenue')
        const chart = page.getByTestId('revenue')
        await expect(chart.locator('rect[data-bar-key]')).toHaveCount(4)
        for (const value of [/5[,.\s\u202f]?200/, /4[,.\s\u202f]?300/]) {
          const text = chart.locator('svg text', { hasText: value })
          await expect(text, String(value)).toHaveCount(1)
          await expectTokenBound(text, 'fill', FOREGROUND)
          await expectTokenBound(text, 'stroke', BACKGROUND)
          const paint = await text.evaluate((node) => {
            const style = getComputedStyle(node)
            return { order: style.paintOrder, width: Number.parseFloat(style.strokeWidth) }
          })
          expect(paint.order.startsWith('stroke'), String(value)).toBe(true)
          expect(paint.width, String(value)).toBeGreaterThanOrEqual(2)
        }
      })
    }
  )
})
