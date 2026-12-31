/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { erasureReach, type PurgeTableAuthorship } from './account-purge-authorship'
import { holdRecordsKeptByLaw, releaseKeptLinksToHers } from './account-purge-legal-keep'
import { lockRunsOfErasure } from './account-purge-run-reach'
import { collectErasedRecords, withRecords } from './account-purge-runs'
import { scrubWhatErasureReaches } from './account-purge-webhooks'
import type { TransactionOn } from './drizzle/layer'

/**
 * Step 0 of an account erasure (`eraseAccountRows`). The records of hers the law still keeps
 * lose her name first, so nothing after it deletes them. The runs that read her
 * records, a record naming her or one removed with hers (collected BEFORE
 * anything deletes them) lose every value; the webhook deliveries about her and
 * their log rows go, so a pending one is never sent. The runs whose trigger names
 * her stop waiting; they are emptied once the erasure commits. The kept records
 * then let go of what is about to be deleted.
 */
export async function settleReachOf(
  on: TransactionOn,
  { userId, address }: { readonly userId: string; readonly address: string | undefined },
  appTables: readonly PurgeTableAuthorship[]
): ReturnType<typeof scrubWhatErasureReaches> {
  const reach = erasureReach(appTables)
  // The hold below writes: every run is taken before it, as `account-purge-run-reach.ts` sets out.
  if (!on.dialect.sql.singleWriter && appTables.some(({ kept }) => kept !== undefined))
    await lockRunsOfErasure(on, userId, await collectErasedRecords(on, userId, reach))
  const held = await holdRecordsKeptByLaw(on, userId, appTables)
  const collected = await collectErasedRecords(on, userId, reach)
  const reached = await scrubWhatErasureReaches(
    on,
    { userId, address },
    withRecords(collected, held)
  )
  await releaseKeptLinksToHers(on, userId, appTables)
  return reached
}
