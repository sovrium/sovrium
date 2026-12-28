/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Claim a free key, THEN check the other spellings of it: the order that
 * serialises writers across processes without a lock.
 *
 * Nothing in the catalog is unique by comparison form, so two new keys that
 * are spellings of each other (`Brief.txt`, `brief.txt`), written at the same
 * moment by two processes sharing one store and one catalog, could both check,
 * both find the other absent, and both land on the one file a folding disk
 * keeps for them. The in-process spelling lock cannot see the other process.
 *
 * So each writer first inserts its own claim row — committed on its own, before
 * anything else — and only then looks for another spelling, claims included
 * (`findOtherStoredSpelling` sees a live claim). Of two such writers, the
 * second to check always runs after the first one's claim is committed, so at
 * least one of them sees the other: they can never both write. Both may refuse,
 * which costs a retry and never data. A writer that finds another spelling
 * releases its own claim, exactly its own (the marker), and refuses with the
 * answer the stored key would give; no byte has been written by then.
 *
 * The same order serialises a claim against a replace in flight onto a stored
 * file (`replace-hold.ts`): the replace commits its hold, then reads its row
 * again; the claim commits, then looks for a live hold. A claim that finds one
 * releases itself and refuses with the answer the replaced file would give.
 */

import { Clock, Effect } from 'effect'
import {
  storageKeyTaken,
  storageObjectNotFound,
} from '@/application/ports/services/storage-service'
import { logError } from '@/infrastructure/logging/logger'
import { bucketBindingPermitsWrite, type CatalogWrite } from './bytea-adapter'
import { claimProviderOf, releaseClaim, type CatalogClaim } from './catalog-claim'
import { assertNoOtherSpelling, insertFileMetadataOnly, type SpellingStore } from './catalog-guards'
import { filedWrite } from './filed-write'
import { findLiveHold } from './replace-hold'
import { attemptStorage, logThenSwallow, toStorageError } from './storage-attempt'
import type { StorageError } from '@/application/ports/services/storage-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** Remove `claim`, and only it; a failure is logged, never raised over the write's own answer. */
export const releaseClaimQuietly = (client: PortableDb, claim: CatalogClaim): Effect.Effect<void> =>
  attemptStorage(() => releaseClaim(client, claim)).pipe(
    // effect-swallow: the write already answers for itself; a claim left behind is released by the next write to the key once stale, and is ignored by the spelling check by then. Logged.
    logThenSwallow((cause) => logError('[storage] a claimed key could not be released', cause))
  )

/**
 * A key a replace in flight holds, in the answer the replaced file would give:
 * taken when its bucket is one this write may record, else the not-found every
 * write gets for another bucket's file, which is never told apart from an
 * absent one.
 */
const refuseHeld = (
  catalog: CatalogWrite,
  holdBucket: string | null
): Effect.Effect<never, StorageError> =>
  Effect.fail(
    toStorageError(
      bucketBindingPermitsWrite(catalog.bucket, holdBucket)
        ? storageKeyTaken(catalog.key)
        : storageObjectNotFound(catalog.key)
    )
  )

/**
 * Claim `catalog.key` with a row of this writer's own marker, then refuse if
 * a replace in flight holds the key, or another spelling of the key is stored
 * or being written. `undefined` when the key itself is already taken — a row
 * or another writer's claim — in which case nothing was inserted. The claim
 * comes back only once both checks have passed; a refusal releases it.
 */
export const claimThenCheck = (
  client: PortableDb,
  catalog: CatalogWrite,
  store: Readonly<SpellingStore>
): Effect.Effect<CatalogClaim | undefined, StorageError> =>
  Effect.gen(function* () {
    const token = yield* Effect.sync(() => crypto.randomUUID())
    const claim: CatalogClaim = {
      key: catalog.key,
      provider: catalog.storageProvider,
      marker: claimProviderOf(catalog.storageProvider, token),
      organizationId: catalog.organizationId ?? null,
    }
    const inserted = yield* filedWrite(client, claim.organizationId, (db) =>
      insertFileMetadataOnly(db, { ...catalog, storageProvider: claim.marker })
    )
    if (inserted === 'taken') return undefined
    const now = yield* Clock.currentTimeMillis
    const hold = yield* findLiveHold(client, catalog.key, store, now).pipe(
      Effect.tapError(() => releaseClaimQuietly(client, claim))
    )
    if (hold !== undefined) {
      yield* releaseClaimQuietly(client, claim)
      return yield* refuseHeld(catalog, hold.bucket)
    }
    yield* assertNoOtherSpelling(client, catalog.key, catalog.bucket, store).pipe(
      Effect.tapError(() => releaseClaimQuietly(client, claim))
    )
    return claim
  }).pipe(Effect.withSpan('storage.claim-then-check'))
