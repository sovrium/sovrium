/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { forgetAiComputeStatuses } from '@/infrastructure/database/ai-compute-status-sql'
import { forgetBookingLinks } from '@/infrastructure/database/booking-link-memory-sql'
import { forgetRecordActivityValues } from '@/infrastructure/database/record-activity-values-sql'
import {
  forgetRecordComments,
  type CommentedTables,
} from '@/infrastructure/database/record-comments-memory-sql'
import { forgetRecordTranslations } from '@/infrastructure/database/record-translation-memory-sql'
import type { TransactionOn } from '@/infrastructure/database/drizzle/layer'
import type { RecordSet } from '@/infrastructure/database/record-cascade-closure-sql'

/** The table whose records are gone for good, and the app it belongs to. */
interface RemovedFrom {
  /** The app's name, keying the AI-field statuses. */
  readonly appId: string
  /** The app's tables: a comment names its table by id or by name. */
  readonly tables: CommentedTables
  readonly tableName: string
  /** The records the database deleted with them, read before the delete. */
  readonly cascaded?: RecordSet | undefined
  /** The forms booking into the table, when the submission behind each record goes too. */
  readonly erasedForms?: readonly string[] | undefined
}

/**
 * Forget what the engine keeps beside records removed for good, on the
 * transaction that removed them: their AI-field statuses, their translation
 * memory, the values their history held, their booking links, and their
 * comments with the files on them, on the records the database deleted with
 * them too. THE one list of it: whatever the engine comes to keep beside a
 * record is forgotten here, on every road that deletes one for good. Answers
 * the storage keys of the comment files, whose bytes the caller settles once
 * the transaction committed (`settleCommentFiles`).
 */
export const forgetRemovedRecords = async (
  { tx, dialect }: TransactionOn,
  { appId, tables, tableName, cascaded, erasedForms }: RemovedFrom,
  recordIds: readonly unknown[]
): Promise<readonly string[]> => {
  await forgetAiComputeStatuses(tx, dialect, { appId, tableName }, recordIds)
  await forgetRecordTranslations(tx, dialect, { tableName }, recordIds)
  await forgetRecordActivityValues(tx, dialect, { tableName }, recordIds)
  await forgetBookingLinks(tx, dialect, { tableName, erasedForms }, recordIds)
  return forgetRecordComments({ tx, dialect }, { tables, tableName, cascaded }, recordIds)
}
