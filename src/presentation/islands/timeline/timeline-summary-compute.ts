/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { extentOf, zonedDayOf, zonedDayStart } from './timeline-zone'
import type { TimelineItem, TimelineZoom } from './timeline-compute'
import type { TimelineSummary } from '@/domain/models/app/pages/components/component-types/display/timeline/schema'

/**
 * A timeline's summary row: one value per period of the zoom, over the records
 * the timeline draws — which are the records the records API gave this reader,
 * so a record she may not read is never counted.
 *
 * Periods are calendar periods (a day, an ISO week from Monday, a calendar
 * month, quarter or year) of the timeline's one zone: UTC for a `date` field,
 * whose value is a calendar date, and for a `datetime` field the zone it
 * declares, else the reader's own: the zone its axis is labelled in. A record
 * falls on the calendar days its instants fall on in that zone. It overlaps a
 * period when its first day is on or before the period's last day and its last
 * day on or after the period's first; days are counted inclusive.
 *
 * Cost: each record visits only the periods it spans, so a row costs the sum
 * of its records' spans in periods (records × periods at worst), never a scan
 * of every record per period.
 */

/** The functions a summary computes, as the schema declares them. */
export type SummaryFunction = TimelineSummary['function']

/** A utilization cell's level. */
export type UtilizationLevel = 'over' | 'high' | 'ok' | 'unavailable'

/** One period of the window. */
export interface SummaryPeriod {
  /** The period's first day, `YYYY-MM-DD`. */
  readonly key: string
  /** First and last calendar day numbers (days since 1970-01-01), inclusive. */
  readonly firstDay: number
  readonly lastDay: number
  /** The instants the period begins and ends at in the timeline's zone, for its place on the axis. */
  readonly from: number
  readonly to: number
}

/** One cell of a row: its text (empty when nothing overlaps) and, for utilization, its level. */
export interface SummaryCell {
  readonly period: SummaryPeriod
  readonly text: string
  readonly level?: UtilizationLevel
}

const DAY = 86_400_000

/** A window of more than this many periods draws no summary. */
export const MAX_SUMMARY_PERIODS = 366

/** The year and month (0-based) of a UTC day number. */
const yearMonth = (day: number): readonly [number, number] => {
  const date = new Date(day * DAY)
  return [date.getUTCFullYear(), date.getUTCMonth()]
}

const utcDayOf = (year: number, month: number): number => Date.UTC(year, month, 1) / DAY

/** The ordinal of the period holding `day` at `zoom` (1970-01-01 was a Thursday). */
function periodOrdinal(day: number, zoom: TimelineZoom): number {
  if (zoom === 'day') return day
  if (zoom === 'week') return Math.floor((day + 3) / 7)
  const [year, month] = yearMonth(day)
  if (zoom === 'month') return year * 12 + month
  return zoom === 'quarter' ? year * 4 + Math.floor(month / 3) : year
}

/** The first UTC day of the period with that ordinal. */
function periodFirstDay(ordinal: number, zoom: TimelineZoom): number {
  if (zoom === 'day') return ordinal
  if (zoom === 'week') return ordinal * 7 - 3
  if (zoom === 'month') return utcDayOf(Math.floor(ordinal / 12), ordinal % 12)
  return zoom === 'quarter'
    ? utcDayOf(Math.floor(ordinal / 4), (ordinal % 4) * 3)
    : utcDayOf(ordinal, 0)
}

const periodOf = (
  ordinal: number,
  zoom: TimelineZoom,
  dayStart: (day: number) => number
): SummaryPeriod => {
  const firstDay = periodFirstDay(ordinal, zoom)
  const nextDay = periodFirstDay(ordinal + 1, zoom)
  return {
    key: new Date(firstDay * DAY).toISOString().slice(0, 10),
    firstDay,
    lastDay: nextDay - 1,
    from: dayStart(firstDay),
    to: dayStart(nextDay),
  }
}

/** A record's first and last calendar day in the timeline's zone. */
const spanOf = (item: TimelineItem, dayOf: (ms: number) => number): readonly [number, number] => [
  dayOf(item.start),
  dayOf(item.end ?? item.start),
]

/** The window of the summary: every period from the earliest drawn day to the latest. */
export interface SummaryWindow {
  readonly zoom: TimelineZoom
  /** The calendar day an instant falls on in the timeline's zone. */
  readonly dayOf: (ms: number) => number
  readonly firstOrdinal: number
  readonly periods: readonly SummaryPeriod[]
}

/**
 * The periods of the window over `items`, or `undefined` when there is
 * nothing to summarise or the window holds more than {@link MAX_SUMMARY_PERIODS}.
 */
export function summaryWindow(
  items: readonly TimelineItem[],
  zoom: TimelineZoom,
  zone?: string
): SummaryWindow | undefined {
  if (items.length === 0) return undefined
  const dayOf = zonedDayOf(zone)
  const spans = items.map((item) => spanOf(item, dayOf))
  const earliest = spans.reduce((min, [first]) => Math.min(min, first), Infinity)
  const latest = spans.reduce((max, [, last]) => Math.max(max, last), -Infinity)
  const firstOrdinal = periodOrdinal(earliest, zoom)
  const count = periodOrdinal(latest, zoom) - firstOrdinal + 1
  if (count > MAX_SUMMARY_PERIODS) return undefined
  const dayStart = zonedDayStart(zone)
  return {
    zoom,
    dayOf,
    firstOrdinal,
    periods: Array.from({ length: count }, (_, i) => periodOf(firstOrdinal + i, zoom, dayStart)),
  }
}

/** What one period of one row has gathered. */
interface Bucket {
  readonly values: number[]
  count: number
  taken: number
  capacity: number | undefined
}

/** Each record's contribution to the periods it spans, by period index. */
function gather(
  items: readonly TimelineItem[],
  window: SummaryWindow
): ReadonlyMap<number, Bucket> {
  const buckets = new Map<number, Bucket>()
  items.forEach((item) => {
    const [first, last] = spanOf(item, window.dayOf)
    const from = periodOrdinal(first, window.zoom) - window.firstOrdinal
    const to = periodOrdinal(last, window.zoom) - window.firstOrdinal
    window.periods.slice(from, to + 1).forEach((period, offset) => {
      const index = from + offset
      const bucket = buckets.get(index) ?? { values: [], count: 0, taken: 0, capacity: undefined }
      const daysInside = Math.min(last, period.lastDay) - Math.max(first, period.firstDay) + 1
      bucket.count += 1
      if (item.measure !== undefined) {
        // Appended in place: copying the list per record would make a busy period quadratic.
        bucket.values[bucket.values.length] = item.measure
        bucket.taken += item.measure * daysInside
      }
      if (item.capacity !== undefined)
        bucket.capacity = Math.max(bucket.capacity ?? 0, item.capacity)
      buckets.set(index, bucket)
    })
  })
  return buckets
}

/** A number as the summary prints it: no float noise, at most two decimals where asked. */
const formatNumber = (value: number, decimals?: number): string =>
  String(
    decimals === undefined
      ? Number.parseFloat(value.toPrecision(12))
      : Math.round(value * 10 ** decimals) / 10 ** decimals
  )

const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

/** The value of a statistic over a bucket's numbers, `''` when it has none. */
function statistic(
  fn: Exclude<SummaryFunction, 'count' | 'utilization'>,
  values: number[]
): string {
  if (values.length === 0) return ''
  const total = values.reduce((sum, v) => sum + v, 0)
  if (fn === 'sum') return formatNumber(total)
  if (fn === 'average') return formatNumber(total / values.length, 2)
  if (fn === 'median') return formatNumber(median(values), 2)
  const { min: low, max: high } = extentOf(values)
  if (fn === 'min') return formatNumber(low)
  return formatNumber(fn === 'max' ? high : high - low)
}

/** A utilization cell: the share of the period's capacity taken, a whole percent rounded half up. */
function utilizationCell(period: SummaryPeriod, bucket: Bucket): SummaryCell {
  const capacity = (bucket.capacity ?? 0) * (period.lastDay - period.firstDay + 1)
  if (capacity <= 0) return { period, text: '', level: 'unavailable' }
  const share = Math.floor((bucket.taken * 100) / capacity + 0.5)
  const level: UtilizationLevel = share >= 100 ? 'over' : share >= 75 ? 'high' : 'ok'
  return { period, text: `${String(share)}%`, level }
}

/** One summary row over `items`, one cell per period of the window. */
export function summaryRow(
  items: readonly TimelineItem[],
  window: SummaryWindow,
  fn: SummaryFunction
): readonly SummaryCell[] {
  const buckets = gather(items, window)
  return window.periods.map((period, index) => {
    const bucket = buckets.get(index)
    if (bucket === undefined) return { period, text: '' }
    if (fn === 'count') return { period, text: String(bucket.count) }
    if (fn === 'utilization') return utilizationCell(period, bucket)
    return { period, text: statistic(fn, bucket.values) }
  })
}

/** Where a period sits on the axis, as `left`/`width` percentages clipped to the plotted window. */
export function periodBand(
  period: SummaryPeriod,
  bounds: { readonly min: number; readonly max: number }
): { readonly left: number; readonly width: number } {
  const span = bounds.max - bounds.min
  if (span <= 0) return { left: 0, width: 100 }
  const clip = (ms: number): number => Math.min(100, Math.max(0, ((ms - bounds.min) / span) * 100))
  const left = clip(period.from)
  return { left, width: clip(period.to) - left }
}
