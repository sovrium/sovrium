/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guard every owed byte delete runs under on a store that keeps bytes
 * outside the catalog (`owed-deletes.ts`): the bytes at a key are deleted only
 * while no catalog row owns them, and no writer can take the key between that
 * check and the delete.
 */

import { inArray } from 'drizzle-orm'
import { Clock, Effect } from 'effect'
import { StorageError, UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { areDifferentStores } from '@/domain/kernel/identity/store-identity'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { logError } from '@/infrastructure/logging/logger'
import {
  CLAIM_PROVIDER_PREFIX,
  claimProviderOf,
  releaseClaim,
  type CatalogClaim,
} from './catalog-claim'
import { insertFileMetadataOnly } from './catalog-guards'
import { findOtherStoredSpelling } from './key-spelling-catalog'
import { releaseStaleClaim } from './owed-claims'
import { isReplaceHeld, releaseHoldQuietly, takeGuardHold } from './replace-hold'
import { attemptStorage, logThenSwallow, storeCodeOf, type DriverCall } from './storage-attempt'
import type { OwingStore } from './store-identity'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * What a guarded byte delete did: `deleted` (or nothing was there), `held` (a
 * settled row owns the bytes now, so they stay and nothing is owed), `busy` (a
 * write to the key is in flight, so they stay and the delete stays owed).
 */
export type GuardedByteDelete = 'deleted' | 'held' | 'busy'

/** The refusal a retry reads as "still owed" while a write to the key is in flight. */
export const keyInFlight = (): StorageError =>
  new StorageError({
    cause: Object.assign(new Error('a write to the key is in flight'), { code: 'KEY_IN_FLIGHT' }),
  })

/**
 * Whether `key` holds no row, a settled row, or a claim of a write in flight.
 * Asked for one `store`, a settled row that recorded a store CERTAINLY
 * different from it (two different marks) is `elsewhere`: its bytes are
 * there, and whatever this store keeps at the key is no row's. Any other row
 * is `settled` on every store: one written before stores were recorded, or
 * one whose store may be this one under another name (an object store's
 * endpoint renamed, a folder's former path), whose bytes a delete must keep.
 */
export const rowAt = async (
  client: Readonly<PortableDb>,
  key: string,
  store?: string
): Promise<RowAtKey> => (await rowsAt(client, [key], store)).get(key) ?? 'none'

/** What {@link rowAt} answers of a key. */
export type RowAtKey = 'none' | 'settled' | 'claimed' | 'elsewhere'

/** {@link rowAt} for each of `keys`, asked in one statement; a key that holds no row is absent. */
export const rowsAt = async (
  client: Readonly<PortableDb>,
  keys: readonly string[],
  store?: string
): Promise<ReadonlyMap<string, RowAtKey>> => {
  const files = fileStorageMetadataTable()
  const rows = await client
    .select({ key: files.key, provider: files.storageProvider, store: files.store })
    .from(files)
    .where(inArray(files.key, [...keys]))
  return new Map(
    rows.map((row): readonly [string, RowAtKey] => {
      if (row.provider.startsWith(CLAIM_PROVIDER_PREFIX)) return [row.key, 'claimed']
      const elsewhere = store !== undefined && areDifferentStores(row.store, store)
      return [row.key, elsewhere ? 'elsewhere' : 'settled']
    })
  )
}

/**
 * What a row found at the key means for its bytes: a settled row owns them; a
 * claim is a write in flight, and a row gone by the time it is read is a
 * delete in flight, so the delete stays owed and the next pass decides.
 */
const ownerOf = (row: RowAtKey): GuardedByteDelete => (row === 'settled' ? 'held' : 'busy')

/** The key a guarded delete is for, its delete, and the instant it looks at holds. */
interface ForeignRowDelete {
  readonly key: string
  readonly deleteBytes: DriverCall<unknown>
  readonly nowMs: number
}

/**
 * The bytes at `key` while its row records another store: no row's, so they
 * go, unless a replace in flight holds the key, whose bytes may be landing
 * here (it re-keys the row to this store once they are in place).
 *
 * The guard first commits a hold of its own (`replace-hold.ts`), THEN looks
 * for a live replace hold, THEN reads the row again, in that order: a replace
 * that took its hold before the look is seen and the guard backs off (`busy`);
 * one that took it after refuses at the guard's hold before it sends; one
 * whose row step already ran shows on the second read, and its bytes are kept
 * (`held`). The guard's hold is released on every road and owes nothing.
 */
const deleteUnderForeignRow = (
  client: Readonly<PortableDb>,
  store: Readonly<OwingStore>,
  { key, deleteBytes, nowMs }: ForeignRowDelete
): Effect.Effect<GuardedByteDelete, StorageError> =>
  Effect.acquireUseRelease(
    attemptStorage(() => takeGuardHold(client as PortableDb, { key, store: store.identity })),
    () =>
      isReplaceHeld(client as PortableDb, key, store, nowMs).pipe(
        Effect.flatMap((replacing) =>
          replacing
            ? Effect.succeed('busy' as const)
            : attemptStorage(() => rowAt(client, key, store.identity)).pipe(
                Effect.flatMap((row) =>
                  row === 'elsewhere'
                    ? attemptStorage(deleteBytes).pipe(Effect.as('deleted' as const))
                    : Effect.succeed(ownerOf(row))
                )
              )
        )
      ),
    (hold) => releaseHoldQuietly(client, hold, false)
  )

/** Remove the guard's own claim; a failure is logged without the key, and the claim goes stale. */
const releaseGuardClaim = (
  client: Readonly<PortableDb>,
  claim: CatalogClaim
): Effect.Effect<void> =>
  attemptStorage(() => releaseClaim(client as PortableDb, claim)).pipe(
    // effect-swallow: the bytes are already settled; a hold left behind is an invisible claim the next write to the key releases once stale. Logged, without the key.
    logThenSwallow((cause) =>
      logError(`[storage] the hold of an owed delete could not be released (${storeCodeOf(cause)})`)
    )
  )

/**
 * Delete the bytes at `key` unless a catalog row owns them, atomically with
 * respect to every writer. The check and the delete run under a CLAIM on the
 * key — the same insert-only row a writer takes before it stores bytes at a
 * free key (`claim-then-check.ts`) — so no writer can claim the key, or a
 * second spelling of it on a store that folds them, between the check and the
 * delete: it finds the claim and refuses, which costs it a retry and never its
 * bytes. A row already there decides instead: a settled one owns the bytes
 * (`held`), a claim is a write in flight whose outcome is not known yet
 * (`busy`). A claim this guard left when its process died is released once
 * stale, as a writer's is; a stale writer's claim that recorded its send owes
 * the key on release (`owed-claims.ts`), and this delete then carries it out.
 *
 * The stale release runs only when the claim finds the key taken: a stale claim
 * AT the key is the only one in this guard's way (the key is unique, and the
 * spelling look ignores stale claims), and a stale hold blocks nothing (every
 * hold look counts live holds only). So a free key, the common case, costs no
 * release; a stale hold left at it is released, its debt owed, by the next
 * owed-delete sweep (`releaseStaleHolds`) or the next write to the key. A purge
 * runs this guard once per stored file, which is why the two statements count.
 */
export const deleteBytesUnlessHeld = (
  client: Readonly<PortableDb>,
  store: Readonly<OwingStore>,
  key: string,
  deleteBytes: DriverCall<unknown>
): Effect.Effect<GuardedByteDelete, StorageError> =>
  Effect.gen(function* () {
    const db = client as PortableDb
    const now = yield* Clock.currentTimeMillis
    const token = yield* Effect.sync(() => crypto.randomUUID())
    const marker = claimProviderOf(store.provider, token)
    // Never sent, so it owes nothing on release: it names nobody.
    const claim: CatalogClaim = { key, provider: store.provider, marker, organizationId: null }
    const hold = { key, mimeType: 'application/octet-stream', size: 0, storageProvider: marker }
    const takeClaim = attemptStorage(() =>
      insertFileMetadataOnly(db, { ...hold, bucket: UNATTRIBUTED_BUCKET })
    )
    return yield* Effect.acquireUseRelease(
      takeClaim.pipe(
        Effect.filterOrElse(
          (inserted) => inserted !== 'taken',
          () => releaseStaleClaim(client, key, now, store).pipe(Effect.andThen(takeClaim))
        )
      ),
      (inserted): Effect.Effect<GuardedByteDelete, StorageError> =>
        inserted === 'taken'
          ? attemptStorage(() => rowAt(client, key, store.identity)).pipe(
              Effect.flatMap((row) =>
                row === 'elsewhere'
                  ? deleteUnderForeignRow(client, store, { key, deleteBytes, nowMs: now })
                  : Effect.succeed(ownerOf(row))
              )
            )
          : attemptStorage(() => findOtherStoredSpelling(db, key, store, now)).pipe(
              Effect.flatMap((other) =>
                other === undefined
                  ? attemptStorage(deleteBytes).pipe(Effect.as('deleted' as const))
                  : // Another spelling lands on the same object: its row decides.
                    attemptStorage(() => rowAt(client, other.key)).pipe(Effect.map(ownerOf))
              )
            ),
      (inserted) => (inserted === 'taken' ? Effect.void : releaseGuardClaim(client, claim))
    )
  }).pipe(Effect.withSpan('storage.delete-bytes-unless-held'))
