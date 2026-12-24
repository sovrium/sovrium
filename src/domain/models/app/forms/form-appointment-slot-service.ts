/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The slots of an appointment question, computed from its rules alone.
 *
 * For each date, in the host's zone: the date's override stretches, else its
 * weekday's. A stretch's `from` and `to` become instants by the compatible
 * rule (a wall time the clocks skip is read one gap later, `02:30` becoming
 * `03:30`; a wall time that occurs twice is its first occurrence). Slot `k`
 * of a stretch starts at `from + bufferBefore + k × interval`, in real elapsed
 * time, and is kept while it and its buffer after end by `to`. A slot is
 * offered when `now + minimumNotice ≤ start < now + horizon` and fewer than
 * `capacity` live rows overlap `[start − bufferBefore, end + bufferAfter)`
 * and no busy time of the host's own calendars overlaps that span (half-open
 * both ways: a busy time ending where the span starts hides nothing).
 *
 * Every date computation goes through Effect `DateTime` with named zones;
 * instants are carried as epoch milliseconds. Pure: "now" is a parameter.
 */

import { Chunk, DateTime, Option } from 'effect'
import { appointmentDurationMinutes } from './fields/appointment'
import { placesHeld } from './form-appointment-occupancy-service'
import type { AppointmentField } from './fields/appointment'
import type { BusyInterval } from '@/domain/kernel/format/icalendar-busy'

const MINUTE = 60_000
const DAY_MINUTES = 1440

/** The most candidate starts one window considers: 31 days of starts five minutes apart. */
export const MAX_SLOT_CANDIDATES = 8928

/** The most dates one window asks: from one date to another 30 days later. */
export const MAX_SLOT_WINDOW_DATES = 31

/** The rules of one appointment question, every default applied, in milliseconds. */
export interface AppointmentRules {
  readonly zoneName: string
  readonly zone: DateTime.TimeZone
  readonly durationMs: number
  readonly bufferBeforeMs: number
  readonly bufferAfterMs: number
  readonly intervalMs: number
  readonly noticeMs: number
  readonly horizonMs: number
  readonly capacity: number
  readonly weeklyHours: AppointmentField['weeklyHours']
  readonly overrides: ReadonlyMap<string, AppointmentField['weeklyHours']['monday']>
}

/** One slot as instants: its start and its end, in epoch milliseconds. */
export interface SlotInstants {
  readonly start: number
  readonly end: number
}

/** A row of the bookings table holding a place: when it starts and ends. */
export interface OccupiedRow {
  readonly start: number
  readonly end: number
}

/** A time the host's own calendars hold her busy, its end exclusive: the reader's busy interval. */
export type BusySpan = BusyInterval

/** A slot as the wire carries it: two UTC instants, and its date, time and offset in a zone. */
export interface SlotView {
  readonly start: string
  readonly end: string
  readonly date: string
  readonly time: string
  readonly offset: string
}

const msOf = (value: string | undefined, fallbackMinutes: number): number =>
  (value === undefined ? fallbackMinutes : appointmentDurationMinutes(value)) * MINUTE

/** The question's rules with every default applied; none when its zone is unknown. */
export const appointmentRulesOf = (field: AppointmentField): AppointmentRules | undefined => {
  const zone = Option.getOrUndefined(DateTime.zoneMakeNamed(field.timezone))
  if (zone === undefined) return undefined
  const durationMs = msOf(field.duration, 30)
  const bufferBeforeMs = msOf(field.bufferBefore, 0)
  const bufferAfterMs = msOf(field.bufferAfter, 0)
  return {
    zoneName: field.timezone,
    zone,
    durationMs,
    bufferBeforeMs,
    bufferAfterMs,
    intervalMs: msOf(field.interval, (durationMs + bufferBeforeMs + bufferAfterMs) / MINUTE),
    noticeMs: msOf(field.minimumNotice, 240),
    horizonMs: msOf(field.horizon, 60 * DAY_MINUTES),
    capacity: field.capacity ?? 1,
    weeklyHours: field.weeklyHours,
    overrides: new Map(
      (field.dateOverrides ?? []).map((override) => [override.date, override.hours] as const)
    ),
  }
}

/** The forms with an appointment question, whatever table they book into. */
export const bookingFormNames = (
  forms:
    | ReadonlyArray<{
        readonly name: string
        readonly fields: ReadonlyArray<{ readonly kind: string }>
      }>
    | undefined
): readonly string[] =>
  (forms ?? [])
    .filter((form) => form.fields.some((field) => field.kind === 'appointment'))
    .map((form) => form.name)

/**
 * The forms booking into a table: those with an appointment question whose
 * `submitTo.table` it is. A row of that table deleted for good takes their
 * submission that made it.
 */
export const formsBookingInto = (
  forms:
    | ReadonlyArray<{
        readonly name: string
        readonly submitTo: { readonly table?: string | undefined }
        readonly fields: ReadonlyArray<{ readonly kind: string }>
      }>
    | undefined,
  tableName: string
): readonly string[] =>
  bookingFormNames((forms ?? []).filter((form) => form.submitTo.table === tableName))

// ── Calendar dates ─────────────────────────────────────────────────────────

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** The parts of a `YYYY-MM-DD` that names a real date; none for another text. */
export const calendarDateParts = (
  date: string
): { readonly year: number; readonly month: number; readonly day: number } | undefined => {
  const match = CALENDAR_DATE.exec(date)
  if (match === null) return undefined
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
  const back = DateTime.toPartsUtc(DateTime.makeUnsafe(parts))
  return back.year === parts.year && back.month === parts.month && back.day === parts.day
    ? parts
    : undefined
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** The `YYYY-MM-DD` of a UTC date's parts. */
const dateText = (parts: { readonly year: number; readonly month: number; readonly day: number }) =>
  `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`

/** The date `days` after a `YYYY-MM-DD` (before, when negative). */
export const shiftDate = (date: string, days: number): string => {
  const parts = calendarDateParts(date)
  if (parts === undefined) return date
  return dateText(DateTime.toPartsUtc(DateTime.add(DateTime.makeUnsafe(parts), { days })))
}

/** The dates from `from` to `to`, both included, in order; empty when `to` is before `from`. */
export const datesBetween = (from: string, to: string): ReadonlyArray<string> => {
  const span = daysBetween(from, to)
  return span < 0 ? [] : Array.from({ length: span + 1 }, (_, index) => shiftDate(from, index))
}

/** How many days `to` is after `from`. */
export const daysBetween = (from: string, to: string): number => {
  const start = calendarDateParts(from)
  const end = calendarDateParts(to)
  if (start === undefined || end === undefined) return Number.NaN
  const ms =
    DateTime.toEpochMillis(DateTime.makeUnsafe(end)) -
    DateTime.toEpochMillis(DateTime.makeUnsafe(start))
  return Math.round(ms / (DAY_MINUTES * MINUTE))
}

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const

/** The stretches of one host date: its override's, else its weekday's. */
const stretchesOf = (rules: AppointmentRules, date: string) => {
  const override = rules.overrides.get(date)
  if (override !== undefined) return override
  const parts = calendarDateParts(date)
  if (parts === undefined) return []
  const weekday = WEEKDAYS[DateTime.toPartsUtc(DateTime.makeUnsafe(parts)).weekDay]!
  return rules.weeklyHours[weekday] ?? []
}

/** The instant a wall time of a host date is, by the compatible rule; `24:00` is the next midnight. */
const wallInstant = (rules: AppointmentRules, date: string, clock: string): number => {
  const [hour, minute] = clock.split(':').map(Number) as [number, number]
  const day = hour === 24 ? shiftDate(date, 1) : date
  const parts = calendarDateParts(day)!
  return DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      { ...parts, hour: hour === 24 ? 0 : hour, minute },
      { timeZone: rules.zone, adjustForTimeZone: true, disambiguation: 'compatible' }
    )
  )
}

/** The slots one stretch of one host date holds, laid end to end. */
const stretchSlots = (
  rules: AppointmentRules,
  date: string,
  stretch: { readonly from: string; readonly to: string }
): ReadonlyArray<SlotInstants> => {
  const opens = wallInstant(rules, date, stretch.from) + rules.bufferBeforeMs
  const closes = wallInstant(rules, date, stretch.to)
  const room = closes - opens - rules.durationMs - rules.bufferAfterMs
  if (room < 0) return []
  const count = Math.floor(room / rules.intervalMs) + 1
  return Array.from({ length: count }, (_, index) => {
    const start = opens + index * rules.intervalMs
    return { start, end: start + rules.durationMs }
  })
}

/**
 * Every slot the rules lay over these host dates, earliest first, before the
 * notice, the horizon and the bookings are read; at most
 * {@link MAX_SLOT_CANDIDATES}.
 */
export const candidateSlots = (
  rules: AppointmentRules,
  hostDates: ReadonlyArray<string>
): ReadonlyArray<SlotInstants> => laidSlots(rules, hostDates).slice(0, MAX_SLOT_CANDIDATES)

/** Every slot the rules lay over these host dates, earliest first, uncapped. */
const laidSlots = (
  rules: AppointmentRules,
  hostDates: ReadonlyArray<string>
): ReadonlyArray<SlotInstants> =>
  hostDates
    .flatMap((date) => stretchesOf(rules, date).flatMap((s) => stretchSlots(rules, date, s)))
    .toSorted((left, right) => left.start - right.start)

/** True when the slot lies between the notice and the horizon measured from `now`. */
export const isWithinNotice = (rules: AppointmentRules, slot: SlotInstants, now: number): boolean =>
  slot.start >= now + rules.noticeMs && slot.start < now + rules.horizonMs

/** Busy times sorted and merged into disjoint spans, so one search finds an overlap. */
export const mergedBusy = (busy: ReadonlyArray<BusySpan>): ReadonlyArray<BusySpan> => {
  const sorted = busy
    .filter((span) => span.end > span.start)
    .toSorted((left, right) => left.start - right.start)
  // One pass: the span being grown, and the finished ones in a Chunk (appended without copying).
  const walk = sorted.reduce(
    (state: { readonly done: Chunk.Chunk<BusySpan>; readonly open?: BusySpan }, span) =>
      state.open !== undefined && span.start <= state.open.end
        ? {
            done: state.done,
            open: { start: state.open.start, end: Math.max(state.open.end, span.end) },
          }
        : {
            done: state.open === undefined ? state.done : Chunk.append(state.done, state.open),
            open: span,
          },
    { done: Chunk.empty<BusySpan>() }
  )
  const done = walk.open === undefined ? walk.done : Chunk.append(walk.done, walk.open)
  return Chunk.toReadonlyArray(done)
}

/** The index of the first merged span ending after `instant`, by halving. */
const firstEndingAfter = (
  merged: ReadonlyArray<BusySpan>,
  instant: number,
  low = 0,
  high = merged.length
): number => {
  if (low >= high) return low
  const middle = Math.floor((low + high) / 2)
  return merged[middle]!.end > instant
    ? firstEndingAfter(merged, instant, low, middle)
    : firstEndingAfter(merged, instant, middle + 1, high)
}

/** Whether `[from, to)` overlaps a span of `merged` (disjoint, sorted), ends half-open. */
export const overlapsBusy = (
  merged: ReadonlyArray<BusySpan>,
  span: { readonly from: number; readonly to: number }
): boolean => {
  const candidate = merged[firstEndingAfter(merged, span.from)]
  return candidate !== undefined && candidate.start < span.to
}

/**
 * The candidate slots a visitor may book now, earliest first: inside the
 * notice and the horizon, with a free place. The places held are counted in
 * one sorted sweep over the rows ({@link placesHeld}).
 */
export const freeSlots = (
  rules: AppointmentRules,
  candidates: ReadonlyArray<SlotInstants>,
  occupied: ReadonlyArray<OccupiedRow>,
  now: number
): ReadonlyArray<SlotInstants> => {
  const offered = candidates.filter((slot) => isWithinNotice(rules, slot, now))
  const spans = offered.map((slot) => ({
    from: slot.start - rules.bufferBeforeMs,
    to: slot.end + rules.bufferAfterMs,
  }))
  const held = placesHeld(spans, occupied)
  return offered.filter((_, index) => (held[index] ?? 0) < rules.capacity)
}

/**
 * The slots whose span with its buffers, `[start − bufferBefore, end +
 * bufferAfter)`, overlaps none of the host's busy times. A busy time hides a
 * slot whatever its capacity: a host busy elsewhere has no place to give.
 */
export const clearOfBusy = (
  rules: AppointmentRules,
  slots: ReadonlyArray<SlotInstants>,
  busy: ReadonlyArray<BusySpan> | undefined
): ReadonlyArray<SlotInstants> => {
  if (busy === undefined || busy.length === 0) return slots
  const merged = mergedBusy(busy)
  return slots.filter(
    (slot) =>
      !overlapsBusy(merged, {
        from: slot.start - rules.bufferBeforeMs,
        to: slot.end + rules.bufferAfterMs,
      })
  )
}

/** The local date a UTC instant falls on in a zone, `YYYY-MM-DD`. */
export const localDateOf = (instant: number, zone: DateTime.TimeZone): string =>
  dateText(DateTime.toParts(DateTime.makeZonedUnsafe(instant, { timeZone: zone })))

/** The instant a zone's date starts at, its midnight (or its first moment, past a gap). */
export const startOfLocalDate = (date: string, zone: DateTime.TimeZone): number =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      { ...calendarDateParts(date)!, hour: 0, minute: 0 },
      { timeZone: zone, adjustForTimeZone: true, disambiguation: 'compatible' }
    )
  )

/**
 * The host dates whose slots may start within the zone's dates `from` to `to`:
 * the same dates, one either side, since the host's day and the visitor's
 * differ by at most a day.
 */
export const hostDatesFor = (
  rules: AppointmentRules,
  window: { readonly from: number; readonly to: number }
): ReadonlyArray<string> =>
  datesBetween(
    shiftDate(localDateOf(window.from, rules.zone), -1),
    shiftDate(localDateOf(window.to, rules.zone), 1)
  )

/** The `YYYY-MM-DDTHH:MM:SSZ` of an instant. */
export const utcInstantText = (instant: number): string => {
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(instant))
  return `${dateText(parts)}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}Z`
}

/** A slot as the wire carries it, its date, time and offset written in `zone`. */
export const slotView = (slot: SlotInstants, zone: DateTime.TimeZone): SlotView => {
  const zoned = DateTime.makeZonedUnsafe(slot.start, { timeZone: zone })
  const parts = DateTime.toParts(zoned)
  return {
    start: utcInstantText(slot.start),
    end: utcInstantText(slot.end),
    date: dateText(parts),
    time: `${pad(parts.hour)}:${pad(parts.minute)}`,
    offset: DateTime.zonedOffsetIso(zoned),
  }
}

/** What a slot is judged against: the rows holding places, the clock, and the host's busy times. */
export interface SlotFacts {
  readonly occupied: ReadonlyArray<OccupiedRow>
  readonly now: number
  readonly busy?: ReadonlyArray<BusySpan> | undefined
}

/**
 * The slots one window of the zone's dates holds, free now, earliest first:
 * the dates read in `zone`, the slots laid in the host's.
 */
export const freeSlotsInWindow = (
  rules: AppointmentRules,
  window: { readonly from: string; readonly to: string; readonly zone: DateTime.TimeZone },
  facts: SlotFacts
): ReadonlyArray<SlotInstants> => {
  const from = startOfLocalDate(window.from, window.zone)
  const to = startOfLocalDate(shiftDate(window.to, 1), window.zone)
  // The window first, the cap after: a host's day either side of it never takes its place.
  const candidates = laidSlots(rules, hostDatesFor(rules, { from, to: to - 1 }))
    .filter((slot) => slot.start >= from && slot.start < to)
    .slice(0, MAX_SLOT_CANDIDATES)
  return clearOfBusy(rules, freeSlots(rules, candidates, facts.occupied, facts.now), facts.busy)
}

/** The instants a window of the zone's dates spans, its buffers around: what a read covers. */
export const windowReach = (
  rules: AppointmentRules,
  window: { readonly from: string; readonly to: string; readonly zone: DateTime.TimeZone }
): { readonly from: number; readonly to: number } => ({
  from: startOfLocalDate(window.from, window.zone) - rules.bufferBeforeMs - rules.durationMs,
  to:
    startOfLocalDate(shiftDate(window.to, 1), window.zone) + rules.durationMs + rules.bufferAfterMs,
})

/**
 * The slot a submitted start names, when the rules offer it now: on the grid,
 * between the notice and the horizon, and with a free place. None otherwise,
 * whatever the reason, so the caller answers every case alike.
 */
export const offeredSlotAt = (
  rules: AppointmentRules,
  start: number,
  facts: SlotFacts
): SlotInstants | undefined => {
  const hostDate = localDateOf(start, rules.zone)
  const onGrid = candidateSlots(rules, [shiftDate(hostDate, -1), hostDate]).find(
    (slot) => slot.start === start
  )
  if (onGrid === undefined) return undefined
  const free = freeSlots(rules, [onGrid], facts.occupied, facts.now)
  return clearOfBusy(rules, free, facts.busy).length === 1 ? onGrid : undefined
}
