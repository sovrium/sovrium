/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  aggregateRecordsQuerySchema,
  aggregateRecordsResponseSchema,
  MAX_AGGREGATE_GROUPS,
} from './aggregate'

const decodes = <A, I>(schema: Schema.Codec<A, I, never, never>, input: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(schema)(input))

describe('Aggregate Read Query Schema', () => {
  test('accepts a grouped, filtered aggregate read bucketed by month', () => {
    expect(
      decodes(aggregateRecordsQuerySchema, {
        filter: '{"and":[{"field":"stage","operator":"equals","value":"won"}]}',
        aggregate: 'value:sum',
        groupBy: 'closed_at',
        interval: 'month',
      })
    ).toBe(true)
  })

  test('accepts an empty object — a bare count', () => {
    expect(decodes(aggregateRecordsQuerySchema, {})).toBe(true)
  })

  test('accepts a ratio read — a numerator and a denominator filter', () => {
    expect(
      decodes(aggregateRecordsQuerySchema, {
        numerator: '{"and":[{"field":"status","operator":"equals","value":"replied"}]}',
        denominator: '{"and":[{"field":"status","operator":"isNotEmpty"}]}',
      })
    ).toBe(true)
  })

  test('accepts a view to compute the figures over, beside a filter', () => {
    expect(
      decodes(aggregateRecordsQuerySchema, {
        view: 'won',
        filter: '{"and":[{"field":"source","operator":"equals","value":"Outbound"}]}',
        aggregate: 'value:sum',
      })
    ).toBe(true)
  })

  test('rejects a view that is not text', () => {
    expect(decodes(aggregateRecordsQuerySchema, { view: 7 })).toBe(false)
  })

  test('rejects an interval outside the closed list', () => {
    expect(decodes(aggregateRecordsQuerySchema, { interval: 'fortnight' })).toBe(false)
    expect(decodes(aggregateRecordsQuerySchema, { interval: 'second' })).toBe(false)
  })

  test('accepts an hour or a minute bucket', () => {
    expect(decodes(aggregateRecordsQuerySchema, { groupBy: 'received_at', interval: 'hour' })).toBe(
      true
    )
    expect(
      decodes(aggregateRecordsQuerySchema, { groupBy: 'received_at', interval: 'minute' })
    ).toBe(true)
  })
})

describe('aggregateRecordsResponseSchema', () => {
  test('validates an ungrouped read carrying figures and no records', () => {
    const result = decodeOrThrow(aggregateRecordsResponseSchema)({
      aggregations: { count: 250, sum: 1_250_000 },
    })
    expect(result.aggregations.count).toBe(250)
    expect(result.groups).toBeUndefined()
  })

  test('validates a grouped read, one entry per group with its own figures', () => {
    const result = decodeOrThrow(aggregateRecordsResponseSchema)({
      aggregations: { count: 250 },
      groups: [
        { name: 'won', path: ['won'], count: 40, aggregations: { sum: 410_000 } },
        { name: '2026-01-01', path: ['2026-01-01'], count: 12 },
      ],
    })
    expect(result.groups?.map((group) => group.count)).toEqual([40, 12])
  })

  test('validates a ratio read: both counts and their percentage', () => {
    const result = decodeOrThrow(aggregateRecordsResponseSchema)({
      aggregations: { count: 8 },
      ratio: { numerator: 3, denominator: 8, percent: 37.5 },
    })
    expect(result.ratio).toEqual({ numerator: 3, denominator: 8, percent: 37.5 })
  })

  test('answers a null percentage, not 0, over an empty denominator', () => {
    const result = decodeOrThrow(aggregateRecordsResponseSchema)({
      aggregations: { count: 0 },
      ratio: { numerator: 0, denominator: 0, percent: null },
    })
    expect(result.ratio?.percent).toBeNull()
  })

  test('carries percentiles beside the other figures, flat or per field, null over no values', () => {
    const result = decodeOrThrow(aggregateRecordsResponseSchema)({
      aggregations: { count: 100, avg: 50.5, p50: 50.5, p95: 95.05, p99: null },
      groups: [
        {
          name: '2026-10-09T14:00:00.000Z',
          count: 60,
          aggregations: { p95: { duration_ms: 480, size: 12 } },
        },
      ],
    })
    expect(result.aggregations.p50).toBe(50.5)
    expect(result.aggregations.p95).toBe(95.05)
    expect(result.aggregations.p99).toBeNull()
    expect(result.groups?.[0]?.aggregations?.p95).toEqual({ duration_ms: 480, size: 12 })
  })

  test('requires the aggregations block', () => {
    expect(() => decodeOrThrow(aggregateRecordsResponseSchema)({ groups: [] })).toThrow()
  })

  test('caps a grouped read at 500 groups', () => {
    expect(MAX_AGGREGATE_GROUPS).toBe(500)
  })
})

describe('Aggregate Read — the distribution of a field', () => {
  test('accepts a read grouped by ranges of a width, and one cut into a count of ranges', () => {
    expect(decodes(aggregateRecordsQuerySchema, { groupBy: 'amount', binWidth: '50' })).toBe(true)
    expect(decodes(aggregateRecordsQuerySchema, { groupBy: 'amount', binCount: '4' })).toBe(true)
  })

  test('answers the ranges it cut beside one group per range, empty ranges included', () => {
    const response = decodeOrThrow(aggregateRecordsResponseSchema)({
      aggregations: { count: 5 },
      bins: { start: 0, width: 50, count: 3 },
      groups: [
        { name: '0', count: 2 },
        { name: '50', count: 0 },
        { name: '100', count: 2 },
        { name: null, count: 1 },
      ],
    })
    expect(response.bins).toEqual({ start: 0, width: 50, count: 3 })
    expect(response.groups?.map((group) => group.count)).toEqual([2, 0, 2, 1])
  })

  test('answers a binned read over no values with no range and no start', () => {
    expect(
      decodes(aggregateRecordsResponseSchema, {
        aggregations: { count: 0 },
        bins: { start: null, width: null, count: 0 },
        groups: [],
      })
    ).toBe(true)
  })

  test('answers a distinct and an empty count, flat or per field, never null', () => {
    expect(
      decodes(aggregateRecordsResponseSchema, {
        aggregations: { count: 7, countDistinct: 4, countEmpty: { coupon: 2 } },
      })
    ).toBe(true)
    expect(
      decodes(aggregateRecordsResponseSchema, {
        aggregations: { count: 0, countDistinct: null },
      })
    ).toBe(false)
  })
})
