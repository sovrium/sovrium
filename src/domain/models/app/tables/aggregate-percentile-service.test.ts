/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AGGREGATE_PERCENTILES,
  describeUnknownPercentile,
  interpolatePercentile,
  isAggregatePercentile,
  looksLikePercentile,
  percentOf,
  percentileFieldsOf,
} from './aggregate-percentile-service'

describe('interpolatePercentile', () => {
  const hundred = Array.from({ length: 100 }, (_, n) => ((n * 37) % 100) + 1)

  test('interpolates between the two values around the rank, never nearest-rank', () => {
    expect(interpolatePercentile(hundred, 'p50')).toBeCloseTo(50.5, 9)
    expect(interpolatePercentile(hundred, 'p75')).toBeCloseTo(75.25, 9)
    expect(interpolatePercentile(hundred, 'p90')).toBeCloseTo(90.1, 9)
    expect(interpolatePercentile(hundred, 'p95')).toBeCloseTo(95.05, 9)
    expect(interpolatePercentile(hundred, 'p99')).toBeCloseTo(99.01, 9)
  })

  test('a whole rank answers that value; one value is its own percentile', () => {
    expect(interpolatePercentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110], 'p50')).toBe(60)
    expect(interpolatePercentile([480], 'p95')).toBe(480)
  })

  test('ignores non-finite values and answers undefined over none', () => {
    expect(interpolatePercentile([Number.NaN, 4, 2], 'p50')).toBe(3)
    expect(interpolatePercentile([], 'p95')).toBeUndefined()
    expect(interpolatePercentile([Number.NaN], 'p95')).toBeUndefined()
  })
})

describe('the closed list', () => {
  test('names five percentiles and their percentages', () => {
    expect(AGGREGATE_PERCENTILES).toEqual(['p50', 'p75', 'p90', 'p95', 'p99'])
    expect(percentOf('p95')).toBe(95)
  })

  test('tells a listed percentile from one only shaped like it', () => {
    expect(isAggregatePercentile('p95')).toBe(true)
    expect(isAggregatePercentile('p97')).toBe(false)
    expect(looksLikePercentile('p97')).toBe(true)
    expect(looksLikePercentile('avg')).toBe(false)
    expect(looksLikePercentile('p')).toBe(false)
  })

  test('the refusal names the value and the five', () => {
    const message = describeUnknownPercentile('p97')
    expect(message).toContain('p97')
    expect(message).toContain('p50, p75, p90, p95, p99')
  })

  test('collects the fields of every percentile once', () => {
    expect(percentileFieldsOf({ p50: ['a', 'b'], p95: ['a'] })).toEqual(['a', 'b'])
    expect(percentileFieldsOf({})).toEqual([])
  })
})
