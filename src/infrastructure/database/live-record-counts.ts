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
 * link kept in a junction table). Zero means nothing exists to count: no
 * SQLite file yet, no table yet.
 *
 * Each count stops at {@link COUNT_CEILING} records: past it the number is
 * unknown (`null`), the contract carrying a count or nothing. On PostgreSQL the
 * counts run in one read-only transaction whose statements stop after three
 * seconds, on a connection that gives up after five; a stop answers `null`.
 *
 * The table is named as the engine stores it (`sanitizeTableName`), and a
 * column is used only once the database lists it for that table: both reach
 * the SQL as validated, quoted identifiers; values are bound. A failure is
 * logged by its kind alone, never the driver's words.
 */

import { existsSync } from 'node:fs'
import { SQL } from 'bun'
import { Cause, Data, Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { logWarning } from '@/infrastructure/logging/logger'
import { withReadOnlyTx } from './schema/schema-dry-run'
import { postgresClientOptions } from './sql/postgres-client-options'
import { postgresTransactionLike, type TransactionLike } from './sql/sql-execution'
import { listMemberCondition } from './table-queries/server-operator-fragment'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/**
 * What to count: the live records of a kind of thing (or those in its trash),
 * those holding a value in one detail, those whose details equal the values
 * given, or those whose list holds one of them; or the accounts of the app
 * signing in with one email address.
 */
export type RecordCountTarget =
  | {
      /** The kind of thing's name as the configuration writes it. */
      readonly table: string
      /** The detail's stored name, to count only the records holding a value in it. */
      readonly column?: string | undefined
      /** Details (stored names) and the value each must equal, compared as text. */
      readonly where?:
        ReadonlyArray<{ readonly column: string; readonly value: string }> | undefined
      /** A detail holding several values, and those of which each record must hold one at least, letter case kept. */
      readonly holdsAny?:
        { readonly column: string; readonly values: readonly string[] } | undefined
      /** With `column`: count only the records sharing their value with another one. */
      readonly duplicates?: true | undefined
      /** Count the records in the trash instead of the live ones; none when the table keeps no trash. */
      readonly trashed?: true | undefined
    }
  | {
      /** An email address: the accounts of the app signing in with it, letter case ignored. */
      readonly account: string
    }

/** How many, or `null` when it could not be counted. */
export type RecordCount = number | null

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/

/** The most records a count reads; past it the number is unknown. */
export const COUNT_CEILING = 10_000

/** How long one PostgreSQL statement may run, and how long a connection may take. */
const STATEMENT_TIMEOUT_MS = 3000
const CONNECT_TIMEOUT_SECONDS = 5

/** A counted number, or unknown past the ceiling. */
export const withinCeiling = (counted: number): RecordCount =>
  counted > COUNT_CEILING ? null : counted

const numberOf = (rows: readonly unknown[]): number => {
  const first = rows[0] as Readonly<Record<string, unknown>> | undefined
  return Number(first?.['n'] ?? 0)
}

/** The statement counting at most one record past the ceiling, its identifiers quoted. */
export const boundedCountStatement = (table: string, conditions: readonly string[]): string => {
  const where = conditions.length === 0 ? '' : ` WHERE ${conditions.join(' AND ')}`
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

type TableTarget = Extract<RecordCountTarget, { readonly table: string }>

/** Every detail a target names: each must be a column of its table. */
const columnsNamed = ({ column, where = [], holdsAny }: TableTarget): readonly string[] => [
  ...(column === undefined ? [] : [column]),
  ...where.map((condition) => condition.column),
  ...(holdsAny === undefined ? [] : [holdsAny.column]),
]

/**
 * The conditions comparing a value, each bound: a detail equal to it, then a
 * list holding one of several. `values` are in the order of the placeholders.
 */
const boundConditions = (
  tx: TransactionLike,
  { where = [], holdsAny }: TableTarget
): { readonly conditions: readonly string[]; readonly values: readonly string[] } => {
  const placeholder = (index: number): string =>
    tx.dialect === 'postgres' ? `$${String(index + 1)}` : '?'
  const equal = where.map(
    (condition, index) =>
      `CAST(${quoteSqlIdentifier(condition.column)} AS TEXT) = ${placeholder(index)}`
  )
  const values = where.map((condition) => condition.value)
  if (holdsAny === undefined) return { conditions: equal, values }
  const list = quoteSqlIdentifier(holdsAny.column)
  const held = holdsAny.values.map((_, index) =>
    listMemberCondition(tx.dialect, list, placeholder(where.length + index))
  )
  return {
    conditions: [...equal, `(${held.join(' OR ')})`],
    values: [...values, ...holdsAny.values],
  }
}

/** The records whose `column` value another live record of `table` also holds; identifiers quoted. */
const sharedValueCondition = (table: string, column: string, live: readonly string[]): string => {
  const quoted = quoteSqlIdentifier(column)
  const where = [...live, `${quoted} IS NOT NULL`].join(' AND ')
  return `${quoted} IN (SELECT ${quoted} FROM ${quoteSqlIdentifier(table)} WHERE ${where} GROUP BY ${quoted} HAVING count(*) > 1)`
}

/** What a target's `column` adds: a value held, and shared with another record when asked. */
const columnConditions = (
  table: string,
  target: TableTarget,
  live: readonly string[]
): readonly string[] => {
  if (target.column === undefined) return []
  const held = `${quoteSqlIdentifier(target.column)} IS NOT NULL`
  return target.duplicates === true
    ? [held, sharedValueCondition(table, target.column, live)]
    : [held]
}

/** Live records alone, or those in the trash alone; `undefined` for the trash of a table keeping none. */
const keptConditions = (
  columns: readonly string[],
  trashed: boolean
): readonly string[] | undefined => {
  if (!columns.includes('deleted_at')) return trashed ? undefined : []
  return [trashed ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL']
}

const countOne = async (tx: TransactionLike, target: RecordCountTarget): Promise<RecordCount> => {
  if ('account' in target) return countAccounts(tx, target.account)
  const table = sanitizeTableName(target.table)
  if (!IDENTIFIER.test(table)) return null
  const columns = await columnsOf(tx, table)
  if (columns.length === 0) return 0
  if (columnsNamed(target).some((column) => !columns.includes(column))) return null
  const kept = keptConditions(columns, target.trashed === true)
  if (kept === undefined) return 0
  const bound = boundConditions(tx, target)
  const conditions = [...kept, ...columnConditions(table, target, kept), ...bound.conditions]
  return withinCeiling(
    numberOf(await tx.unsafe(boundedCountStatement(table, conditions), bound.values))
  )
}

/** The database could not be opened or read for the counts. */
class RecordsDatabaseUnread extends Data.TaggedError('RecordsDatabaseUnread')<{
  readonly cause: unknown
}> {}

/** What kind of failure this is, by its tag or its class: never the driver's words. */
export const kindOfFailure = (failure: unknown): string => {
  if (typeof failure !== 'object' || failure === null) return typeof failure
  const tagged = failure as { readonly _tag?: unknown; readonly cause?: unknown }
  if (typeof tagged._tag !== 'string') return failure.constructor.name
  return tagged.cause === undefined ? tagged._tag : `${tagged._tag}: ${kindOfFailure(tagged.cause)}`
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
 * The counts on PostgreSQL: one connection, bounded in time, and one
 * read-only transaction whose statements stop after a few seconds.
 */
const countOnPostgres = (url: string, targets: readonly RecordCountTarget[]) =>
  Effect.acquireUseRelease(
    Effect.sync(
      () =>
        new SQL({
          ...postgresClientOptions(url, { max: 1 }),
          connectionTimeout: CONNECT_TIMEOUT_SECONDS,
        })
    ),
    (client) =>
      Effect.tryPromise({
        try: async () =>
          client.begin('read only', async (session) => {
            await session.unsafe(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`)
            return countAll(postgresTransactionLike(session), targets)
          }),
        catch: (cause) => new RecordsDatabaseUnread({ cause }),
      }),
    // effect-promise: total -- `SQL.close()` resolves once the pool is drained and has no rejection path; as the release arm it must stay infallible.
    (client) => Effect.promise(() => client.close())
  )

/** The counts on SQLite, through the engine's read-only reader. */
const countOnSqlite = (config: DatabaseDialectConfig, targets: readonly RecordCountTarget[]) =>
  withReadOnlyTx(config, (tx) =>
    // effect-promise: total -- every count answers null on its own failure, so `countAll` never rejects.
    Effect.promise(() => countAll(tx, targets))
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
  if (config.dialect === 'sqlite' && config.path !== ':memory:' && !existsSync(config.path))
    return Effect.succeed(targets.map(() => 0))
  const counted: Effect.Effect<readonly RecordCount[], RecordsDatabaseUnread> =
    config.dialect === 'postgres'
      ? countOnPostgres(config.databaseUrl, targets)
      : countOnSqlite(config, targets)
  return counted.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logWarning('The database could not be opened to count records', {
          error: kindOfFailure(Cause.squash(cause)),
        })
      })
    ),
    // effect-swallow: logged above; a database that cannot be opened counts nothing: unknown.
    Effect.catchCause(() => Effect.succeed(targets.map((): RecordCount => null)))
  )
}
