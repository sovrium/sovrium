/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI-field statuses of records that left their table without passing
 * through the engine's delete paths: a foreign-key cascade, a write made
 * directly in SQL. The delete paths remove a record's statuses in the same
 * transaction; these rows bypassed them and would otherwise outlive their
 * record for good. Two sweeps remove them: one at start, in the schema step,
 * and one daily, with the table retention sweep.
 *
 * One bound statement per table holding an AI field deletes the statuses
 * recorded under its configured name whose record id the table no longer
 * holds. A record in the trash is still held (its `deleted_at` is set, the row
 * is there), so its statuses stay for the restore. The table's physical
 * relation is read (the base table behind a lookup view), never the view.
 *
 * The AI translation step's memory is swept the same way, by the same two
 * sweeps: one statement per table holding a translatable field deletes the
 * memory of records the table no longer holds, and keeps that of a record in
 * the trash.
 */

import { sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { Effect } from 'effect'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import { declaresTranslatable } from '@/domain/models/app/tables/translatable-field-service'
import { getPhysicalTableName } from './lookup/lookup-field-kinds'
import { qualifiedSystemTable } from './sql/dialect-ddl'
import { executeRawOn } from './sql/dialect-execute'
import { executeSQL, type SQLExecutionError, type TransactionLike } from './sql/sql-execution'
import type { DatabaseService } from './drizzle/layer'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** The tables of the config that hold an AI field. */
const aiTablesOf = (tables: readonly Table[]): readonly Table[] =>
  tables.filter((table) => table.fields.some((field) => isAiComputeFieldType(field.type)))

/**
 * One statement per AI table: delete the statuses of `appId` recorded under the
 * table's name whose record the table no longer holds. On SQLite the record id
 * compares with the key directly (the key's affinity reads the text id, and the
 * key's index serves it); on PostgreSQL the key is read as text, which the
 * planner answers with an anti-join. Every value is bound, every name quoted.
 */
export const orphanAiStatusDeletes = (
  dialect: DatabaseDialect,
  appId: string,
  tables: readonly Table[]
): readonly SQL[] => {
  // sql-literal: identifier -- the fixed name of the engine's own status table, no caller value
  const statusTable = sql.raw(qualifiedSystemTable(dialect, 'ai_compute_status'))
  const held =
    dialect === 'postgres' ? sql`CAST(r.id AS TEXT) = s.record_id` : sql`r.id = s.record_id`
  return aiTablesOf(tables).map(
    (table) =>
      sql`DELETE FROM ${statusTable} AS s
           WHERE s.app_id = ${appId} AND s.table_name = ${table.name}
             AND NOT EXISTS (
               SELECT 1 FROM ${sql.identifier(getPhysicalTableName(table))} AS r WHERE ${held}
             )`
  )
}

/** The tables of the config that hold a translatable field. */
const translatableTablesOf = (tables: readonly Table[]): readonly Table[] =>
  tables.filter((table) => table.fields.some(declaresTranslatable))

/**
 * One statement per table holding a translatable field: delete the translation
 * memory recorded under the table's name whose record the table no longer
 * holds. Read as {@link orphanAiStatusDeletes} reads: every value bound, every
 * name quoted, the physical relation and never a view.
 */
export const orphanTranslationMemoryDeletes = (
  dialect: DatabaseDialect,
  tables: readonly Table[]
): readonly SQL[] => {
  // sql-literal: identifier -- the fixed name of the engine's own memory table, no caller value
  const memoryTable = sql.raw(qualifiedSystemTable(dialect, 'record_translations'))
  const held =
    dialect === 'postgres' ? sql`CAST(r.id AS TEXT) = m.record_id` : sql`r.id = m.record_id`
  return translatableTablesOf(tables).map(
    (table) =>
      sql`DELETE FROM ${memoryTable} AS m
           WHERE m.table_name = ${table.name}
             AND NOT EXISTS (
               SELECT 1 FROM ${sql.identifier(getPhysicalTableName(table))} AS r WHERE ${held}
             )`
  )
}

/** Every orphan delete of a sweep: the AI-field statuses', then the translation memory's. */
const orphanDeletes = (
  dialect: DatabaseDialect,
  appId: string,
  tables: readonly Table[]
): readonly SQL[] => [
  ...orphanAiStatusDeletes(dialect, appId, tables),
  ...orphanTranslationMemoryDeletes(dialect, tables),
]

/** A statement as text and its bound values, in the placeholders of `dialect`. */
const queryOf = (dialect: DatabaseDialect, statement: SQL) =>
  dialect === 'postgres'
    ? new PgDialect().sqlToQuery(statement)
    : new SQLiteDialect().sqlToQuery(statement)

/** The start-up sweep, in the schema step's transaction: statuses, then translation memory. */
export const sweepOrphanAiStatuses = (
  tx: TransactionLike,
  appId: string,
  tables: readonly Table[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.forEach(
    orphanDeletes(tx.dialect, appId, tables),
    (statement) => {
      const query = queryOf(tx.dialect, statement)
      return executeSQL(tx, query.sql, query.params)
    },
    { discard: true }
  )

/** The daily sweep, on the server's database: one statement per AI or translatable table. */
export const sweepOrphanAiStatusesOn = async (
  database: DatabaseService,
  app: App
): Promise<void> => {
  await orphanDeletes(database.dialect.kind, app.name, app.tables ?? []).reduce<Promise<void>>(
    async (previous, statement) => {
      await previous
      await executeRawOn(database.dialect.kind, database.client, statement)
    },
    Promise.resolve()
  )
}

/**
 * Whether the config declares an AI field or a translatable one, so the
 * statuses or the translation memory of records removed outside the engine are
 * swept.
 */
export const declaresAiFields = (app: App): boolean =>
  aiTablesOf(app.tables ?? []).length > 0 || translatableTablesOf(app.tables ?? []).length > 0
