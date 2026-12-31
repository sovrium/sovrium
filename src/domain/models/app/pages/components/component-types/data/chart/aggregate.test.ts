/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ChartAggregateFunctionSchema,
  ChartDateIntervalSchema,
  ChartAggregateOrderSchema,
  ChartAggregateSchema,
} from './aggregate'

describe('ChartAggregateFunctionSchema', () => {
  const decode = Schema.decodeUnknownSync(ChartAggregateFunctionSchema)

  test('accepts valid functions', () => {
    expect(decode('count')).toBe('count')
    expect(decode('sum')).toBe('sum')
    expect(decode('avg')).toBe('avg')
    expect(decode('min')).toBe('min')
    expect(decode('max')).toBe('max')
  })

  test('rejects invalid function', () => {
    expect(() => decode('median')).toThrow()
  })

  test('accepts the five percentiles and refuses any other', () => {
    expect(decode('p50')).toBe('p50')
    expect(decode('p95')).toBe('p95')
    expect(decode('p99')).toBe('p99')
    expect(() => decode('p97')).toThrow()
  })
})

describe('ChartDateIntervalSchema', () => {
  const decode = Schema.decodeUnknownSync(ChartDateIntervalSchema)

  test('accepts valid intervals', () => {
    expect(decode('day')).toBe('day')
    expect(decode('week')).toBe('week')
    expect(decode('month')).toBe('month')
    expect(decode('quarter')).toBe('quarter')
    expect(decode('year')).toBe('year')
  })

  test('accepts the sub-day buckets of a datetime field', () => {
    expect(decode('minute')).toBe('minute')
    expect(decode('hour')).toBe('hour')
  })

  test('rejects invalid interval', () => {
    expect(() => decode('second')).toThrow()
    expect(() => decode('fortnight')).toThrow()
  })
})

describe('ChartAggregateOrderSchema', () => {
  const decode = Schema.decodeUnknownSync(ChartAggregateOrderSchema)

  test('accepts the four category orders', () => {
    expect(decode('option')).toBe('option')
    expect(decode('label')).toBe('label')
    expect(decode('value-asc')).toBe('value-asc')
    expect(decode('value-desc')).toBe('value-desc')
  })

  test('rejects an order it does not know', () => {
    expect(() => decode('by-size')).toThrow()
  })
})

describe('ChartAggregateSchema', () => {
  const decode = Schema.decodeUnknownSync(ChartAggregateSchema)

  test('accepts count aggregate without field', () => {
    const result = decode({ function: 'count', groupBy: 'category' })
    expect(result.function).toBe('count')
    expect(result.groupBy).toBe('category')
  })

  test('accepts sum with field and interval', () => {
    const result = decode({
      function: 'sum',
      field: 'amount',
      groupBy: 'createdAt',
      interval: 'month',
    })
    expect(result.function).toBe('sum')
    expect(result.interval).toBe('month')
  })

  test('rejects missing groupBy', () => {
    expect(() => decode({ function: 'sum', field: 'amount' })).toThrow()
  })

  test('accepts an order beside the grouping', () => {
    const result = decode({
      function: 'sum',
      field: 'value',
      groupBy: 'stage',
      order: 'value-desc',
    })
    expect(result.order).toBe('value-desc')
  })

  test('leaves the order absent when none is declared', () => {
    expect(decode({ function: 'count', groupBy: 'stage' }).order).toBeUndefined()
  })
})

describe('ChartAggregateSchema — folding the tail into Other', () => {
  const decode = Schema.decodeUnknownSync(ChartAggregateSchema)

  test('decodes a five-category limit with a translated remainder label', () => {
    expect(
      decode({
        function: 'sum',
        field: 'amount',
        groupBy: 'category',
        limit: 5,
        otherLabel: 'Autres',
      })
    ).toEqual({
      function: 'sum',
      field: 'amount',
      groupBy: 'category',
      limit: 5,
      otherLabel: 'Autres',
    })
  })

  test('refuses a zero or fractional limit', () => {
    expect(() => decode({ function: 'count', groupBy: 'category', limit: 0 })).toThrow(
      'at ["limit"]'
    )
    expect(() => decode({ function: 'count', groupBy: 'category', limit: 2.5 })).toThrow(
      'at ["limit"]'
    )
  })
})

describe('ChartAggregateSchema — percentiles and sub-day buckets', () => {
  const decode = Schema.decodeUnknownSync(ChartAggregateSchema)

  test('accepts a p95 per route', () => {
    const result = decode({ function: 'p95', field: 'duration_ms', groupBy: 'route' })
    expect(result.function).toBe('p95')
    expect(result.field).toBe('duration_ms')
  })

  test('accepts an average per minute of a datetime', () => {
    const result = decode({
      function: 'avg',
      field: 'latency_ms',
      groupBy: 'checked_at',
      interval: 'minute',
    })
    expect(result.interval).toBe('minute')
  })
})

describe('ChartAggregateSchema — fillEmpty', () => {
  const decode = Schema.decodeUnknownSync(ChartAggregateSchema)

  test('accepts fillEmpty on an hourly count', () => {
    const aggregate = decode({
      function: 'count',
      groupBy: 'placed_at',
      interval: 'hour',
      fillEmpty: true,
    })
    expect(aggregate.fillEmpty).toBe(true)
  })

  test('omitted, the aggregate decodes as before', () => {
    expect(decode({ function: 'count', groupBy: 'placed_at' })).toEqual({
      function: 'count',
      groupBy: 'placed_at',
    })
  })

  test('refuses a non-boolean', () => {
    expect(() => decode({ function: 'count', groupBy: 'placed_at', fillEmpty: 'yes' })).toThrow()
  })
})

describe('ChartAggregateSchema — the distinct and empty counts', () => {
  const decode = Schema.decodeUnknownSync(ChartAggregateSchema)

  test('accepts the distinct customers per region and the records without a coupon', () => {
    const distinct = decode({ function: 'countDistinct', field: 'customer', groupBy: 'region' })
    const empty = decode({ function: 'countEmpty', field: 'coupon', groupBy: 'region' })
    expect([distinct.function, empty.function]).toEqual(['countDistinct', 'countEmpty'])
  })
})

describe('ChartAggregateSchema — bins', () => {
  const decode = Schema.decodeUnknownSync(ChartAggregateSchema)
  const strict = (input: unknown) =>
    Schema.decodeUnknownSync(ChartAggregateSchema)(input, { onExcessProperty: 'error' })

  test('accepts ranges of a width, a decimal width included', () => {
    expect(decode({ function: 'count', groupBy: 'amount', bins: { width: 50 } }).bins).toEqual({
      width: 50,
    })
    expect(decode({ function: 'count', groupBy: 'rate', bins: { width: 0.5 } }).bins).toEqual({
      width: 0.5,
    })
  })

  test('accepts a count of ranges from 1 to 100', () => {
    expect(decode({ function: 'count', groupBy: 'amount', bins: { count: 1 } }).bins).toEqual({
      count: 1,
    })
    expect(decode({ function: 'count', groupBy: 'amount', bins: { count: 100 } }).bins).toEqual({
      count: 100,
    })
  })

  test('refuses a width of zero or below, and a count outside 1 to 100 or not whole', () => {
    expect(() => decode({ function: 'count', groupBy: 'amount', bins: { width: 0 } })).toThrow()
    expect(() => decode({ function: 'count', groupBy: 'amount', bins: { width: -5 } })).toThrow()
    expect(() => decode({ function: 'count', groupBy: 'amount', bins: { count: 0 } })).toThrow()
    expect(() => decode({ function: 'count', groupBy: 'amount', bins: { count: 101 } })).toThrow()
    expect(() => decode({ function: 'count', groupBy: 'amount', bins: { count: 2.5 } })).toThrow()
  })

  test('refuses empty bins, and a width and a count together as the config is read', () => {
    expect(() => decode({ function: 'count', groupBy: 'amount', bins: {} })).toThrow()
    expect(() =>
      strict({ function: 'count', groupBy: 'amount', bins: { width: 50, count: 4 } })
    ).toThrow()
  })
})
