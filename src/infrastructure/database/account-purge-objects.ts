/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The storage half of an erasure: the catalog rows of the objects she uploaded,
 * deleted inside the transaction, and the objects a committed erasure leaves in
 * the blob store, removed after the commit (`account-purge.ts` runs the rest).
 */

import { and, eq, notLike, sql, type SQL } from 'drizzle-orm'
import { Cause, Effect, Exit } from 'effect'
import { StorageService } from '@/application/ports/services/storage-service'
import { AVATAR_BUCKET_NAME, avatarStorageKeyFromUrl } from '@/domain/models/app/auth/avatar-url'
import { SIGNATURE_REQUEST_EVIDENCE_PREFIX } from '@/domain/models/app/signatures/signature-capture-service'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { logError } from '@/infrastructure/logging/logger'
import { closeUserConnections, SESSION_ENDED } from '@/infrastructure/realtime/connection-counter'
import {
  owesBytesOnRemoval,
  settleOwedDeletes,
  totalOwed,
} from '@/infrastructure/storage/owed-deletes'
import {
  storageServiceOn,
  withStoreDelete,
  type ByteRemovalSeams,
} from '@/infrastructure/storage/owed-deletes-retry'
import { oweByteDeletes, owedKeysAmong } from '@/infrastructure/storage/owed-ledger'
import { storeErrorLabel } from '@/infrastructure/storage/storage-attempt'
import { configuredStore, owingStoreOf } from '@/infrastructure/storage/store-identity'
import { evictTransformCacheForKey } from '@/infrastructure/storage/transform-cache'
import { asEngineTransaction } from './engine-write'
import { executeRawOn } from './sql/dialect-execute'
import { withPromiseTransaction } from './transaction'
import type { PortableTx } from '@/infrastructure/database'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * The user's stored `auth.user.image`, read BEFORE the erasure transaction runs.
 *
 * The purge deletes the row, so this value is unrecoverable afterwards. Since
 * every upload road records its uploader, the catalog names a NEW avatar as
 * hers like any other file (its key comes back from the census sweep); this
 * column remains the only handle on an avatar uploaded before it did, whose
 * catalog row carries no uploader.
 */
export async function readStoredAvatarImage(
  { client: db, dialect }: DatabaseService,
  userId: string
): Promise<string | null> {
  const rows = (await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT image FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId}`
  )) as readonly { image: string | null }[]
  return rows[0]?.image ?? null
}

/**
 * Delete the erased user's avatar object from the blob store.
 *
 * Runs AFTER the transaction commits, deliberately. Storage is not
 * transactional, so a delete issued inside the transaction would be permanent
 * even if the transaction then rolled back — erasing the file of an account
 * that still exists. Committing first means the worst case is the opposite and
 * far safer one: a row that is gone and an object that is not, which the log
 * line below makes findable.
 *
 * The transform-cache eviction is not housekeeping either. `serveFileDownload`
 * answers from a process-local LRU before it ever reaches storage, so any avatar
 * that has been fetched once would keep being served over HTTP after erasure —
 * retained personal data (Art. 17) that no amount of SQL would remove.
 *
 * A value the instance did not issue (a legacy external URL) names no local
 * object and is skipped.
 */
export async function removeErasedAvatarObject(
  database: DatabaseService,
  userId: string,
  image: string | null
): Promise<void> {
  const key = avatarStorageKeyFromUrl(image)
  if (key === undefined) return

  const program = Effect.gen(function* () {
    const storage = yield* StorageService
    // Bracket notation dodges a `drizzle/enforce-delete-with-where` false
    // positive on the storage port's `delete` — same workaround as `buckets.ts`.
    yield* storage['delete'](key, AVATAR_BUCKET_NAME)
  }).pipe(Effect.provide(storageServiceOn(database)))

  const exit = await Effect.runPromiseExit(program)
  // The key is never logged: it carries the file's original name. A refusal
  // after the row went leaves the bytes owed, and the next sweep retries them.
  if (Exit.isFailure(exit)) {
    logError(
      `[account-purge] the avatar object of ${userId} was not deleted (${storeErrorLabel(Cause.squash(exit.cause))})`
    )
  }
  evictTransformCacheForKey(key)
}

/**
 * Remove the stored bytes of every object the erased person uploaded, and
 * answer how many are still owed a delete.
 *
 * The keys are those of exactly the catalog rows the transaction's census
 * sweep deleted (`DELETE … RETURNING key`), so a file stored while the erasure
 * was starting is among them — on the database-backed provider the payload
 * cascades with the row, so this has nothing left to do there. On the local
 * filesystem and an object store the bytes outlive the row: the transaction
 * owed each one a delete ({@link deleteCatalogRows}), and they are deleted
 * here, AFTER the commit, for the reason set out on
 * {@link removeErasedAvatarObject}: a rolled-back erasure must never destroy a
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
 * deleted ({@link deleteCatalogRowsWhere}), and answer how many are still owed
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
 * Delete the catalog rows of every object the erased user uploaded, and answer
 * the keys of exactly the rows deleted (`DELETE … RETURNING key`, on both
 * dialects). Those keys are what the bytes are removed by after the commit
 * ({@link removeErasedObjects}): read anywhere else — before the transaction,
 * say — a file she uploaded in between would lose its row here and keep its
 * bytes, unreachable, after an Art. 17 erasure.
 *
 * A file a signing request holds as evidence is not hers alone to erase: it is
 * kept until the request's retention ends. Its row stays, and the FK clears her
 * id from it when her account goes. The mark of a signature she gave on a
 * record, which declares no retention, goes with her other files.
 */
export async function deleteCatalogRows(
  tx: Readonly<PortableTx>,
  userId: string
): Promise<readonly string[]> {
  const files = fileStorageMetadataTable()
  return deleteCatalogRowsWhere(
    tx,
    and(eq(files.uploadedById, userId), notLike(files.key, `${SIGNATURE_REQUEST_EVIDENCE_PREFIX}%`))
  )
}

/**
 * Delete the catalog rows `where` selects, owing the bytes kept outside the
 * database a delete in the same transaction, and answer the keys deleted —
 * the shared body of {@link deleteCatalogRows}, of the received-email
 * erasure, which finds its files by the keys its ledger recorded, and of the
 * comments of a record deleted for good (`record-comments-memory-sql.ts`).
 */
export async function deleteCatalogRowsWhere(
  tx: Readonly<PortableTx>,
  where: SQL | undefined
): Promise<readonly string[]> {
  const files = fileStorageMetadataTable()
  const rows = await tx
    .delete(files)
    .where(where)
    .returning({ key: files.key, storageProvider: files.storageProvider, store: files.store })
  // The bytes kept outside the database are owed a delete in this same
  // transaction, on the store that holds them, so a crash or a refusing store
  // after the commit never leaves them with nothing that will remove them
  // (`owed-deletes.ts`).
  const configured = configuredStore()
  const owing = rows
    .filter((row) => owesBytesOnRemoval(row.storageProvider))
    .map((row) => ({
      key: row.key,
      store: owingStoreOf(row.storageProvider, configured, row.store),
    }))
  for (const store of new Set(owing.map((entry) => entry.store))) {
    await oweByteDeletes(
      tx,
      store,
      owing.filter((entry) => entry.store === store).map((entry) => entry.key)
    )
  }
  return rows.map((row) => row.key)
}

/**
 * The two edges of an erasure a test needs to hold: the transaction the rows
 * are deleted in, and the post-commit port that removes the bytes. Live, they
 * are the one transaction door (`withPromiseTransaction`, whose body's own
 * rejection — the last-admin rail's refusal among them — comes back verbatim)
 * and {@link removeErasedObjects}, both on the database the erasure runs on,
 * which the seams carry.
 */
export interface ErasureSeams {
  /** The database the erasure reads the account from and stores its catalog in. */
  readonly database: DatabaseService
  readonly inTransaction: <T>(body: (tx: Readonly<PortableTx>) => Promise<T>) => Promise<T>
  /** Delete the bytes of `keys` after the commit; what stays owed is read from the ledger. */
  readonly removeObjects: (userId: string, keys: readonly string[]) => Promise<unknown>
}

export const liveErasureSeams = (database: DatabaseService): ErasureSeams => ({
  database,
  // A frozen table never refuses an erasure: every approval lock passes, and a
  // request freezing a table keeps waiting through it.
  inTransaction: (body) =>
    Effect.runPromise(
      withPromiseTransaction(
        database.client,
        (tx) => asEngineTransaction(database.dialect.kind, tx, () => body(tx)),
        (cause) => cause
      )
    ),
  removeObjects: (userId, keys) => removeErasedObjects(database, userId, keys),
})

/**
 * What follows a committed erasure. The account's live realtime connections
 * are closed — an erased account reads nothing more, rather than until its
 * socket happens to drop — with the session-ended code, since its sessions
 * went with it (by cascade, so no session-delete hook saw them); then every
 * object she uploaded loses its bytes (`removeErasedObjects`), and the
 * avatar her profile pointed at is shed if the catalog did not already name it
 * as hers — post-commit, for the reason given on {@link removeErasedAvatarObject}.
 */
export async function settleCommittedErasure(
  userId: string,
  held: { readonly image: string | null; readonly objectKeys: readonly string[] },
  seams: ErasureSeams
): Promise<number> {
  closeUserConnections(userId, SESSION_ENDED)
  await seams.removeObjects(userId, held.objectKeys)
  const avatarKey = avatarStorageKeyFromUrl(held.image)
  // An avatar uploaded since uploaders are recorded is among `objectKeys` (the
  // keys of the catalog rows the transaction deleted), and its row is gone: a
  // second, catalog-bound delete would only log a false "survived". One stored
  // before carries no uploader and is still reached through the profile column
  // alone.
  const separateAvatar = avatarKey !== undefined && !held.objectKeys.includes(avatarKey)
  if (separateAvatar) await removeErasedAvatarObject(seams.database, userId, held.image)
  return countStillOwed(seams.database, [
    ...held.objectKeys,
    ...(separateAvatar ? [avatarKey] : []),
  ])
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
const countStillOwed = async (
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
