/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sweepAppTableAuthorship } from './account-purge-authorship'
import { forgetDerivedEntriesOf } from './account-purge-derived-entries'
import { deleteFormSubmissionsOf, type ErasedAccount } from './account-purge-form-submissions'
import type { PurgeTableAuthorship } from './account-purge-authorship'
import type { TransactionOn } from './drizzle/layer'

/**
 * Erase the records an account owns, in order:
 *
 * 1. App-table records authored by the user, then the authorship stamps left
 *    on records authored by SOMEBODY ELSE, two deliberately different verdicts
 *    (`sweepAppTableAuthorship`); then what is derived from the records
 *    removed: search, AI index, statuses, memory.
 * 2. The bookings and ledger rows the user submitted, and the drafts saved
 *    under their address (`deleteFormSubmissionsOf`).
 *
 * Answers the storage keys of the files on the comments of the records removed
 * for good, which go with them whoever wrote those comments: their bytes are
 * removed once the erasure committed. A record that stays keeps its comments.
 */
export async function eraseRecordsOf(
  on: TransactionOn,
  userId: string,
  { email, appId, forms }: ErasedAccount,
  {
    appTables,
    reached,
  }: {
    readonly appTables: readonly PurgeTableAuthorship[]
    readonly reached: Parameters<typeof forgetDerivedEntriesOf>[1]
  }
): Promise<readonly string[]> {
  const recordFiles = await sweepAppTableAuthorship(on, userId, appTables, appId)
  await forgetDerivedEntriesOf(on, reached, appTables, appId)
  const scope = { appTables, appId, forms }
  return [...recordFiles, ...(await deleteFormSubmissionsOf(on, userId, email, scope))]
}
