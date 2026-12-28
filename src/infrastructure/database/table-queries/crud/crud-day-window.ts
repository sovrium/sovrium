/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { DatabaseError } from '@/infrastructure/database'
import { readInOneSnapshot } from '@/infrastructure/database/read-in-one-snapshot'
import { listTableColumns } from '@/infrastructure/database/sql/dialect-introspection'
import { traceDbQuery } from '@/infrastructure/telemetry/db-query-trace'
import { buildSelectListClause, checkDeletedAtColumn } from '../query-helpers/aggregation-helpers'
import { whereClauseOf } from '../query-helpers/filter-clause-effect'
import { storedRowsRelation } from '../query-helpers/list-window'
import { maskedRelation, type MaskingRunner } from '../query-helpers/lookup-read-mask'
import { projectionWithout } from '../query-helpers/select-list-omission'
import { wrapDatabaseError } from '../statement/error-handling'
import { databaseTableName, validateColumnName } from '../statement/validation'
import type { TenantDialect } from '../statement/tenant-relation'
import type {
  DayFieldKind,
  DayFigure,
  DayWindowAnswer,
  DayWindowKeep,
  DayWindowQuery,
} from '@/application/ports/repositories/tables/day-window-read'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The records covering a run of days, each day counted by the database.
 *
 * The days are a bound `VALUES` list (a label, and the instants the day
 * starts and ends at in the field's zone), joined to the filtered rows on
 * "covers this day": a record spanning three days is one pair per day, so it
 * counts on each. Within a day the pairs are numbered in day order (start,
 * the longer first, then the record id), which picks a day's first records;
 * the count is taken over every pair, so the answer carries what a calendar
 * draws and the true number of the rest.
 *
 * Only the rows that can cover a day of the window are paired (the coverage
 * test against the window's first and last day, every value bound), so the
 * pairing grows with the window's records, not the table's; a table with
 * computed columns pairs its stored rows, as a list chooses its window.
 */

// sql-literal: identifier -- the CTE and column names are module constants
const DAYS = sql.raw('"__sovrium_days"')
// sql-literal: identifier -- module constant
const PAIRS = sql.raw('"__sovrium_pairs"')
// sql-literal: identifier -- module constant
const DAY = sql.raw('"__sovrium_day"')
// sql-literal: identifier -- module constant
const FROM = sql.raw('"__sovrium_day_from"')
// sql-literal: identifier -- module constant
const UNTIL = sql.raw('"__sovrium_day_until"')
// sql-literal: identifier -- module constant
const ID = sql.raw('"__sovrium_id"')
// sql-literal: identifier -- module constant
const RANK = sql.raw('"__sovrium_day_rank"')
// sql-literal: identifier -- module constant
const COUNT = sql.raw('"__sovrium_day_count"')

type Comparison = '<' | '<=' | '>' | '>='

/**
 * `column <op> reference` on each engine: an instant compared as one
 * (`timestamptz` on PostgreSQL, `julianday` on SQLite, whatever the stored
 * spelling), a day by its calendar day.
 */
const compare =
  (dialect: TenantDialect, kind: DayFieldKind) =>
  (column: Readonly<SQL>, op: Comparison, reference: Readonly<SQL>): Readonly<SQL> => {
    // sql-literal: keyword -- `op` is one of four comparison operators
    const operator = sql.raw(op)
    return kind === 'instant'
      ? dialect.sql.byEngine({
          postgres: sql`${column} ${operator} CAST(${reference} AS timestamptz)`,
          sqlite: sql`julianday(${column}) ${operator} julianday(${reference})`,
        })
      : dialect.sql.byEngine({
          postgres: sql`CAST(${column} AS date) ${operator} CAST(${reference} AS date)`,
          sqlite: sql`date(${column}) ${operator} ${reference}`,
        })
  }

/** The edges a coverage test reads: the first day (its label and the instant it starts at), the last (its label and the instant the next starts at). */
interface DayEdges {
  readonly firstDay: Readonly<SQL>
  readonly from: Readonly<SQL>
  readonly lastDay: Readonly<SQL>
  readonly until: Readonly<SQL>
}

/**
 * Whether a record covers a day of the run `edges` bound: it starts before the
 * run ends, and starts in it or ends after it starts. An end exactly at
 * midnight does not cover the day that starts then; a record with no end
 * covers its start's day.
 */
const coversDays = (
  dialect: TenantDialect,
  query: DayWindowQuery,
  edges: DayEdges
): Readonly<SQL> => {
  const { start, end } = query
  validateColumnName(start.field)
  const startColumn = sql`${sql.identifier(start.field)}`
  // An instant starts before the run's last instant; a day, on or before its last day.
  const startsBefore =
    start.kind === 'instant'
      ? compare(dialect, 'instant')(startColumn, '<', edges.until)
      : compare(dialect, 'day')(startColumn, '<=', edges.lastDay)
  const startsIn = compare(dialect, start.kind)(
    startColumn,
    '>=',
    start.kind === 'instant' ? edges.from : edges.firstDay
  )
  if (end === undefined) return sql`${startsBefore} AND ${startsIn}`
  validateColumnName(end.field)
  const endColumn = sql`${sql.identifier(end.field)}`
  const endsAfter =
    end.kind === 'instant'
      ? compare(dialect, 'instant')(endColumn, '>', edges.from)
      : compare(dialect, 'day')(endColumn, '>=', edges.firstDay)
  return sql`${startsBefore} AND (${startsIn} OR ${endsAfter})`
}

/** Whether a record covers the day of its pair, the columns of the days' `VALUES`. */
const coversDay = (dialect: TenantDialect, query: DayWindowQuery): Readonly<SQL> =>
  coversDays(dialect, query, { firstDay: DAY, from: FROM, lastDay: DAY, until: UNTIL })

/**
 * Whether a record covers any day of the window, its edges bound: what a
 * record must meet to cover one of its days, so the rows paired with the days
 * are those of the window, never the whole table.
 */
const coversWindow = (dialect: TenantDialect, query: DayWindowQuery): Readonly<SQL> => {
  const first = query.days[0]
  const last = query.days.at(-1)
  if (first === undefined || last === undefined) return sql`1 = 0`
  return coversDays(dialect, query, {
    firstDay: sql`${first.day}`,
    from: sql`${first.from}`,
    lastDay: sql`${last.day}`,
    until: sql`${last.until}`,
  })
}

/** The fields the order within a day reads, as a sort spells them: what the paired rows must carry. */
const dayOrderTerms = (query: DayWindowQuery): string =>
  [
    `${query.start.field}:asc`,
    ...(query.end === undefined ? [] : [`${query.end.field}:desc`]),
    'id:asc',
  ].join(',')

/** A day field's value as the order compares it: an instant as one, a day by its calendar day. */
const orderValue = (dialect: TenantDialect, field: DayWindowQuery['start']): Readonly<SQL> => {
  validateColumnName(field.field)
  const column = sql`${sql.identifier(field.field)}`
  return field.kind === 'instant'
    ? dialect.sql.byEngine({ postgres: column, sqlite: sql`julianday(${column})` })
    : dialect.sql.byEngine({ postgres: sql`CAST(${column} AS date)`, sqlite: sql`date(${column})` })
}

/**
 * The order within a day, the same on both engines and total: the earliest
 * start first, at an equal start the longer first (the later end), then the
 * order the records were created in, the id compared as its stored type. A
 * text id compares byte by byte: SQLite's default collation does, and
 * PostgreSQL is told to (`COLLATE "C"`); a number compares as one, a uuid by
 * its bytes on PostgreSQL and its lower-case text on SQLite, the same order.
 * The list's or the view's `sort` plays no part: no text order is the same on
 * both engines, and a day's first records must be the same whichever answers.
 */
const dayOrder = (
  dialect: TenantDialect,
  query: DayWindowQuery,
  textId: boolean
): Readonly<SQL> => {
  const id = dialect.sql.byEngine({
    postgres: textId ? sql`"id" COLLATE "C"` : sql`"id"`,
    sqlite: sql`"id"`,
  })
  const terms = [
    sql`${orderValue(dialect, query.start)} ASC NULLS LAST`,
    ...(query.end === undefined ? [] : [sql`${orderValue(dialect, query.end)} DESC NULLS LAST`]),
    sql`${id} ASC`,
  ]
  return sql` ORDER BY ${sql.join(terms, sql`, `)}`
}

/** The column types PostgreSQL compares by a collation: a text id is ordered by its bytes. */
const TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'character varying', 'character'])

/**
 * The relation the pairs are chosen from: a table with computed columns pairs
 * its stored rows plus only the computed columns its filter, day fields and
 * sort name (as a list chooses its window), else the read's own relation.
 */
const pairedRelation = (
  dialect: TenantDialect,
  query: DayWindowQuery,
  relation: Readonly<SQL>
): Readonly<SQL> =>
  storedRowsRelation(dialect, {
    tableName: query.tableName,
    tables: query.tables,
    filter: query.filter,
    sort: dayOrderTerms(query),
    lookupMasks: query.lookupMasks,
  }) ?? relation

/** The pairs a read keeps: each day's first records, or one day's from its offset. */
const keptPairs = (keep: DayWindowKeep): Readonly<SQL> =>
  keep.kind === 'first'
    ? sql`${RANK} <= ${keep.perDay}`
    : sql`${DAY} = ${keep.day} AND ${RANK} > ${keep.offset} AND ${RANK} <= ${keep.offset + keep.limit}`

/** The `WITH` naming the days and the (record, day) pairs numbered in day order. */
const withPairs = (
  dialect: TenantDialect,
  query: DayWindowQuery,
  source: {
    readonly relation: Readonly<SQL>
    readonly where: Readonly<SQL>
    readonly order: Readonly<SQL>
  }
): Readonly<SQL> => {
  const days = sql.join(
    query.days.map(({ day, from, until }) => sql`(${day}, ${from}, ${until})`),
    sql`, `
  )
  const { order } = source
  return sql`WITH ${DAYS} (${DAY}, ${FROM}, ${UNTIL}) AS (VALUES ${days}), ${PAIRS} AS (SELECT "id" AS ${ID}, ${DAY}, ROW_NUMBER() OVER (PARTITION BY ${DAY}${order}) AS ${RANK} FROM (SELECT * FROM (SELECT * FROM ${source.relation}${source.where}) AS "__sovrium_filtered" WHERE ${coversWindow(dialect, query)}) AS "__sovrium_source" JOIN ${DAYS} ON ${coversDay(dialect, query)}) `
}

/** Each day's count, the kept records covering it, and the records covering the window. */
const figuresStatement = (pairs: Readonly<SQL>, keep: Readonly<SQL>): Readonly<SQL> =>
  sql`${pairs}SELECT ${DAY} AS ${DAY}, COUNT(*) AS ${COUNT}, NULL AS ${ID} FROM ${PAIRS} GROUP BY ${DAY} UNION ALL SELECT ${DAY}, NULL, ${ID} FROM ${PAIRS} WHERE ${ID} IN (SELECT ${ID} FROM ${PAIRS} WHERE ${keep}) UNION ALL SELECT NULL, COUNT(DISTINCT ${ID}), NULL FROM ${PAIRS}`

/** The figures statement's rows, read back into each day's figure and the window's total. */
export const readFigures = (
  rows: readonly Readonly<Record<string, unknown>>[]
): Pick<DayWindowAnswer, 'days' | 'total'> => {
  const counted = rows.filter((row) => row['__sovrium_day_count'] != null)
  const total = Number(counted.find((row) => row['__sovrium_day'] == null)?.['__sovrium_day_count'])
  const days: readonly DayFigure[] = counted
    .filter((row) => row['__sovrium_day'] != null)
    .map((row) => {
      const day = String(row['__sovrium_day'])
      const ids = rows
        .filter(
          (pair) => pair['__sovrium_day'] === row['__sovrium_day'] && pair['__sovrium_id'] != null
        )
        .map((pair) => pair['__sovrium_id'] as string | number)
      return { day, count: Number(row['__sovrium_day_count']), ids }
    })
  return { days, total: Number.isFinite(total) ? total : 0 }
}

/** Whether the table's `id` is text, which PostgreSQL is told to compare byte by byte (the per-process column cache answers). */
const hasTextId = (
  db: Readonly<PortableDb>,
  dialect: TenantDialect,
  tableName: string
): Effect.Effect<boolean, DatabaseError> =>
  Effect.tryPromise({
    try: () => listTableColumns(dialect.kind, db, databaseTableName(tableName)),
    catch: (error) => new DatabaseError(`Failed to read the id of ${tableName}`, error),
  }).pipe(
    Effect.map((columns) =>
      TEXT_TYPES.has(columns.find((column) => column.name === 'id')?.dataType.toLowerCase() ?? '')
    )
  )

const runDayWindow = (
  db: Readonly<PortableDb>,
  dialect: TenantDialect,
  query: DayWindowQuery,
  onFailure: (error: unknown) => TableReadError
): Effect.Effect<DayWindowAnswer, TableReadError> =>
  Effect.gen(function* () {
    // The catalog answers the statements are built from, on the shared client
    const runner: MaskingRunner = { runner: db, dialect }
    const hasDeletedAt = yield* checkDeletedAtColumn(runner, query.tableName)
    const where = yield* whereClauseOf(dialect, query.tableName, {
      hasDeletedAt,
      includeDeleted: query.includeDeleted,
      filter: query.filter,
    })
    const relation = yield* maskedRelation(runner, query.tableName, query.lookupMasks)
    const named = yield* projectionWithout(
      runner,
      query.tableName,
      query.columns,
      query.omitColumns
    )
    const selectList = yield* buildSelectListClause(runner, query.tableName, named)
    const order = dayOrder(dialect, query, yield* hasTextId(db, dialect, query.tableName))
    const pairs = withPairs(dialect, query, {
      relation: pairedRelation(dialect, query, relation),
      where,
      order,
    })
    const keep = keptPairs(query.keep)
    // The records and the figures read on one snapshot: the counts describe the rows answered
    const [rows = [], figures = []] = yield* readInOneSnapshot(
      db,
      dialect.kind,
      [
        sql`${pairs}SELECT ${selectList} FROM ${relation} WHERE "id" IN (SELECT ${ID} FROM ${PAIRS} WHERE ${keep})${order}`,
        figuresStatement(pairs, keep),
      ],
      onFailure
    )
    return { rows, ...readFigures(figures) }
  })

/**
 * Read the records covering `query.days`: the ones `query.keep` names, each
 * day's count over every record the filter admits, and how many records cover
 * the window. Both statements are read on one snapshot (`readInOneSnapshot`),
 * over the same filter and trash clause, so the figures describe the rows the
 * answer carries; on SQLite, beside the server ([internal ref] D6).
 */
export function readDayWindow(
  db: PortableDb,
  dialect: TenantDialect,
  query: DayWindowQuery
): Effect.Effect<DayWindowAnswer, TableReadError> {
  const onFailure = wrapDatabaseError(`Failed to read the days of ${query.tableName}`)
  return traceDbQuery('select', query.tableName, runDayWindow(db, dialect, query, onFailure))
}
