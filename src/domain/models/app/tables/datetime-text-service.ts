/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The instant a date-and-time text names, read the one way both engines store
 * it: as its UTC instant in ISO 8601 (`2026-09-30T14:00:00.000Z`).
 *
 * Read: a day alone (its first moment in UTC); a day and a clock, `T` or a
 * space between, seconds and a fraction optional; a clock with no zone as UTC;
 * a `Z` or an offset (`+02`, `+0200`, `+02:00`), which wins whatever a zone's
 * daylight-saving rule says of that clock; `24:00` as the next day's first
 * moment, as ISO 8601 writes it.
 *
 * Not read, and never rolled into another minute, day or month: an hour past
 * 23 (save `24:00` with nothing after it), a minute or second past 59, a day
 * its month does not have, a year outside 0001 to 9999 (PostgreSQL stores no
 * year zero), and any other text.
 *
 * The pattern is linear, and text longer than {@link MAX_DAY_TEXT_LENGTH} is
 * never read: it runs on every write.
 */

import { DateTime, Option } from 'effect'
import { isoDayOf, MAX_DAY_TEXT_LENGTH } from './date-text-service'

/** A day, then an optional clock, seconds, fraction and zone. */
const DATETIME_TEXT =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i

/** A zone offset's hours and minutes: `+02`, `-0530`, `+05:30`. */
const OFFSET = /^([+-])(\d{2}):?(\d{2})?$/

const MINUTES_PER_HOUR = 60

/** The offset's signed minutes east of UTC, or `undefined` when it names no offset. */
const offsetMinutesOf = (zone: string | undefined): number | undefined => {
  if (zone === undefined || /^z$/i.test(zone)) return 0
  const match = OFFSET.exec(zone)
  if (match === null) return undefined
  const [, sign = '+', hours = '00', minutes = '00'] = match
  if (Number(hours) > 23 || Number(minutes) > 59) return undefined
  const total = Number(hours) * MINUTES_PER_HOUR + Number(minutes)
  return sign === '-' ? -total : total
}

/** The clock's parts as written, with `24:00` read as the day's end. */
interface WrittenClock {
  readonly hours: number
  readonly minutes: number
  readonly seconds: number
  readonly fraction: string
}

/** Whether a written clock names a moment of a day: 00:00 to 23:59:59, or exactly `24:00`. */
const isMomentOfDay = (clock: WrittenClock): boolean => {
  if (clock.minutes > 59 || clock.seconds > 59) return false
  if (clock.hours < 24) return true
  return (
    clock.hours === 24 && clock.minutes === 0 && clock.seconds === 0 && /^0*$/.test(clock.fraction)
  )
}

const pad2 = (value: number): string => String(value).padStart(2, '0')

/** The instant in ISO 8601, when its UTC year still lies within 0001 to 9999. */
const isoWithinCalendar = (instant: Readonly<DateTime.Utc>): string | undefined => {
  const year = DateTime.getPartUtc(instant, 'year')
  return year >= 1 && year <= 9999 ? DateTime.formatIso(instant) : undefined
}

/** The UTC instant a real day and clock at an offset name, in ISO 8601. */
const instantOf = (day: string, clock: WrittenClock, offsetMinutes: number): string | undefined => {
  const endOfDay = clock.hours === 24
  const millis = clock.fraction.padEnd(3, '0').slice(0, 3)
  const wallClock = `${pad2(endOfDay ? 0 : clock.hours)}:${pad2(clock.minutes)}:${pad2(clock.seconds)}.${millis}`
  const read = DateTime.make(`${day}T${wallClock}Z`)
  if (Option.isNone(read)) return undefined
  const atWall = endOfDay ? DateTime.add(read.value, { days: 1 }) : read.value
  return isoWithinCalendar(DateTime.subtract(atWall, { minutes: offsetMinutes }))
}

/** The clock a match wrote, every missing part read as zero. */
const clockOf = (
  hours: string | undefined,
  minutes: string | undefined,
  seconds: string | undefined,
  fraction: string | undefined
): WrittenClock => ({
  hours: Number(hours ?? '0'),
  minutes: Number(minutes ?? '0'),
  seconds: Number(seconds ?? '0'),
  fraction: fraction ?? '',
})

/**
 * The UTC instant `text` names, in ISO 8601 ending in `Z`, or `undefined`
 * when it names no real moment.
 */
export const instantOfDatetimeText = (text: string): string | undefined => {
  const trimmed = text.trim()
  if (trimmed.length > MAX_DAY_TEXT_LENGTH) return undefined
  const match = DATETIME_TEXT.exec(trimmed)
  if (match === null) return undefined
  const [, year = '', month = '', dayOfMonth = '', hours, minutes, seconds, fraction, zone] = match
  const day = isoDayOf(Number(year), Number(month), Number(dayOfMonth))
  const offsetMinutes = offsetMinutesOf(zone)
  const clock = clockOf(hours, minutes, seconds, fraction)
  if (day === undefined || offsetMinutes === undefined || !isMomentOfDay(clock)) return undefined
  return instantOf(day, clock, offsetMinutes)
}

/** The UTC instant a `Date` holds, or `undefined` when it holds none within 0001 to 9999. */
export const instantOfDate = (value: Readonly<Date>): string | undefined => {
  const read = DateTime.make(value)
  if (Option.isNone(read)) return undefined
  return isoWithinCalendar(DateTime.toUtc(read.value))
}
