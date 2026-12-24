/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { asc, inArray, lt } from 'drizzle-orm'
import { activityLogRetentionCutoff } from '@/domain/models/app/admin/activity-log-retention'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { aiToolCalls as toolCallsPg } from '@/infrastructure/database/drizzle/schema/ai'
import { aiToolCalls as toolCallsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/ai'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** How many ledger rows one slice of the purge deletes, each slice its own short transaction. */
export const PURGE_SLICE = 1000

/**
 * Run `deleteSlice` (which deletes at most `limit` rows and answers how many
 * it did) until a slice comes back short, and answer how many went in all.
 */
export const purgeInSlices = async (
  deleteSlice: (limit: number) => Promise<number>,
  limit: number = PURGE_SLICE,
  done = 0
): Promise<number> => {
  const deleted = await deleteSlice(limit)
  return deleted < limit ? done + deleted : purgeInSlices(deleteSlice, limit, done + deleted)
}

/**
 * Delete the MCP tool-call ledger rows (`system.ai_tool_calls`) older than one
 * year, the activity log's own window and cutoff; the records each call listed
 * go with it (`ON DELETE CASCADE`). The rows go oldest first, `slice` at a
 * time, each slice in its own short transaction: the first purge after an
 * upgrade may meet a whole year of trail, and one statement over all of it
 * would hold its locks, and the sweep, for as long as it took. Run by the
 * daily activity-log sweep; answers how many calls went.
 */
export const purgeExpiredToolCalls = async (
  database: DatabaseService,
  now: Readonly<Date>,
  timeZone: string,
  slice: number = PURGE_SLICE
): Promise<number> => {
  const calls = resolveDialectSchema(toolCallsPg, toolCallsSqlite)
  const cutoff = activityLogRetentionCutoff(now, timeZone)
  return purgeInSlices(
    (limit) =>
      inReadWriteTransaction(database, async (tx) => {
        const oldest = tx
          .select({ id: calls.id })
          .from(calls)
          .where(lt(calls.createdAt, cutoff))
          .orderBy(asc(calls.createdAt))
          .limit(limit)
        const deleted = await tx
          .delete(calls)
          .where(inArray(calls.id, oldest))
          .returning({ id: calls.id })
        return deleted.length
      }),
    slice
  )
}
