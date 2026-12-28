/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { forgetRemovedRecords } from '@/infrastructure/database/removed-records-memory'
import type { TransactionOn } from './drizzle/layer'
import type { RecordSet } from '@/infrastructure/database/record-cascade-closure-sql'
import type { CommentedTables } from '@/infrastructure/database/record-comments-memory-sql'

/** The rows an erasure removed for good, per table, named as the database names it. */
export type ErasedRows = ReadonlyArray<{
  readonly table: string
  readonly ids: readonly unknown[]
}>

/** What the engine kept beside one table's erased records; the keys of the comment files. */
const forgetTable = (
  on: TransactionOn,
  { appId, tables, cascades }: ErasedScope,
  { table, ids }: ErasedRows[number]
): Promise<readonly string[]> => {
  const tableName = tables.find(({ name }) => sanitizeTableName(name) === table)?.name ?? table
  const cascaded = cascades.get(table)
  return forgetRemovedRecords(on, { appId, tables, tableName, cascaded }, ids)
}

/** The app the erased records belong to. */
export interface ErasedScope {
  /** The app's name, keying the AI-field statuses. */
  readonly appId: string
  /** The app's tables: a comment names its table by id or by name. */
  readonly tables: NonNullable<CommentedTables>
  /** The records the database deleted with each table's, read before the delete. */
  readonly cascades: ReadonlyMap<string, RecordSet>
}

/**
 * Forget what the engine kept beside records an erasure removed for good, in
 * the erasure's own transaction (`forgetRemovedRecords`), whoever wrote the
 * comments on them. Answers the storage keys of the comment files, whose bytes
 * are removed once the erasure committed.
 */
export const forgetErasedRecords = (
  on: TransactionOn,
  scope: ErasedScope,
  erased: ErasedRows
): Promise<readonly string[]> =>
  erased.reduce<Promise<readonly string[]>>(
    async (previous, rows) => [...(await previous), ...(await forgetTable(on, scope, rows))],
    Promise.resolve([])
  )
