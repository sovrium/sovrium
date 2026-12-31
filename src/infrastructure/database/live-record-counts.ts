/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How many live records a table holds, or how many of them hold a value in one
 * column, read from the database an app runs on (SQLite or PostgreSQL) through
 * the engine's read-only adapter, which never creates a database nor writes.
 *
 * A count never fails open: a database that cannot be opened, read or reached
 * in time answers `null` (an unknown number) for each target, never zero, and
 * so does a target the database cannot answer by itself: a name that is not a
 * plain identifier, or a detail whose data is not a column of its table (a
 * link kept in a junction table), or a kind of thing the database still keeps
 * under the name it had before (renamed while the app was stopped, which its id
 * tells). Zero means nothing exists to count: no SQLite file yet, no table yet.
 *
 * Each count stops at {@link COUNT_CEILING} records, unless the target asks for
 * the exact number: past it the number is unknown (`null`), the contract
 * carrying a count or nothing. On PostgreSQL the
 * counts run in one read-only transaction whose statements stop after three
 * seconds, on a connection that gives up after five; a stop answers `null`.
 *
 * The table is named as the engine stores it (`sanitizeTableName`), and a
 * column is used only once the database lists it for that table: both reach
 * the SQL as validated, quoted identifiers; values are bound. A failure is
 * logged by its kind alone, never the driver's words.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  hasEffect,
  valueChangeOf,
  type ChangedValues,
} from '@/domain/models/app/tables/value-change-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { hasNoFileYet, kindOfFailure, readLiveDatabase } from './live-database-read'
import { qualifiedSystemTable, systemObjectExistsSql } from './sql/dialect-ddl'
import { heldValuesOf, heldValuesStatement, writtenCondition } from './sql/held-value-text'
import type { TransactionLike } from './sql/sql-execution'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/**
 * What to count: the live records of a kind of thing, those holding a value in
 * one detail, or those whose details equal the values given; or the accounts
 * of the app signing in with one email address.
 */
export type RecordCountTarget =
  | {
      /** The kind of thing's name as the configuration writes it. */
      readonly table: string
      /** Its number in the configuration, which tells a name changed since the app last ran. */
      readonly tableId?: number | undefined
      /** The detail's stored name, to count only the records holding a value in it. */
      readonly column?: string | undefined
      /** Details (stored names) and the value each must equal, compared as text. */
      readonly where?:
        ReadonlyArray<{ readonly column: string; readonly value: string }> | undefined
      /** With `column`: leave out the records holding blank text alone in it. */
      readonly written?: true | undefined
      /** Count every record, past {@link COUNT_CEILING} too. */
      readonly exact?: true | undefined
      /** With `column`: count only the records sharing their value with another one. */
      readonly duplicates?: true | undefined
      /** With `column`: count only the records whose value a change of it loses or empties. */
      readonly changing?: ChangedValues | undefined
      /** Count the deleted records that can still be restored too. */
      readonly trashed?: true | undefined
    }
  | {
      /** An email address: the accounts of the app signing in with it, letter case ignored. */
      readonly account: string
    }

/** A target counting the records of a kind of thing. */
type RecordsTarget = Extract<RecordCountTarget, { readonly table: string }>

/** How many, or `null` when it could not be counted. */
export type RecordCount = number | null

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/

/** The most records a count reads; past it the number is unknown. */
export const COUNT_CEILING = 10_000

/** A counted number, or unknown past the ceiling. */
export const withinCeiling = (counted: number): RecordCount =>
  counted > COUNT_CEILING ? null : counted

const numberOf = (rows: readonly unknown[]): number => {
  const first = rows[0] as Readonly<Record<string, unknown>> | undefined
  return Number(first?.['n'] ?? 0)
}

/** The number a target gets: past the ceiling, only one that asks for the exact number. */
const numberFor = ({ exact }: RecordsTarget, counted: number): RecordCount =>
  exact === true ? counted : withinCeiling(counted)

const whereOf = (conditions: readonly string[]): string =>
  conditions.length === 0 ? '' : ` WHERE ${conditions.join(' AND ')}`

/** The statement counting every record, its identifiers quoted. */
const exactCountStatement = (table: string, conditions: readonly string[]): string =>
  `SELECT count(*) AS n FROM ${quoteSqlIdentifier(table)}${whereOf(conditions)}`

/** The statement counting at most one record past the ceiling, its identifiers quoted. */
export const boundedCountStatement = (table: string, conditions: readonly string[]): string => {
  const where = whereOf(conditions)
  return `SELECT count(*) AS n FROM (SELECT 1 FROM ${quoteSqlIdentifier(table)}${where} LIMIT ${COUNT_CEILING + 1}) AS bounded`
}

/** The columns of `table`, or none when the table does not exist. */
const columnsOf = async (tx: TransactionLike, table: string): Promise<readonly string[]> => {
  const rows =
    tx.dialect === 'postgres'
      ? await tx.unsafe(
          'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1',
          [table]
        )
      : await tx.unsafe('SELECT name FROM pragma_table_info(?)', [table])
  return rows.map((row) => String((row as Readonly<Record<string, unknown>>)['name']))
}

/** The accounts signing in with `email`; none when the app keeps no accounts. */
const countAccounts = async (tx: TransactionLike, email: string): Promise<RecordCount> => {
  const postgres = tx.dialect === 'postgres'
  const listed = postgres
    ? await tx.unsafe(
        "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'auth' AND table_name = 'user'"
      )
    : await tx.unsafe("SELECT name FROM pragma_table_info('auth_user')")
  if (listed.length === 0) return 0
  const rows = await tx.unsafe(
    postgres
      ? 'SELECT count(*) AS n FROM auth."user" WHERE lower(email) = $1'
      : 'SELECT count(*) AS n FROM auth_user WHERE lower(email) = ?',
    [email.toLowerCase()]
  )
  return numberOf(rows)
}

/** `"column" = $n` (or `?`), its value bound, for each condition. */
const equalsConditions = (
  tx: TransactionLike,
  where: ReadonlyArray<{ readonly column: string; readonly value: string }>
): readonly string[] =>
  where.map(
    (condition, index) =>
      `CAST(${quoteSqlIdentifier(condition.column)} AS TEXT) = ${tx.dialect === 'postgres' ? `$${String(index + 1)}` : '?'}`
  )

/** The records whose `column` value another live record of `table` also holds; identifiers quoted. */
const sharedValueCondition = (table: string, column: string, live: readonly string[]): string => {
  const quoted = quoteSqlIdentifier(column)
  const where = [...live, `${quoted} IS NOT NULL`].join(' AND ')
  return `${quoted} IN (SELECT ${quoted} FROM ${quoteSqlIdentifier(table)} WHERE ${where} GROUP BY ${quoted} HAVING count(*) > 1)`
}

/** What a target's `column` adds: a value held, and shared with another record when asked. */
const columnConditions = (
  table: string,
  target: RecordsTarget,
  live: readonly string[],
  dialect: TransactionLike['dialect']
): readonly string[] => {
  if (target.column === undefined) return []
  const held =
    target.written === true
      ? writtenCondition(dialect, target.column)
      : `${quoteSqlIdentifier(target.column)} IS NOT NULL`
  return target.duplicates === true
    ? [held, sharedValueCondition(table, target.column, live)]
    : [held]
}

/** The type `column` has in the database, as its catalog names it. */
const liveTypeOf = async (tx: TransactionLike, table: string, column: string): Promise<string> => {
  if (tx.dialect === 'sqlite') return ''
  const rows = await tx.unsafe(
    'SELECT data_type AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2',
    [table, column]
  )
  return String((rows[0] as Readonly<Record<string, unknown>> | undefined)?.['name'] ?? '')
}

/** The records whose value in `column` the change does this to, among those `live` keeps. */
const countChanging = async (
  tx: TransactionLike,
  table: string,
  { column, changing }: { readonly column: string; readonly changing: ChangedValues },
  live: readonly string[]
): Promise<number> => {
  const { before, after, that } = changing
  const change = valueChangeOf(before, after)
  if (change === undefined) return 0
  const liveType = await liveTypeOf(tx, table, column)
  const held = heldValuesOf(
    await tx.unsafe(
      heldValuesStatement({ dialect: tx.dialect, relation: table, column, liveType, only: live })
    )
  )
  return held
    .filter((value) => hasEffect(change.outcomeOf(value.held), that))
    .reduce((sum, value) => sum + value.rows, 0)
}

/** The records of a kind of thing, once its columns are known. */
const countRecords = async (
  tx: TransactionLike,
  table: string,
  columns: readonly string[],
  target: RecordsTarget
): Promise<RecordCount> => {
  const where = target.where ?? []
  if (target.column !== undefined && !columns.includes(target.column)) return null
  if (where.some((condition) => !columns.includes(condition.column))) return null
  const live =
    columns.includes('deleted_at') && target.trashed !== true ? ['deleted_at IS NULL'] : []
  const { column, changing } = target
  if (column !== undefined && changing !== undefined)
    return numberFor(target, await countChanging(tx, table, { column, changing }, live))
  const conditions = [
    ...live,
    ...columnConditions(table, target, live, tx.dialect),
    ...equalsConditions(tx, where),
  ]
  const statement = target.exact === true ? exactCountStatement : boundedCountStatement
  return numberFor(
    target,
    numberOf(
      await tx.unsafe(
        statement(table, conditions),
        where.map((condition) => condition.value)
      )
    )
  )
}

/** The number and the name of each kind of thing the app had when its database was last brought forward. */
const recordedTables = async (
  tx: TransactionLike
): Promise<ReadonlyArray<{ readonly id?: unknown; readonly name?: unknown }>> => {
  const [found] = await tx.unsafe(systemObjectExistsSql(tx.dialect, 'schema_checksum'))
  if (!(found as { readonly exists?: unknown } | undefined)?.exists) return []
  const [row] = await tx.unsafe(
    `SELECT schema FROM ${qualifiedSystemTable(tx.dialect, 'schema_checksum')} WHERE id = 'singleton'`
  )
  const kept = (row as { readonly schema?: unknown } | undefined)?.schema
  const schema: unknown = typeof kept === 'string' ? JSON.parse(kept) : kept
  const tables = (schema as { readonly tables?: unknown } | null | undefined)?.tables
  return Array.isArray(tables) ? tables : []
}

/** How many records a kind of thing with no table under its name holds: none, or unknown once renamed. */
const countWithoutTable = async (
  tx: TransactionLike,
  { tableId }: RecordsTarget
): Promise<RecordCount> =>
  tableId !== undefined && (await recordedTables(tx)).some(({ id }) => id === tableId) ? null : 0

const countOne = async (tx: TransactionLike, target: RecordCountTarget): Promise<RecordCount> => {
  if ('account' in target) return countAccounts(tx, target.account)
  const table = sanitizeTableName(target.table)
  if (!IDENTIFIER.test(table)) return null
  const columns = await columnsOf(tx, table)
  return columns.length === 0
    ? countWithoutTable(tx, target)
    : countRecords(tx, table, columns, target)
}

/** One target's count, `null` when the read failed, the kind of failure logged. */
const countOrUnknown = async (
  tx: TransactionLike,
  target: RecordCountTarget
): Promise<RecordCount> =>
  countOne(tx, target).catch((error: unknown) => {
    logWarning('Records could not be counted; they are an unknown number', {
      error: kindOfFailure(error),
    })
    return null
  })

/** Every target's count, one after the other on the one connection; never rejects. */
const countAll = async (
  tx: TransactionLike,
  targets: readonly RecordCountTarget[]
): Promise<readonly RecordCount[]> =>
  targets.reduce<Promise<readonly RecordCount[]>>(
    async (counted, target) => [...(await counted), await countOrUnknown(tx, target)],
    Promise.resolve([])
  )

/**
 * The count of each target in the database `config` names, in order: a
 * number, or `null` where it could not be counted.
 */
export const countLiveRecords = (
  config: DatabaseDialectConfig,
  targets: readonly RecordCountTarget[]
): Effect.Effect<readonly RecordCount[]> => {
  if (targets.length === 0) return Effect.succeed([])
  if (hasNoFileYet(config)) return Effect.succeed(targets.map(() => 0))
  return readLiveDatabase<readonly RecordCount[]>(config, async (tx) => countAll(tx, targets), {
    unread: targets.map(() => null),
    failure: 'The database could not be opened to count records',
  })
}
