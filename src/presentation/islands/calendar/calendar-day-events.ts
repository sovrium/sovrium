/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A day's events as the server orders them. The server answers each day in
 * its day order (the earliest start, the longer first, then the order the
 * records were created in), and an opened day's later pages come after the
 * records the period's answer holds for it, so the order the calendar holds
 * its events in is that order: what a cell draws, what its "+N more" counts
 * and what its list shows first agree, and nothing re-sorts them by title.
 */

/** What these read of an event: its id and its placing, as FullCalendar is given them. */
export interface PlacedEvent {
  readonly id: string
  /** The start, a day (`YYYY-MM-DD`) or a wall-clock instant (`YYYY-MM-DDTHH:mm…`). */
  readonly start: string
  /** The end, excluded: the day after the last (a day) or the instant it ends at. */
  readonly end?: string | undefined
}

/**
 * Whether `event` covers `day` (`YYYY-MM-DD`) as the calendar draws it: from
 * its start's day to its end, excluded, so an end at midnight adds no day; with
 * no end, its start's day alone.
 */
export const coversDay = (event: PlacedEvent, day: string): boolean => {
  const startDay = event.start.slice(0, 10)
  if (startDay === day) return true
  // A day end (`YYYY-MM-DD`) and an instant end (`YYYY-MM-DDTHH:mm`) compare
  // against the day's midnight alike: equal to it, or before, covers nothing.
  return startDay < day && event.end !== undefined && event.end.slice(0, 16) > `${day}T00:00`
}

/** The events covering `day`, in the order the calendar holds them: the server's. */
export const eventsOnDay = <E extends PlacedEvent>(
  events: readonly E[],
  day: string
): readonly E[] => events.filter((event) => coversDay(event, day))

/** What FullCalendar compares two events by (its `eventOrder` subject): numbers, and the event's id. */
interface ComparedEvent {
  readonly id?: unknown
  readonly start?: number
  readonly duration?: number
  readonly allDay?: number
}

/**
 * FullCalendar's `eventOrder`: the earliest start first, at an equal start the
 * longer first, timed before all-day, then the order the server answered the
 * events in, never the title. An event with no end comes after every event
 * with one at its start, as the server orders it (`end DESC NULLS LAST`):
 * FullCalendar gives it a default length, which would otherwise draw it before
 * a shorter explicit one. An event it did not answer (one whose save is
 * unanswered) comes after them.
 */
export const answerOrder = (
  events: readonly PlacedEvent[]
): ((a: unknown, b: unknown) => number) => {
  const rank = new Map(events.map((event, index) => [event.id, index]))
  const ended = new Set(events.filter((event) => event.end !== undefined).map(({ id }) => id))
  const rankOf = (event: ComparedEvent): number =>
    rank.get(String(event.id)) ?? Number.MAX_SAFE_INTEGER
  // A length below any real one (zero included) for an event with no end, or not answered.
  const lengthOf = (event: ComparedEvent): number =>
    ended.has(String(event.id)) ? (event.duration ?? 0) : -1
  return (a, b) => {
    const [first, second] = [a as ComparedEvent, b as ComparedEvent]
    return (
      (first.start ?? 0) - (second.start ?? 0) ||
      lengthOf(second) - lengthOf(first) ||
      (first.allDay ?? 0) - (second.allDay ?? 0) ||
      rankOf(first) - rankOf(second)
    )
  }
}
