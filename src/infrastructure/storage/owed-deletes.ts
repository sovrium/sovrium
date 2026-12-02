/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ledger of OWED byte deletes, for the providers that keep an object's
 * bytes outside the catalog (local disk, an object store).
 *
 * Storage is not transactional, so removing an object cannot delete its bytes
 * and its catalog row as one step. What CAN go in the row's transaction is the
 * promise to delete the bytes: whenever a delete removes a catalog row, the
 * row's key is written here in the same transaction. After the commit the
 * bytes are deleted, and only a delete the store confirms — or one that finds
 * nothing there — clears the entry. One that fails leaves it, and
 * {@link retryOwedDeletes} tries again from every erasure sweep and once at
 * boot, with no limit on attempts: a crash, a restart or a store that stays
 * unreachable for days never drops the delete. An entry that waits (an upload
 * whose answer timed out, whose request may still land, `owed-ledger.ts`) is
 * passed over, still owed and counted, until its time has come.
 *
 * A delete is owed on the store that held the bytes (`store-identity.ts`), and
 * a retry acts only on the entries of the store the server is configured
 * with: another store's entries stay owed, and are counted in a line naming
 * that store, until it is configured again. An entry is cleared only by an
 * attempt that holds its latest token (`owed-ledger.ts`).
 *
 * Two rules hold on every path here:
 *
 * - **Never before the commit.** A byte delete issued inside the transaction
 *   would stand even if the transaction rolled back, destroying the file of a
 *   row that still exists.
 * - **Never a live object's bytes.** A key a settled catalog row holds again
 *   (a re-upload under the same key, or under a spelling a folding store
 *   lands on the same file) belongs to that row: the entry clears and the
 *   bytes stay. A claim in flight leaves both, still owed, until its write
 *   settles or is withdrawn. On the live stores the check and the delete run
 *   under a claim of their own (`owed-delete-guard.ts`), so no writer can take
 *   the key in between.
 *
 * A key embeds the uploader's original file name, personal data an erasure
 * exists to remove, so nothing here logs a key, a file name or a path: lines
 * give a count and the store's error CODE ({@link storeErrorLabel}), never its
 * message, which on a local disk carries the file's path.
 */

import { and, eq } from 'drizzle-orm'
import { Clock, Effect } from 'effect'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { isUnknownLocationStore, providerOfStore } from '@/domain/kernel/identity/store-identity'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { logError } from '@/infrastructure/logging/logger'
import { CLAIM_PROVIDER_PREFIX, isSentClaim } from './catalog-claim'
import { keyInFlight, rowAt, type GuardedByteDelete } from './owed-delete-guard'
import {
  clearOwedDelete,
  isOwedDeleteDue,
  oldestOwedOn,
  owedElsewhere,
  owedEntriesAmong,
  oweByteDeletes,
  owedWaitingOn,
  type OwedEntry,
} from './owed-ledger'
import { releaseStaleHolds } from './replace-hold'
import {
  attemptStorage,
  logThenSwallow,
  storeCodeOf,
  storeErrorLabel,
  toStorageError,
} from './storage-attempt'
import { owingStoreOf, providerOfRow, type OwingStore } from './store-identity'
import { evictTransformCacheForKey } from './transform-cache'
import type { BucketBinding, StorageError } from '@/application/ports/services/storage-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Whether a provider name keeps an object's bytes outside the database. The
 * bytes-in-database provider owes nothing: its payload goes with the row. A
 * claim (`claim:<provider>:<token>`) is read by the provider it settles to.
 */
export const keepsBytesOutsideCatalog = (storageProvider: string): boolean =>
  providerOfRow(storageProvider) !== 'bytea'

/**
 * Whether removing a row of `storageProvider` owes its key a delete: a settled
 * row of a store that keeps bytes outside the catalog, or a claim whose writer
 * recorded its send. A claim that never recorded one has put nothing at the
 * key, and whatever is there is not the engine's to delete; its writer, finding
 * the claim gone, sends nothing (`catalog-claim.ts`).
 */
export const owesBytesOnRemoval = (storageProvider: string): boolean =>
  keepsBytesOutsideCatalog(storageProvider) &&
  (!storageProvider.startsWith(CLAIM_PROVIDER_PREFIX) || isSentClaim(storageProvider))

/**
 * What removing a catalog row left to do: `undefined` when there was no row;
 * a `token` when its bytes are owed on THIS store, to delete now and clear with
 * that token; neither when they are owed on another store, or on none.
 */
export type RemovedRow = { readonly token?: string } | undefined

/**
 * Remove `key`'s catalog row in `bucket` (an unattributed binding matches by
 * key alone) and owe its bytes a delete on the store that held them, in ONE
 * transaction (see {@link RemovedRow} for the answer).
 */
export const removeCatalogRowOwingBytes = (
  client: Readonly<PortableDb>,
  store: Readonly<OwingStore>,
  key: string,
  bucket: BucketBinding
): Effect.Effect<RemovedRow, StorageError> =>
  withPromiseTransaction(
    client,
    async (tx): Promise<RemovedRow> => {
      const files = fileStorageMetadataTable()
      // `eq(files.bucket, bucket)` is never true for a NULL binding, so an
      // object with no recorded owner is refused rather than deleted.
      const predicate =
        bucket === UNATTRIBUTED_BUCKET
          ? eq(files.key, key)
          : and(eq(files.key, key), eq(files.bucket, bucket))
      const deleted = await tx
        .delete(files)
        .where(predicate)
        .returning({ provider: files.storageProvider, store: files.store })
      const provider = deleted[0]?.provider
      if (provider === undefined) return undefined
      if (!owesBytesOnRemoval(provider)) return {}
      // Owed where the bytes were written; only the configured store deletes now.
      const owing = owingStoreOf(provider, store, deleted[0]?.store)
      const tokens = await oweByteDeletes(tx, owing, [key])
      const token = tokens.get(key)
      return owing === store.identity && token !== undefined ? { token } : {}
    },
    toStorageError
  ).pipe(Effect.withSpan('storage.remove-catalog-row-owing-bytes'))

/**
 * A provider's `delete` once its row is removed: delete the bytes under the
 * guard (`owed-delete-guard.ts`), and clear the owed entry — while it still
 * holds `token`, the token the removal wrote — once the store confirms, or
 * once a row that took the key since owns the bytes. A write in flight to the
 * key leaves the entry for the next retry, and so does a refusal, which fails
 * the delete as it always did.
 */
export const deleteOwedBytes = (
  client: Readonly<PortableDb>,
  key: string,
  token: string,
  deleteBytes: Effect.Effect<GuardedByteDelete, StorageError>
): Effect.Effect<void, StorageError> =>
  deleteBytes.pipe(
    Effect.flatMap((outcome) =>
      outcome === 'busy'
        ? Effect.void
        : attemptStorage(() => clearOwedDelete(client, key, token)).pipe(
            // effect-swallow: the bytes are gone, which is what the caller asked for; the entry left behind is cleared by the next retry, which finds nothing there. Logged, without the key.
            logThenSwallow((cause) =>
              logError(
                `[storage] a deleted object's owed entry could not be cleared (${storeCodeOf(cause)})`
              )
            )
          )
    )
  )

/** Delete one owed key's bytes; succeeds when the store confirms it, or finds nothing there. */
type DeleteBytes = (key: string) => Effect.Effect<void, StorageError>

/** One owed entry of this store: `'cleared'`, or the store's refusal (a write in flight included). */
const settleOne = (
  client: Readonly<PortableDb>,
  entry: OwedEntry,
  deleteBytes: DeleteBytes
): Effect.Effect<'cleared', StorageError> =>
  // A cheap first look; the live stores' `deleteBytes` repeats it under a claim
  // ({@link deleteBytesUnlessHeld}), which is what makes it race-free.
  attemptStorage(() => rowAt(client, entry.key, entry.store)).pipe(
    Effect.flatMap((row) => {
      // A settled row holds the key again: the bytes there are that row's now.
      if (row === 'settled') return Effect.void
      // A write is in flight: whether its bytes land is not known yet.
      if (row === 'claimed') return Effect.fail(keyInFlight())
      return deleteBytes(entry.key)
    }),
    // Only while the entry still holds the token read before the delete: a
    // debt owed again meanwhile is newer than this attempt, and stays owed.
    Effect.andThen(attemptStorage(() => clearOwedDelete(client, entry.key, entry.token))),
    Effect.as('cleared' as const),
    // Every key's cached transforms go, whatever the outcome: the download
    // path answers from that cache before it reaches storage.
    Effect.ensuring(Effect.sync(() => evictTransformCacheForKey(entry.key)))
  )

/** The deletes owed on one store other than the configured one. */
export interface OwedElsewhere {
  /** The store's identity: its provider and location, never a credential. */
  readonly store: string
  readonly owed: number
}

/** What one pass over owed keys did: how many were cleared, how many stay owed. */
export interface OwedDeletesOutcome {
  readonly cleared: number
  /** The configured store's deletes still owed after the pass, those that wait included. */
  readonly owed: number
  /** Of {@link owed}, the deletes not attempted because their time has not come. */
  readonly waiting: number
  /** The store's error for the first key still owed, as {@link storeErrorLabel} names it. */
  readonly error?: string
  /** The deletes owed on other stores, which this pass did not attempt. */
  readonly elsewhere: readonly OwedElsewhere[]
}

/** Every delete the outcome leaves owed, on this store and on the others. */
export const totalOwed = (outcome: OwedDeletesOutcome): number =>
  outcome.elsewhere.reduce((sum, other) => sum + other.owed, outcome.owed)

/**
 * Try each of `entries` (all of this store, all due): one key the store refuses
 * never keeps the others. `waiting` entries of this store were not attempted.
 */
const settleEntries = (
  client: Readonly<PortableDb>,
  entries: readonly OwedEntry[],
  deleteBytes: DeleteBytes,
  others: { readonly elsewhere: readonly OwedElsewhere[]; readonly waiting: number }
): Effect.Effect<OwedDeletesOutcome> =>
  Effect.forEach(entries, (entry) => Effect.result(settleOne(client, entry, deleteBytes))).pipe(
    Effect.map((results) => {
      const failures = results.flatMap((result) =>
        result._tag === 'Failure' ? [result.failure] : []
      )
      return {
        cleared: results.length - failures.length,
        owed: failures.length + others.waiting,
        waiting: others.waiting,
        ...(failures[0] === undefined ? {} : { error: storeErrorLabel(failures[0]) }),
        elsewhere: others.elsewhere,
      }
    })
  )

/** The current time, as the ledger compares an entry's wait with it. */
const ledgerNow: Effect.Effect<Date> = Clock.currentTimeMillis.pipe(
  Effect.map((millis) => new Date(millis))
)

/** How many of `entries` are owed on each store other than `store`. */
const countElsewhere = (entries: readonly OwedEntry[], store: string): readonly OwedElsewhere[] =>
  [...new Set(entries.map((entry) => entry.store))]
    .filter((other) => other !== store)
    .map((other) => ({
      store: other,
      owed: entries.filter((entry) => entry.store === other).length,
    }))

/**
 * Try to delete the bytes of `keys` owed on `store`, the configured store: a
 * confirmed delete (or nothing there) clears the entry, a refusal leaves it.
 * An entry whose time has not come stays owed, unattempted. Their entries on
 * another store are counted, not attempted. Idempotent, and safe if two
 * passes meet: a second delete of the same bytes finds nothing there, and an
 * entry already cleared is no longer read.
 */
export const settleOwedDeletes = (
  client: Readonly<PortableDb>,
  store: string,
  keys: readonly string[],
  deleteBytes: DeleteBytes
): Effect.Effect<OwedDeletesOutcome, StorageError> =>
  Effect.all([attemptStorage(() => owedEntriesAmong(client, keys)), ledgerNow]).pipe(
    Effect.flatMap(([entries, now]) => {
      const here = entries.filter((entry) => entry.store === store)
      const due = here.filter((entry) => isOwedDeleteDue(entry, now))
      return settleEntries(client, due, deleteBytes, {
        elsewhere: countElsewhere(entries, store),
        waiting: here.length - due.length,
      })
    }),
    Effect.ensuring(Effect.sync(() => keys.forEach(evictTransformCacheForKey))),
    Effect.withSpan('storage.settle-owed-deletes')
  )

/** How many owed keys one retry pass reads: a backlog larger than this drains over several passes. */
const RETRY_BATCH = 1000

/**
 * The line for deletes owed on another store. A named store is carried out
 * once it is configured again; an `<provider>:unknown-location` identity
 * matches no configuration, so its deletes are left to the operator.
 */
const elsewhereLine = ({ store, owed }: { readonly store: string; readonly owed: number }) =>
  isUnknownLocationStore(store)
    ? `[storage] ${String(owed)} stored object(s) owed a delete on a ${providerOfStore(store)} store this server can no longer reach (${store}); they are not carried out automatically: delete them from that store yourself`
    : `[storage] ${String(owed)} stored object(s) owed a delete on another store (${store}); they are carried out once that store is configured again`

/** The lines a pass logs: the configured store's refusals, then each other store's count. */
const logOutcome = (outcome: OwedDeletesOutcome, log: (message: string) => void): void => {
  const refused = outcome.owed - outcome.waiting
  if (refused > 0) {
    log(
      `[storage] ${String(refused)} stored object(s) still owed a delete (${outcome.error ?? 'unknown error'}); the next sweep retries them`
    )
  }
  if (outcome.waiting > 0) {
    log(
      `[storage] ${String(outcome.waiting)} stored object(s) owed a delete wait for an upload that timed out, whose request may still arrive; a sweep carries them out once the wait is over`
    )
  }
  outcome.elsewhere.forEach((other) => log(elsewhereLine(other)))
}

/**
 * Release every stale replace hold before a pass reads the ledger, so the keys
 * a dead replace sent bytes to are owed by then (`replace-hold.ts`). A failure
 * is logged with the store's error code, never a key, and leaves the holds to
 * the next pass or the next write to their key.
 */
const releaseStaleHoldsQuietly = (
  client: Readonly<PortableDb>,
  log: (message: string) => void
): Effect.Effect<void> =>
  Clock.currentTimeMillis.pipe(
    Effect.flatMap((now) => releaseStaleHolds(client, now)),
    // effect-swallow: the owed deletes already recorded are retried regardless; a stale hold left behind is released by the next pass or the next write to its key. Logged, without a key.
    logThenSwallow((cause) =>
      log(
        `[storage] stale replace holds could not be released (${storeCodeOf(cause)}); the next sweep retries them`
      )
    )
  )

/**
 * Retry every byte delete owed on `store`, the configured store, oldest
 * first, passing over (and counting) those whose time has not come, and count
 * the ones owed on any other. Run FIRST by every erasure
 * sweep (scheduled and on demand) and once at boot; it first releases the
 * stale replace holds, owing the keys their dead writers sent bytes to. A
 * failed read of the ledger fails the pass; a store that refuses a key leaves
 * it owed. Both are logged with a count, the store's error code and the other
 * stores' names, never a key.
 */
export const retryOwedDeletes = (
  client: Readonly<PortableDb>,
  store: string,
  deleteBytes: DeleteBytes,
  log: (message: string) => void = logError
): Effect.Effect<OwedDeletesOutcome, StorageError> =>
  releaseStaleHoldsQuietly(client, log).pipe(
    Effect.andThen(ledgerNow),
    Effect.flatMap((now) =>
      attemptStorage(() =>
        Promise.all([
          oldestOwedOn(client, store, RETRY_BATCH, now),
          owedElsewhere(client, store),
          owedWaitingOn(client, store, now),
        ])
      )
    ),
    Effect.flatMap(([entries, elsewhere, waiting]) =>
      settleEntries(client, entries, deleteBytes, { elsewhere, waiting })
    ),
    Effect.tap((outcome) => Effect.sync(() => logOutcome(outcome, log))),
    Effect.withSpan('storage.retry-owed-deletes')
  )
