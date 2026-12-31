/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI-field statuses of fields and tables the config no longer declares go
 * in the migration that stops declaring them: a status describes one record's
 * field, and once the field or its table is gone it describes nothing. The
 * status table is keyed by the configured table name and serves every table,
 * so no foreign key can carry this; the schema step deletes them itself, on
 * both engines.
 */

import { Effect } from 'effect'
import {
  NO_AUTHORED_TABLE_IDS,
  type AuthoredTableIds,
} from '@/domain/models/app/tables/authored-table-ids-service'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import { sweepOrphanAiStatuses } from '../ai-status-orphans'
import { qualifiedSystemTable } from '../sql/dialect-ddl'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { reconcileTranslationMemory } from './translation-memory-step'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** The `(table, field)` pairs the config declares an AI field for, by configured name. */
export const declaredAiFieldPairs = (
  tables: readonly Table[]
): ReadonlyArray<readonly [string, string]> =>
  tables.flatMap((table) =>
    table.fields
      .filter((field) => isAiComputeFieldType(field.type))
      .map((field) => [table.name, field.name] as const)
  )

/**
 * The statement and values that delete every status recorded under another
 * app's name, and every status of `appId` recorded under a `(table, field)`
 * pair the config does not declare. One instance serves one app, so a status
 * under any other name (the app before a rename) describes nothing this
 * instance still holds. Every value is bound. Pure.
 */
export const undeclaredAiStatusDelete = (
  dialect: DatabaseDialect,
  appId: string,
  tables: readonly Table[]
): { readonly sql: string; readonly params: readonly string[] } => {
  const pairs = declaredAiFieldPairs(tables)
  const statusTable = qualifiedSystemTable(dialect, 'ai_compute_status')
  // No AI field declared: no status describes anything, under any name.
  if (pairs.length === 0) return { sql: `DELETE FROM ${statusTable}`, params: [] }
  const rows = pairs
    .map((_, i) => `(CAST($${String(2 * i + 2)} AS TEXT), CAST($${String(2 * i + 3)} AS TEXT))`)
    .join(', ')
  return {
    sql: `DELETE FROM ${statusTable}
           WHERE app_id <> $1
              OR (app_id = $1 AND (table_name, field_name) NOT IN (VALUES ${rows}))`,
    params: [appId, ...pairs.flat()],
  }
}

/** Delete the statuses of AI fields and tables the config no longer declares, and of any other app name, in the migration's transaction. */
export const pruneUndeclaredAiStatuses = (
  tx: TransactionLike,
  appId: string,
  tables: readonly Table[]
): Effect.Effect<void, SQLExecutionError> => {
  const { sql, params } = undeclaredAiStatusDelete(tx.dialect, appId, tables)
  return Effect.asVoid(executeSQL(tx, sql, params))
}

/**
 * The migration's status step: the statuses of AI fields and tables the config
 * no longer declares, the translation memory carried through the renames and
 * deleted for what is no longer declared (`translation-memory-step.ts`), then
 * the statuses and memory of records removed outside the engine
 * (`ai-status-orphans.ts`), in the migration's transaction.
 */
export const pruneAiRowsWithoutSubject = (
  tx: TransactionLike,
  appId: string,
  tables: readonly Table[],
  previous: {
    readonly previousSchema: { readonly tables: readonly object[] } | undefined
    readonly options: { readonly authoredTableIds?: AuthoredTableIds }
  }
): Effect.Effect<void, SQLExecutionError> =>
  pruneUndeclaredAiStatuses(tx, appId, tables).pipe(
    Effect.andThen(
      reconcileTranslationMemory(tx, tables, {
        schema: previous.previousSchema,
        authoredIds: previous.options.authoredTableIds ?? NO_AUTHORED_TABLE_IDS,
      })
    ),
    Effect.andThen(sweepOrphanAiStatuses(tx, appId, tables))
  )
