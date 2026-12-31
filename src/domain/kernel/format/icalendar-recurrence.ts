/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The expansion of an iCalendar `RRULE` (RFC 5545 §3.3.10) for a busy-times
 * read, over the rule `icalendar-rrule.ts` reads.
 *
 * Everything here is in WALL-CLOCK days: a day number counts the days since
 * 1970-01-01 of the date the series' own clock shows, so an occurrence keeps
 * its first one's time of day whatever the clocks do. The caller turns a day
 * back into an instant in the series' zone.
 *
 * Bounded by a count, never by a time: each candidate date the expander
 * considers is one step, a period yielding none counts one, and a read past
 * its budget fails as a value. A rule without `COUNT` starts at the first
 * period that can reach the window, found by arithmetic from `DTSTART`.
 */

import { dayNumberOf, type RecurrenceRule, type WeekdayRule } from './icalendar-rrule'

const DAY_MS = 86_400_000

/** How many periods are walked between two checks of the budget and of the window's end. */
const PERIODS_PER_CHUNK = 128

// ── Calendar arithmetic on day numbers ─────────────────────────────────────

/** 0 is Sunday: 1970-01-01, day 0, was a Thursday. */
export const weekdayOf = (day: number): number => (((day + 4) % 7) + 7) % 7

const partsOfDay = (day: number) => {
  const at = new Date(day * DAY_MS)
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, date: at.getUTCDate() }
}

/** The month a day falls in, counted from year 0: `year × 12 + month − 1`. */
const monthIndexOf = (day: number): number => {
  const parts = partsOfDay(day)
  return parts.year * 12 + parts.month - 1
}

const firstDayOfMonth = (monthIndex: number): number =>
  dayNumberOf(Math.floor(monthIndex / 12), (monthIndex % 12) + 1, 1)

const daysInMonth = (monthIndex: number): number =>
  firstDayOfMonth(monthIndex + 1) - firstDayOfMonth(monthIndex)

/** The days of a run of days (`first`, `length` long) a `BYDAY` names, ordinals counted in the run. */
const weekdaysInRun = (first: number, length: number, byDay: readonly WeekdayRule[]) =>
  byDay.flatMap((rule) => {
    const offset = (rule.weekday - weekdayOf(first) + 7) % 7
    const all = Array.from(
      { length: Math.ceil((length - offset) / 7) },
      (_, i) => first + offset + i * 7
    )
    if (rule.ordinal === undefined) return all
    const picked = rule.ordinal > 0 ? all[rule.ordinal - 1] : all[all.length + rule.ordinal]
    return picked === undefined ? [] : [picked]
  })

/** The days of one month a `BYMONTHDAY` names; a day the month lacks is skipped. */
const monthDaysIn = (monthIndex: number, byMonthDay: readonly number[]): readonly number[] => {
  const length = daysInMonth(monthIndex)
  return byMonthDay.flatMap((n) => {
    const date = n > 0 ? n : length + n + 1
    return date >= 1 && date <= length ? [firstDayOfMonth(monthIndex) + date - 1] : []
  })
}

/** The days of one month the rule's day parts name, `dayOfMonth` when it names none. */
const daysOfMonth = (monthIndex: number, rule: RecurrenceRule, dayOfMonth: number) => {
  const first = firstDayOfMonth(monthIndex)
  const byWeekday = unique(weekdaysInRun(first, daysInMonth(monthIndex), rule.byDay))
  if (rule.byMonthDay.length === 0) {
    return rule.byDay.length > 0 ? byWeekday : monthDaysIn(monthIndex, [dayOfMonth])
  }
  const byDate = unique(monthDaysIn(monthIndex, rule.byMonthDay))
  if (rule.byDay.length === 0) return byDate
  const weekdays = new Set(byWeekday)
  return byDate.filter((day) => weekdays.has(day))
}

const unique = (days: readonly number[]): readonly number[] =>
  [...new Set(days)].toSorted((a, b) => a - b)

// ── Periods ────────────────────────────────────────────────────────────────

/** The first day of the series' start, and its unit of period: a day, a week, a month or a year. */
interface SeriesFrame {
  readonly rule: RecurrenceRule
  readonly startDay: number
  /** The rule's `BYDAY` weekdays and `BYMONTH` months, each looked up in one step. */
  readonly weekdays: ReadonlySet<number>
  readonly months: ReadonlySet<number>
}

const frameOf = (rule: RecurrenceRule, startDay: number): SeriesFrame => ({
  rule,
  startDay,
  weekdays: new Set(rule.byDay.map((day) => day.weekday)),
  months: new Set(rule.byMonth),
})

/** The most candidates one period of a rule may give: what a chunk of periods is sized by. */
const MOST_PER_PERIOD = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 } as const

const weekStartOf = (frame: SeriesFrame): number =>
  frame.startDay - ((weekdayOf(frame.startDay) - frame.rule.weekStart + 7) % 7)

/** Which period, counted from the series' first, the day `day` falls in (may be negative). */
const periodOfDay = (frame: SeriesFrame, day: number): number => {
  const { rule, startDay } = frame
  const units = {
    DAILY: () => day - startDay,
    WEEKLY: () => Math.floor((day - weekStartOf(frame)) / 7),
    MONTHLY: () => monthIndexOf(day) - monthIndexOf(startDay),
    YEARLY: () => partsOfDay(day).year - partsOfDay(startDay).year,
  }[rule.freq]()
  return Math.floor(units / rule.interval)
}

/** The days at a rule's `BYSETPOS` positions among a period's days, in order. */
const atPositions = (days: readonly number[], positions: readonly number[]): readonly number[] =>
  positions.length === 0
    ? days
    : unique(
        positions.flatMap((n) => {
          const day = n > 0 ? days[n - 1] : days[days.length + n]
          return day === undefined ? [] : [day]
        })
      )

/** The candidate days of period `period`, in order, before any limit is applied. */
const candidatesOf = (frame: SeriesFrame, period: number): readonly number[] => {
  const { rule, startDay } = frame
  const start = partsOfDay(startDay)
  const step = period * rule.interval
  const byMonth = (days: readonly number[]) =>
    rule.byMonth.length === 0 ? days : days.filter((d) => frame.months.has(partsOfDay(d).month))
  if (rule.freq === 'DAILY') return byMonth(dailyCandidate(frame, startDay + step))
  if (rule.freq === 'WEEKLY') return byMonth(weeklyCandidates(frame, step))
  if (rule.freq === 'MONTHLY') {
    const days = byMonth(daysOfMonth(monthIndexOf(startDay) + step, rule, start.date))
    return atPositions(days, rule.bySetPos)
  }
  return atPositions(yearlyCandidates(rule, start, start.year + step), rule.bySetPos)
}

const dailyCandidate = (frame: SeriesFrame, day: number): readonly number[] => {
  const { rule } = frame
  const weekdayOk = rule.byDay.length === 0 || frame.weekdays.has(weekdayOf(day))
  const date = partsOfDay(day)
  const length = daysInMonth(monthIndexOf(day))
  const dateOk =
    rule.byMonthDay.length === 0 ||
    rule.byMonthDay.some((n) => (n > 0 ? n : length + n + 1) === date.date)
  return weekdayOk && dateOk ? [day] : []
}

const weeklyCandidates = (frame: SeriesFrame, step: number): readonly number[] => {
  const weekStart = weekStartOf(frame) + step * 7
  const weekdays = frame.rule.byDay.length === 0 ? [weekdayOf(frame.startDay)] : [...frame.weekdays]
  return unique(weekdays.map((weekday) => weekStart + ((weekday - frame.rule.weekStart + 7) % 7)))
}

const yearlyCandidates = (
  rule: RecurrenceRule,
  start: { readonly month: number; readonly date: number },
  year: number
): readonly number[] => {
  const months = rule.byMonth.length === 0 ? [start.month] : rule.byMonth
  // A weekday rule without months counts its ordinals in the whole year.
  if (rule.byMonth.length === 0 && rule.byDay.length > 0 && rule.byMonthDay.length === 0) {
    const first = dayNumberOf(year, 1, 1)
    return unique(weekdaysInRun(first, dayNumberOf(year + 1, 1, 1) - first, rule.byDay))
  }
  const everyMonth = rule.byMonth.length === 0 && rule.byMonthDay.length > 0
  const listed = everyMonth ? Array.from({ length: 12 }, (_, i) => i + 1) : months
  return unique(listed.flatMap((month) => daysOfMonth(year * 12 + month - 1, rule, start.date)))
}

// ── Expansion ──────────────────────────────────────────────────────────────

/** One series to expand: its rule, its first occurrence's wall clock, and the days asked. */
export interface ExpandRequest {
  readonly rule: RecurrenceRule
  /** The first occurrence's wall-clock day and time of day, in milliseconds. */
  readonly startDay: number
  readonly timeOfDayMs: number
  /** The wall-clock days whose occurrences are wanted, both included. */
  readonly fromDay: number
  readonly toDay: number
  /** The instant a wall-clock time of the series' zone is, to compare an `UNTIL` instant. */
  readonly toEpoch: (wallMs: number) => number
  /** The steps the read may still spend. */
  readonly budget: number
}

export type ExpandResult =
  | { readonly ok: true; readonly days: readonly number[]; readonly steps: number }
  | { readonly ok: false; readonly steps: number }

interface Walk {
  readonly steps: number
  /** Occurrences counted since the first, the first included: what `COUNT` counts. */
  readonly counted: number
  readonly days: readonly (readonly number[])[]
  readonly done: boolean
  readonly failed: boolean
}

/** Whether an occurrence on `day` is past the rule's `UNTIL`. */
const pastUntil = (request: ExpandRequest, day: number): boolean => {
  const { until } = request.rule
  if (until === undefined) return false
  const wallMs = day * DAY_MS + request.timeOfDayMs
  if (until.kind === 'day') return day > until.day
  if (until.kind === 'wall') return wallMs > until.wallMs
  return request.toEpoch(wallMs) > until.epochMs
}

/**
 * The candidates of one chunk of periods, limited by `UNTIL`, `COUNT` and the
 * window's end. A chunk that would pass the budget fails the walk and is not
 * counted, so a walk never reports more steps than its budget.
 */
const walkChunk = (
  request: ExpandRequest,
  frame: SeriesFrame,
  walk: Walk,
  periods: readonly number[]
): Walk => {
  const perPeriod = periods.map((period) => candidatesOf(frame, period))
  const steps = walk.steps + perPeriod.reduce((sum, days) => sum + Math.max(1, days.length), 0)
  if (steps > request.budget) return { ...walk, failed: true, done: true }
  const later = perPeriod.flat().filter((day) => day > request.startDay)
  const stopAt = later.findIndex((day) => pastUntil(request, day) || day > request.toDay)
  const inRange = stopAt === -1 ? later : later.slice(0, stopAt)
  const room = request.rule.count === undefined ? inRange.length : request.rule.count - walk.counted
  const taken = inRange.slice(0, Math.max(0, room))
  const done = stopAt !== -1 || taken.length < inRange.length
  return {
    steps,
    counted: walk.counted + taken.length,
    days: [...walk.days, taken.filter((day) => day >= request.fromDay)],
    done,
    failed: false,
  }
}

/**
 * Walk the periods from `period` to `last`, a chunk at a time, until done. A
 * chunk holds as many periods as the budget left can pay for at the rule's
 * most per period, so the work done past the budget is at most one period's.
 */
const walkPeriods = (
  request: ExpandRequest,
  frame: SeriesFrame,
  walk: Walk,
  span: { readonly period: number; readonly last: number }
): Walk => {
  const { period, last } = span
  if (walk.done || period > last) return walk
  const affordable = Math.floor((request.budget - walk.steps) / MOST_PER_PERIOD[request.rule.freq])
  const length = Math.max(1, Math.min(PERIODS_PER_CHUNK, affordable, last - period + 1))
  const periods = Array.from({ length }, (_, i) => period + i)
  const next = walkChunk(request, frame, walk, periods)
  return walkPeriods(request, frame, next, { period: period + length, last })
}

/**
 * The wall-clock days of a series' occurrences between `fromDay` and
 * `toDay`, in order, its first occurrence (the series' `DTSTART`) included
 * when it falls there. Fails, as a value, past the budget of steps.
 */
export const expandRecurrence = (request: ExpandRequest): ExpandResult => {
  const frame = frameOf(request.rule, request.startDay)
  // A COUNT is counted from the first occurrence, so its walk starts there.
  const first =
    request.rule.count === undefined ? Math.max(0, periodOfDay(frame, request.fromDay) - 1) : 0
  const last = periodOfDay(frame, request.toDay) + 1
  const opening: Walk = { steps: 0, counted: 1, days: [], done: false, failed: false }
  const walk = walkPeriods(request, frame, opening, { period: first, last })
  if (walk.failed) return { ok: false, steps: walk.steps }
  const startInRange = request.startDay >= request.fromDay && request.startDay <= request.toDay
  return {
    ok: true,
    days: [...(startInRange ? [request.startDay] : []), ...walk.days.flat()],
    steps: walk.steps,
  }
}
