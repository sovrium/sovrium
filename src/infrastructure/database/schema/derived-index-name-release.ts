/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A derived index under the name a table of the app now takes, released before
 * the tables are migrated, on both engines.
 *
 * An index and a table share one namespace (a SQLite database, a PostgreSQL
 * schema), and an app may name a table `sovrium_…`. The derivation never gives
 * an index a name a table of the app takes (`storedRelationNames`), but an
 * earlier start may have built `sovrium_orders_status` before a table of that
 * name was declared: its `CREATE TABLE` is then refused, and the start with it.
 *
 * This step runs first in the migration transaction (`schema-initializer.ts`),
 * before any table is renamed or created, and drops only an index named `sovrium_…` whose name a
 * declared table takes: never an index the engine did not derive, never one of
 * the engine's own. The derivation of the same start, after the migration,
 * builds it again under a name of its own. A start that finds nothing to
 * release changes nothing.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { derivedIndexesHoldingTableNames } from '@/domain/models/app/tables/derived-index-service'
import { logDebug } from '@/infrastructure/logging/logger'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import type { App } from '@/domain/models/app'

const POSTGRES_INDEX_NAMES = `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'i' AND n.nspname = current_schema()`

const SQLITE_INDEX_NAMES = `SELECT name FROM sqlite_master WHERE type = 'index'`

/** The names of every index of the app's namespace, on the transaction's engine. */
const indexNames = (tx: TransactionLike): Effect.Effect<readonly string[], SQLExecutionError> =>
  executeSQL(tx, tx.dialect === 'postgres' ? POSTGRES_INDEX_NAMES : SQLITE_INDEX_NAMES).pipe(
    Effect.map((rows) =>
      (rows as readonly { readonly name?: unknown }[]).flatMap((row) =>
        typeof row.name === 'string' ? [row.name] : []
      )
    )
  )

/**
 * Drop every derived index whose name a table of `app` takes, and answer which.
 */
export const releaseTableNamesHeldByIndexes = (
  tx: TransactionLike,
  app: App
): Effect.Effect<readonly string[], SQLExecutionError> =>
  Effect.gen(function* () {
    const released = derivedIndexesHoldingTableNames(yield* indexNames(tx), app)
    yield* Effect.forEach(
      released,
      (name) => executeSQL(tx, `DROP INDEX IF EXISTS ${quoteSqlIdentifier(name)}`),
      { discard: true }
    )
    if (released.length > 0) {
      logDebug('[schema] released derived indexes under a table name', {
        released: released.join(', '),
      })
    }
    return released
  }).pipe(Effect.withSpan('schema.releaseTableNamesHeldByIndexes'))
