/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `datetime` column holds a moment, and every write gives it one.
 *
 * A value written to a `datetime` field is read as the UTC instant it names
 * (`datetime-text-service.ts`): an offset converted, a clock with no zone read
 * as UTC, `24:00` as the next day's first moment, a day alone as its first
 * moment. A `Date` holds its instant.
 *
 * Everything else is refused, naming the field: an hour past 23, a minute or
 * second past 59, a day its month does not have, a year outside 0001 to 9999,
 * a word, any other text, any number, which may be seconds, milliseconds
 * or digits the API cannot tell apart, and a boolean, an object or a list.
 *
 * Without this, the two engines disagreed: SQLite stored such text as
 * written, PostgreSQL refused it in its own words, and both rolled the
 * thirtieth of February into March. Unlike a `date`, a moment has no midnight
 * case: the question of which day an instant falls on is a day's, not a
 * moment's.
 */

import { isNeverCalendarValue } from './date-text-service'
import { instantOfDate, instantOfDatetimeText } from './datetime-text-service'

/** A table field as this rule reads it. */
interface DatetimeFieldShape {
  readonly name: string
  readonly type: string
}

/** One value a write supplied to a `datetime` field that names no moment. */
export interface DatetimeValueViolation {
  readonly field: string
  readonly message: string
}

/** The sentence refusing a value of a `datetime` field that names no moment. */
export const datetimeValueMessage = (field: string): string =>
  `Field '${field}' must be a date and time, such as 2026-09-25T14:30:00Z`

/**
 * The instant a value written to a `datetime` field names: the UTC instant,
 * `'refused'` when it names none (a number, a boolean, an object or a list
 * included), `undefined` when there is nothing to judge (no value, `null`, or
 * blank text, which stores no moment).
 */
export const instantOfDatetimeValue = (value: unknown): string | 'refused' | undefined => {
  if (value instanceof Date) return instantOfDate(value) ?? 'refused'
  if (isNeverCalendarValue(value)) return 'refused'
  if (typeof value !== 'string' || value.trim() === '') return undefined
  return instantOfDatetimeText(value) ?? 'refused'
}

/** Each supplied value of a `datetime` field, judged. */
const judgedInstants = (
  tableFields: readonly DatetimeFieldShape[],
  values: Readonly<Record<string, unknown>>
) =>
  tableFields.flatMap((field) =>
    field.type === 'datetime' && Object.hasOwn(values, field.name)
      ? [{ field: field.name, instant: instantOfDatetimeValue(values[field.name]) }]
      : []
  )

/**
 * The values with every `datetime` the write supplies as text written as the
 * UTC instant it names. A refused value, a `Date`, and every other value, is
 * left as written; the input is returned as it is when nothing changes.
 */
export const normaliseDatetimeValues = (
  tableFields: readonly DatetimeFieldShape[],
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const instants = judgedInstants(tableFields, values).flatMap(({ field, instant }) =>
    typeof values[field] === 'string' &&
    instant !== undefined &&
    instant !== 'refused' &&
    values[field] !== instant
      ? [[field, instant] as const]
      : []
  )
  return instants.length === 0 ? values : { ...values, ...Object.fromEntries(instants) }
}

/** Every `datetime` value the write supplies that names no moment, in the table's field order. */
export const findDatetimeValueViolations = (
  tableFields: readonly DatetimeFieldShape[],
  values: Readonly<Record<string, unknown>>
): readonly DatetimeValueViolation[] =>
  judgedInstants(tableFields, values)
    .filter(({ instant }) => instant === 'refused')
    .map(({ field }) => ({ field, message: datetimeValueMessage(field) }))
