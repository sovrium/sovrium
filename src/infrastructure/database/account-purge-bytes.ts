/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bytes a committed erasure leaves in the blob store: those of the objects
 * whose catalog rows its transaction deleted (`account-purge-objects.ts`), what
 * a store still keeps of them, and the line that says so.
 */

import { Cause, Effect, Exit } from 'effect'
import { logError } from '@/infrastructure/logging/logger'
import { settleOwedDeletes } from '@/infrastructure/storage/owed-deletes'
import { totalOwed } from '@/infrastructure/storage/owed-deletes-outcome'
import { withStoreDelete, type ByteRemovalSeams } from '@/infrastructure/storage/owed-deletes-retry'
import { owedKeysAmong } from '@/infrastructure/storage/owed-ledger'
import { storeErrorLabel } from '@/infrastructure/storage/storage-attempt'
import { evictTransformCacheForKey } from '@/infrastructure/storage/transform-cache'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * Remove the stored bytes of every object the erased person uploaded, and
 * answer how many are still owed a delete.
 *
 * The keys are those of exactly the catalog rows the transaction's census
 * sweep deleted (`DELETE … RETURNING key`), so a file stored while the erasure
 * was starting is among them — on the database-backed provider the payload
 * cascades with the row, so this has nothing left to do there. On the local
 * filesystem and an object store the bytes outlive the row: the transaction
 * owed each one a delete (`deleteCatalogRows`), and they are deleted
 * here, AFTER the commit, for the reason set out on
 * `removeErasedAvatarObject`: a rolled-back erasure must never destroy a
 * file.
 *
 * One object a store refuses does not keep the others, and it is not lost: its
 * entry stays owed and every later erasure sweep retries it. The log says how
 * many are owed and the store's error code — never a key, which carries the
 * file's original name. Every key's cached transforms are evicted either way,
 * because the download path answers from that cache before it reaches storage.
 */
export const removeErasedObjects = (
  database: DatabaseService,
  userId: string,
  keys: readonly string[],
  seams?: ByteRemovalSeams
): Promise<number> => removeOwedObjects(database, keys, '[account-purge]', { of: userId, seams })

/**
 * Remove the stored bytes of objects whose catalog rows a committed transaction
 * deleted (`deleteCatalogRowsWhere`), and answer how many are still owed
 * a delete: the shared body of {@link removeErasedObjects} and of the files of
 * a deleted record's comments. `source` opens the log line; `of` names whose
 * objects they were. Never rejects.
 */
export async function removeOwedObjects(
  database: DatabaseService,
  keys: readonly string[],
  source: string,
  { of, seams }: { readonly of?: string; readonly seams?: ByteRemovalSeams | undefined } = {}
): Promise<number> {
  if (keys.length === 0) return 0
  const log = seams?.logError ?? logError
  const whose = of === undefined ? '' : ` of ${of}`
  // An Exit, not a Result: a store that cannot even be built (a defect) must
  // not reject past the committed erasure either.
  const exit = await Effect.runPromiseExit(
    withStoreDelete(database, seams, (deleteBytes, store) =>
      settleOwedDeletes(database.client, store, keys, deleteBytes)
    )
  )
  if (Exit.isFailure(exit)) {
    keys.forEach(evictTransformCacheForKey)
    log(
      `${source} storage unavailable: ${String(keys.length)} object(s)${whose} still owed a delete (${storeErrorLabel(Cause.squash(exit.cause))}); the next sweep retries them`
    )
    return keys.length
  }
  const { error } = exit.value
  // Her keys owed on another store count too: they are not deleted yet.
  const owed = totalOwed(exit.value)
  if (owed > 0) {
    log(
      `${source} ${String(owed)} object(s)${whose} still owed a delete (${error ?? 'unknown error'}); the next sweep retries them`
    )
  }
  return owed
}

/**
 * The line a completed erasure logs: the person's files are said erased only
 * once none of them is still owed a delete; otherwise it says how many are.
 */
export const erasureCompletionLine = (userId: string, owed: number): string =>
  owed === 0
    ? `[account-purge] Hard-deleted account ${userId}; its stored files are erased`
    : `[account-purge] Hard-deleted account ${userId}; ${String(owed)} stored file(s) still owed a delete, retried by the next erasure sweep`

/**
 * How many of `keys` are still owed a delete once the erasure has tried them:
 * what its completion line reports. A ledger that cannot be read counts every
 * key as owed — the line must never claim the files are gone when it cannot
 * tell.
 */
export const countStillOwed = async (
  database: DatabaseService,
  keys: readonly string[]
): Promise<number> => {
  if (keys.length === 0) return 0
  try {
    return (await owedKeysAmong(database.client, keys)).length
  } catch (cause) {
    logError(
      `[account-purge] the owed object deletes could not be read (${storeErrorLabel(cause)})`
    )
    return keys.length
  }
}
