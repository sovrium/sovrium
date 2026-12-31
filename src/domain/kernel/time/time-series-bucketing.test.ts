/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DAY_MS, HOUR_MS } from './durations'
import {
  bucketKeyForMs,
  bucketRowsByTimestamp,
  buildDenseBucketGrid,
  buildWindowRelativeSeries,
  coerceTimestampToMs,
  fillMissingDays,
  intervalStepMs,
} from './time-series-bucketing'

describe('coerceTimestampToMs', () => {
  test('passes a number through unchanged', () => {
    expect(coerceTimestampToMs(1_700_000_000_000)).toBe(1_700_000_000_000)
  })

  test('reads epoch ms from a Date', () => {
    const date = new Date('2026-01-15T10:30:00.000Z')
    expect(coerceTimestampToMs(date)).toBe(date.getTime())
  })

  test('parses an ISO 8601 string', () => {
    expect(coerceTimestampToMs('2026-01-15T10:30:00.000Z')).toBe(
      new Date('2026-01-15T10:30:00.000Z').getTime()
    )
  })
})

describe('intervalStepMs', () => {
  test('1h → one hour', () => {
    expect(intervalStepMs('1h')).toBe(HOUR_MS)
  })

  test('1d → one day', () => {
    expect(intervalStepMs('1d')).toBe(DAY_MS)
  })
})

describe('bucketKeyForMs', () => {
  test('floors a mid-bucket timestamp to the bucket start', () => {
    // 10:37:42 with a 1h step floors to 10:00:00.
    const ms = new Date('2026-01-15T10:37:42.000Z').getTime()
    expect(bucketKeyForMs(ms, HOUR_MS)).toBe('2026-01-15T10:00:00.000Z')
  })

  test('a timestamp exactly on a boundary is its own bucket key', () => {
    const ms = new Date('2026-01-15T10:00:00.000Z').getTime()
    expect(bucketKeyForMs(ms, HOUR_MS)).toBe('2026-01-15T10:00:00.000Z')
  })

  test('1d step floors to the day start', () => {
    const ms = new Date('2026-01-15T23:59:59.000Z').getTime()
    expect(bucketKeyForMs(ms, DAY_MS)).toBe('2026-01-15T00:00:00.000Z')
  })
})

describe('bucketRowsByTimestamp', () => {
  test('counts rows into floor-aligned buckets', () => {
    const rows = [
      { at: '2026-01-15T10:05:00.000Z' },
      { at: '2026-01-15T10:55:00.000Z' },
      { at: '2026-01-15T11:01:00.000Z' },
    ]
    const map = bucketRowsByTimestamp({
      rows,
      getTimestamp: (r) => r.at,
      stepMs: HOUR_MS,
      initial: 0,
      accumulate: (acc) => acc + 1,
    })
    expect(map.get('2026-01-15T10:00:00.000Z')).toBe(2)
    expect(map.get('2026-01-15T11:00:00.000Z')).toBe(1)
    expect(map.size).toBe(2)
  })

  test('skips rows before fromMs when provided', () => {
    const rows = [{ at: '2026-01-15T09:30:00.000Z' }, { at: '2026-01-15T10:30:00.000Z' }]
    const map = bucketRowsByTimestamp({
      rows,
      getTimestamp: (r) => r.at,
      stepMs: HOUR_MS,
      initial: 0,
      accumulate: (acc) => acc + 1,
      fromMs: new Date('2026-01-15T10:00:00.000Z').getTime(),
    })
    expect(map.get('2026-01-15T09:00:00.000Z')).toBeUndefined()
    expect(map.get('2026-01-15T10:00:00.000Z')).toBe(1)
  })

  test('accumulates a structured value (runs + failures)', () => {
    const rows = [
      { at: '2026-01-15T10:10:00.000Z', status: 'failed' },
      { at: '2026-01-15T10:20:00.000Z', status: 'succeeded' },
    ]
    const map = bucketRowsByTimestamp({
      rows,
      getTimestamp: (r) => r.at,
      stepMs: HOUR_MS,
      initial: { runs: 0, failures: 0 },
      accumulate: (acc, r) => ({
        runs: acc.runs + 1,
        failures: acc.failures + (r.status === 'failed' ? 1 : 0),
      }),
    })
    expect(map.get('2026-01-15T10:00:00.000Z')).toEqual({ runs: 2, failures: 1 })
  })
})

describe('buildDenseBucketGrid', () => {
  test('an n-step window yields n + 1 points, every bucket present', () => {
    // 3-hour window → 4 points (10:00, 11:00, 12:00, 13:00).
    const grid = buildDenseBucketGrid({
      fromIso: '2026-01-15T10:00:00.000Z',
      toIso: '2026-01-15T13:00:00.000Z',
      stepMs: HOUR_MS,
      rowsByBucket: new Map(),
      emptyValue: { count: 0 },
    })
    expect(grid).toHaveLength(4)
    expect(grid.map((p) => p.timestamp)).toEqual([
      '2026-01-15T10:00:00.000Z',
      '2026-01-15T11:00:00.000Z',
      '2026-01-15T12:00:00.000Z',
      '2026-01-15T13:00:00.000Z',
    ])
    expect(grid.every((p) => p.count === 0)).toBe(true)
  })

  test('empty buckets carry emptyValue; populated buckets carry their value', () => {
    const grid = buildDenseBucketGrid({
      fromIso: '2026-01-15T10:00:00.000Z',
      toIso: '2026-01-15T12:00:00.000Z',
      stepMs: HOUR_MS,
      rowsByBucket: new Map([['2026-01-15T11:00:00.000Z', { count: 5 }]]),
      emptyValue: { count: 0 },
    })
    expect(grid).toEqual([
      { timestamp: '2026-01-15T10:00:00.000Z', count: 0 },
      { timestamp: '2026-01-15T11:00:00.000Z', count: 5 },
      { timestamp: '2026-01-15T12:00:00.000Z', count: 0 },
    ])
  })

  test('floor-aligns ragged window edges to bucket starts', () => {
    // 10:37 → floor 10:00; 12:12 → floor 12:00 → buckets 10/11/12 (3 points).
    const grid = buildDenseBucketGrid({
      fromIso: '2026-01-15T10:37:00.000Z',
      toIso: '2026-01-15T12:12:00.000Z',
      stepMs: HOUR_MS,
      rowsByBucket: new Map(),
      emptyValue: { count: 0 },
    })
    expect(grid.map((p) => p.timestamp)).toEqual([
      '2026-01-15T10:00:00.000Z',
      '2026-01-15T11:00:00.000Z',
      '2026-01-15T12:00:00.000Z',
    ])
  })

  test('a 24h / 1h window yields 25 points (24 full hours + boundary)', () => {
    const to = new Date('2026-01-15T10:37:00.000Z')
    const from = new Date(to.getTime() - 24 * HOUR_MS)
    const grid = buildDenseBucketGrid({
      fromIso: from.toISOString(),
      toIso: to.toISOString(),
      stepMs: HOUR_MS,
      rowsByBucket: new Map(),
      emptyValue: { count: 0 },
    })
    expect(grid).toHaveLength(25)
  })

  test('a degenerate zero-width window still yields at least one bucket', () => {
    const grid = buildDenseBucketGrid({
      fromIso: '2026-01-15T10:00:00.000Z',
      toIso: '2026-01-15T10:00:00.000Z',
      stepMs: HOUR_MS,
      rowsByBucket: new Map(),
      emptyValue: { count: 0 },
    })
    expect(grid).toHaveLength(1)
  })
})

describe('buildWindowRelativeSeries', () => {
  const window24h = {
    fromIso: '2026-01-14T10:37:00.000Z',
    toIso: '2026-01-15T10:37:00.000Z',
  }

  test('a 24h / 1h window yields exactly 24 points (not the grid-aligned 25)', () => {
    const series = buildWindowRelativeSeries({
      rows: [] as ReadonlyArray<{ at: string }>,
      getTimestamp: (row) => row.at,
      ...window24h,
      stepMs: HOUR_MS,
      initial: { count: 0 },
      accumulate: (acc) => ({ count: acc.count + 1 }),
    })
    expect(series).toHaveLength(24)
  })

  test('the first point opens the window and points are start edges one step apart', () => {
    const series = buildWindowRelativeSeries({
      rows: [] as ReadonlyArray<{ at: string }>,
      getTimestamp: (row) => row.at,
      ...window24h,
      stepMs: HOUR_MS,
      initial: { count: 0 },
      accumulate: (acc) => ({ count: acc.count + 1 }),
    })
    // The window opens at `from` exactly — an end-edge convention would start
    // one hour later and claim the final bucket covers an hour still to come.
    expect(series[0]!.timestamp).toBe(window24h.fromIso)
    expect(series[1]!.timestamp).toBe('2026-01-14T11:37:00.000Z')
    expect(series.at(-1)!.timestamp).toBe('2026-01-15T09:37:00.000Z')
  })

  test('folds rows into the bucket that contains them, leaving idle buckets zero', () => {
    const series = buildWindowRelativeSeries({
      rows: [
        // Buckets are window-relative, so bucket 0 spans [10:37, 11:37) — the
        // 11:00 row belongs to it, not to a calendar-aligned "11:00 hour".
        { at: '2026-01-14T10:40:00.000Z', size: 10 }, // bucket 0
        { at: '2026-01-14T11:00:00.000Z', size: 20 }, // bucket 0
        { at: '2026-01-14T12:36:59.000Z', size: 30 }, // bucket 1 (still < 12:37)
      ],
      getTimestamp: (row) => row.at,
      ...window24h,
      stepMs: HOUR_MS,
      initial: { uploads: 0, bytes: 0 },
      accumulate: (acc, row) => ({ uploads: acc.uploads + 1, bytes: acc.bytes + row.size }),
    })
    expect(series[0]).toEqual({
      timestamp: '2026-01-14T10:37:00.000Z',
      uploads: 2,
      bytes: 30,
    })
    expect(series[1]).toEqual({
      timestamp: '2026-01-14T11:37:00.000Z',
      uploads: 1,
      bytes: 30,
    })
    expect(series[2]).toEqual({
      timestamp: '2026-01-14T12:37:00.000Z',
      uploads: 0,
      bytes: 0,
    })
  })

  test('drops rows older than the window and folds later-than-`to` rows into the last bucket', () => {
    const series = buildWindowRelativeSeries({
      rows: [
        { at: '2026-01-14T09:00:00.000Z', size: 999 }, // before `from` — dropped
        { at: '2026-01-15T10:36:00.000Z', size: 7 }, // final bucket
        { at: '2026-01-15T10:38:00.000Z', size: 5 }, // past `to` — clamped in
      ],
      getTimestamp: (row) => row.at,
      ...window24h,
      stepMs: HOUR_MS,
      initial: { uploads: 0, bytes: 0 },
      accumulate: (acc, row) => ({ uploads: acc.uploads + 1, bytes: acc.bytes + row.size }),
    })
    const total = series.reduce((sum, point) => sum + point.uploads, 0)
    expect(total).toBe(2)
    expect(series.at(-1)).toEqual({
      timestamp: '2026-01-15T09:37:00.000Z',
      uploads: 2,
      bytes: 12,
    })
  })

  test('reads Date and epoch-ms timestamps as well as ISO strings', () => {
    const series = buildWindowRelativeSeries({
      rows: [
        { at: new Date('2026-01-14T10:40:00.000Z') as Readonly<Date> | number },
        { at: new Date('2026-01-14T11:40:00.000Z').getTime() },
      ],
      getTimestamp: (row) => row.at,
      ...window24h,
      stepMs: HOUR_MS,
      initial: { count: 0 },
      accumulate: (acc) => ({ count: acc.count + 1 }),
    })
    expect(series[0]!.count).toBe(1)
    expect(series[1]!.count).toBe(1)
  })

  test('a 7d / 1d window yields exactly 7 points', () => {
    const to = new Date('2026-01-15T10:37:00.000Z')
    const series = buildWindowRelativeSeries({
      rows: [] as ReadonlyArray<{ at: string }>,
      getTimestamp: (row) => row.at,
      fromIso: new Date(to.getTime() - 7 * DAY_MS).toISOString(),
      toIso: to.toISOString(),
      stepMs: DAY_MS,
      initial: { count: 0 },
      accumulate: (acc) => ({ count: acc.count + 1 }),
    })
    expect(series).toHaveLength(7)
  })
})

const point = (day: string, n: number) => ({ day, n })
const fill = (points: ReadonlyArray<{ day: string; n: number }>) =>
  fillMissingDays({
    points,
    dayOf: (p) => p.day,
    fromIso: '2026-10-11T09:30:00.000Z',
    toIso: '2026-10-14T18:00:00.000Z',
    emptyPoint: (day, like) => ({ day: `${day}${like.day.slice(10)}`, n: 0 }),
  })

describe('fillMissingDays', () => {
  test('fills every day of the window around one active day', () => {
    expect(fill([point('2026-10-13', 4)])).toEqual([
      point('2026-10-11', 0),
      point('2026-10-12', 0),
      point('2026-10-13', 4),
      point('2026-10-14', 0),
    ])
  })

  test('an empty series stays empty', () => {
    expect(fill([])).toEqual([])
  })

  test('a filled day borrows the series key suffix', () => {
    const filled = fill([point('2026-10-12 00:00:00+00', 2)])
    expect(filled.map((p) => p.day)).toEqual([
      '2026-10-11 00:00:00+00',
      '2026-10-12 00:00:00+00',
      '2026-10-13 00:00:00+00',
      '2026-10-14 00:00:00+00',
    ])
  })

  test('keeps a point outside the window, in day order', () => {
    expect(fill([point('2026-10-20', 1)]).at(-1)).toEqual(point('2026-10-20', 1))
  })
})
