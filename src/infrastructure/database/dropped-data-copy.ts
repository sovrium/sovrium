/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The copy of the values a change is about to drop, and putting them back.
 *
 * A write the person agreed would lose data (a detail removed from a kind of
 * thing) is paired with a copy of that detail's values, taken before the
 * running app applies the change; undoing that write brings the detail back
 * with its values, not as an empty column. Each value is kept by its record's
 * id and put back only where the record still exists and the detail holds
 * nothing, so an undo never overwrites a value entered since.
 *
 * Read on the engine's read-only adapter; put back in one transaction, each
 * value bound, every name a validated, quoted identifier. A database that
 * cannot be read answers no copy, and one that cannot be written restores
 * nothing: both are logged by their kind alone, never the driver's words.
 */

import { SQL } from 'bun'
import { Cause, Data, Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { logWarning } from '@/infrastructure/logging/logger'
import { kindOfFailure } from './live-record-counts'
import { withReadOnlyTx } from './schema/schema-dry-run'
import { openSqliteDdlDatabase, runSqliteSchemaTransaction } from './sql/dialect-ddl'
import { postgresClientOptions } from './sql/postgres-client-options'
import { postgresTransactionLike, type TransactionLike } from './sql/sql-execution'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/** The details a change drops from one kind of thing, by their stored names. */
export interface DroppedColumns {
  readonly table: string
  readonly columns: readonly string[]
}

/** The values of those details, each by its record's id. */
export interface DroppedDataCopy {
  readonly table: string
  readonly columns: readonly string[]
  readonly rows: ReadonlyArray<{
    readonly id: string | number
    readonly values: Readonly<Record<string, unknown>>
  }>
}

/** The most records a copy keeps per kind of thing. */
export const COPY_CEILING = 100_000

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/

/** A value as JSON keeps it: a date as its ISO text, bytes as nothing. */
const keepable = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString()
  if (value instanceof Uint8Array) return null
  return typeof value === 'bigint' ? value.toString() : value
}

/** The columns of `table` the database lists, or none when it does not exist. */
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

/** One kind of thing's copy: its id and the dropped details it still holds a value in. */
const copyOne = async (
  tx: TransactionLike,
  target: DroppedColumns
): Promise<DroppedDataCopy | undefined> => {
  const table = sanitizeTableName(target.table)
  if (!IDENTIFIER.test(table)) return undefined
  const present = await columnsOf(tx, table)
  const columns = target.columns.filter(
    (column) => IDENTIFIER.test(column) && present.includes(column)
  )
  if (columns.length === 0 || !present.includes('id')) return undefined
  const filled = columns.map((column) => `${quoteSqlIdentifier(column)} IS NOT NULL`).join(' OR ')
  const rows = await tx.unsafe(
    `SELECT ${['id', ...columns].map(quoteSqlIdentifier).join(', ')} FROM ${quoteSqlIdentifier(table)} WHERE ${filled} LIMIT ${COPY_CEILING}`
  )
  return {
    table,
    columns,
    rows: rows.map((row) => {
      const record = row as Readonly<Record<string, unknown>>
      return {
        id: keepable(record['id']) as string | number,
        values: Object.fromEntries(columns.map((column) => [column, keepable(record[column])])),
      }
    }),
  }
}

const copyAll = async (
  tx: TransactionLike,
  targets: readonly DroppedColumns[]
): Promise<readonly DroppedDataCopy[]> =>
  targets.reduce<Promise<readonly DroppedDataCopy[]>>(async (copied, target) => {
    const copy = await copyOne(tx, target)
    return copy === undefined ? copied : [...(await copied), copy]
  }, Promise.resolve([]))

/** The database could not be read for the copy, or written for the restore. */
class DroppedDataUnreachable extends Data.TaggedError('DroppedDataUnreachable')<{
  readonly cause: unknown
}> {}

const onPostgres = <A>(
  url: string,
  mode: 'read only' | 'read write',
  work: (tx: TransactionLike) => Promise<A>
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => new SQL({ ...postgresClientOptions(url, { max: 1 }), connectionTimeout: 5 })),
    (client) =>
      Effect.tryPromise({
        try: async () =>
          client.begin(mode, async (session) => work(postgresTransactionLike(session))),
        catch: (cause) => new DroppedDataUnreachable({ cause }),
      }),
    // effect-promise: total -- `SQL.close()` resolves once the pool is drained and has no rejection path; as the release arm it must stay infallible.
    (client) => Effect.promise(() => client.close())
  )

/**
 * The values `targets` would drop, read from the database `config` names
 * before the change; none for a kind of thing or detail it does not hold.
 */
export const copyDroppedData = (
  config: DatabaseDialectConfig,
  targets: readonly DroppedColumns[]
): Effect.Effect<readonly DroppedDataCopy[]> => {
  if (targets.length === 0) return Effect.succeed([])
  const read: Effect.Effect<readonly DroppedDataCopy[], unknown> =
    config.dialect === 'postgres'
      ? onPostgres(config.databaseUrl, 'read only', (tx) => copyAll(tx, targets))
      : withReadOnlyTx(config, (tx) =>
          // effect-promise: total -- a copy that cannot be read is logged and answers none.
          Effect.promise(() =>
            copyAll(tx, targets).catch((error: unknown) => {
              logWarning('The values a change drops could not be copied', {
                error: kindOfFailure(error),
              })
              return []
            })
          )
        )
  return read.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logWarning('The values a change drops could not be copied; undo brings back no values', {
          error: kindOfFailure(Cause.squash(cause)),
        })
      )
    ),
    // effect-swallow: logged above; no copy means an undo brings the detail back empty, as before.
    Effect.catchCause(() => Effect.succeed([]))
  )
}

/** `UPDATE` one record's dropped details where they are empty, each value bound. */
const restoreRow = async (
  tx: TransactionLike,
  copy: DroppedDataCopy,
  row: DroppedDataCopy['rows'][number]
): Promise<number> => {
  const columns = copy.columns.filter(
    (column) => row.values[column] !== null && row.values[column] !== undefined
  )
  if (columns.length === 0) return 0
  const sets = columns
    .map((column, index) => {
      const quoted = quoteSqlIdentifier(column)
      return `${quoted} = COALESCE(${quoted}, $${String(index + 1)})`
    })
    .join(', ')
  await tx.unsafe(
    `UPDATE ${quoteSqlIdentifier(copy.table)} SET ${sets} WHERE id = $${String(columns.length + 1)}`,
    [...columns.map((column) => row.values[column]), row.id]
  )
  return 1
}

/** Every copy put back, one statement after the other on the one transaction. */
const restoreAll = async (
  tx: TransactionLike,
  copies: readonly DroppedDataCopy[]
): Promise<number> =>
  copies
    .flatMap((copy) => copy.rows.map((row) => [copy, row] as const))
    .reduce<Promise<number>>(
      async (restored, [copy, row]) => (await restored) + (await restoreRow(tx, copy, row)),
      Promise.resolve(0)
    )

/** The copies on SQLite, in one transaction on the app's own file. */
const restoreOnSqlite = (path: string, copies: readonly DroppedDataCopy[]) =>
  Effect.acquireUseRelease(
    Effect.sync(() => openSqliteDdlDatabase(path)),
    (client) =>
      Effect.tryPromise({
        try: async () => {
          const restored = { count: 0 }
          await runSqliteSchemaTransaction(client, async (tx) => {
            restored.count = await restoreAll(tx, copies)
          })
          return restored.count
        },
        catch: (cause) => new DroppedDataUnreachable({ cause }),
      }),
    (client) => Effect.sync(() => client.close())
  )

/**
 * Put back the values `copies` hold, in the database `config` names, once the
 * details exist again: each where its record exists and the detail is empty,
 * so a value entered since is never overwritten. Answers how many records got
 * values back; none when the database could not be written.
 */
export const restoreDroppedData = (
  config: DatabaseDialectConfig,
  copies: readonly DroppedDataCopy[]
): Effect.Effect<number> => {
  const valid = copies.filter(
    (copy) => IDENTIFIER.test(copy.table) && copy.columns.every((column) => IDENTIFIER.test(column))
  )
  if (valid.length === 0) return Effect.succeed(0)
  const written: Effect.Effect<number, DroppedDataUnreachable> =
    config.dialect === 'postgres'
      ? onPostgres(config.databaseUrl, 'read write', (tx) => restoreAll(tx, valid))
      : restoreOnSqlite(config.path, valid)
  return written.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logWarning('The values an undo brings back could not be written', {
          error: kindOfFailure(Cause.squash(cause)),
        })
      )
    ),
    // effect-swallow: logged above; the configuration is back, the values stay in the copy.
    Effect.catchCause(() => Effect.succeed(0))
  )
}
