/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The arithmetic of a month cell's "+N more" when the server counts each day
 * (`?dayField=`, `?days=`): N is what FullCalendar holds for the day and hides,
 * plus what the server counted and the calendar holds no record of.
 *
 * The two never overlap: every record the period's answer holds for a day is
 * named in that day's `ids` (a record kept on another day is named on each day
 * it covers), and an opened day's page, which counts and names that day alone,
 * adds its records on the other days the calendar places them on, so a record
 * is either drawn, or hidden and counted by FullCalendar, never also in the
 * day's unread rest.
 */

/** A day of a read as the server counted it. */
export interface CountedDay {
  readonly day: string
  readonly count: number
  readonly ids: readonly (string | number)[]
}

/**
 * How many events of each day the calendar holds no record of: the day's
 * count less the records the answers carried for it, the period's and an
 * opened day's together, and the records of opened days' pages the calendar
 * places on it (`placedOn`); never below zero.
 */
export const unreadByDay = (
  answers: readonly (readonly CountedDay[] | undefined)[],
  placedOn: (day: string) => readonly (string | number)[] = () => []
): ReadonlyMap<string, number> => {
  const days = answers.flatMap((answer) => answer ?? [])
  return new Map(
    days.map(({ day, count }) => {
      const named = days.filter((other) => other.day === day).flatMap((other) => other.ids)
      const held = new Set([...named, ...placedOn(day)].map(String))
      return [day, Math.max(0, count - held.size)]
    })
  )
}

/** Whether `viewType` is a time grid (a week or a day), where a day's own "+N more" counts its unread rest. */
const isTimeGrid = (viewType: string | undefined): boolean =>
  viewType?.startsWith('timeGrid') === true

/**
 * A FullCalendar "+N more": the events it holds and hides, and on a month cell
 * the day's unread rest too. In a week or a day view the link is the all-day
 * row's, which counts only what it hides: the day's own "+N more"
 * ({@link dayMoreCount}) counts the rest, so no event is counted twice.
 */
export const moreCount = (hidden: number, unread: number, viewType?: string): number =>
  hidden + (isTimeGrid(viewType) ? 0 : unread)

/**
 * The "+N more" of a day in a week or a day view: the day's count less the
 * events drawn, that is its unread rest, since a time grid draws every event
 * it holds in its slot. None on a month cell, whose link counts it.
 */
export const dayMoreCount = (unread: number, viewType: string | undefined): number =>
  isTimeGrid(viewType) ? Math.max(0, unread) : 0

/**
 * The offset of an opened day's next page: past the records read so far, or
 * `undefined` once they reach the day's count or a page comes back empty (an
 * answer whose count disagrees with its records never reads forever).
 */
export const nextDayOffset = (
  counted: readonly CountedDay[] | undefined,
  day: string | undefined,
  offset: number,
  received: number
): number | undefined => {
  const count = counted?.find((figure) => figure.day === day)?.count ?? 0
  const next = offset + received
  return received === 0 || next >= count ? undefined : next
}
