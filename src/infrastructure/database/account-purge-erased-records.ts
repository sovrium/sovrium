/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { forgetAiComputeStatuses } from '@/infrastructure/database/ai-compute-status-sql'
import { forgetBookingLinks } from '@/infrastructure/database/booking-link-memory-sql'
import { forgetRecordActivityValues } from '@/infrastructure/database/record-activity-values-sql'
import {
  forgetRecordComments,
  type CommentedTables,
} from '@/infrastructure/database/record-comments-memory-sql'
import { forgetRecordTranslations } from '@/infrastructure/database/record-translation-memory-sql'
import type { TransactionOn } from './drizzle/layer'
import type { RecordSet } from '@/infrastructure/database/record-cascade-closure-sql'

/** The rows an erasure removed for good, per table, named as the database names it. */
export type ErasedRows = ReadonlyArray<{
  readonly table: string
  readonly ids: readonly unknown[]
}>

/** What the engine kept beside one table's erased records; the keys of the comment files. */
const forgetTable = async (
  { tx, dialect }: TransactionOn,
  { appId, tables, cascades }: ErasedScope,
  { table, ids }: ErasedRows[number]
): Promise<readonly string[]> => {
  const tableName = tables.find(({ name }) => sanitizeTableName(name) === table)?.name ?? table
  await forgetAiComputeStatuses(tx, dialect, { appId, tableName }, ids)
  await forgetRecordTranslations(tx, dialect, { tableName }, ids)
  await forgetRecordActivityValues(tx, dialect, { tableName }, ids)
  await forgetBookingLinks(tx, dialect, { tableName }, ids)
  const cascaded = cascades.get(table)
  return forgetRecordComments({ tx, dialect }, { tables, tableName, cascaded }, ids)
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
 * the erasure's own transaction: their AI-field statuses, their translation
 * memory, the values their history held, their booking links, and their
 * comments with the files on them, whoever wrote those, on the records the
 * database deleted with them too. Answers the storage keys of the comment
 * files, whose bytes are removed once the erasure committed.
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
