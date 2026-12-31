/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The tables as an app's database last took them: the decoded tables the
 * migrations compare the next configuration with, read through the same
 * read-only reader as the record counts (`live-database-read.ts`), which never
 * creates a database nor writes, on SQLite and PostgreSQL.
 *
 * It never fails: a database no app has started on yet answers `none`, and one
 * that cannot be opened, read or reached in time answers `unread`, the kind of
 * failure logged. An entry the stored tables hold empty is left out.
 */

import { Effect } from 'effect'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { logWarning } from '@/infrastructure/logging/logger'
import { hasNoFileYet, kindOfFailure, readLiveDatabase } from './live-database-read'
import { holdsSystemTable } from './live-stored-names'
import { qualifiedSystemTable } from './sql/dialect-ddl'
import type { TransactionLike } from './sql/sql-execution'
import type { App } from '@/domain/models/app'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

type Tables = NonNullable<App['tables']>

/** What a database answers when asked for the tables it last took. */
export type TakenTables =
  | { readonly kind: 'none' }
  | { readonly kind: 'unread' }
  | { readonly kind: 'read'; readonly tables: Tables; readonly mark?: string | undefined }

const CHECKSUM_TABLE = 'schema_checksum'
const HISTORY_TABLE = 'migration_history'

/** The entries of a stored list, an empty one left out. */
const entriesOf = <A>(list: readonly A[] | undefined): readonly A[] =>
  Array.isArray(list) ? list.filter((entry): boolean => isRecord(entry)) : []

/** The tables of a stored schema: an object on PostgreSQL, its text on SQLite. */
const tablesOf = (stored: unknown): TakenTables => {
  const schema = typeof stored === 'string' ? parseJsonText(stored) : stored
  if (!isRecord(schema)) return { kind: 'unread' }
  // What this very engine decoded and recorded, never a hand-written document.
  const { tables } = schema as { readonly tables?: Tables }
  return {
    kind: 'read',
    tables: entriesOf(tables).map((table) => ({ ...table, fields: entriesOf(table.fields) })),
  }
}

/**
 * The last migration recorded, told apart from every other one, of another
 * database too: two reads that answer the same had no migration in between.
 */
const lastMigration = async (tx: TransactionLike): Promise<string | undefined> => {
  if (!(await holdsSystemTable(tx, HISTORY_TABLE))) return undefined
  const [row] = await tx.unsafe(
    `SELECT version, CAST(applied_at AS TEXT) AS applied_at
       FROM ${qualifiedSystemTable(tx.dialect, HISTORY_TABLE)} ORDER BY version DESC LIMIT 1`
  )
  return isRecord(row) ? `${String(row['version'])} ${String(row['applied_at'])}` : undefined
}

const lastTaken = async (tx: TransactionLike): Promise<TakenTables> => {
  if (!(await holdsSystemTable(tx, CHECKSUM_TABLE))) return { kind: 'none' }
  const [row] = await tx.unsafe(
    `SELECT schema FROM ${qualifiedSystemTable(tx.dialect, CHECKSUM_TABLE)} WHERE id = 'singleton'`
  )
  if (!isRecord(row)) return { kind: 'none' }
  const taken = tablesOf(row['schema'])
  return taken.kind === 'read' ? { ...taken, mark: await lastMigration(tx) } : taken
}

const NOT_READ = 'The database could not be read for the tables it last took'

/** The tables the database `config` names last took. */
export const readTakenTables = (config: DatabaseDialectConfig): Effect.Effect<TakenTables> =>
  hasNoFileYet(config) || (config.dialect === 'sqlite' && config.path === ':memory:')
    ? Effect.succeed({ kind: 'none' })
    : readLiveDatabase<TakenTables>(
        config,
        async (tx) =>
          lastTaken(tx).catch((error: unknown): TakenTables => {
            logWarning(NOT_READ, { error: kindOfFailure(error) })
            return { kind: 'unread' }
          }),
        { unread: { kind: 'unread' }, failure: NOT_READ }
      )
