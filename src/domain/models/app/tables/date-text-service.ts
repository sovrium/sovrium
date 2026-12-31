/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The forms of text a `date` reads as a day without a field format to say
 * which number is the day: a day with an English month name (`Sep 24 2026`,
 * `September 24, 2026`, `24 September 2026`, `2 Oct 2026`), ISO 8601's basic
 * form written as text (`20260924`), and an instant at exactly midnight UTC,
 * which is a day written the only way some clients can (a JavaScript `Date`
 * of "the 24th", a spreadsheet exported to JSON).
 *
 * Every pattern here is linear: its parts are separated by distinct character
 * classes, so hostile input cannot make it backtrack. The validator runs on
 * every write, and text longer than {@link MAX_DAY_TEXT_LENGTH} is never read.
 */

import { DateTime, Option } from 'effect'

/** The longest text read as a day: an instant with a nine-digit fraction and an offset fits. */
export const MAX_DAY_TEXT_LENGTH = 64

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const

/** Month number by its English name, full or its first three letters, lower case. */
const MONTH_NUMBERS: ReadonlyMap<string, number> = new Map(
  MONTHS.flatMap((name, index) => [
    [name, index + 1] as const,
    [name.slice(0, 3), index + 1] as const,
  ])
)

/** `Sep 24 2026`, `September 24, 2026`. */
const MONTH_FIRST = /^([a-z]{3,9})\s+(\d{1,2})(?:,\s*|\s+)(\d{4})$/i

/** `24 September 2026`, `2 Oct, 2026`. */
const DAY_FIRST = /^(\d{1,2})\s+([a-z]{3,9})(?:,\s*|\s+)(\d{4})$/i

/** `20260924`. */
const BASIC_ISO_DAY = /^(\d{4})(\d{2})(\d{2})$/

const pad2 = (value: number): string => String(value).padStart(2, '0')

/**
 * `YYYY-MM-DD` when year, month and day name a real day of the calendar, else
 * `undefined`. The years run from 1 to 9999: PostgreSQL stores no year zero,
 * so a day of it would be stored by one engine and refused by the other.
 */
export const isoDayOf = (year: number, month: number, day: number): string | undefined => {
  if (!Number.isInteger(year) || year < 1 || year > 9999) return undefined
  if (!Number.isInteger(month) || !Number.isInteger(day)) return undefined
  const text = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`
  const read = DateTime.make(`${text}T00:00:00Z`)
  return Option.isSome(read) && DateTime.formatIsoDate(read.value) === text ? text : undefined
}

/** `hh:mm` naming a minute of the clock, 00:00 to 23:59, and seconds 00 to 59. */
const REAL_CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const REAL_SECONDS = /^[0-5]\d$/

/**
 * Whether a written clock time names a moment of a day: `24:00`, `25:00`,
 * `10:60` and a sixtieth second name none, and are never rolled over into
 * another minute or day.
 */
export const isRealClock = (clock: string, seconds: string | undefined): boolean =>
  REAL_CLOCK.test(clock) && (seconds === undefined || REAL_SECONDS.test(seconds))

/**
 * Whether a value written to a date, a date and time or a time can name none
 * whatever it holds: a number (digits, seconds, milliseconds or a serial the
 * API cannot tell apart), a boolean, an object or a list. A `Date` is an
 * object too: a caller reads it before asking.
 */
export const isNeverCalendarValue = (value: unknown): boolean =>
  typeof value === 'number' ||
  typeof value === 'bigint' ||
  typeof value === 'boolean' ||
  (typeof value === 'object' && value !== null)

/** The day text with an English month name names, or `undefined`. */
export const dayOfMonthNameText = (text: string): string | undefined => {
  const monthFirst = MONTH_FIRST.exec(text)
  const dayFirst = DAY_FIRST.exec(text)
  const [name, day, year] =
    monthFirst !== null
      ? [monthFirst[1], monthFirst[2], monthFirst[3]]
      : dayFirst !== null
        ? [dayFirst[2], dayFirst[1], dayFirst[3]]
        : []
  const month = name === undefined ? undefined : MONTH_NUMBERS.get(name.toLowerCase())
  return month === undefined ? undefined : isoDayOf(Number(year), month, Number(day))
}

/** The day `yyyymmdd` text names, or `undefined`. */
export const dayOfBasicIsoText = (text: string): string | undefined => {
  const match = BASIC_ISO_DAY.exec(text)
  if (match === null) return undefined
  const [, year = '', month = '', day = ''] = match
  return isoDayOf(Number(year), Number(month), Number(day))
}

/**
 * The text with every lone digit written with two (`9/24/2026` reads
 * `09/24/2026`), so a field format of two-digit day and month reads a day and
 * month written with one.
 */
export const withTwoDigitParts = (text: string): string =>
  text.replace(/\d+/g, (digits) => (digits.length === 1 ? `0${digits}` : digits))

/** A zone offset of zero: `Z`, `+00`, `-0000`, `+00:00`. */
const ZERO_OFFSET = /^(?:z|[+-]00(?::?00)?)$/i

/** The parts of an instant as written: its clock, seconds, fraction and zone. */
export interface WrittenInstant {
  readonly clock: string
  readonly seconds: string | undefined
  readonly fraction: string | undefined
  readonly offset: string
}

/** Whether an instant is written at exactly midnight UTC (`T00:00`, `T00:00:00.000Z`, `+00:00`). */
export const isUtcMidnight = (written: WrittenInstant): boolean =>
  written.clock === '00:00' &&
  (written.seconds ?? '00') === '00' &&
  /^0*$/.test(written.fraction ?? '') &&
  ZERO_OFFSET.test(written.offset)

/** Whether a `Date` holds exactly midnight UTC. */
export const isUtcMidnightDate = (value: Readonly<Date>): boolean =>
  value.getUTCHours() === 0 &&
  value.getUTCMinutes() === 0 &&
  value.getUTCSeconds() === 0 &&
  value.getUTCMilliseconds() === 0
