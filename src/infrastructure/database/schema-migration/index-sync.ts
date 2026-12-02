/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  generateIndexStatements,
  generateWordSearchIndexDrops,
} from '../generators/index-generators'
import { runTableDdl } from '../schema/config-sql-statements'
import {
  executeSQLStatements,
  type TransactionLike,
  type SQLExecutionError,
} from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'

/**
 * Sync indexes for an existing table: create every index the current config
 * declares or the engine makes, and drop the word-search index of a long-text
 * field no longer searched.
 *
 * It drops nothing the stored previous config declared (`indexed`, `indexes`):
 * an index an earlier version made is left in place, so a start that no longer
 * reads those keys keeps every one of them. The derived indexes, the only ones
 * the engine adds and removes on its own, are reconciled after the migration
 * (`schema/derived-indexes-step.ts`).
 */
export const syncIndexes = (
  tx: TransactionLike,
  table: Table,
  physicalTableName: string = table.name
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    // Generate CREATE INDEX statements for all current indexes, against the
    // physical relation — the same `{ ...table, name: physical }` the CREATE
    // path hands `generateIndexStatements` (see `applyTableFeatures`), so an
    // index on a view-backed table lands on `<name>_base` under the name it
    // was first created with.
    const createStatements = generateIndexStatements(
      { ...table, name: physicalTableName },
      tx.dialect
    )

    // A long-text field no longer declared `fullTextSearch` loses its index.
    const wordSearchDrops = generateWordSearchIndexDrops(
      { ...table, name: physicalTableName },
      tx.dialect
    )

    // Execute drop statements first, then create statements
    yield* executeSQLStatements(tx, wordSearchDrops)
    // An index condition is configuration SQL: one statement each, the database decides.
    yield* runTableDdl(tx, table, createStatements)
  })
