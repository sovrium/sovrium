/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files attached to the comments of the tables a destructive migration
 * drops (Step 4), which go with their comments.
 *
 * A comment names its table by its configured name, or by the id a request
 * spelled it with (`record_comments.table_id`). Before the comments are
 * deleted (`table-name-carriers.ts`), their file rows are released, so no row
 * is left pointing at a comment that is gone (SQLite has no cascade here). The
 * keys released are answered to the dropped tables' file sweep
 * (`dropped-table-files.ts`), which deletes their catalog rows and owes their
 * bytes a delete with the tables' other files.
 */

import { Effect } from 'effect'
import { qualifiedSystemTable } from '../sql/dialect-ddl'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { droppedLoggedNames } from './table-activity-entries'
import { droppedTableIds, systemTableListSql } from './table-name-carriers'
import type { Table } from '@/domain/models/app/tables'

/** Whether the comment and comment-file tables exist: a database the engine never migrated has neither. */
const commentTablesExist = (tx: TransactionLike): Effect.Effect<boolean, SQLExecutionError> =>
  Effect.map(executeSQL(tx, systemTableListSql(tx.dialect)), (rows) => {
    const names = new Set(
      (rows as readonly { readonly name: unknown }[]).map((row) => String(row.name))
    )
    return names.has('record_comments') && names.has('record_comment_attachments')
  })

/** The names and ids the comments of the dropped tables are filed under. */
const droppedCommentTables = (
  tx: TransactionLike,
  tables: readonly Table[],
  dropped: readonly string[],
  previousSchema: { readonly tables: readonly object[] } | undefined
): Effect.Effect<readonly string[], SQLExecutionError> =>
  Effect.map(
    executeSQL(
      tx,
      `SELECT DISTINCT table_id AS name FROM ${qualifiedSystemTable(tx.dialect, 'record_comments')}`
    ),
    (rows) => {
      const filed = (rows as readonly { readonly name: unknown }[]).map((row) => String(row.name))
      return [
        ...new Set([
          ...droppedLoggedNames(filed, dropped, tables),
          ...droppedTableIds(dropped, tables, previousSchema),
        ]),
      ]
    }
  )

/**
 * Step 4, before the comments go: delete the file rows of the dropped tables'
 * comments and answer their storage keys. Reads the list of system tables and
 * of comment tables, and writes nothing when no dropped table holds a comment.
 */
export const releaseDroppedCommentFiles = (
  tx: TransactionLike,
  tables: readonly Table[],
  dropped: readonly string[],
  previousSchema: { readonly tables: readonly object[] } | undefined
): Effect.Effect<readonly string[], SQLExecutionError> =>
  Effect.gen(function* () {
    if (dropped.length === 0 || !(yield* commentTablesExist(tx))) return []
    const filed = yield* droppedCommentTables(tx, tables, dropped, previousSchema)
    if (filed.length === 0) return []
    // A few table names and ids: one statement binds them all.
    const marks = filed.map((_, i) => `$${String(i + 1)}`).join(', ')
    const released = yield* executeSQL(
      tx,
      `DELETE FROM ${qualifiedSystemTable(tx.dialect, 'record_comment_attachments')} WHERE comment_id IN
         (SELECT id FROM ${qualifiedSystemTable(tx.dialect, 'record_comments')} WHERE table_id IN (${marks}))
         RETURNING storage_key AS key`,
      filed
    )
    return (released as readonly { readonly key: unknown }[]).map((row) => String(row.key))
  })
