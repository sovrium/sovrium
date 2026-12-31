/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { instantOfDatetimeText } from './datetime-text-service'
import { clockTimeOfText } from './time-text-service'

/**
 * An empty string written to a `date`, `datetime` or `time` field is "no
 * date", and "no date" has one representation: `null`.
 *
 * The empty string is not a value a date column can hold. PostgreSQL refuses
 * to read it as a date (a records-API write answered 400, a seed exited 1, a
 * `default: ''` aborted the boot), while SQLite silently STORED the empty text
 * and read it back as `""` — two engines disagreeing on what an empty date is.
 * Every write road maps it to `null` before it reaches either engine.
 */

/** The field types whose column stores a calendar value. */
const DATE_LIKE_FIELD_TYPES: ReadonlySet<string> = new Set(['date', 'datetime', 'time'])

interface FieldShape {
  readonly name: string
  readonly type: string
}

/**
 * Whether `value` written to a field of `type` means "no date": the empty
 * string, or one holding only whitespace (`'  '`), which no engine reads as a
 * date either — PostgreSQL refused it and SQLite stored the spaces.
 */
export const isEmptyDateValue = (type: string, value: unknown): boolean =>
  typeof value === 'string' && value.trim() === '' && DATE_LIKE_FIELD_TYPES.has(type)

/**
 * A datetime as the instant it names, in UTC ISO 8601 ending in `Z`
 * (`2026-09-30T14:00:00.000Z`). A value written with an offset is read at that
 * offset; a value with no zone is taken as UTC. PostgreSQL stores a datetime
 * as an instant and reads it back this way; SQLite stores the text it is sent,
 * so without this the same field would read differently on the two engines and a
 * sort would order the rows by how they are spelled. A value that names no real
 * moment is returned as it is, never rolled into another day, for the write to
 * refuse ({@link instantOfDatetimeText}).
 */
export const toUtcInstant = (value: string): string => instantOfDatetimeText(value) ?? value

/**
 * A time as `HH:MM:SS` — the way PostgreSQL reads a `time` back — however it
 * was typed: `8:05` reads `08:05:00`, `24:00` the end of the day `24:00:00`.
 * SQLite stores the text it is sent, so without this a filter spelled `09:30:00`
 * would miss the row typed `09:30` and a text sort would put `8:05` after
 * `17:45`. A value that names no time of day is returned as it is, never rolled
 * into another minute, for the write to refuse ({@link clockTimeOfText}).
 */
export const toClockTime = (value: string): string => clockTimeOfText(value) ?? value

/** `value` written to a field of `type`, as the engines store it — or `value` itself. */
const normalizedDateValue = (type: string, value: unknown): unknown => {
  if (typeof value !== 'string') return value
  // eslint-disable-next-line unicorn/no-null -- SQL NULL is the stored value: `undefined` would drop the column and fall back to its default
  if (isEmptyDateValue(type, value)) return null
  if (type === 'datetime') return toUtcInstant(value)
  if (type === 'time') return toClockTime(value)
  return value
}

/**
 * `fields` with every value written to a date-like field of `tableFields` in
 * the one form both engines store: an empty or blank string as `null`, a
 * datetime as its UTC instant ({@link toUtcInstant}), a time as `HH:MM:SS`
 * ({@link toClockTime}). Every other entry passes through untouched; the input
 * is returned as it is when nothing changes.
 */
export const normalizeDateValues = (
  fields: Readonly<Record<string, unknown>>,
  tableFields: readonly FieldShape[] | undefined
): Readonly<Record<string, unknown>> => {
  const changed = (tableFields ?? [])
    .filter((field) => Object.hasOwn(fields, field.name))
    .map((field) => [field.name, normalizedDateValue(field.type, fields[field.name])] as const)
    .filter(([name, value]) => value !== fields[name])
  return changed.length === 0 ? fields : { ...fields, ...Object.fromEntries(changed) }
}

interface TableShape {
  readonly name: string
  readonly fields: readonly FieldShape[]
}

/**
 * `fields` written to `tableName` with every date-like value in its stored form
 * ({@link normalizeDateValues}) — the table-scoped form every write road calls,
 * whether or not it carries the whole app (an automation step writes with only
 * the table list in hand).
 */
export const normalizeDateValuesIn = (
  tables: readonly TableShape[] | undefined,
  tableName: string,
  fields: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  normalizeDateValues(fields, tables?.find((table) => table.name === tableName)?.fields)
