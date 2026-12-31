/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

/**
 * E2E specs for percentile functions and hour / minute buckets on a chart.
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-CHART-PERCENTILES
 * Source story: docs/user-stories/as-developer/pages/data-components/data-chart.md
 * Source: src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts
 *         → ChartAggregateFunctionSchema (p50 … p99), ChartDateIntervalSchema (minute, hour)
 * Decision: DEC-463
 *
 * The two charts a monitoring page draws: the slow tail of each route (a p95
 * per route, read through the bar tooltip, which prints the figure as the
 * aggregate read answered it) and response time over the last hour, minute
 * by minute (one line vertex per bucket, keyed by the bucket's first instant
 * in `data-point-key`).
 *
 * The server clock is pinned with SOVRIUM_DEV_CLOCK, so `$now-1h` names the
 * same window on every run.
 */

/** The instant the server answers "now" at — on a whole minute. */
const PINNED_NOW = '2026-10-09T15:30:00Z'

/** A performance page and an uptime page over one telemetry table. */
const monitoringApp = (components: readonly Readonly<Record<string, unknown>>[]) =>
  ({
    name: 'chart-percentiles',
    tables: [
      {
        id: 1,
        name: 'transactions',
        permissions: { read: 'all' as const },
        fields: [
          { id: 1, name: 'route', type: 'single-line-text' as const },
          { id: 2, name: 'duration_ms', type: 'decimal' as const },
          { id: 3, name: 'received_at', type: 'datetime' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'monitoring',
        path: '/monitoring',
        meta: { lang: 'en-US', title: 'Monitoring', description: 'Latency and uptime' },
        components: components.map((component) => ({
          type: 'chart' as const,
          dataSource: { table: 'transactions' },
          ...component,
        })),
      },
    ],
  }) as never

/**
 * Eleven order reads taking 10 to 110 ms — interpolated p95 105, nearest-rank
 * 110 — and one checkout taking 480 ms.
 */
const ROUTE_ROWS = [
  `INSERT INTO transactions (route, duration_ms, received_at) VALUES ${[
    ...[10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110].map(
      (ms) => `('GET /api/orders', ${ms}, '2026-10-09T14:00:00.000Z')`
    ),
    `('POST /api/checkout', 480, '2026-10-09T14:00:00.000Z')`,
  ].join(', ')}`,
]

/** Six health checks of one day across 13:00, 14:00 and 16:00 UTC. */
const HOURLY_ROWS = [
  `INSERT INTO transactions (route, duration_ms, received_at) VALUES
    ('GET /health', 12, '2026-10-09T13:05:00.000Z'),
    ('GET /health', 18, '2026-10-09T13:59:59.000Z'),
    ('GET /health', 30, '2026-10-09T14:00:00.000Z'),
    ('GET /health', 50, '2026-10-09T14:00:30.000Z'),
    ('GET /health', 25, '2026-10-09T14:01:10.000Z'),
    ('GET /health', 40, '2026-10-09T16:45:00.000Z')`,
]

/**
 * Five checks around the pinned 15:30: one 80 minutes old, outside the last
 * hour, and four inside it — two of them in the minute 15:05.
 */
const LAST_HOUR_ROWS = [
  `INSERT INTO transactions (route, duration_ms, received_at) VALUES
    ('GET /health', 90, '2026-10-09T14:10:00.000Z'),
    ('GET /health', 22, '2026-10-09T14:45:00.000Z'),
    ('GET /health', 31, '2026-10-09T15:05:00.000Z'),
    ('GET /health', 35, '2026-10-09T15:05:40.000Z'),
    ('GET /health', 28, '2026-10-09T15:20:00.000Z')`,
]

const P95_BY_ROUTE = {
  props: { 'data-testid': 'p95-by-route' },
  chartType: 'bar',
  chartAggregate: { function: 'p95', field: 'duration_ms', groupBy: 'route' },
  tooltip: { format: '{label}: p95 {value} ms' },
}

const countPer = (interval: string, testId: string) => ({
  props: { 'data-testid': testId },
  chartType: 'line',
  chartAggregate: { function: 'count', groupBy: 'received_at', interval },
})

const LAST_HOUR_PER_MINUTE = {
  props: { 'data-testid': 'last-hour-per-minute' },
  chartType: 'line',
  dataSource: {
    table: 'transactions',
    filter: [{ field: 'received_at', operator: 'gte', value: '$now-1h' }],
  },
  chartAggregate: {
    function: 'avg',
    field: 'duration_ms',
    groupBy: 'received_at',
    interval: 'minute',
  },
}

/** The bucket keys a line chart drew, in order. */
const pointKeys = async (page: Page, testId: string): Promise<readonly string[]> =>
  page
    .locator(`[data-testid="${testId}"] [data-point-key]`)
    .evaluateAll((points) => points.map((point) => point.getAttribute('data-point-key') ?? ''))

/**
 * An hourly chart of the health checks, its X axis declared as dates — the shape
 * a monitoring page draws. `styled` adds the one `series` entry that names the
 * line, which routes the chart through the series canvas rather than the plain one.
 */
const hourlyDated = (testId: string, chartType: 'line' | 'bar', styled: boolean) => ({
  props: { 'data-testid': testId },
  chartType,
  chartAggregate: {
    function: 'avg',
    field: 'duration_ms',
    groupBy: 'received_at',
    interval: 'hour',
  },
  xAxis: { field: 'received_at', format: 'date' },
  ...(styled ? { series: [{ field: 'duration_ms', label: 'Average (ms)' }] } : {}),
})

/** Two health checks either side of midnight UTC: 22:00 on the 9th and 01:00 on the 10th. */
const MIDNIGHT_ROWS = [
  `INSERT INTO transactions (route, duration_ms, received_at) VALUES
    ('GET /health', 20, '2026-10-09T22:10:00.000Z'),
    ('GET /health', 30, '2026-10-10T01:20:00.000Z')`,
]

/**
 * Every text a chart's SVG draws — its axis tick labels among them — once the
 * plot has been measured and drawn (an island is ready before its SVG is).
 */
const svgTexts = async (page: Page, testId: string): Promise<readonly string[]> => {
  const texts = page.locator(`[data-testid="${testId}"] svg text`)
  await expect(texts.first()).toBeAttached()
  return texts.evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()))
}

/** A raw ISO instant, as a bucket key prints when nobody formats it. */
const ISO_INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

// ── Time placed as time: empty buckets drawn, gaps kept ─────────────────────
//
// By default a bucket holding no record is not drawn, and the buckets that are drawn sit one
// category apart whatever time separates them: "Errors per hour, last 24 hours" would show a quiet
// day with two bursts as two fat bars side by side. `chartAggregate.fillEmpty` draws every bucket
// of the window, and `xAxis.scale: time` places each bucket at its instant.

/** Two errors in the last day — 09:12 and 13:40 — around the pinned 15:30. */
const LAST_DAY_ROWS = [
  `INSERT INTO transactions (route, duration_ms, received_at) VALUES
    ('POST /api/checkout', 5000, '2026-10-09T09:12:00.000Z'),
    ('POST /api/checkout', 5000, '2026-10-09T13:40:00.000Z')`,
]

/** Requests per hour over the last 24 hours, every hour drawn. */
const LAST_DAY_PER_HOUR = {
  props: { 'data-testid': 'last-day-per-hour' },
  chartType: 'bar',
  dataSource: {
    table: 'transactions',
    filter: [{ field: 'received_at', operator: 'gte', value: '$now-24h' }],
  },
  chartAggregate: {
    function: 'count',
    groupBy: 'received_at',
    interval: 'hour',
    fillEmpty: true,
  },
  tooltip: { format: '{label}: {value}' },
}

/** Three bursts: 18:00 on the 19th, then 15:00 and 18:00 on the 21st. */
const BURST_ROWS = [
  `INSERT INTO transactions (route, duration_ms, received_at) VALUES
    ('GET /health', 40, '2026-10-19T18:10:00.000Z'),
    ('GET /health', 40, '2026-10-21T15:20:00.000Z'),
    ('GET /health', 40, '2026-10-21T18:05:00.000Z')`,
]

/** Requests per hour as bars over a dated axis, its scale given or not. */
const burstsPerHour = (testId: string, scale?: 'time') => ({
  props: { 'data-testid': testId },
  chartType: 'bar',
  chartAggregate: { function: 'count', groupBy: 'received_at', interval: 'hour' },
  xAxis: { field: 'received_at', format: 'date', ...(scale === undefined ? {} : { scale }) },
})

/** The horizontal centre of each bar a chart drew, left to right. */
const barCentres = async (page: Page, testId: string): Promise<readonly number[]> =>
  page.locator(`[data-testid="${testId}"] rect[data-bar-key]`).evaluateAll((bars) =>
    bars
      .map((bar) => {
        const box = bar.getBoundingClientRect()
        return box.left + box.width / 2
      })
      .sort((a, b) => a - b)
  )

/** Deals summed per month with every month drawn, and no filter naming a window on the date. */
const MONTHLY_DEALS_APP = {
  name: 'chart-fill-months',
  tables: [
    {
      id: 1,
      name: 'deals',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'decimal' },
        { id: 3, name: 'closed_on', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Deals', description: 'Closed deals per month' },
      components: [
        {
          type: 'chart',
          props: { 'data-testid': 'deals-per-month' },
          chartType: 'bar',
          dataSource: { table: 'deals' },
          chartAggregate: {
            function: 'sum',
            field: 'amount',
            groupBy: 'closed_on',
            interval: 'month',
            fillEmpty: true,
          },
          xAxis: { field: 'closed_on', format: 'date' },
          yAxis: { field: 'amount' },
        },
      ],
    },
  ],
} as const

/** One deal closed in January and one in April. */
const JANUARY_AND_APRIL_DEALS = [
  `INSERT INTO deals (name, amount, closed_on) VALUES
    ('Acme renewal', 100, '2026-01-15'),
    ('Globex expansion', 300, '2026-04-10')`,
]

/** Open the deals page and assert four bars, January to April, Feb and Mar at zero. */
async function expectFourMonthsWithTwoEmpty(page: Page): Promise<void> {
  await page.goto('/')
  await waitForIslandReady(page, '[data-testid="deals-per-month"]')
  const bars = page.locator('[data-testid="deals-per-month"] rect[data-bar-key]')

  // THEN: four bars, January to April, in order
  await expect(bars).toHaveCount(4)
  const keys = await bars.evaluateAll((nodes) =>
    nodes.map((node) => (node.getAttribute('data-bar-key') ?? '').slice(0, 7))
  )
  expect(keys).toEqual(['2026-01', '2026-02', '2026-03', '2026-04'])

  // AND: February and March are drawn at zero, January and April are not
  const heights = await bars.evaluateAll((nodes) =>
    nodes.map((node) => Number(node.getAttribute('height') ?? '0'))
  )
  expect(heights[1]).toBe(0)
  expect(heights[2]).toBe(0)
  expect(heights[0]).toBeGreaterThan(0)
  expect(heights[3]).toBeGreaterThan(heights[0]!)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-PERCENTILES: Percentiles and sub-day intervals', () => {
  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-001: a bar chart of p95 per route draws one bar per route, and its tooltip reads the interpolated 95th percentile of that route',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: eleven order reads from 10 to 110 ms and one 480 ms checkout,
      // charted as the p95 of each route
      await startServerWithSchema(monitoringApp([P95_BY_ROUTE]))
      await executeQuery(ROUTE_ROWS)

      // WHEN: the operator opens the monitoring page
      await page.goto('/monitoring')
      await waitForIslandReady(page, '[data-testid="p95-by-route"]')
      const bars = page.locator('[data-testid="p95-by-route"] rect[data-bar-key]')

      // THEN: one bar per route
      await expect(bars).toHaveCount(2)

      // AND: the order reads read 105 ms — interpolated between 100 and 110,
      // where nearest-rank would say 110
      await page
        .locator('[data-testid="p95-by-route"] rect[data-bar-key="GET /api/orders"]')
        .hover()
      await expect(page.locator('[data-testid="p95-by-route"] [data-chart-tooltip]')).toHaveText(
        'GET /api/orders: p95 105 ms'
      )

      // AND: a route with one request has that request as its p95
      await page
        .locator('[data-testid="p95-by-route"] rect[data-bar-key="POST /api/checkout"]')
        .hover()
      await expect(page.locator('[data-testid="p95-by-route"] [data-chart-tooltip]')).toHaveText(
        'POST /api/checkout: p95 480 ms'
      )
    }
  )

  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-002: an hour interval draws one point per UTC hour holding records, keyed by the first instant of the hour, where a day interval draws one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: six health checks across three hours of one day, counted per
      // hour on one chart and per day on another
      await startServerWithSchema(
        monitoringApp([countPer('hour', 'checks-per-hour'), countPer('day', 'checks-per-day')])
      )
      await executeQuery(HOURLY_ROWS)

      // WHEN: the operator opens the monitoring page
      await page.goto('/monitoring')
      await waitForIslandReady(page, '[data-testid="checks-per-hour"]')
      await waitForIslandReady(page, '[data-testid="checks-per-day"]')

      // THEN: the day chart draws one point (positive control: the island
      // drew this data at all)
      await expect(page.locator('[data-testid="checks-per-day"] [data-point-key]')).toHaveCount(1)

      // AND: the hour chart draws a point for 13:00, 14:00 and 16:00 UTC — and
      // none for 15:00, which holds no check
      await expect(page.locator('[data-testid="checks-per-hour"] [data-point-key]')).toHaveCount(3)
      expect(await pointKeys(page, 'checks-per-hour')).toEqual([
        '2026-10-09T13:00:00.000Z',
        '2026-10-09T14:00:00.000Z',
        '2026-10-09T16:00:00.000Z',
      ])
    }
  )

  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-003: a minute interval over a $now-1h filter draws one point per minute of the last hour holding a check, and none for an older check',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a server whose clock reads 15:30 UTC, four checks in the last
      // hour (two of them in the minute 15:05) and one 80 minutes old
      await startServerWithSchema(monitoringApp([LAST_HOUR_PER_MINUTE]), {
        env: { SOVRIUM_DEV_CLOCK: PINNED_NOW },
      })
      await executeQuery(LAST_HOUR_ROWS)

      // WHEN: the operator opens the uptime chart of the last hour
      await page.goto('/monitoring')
      await waitForIslandReady(page, '[data-testid="last-hour-per-minute"]')

      // THEN: one point per minute holding a check, the two checks of 15:05
      // in one, and nothing for the check of 14:10
      await expect(
        page.locator('[data-testid="last-hour-per-minute"] [data-point-key]')
      ).toHaveCount(3)
      expect(await pointKeys(page, 'last-hour-per-minute')).toEqual([
        '2026-10-09T14:45:00.000Z',
        '2026-10-09T15:05:00.000Z',
        '2026-10-09T15:20:00.000Z',
      ])
    }
  )

  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-004: with xAxis.format date, an hour bucket reads as its time of day in the operator timezone, on a plain line, a series line and a series bar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an operator in Paris (UTC+2 in October) and health checks at
      // 13:00, 14:00 and 16:00 UTC of one day, charted per hour three ways
      await startServerWithSchema(
        monitoringApp([
          hourlyDated('plain-line', 'line', false),
          hourlyDated('series-line', 'line', true),
          hourlyDated('series-bar', 'bar', true),
        ]),
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      await executeQuery(HOURLY_ROWS)

      // WHEN: the operator opens the monitoring page
      await page.goto('/monitoring')

      for (const testId of ['plain-line', 'series-line', 'series-bar']) {
        await waitForIslandReady(page, `[data-testid="${testId}"]`)
        const texts = await svgTexts(page, testId)

        // THEN: each hour is labelled by its wall-clock time in Paris
        expect(texts, testId).toEqual(expect.arrayContaining(['15:00', '16:00', '18:00']))

        // AND: no tick prints the bucket's raw ISO key, nor the UTC hour
        expect(
          texts.filter((text) => ISO_INSTANT.test(text)),
          testId
        ).toEqual([])
        expect(texts, testId).not.toContain('13:00')
      }
    }
  )

  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-005: when an hourly chart spans two days, each tick carries its day and month beside the time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an operator on UTC and two checks either side of midnight —
      // 22:00 on 9 October and 01:00 on 10 October
      await startServerWithSchema(monitoringApp([hourlyDated('overnight', 'line', true)]), {
        env: { SOVRIUM_TIMEZONE: 'UTC' },
      })
      await executeQuery(MIDNIGHT_ROWS)

      // WHEN: the operator opens the monitoring page
      await page.goto('/monitoring')
      await waitForIslandReady(page, '[data-testid="overnight"]')
      const texts = await svgTexts(page, 'overnight')

      // THEN: the 22:00 tick names the 9th of October, the 01:00 tick the 10th
      const late = texts.find((text) => text.includes('22:00'))
      const early = texts.find((text) => text.includes('01:00'))
      expect(late, texts.join(' | ')).toMatch(/Oct/)
      expect(late).toMatch(/\b0?9\b/)
      expect(early, texts.join(' | ')).toMatch(/Oct/)
      expect(early).toMatch(/\b10\b/)

      // AND: neither is the raw ISO key
      expect(texts.filter((text) => ISO_INSTANT.test(text))).toEqual([])
    }
  )

  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-006: with fillEmpty an hourly chart over $now-24h draws all 24 hours, empty ones at zero with a tooltip reading 0',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a server whose clock reads 15:30 UTC and two failed checkouts in
      // the last day, at 09:12 and 13:40, counted per hour with every hour drawn
      await startServerWithSchema(monitoringApp([LAST_DAY_PER_HOUR]), {
        env: { SOVRIUM_DEV_CLOCK: PINNED_NOW },
      })
      await executeQuery(LAST_DAY_ROWS)

      // WHEN: the operator opens the monitoring page
      await page.goto('/monitoring')
      await waitForIslandReady(page, '[data-testid="last-day-per-hour"]')
      const bars = page.locator('[data-testid="last-day-per-hour"] rect[data-bar-key]')

      // THEN: one bar per hour of the window, from 16:00 yesterday to the current hour
      await expect(bars).toHaveCount(24)
      const keys = await bars.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-bar-key') ?? '')
      )
      expect(keys[0]).toBe('2026-10-08T16:00:00.000Z')
      expect(keys[23]).toBe('2026-10-09T15:00:00.000Z')

      // AND: 22 of them are empty — drawn at zero height
      const heights = await bars.evaluateAll((nodes) =>
        nodes.map((node) => Number(node.getAttribute('height') ?? '0'))
      )
      expect(heights.filter((height) => height === 0)).toHaveLength(22)

      // AND: hovering an empty hour reads 0. A zero-height bar has no area,
      // so the pointer is put on its column, halfway up the plot
      const empty = page.locator(
        '[data-testid="last-day-per-hour"] rect[data-bar-key="2026-10-09T11:00:00.000Z"]'
      )
      const column = await empty.evaluate((node) => {
        const bar = node.getBoundingClientRect()
        const plot = node.closest('svg')!.getBoundingClientRect()
        return { x: bar.left + bar.width / 2, y: plot.top + plot.height / 2 }
      })
      await page.mouse.move(column.x, column.y)
      await expect(
        page.locator('[data-testid="last-day-per-hour"] [data-chart-tooltip]')
      ).toHaveText(/: 0$/)
    }
  )

  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-007: with xAxis.scale time each bucket sits at its instant, so a two-day gap is a gap, and the ticks are regular instants',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: three bursts — one on the 19th, two three hours apart on the
      // 21st — drawn per hour on a time scale, and on the default scale as
      // the control
      await startServerWithSchema(
        monitoringApp([burstsPerHour('on-time', 'time'), burstsPerHour('on-categories')]),
        { env: { SOVRIUM_TIMEZONE: 'UTC' } }
      )
      await executeQuery(BURST_ROWS)

      // WHEN: the operator opens the monitoring page
      await page.goto('/monitoring')
      await waitForIslandReady(page, '[data-testid="on-time"]')
      await waitForIslandReady(page, '[data-testid="on-categories"]')

      // THEN (control): on categories the three bars are evenly spaced
      await expect(page.locator('[data-testid="on-categories"] rect[data-bar-key]')).toHaveCount(3)
      const categories = await barCentres(page, 'on-categories')
      expect(categories).toHaveLength(3)
      expect(
        Math.abs(categories[1]! - categories[0]! - (categories[2]! - categories[1]!))
      ).toBeLessThan(2)

      // THEN: on a time scale the 45 hours before the second burst are far
      // wider than the 3 hours after it
      await expect(page.locator('[data-testid="on-time"] rect[data-bar-key]')).toHaveCount(3)
      const instants = await barCentres(page, 'on-time')
      expect(instants).toHaveLength(3)
      expect(instants[1]! - instants[0]!).toBeGreaterThan(5 * (instants[2]! - instants[1]!))

      // AND: the ticks are evenly spaced instants chosen by the axis, not one per bucket
      const ticks = await page
        .locator('[data-testid="on-time"] .recharts-xAxis-tick-labels text')
        .evaluateAll((nodes) =>
          nodes.map((node) => node.getBoundingClientRect()).map((box) => box.left + box.width / 2)
        )
      expect(ticks.length).toBeGreaterThanOrEqual(4)
      const steps = ticks.slice(1).map((x, i) => x - ticks[i]!)
      expect(Math.max(...steps) - Math.min(...steps)).toBeLessThan(2)
    }
  )

  // A GUARD: what a chart without the two keys draws must not move.
  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-008: without fillEmpty or a time scale an hourly bar chart draws only the hours holding records, one category apart',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the same three bursts per hour, with neither key declared
      await startServerWithSchema(monitoringApp([burstsPerHour('bursts')]), {
        env: { SOVRIUM_TIMEZONE: 'UTC' },
      })
      await executeQuery(BURST_ROWS)

      // WHEN: the operator opens the monitoring page
      await page.goto('/monitoring')
      await waitForIslandReady(page, '[data-testid="bursts"]')

      // THEN: three bars, one per hour holding a burst, and none for the hours between
      await expect(page.locator('[data-testid="bursts"] rect[data-bar-key]')).toHaveCount(3)

      // AND: they are evenly spaced, as categories
      const centres = await barCentres(page, 'bursts')
      expect(Math.abs(centres[1]! - centres[0]! - (centres[2]! - centres[1]!))).toBeLessThan(2)
    }
  )

  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-009: fillEmpty with a minute interval over $now-7d is refused when the config is read, naming the interval and the 500-bucket ceiling',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a chart asking for every minute of the last seven days — 10 080
      // buckets, twenty times what one aggregate read may return
      const everyMinuteOfTheWeek = {
        props: { 'data-testid': 'week-per-minute' },
        chartType: 'bar',
        dataSource: {
          table: 'transactions',
          filter: [{ field: 'received_at', operator: 'gte', value: '$now-7d' }],
        },
        chartAggregate: {
          function: 'count',
          groupBy: 'received_at',
          interval: 'minute',
          fillEmpty: true,
        },
      }

      // WHEN: the app starts
      // THEN: it is refused, naming the interval and the ceiling
      await expect(startServerWithSchema(monitoringApp([everyMinuteOfTheWeek]))).rejects.toThrow(
        /minute[\s\S]*500|500[\s\S]*minute/
      )

      // AND (control): the same chart per hour — 168 buckets — starts
      await startServerWithSchema(
        monitoringApp([
          {
            ...everyMinuteOfTheWeek,
            chartAggregate: { ...everyMinuteOfTheWeek.chartAggregate, interval: 'hour' },
          },
        ])
      )
    }
  )

  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-010: with fillEmpty and a month interval over a date field and no range filter, a chart draws every month from the first to the last holding data, empty ones at zero',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: one deal closed in January and one in April, summed per month
      // with every month drawn, and no filter naming a window on the date
      await startServerWithSchema(MONTHLY_DEALS_APP)
      await executeQuery(JANUARY_AND_APRIL_DEALS)

      // WHEN: the reader opens the page
      // THEN: four bars, January to April, February and March at zero
      await expectFourMonthsWithTwoEmpty(page)
    }
  )

  test(
    'APP-PAGES-DATA-CHART-PERCENTILE-REGRESSION: an operator reads the slow tail of each route and the response time of the last hour, minute by minute',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: one monitoring page with the three charts, the clock at 15:30 UTC
      await startServerWithSchema(
        monitoringApp([
          P95_BY_ROUTE,
          countPer('hour', 'checks-per-hour'),
          countPer('day', 'checks-per-day'),
          LAST_HOUR_PER_MINUTE,
        ]),
        { env: { SOVRIUM_DEV_CLOCK: PINNED_NOW } }
      )
      await executeQuery([...ROUTE_ROWS, ...HOURLY_ROWS, ...LAST_HOUR_ROWS])
      await page.goto('/monitoring')

      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-001: the p95 of each route', async () => {
        await waitForIslandReady(page, '[data-testid="p95-by-route"]')
        await page
          .locator('[data-testid="p95-by-route"] rect[data-bar-key="GET /api/orders"]')
          .hover()
        await expect(page.locator('[data-testid="p95-by-route"] [data-chart-tooltip]')).toHaveText(
          'GET /api/orders: p95 105 ms'
        )
      })

      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-002: one point per UTC hour', async () => {
        await waitForIslandReady(page, '[data-testid="checks-per-hour"]')
        // Every seeded row counts here: 14:00 (orders and checkout), 13:00,
        // 14:00, 16:00 (health), then 14:00 and 15:00 (the last hour's checks)
        expect(await pointKeys(page, 'checks-per-hour')).toEqual([
          '2026-10-09T13:00:00.000Z',
          '2026-10-09T14:00:00.000Z',
          '2026-10-09T15:00:00.000Z',
          '2026-10-09T16:00:00.000Z',
        ])
      })

      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-003: the last hour, minute by minute', async () => {
        await waitForIslandReady(page, '[data-testid="last-hour-per-minute"]')
        // 16:45 is after the pinned 15:30 and still inside "$now-1h onwards"
        expect(await pointKeys(page, 'last-hour-per-minute')).toEqual([
          '2026-10-09T14:45:00.000Z',
          '2026-10-09T15:05:00.000Z',
          '2026-10-09T15:20:00.000Z',
          '2026-10-09T16:45:00.000Z',
        ])
      })

      // GIVEN: an operator in Paris, on a fresh database, a series line per hour
      // over one day and over the night of the 9th to the 10th
      await startServerWithSchema(monitoringApp([hourlyDated('series-line', 'line', true)]), {
        env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
        freshDatabase: true,
      })
      await executeQuery([...HOURLY_ROWS, ...MIDNIGHT_ROWS])
      await page.goto('/monitoring')
      await waitForIslandReady(page, '[data-testid="series-line"]')
      const texts = await svgTexts(page, 'series-line')

      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-REGRESSION-2 + APP-PAGES-DATA-CHART-PERCENTILE-004: an hour reads as its time of day in the operator timezone', async () => {
        expect(texts.filter((text) => ISO_INSTANT.test(text))).toEqual([])
        expect(texts.some((text) => text.includes('15:00'))).toBe(true)
      })

      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-005: across two days a tick names its day', async () => {
        // 22:10 UTC on the 9th is midnight in Paris on the 10th; 01:20 UTC is 03:00
        expect(texts.find((text) => text.includes('03:00'))).toMatch(/\b10\b/)
      })

      // ── Time placed as time (-006 .. -009): the config refusal first, then one
      // boot drawing the filled day, the time scale and the plain control
      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-009: every minute of a week is refused at config read', async () => {
        await expect(
          startServerWithSchema(
            monitoringApp([
              {
                props: { 'data-testid': 'week-per-minute' },
                chartType: 'bar',
                dataSource: {
                  table: 'transactions',
                  filter: [{ field: 'received_at', operator: 'gte', value: '$now-7d' }],
                },
                chartAggregate: {
                  function: 'count',
                  groupBy: 'received_at',
                  interval: 'minute',
                  fillEmpty: true,
                },
              },
            ])
          )
        ).rejects.toThrow(/minute[\s\S]*500|500[\s\S]*minute/)
      })

      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-006: fillEmpty draws all 24 hours, the empty ones at zero', async () => {
        await startServerWithSchema(
          monitoringApp([
            LAST_DAY_PER_HOUR,
            burstsPerHour('on-time', 'time'),
            burstsPerHour('on-categories'),
          ]),
          { env: { SOVRIUM_DEV_CLOCK: PINNED_NOW, SOVRIUM_TIMEZONE: 'UTC' }, freshDatabase: true }
        )
        await executeQuery(LAST_DAY_ROWS)
        await page.goto('/monitoring')
        await waitForIslandReady(page, '[data-testid="last-day-per-hour"]')
        const bars = page.locator('[data-testid="last-day-per-hour"] rect[data-bar-key]')
        await expect(bars).toHaveCount(24)
        const heights = await bars.evaluateAll((nodes) =>
          nodes.map((node) => Number(node.getAttribute('height') ?? '0'))
        )
        expect(heights.filter((height) => height === 0)).toHaveLength(22)
      })

      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-007: a time scale keeps the gap between bursts', async () => {
        // The bursts alone: the last day's two errors would be two more bars
        await executeQuery(['DELETE FROM transactions', ...BURST_ROWS])
        await page.reload()
        await waitForIslandReady(page, '[data-testid="on-time"]')
        await expect(page.locator('[data-testid="on-time"] rect[data-bar-key]')).toHaveCount(3)
        const instants = await barCentres(page, 'on-time')
        expect(instants[1]! - instants[0]!).toBeGreaterThan(5 * (instants[2]! - instants[1]!))
      })

      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-008: without either key the bars sit one category apart', async () => {
        await waitForIslandReady(page, '[data-testid="on-categories"]')
        await expect(page.locator('[data-testid="on-categories"] rect[data-bar-key]')).toHaveCount(
          3
        )
        const centres = await barCentres(page, 'on-categories')
        expect(Math.abs(centres[1]! - centres[0]! - (centres[2]! - centres[1]!))).toBeLessThan(2)
      })

      await test.step('APP-PAGES-DATA-CHART-PERCENTILE-010: fillEmpty by month draws every month from the first to the last holding data', async () => {
        await startServerWithSchema(MONTHLY_DEALS_APP, { freshDatabase: true })
        await executeQuery(JANUARY_AND_APRIL_DEALS)
        await expectFourMonthsWithTwoEmpty(page)
      })
    }
  )
})
