/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { DateTime, Option } from 'effect'
import { andOwned } from './owned-rows'
import type {
  McpInternalColumnKind,
  McpInternalEquality,
  McpInternalListQuery,
} from '@/application/ports/repositories/mcp/mcp-internals-repository'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * An instant as the time column stores it: `timestamptz` on PostgreSQL, epoch
 * milliseconds (`timestamp_ms`) on SQLite.
 */
const instantValue = (dialect: Dialect, instant: Date): SQL =>
  dialect.sql.byEngine({
    sqlite: sql`${instant.getTime()}`,
    postgres: sql`CAST(${instant.toISOString()} AS timestamptz)`,
  })

/**
 * An ISO instant (validated upstream) as the epoch milliseconds a SQLite time
 * column stores; a bare date reads as UTC midnight, as `since` does.
 */
const epochMillis = (value: McpInternalEquality['value']): McpInternalEquality['value'] =>
  typeof value === 'string'
    ? Option.match(DateTime.make(value), {
        onNone: () => value,
        onSome: (instant) => DateTime.toEpochMillis(instant),
      })
    : value

/** The PostgreSQL type a bound value is cast to, per family; the rest compare as bound. */
const POSTGRES_CASTS: Partial<Record<McpInternalColumnKind, string>> = {
  number: 'numeric',
  time: 'timestamptz',
  uuid: 'uuid',
}

/**
 * The bound value, compared as its column's type. PostgreSQL is told the type
 * explicitly, because a bound string would otherwise reach a numeric, time or
 * uuid column as `text` and fail to compare; SQLite applies the column's
 * affinity to the operand by itself.
 */
const typedValue = (dialect: Dialect, equality: McpInternalEquality): SQL => {
  const value = sql`${equality.value}`
  const cast = POSTGRES_CASTS[equality.kind]
  return dialect.sql.byEngine({
    sqlite: () => (equality.kind === 'time' ? sql`${epochMillis(equality.value)}` : value),
    // sql-literal: keyword -- `cast` is a value of the fixed POSTGRES_CASTS table
    postgres: () => (cast === undefined ? value : sql`CAST(${value} AS ${sql.raw(cast)})`),
  })()
}

/**
 * The column side of an equality. A PostgreSQL `timestamptz` holds microseconds
 * while a row answers its instant to the millisecond, so a time column is
 * compared truncated to the millisecond: a value copied from an answer, pasted
 * back unchanged, then finds its row on both engines. SQLite already stores
 * whole milliseconds.
 */
const comparedColumn = (dialect: Dialect, equality: McpInternalEquality): SQL => {
  const column = sql.identifier(equality.column)
  return equality.kind === 'time'
    ? dialect.sql.byEngine({
        postgres: sql`date_trunc('milliseconds', ${column})`,
        sqlite: sql`${column}`,
      })
    : sql`${column}`
}

const equalityCondition = (dialect: Dialect, equality: McpInternalEquality): SQL =>
  equality.value === null
    ? sql`${sql.identifier(equality.column)} IS NULL`
    : sql`${comparedColumn(dialect, equality)} = ${typedValue(dialect, equality)}`

/**
 * Strictly after the cursor row, in the list's own order. The cursor row is
 * found by its id as text, so an integer key and a text key page alike; an id
 * that matches no row the caller reaches yields no row, which reads as the end
 * of the list.
 */
const afterCondition = (
  { ref, reached }: RawListSource,
  timeColumn: string | undefined,
  after: string
): SQL => {
  const id = sql.identifier('id')
  const cursorRow = sql`FROM ${ref} WHERE CAST(${id} AS TEXT) = ${after}${andOwned(reached)}`
  if (timeColumn === undefined) return sql`${id} < (SELECT ${id} ${cursorRow})`
  const time = sql.identifier(timeColumn)
  return sql`(${time}, ${id}) < (SELECT ${time}, ${id} ${cursorRow})`
}

/** The table a raw list reads, and the condition on its rows when the caller reaches only some. */
export interface RawListSource {
  readonly ref: SQL
  readonly reached: SQL | undefined
}

/**
 * One page of a raw list over `ref`, answering `projection`: the order, `since`,
 * `where` and `after` rules every raw list follows, the tool-call ledger's
 * included. Column names reach SQL only through `sql.identifier`, and only
 * after the caller checked them against the catalogue; every value is bound (S3).
 */
export const rawListStatement = (
  dialect: Dialect,
  source: RawListSource,
  projection: SQL,
  query: McpInternalListQuery
): SQL => {
  const { timeColumn } = query
  const { ref, reached } = source
  const conditions: ReadonlyArray<SQL> = [
    ...(query.since !== undefined && timeColumn !== undefined
      ? [sql`${sql.identifier(timeColumn)} >= ${instantValue(dialect, query.since)}`]
      : []),
    ...query.where.map((equality) => equalityCondition(dialect, equality)),
    ...(query.after !== undefined ? [afterCondition(source, timeColumn, query.after)] : []),
    ...(reached === undefined ? [] : [reached]),
  ]
  const whereClause =
    conditions.length === 0 ? sql`` : sql`WHERE ${sql.join([...conditions], sql` AND `)}`
  const orderBy =
    timeColumn === undefined
      ? sql`ORDER BY ${sql.identifier('id')} DESC`
      : sql`ORDER BY ${sql.identifier(timeColumn)} DESC, ${sql.identifier('id')} DESC`
  // `LIMIT` stays an inlined SQL literal (the caller clamps it to an integer in
  // `[1, 1000]`) because `LIMIT $1` round-trips poorly through bun:sql's
  // param-binding path; the value can never be anything but a small integer.
  // sql-literal: number -- a floored integer the caller clamped to [1, 1000]
  const limit = sql.raw(String(Math.floor(query.limit)))
  return sql`SELECT ${projection} FROM ${ref} ${whereClause} ${orderBy} LIMIT ${limit}`
}
