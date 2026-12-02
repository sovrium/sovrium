/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a `frozen` carrier a destructive drop reaches.
 *
 * A frozen carrier (a signing request's table) is never moved by a rename, so
 * a row keeps the name its table had when the row was written. A drop
 * therefore reaches the rows stored under ANY name the dropped table has had:
 * each stored name is read through the recorded snapshots
 * (`table-name-history-service.ts`), in the snapshot in force when its row was
 * written, and a row is reached when that reading names a dropped table. The
 * newest snapshot is the config being migrated from, which still declares the
 * dropped tables. A name a later, different table took is read as that table,
 * so its rows are left alone.
 */

import { Effect } from 'effect'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import {
  epochMsOf,
  historyOfSnapshots,
  snapshotsOf,
  tableNameHistorySql,
} from '../table-name-history-queries'
import type { BoundStatement } from './table-activity-entries'
import type { TableNameHistory } from '@/domain/models/app/tables/table-name-history-service'

type Row = Readonly<Record<string, unknown>>

/** `$1, $2, ...` for `count` bound values. */
const placeholders = (count: number): string =>
  Array.from({ length: count }, (_, index) => `$${index + 1}`).join(', ')

/** The rows among `rows` (`id`, `table_name`, `created_at`) whose table `history` reads as one of `dropped`. */
export const rowsOfDroppedTables = (
  history: TableNameHistory,
  rows: readonly Row[],
  dropped: ReadonlySet<string>
): readonly string[] =>
  rows
    .filter((row) =>
      dropped.has(
        history.currentNameOf(String(row['table_name']), epochMsOf(row['created_at'])) ?? ''
      )
    )
    .map((row) => String(row['id']))

/** Every name a row may hold for one of `dropped`, as `history` reads them. */
export const storedNamesOfDropped = (
  history: TableNameHistory,
  dropped: ReadonlySet<string>
): readonly string[] => [...new Set([...dropped].flatMap((name) => history.storedNamesOf(name)))]

/** The configured names of the tables a recorded schema declared. */
export const schemaTableNames = (schema: { readonly tables: readonly object[] } | undefined) =>
  (schema?.tables ?? []).flatMap((table) => {
    const { name } = table as { readonly name?: unknown }
    return typeof name === 'string' ? [name] : []
  })

/**
 * The statement letting go, at the next retention pass, the rows of `relation`
 * without a retention yet whose stored table name (`column`) denotes one of
 * `dropped` (configured names): `keep_until` set to `now`, the database's
 * clock expression. Read in the migration's transaction.
 */
export const frozenRetainOn = (
  tx: TransactionLike,
  target: {
    readonly relation: string
    readonly column: string
    readonly dropped: ReadonlySet<string>
    readonly now: string
  }
): Effect.Effect<readonly BoundStatement[], SQLExecutionError> =>
  Effect.gen(function* () {
    const { relation, column, dropped, now } = target
    if (dropped.size === 0) return []
    const statements = tableNameHistorySql(tx.dialect)
    const history = historyOfSnapshots(
      snapshotsOf(
        (yield* executeSQL(tx, statements.versions)) as readonly Row[],
        (yield* executeSQL(tx, statements.tables)) as readonly Row[]
      )
    )
    const names = storedNamesOfDropped(history, dropped)
    const rows = (yield* executeSQL(
      tx,
      `SELECT id, ${column} AS table_name, created_at FROM ${relation}
        WHERE keep_until IS NULL AND ${column} IN (${placeholders(names.length)})`,
      names
    )) as readonly Row[]
    const ids = rowsOfDroppedTables(history, rows, dropped)
    return ids.length === 0
      ? []
      : [
          {
            sql: `UPDATE ${relation} SET keep_until = ${now} WHERE keep_until IS NULL AND id IN (${placeholders(ids.length)})`,
            params: ids,
          },
        ]
  })
