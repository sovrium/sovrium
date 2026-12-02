/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DateTime, Option } from 'effect'

/** A calendar day with no time: `YYYY-MM-DD`. */
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/

/** The day `value` names, read in UTC, when it is a calendar day that exists. */
const calendarDayOf = (value: string) =>
  CALENDAR_DATE.test(value)
    ? DateTime.make(`${value}T00:00:00Z`).pipe(
        // The thirtieth of February would roll over to March: a day that does not exist is no day.
        Option.filter((day) => DateTime.formatIsoDateUtc(day) === value)
      )
    : Option.none()

/** The last instant of the UTC day holding `at`. */
const endOfUtcDay = (at: Readonly<DateTime.Utc>): Readonly<Date> =>
  DateTime.toDateUtc(DateTime.endOf(at, 'day'))

/** How a reader treats a `to` that carries a time. */
export interface AnalyticsRangeEndOptions {
  /**
   * Round the instant up to the end of its second, so an event recorded in the
   * same wall-clock second as the caller's clock is still inside the range.
   */
  readonly endOfSecond?: boolean
}

/**
 * The instant an analytics range's `to` ends at, inclusively.
 *
 * - A calendar day (`YYYY-MM-DD`) includes that whole day: it ends at the last
 *   instant of the day in UTC, the way a calendar-day `from` starts at the
 *   first one.
 * - A date-time ends at that instant (rounded up to the end of its second when
 *   the reader asks for it).
 * - A value that is neither, a calendar day that does not exist included,
 *   reads as today, ending at the last instant of the
 *   UTC day holding `now`.
 *
 * @param to - the `to` query parameter, as sent.
 * @param now - the reference instant for an unreadable value.
 */
export const analyticsRangeEnd = (
  to: string,
  now: Readonly<Date>,
  options: AnalyticsRangeEndOptions = {}
): Readonly<Date> => {
  const day = calendarDayOf(to)
  if (Option.isSome(day)) return endOfUtcDay(day.value)
  const instant = CALENDAR_DATE.test(to) ? Option.none() : DateTime.make(to)
  if (Option.isNone(instant)) return endOfUtcDay(DateTime.makeUnsafe(now.getTime()))
  const at = DateTime.toEpochMillis(instant.value)
  return DateTime.toDateUtc(
    DateTime.makeUnsafe(options.endOfSecond === true ? Math.ceil(at / 1000) * 1000 + 999 : at)
  )
}
