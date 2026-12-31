/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeSparklineSeries, resolveKpiThresholdColor } from './kpi-compute'

describe('resolveKpiThresholdColor', () => {
  const thresholds = [
    { value: 100, color: 'red' },
    { value: 500, color: 'yellow' },
    { value: 1000, color: 'green' },
  ]

  test('returns undefined when no thresholds configured', () => {
    expect(resolveKpiThresholdColor(50, undefined)).toBeUndefined()
    expect(resolveKpiThresholdColor(50, [])).toBeUndefined()
  })

  test('applies no color when below every boundary', () => {
    // A threshold applies when the metric MEETS its boundary, so below the
    // first one none has been met and the metric is uncolored. Painting it the
    // first band's color would make just-under and just-over the alert line
    // look identical, which is the one comparison the option exists to show.
    expect(resolveKpiThresholdColor(50, thresholds)).toBeUndefined()
    expect(resolveKpiThresholdColor(99.9, thresholds)).toBeUndefined()
  })

  test('applies highest met threshold color', () => {
    expect(resolveKpiThresholdColor(100, thresholds)).toBe('red')
    expect(resolveKpiThresholdColor(750, thresholds)).toBe('yellow')
    expect(resolveKpiThresholdColor(1500, thresholds)).toBe('green')
  })

  test('handles unsorted thresholds', () => {
    const unsorted = [
      { value: 1000, color: 'green' },
      { value: 100, color: 'red' },
      { value: 500, color: 'yellow' },
    ]
    expect(resolveKpiThresholdColor(600, unsorted)).toBe('yellow')
  })
})

describe('computeSparklineSeries', () => {
  const config = {
    field: 'amount',
    groupBy: 'created_at',
    interval: 'day' as const,
    days: 30,
  }

  test('returns empty series for no records', () => {
    expect(computeSparklineSeries([], config)).toEqual([])
  })

  test('buckets records by ISO day ascending', () => {
    const records = [
      { amount: 100, created_at: '2025-06-05 10:00:00' },
      { amount: 50, created_at: '2025-06-01 10:00:00' },
      { amount: 200, created_at: '2025-06-10 10:00:00' },
    ]
    expect(computeSparklineSeries(records, config)).toEqual([50, 100, 200])
  })

  test('sums multiple records in the same day bucket', () => {
    const records = [
      { amount: 100, created_at: '2025-06-01 09:00:00' },
      { amount: 25, created_at: '2025-06-01 18:00:00' },
    ]
    expect(computeSparklineSeries(records, config)).toEqual([125])
  })

  test('skips records with missing or invalid dates and values', () => {
    const records = [
      { amount: 100, created_at: '2025-06-01 10:00:00' },
      { amount: 'oops', created_at: '2025-06-02 10:00:00' },
      { amount: 50, created_at: 'not-a-date' },
    ]
    expect(computeSparklineSeries(records, config)).toEqual([100])
  })
})
