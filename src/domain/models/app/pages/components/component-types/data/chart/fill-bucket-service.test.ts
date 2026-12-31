/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_AGGREGATE_GROUPS } from '@/domain/models/api/tables/aggregate'
import {
  bucketKeyStart,
  bucketStartsBetween,
  FILL_BUCKET_LIMIT,
  nextBucketStart,
} from './fill-bucket-service'

const days = (times: readonly number[]): readonly string[] =>
  times.map((time) => new Date(time).toISOString().slice(0, 10))

describe('bucketKeyStart', () => {
  test('reads a month, a quarter, a year, a day and an instant as their first UTC instant', () => {
    expect(bucketKeyStart('2026-04')).toBe(Date.UTC(2026, 3, 1))
    expect(bucketKeyStart('2026-Q3')).toBe(Date.UTC(2026, 6, 1))
    expect(bucketKeyStart('2026')).toBe(Date.UTC(2026, 0, 1))
    expect(bucketKeyStart('2026-01-05')).toBe(Date.UTC(2026, 0, 5))
    expect(bucketKeyStart('2026-01-05T14:00:00.000Z')).toBe(Date.UTC(2026, 0, 5, 14))
  })

  test('a key naming no bucket is NaN', () => {
    expect(bucketKeyStart('Acme')).toBeNaN()
  })
})

describe('nextBucketStart', () => {
  test('steps a month, a quarter and a year by the calendar', () => {
    expect(nextBucketStart(Date.UTC(2026, 0, 1), 'month')).toBe(Date.UTC(2026, 1, 1))
    expect(nextBucketStart(Date.UTC(2026, 10, 1), 'quarter')).toBe(Date.UTC(2027, 1, 1))
    expect(nextBucketStart(Date.UTC(2026, 0, 1), 'year')).toBe(Date.UTC(2027, 0, 1))
  })

  test('steps a day and a week by their length', () => {
    expect(nextBucketStart(Date.UTC(2026, 1, 28), 'day')).toBe(Date.UTC(2026, 2, 1))
    expect(nextBucketStart(Date.UTC(2026, 0, 5), 'week')).toBe(Date.UTC(2026, 0, 12))
  })

  test('an unknown interval has no next bucket', () => {
    expect(nextBucketStart(0, 'fortnight')).toBeUndefined()
  })
})

describe('bucketStartsBetween', () => {
  test('draws every month from the first to the last, both included', () => {
    expect(days(bucketStartsBetween(Date.UTC(2026, 0, 1), Date.UTC(2026, 3, 1), 'month'))).toEqual([
      '2026-01-01',
      '2026-02-01',
      '2026-03-01',
      '2026-04-01',
    ])
  })

  test('draws every quarter across a year end', () => {
    expect(
      days(bucketStartsBetween(Date.UTC(2025, 9, 1), Date.UTC(2026, 3, 1), 'quarter'))
    ).toEqual(['2025-10-01', '2026-01-01', '2026-04-01'])
  })

  test('one bucket when the first is the last, none for an empty window', () => {
    expect(bucketStartsBetween(5, 5, 'day')).toEqual([5])
    expect(bucketStartsBetween(10, 5, 'day')).toEqual([])
    expect(bucketStartsBetween(Infinity, -Infinity, 'day')).toEqual([])
  })

  test('stops at the ceiling of one aggregate read', () => {
    expect(bucketStartsBetween(0, 10_000 * 60_000, 'minute')).toHaveLength(FILL_BUCKET_LIMIT)
  })

  test('the ceiling is the aggregate read group limit', () => {
    expect(FILL_BUCKET_LIMIT).toBe(MAX_AGGREGATE_GROUPS)
  })
})
