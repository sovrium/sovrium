/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { DatabaseError } from '@/domain/errors'
import { toFiniteCount } from '@/domain/kernel/sql/count-coercion'
import { markUpkeep } from '@/infrastructure/database/engine-write'
import { forgetCascadedActivityValues } from '@/infrastructure/database/record-activity-values-sql'
import {
  endRecordLinks,
  type LinkingTables,
} from '@/infrastructure/database/record-link-tables-sql'
import { forgetRemovedRecords } from '@/infrastructure/database/removed-records-memory'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { columnExists } from '@/infrastructure/database/sql/dialect-introspection'
import {
  andWritableWithinReach,
  belongsToTenantTable,
  tenantRelation,
  tenantTarget,
  type TenantTransactionOn,
} from '../statement/tenant-relation'
import { validateColumnName, databaseTableName } from '../statement/validation'
import { hasDeletedByColumn, getDeletedByValue } from './authorship-helpers'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { CommentedTables } from '@/infrastructure/database/record-comments-memory-sql'

/**
 * Cascade soft delete to related records
 *
 * Soft-deletes the child records of every table whose relationship field
 * references this table with `onDelete: 'cascade'`, and returns each child row
 * it removed (`RETURNING *`, on both dialects) so the delete can announce them
 * on their own table's change stream once it commits.
 */
export async function cascadeSoftDelete(
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  recordId: string,
  app: {
    readonly tables?: ReadonlyArray<{
      readonly name: string
      readonly fields: ReadonlyArray<{
        readonly name: string
        readonly type: string
        readonly relatedTable?: string
        readonly onDelete?: string
      }>
    }>
  },
  userId?: string
): Promise<readonly CommittedRowChange[]> {
  if (!app.tables) return []

  // Find all tables with relationship fields that reference this table with onDelete: 'cascade'
  const relatedTables = app.tables.flatMap((table) =>
    table.fields
      .filter(
        (field) =>
          field.type === 'relationship' &&
          field.relatedTable === tableName &&
          field.onDelete === 'cascade'
      )
      .map((field) => ({
        tableName: table.name,
        fieldName: field.name,
      }))
  )

  const deletedByValue = getDeletedByValue(userId)

  // Cascade soft delete to each related table
  const removed = await Promise.all(
    relatedTables.map(async (relatedInfo) => {
      const childTable = relatedInfo.tableName
      const childColumn = relatedInfo.fieldName

      validateColumnName(childColumn)

      // Check if child table has deleted_at column (dialect-aware introspection)
      const childHasDeletedAt = await columnExists(
        dialect.kind,
        tx,
        databaseTableName(childTable),
        'deleted_at'
      )
      if (!childHasDeletedAt) return []

      // Check if child table has deleted_by column (using helper)
      const hasDeletedByCol = await hasDeletedByColumn({ tx, dialect }, childTable)

      // Cascade soft delete to related records with deleted_by if column exists
      const rows = hasDeletedByCol
        ? await executeRawOn(
            dialect.kind,
            tx,
            sql`UPDATE ${tenantTarget(dialect, childTable)} SET deleted_at = ${dialect.sql.nowExpr()}, deleted_by = ${deletedByValue} WHERE ${sql.identifier(childColumn)} = ${recordId} AND deleted_at IS NULL${andWritableWithinReach(dialect, childTable)} RETURNING *`
          )
        : await executeRawOn(
            dialect.kind,
            tx,
            sql`UPDATE ${tenantTarget(dialect, childTable)} SET deleted_at = ${dialect.sql.nowExpr()} WHERE ${sql.identifier(childColumn)} = ${recordId} AND deleted_at IS NULL${andWritableWithinReach(dialect, childTable)} RETURNING *`
          )
      return rows.map((row): CommittedRowChange => ({
        tableName: childTable,
        event: 'delete',
        recordId: String(row['id']),
        previous: row,
      }))
    })
  )
  return removed.flat()
}

/**
 * Cascade set-null to related records
 *
 * Sets the FK column to NULL in the child records of every table whose
 * relationship field references this table with `onDelete: 'set-null'`, and
 * returns each live child row it changed (`RETURNING *`) with the row as it
 * stood, so the delete can announce them as updates on their own table.
 */
export async function cascadeSetNull(
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  recordId: string,
  app: {
    readonly tables?: ReadonlyArray<{
      readonly name: string
      readonly fields: ReadonlyArray<{
        readonly name: string
        readonly type: string
        readonly relatedTable?: string
        readonly onDelete?: string
      }>
    }>
  }
): Promise<{ readonly performed: boolean; readonly changes: readonly CommittedRowChange[] }> {
  if (!app.tables) return { performed: false, changes: [] }

  // Find all tables with relationship fields that reference this table with onDelete: 'set-null'
  const relatedTables = app.tables.flatMap((table) =>
    table.fields
      .filter(
        (field) =>
          field.type === 'relationship' &&
          field.relatedTable === tableName &&
          field.onDelete === 'set-null'
      )
      .map((field) => ({
        tableName: table.name,
        fieldName: field.name,
      }))
  )

  if (relatedTables.length === 0) return { performed: false, changes: [] }

  // Set FK to NULL in each related table
  const changed = await Promise.all(
    relatedTables.map(async (relatedInfo) => {
      const childTable = relatedInfo.tableName
      const childColumn = relatedInfo.fieldName

      validateColumnName(childColumn)

      const rows = await executeRawOn(
        dialect.kind,
        tx,
        sql`UPDATE ${tenantTarget(dialect, childTable)} SET ${sql.identifier(childColumn)} = NULL WHERE ${sql.identifier(childColumn)} = ${recordId}${andWritableWithinReach(dialect, childTable)} RETURNING *`
      )
      // A child already in the trash is not on anyone's live view.
      return rows
        .filter((row) => row['deleted_at'] === undefined || row['deleted_at'] === null)
        .map((row): CommittedRowChange => ({
          tableName: childTable,
          event: 'update',
          recordId: String(row['id']),
          row,
          previous: { ...row, [childColumn]: recordId },
        }))
    })
  )

  return { performed: true, changes: changed.flat() }
}

/**
 * Check restrict-on-delete constraint for related records.
 *
 * Returns true if any child records exist whose `relationship` field on
 * `tableName` is configured with `onDelete: 'restrict'`. Caller (`deleteRecord`)
 * surfaces this as `restrictViolation: true` so the route handler can return
 * HTTP 400 instead of attempting the delete.
 */
export async function checkRestrictConstraint(
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  recordId: string,
  app: {
    readonly tables?: ReadonlyArray<{
      readonly name: string
      readonly fields: ReadonlyArray<{
        readonly name: string
        readonly type: string
        readonly relatedTable?: string
        readonly onDelete?: string
      }>
    }>
  }
): Promise<boolean> {
  if (!app.tables) return false

  const restrictedTables = app.tables.flatMap((table) =>
    table.fields
      .filter(
        (field) =>
          field.type === 'relationship' &&
          field.relatedTable === tableName &&
          field.onDelete === 'restrict'
      )
      .map((field) => ({ tableName: table.name, fieldName: field.name }))
  )

  if (restrictedTables.length === 0) return false

  const hasChildrenResults = await Promise.all(
    restrictedTables.map(async (relatedInfo) => {
      validateColumnName(relatedInfo.fieldName)

      const result = await executeRawOn(
        dialect.kind,
        tx,
        sql`SELECT COUNT(*) as count FROM ${tenantRelation(dialect, relatedInfo.tableName)} WHERE ${sql.identifier(relatedInfo.fieldName)} = ${recordId}`
      )

      return toFiniteCount(result[0]?.count) > 0
    })
  )

  return hasChildrenResults.some(Boolean)
}

/**
 * Execute soft delete operation
 * Promise-based for transaction use
 */
export async function executeSoftDelete(
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  recordId: string,
  userId?: string
): Promise<boolean> {
  try {
    // Check if table has deleted_by column using helper
    const hasDeletedByCol = await hasDeletedByColumn({ tx, dialect }, tableName)
    const deletedByValue = getDeletedByValue(userId)

    const target = tenantTarget(dialect, tableName)
    const within = andWritableWithinReach(dialect, tableName)

    // Build UPDATE query with or without deleted_by
    const result = hasDeletedByCol
      ? await executeRawOn(
          dialect.kind,
          tx,
          sql`UPDATE ${target} SET deleted_at = ${dialect.sql.nowExpr()}, deleted_by = ${deletedByValue} WHERE id = ${recordId} AND deleted_at IS NULL${within} RETURNING id`
        )
      : await executeRawOn(
          dialect.kind,
          tx,
          sql`UPDATE ${target} SET deleted_at = ${dialect.sql.nowExpr()} WHERE id = ${recordId} AND deleted_at IS NULL${within} RETURNING id`
        )

    return result.length > 0
  } catch (error) {
    throw new DatabaseError(`Failed to delete record ${recordId} from ${tableName}`, error)
  }
}

/** What a delete for good did, and the storage keys of the comment files whose bytes it owes. */
export interface HardDeleteOutcome {
  readonly success: boolean
  readonly commentFiles: readonly string[]
}

/**
 * Whether the caller may remove the record, judged before anything kept about
 * it, or about what goes with it, is forgotten. It is read only where each
 * record of the table belongs to one organisation; elsewhere the `DELETE` says
 * whether there was one.
 */
const mayBeRemoved = async (
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  recordId: string
): Promise<boolean> => {
  if (!belongsToTenantTable(dialect, tableName)) return true
  const found = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${tenantTarget(dialect, tableName)} WHERE id = ${recordId}${andWritableWithinReach(dialect, tableName)}`
  )
  return found.length > 0
}

/**
 * Execute hard delete operation
 * Promise-based for transaction use. `appId`: the app the record belongs to,
 * which keys the delete of its AI-field statuses on the status table's index;
 * `tables`: the app's, which say how the record's comments name its table, and
 * which link tables name the record: its many-to-many links end with it. The
 * caller settles `commentFiles` once the transaction committed.
 * A record out of the caller's reach is refused with nothing changed.
 */
export async function executeHardDelete(
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  recordId: string,
  scope: {
    readonly appId: string
    readonly tables: CommentedTables & LinkingTables
    readonly erasedForms?: readonly string[] | undefined
  }
): Promise<HardDeleteOutcome> {
  try {
    if (!(await mayBeRemoved({ tx, dialect }, tableName, recordId))) {
      return { success: false, commentFiles: [] }
    }
    const target = tenantTarget(dialect, tableName)
    const within = andWritableWithinReach(dialect, tableName)
    // An erasure no declared trigger may stop: not on this table, nor on one
    // whose link to the record the database empties.
    await markUpkeep(dialect.kind, tx)
    // The records the database deletes with it are read while they still exist.
    const cascaded = await forgetCascadedActivityValues(tx, dialect, tableName, { ids: [recordId] })
    await endRecordLinks({ tx, dialect }, scope.tables, { tableName, ids: [recordId], cascaded })
    const result = await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${target} WHERE id = ${recordId}${within} RETURNING id`
    )
    // The record is gone for good: what the engine keeps beside it goes with it.
    const commentFiles = await forgetRemovedRecords(
      { tx, dialect },
      { ...scope, tableName, cascaded },
      result.length > 0 ? [recordId] : []
    )
    return { success: result.length > 0, commentFiles }
  } catch (error) {
    throw new DatabaseError(`Failed to delete record ${recordId} from ${tableName}`, error)
  }
}

/**
 * Check if table has deleted_at column for soft delete support
 * Promise-based for transaction use
 */
export async function checkDeletedAtColumn(
  { tx, dialect }: TenantTransactionOn,
  tableName: string
): Promise<boolean> {
  try {
    return await columnExists(dialect.kind, tx, databaseTableName(tableName), 'deleted_at')
  } catch (error) {
    throw new DatabaseError(`Failed to check columns for ${tableName}`, error)
  }
}
