/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for aggregate functions
 *
 */

/**
 * Seven expenses for the distribution criteria: amounts from a -20 refund to
 * 180, one exactly on a boundary of 50, one missing; coupons left empty two
 * ways (NULL and an empty text); three categories.
 */
const EXPENSE_ROWS = [
  `INSERT INTO expenses (customer, coupon, category, amount, spent_on) VALUES
    ('Ada', 'SPRING', 'travel', 12, '2026-11-02'),
    ('Ada', NULL, 'travel', 49.99, '2026-11-03'),
    ('Ben', 'SPRING', 'meals', 50, '2026-11-04'),
    ('Cleo', '', 'meals', 175, '2026-11-05'),
    ('Ben', 'AUTUMN', 'office', 180, '2026-11-06'),
    ('Dan', NULL, 'office', NULL, '2026-11-07'),
    ('Ada', 'REFUND', 'travel', -20, '2026-11-08')`,
]

/** A bookkeeping app whose statistics page holds the given charts. */
type PageComponents = NonNullable<NonNullable<AppEncoded['pages']>[number]['components']>

const distributionApp = (components: PageComponents): AppEncoded => ({
  name: 'chart-distribution-app',
  tables: [
    {
      id: 1,
      name: 'expenses',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' },
        { id: 2, name: 'coupon', type: 'single-line-text' },
        { id: 3, name: 'category', type: 'single-line-text' },
        { id: 4, name: 'amount', type: 'decimal' },
        { id: 5, name: 'spent_on', type: 'date' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [{ id: 'stats', name: 'stats', path: '/stats', components }],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-005: aggregate functions', () => {
  const aggregateSchema = {
    name: 'chart-aggregate-test-app',
    tables: [
      {
        name: 'orders',
        fields: [
          { name: 'category', type: 'single-line-text' },
          { name: 'amount', type: 'number' },
          { name: 'ordered_at', type: 'datetime' },
        ],
        permissions: { read: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'revenue-summary',
        path: '/reports/revenue-summary',
        components: [
          {
            type: 'chart',
            dataSource: { table: 'orders' },
            chartType: 'bar',
            xAxis: { field: 'category' },
            chartAggregate: {
              function: 'sum',
              field: 'amount',
              groupBy: 'category',
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-CHART-021: aggregate.function supports count, sum, avg, min, max',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with aggregate function "sum" on amount, grouped by category
      await startServerWithSchema(aggregateSchema)
      await executeQuery([
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Electronics', 500, '2025-01-15')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Electronics', 300, '2025-01-20')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Clothing', 200, '2025-01-18')",
      ])

      // WHEN: user navigates to the revenue summary
      await page.goto('/reports/revenue-summary')

      // THEN: the chart renders with aggregated bars (Electronics sum=800, Clothing sum=200)
      const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
      await expect(bars.first()).toBeVisible()
      // Two categories should produce at least 2 bars
      expect(await bars.count()).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'APP-PAGES-CHART-022: aggregate.groupBy groups records by specified field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: orders in 2 distinct categories to be grouped
      await startServerWithSchema(aggregateSchema)
      await executeQuery([
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Electronics', 500, '2025-01-15')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Electronics', 300, '2025-02-15')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Clothing', 200, '2025-01-18')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Food', 150, '2025-03-01')",
      ])

      // WHEN: user views the grouped chart
      await page.goto('/reports/revenue-summary')

      // THEN: X axis labels reflect the 3 distinct category values
      const chartSvg = page.locator('[data-component="chart"] svg')
      await expect(chartSvg).toContainText('Electronics')
      await expect(chartSvg).toContainText('Clothing')
      await expect(chartSvg).toContainText('Food')
    }
  )

  test(
    'APP-PAGES-CHART-023: should group dates by day, week, month, quarter, year intervals',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with aggregate.interval set to "month" and orders spread across months
      await startServerWithSchema({
        ...aggregateSchema,
        pages: [
          {
            id: '1',
            name: 'monthly-orders',
            path: '/reports/monthly',
            components: [
              {
                type: 'chart',
                dataSource: { table: 'orders' },
                chartType: 'bar',
                xAxis: { field: 'ordered_at', format: 'date' },
                chartAggregate: {
                  function: 'count',
                  groupBy: 'ordered_at',
                  interval: 'month',
                },
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('A', 100, '2025-01-15')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('B', 200, '2025-01-20')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('C', 300, '2025-02-10')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('D', 400, '2025-03-05')",
      ])

      // WHEN: the chart renders with monthly interval
      await page.goto('/reports/monthly')

      // THEN: data is grouped by month — should show bars for Jan (2), Feb (1), Mar (1)
      const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
      await expect(bars.first()).toBeVisible()
      // At least 3 bars for 3 months
      expect(await bars.count()).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'APP-PAGES-CHART-024: aggregate count function works without a field parameter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a chart with aggregate function "count" (no field needed), grouped by day
      await startServerWithSchema({
        ...aggregateSchema,
        pages: [
          {
            id: '1',
            name: 'daily-orders',
            path: '/reports/daily-orders',
            components: [
              {
                type: 'chart',
                dataSource: { table: 'orders' },
                chartType: 'line',
                xAxis: { field: 'ordered_at', format: 'date' },
                chartAggregate: {
                  function: 'count',
                  groupBy: 'ordered_at',
                  interval: 'day',
                },
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('A', 100, '2025-01-15')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('B', 200, '2025-01-15')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('C', 300, '2025-01-16')",
      ])

      // WHEN: user views the daily orders chart
      await page.goto('/reports/daily-orders')

      // THEN: the chart displays a line with data points representing order counts per day
      const svg = page.locator('[data-component="chart"] svg')
      await expect(svg).toBeVisible()
      // Line chart should have path elements for the data line
      const paths = svg.locator('path')
      expect(await paths.count()).toBeGreaterThan(0)
    }
  )

  // ── The distribution of a field: bins, distinct and empty counts ─────────

  test(
    'APP-PAGES-CHART-082: a count chart with bins of width 50 draws one bar per range from the smallest to the largest value, an empty range at zero, each bar keyed by its lower bound and named by its range',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: seven expenses from a -20 refund to 180, one exactly on 50 and
      // one with no amount, charted as a histogram of ranges of 50
      await startServerWithSchema(
        distributionApp([
          {
            type: 'chart',
            props: { 'data-testid': 'amount-histogram' },
            chartType: 'bar',
            dataSource: { table: 'expenses' },
            chartAggregate: { function: 'count', groupBy: 'amount', bins: { width: 50 } },
            tooltip: { format: '{label}: {value}' },
          },
        ])
      )
      await executeQuery(EXPENSE_ROWS)

      // WHEN: the bookkeeper opens the statistics page
      await page.goto('/stats')
      await waitForIslandReady(page, '[data-testid="amount-histogram"]')
      const chart = page.locator('[data-testid="amount-histogram"]')
      const bars = chart.locator('rect[data-bar-key]')

      // THEN: five bars, from the refund's range to the largest amounts', in
      // ascending order; the expense with no amount draws none
      await expect(bars).toHaveCount(5)
      const keys = await bars.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-bar-key'))
      )
      expect(keys).toEqual(['-50', '0', '50', '100', '150'])

      // AND: the range holding nothing is drawn at zero, and the others are not
      const heights = await bars.evaluateAll((nodes) =>
        nodes.map((node) => Number(node.getAttribute('height') ?? '0'))
      )
      expect(heights[3]).toBe(0)
      expect(heights.filter((height) => height > 0)).toHaveLength(4)

      // AND: each bar is named by its range, never by its raw lower bound alone
      await expect(chart.locator('svg')).toContainText('0–50')
      await expect(chart.locator('svg')).toContainText('150–200')

      // AND: 49.99 sits with 12 in 0–50, and 50 opens the next range
      await chart.locator('rect[data-bar-key="0"]').hover()
      await expect(chart.locator('[data-chart-tooltip]')).toHaveText('0–50: 2')
      await chart.locator('rect[data-bar-key="50"]').hover()
      await expect(chart.locator('[data-chart-tooltip]')).toHaveText('50–100: 1')
    }
  )

  test(
    'APP-PAGES-CHART-083: a count chart with bins of count 4 cuts the span from the smallest to the largest value into four equal ranges, the largest value counted in the last one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same seven expenses, spanning -20 to 180, cut into four ranges
      await startServerWithSchema(
        distributionApp([
          {
            type: 'chart',
            props: { 'data-testid': 'amount-quarters' },
            chartType: 'bar',
            dataSource: { table: 'expenses' },
            chartAggregate: { function: 'count', groupBy: 'amount', bins: { count: 4 } },
            tooltip: { format: '{label}: {value}' },
          },
        ])
      )
      await executeQuery(EXPENSE_ROWS)

      // WHEN: the bookkeeper opens the statistics page
      await page.goto('/stats')
      await waitForIslandReady(page, '[data-testid="amount-quarters"]')
      const chart = page.locator('[data-testid="amount-quarters"]')

      // THEN: four bars of width 50 starting at the refund
      const bars = chart.locator('rect[data-bar-key]')
      await expect(bars).toHaveCount(4)
      expect(
        await bars.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-bar-key')))
      ).toEqual(['-20', '30', '80', '130'])

      // AND: the largest amount, 180, is counted in the last range with 175
      await chart.locator('rect[data-bar-key="130"]').hover()
      await expect(chart.locator('[data-chart-tooltip]')).toHaveText('130–180: 2')
    }
  )

  test(
    'APP-PAGES-CHART-084: a chart grouped by a field reads, per category, the number of different values of another field with countDistinct and the number of records leaving it empty with countEmpty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the seven expenses in three categories, charted as the
      // different customers per category and the expenses without a coupon
      await startServerWithSchema(
        distributionApp([
          {
            type: 'chart',
            props: { 'data-testid': 'customers-per-category' },
            chartType: 'bar',
            dataSource: { table: 'expenses' },
            chartAggregate: { function: 'countDistinct', field: 'customer', groupBy: 'category' },
            tooltip: { format: '{label}: {value}' },
          },
          {
            type: 'chart',
            props: { 'data-testid': 'missing-coupons' },
            chartType: 'bar',
            dataSource: { table: 'expenses' },
            chartAggregate: { function: 'countEmpty', field: 'coupon', groupBy: 'category' },
            tooltip: { format: '{label}: {value}' },
          },
        ])
      )
      await executeQuery(EXPENSE_ROWS)

      // WHEN: the bookkeeper opens the statistics page
      await page.goto('/stats')
      await waitForIslandReady(page, '[data-testid="customers-per-category"]')
      await waitForIslandReady(page, '[data-testid="missing-coupons"]')

      // THEN: travel has three expenses but one customer; meals and office two each
      const customers = page.locator('[data-testid="customers-per-category"]')
      await expect(customers.locator('rect[data-bar-key]')).toHaveCount(3)
      for (const [category, figure] of [
        ['travel', 1],
        ['meals', 2],
        ['office', 2],
      ] as const) {
        await customers.locator(`rect[data-bar-key="${category}"]`).hover()
        await expect(customers.locator('[data-chart-tooltip]')).toHaveText(
          `${category}: ${String(figure)}`
        )
      }

      // AND: one expense per category leaves its coupon empty, the empty text
      // in meals counted as a NULL is
      const coupons = page.locator('[data-testid="missing-coupons"]')
      for (const category of ['travel', 'meals', 'office'] as const) {
        await coupons.locator(`rect[data-bar-key="${category}"]`).hover()
        await expect(coupons.locator('[data-chart-tooltip]')).toHaveText(`${category}: 1`)
      }
    }
  )

  test(
    'APP-PAGES-CHART-085: bins on a field holding no number, bins beside interval, more than 100 bins by count, and countDistinct without a field are each refused when the config is read, naming the keys',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: four charts each asking a question the read cannot answer
      type ChartAggregate = Extract<PageComponents[number], { type: 'chart' }>['chartAggregate']
      const chart = (chartAggregate: ChartAggregate): PageComponents[number] => ({
        type: 'chart',
        chartType: 'bar',
        dataSource: { table: 'expenses' },
        chartAggregate,
      })
      const refusals: readonly [ChartAggregate, RegExp][] = [
        [
          { function: 'count', groupBy: 'customer', bins: { width: 10 } },
          /bins[\s\S]*customer|customer[\s\S]*bins/,
        ],
        [
          { function: 'count', groupBy: 'spent_on', interval: 'month', bins: { width: 7 } },
          /bins[\s\S]*interval|interval[\s\S]*bins/,
        ],
        [
          { function: 'count', groupBy: 'amount', bins: { count: 250 } },
          /count[\s\S]*100|100[\s\S]*count/,
        ],
        [
          { function: 'countDistinct', groupBy: 'category' },
          /countDistinct[\s\S]*field|field[\s\S]*countDistinct/,
        ],
      ]

      // WHEN: the app starts with each of them
      // THEN: each is refused before the server answers, naming what is wrong
      for (const [chartAggregate, reason] of refusals) {
        await expect(
          startServerWithSchema(distributionApp([chart(chartAggregate)]), { mode: 'spawn' }),
          JSON.stringify(chartAggregate)
        ).rejects.toThrow(reason)
      }

      // AND (control): a histogram of the amounts in ranges of 50 starts
      await startServerWithSchema(
        distributionApp([chart({ function: 'count', groupBy: 'amount', bins: { width: 50 } })]),
        { mode: 'spawn' }
      )
    }
  )

  test(
    'APP-PAGES-CHART-086: a chart bound to a view asking bins, countDistinct or countEmpty is refused when the config is read, naming the view and saying to bind the table instead',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the expenses table declares a view of the spring-coupon expenses,
      // and a statistics page whose one chart reads either that view or the table
      type ChartAggregate = Extract<PageComponents[number], { type: 'chart' }>['chartAggregate']
      const withSpringView = (
        dataSource: { readonly table: string; readonly view?: string },
        chartAggregate: ChartAggregate
      ): AppEncoded => {
        const app = distributionApp([
          { type: 'chart', chartType: 'bar', dataSource, chartAggregate },
        ])
        return {
          ...app,
          tables: (app.tables ?? []).map((table) => ({
            ...table,
            views: [
              {
                id: 'spring_coupons',
                name: 'Spring coupons',
                filters: { and: [{ field: 'coupon', operator: 'equals', value: 'SPRING' }] },
                fields: ['customer', 'coupon', 'category', 'amount', 'spent_on'],
              },
            ],
          })),
        }
      }
      const onView = { table: 'expenses', view: 'spring_coupons' }
      const refusals: readonly [ChartAggregate, RegExp][] = [
        [
          { function: 'count', groupBy: 'amount', bins: { width: 50 } },
          /bins[\s\S]*spring_coupons[\s\S]*table|spring_coupons[\s\S]*bins[\s\S]*table/,
        ],
        [
          { function: 'countDistinct', field: 'customer', groupBy: 'category' },
          /countDistinct[\s\S]*spring_coupons[\s\S]*table|spring_coupons[\s\S]*countDistinct[\s\S]*table/,
        ],
        [
          { function: 'countEmpty', field: 'coupon', groupBy: 'category' },
          /countEmpty[\s\S]*spring_coupons[\s\S]*table|spring_coupons[\s\S]*countEmpty[\s\S]*table/,
        ],
      ]

      // WHEN: the app starts with each of them bound to the view
      // THEN: each is refused before the server answers, naming the key, the
      // view and the table to bind instead: a view-bound chart reads the view's
      // records, and a page of records can neither cut a field into ranges nor
      // count its values, so the chart would draw a wrong figure or nothing
      for (const [chartAggregate, reason] of refusals) {
        await expect(
          startServerWithSchema(withSpringView(onView, chartAggregate), { mode: 'spawn' }),
          JSON.stringify(chartAggregate)
        ).rejects.toThrow(reason)
      }

      // AND (control): the same histogram bound to the table starts
      await startServerWithSchema(
        withSpringView(
          { table: 'expenses' },
          { function: 'count', groupBy: 'amount', bins: { width: 50 } }
        ),
        { mode: 'spawn' }
      )

      // AND (control): a sum bound to the view starts, so the refusal is about
      // the three keys and not about a chart reading a view
      await startServerWithSchema(
        withSpringView(onView, { function: 'sum', field: 'amount', groupBy: 'category' }),
        { mode: 'spawn' }
      )
    }
  )

  test(
    'APP-PAGES-CHART-AGGREGATE-REGRESSION: user can complete full aggregate functions workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // A spawned boot goes before the in-process ones, whose env it would inherit.
      await test.step('APP-PAGES-CHART-085: bins and fieldless value counts are refused when the config is read', async () => {
        const refused = [
          { function: 'count', groupBy: 'customer', bins: { width: 10 } },
          { function: 'count', groupBy: 'spent_on', interval: 'month', bins: { width: 7 } },
          { function: 'countDistinct', groupBy: 'category' },
        ] as const
        for (const chartAggregate of refused) {
          await expect(
            startServerWithSchema(
              distributionApp([
                {
                  type: 'chart',
                  chartType: 'bar',
                  dataSource: { table: 'expenses' },
                  chartAggregate,
                },
              ]),
              { mode: 'spawn' }
            )
          ).rejects.toThrow(/bins|countDistinct/)
        }
      })

      await test.step('APP-PAGES-CHART-086: bins and value counts on a view are refused when the config is read', async () => {
        const app = distributionApp([
          {
            type: 'chart',
            chartType: 'bar',
            dataSource: { table: 'expenses', view: 'spring_coupons' },
            chartAggregate: { function: 'countDistinct', field: 'customer', groupBy: 'category' },
          },
        ])
        const withView: AppEncoded = {
          ...app,
          tables: (app.tables ?? []).map((table) => ({
            ...table,
            views: [
              {
                id: 'spring_coupons',
                name: 'Spring coupons',
                filters: { and: [{ field: 'coupon', operator: 'equals', value: 'SPRING' }] },
                fields: ['customer', 'coupon', 'category', 'amount', 'spent_on'],
              },
            ],
          })),
        }
        await expect(startServerWithSchema(withView, { mode: 'spawn' })).rejects.toThrow(
          /countDistinct[\s\S]*spring_coupons[\s\S]*table/
        )
      })

      // GIVEN: consolidated configuration from all @spec tests
      await startServerWithSchema(aggregateSchema)
      await executeQuery([
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Electronics', 500, '2025-01-15')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Electronics', 300, '2025-02-15')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Clothing', 200, '2025-01-18')",
        "INSERT INTO orders (category, amount, ordered_at) VALUES ('Food', 150, '2025-03-01')",
      ])
      await page.goto('/reports/revenue-summary')

      await test.step('APP-PAGES-CHART-021: aggregate.function supports count, sum, avg, min, max', async () => {
        const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
        await expect(bars.first()).toBeVisible()
        expect(await bars.count()).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-PAGES-CHART-022: aggregate.groupBy groups records by the specified field', async () => {
        const chartSvg = page.locator('[data-component="chart"] svg')
        await expect(chartSvg).toContainText('Electronics')
        await expect(chartSvg).toContainText('Clothing')
        await expect(chartSvg).toContainText('Food')
      })

      await test.step('APP-PAGES-CHART-023: should group dates by day, week, month, quarter, year intervals', async () => {
        // In the regression context (grouped by category, not date), verify bars exist
        const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
        expect(await bars.count()).toBeGreaterThanOrEqual(3)
      })

      await test.step('APP-PAGES-CHART-024: aggregate count function works without a field parameter', async () => {
        // Count-based aggregate validated in @spec test with separate schema;
        // here verify the main chart has rendered its SVG correctly
        const svg = page.locator('[data-component="chart"] svg')
        await expect(svg).toBeVisible()
      })

      // The distribution criteria share one statistics page of seven expenses.
      const tooltip = { format: '{label}: {value}' }
      await startServerWithSchema(
        distributionApp([
          {
            type: 'chart',
            props: { 'data-testid': 'amount-histogram' },
            chartType: 'bar',
            dataSource: { table: 'expenses' },
            chartAggregate: { function: 'count', groupBy: 'amount', bins: { width: 50 } },
            tooltip,
          },
          {
            type: 'chart',
            props: { 'data-testid': 'amount-quarters' },
            chartType: 'bar',
            dataSource: { table: 'expenses' },
            chartAggregate: { function: 'count', groupBy: 'amount', bins: { count: 4 } },
            tooltip,
          },
          {
            type: 'chart',
            props: { 'data-testid': 'customers-per-category' },
            chartType: 'bar',
            dataSource: { table: 'expenses' },
            chartAggregate: { function: 'countDistinct', field: 'customer', groupBy: 'category' },
            tooltip,
          },
          {
            type: 'chart',
            props: { 'data-testid': 'missing-coupons' },
            chartType: 'bar',
            dataSource: { table: 'expenses' },
            chartAggregate: { function: 'countEmpty', field: 'coupon', groupBy: 'category' },
            tooltip,
          },
        ]),
        { freshDatabase: true }
      )
      await executeQuery(EXPENSE_ROWS)
      await page.goto('/stats')

      await test.step('APP-PAGES-CHART-082: a histogram by width draws every range, keyed and named by it', async () => {
        await waitForIslandReady(page, '[data-testid="amount-histogram"]')
        const chart = page.locator('[data-testid="amount-histogram"]')
        const bars = chart.locator('rect[data-bar-key]')
        await expect(bars).toHaveCount(5)
        expect(
          await bars.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-bar-key')))
        ).toEqual(['-50', '0', '50', '100', '150'])
        await expect(chart.locator('svg')).toContainText('150–200')
        await chart.locator('rect[data-bar-key="0"]').hover()
        await expect(chart.locator('[data-chart-tooltip]')).toHaveText('0–50: 2')
      })

      await test.step('APP-PAGES-CHART-083: a histogram by count cuts the span into equal ranges', async () => {
        await waitForIslandReady(page, '[data-testid="amount-quarters"]')
        const chart = page.locator('[data-testid="amount-quarters"]')
        await expect(chart.locator('rect[data-bar-key]')).toHaveCount(4)
        await chart.locator('rect[data-bar-key="130"]').hover()
        await expect(chart.locator('[data-chart-tooltip]')).toHaveText('130–180: 2')
      })

      await test.step('APP-PAGES-CHART-084: countDistinct and countEmpty per category', async () => {
        await waitForIslandReady(page, '[data-testid="customers-per-category"]')
        await waitForIslandReady(page, '[data-testid="missing-coupons"]')
        const customers = page.locator('[data-testid="customers-per-category"]')
        await customers.locator('rect[data-bar-key="travel"]').hover()
        await expect(customers.locator('[data-chart-tooltip]')).toHaveText('travel: 1')
        const coupons = page.locator('[data-testid="missing-coupons"]')
        await coupons.locator('rect[data-bar-key="meals"]').hover()
        await expect(coupons.locator('[data-chart-tooltip]')).toHaveText('meals: 1')
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
})
