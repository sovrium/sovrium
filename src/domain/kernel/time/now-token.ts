/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `$now` token: "the moment this value was taken", written the way the
 * column it lands in reads it.
 *
 * One definition for every place the token resolves — a form field's default
 * applied at submit time, and a prefill map resolved while a page renders — so
 * the same token never produces two spellings of the same instant.
 *
 * A `date` column holds a calendar DAY, with or without `includeTime`: the day
 * an instant falls on is read on the wall clock of the column's `timeZone`,
 * else of the instance zone the caller hands in (`SOVRIUM_TIMEZONE`). Cutting
 * it from the UTC spelling would file a morning in Auckland under yesterday.
 */

import { DateTime, Option } from 'effect'
import { zonedIsoDate } from './zoned-calendar'

/** The literal token authors write. */
export const NOW_TOKEN = '$now'

/** What the resolver needs to know about the column a `$now` value lands in. */
export interface NowTokenColumn {
  readonly type: string
  /** A `date` column that also offers a time; it still stores the day. */
  readonly includeTime?: boolean
  /** The column's own zone; `local` (the reader's browser) is no zone the server knows. */
  readonly timeZone?: string
}

/**
 * The zone a `date` column reads its day in: its own `timeZone` when it names a
 * real zone, else `instanceZone` (`local` and an unknown name fall back to it).
 */
export const dayZoneOf = (column: NowTokenColumn, instanceZone: string): string => {
  const declared = column.timeZone
  if (declared === undefined || declared === '' || declared === 'local') return instanceZone
  return Option.isSome(DateTime.zoneMakeNamed(declared)) ? declared : instanceZone
}

/**
 * The value `$now` stands for at `at`: an ISO-8601 instant (`2026-09-27T10:04:12.000Z`),
 * or its calendar day in the column's zone (`2026-09-27`) when it lands in a
 * `date` column. With no column, the full instant.
 *
 * @param at - the instant the token stands for.
 * @param column - the column the value lands in, when known.
 * @param instanceZone - the instance zone (`SOVRIUM_TIMEZONE`), UTC when omitted.
 */
export function resolveNowToken(
  at: Readonly<Date>,
  column?: NowTokenColumn,
  instanceZone = 'UTC'
): string {
  if (column?.type !== 'date') return at.toISOString()
  return zonedIsoDate(at, dayZoneOf(column, instanceZone))
}

/** A table field as {@link nowTokenColumnsOf} reads it. */
interface ColumnField {
  readonly name: string
  readonly type: string
}

/** One field's column as `$now` reads it. */
const columnOf = (field: ColumnField): NowTokenColumn => {
  const { includeTime, timeZone } = field as {
    readonly includeTime?: unknown
    readonly timeZone?: unknown
  }
  return {
    type: field.type,
    ...(includeTime === true ? { includeTime: true } : {}),
    ...(typeof timeZone === 'string' ? { timeZone } : {}),
  }
}

/**
 * The columns of a table's fields, keyed by name, as `$now` needs them: the
 * type, whether a date offers a time, and the zone it declares. With a form's
 * `mapping` (answer name → column name), an answer written to a renamed column
 * is keyed by its own name too, so it reads the column it lands in.
 */
export const nowTokenColumnsOf = (
  fields: ReadonlyArray<ColumnField>,
  mapping?: Readonly<Record<string, string>>
): Readonly<Record<string, NowTokenColumn>> => {
  const columns = Object.fromEntries(fields.map((field) => [field.name, columnOf(field)] as const))
  const mapped = Object.entries(mapping ?? {}).flatMap(([answer, column]) => {
    const landing = columns[column]
    return landing === undefined ? [] : [[answer, landing] as const]
  })
  return { ...columns, ...Object.fromEntries(mapped) }
}
