/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The raw SQL a seed run counts and clears whole tables with (`write.ts` says
 * why `replace` deletes this way rather than through a program).
 */

import { sql } from 'drizzle-orm'
import { linkTablesTouching } from '@/application/use-cases/seed/reset-app-data'
import { forgetTableAiComputeStatuses } from '@/infrastructure/database/ai-compute-status-sql'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import {
  forgetCascadedActivityValues,
  forgetTableActivityValues,
} from '@/infrastructure/database/record-activity-values-sql'
import { forgetTableTranslations } from '@/infrastructure/database/record-translation-memory-sql'
import { forgetSampleNotesOf } from '@/infrastructure/database/samples/sample-notes-sql'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { tenantRelation } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { tableIdentifier } from '@/infrastructure/database/table-queries/statement/validation'
import type { SeedTableConfig } from '@/application/use-cases/seed/seed-config'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** Rows of a table the run reaches, INCLUDING soft-deleted ones. */
export const countRows = (
  { client, dialect }: TenantDatabase,
  tableName: string
): Promise<number> => {
  return executeRawOn(
    dialect.kind,
    client,
    sql`SELECT COUNT(*) AS n FROM ${tenantRelation(dialect, tableName)}`
  ).then((rows) => Number(rows[0]?.n ?? 0))
}

/** Hard-delete every row of a table, soft-deleted ones included. */
export const deleteAllRows = (
  { client, dialect }: DatabaseService,
  tableName: string
): Promise<void> => {
  return executeRawOn(dialect.kind, client, sql`DELETE FROM ${tableIdentifier(tableName)}`).then(
    () => undefined
  )
}

/**
 * Remove every row of a table the seed replaces, soft-deleted ones included, and
 * in the same transaction what the engine kept of those records: their AI-field
 * statuses, the AI translation step's memory of them, the values their
 * activity entries hold and the notes of those a seed created. The records are gone
 * for good, so nothing of them is left for a later sweep.
 */
export const deleteSeededRows = (
  database: DatabaseService,
  scope: { readonly appId: string; readonly tableName: string }
): Promise<void> =>
  inReadWriteTransaction(database, async (tx) => {
    const { dialect } = database
    // The records the database deletes with them are read while they still exist.
    await forgetCascadedActivityValues(tx, dialect, scope.tableName, { all: true })
    await executeRawOn(dialect.kind, tx, sql`DELETE FROM ${tableIdentifier(scope.tableName)}`)
    await forgetTableAiComputeStatuses(tx, dialect, scope)
    await forgetTableTranslations(tx, dialect, scope.tableName)
    await forgetTableActivityValues(tx, dialect, scope.tableName)
    await forgetSampleNotesOf({ client: tx, dialect }, scope.tableName)
  })

/**
 * Clear the junction rows that point at a table's rows before they are deleted.
 *
 * A junction carries a foreign key to both ends, so deleting the rows first
 * fails the constraint. Every link table with the table at either end is
 * cleared: its own fields' and every other table's many-to-many field to it,
 * a reciprocal declaration mirroring each link into the related table's own.
 * A junction that does not exist is not an error. `cleared` is told of each
 * junction once its delete committed (a writing command's notice).
 */
export const clearJunctions = (
  { client, dialect }: DatabaseService,
  tableName: string,
  tables: readonly SeedTableConfig[],
  cleared: (junction: string) => Promise<void> = () => Promise.resolve()
): Promise<void> => {
  const junctions = linkTablesTouching(tableName, tables)
  return Promise.all(
    junctions.map((junction) =>
      deleteAllRows({ client, dialect }, junction).then(
        // Told right after its own delete committed, before anything else runs on it.
        () => cleared(junction),
        () => undefined
      )
    )
  ).then(() => undefined)
}
