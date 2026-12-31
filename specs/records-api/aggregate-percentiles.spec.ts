/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIResponse } from '@playwright/test'

/**
 * E2E Tests for percentiles and sub-day buckets in the aggregate read —
 * `GET /api/tables/:tableId/aggregate`.
 *
 * User Story: US-RECORDS-API-AGGREGATE-PERCENTILES
 * Source story: docs/user-stories/as-developer/records-api/aggregate-percentiles.md
 * Decision: DEC-463
 *
 * An operations dashboard asks two questions the read could not answer: how
 * slow the slow tail of each route is (an average hides it), and what the
 * last hour looked like minute by minute (the smallest bucket was a day).
 *
 * The contract (`aggregateRecordsQuerySchema`, `aggregationsSchema`):
 *
 * - `aggregate` takes `p50`, `p75`, `p90`, `p95` and `p99` beside `avg`, in
 *   the shortcut grammar (`duration_ms:p95`) and the JSON form
 *   (`{"p95":["duration_ms"]}`), answered under the same key;
 * - a percentile is interpolated between the two values around rank
 *   `(n - 1) * p / 100`, so the specs pin a dataset where nearest-rank gives a
 *   different figure (over 1..100 ms the p95 is 95.05, not 95), on both
 *   dialects;
 * - `interval` takes `hour` and `minute` on a datetime field, in UTC, each
 *   group named by its first instant as an ISO timestamp;
 * - the 500-group cap stays.
 *
 * Dialect-sensitive criteria loop over both engines inside one test, the
 * dialect named in every assertion message.
 */

const PERCENTILES = ['p50', 'p75', 'p90', 'p95', 'p99'] as const

/**
 * The interpolated percentile the read must answer: the values ranked
 * `floor(h)` and `ceil(h)`, `h = (n - 1) * p / 100`, ascending.
 */
const interpolated = (values: readonly number[], p: number): number => {
  const sorted = values.toSorted((a, b) => a - b)
  const h = ((sorted.length - 1) * p) / 100
  const low = sorted[Math.floor(h)] ?? Number.NaN
  const high = sorted[Math.ceil(h)] ?? Number.NaN
  return low + (h - Math.floor(h)) * (high - low)
}

/** The transactions an application reported, readable by any signed-in user. */
const telemetryApp = {
  name: 'aggregate-percentiles-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'transactions',
      fields: [
        { id: 1, name: 'route', type: 'single-line-text' },
        { id: 2, name: 'duration_ms', type: 'decimal' },
        { id: 3, name: 'received_at', type: 'datetime' },
        { id: 4, name: 'received_on', type: 'date' },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
} as const

/**
 * One hundred requests to one route, taking 1 to 100 ms, inserted out of order
 * (37 is prime to 100, so `(n * 37) % 100 + 1` visits every value once), and
 * one request whose duration was not reported.
 */
const HUNDRED_DURATIONS = Array.from({ length: 100 }, (_, n) => ((n * 37) % 100) + 1)
const HUNDRED_ROWS = [
  `INSERT INTO transactions (route, duration_ms, received_at) VALUES ${HUNDRED_DURATIONS.map(
    (ms) => `('GET /api/search', ${ms}, '2026-10-09T14:00:00.000Z')`
  ).join(', ')}`,
  "INSERT INTO transactions (route, duration_ms, received_at) VALUES ('GET /api/search', NULL, '2026-10-09T14:00:00.000Z')",
]

/** Eleven order reads from 10 to 110 ms, and four checkouts from 100 to 400 ms. */
const ORDERS_MS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110] as const
const CHECKOUT_MS = [400, 100, 300, 200] as const
const ROUTE_ROWS = [
  `INSERT INTO transactions (route, duration_ms, received_at) VALUES ${[
    ...ORDERS_MS.map((ms) => `('GET /api/orders', ${ms}, '2026-10-09T14:00:00.000Z')`),
    ...CHECKOUT_MS.map((ms) => `('POST /api/checkout', ${ms}, '2026-10-09T14:00:00.000Z')`),
  ].join(', ')}`,
]

/**
 * Six requests across three UTC hours of one day: two in 13:00, three in
 * 14:00 (two of them in the minute 14:00), one in 16:00.
 */
const TIMELINE_ROWS = [
  `INSERT INTO transactions (route, duration_ms, received_at, received_on) VALUES
    ('GET /health', 12, '2026-10-09T13:05:00.000Z', '2026-10-09'),
    ('GET /health', 18, '2026-10-09T13:59:59.000Z', '2026-10-09'),
    ('GET /health', 30, '2026-10-09T14:00:00.000Z', '2026-10-09'),
    ('GET /health', 50, '2026-10-09T14:00:30.000Z', '2026-10-09'),
    ('GET /health', 25, '2026-10-09T14:01:10.000Z', '2026-10-09'),
    ('GET /health', 40, '2026-10-09T16:45:00.000Z', '2026-10-09')`,
]

interface AggregateBody {
  readonly aggregations?: Readonly<Record<string, unknown>>
  readonly groups?: readonly {
    readonly name: string | null
    readonly count: number
    readonly aggregations?: Readonly<Record<string, unknown>>
  }[]
}

const aggregate = async (
  request: { get: (url: string, options?: object) => Promise<APIResponse> },
  params: Record<string, string>
): Promise<APIResponse> => request.get('/api/tables/transactions/aggregate', { params })

/** Each group's name and count, in the order the read lists them. */
const namesAndCounts = (body: AggregateBody): readonly (readonly [string | null, number])[] =>
  (body.groups ?? []).map((group) => [group.name, group.count] as const)

test.describe('US-RECORDS-API-AGGREGATE-PERCENTILES: Aggregate percentiles and sub-day buckets', () => {
  test(
    'API-RECORDS-AGGREGATE-PERCENTILES-001: the aggregate read answers p50, p75, p90, p95 and p99 of a number field, each interpolated between the two nearest values, the same on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: one hundred searches taking 1 to 100 ms, stored out of order,
        // and one search whose duration was never reported
        await startServerWithSchema(telemetryApp, { databaseEngine: dialect })
        await createAuthenticatedUser({ email: `ops-001-${dialect}@example.com` })
        await executeQuery(HUNDRED_ROWS)

        // WHEN: a performance page asks for every percentile of the duration
        const response = await aggregate(request, {
          aggregate: PERCENTILES.map((p) => `duration_ms:${p}`).join(','),
        })

        // THEN: each percentile is interpolated between its two neighbours —
        // 50.5, 75.25, 90.1, 95.05, 99.01 — where nearest-rank would answer
        // 50, 75, 90, 95, 99; the unreported duration is not ranked
        expect(response.status(), dialect).toBe(200)
        const body: AggregateBody = await response.json()
        expect(Number(body.aggregations?.p50), dialect).toBeCloseTo(50.5, 6)
        expect(Number(body.aggregations?.p75), dialect).toBeCloseTo(75.25, 6)
        expect(Number(body.aggregations?.p90), dialect).toBeCloseTo(90.1, 6)
        expect(Number(body.aggregations?.p95), dialect).toBeCloseTo(95.05, 6)
        expect(Number(body.aggregations?.p99), dialect).toBeCloseTo(99.01, 6)
        for (const p of PERCENTILES) {
          expect(Number(body.aggregations?.[p]), `${dialect} ${p}`).toBeCloseTo(
            interpolated(HUNDRED_DURATIONS, Number(p.slice(1))),
            6
          )
        }

        // AND: the JSON form answers the same figure, per field
        const json = await aggregate(request, { aggregate: '{"p95":["duration_ms"]}' })
        expect(json.status(), dialect).toBe(200)
        const jsonBody: AggregateBody = await json.json()
        const perField = jsonBody.aggregations?.p95 as Readonly<Record<string, number>> | undefined
        expect(Number(perField?.duration_ms), dialect).toBeCloseTo(95.05, 6)

        // AND: over no values the percentile is null, never 0
        const none = await aggregate(request, {
          aggregate: 'duration_ms:p95',
          filter: JSON.stringify({
            and: [{ field: 'route', operator: 'equals', value: 'GET /api/nothing' }],
          }),
        })
        expect(none.status(), dialect).toBe(200)
        const noneBody: AggregateBody = await none.json()
        expect(noneBody.aggregations?.p95, dialect).toBeNull()
      }
    }
  )

  test(
    'API-RECORDS-AGGREGATE-PERCENTILES-002: with groupBy, every group answers its own count, average, p50 and p95 beside the figures of the whole read',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: eleven order reads from 10 to 110 ms and four checkouts from
      // 100 to 400 ms
      await startServerWithSchema(telemetryApp)
      await createAuthenticatedUser()
      await executeQuery(ROUTE_ROWS)

      // WHEN: the performance page asks for each route's transaction group
      const response = await aggregate(request, {
        groupBy: 'route',
        aggregate: 'duration_ms:count,duration_ms:avg,duration_ms:p50,duration_ms:p95',
      })

      // THEN: each route carries its own count, average and percentiles —
      // order reads: 11, 60, 60, 105; checkouts: 4, 250, 250, 385
      expect(response.status()).toBe(200)
      const body: AggregateBody = await response.json()
      const group = (route: string) => body.groups?.find((g) => g.name === route)
      const orders = group('GET /api/orders')
      expect(orders?.count).toBe(11)
      expect(Number(orders?.aggregations?.avg)).toBeCloseTo(60, 6)
      expect(Number(orders?.aggregations?.p50)).toBeCloseTo(60, 6)
      expect(Number(orders?.aggregations?.p95)).toBeCloseTo(105, 6)
      const checkout = group('POST /api/checkout')
      expect(checkout?.count).toBe(4)
      expect(Number(checkout?.aggregations?.avg)).toBeCloseTo(250, 6)
      expect(Number(checkout?.aggregations?.p50)).toBeCloseTo(250, 6)
      expect(Number(checkout?.aggregations?.p95)).toBeCloseTo(385, 6)

      // AND: the whole read ranks all fifteen requests together
      const all = [...ORDERS_MS, ...CHECKOUT_MS]
      expect(Number(body.aggregations?.count)).toBe(15)
      expect(Number(body.aggregations?.p95)).toBeCloseTo(interpolated(all, 95), 6)
      expect(Number(body.aggregations?.p50)).toBeCloseTo(interpolated(all, 50), 6)
    }
  )

  test(
    'API-RECORDS-AGGREGATE-PERCENTILES-003: an hour or minute interval on a datetime field groups by UTC hour or minute and names each group by its first instant, on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: six health checks across 13:00, 14:00 and 16:00 UTC, two of
        // them in the minute 14:00
        await startServerWithSchema(telemetryApp, { databaseEngine: dialect })
        await createAuthenticatedUser({ email: `ops-003-${dialect}@example.com` })
        await executeQuery(TIMELINE_ROWS)

        // WHEN: an uptime page asks for the checks per hour, then per minute
        const hourly = await aggregate(request, {
          groupBy: 'received_at',
          interval: 'hour',
          aggregate: 'duration_ms:avg',
        })
        const perMinute = await aggregate(request, {
          groupBy: 'received_at',
          interval: 'minute',
        })

        // THEN: one group per UTC hour holding a check, named by the hour's
        // first instant, ascending — 15:00 holds none and is absent
        expect(hourly.status(), dialect).toBe(200)
        const hourlyBody: AggregateBody = await hourly.json()
        expect(namesAndCounts(hourlyBody), dialect).toEqual([
          ['2026-10-09T13:00:00.000Z', 2],
          ['2026-10-09T14:00:00.000Z', 3],
          ['2026-10-09T16:00:00.000Z', 1],
        ])
        expect(Number(hourlyBody.groups?.[1]?.aggregations?.avg), dialect).toBeCloseTo(35, 6)

        // AND: one group per minute, the two checks of 14:00 together
        expect(perMinute.status(), dialect).toBe(200)
        expect(namesAndCounts(await perMinute.json()), dialect).toEqual([
          ['2026-10-09T13:05:00.000Z', 1],
          ['2026-10-09T13:59:00.000Z', 1],
          ['2026-10-09T14:00:00.000Z', 2],
          ['2026-10-09T14:01:00.000Z', 1],
          ['2026-10-09T16:45:00.000Z', 1],
        ])
      }
    }
  )

  test(
    'API-RECORDS-AGGREGATE-PERCENTILES-004: an hour or minute interval on a date field answers 400',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the six checks, each also carrying the day it ran
      await startServerWithSchema(telemetryApp)
      await createAuthenticatedUser()
      await executeQuery(TIMELINE_ROWS)

      // WHEN: a client asks for the checks of a date field per hour, then per minute
      const hourly = await aggregate(request, { groupBy: 'received_on', interval: 'hour' })
      const perMinute = await aggregate(request, { groupBy: 'received_on', interval: 'minute' })

      // THEN: both are refused, saying a sub-day bucket needs a datetime —
      // a day holds no hour
      expect(hourly.status()).toBe(400)
      expect(await hourly.text()).toContain('datetime')
      expect(perMinute.status()).toBe(400)
      expect(await perMinute.text()).toContain('datetime')

      // AND: the same date field per day is answered (positive control)
      const daily = await aggregate(request, { groupBy: 'received_on', interval: 'day' })
      expect(daily.status()).toBe(200)
      expect(namesAndCounts(await daily.json())).toEqual([['2026-10-09', 6]])
    }
  )

  test(
    'API-RECORDS-AGGREGATE-PERCENTILES-005: a minute series wider than 500 buckets answers 400 rather than a partial series, and the same series narrowed to 500 minutes answers every bucket',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: one check a minute for 501 minutes, from 06:00 UTC
      await startServerWithSchema(telemetryApp)
      await createAuthenticatedUser()
      const start = Date.UTC(2026, 9, 9, 6, 0, 0)
      const minuteAt = (n: number): string => new Date(start + n * 60_000).toISOString()
      await executeQuery(
        `INSERT INTO transactions (route, duration_ms, received_at) VALUES ${Array.from(
          { length: 501 },
          (_, n) => `('GET /health', ${(n % 40) + 10}, '${minuteAt(n)}')`
        ).join(', ')}`
      )

      // WHEN: an uptime chart asks for every minute
      const wide = await aggregate(request, { groupBy: 'received_at', interval: 'minute' })

      // THEN: the read refuses rather than drawing 500 of 501 minutes
      expect(wide.status()).toBe(400)

      // AND: narrowed to the first 500 minutes, every minute is answered
      const narrow = await aggregate(request, {
        groupBy: 'received_at',
        interval: 'minute',
        filter: JSON.stringify({
          and: [{ field: 'received_at', operator: 'lessThan', value: minuteAt(500) }],
        }),
      })
      expect(narrow.status()).toBe(200)
      const groups = namesAndCounts(await narrow.json())
      expect(groups).toHaveLength(500)
      expect(groups[0]).toEqual([minuteAt(0), 1])
      expect(groups[499]).toEqual([minuteAt(499), 1])
    }
  )

  test(
    'API-RECORDS-AGGREGATE-PERCENTILES-006: a percentile outside p50, p75, p90, p95 and p99, or one over a field that holds no number, answers 400 naming it',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the order reads and checkouts
      await startServerWithSchema(telemetryApp)
      await createAuthenticatedUser()
      await executeQuery(ROUTE_ROWS)

      // WHEN: a client asks for a 97th percentile, which the read does not compute
      const unsupported = await aggregate(request, { aggregate: 'duration_ms:p97' })

      // THEN: it is refused, naming the percentiles that exist, rather than
      // answered with no figure at all
      expect(unsupported.status()).toBe(400)
      const unsupportedText = await unsupported.text()
      expect(unsupportedText).toContain('p97')
      expect(unsupportedText).toContain('p95')

      // WHEN: a client asks for the 95th percentile of the route's name
      const textField = await aggregate(request, { aggregate: 'route:p95' })

      // THEN: it is refused, naming the field, as a sum over it is
      expect(textField.status()).toBe(400)
      expect(await textField.text()).toContain('route')

      // AND: the 95th percentile of the duration is answered (positive control)
      const control = await aggregate(request, { aggregate: 'duration_ms:p95' })
      expect(control.status()).toBe(200)
    }
  )

  test(
    'API-RECORDS-AGGREGATE-PERCENTILES-REGRESSION: an operator reads latency percentiles per route and a response-time series per minute',
    { tag: ['@regression', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: one telemetry table holding the routes and the health checks
      await startServerWithSchema(telemetryApp)
      await createAuthenticatedUser()
      await executeQuery([...ROUTE_ROWS, ...TIMELINE_ROWS])

      await test.step('API-RECORDS-AGGREGATE-PERCENTILES-002: each route answers its own percentiles', async () => {
        const response = await aggregate(request, {
          groupBy: 'route',
          aggregate: 'duration_ms:count,duration_ms:avg,duration_ms:p50,duration_ms:p95',
        })
        expect(response.status()).toBe(200)
        const body: AggregateBody = await response.json()
        const orders = body.groups?.find((g) => g.name === 'GET /api/orders')
        expect(Number(orders?.aggregations?.p95)).toBeCloseTo(105, 6)
      })

      await test.step('API-RECORDS-AGGREGATE-PERCENTILES-001: percentiles are interpolated', async () => {
        const response = await aggregate(request, {
          aggregate: 'duration_ms:p95',
          filter: JSON.stringify({
            and: [{ field: 'route', operator: 'equals', value: 'POST /api/checkout' }],
          }),
        })
        expect(response.status()).toBe(200)
        const body: AggregateBody = await response.json()
        expect(Number(body.aggregations?.p95)).toBeCloseTo(385, 6)
      })

      await test.step('API-RECORDS-AGGREGATE-PERCENTILES-003: checks per UTC hour and minute', async () => {
        const health = JSON.stringify({
          and: [{ field: 'route', operator: 'equals', value: 'GET /health' }],
        })
        const hourly = await aggregate(request, {
          groupBy: 'received_at',
          interval: 'hour',
          filter: health,
        })
        expect(namesAndCounts(await hourly.json())).toEqual([
          ['2026-10-09T13:00:00.000Z', 2],
          ['2026-10-09T14:00:00.000Z', 3],
          ['2026-10-09T16:00:00.000Z', 1],
        ])
        const perMinute = await aggregate(request, {
          groupBy: 'received_at',
          interval: 'minute',
          filter: health,
        })
        expect(namesAndCounts(await perMinute.json())).toHaveLength(5)
      })

      await test.step('API-RECORDS-AGGREGATE-PERCENTILES-004: a date field has no hour', async () => {
        const response = await aggregate(request, { groupBy: 'received_on', interval: 'hour' })
        expect(response.status()).toBe(400)
      })

      await test.step('API-RECORDS-AGGREGATE-PERCENTILES-005: a minute series wider than the cap is refused', async () => {
        const start = Date.UTC(2026, 9, 10, 6, 0, 0)
        await executeQuery(
          `INSERT INTO transactions (route, duration_ms, received_at) VALUES ${Array.from(
            { length: 501 },
            (_, n) => `('GET /ready', 10, '${new Date(start + n * 60_000).toISOString()}')`
          ).join(', ')}`
        )
        const wide = await aggregate(request, {
          groupBy: 'received_at',
          interval: 'minute',
          filter: JSON.stringify({
            and: [{ field: 'route', operator: 'equals', value: 'GET /ready' }],
          }),
        })
        expect(wide.status()).toBe(400)
      })

      await test.step('API-RECORDS-AGGREGATE-PERCENTILES-006: an unsupported percentile is refused', async () => {
        const response = await aggregate(request, { aggregate: 'duration_ms:p97' })
        expect(response.status()).toBe(400)
        expect(await response.text()).toContain('p95')
      })
    }
  )
})
