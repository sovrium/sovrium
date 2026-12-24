/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `time` column holds a time of day, and every write gives it one.
 *
 * A value written to a `time` field is read as the time of day it names
 * (`time-text-service.ts`): `8:05` as `08:05:00`, a fraction cut to the
 * millisecond, `24:00` as the end of the day.
 *
 * Everything else is refused, naming the field: an hour past 23 (save
 * `24:00`), a minute or second past 59, a word, a zone or an offset, digits
 * alone such as `1030`, a number, a boolean, an object or a list.
 *
 * Without this, the two engines disagreed: SQLite stored any text as written,
 * and PostgreSQL refused some of it in its own words, rolled `10:00:60` into
 * the next minute, read `1030` as `10:30` and dropped an offset.
 */

import { clockTimeOfText } from './time-text-service'

/** A table field as this rule reads it. */
interface TimeFieldShape {
  readonly name: string
  readonly type: string
}

/** One value a write supplied to a `time` field that names no time of day. */
export interface TimeValueViolation {
  readonly field: string
  readonly message: string
}

/** The sentence refusing a value of a `time` field that names no time of day. */
export const timeValueMessage = (field: string): string =>
  `Field '${field}' must be a time of day, such as 14:30`

/**
 * The time of day a value written to a `time` field names, as `HH:MM:SS`:
 * `'refused'` when it names none (a number, a boolean, an object or a list
 * included), `undefined` when there is nothing to judge (no value, `null`, or
 * blank text, which stores no time).
 */
export const clockTimeOfValue = (value: unknown): string | 'refused' | undefined => {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') return 'refused'
  if (value.trim() === '') return undefined
  return clockTimeOfText(value) ?? 'refused'
}

/** Each supplied value of a `time` field, judged. */
const judgedTimes = (
  tableFields: readonly TimeFieldShape[],
  values: Readonly<Record<string, unknown>>
) =>
  tableFields.flatMap((field) =>
    field.type === 'time' && Object.hasOwn(values, field.name)
      ? [{ field: field.name, time: clockTimeOfValue(values[field.name]) }]
      : []
  )

/**
 * The values with every `time` the write supplies written as `HH:MM:SS`. A
 * refused value, and every other value, is left as written; the input is
 * returned as it is when nothing changes.
 */
export const normaliseTimeValues = (
  tableFields: readonly TimeFieldShape[],
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const times = judgedTimes(tableFields, values).flatMap(({ field, time }) =>
    time !== undefined && time !== 'refused' && values[field] !== time
      ? [[field, time] as const]
      : []
  )
  return times.length === 0 ? values : { ...values, ...Object.fromEntries(times) }
}

/** Every `time` value the write supplies that names no time of day, in the table's field order. */
export const findTimeValueViolations = (
  tableFields: readonly TimeFieldShape[],
  values: Readonly<Record<string, unknown>>
): readonly TimeValueViolation[] =>
  judgedTimes(tableFields, values)
    .filter(({ time }) => time === 'refused')
    .map(({ field }) => ({ field, message: timeValueMessage(field) }))
