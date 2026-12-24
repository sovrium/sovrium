/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `date` column holds a calendar day, and every write gives it one.
 *
 * A value written to a `date` field is read as the day it names: `YYYY-MM-DD`
 * as it is; a day written the way the field writes one (its `format` or
 * `dateFormat`), its day and month with one digit or two (`9/24/2026` under
 * `MM/dd/yyyy`); a day with an English month name (`Sep 24 2026`,
 * `24 September 2026`) whatever the field's format; `yyyymmdd` written as
 * text; a clock time with no zone (`YYYY-MM-DD hh:mm`) as the day it is
 * written on; an instant at exactly midnight UTC as its UTC day, since that is
 * how a JavaScript client or a spreadsheet writes a day; and any other instant
 * as its day in the field's own `timeZone`, else the operator timezone.
 *
 * Everything else is refused, naming the field: text that names no day
 * (`next Tuesday`, the thirtieth of February), a numeric day and month in an
 * order the field does not declare (`03/04/2026` with no format: never
 * guessed, so one import never files `9/12` and `9/13` under two
 * conventions), any number, which may be digits, seconds, milliseconds or
 * a spreadsheet serial, and a boolean, an object or a list.
 *
 * Without this, the two engines disagreed: PostgreSQL's cast took an instant's
 * UTC day (a morning in Auckland filed under yesterday) and SQLite stored any
 * text as written, so a filter on the day missed it.
 */

import { DateTime, Option } from 'effect'
import { dayZoneOf } from '@/domain/kernel/time/now-token'
import { zonedIsoDate } from '@/domain/kernel/time/zoned-calendar'
import {
  dayOfBasicIsoText,
  dayOfMonthNameText,
  isNeverCalendarValue,
  isoDayOf,
  isRealClock,
  isUtcMidnight,
  isUtcMidnightDate,
  MAX_DAY_TEXT_LENGTH,
  withTwoDigitParts,
} from './date-text-service'
import { instantOfDatetimeText } from './datetime-text-service'
import { formattedDateDefaultOf } from './fields/field-types/date-time/moment-default-service'

/** A table field as this rule reads it. */
interface DateFieldShape {
  readonly name: string
  readonly type: string
  readonly timeZone?: unknown
  readonly format?: unknown
  readonly dateFormat?: unknown
}

/** One value a write supplied to a `date` field that names no day. */
export interface DateValueViolation {
  readonly field: string
  readonly message: string
}

/** The sentence refusing a value of a `date` field that names no day. */
export const dateValueMessage = (field: string): string =>
  `Field '${field}' must be a calendar day, such as 2026-09-25`

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A day, a clock time and a zone, as ISO 8601 spells them. */
const DAY_AND_CLOCK =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i

/** The `YYYY-MM-DD` text when it names a real day of the calendar, else `undefined`. */
const realDay = (text: string): string | undefined => {
  const match = ISO_DAY.exec(text)
  if (match === null) return undefined
  const [, year = '', month = '', day = ''] = match
  return isoDayOf(Number(year), Number(month), Number(day))
}

/** The day an instant falls on in `zone`. */
const dayOfInstant = (instant: Readonly<DateTime.Utc>, zone: string): string =>
  zonedIsoDate(DateTime.toDateUtc(instant), zone)

/** The day a day-and-clock text names, or `undefined` when it names none. */
const dayOfClockedText = (
  text: string,
  clocked: Readonly<RegExpExecArray>,
  zone: string
): string | undefined => {
  const [, written = '', clock = '', seconds, fraction, offset] = clocked
  if (realDay(written) === undefined || !isRealClock(clock, seconds)) return undefined
  // A clock time with no zone is a time on the day it is written on, and
  // midnight UTC is a day written as an instant: both are the written day.
  if (offset === undefined || isUtcMidnight({ clock, seconds, fraction, offset })) return written
  // Read by the date-and-time rule only: text it refuses (an instant of the
  // year zero) is never handed to a lenient parser, which reads `0001` as 2001.
  const iso = instantOfDatetimeText(text)
  const instant = iso === undefined ? Option.none() : DateTime.make(iso)
  // The day in the zone stays within 0001 to 9999: never `+010000-01-01`.
  return Option.isSome(instant)
    ? realDay(dayOfInstant(DateTime.toUtc(instant.value), zone))
    : undefined
}

/** The day text names, or `undefined` when it names none. */
const dayOfText = (text: string, field: DateFieldShape, zone: string): string | undefined => {
  if (text.length > MAX_DAY_TEXT_LENGTH) return undefined
  const day = realDay(text)
  if (day !== undefined) return day
  const clocked = DAY_AND_CLOCK.exec(text)
  if (clocked !== null) return dayOfClockedText(text, clocked, zone)
  return (
    // A day written the way the field writes one, one digit or two.
    formattedDateDefaultOf({ ...field, type: 'date' }, withTwoDigitParts(text)) ??
    dayOfMonthNameText(text) ??
    dayOfBasicIsoText(text)
  )
}

/** The day a `Date` holds: its UTC day at exactly midnight UTC, else its day in `zone`. */
const dayOfDate = (value: Readonly<Date>, zone: string): string | 'refused' => {
  const instant = DateTime.make(value)
  if (Option.isNone(instant)) return 'refused'
  const utc = DateTime.toUtc(instant.value)
  return isUtcMidnightDate(value) ? DateTime.formatIsoDate(utc) : dayOfInstant(utc, zone)
}

/**
 * The day a value written to `field` names: the day, `'refused'` when it names
 * none (a number, a boolean, an object or a list included), `undefined` when
 * there is nothing to judge (no value, `null`, or blank text, which stores no
 * date).
 */
export const dayOfDateValue = (
  field: DateFieldShape,
  value: unknown,
  instanceZone: string
): string | 'refused' | undefined => {
  const timeZone = typeof field.timeZone === 'string' ? field.timeZone : undefined
  const zone = dayZoneOf(
    { type: 'date', ...(timeZone === undefined ? {} : { timeZone }) },
    instanceZone
  )
  if (value instanceof Date) return dayOfDate(value, zone)
  if (isNeverCalendarValue(value)) return 'refused'
  if (typeof value !== 'string' || value.trim() === '') return undefined
  return dayOfText(value.trim(), field, zone) ?? 'refused'
}

/** Each supplied value of a `date` field, judged. */
const judgedDays = (
  tableFields: readonly DateFieldShape[],
  values: Readonly<Record<string, unknown>>,
  instanceZone: string
) =>
  tableFields.flatMap((field) =>
    field.type === 'date' && Object.hasOwn(values, field.name)
      ? [{ field: field.name, day: dayOfDateValue(field, values[field.name], instanceZone) }]
      : []
  )

/**
 * The values with every `date` the write supplies written as the day it names
 * ({@link dayOfDateValue}). A refused value, and every other value, is left as
 * written; the input is returned as it is when nothing changes.
 */
export const normaliseDateDayValues = (
  tableFields: readonly DateFieldShape[],
  values: Readonly<Record<string, unknown>>,
  instanceZone: string
): Readonly<Record<string, unknown>> => {
  const days = judgedDays(tableFields, values, instanceZone).flatMap(({ field, day }) =>
    day !== undefined && day !== 'refused' && values[field] !== day ? [[field, day] as const] : []
  )
  return days.length === 0 ? values : { ...values, ...Object.fromEntries(days) }
}

/** Every `date` value the write supplies that names no day, in the table's field order. */
export const findDateValueViolations = (
  tableFields: readonly DateFieldShape[],
  values: Readonly<Record<string, unknown>>,
  instanceZone: string
): readonly DateValueViolation[] =>
  judgedDays(tableFields, values, instanceZone)
    .filter(({ day }) => day === 'refused')
    .map(({ field }) => ({ field, message: dateValueMessage(field) }))
