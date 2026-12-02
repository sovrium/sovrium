/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One repeating event turned into busy intervals: its occurrences (its
 * `EXDATE`s and changed occurrences taken out, its `RDATE`s added), each
 * series bounded by its own budget of candidates and by what the feed's
 * budget still allows. The stages that call it, a chunk at a time, are
 * `icalendar-busy-steps.ts`'s.
 */

import { Chunk } from 'effect'
import { type IcsTime } from './icalendar'
import {
  instantOf,
  type BusyEvent,
  type BusyInterval,
  type BusyReadBounds,
  type Clocks,
} from './icalendar-busy-events'
import { expandRecurrence } from './icalendar-recurrence'
import { parseRecurrenceRule } from './icalendar-rrule'

const DAY_MS = 86_400_000

/** What the expansion of one read is given. */
export interface BusyExpansion {
  readonly zone: string
  readonly window: { readonly from: number; readonly to: number }
  readonly bounds: BusyReadBounds
}

/** What every series of one read is expanded against. */
export interface SeriesContext {
  readonly clocks: Clocks
  readonly zone: string
  readonly expansion: BusyExpansion
  /** The keys of the occurrences each series' changed occurrences replace, by uid. */
  readonly replaced: ReadonlyMap<string, ReadonlySet<string>>
}

/** A time's key: an instant, or a date, so an `EXDATE` or a `RECURRENCE-ID` meets its occurrence. */
const keyOf = (time: IcsTime): string =>
  time.kind === 'date-time' ? `T${String(time.epochMs)}` : `D${time.date}`

const dateOfDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10)

/** The interval an event or a period covers, its end its start when it has none. */
export const spanOf = (
  start: IcsTime,
  end: IcsTime | undefined,
  context: { readonly clocks: Clocks; readonly zone: string },
  lengthMs = 0
): BusyInterval => {
  const from = instantOf(start, context.clocks, context.zone)
  return {
    start: from,
    end: end === undefined ? from + lengthMs : instantOf(end, context.clocks, context.zone),
  }
}

/**
 * The keys of the occurrences each series' changed occurrences replace, by
 * uid. A changed occurrence with no `UID` replaces nothing: it is read as a
 * single event.
 */
export const replacedOf = (
  events: readonly BusyEvent[]
): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    [
      ...Map.groupBy(
        events.filter((event) => event.recurrenceId !== undefined && event.uid !== undefined),
        (event) => event.uid!
      ),
    ].map(
      ([uid, changed]) =>
        [uid, new Set(changed.map((event) => keyOf(event.recurrenceId!)))] as const
    )
  )

/** The length of a series' first occurrence: whole days for an all-day one, else milliseconds. */
const lengthOf = (event: BusyEvent, context: SeriesContext) => {
  if (event.start.kind === 'date') {
    const end = event.end?.kind === 'date' ? event.end.date : event.start.date
    const days = Math.max(0, Math.round((Date.parse(end) - Date.parse(event.start.date)) / DAY_MS))
    return { days, ms: days * DAY_MS }
  }
  const span = spanOf(event.start, event.end, context)
  return { days: Math.ceil(Math.max(0, span.end - span.start) / DAY_MS), ms: span.end - span.start }
}

/** The occurrences of one series a rule names, each as its interval and its keys. */
const occurrencesOf = (event: BusyEvent, context: SeriesContext, budget: number) => {
  const rule = parseRecurrenceRule(event.rule ?? '')
  if (rule === undefined) return { unread: true as const }
  const seriesZone =
    event.start.kind === 'date-time' ? (event.start.timeZone ?? 'UTC') : context.zone
  const clock = context.clocks(seriesZone)
  const wall =
    event.start.kind === 'date'
      ? Date.parse(`${event.start.date}T00:00:00Z`)
      : clock.toWall(event.start.epochMs)
  const startDay = Math.floor(wall / DAY_MS)
  const length = lengthOf(event, context)
  const { window } = context.expansion
  const expanded = expandRecurrence({
    rule,
    startDay,
    timeOfDayMs: wall - startDay * DAY_MS,
    fromDay: Math.floor(clock.toWall(window.from) / DAY_MS) - length.days - 1,
    toDay: Math.floor(clock.toWall(window.to) / DAY_MS) + 1,
    toEpoch: clock.toEpoch,
    budget,
  })
  if (!expanded.ok) return { over: true as const, steps: expanded.steps }
  const occurrences = expanded.days.map((day) => {
    const start = clock.toEpoch(day * DAY_MS + (wall - startDay * DAY_MS))
    const end =
      event.start.kind === 'date' ? clock.toEpoch((day + length.days) * DAY_MS) : start + length.ms
    return { start, end, keys: [`T${String(start)}`, `D${dateOfDay(day)}`] }
  })
  return { occurrences, steps: expanded.steps, lengthMs: length.ms }
}

/** One series read once: its first occurrence and its added dates. */
const readOnce = (event: BusyEvent, context: SeriesContext): readonly BusyInterval[] => {
  const first = spanOf(event.start, event.end, context)
  const added = event.rdates.map((r) => spanOf(r.start, r.end, context, first.end - first.start))
  return event.blocks ? [first, ...added] : []
}

/** What reading one series gave and cost. */
export interface SeriesRead {
  readonly intervals: readonly BusyInterval[]
  /** Candidates generated. */
  readonly steps: number
  /** Read once: its rule is not read, or it would pass its own bound. */
  readonly unread: boolean
  /** The feed's own budget of candidates ran out: the read fails. */
  readonly failed: boolean
}

/**
 * The busy intervals of one repeating event, its exceptions and added dates
 * applied. A series may generate at most `maxSeriesSteps` candidates; past
 * them it is read once. `left` is what the feed's budget still allows.
 */
export const seriesIntervals = (
  event: BusyEvent,
  context: SeriesContext,
  left: number
): SeriesRead => {
  const { maxSeriesSteps } = context.expansion.bounds
  const budget = Math.min(maxSeriesSteps, left)
  const read = occurrencesOf(event, context, budget)
  if ('unread' in read) {
    return { intervals: readOnce(event, context), steps: 0, unread: true, failed: false }
  }
  if ('over' in read) {
    return budget < maxSeriesSteps
      ? { intervals: [], steps: read.steps, unread: false, failed: true }
      : { intervals: readOnce(event, context), steps: read.steps, unread: true, failed: false }
  }
  const replaced = event.uid === undefined ? undefined : context.replaced.get(event.uid)
  const removed = new Set([...event.exdates.map(keyOf), ...(replaced ?? [])])
  const kept = read.occurrences.filter((o) => !o.keys.some((key) => removed.has(key)))
  const added = event.rdates.map((r) => spanOf(r.start, r.end, context, read.lengthMs))
  // A series' occurrences merged as they are produced: a feed of them never keeps more than it covers.
  const intervals = event.blocks
    ? mergedIntervals([...kept.map(({ start, end }) => ({ start, end })), ...added])
    : []
  return { intervals, steps: read.steps, unread: false, failed: false }
}

/**
 * Busy intervals that overlap or touch, as one: sorted by start, each run of
 * intervals meeting the one before it joined, in one pass. Which instants
 * are busy is unchanged, so no slot is hidden or shown by it.
 */
export const mergedIntervals = (intervals: readonly BusyInterval[]): readonly BusyInterval[] => {
  const sorted = intervals
    .filter((interval) => interval.end > interval.start)
    .toSorted((left, right) => left.start - right.start)
  const walk = sorted.reduce(
    (state: { readonly done: Chunk.Chunk<BusyInterval>; readonly open?: BusyInterval }, next) =>
      state.open !== undefined && next.start <= state.open.end
        ? {
            done: state.done,
            open: { start: state.open.start, end: Math.max(state.open.end, next.end) },
          }
        : {
            done: state.open === undefined ? state.done : Chunk.append(state.done, state.open),
            open: next,
          },
    { done: Chunk.empty<BusyInterval>() }
  )
  return Chunk.toReadonlyArray(
    walk.open === undefined ? walk.done : Chunk.append(walk.done, walk.open)
  )
}

/** Each interval clipped to the window; those outside it, or empty, left out. */
export const clipped = (intervals: readonly BusyInterval[], window: BusyExpansion['window']) =>
  intervals.flatMap(({ start, end }) => {
    const from = Math.max(start, window.from)
    const to = Math.min(end, window.to)
    return to > from ? [{ start: from, end: to }] : []
  })
