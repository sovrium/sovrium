/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The names an app's database holds, read before something is added to the app
 * (`added-identity-service.ts`): its tables and views, the columns each table
 * stores, and every name and number a table was ever recorded under. Read through the same
 * read-only reader as the record counts (`live-database-read.ts`), which never
 * creates a database nor writes, on SQLite and PostgreSQL.
 *
 * It never fails: a database nothing has created yet answers `none`, and one
 * that cannot be opened, read or reached in time answers `unread`, the kind of
 * failure logged. An in-memory database starts new each time: `none` too.
 */

import { Effect } from 'effect'
import { logWarning } from '@/infrastructure/logging/logger'
import { hasNoFileYet, kindOfFailure, readLiveDatabase } from './live-database-read'
import { qualifiedSystemTable } from './sql/dialect-ddl'
import { tableNameHistorySql } from './table-name-history-queries'
import type { TransactionLike } from './sql/sql-execution'
import type { RecordedTable, StoredNames } from '@/domain/models/app/tables/added-identity-service'
import type {
  DatabaseDialect,
  DatabaseDialectConfig,
} from '@/domain/models/process-env/database/database-dialect'

type Row = Readonly<Record<string, unknown>>

/**
 * Each table and view of the app, once per column a table stores; a view has
 * no column of its own. SQLite's `table_xinfo` lists the generated columns too.
 */
const RELATIONS: Readonly<Record<DatabaseDialect, string>> = {
  sqlite: `SELECT m.name AS relation, c.name AS column_name
    FROM sqlite_master AS m JOIN pragma_table_xinfo(m.name) AS c WHERE m.type = 'table'
    UNION ALL SELECT name, NULL FROM sqlite_master WHERE type = 'view'`,
  postgres: `SELECT c.relname AS relation, CASE WHEN c.relkind IN ('r', 'p') THEN a.attname END AS column_name
    FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
    LEFT JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`,
}

const rowsOf = async (tx: TransactionLike, statement: string): Promise<readonly Row[]> =>
  (await tx.unsafe(statement)) as readonly Row[]

/** Whether the database holds the engine's own table `name`. */
export const holdsSystemTable = async (tx: TransactionLike, name: string): Promise<boolean> => {
  const table = qualifiedSystemTable(tx.dialect, name)
  const found = await tx.unsafe(
    tx.dialect === 'postgres'
      ? 'SELECT 1 AS found WHERE to_regclass($1) IS NOT NULL'
      : "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?",
    [table]
  )
  return found.length > 0
}

/** Each name and number a migration recorded a table under, once. */
const recordedOf = (rows: readonly Row[]): readonly RecordedTable[] => [
  ...new Map(
    rows.flatMap((row) => {
      const [name, number] = [row['table_name'], row['table_id']]
      if (typeof name !== 'string') return []
      const table =
        typeof number === 'number' || typeof number === 'string' ? String(number) : undefined
      return [[`${table ?? ''} ${name}`, { name, number: table }] as const]
    })
  ).values(),
]

const namesHeld = async (tx: TransactionLike): Promise<StoredNames> => {
  const held = await rowsOf(tx, RELATIONS[tx.dialect])
  const recorded = (await holdsSystemTable(tx, 'migration_history'))
    ? await rowsOf(tx, tableNameHistorySql(tx.dialect).tables)
    : []
  const byRelation = Map.groupBy(held, (row) => String(row['relation']).toLowerCase())
  return {
    kind: 'read',
    relations: new Map(
      [...byRelation].map(([relation, rows]) => [
        relation,
        rows.flatMap((row) => (typeof row['column_name'] === 'string' ? [row['column_name']] : [])),
      ])
    ),
    recordedTables: recordedOf(recorded),
  }
}

const NOT_READ = 'The database could not be read for the names it holds'

/** The names the database `config` names holds. */
export const readStoredNames = (config: DatabaseDialectConfig): Effect.Effect<StoredNames> =>
  hasNoFileYet(config) || (config.dialect === 'sqlite' && config.path === ':memory:')
    ? Effect.succeed({ kind: 'none' })
    : readLiveDatabase<StoredNames>(
        config,
        async (tx) =>
          namesHeld(tx).catch((error: unknown): StoredNames => {
            logWarning(NOT_READ, { error: kindOfFailure(error) })
            return { kind: 'unread' }
          }),
        { unread: { kind: 'unread' }, failure: NOT_READ }
      )
