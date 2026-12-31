/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chartFillWindow,
  fillBucketCount,
  fillWindowAt,
  relativeFillRange,
} from './fill-empty-service'

const NOW = new Date('2026-10-09T15:30:00.000Z')
const lastDay = [{ field: 'received_at', operator: 'gte', value: '$now-24h' }]

describe('relativeFillRange', () => {
  test('reads a $now-N lower bound on the grouping field', () => {
    expect(relativeFillRange(lastDay, 'received_at')).toEqual({
      token: '$now-24h',
      spanMs: 86_400_000,
    })
  })

  test('ignores another field, an upper bound and a literal', () => {
    expect(relativeFillRange(lastDay, 'seen_at')).toBeUndefined()
    expect(
      relativeFillRange(
        [{ field: 'received_at', operator: 'lte', value: '$now-1h' }],
        'received_at'
      )
    ).toBeUndefined()
    expect(
      relativeFillRange(
        [{ field: 'received_at', operator: 'gte', value: '2026-10-01' }],
        'received_at'
      )
    ).toBeUndefined()
  })

  test('reads no span from a bound at or after now', () => {
    for (const value of ['$now', '$now+1h', '$now-1y']) {
      expect(
        relativeFillRange([{ field: 'received_at', operator: 'gte', value }], 'received_at')
      ).toBeUndefined()
    }
  })
})

describe('fillWindowAt', () => {
  test('ends with the bucket holding now and spans the range', () => {
    expect(fillWindowAt(NOW, 86_400_000, 3_600_000)).toEqual({
      from: '2026-10-08T16:00:00.000Z',
      to: '2026-10-09T15:00:00.000Z',
    })
  })

  test('counts the buckets of a range', () => {
    expect(fillBucketCount(86_400_000, 3_600_000)).toBe(24)
    expect(fillBucketCount(7 * 86_400_000, 60_000)).toBe(10_080)
  })
})

const chart = (fillEmpty: boolean, filter: unknown = lastDay) => ({
  chartAggregate: { groupBy: 'received_at', interval: 'hour', fillEmpty },
  dataSource: { table: 'transactions', filter },
})

describe('chartFillWindow', () => {
  test('resolves the window of a filling chart', () => {
    expect(chartFillWindow(chart(true), NOW)?.from).toBe('2026-10-08T16:00:00.000Z')
  })

  test('reads a lower bound the render already resolved to an instant', () => {
    const resolved = [{ field: 'received_at', operator: 'gte', value: '2026-10-08T15:30:00.000Z' }]
    expect(chartFillWindow(chart(true, resolved), NOW)).toEqual({
      from: '2026-10-08T16:00:00.000Z',
      to: '2026-10-09T15:00:00.000Z',
    })
  })

  test('measures a resolved bound from the minute the render resolved it at', () => {
    const resolved = [{ field: 'received_at', operator: 'gte', value: '2026-10-08T15:30:00.000Z' }]
    const window = chartFillWindow(chart(true, resolved), new Date('2026-10-09T15:30:42.000Z'))
    expect(window).toEqual(chartFillWindow(chart(true), new Date('2026-10-09T15:30:42.000Z')))
    expect(window?.from).toBe('2026-10-08T16:00:00.000Z')
  })

  test('has no window without fillEmpty or a range', () => {
    expect(chartFillWindow(chart(false), NOW)).toBeUndefined()
    expect(chartFillWindow(chart(true, []), NOW)).toBeUndefined()
  })
})
