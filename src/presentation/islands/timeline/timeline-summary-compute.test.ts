/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  periodBand,
  summaryRow,
  summaryWindow,
  type SummaryFunction,
} from './timeline-summary-compute'
import type { TimelineItem, TimelineZoom } from './timeline-compute'

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so code of the wrong cost would take over ten seconds while the correct
 * code takes a few milliseconds alone, so a second tells the two apart with
 * load headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = <A>(work: () => A): { readonly value: A; readonly ms: number } => {
  const started = performance.now()
  const value = work()
  return { value, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only the wrong cost does).
 */
const fastestRun = <A>(
  work: () => A,
  attemptsLeft = 3
): { readonly value: A; readonly ms: number } => {
  const run = timedRun(work)
  if (attemptsLeft <= 1 || run.ms <= SEPARATION_BUDGET_MS || run.ms > SEPARATION_BUDGET_MS * 10) {
    return run
  }
  const next = fastestRun(work, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

/** A record from `from` to `to` (`YYYY-MM-DD`), with its summary number and capacity. */
const item = (
  id: string,
  [from, to]: readonly [string, string],
  measure?: number,
  capacity?: number
): TimelineItem => ({
  id,
  label: id,
  start: Date.parse(from),
  end: Date.parse(to),
  kind: 'bar',
  dependsOn: [],
  ...(measure === undefined ? {} : { measure }),
  ...(capacity === undefined ? {} : { capacity }),
})

/** The first cell of a weekly utilization row, as its text and its level. */
const utilizationOf = (items: readonly TimelineItem[]) => {
  const window = summaryWindow(items, 'week', 'UTC')
  if (window === undefined) throw new Error('no window')
  const [cell] = summaryRow(items, window, 'utilization')
  return [cell?.text, cell?.level]
}

/** A row as `{ period: text }`. */
const rowOf = (items: readonly TimelineItem[], zoom: TimelineZoom, fn: SummaryFunction) => {
  const window = summaryWindow(items, zoom, 'UTC')
  if (window === undefined) throw new Error('no window')
  return Object.fromEntries(summaryRow(items, window, fn).map((c) => [c.period.key, c.text]))
}

const jobs = [
  item('survey', ['2026-03-10', '2026-03-20'], 5),
  item('design', ['2026-03-25', '2026-04-05'], 8),
  item('build', ['2026-04-06', '2026-04-20'], 13),
]

describe('summaryWindow', () => {
  test('ISO weeks start on Monday', () => {
    const window = summaryWindow([item('a', ['2026-03-04', '2026-03-10'])], 'week', 'UTC')
    expect(window?.periods.map((p) => p.key)).toEqual(['2026-03-02', '2026-03-09'])
  })

  test('quarters and years start on their first day', () => {
    const items = [item('a', ['2026-02-10', '2026-05-01'])]
    expect(summaryWindow(items, 'quarter', 'UTC')?.periods.map((p) => p.key)).toEqual([
      '2026-01-01',
      '2026-04-01',
    ])
    expect(summaryWindow(items, 'year', 'UTC')?.periods.map((p) => p.key)).toEqual(['2026-01-01'])
  })

  test('more than 366 periods draws no summary', () => {
    expect(summaryWindow([item('a', ['2025-01-01', '2026-02-01'])], 'day', 'UTC')).toBeUndefined()
    expect(
      summaryWindow([item('a', ['2025-01-01', '2025-12-31'])], 'day', 'UTC')?.periods
    ).toHaveLength(365)
  })
})

describe('summaryRow', () => {
  test('sums per month, a month nothing overlaps left empty', () => {
    expect(rowOf(jobs, 'month', 'sum')).toEqual({ '2026-03-01': '13', '2026-04-01': '21' })
    expect(rowOf(jobs, 'month', 'count')).toEqual({ '2026-03-01': '2', '2026-04-01': '2' })
  })

  test('average and median round to two decimals; min, max and range', () => {
    const items = [
      item('a', ['2026-03-02', '2026-03-03'], 1),
      item('b', ['2026-03-02', '2026-03-03'], 2),
      item('c', ['2026-03-02', '2026-03-03'], 2),
      item('d', ['2026-03-02', '2026-03-03']),
    ]
    expect(rowOf(items, 'week', 'average')).toEqual({ '2026-03-02': '1.67' })
    expect(rowOf(items, 'week', 'median')).toEqual({ '2026-03-02': '2' })
    expect(rowOf(items, 'week', 'min')).toEqual({ '2026-03-02': '1' })
    expect(rowOf(items, 'week', 'max')).toEqual({ '2026-03-02': '2' })
    expect(rowOf(items, 'week', 'range')).toEqual({ '2026-03-02': '1' })
    expect(rowOf(items, 'week', 'count')).toEqual({ '2026-03-02': '4' })
  })

  test('a period overlapped only by records without a value is empty', () => {
    expect(rowOf([item('a', ['2026-03-02', '2026-03-03'])], 'week', 'sum')).toEqual({
      '2026-03-02': '',
    })
  })

  test('utilization: share of the week, rounded half up, with its level', () => {
    const ada = [
      item('audit', ['2026-03-02', '2026-03-06'], 8, 8),
      item('workshop', ['2026-03-04', '2026-03-08'], 4, 8),
    ]
    expect(utilizationOf(ada)).toEqual(['107%', 'over'])
    expect(utilizationOf([item('m', ['2026-03-02', '2026-03-08'], 6, 8)])).toEqual(['75%', 'high'])
    expect(utilizationOf([item('d', ['2026-03-02', '2026-03-08'], 4, 8)])).toEqual(['50%', 'ok'])
    expect(utilizationOf([item('c', ['2026-03-03', '2026-03-04'], 6, 0)])).toEqual([
      '',
      'unavailable',
    ])
    expect(utilizationOf([item('c', ['2026-03-03', '2026-03-04'], 6)])).toEqual(['', 'unavailable'])
    // 1 hour of a 2-hour day over a week: 7.14% rounds to 7%
    expect(utilizationOf([item('x', ['2026-03-02', '2026-03-02'], 1, 2)])).toEqual(['7%', 'ok'])
  })

  test('1,000 records over 52 weekly periods fill every period', () => {
    const items = Array.from({ length: 1000 }, (_, i) =>
      item(String(i), ['2026-01-05', '2027-01-03'], i % 9, 40)
    )
    const window = summaryWindow(items, 'week', 'UTC')
    if (window === undefined) throw new Error('no window')
    const row = summaryRow(items, window, 'median')
    expect(window?.periods).toHaveLength(52)
    expect(row.map((cell) => cell.text)).toEqual(Array.from({ length: 52 }, () => '4'))
  })

  test('linear in a busy period: 200,000 records in one week', () => {
    // Copying a period's numbers per record moves some twenty billion values
    // for 200,000 records in one week, far past ten seconds; appending each
    // once takes milliseconds.
    const items = Array.from({ length: 200_000 }, (_, i) =>
      item(String(i), ['2026-03-10', '2026-03-11'], i % 9)
    )
    const window = summaryWindow(items, 'week', 'UTC')
    if (window === undefined) throw new Error('no window')
    const { value: row, ms } = fastestRun(() => summaryRow(items, window, 'median'))
    expect(row.map((cell) => cell.text)).toEqual(['4'])
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
  })
})

describe('a summary over 200,000 records', () => {
  test('takes the range without spreading the values into one call', () => {
    const many = Array.from({ length: 200_000 }, (_, index) =>
      item(`r${index}`, ['2026-03-10', '2026-03-11'], index)
    )
    expect(rowOf(many, 'year', 'range')).toEqual({ '2026-01-01': '199999' })
  })
})

/** A one-instant record. */
const at = (id: string, instant: string, measure = 1): TimelineItem => ({
  id,
  label: id,
  start: Date.parse(instant),
  kind: 'point',
  dependsOn: [],
  measure,
})
const dayKeys = (items: readonly TimelineItem[], zone: string) =>
  summaryWindow(items, 'day', zone)?.periods.map((p) => p.key)

describe('the one zone of a datetime timeline', () => {
  test('counts an instant on the calendar day it falls on in the zone', () => {
    const late = [at('a', '2026-03-01T23:30:00Z')]
    expect(dayKeys(late, 'Europe/Paris')).toEqual(['2026-03-02'])
    expect(dayKeys(late, 'UTC')).toEqual(['2026-03-01'])
  })

  test('counts the first half hour after a change of offset on its own Monday', () => {
    // Paris moves to summer time that Sunday; 22:30 UTC that evening is 00:30 on the Monday.
    const items = [at('a', '2026-03-29T22:30:00Z')]
    expect(summaryWindow(items, 'week', 'Europe/Paris')?.periods.map((p) => p.key)).toEqual([
      '2026-03-30',
    ])
    expect(summaryWindow(items, 'week', 'UTC')?.periods.map((p) => p.key)).toEqual(['2026-03-23'])
  })

  test('places a period on the axis from its midnight in the zone, a short day being short', () => {
    const items = [at('a', '2026-03-29T10:00:00Z')]
    const window = summaryWindow(items, 'day', 'Europe/Paris')
    const [period] = window?.periods ?? []
    expect(period?.from).toBe(Date.parse('2026-03-28T23:00:00Z'))
    expect(period?.to).toBe(Date.parse('2026-03-29T22:00:00Z'))
    if (period === undefined) throw new Error('no period')
    const bounds = { min: period.from, max: period.from + 2 * 23 * 3_600_000 }
    expect(periodBand(period, bounds)).toEqual({ left: 0, width: 50 })
  })

  test('turns the ISO week and the year where the zone does', () => {
    // 23:30 UTC on the last day of the year is 00:30 on new year's day in Paris, the same ISO week.
    const items = [at('a', '2026-12-31T23:30:00Z', 4), at('b', '2027-01-04T08:00:00Z', 6)]
    expect(rowOfZone(items, 'year', 'sum', 'Europe/Paris')).toEqual({ '2027-01-01': '10' })
    expect(rowOfZone(items, 'year', 'sum', 'UTC')).toEqual({ '2026-01-01': '4', '2027-01-01': '6' })
    expect(rowOfZone(items, 'week', 'count', 'Europe/Paris')).toEqual({
      '2026-12-28': '1',
      '2027-01-04': '1',
    })
  })
})

const rowOfZone = (
  items: readonly TimelineItem[],
  zoom: TimelineZoom,
  fn: SummaryFunction,
  zone: string
) => {
  const window = summaryWindow(items, zoom, zone)
  if (window === undefined) throw new Error('no window')
  return Object.fromEntries(summaryRow(items, window, fn).map((c) => [c.period.key, c.text]))
}
