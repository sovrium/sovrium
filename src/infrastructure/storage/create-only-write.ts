/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write that replaces nothing (`upload` in `create-only` mode): it fails, and
 * leaves what is there unchanged, when anything is stored at its key — an
 * object in the store, catalogued or not, or a catalog row. A caller that judged a key free uses it so that a file stored there
 * between that judgement and the write is kept.
 */

import { Clock, Effect } from 'effect'
import {
  storageKeyTaken,
  storageObjectNotFound,
} from '@/application/ports/services/storage-service'
import { bucketBindingPermitsWrite, readFileMetadata, type CatalogWrite } from './bytea-adapter'
import { recordClaimSend, settleClaim } from './catalog-claim'
import { assertNoOtherSpelling, type SpellingStore } from './catalog-guards'
import { claimThenCheck, releaseClaimQuietly } from './claim-then-check'
import { oweBytesWithoutRow, releaseStaleClaim, releaseUnconfirmedWrite } from './owed-claims'
import { attemptStorage, toStorageError, type DriverCall } from './storage-attempt'
import type { OwingStore } from './store-identity'
import type { BucketBinding, StorageError } from '@/application/ports/services/storage-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The refusal of a create-only write at a key that holds something, in the
 * shape the stored object itself would answer: the not-found every write gets
 * when the catalog binds it to a bucket this write could not record (another
 * bucket's object is never told apart from an absent one), else the taken
 * marker — an object of this write's own binding, or one no row records.
 */
const refuseTaken = (
  client: PortableDb,
  key: string,
  bucket: BucketBinding
): Effect.Effect<never, StorageError> =>
  attemptStorage(() => readFileMetadata(client, key)).pipe(
    Effect.flatMap((row) =>
      Effect.fail(
        toStorageError(
          row === undefined || bucketBindingPermitsWrite(bucket, row.bucket)
            ? storageKeyTaken(key)
            : storageObjectNotFound(key)
        )
      )
    )
  )

/**
 * A store's conditional write of the bytes (`written`, or `taken` when
 * something is stored at the key). Once the store has reported the key free,
 * and just before the bytes go, it calls `recordSend`, which records the send
 * on the write's claim: it answers `false` when the claim is no longer there,
 * and the write then sends nothing and answers `taken`, the key being another
 * writer's by then. An error before `recordSend` (the store unreachable at its
 * check, a signing failure) means no byte was sent.
 */
export type SendingWrite = (recordSend: () => Promise<boolean>) => DriverCall<'written' | 'taken'>

/**
 * Create-only for a provider that keeps the bytes outside the catalog (S3,
 * local): the key is claimed with an insert-only row, which refuses when a row
 * or another writer's claim is there; then the other spellings of the key are
 * checked (`claim-then-check.ts`); then the bytes are created only where
 * nothing is stored (`writeBytes`, the store's own conditional write, which
 * records its send on the claim); then the claim settles into the row. Bytes
 * found at the key release the claim, owe nothing, and are left as they are. A
 * write that errors after recording its send has an unknown outcome, so its
 * key is owed a delete as its claim is withdrawn (`owed-claims.ts`), one that
 * waits ten minutes when the write gave up on its request at the deadline;
 * one that errors before owes nothing. A claim removed while the bytes were on
 * their way (released as stale, or taken by a delete or an erasure) refuses,
 * and owes the key, whether the write then confirmed or failed: the removal
 * may have run its own delete before the bytes landed.
 */
export const createOnlyOutsideCatalog = (input: {
  /** The catalog's database. */
  readonly client: PortableDb
  readonly catalog: CatalogWrite
  readonly store: Readonly<OwingStore>
  readonly writeBytes: SendingWrite
}): Effect.Effect<void, StorageError> =>
  Effect.gen(function* () {
    const { client } = input
    const { key, bucket } = input.catalog
    // A claim whose writer died is released, so a crash never blocks the key.
    const now = yield* Clock.currentTimeMillis
    yield* releaseStaleClaim(client, key, now, input.store)
    const claim = yield* claimThenCheck(client, input.catalog, input.store)
    if (claim === undefined) return yield* refuseTaken(client, key, bucket)
    // Whether the send was recorded, read if the write fails: its bytes may then
    // land even once the claim is gone, and are owed whoever removed it.
    const send = { recorded: false }
    const recordSend = () =>
      recordClaimSend(client, claim).then((recorded) => {
        send.recorded = recorded
        return recorded
      })
    const bytes = yield* attemptStorage(input.writeBytes(recordSend)).pipe(
      Effect.tapError((error) =>
        releaseUnconfirmedWrite(client, claim, input.store, {
          failure: error,
          sendRecorded: send.recorded,
        })
      )
    )
    if (bytes === 'taken') {
      yield* releaseClaimQuietly(client, claim)
      return yield* refuseTaken(client, key, bucket)
    }
    if (yield* attemptStorage(() => settleClaim(client, claim))) return
    // The bytes landed, but the claim is gone (released as stale,
    // or taken by a delete or an erasure that may have deleted before they
    // landed): they are owed here, whoever else owed the key.
    yield* oweBytesWithoutRow(client, claim, input.store)
    return yield* refuseTaken(client, key, bucket)
  }).pipe(Effect.withSpan('storage.create-only-outside-catalog'))

/** Create-only for the database provider: the row and its payload in one insert-only road. */
export const createOnlyInCatalog = (input: {
  /** The catalog's database. */
  readonly client: PortableDb
  readonly key: string
  readonly bucket: BucketBinding
  readonly store: Readonly<SpellingStore>
  readonly insert: DriverCall<'written' | 'taken'>
}): Effect.Effect<void, StorageError> =>
  assertNoOtherSpelling(input.client, input.key, input.bucket, input.store).pipe(
    Effect.andThen(attemptStorage(input.insert)),
    Effect.flatMap((written) =>
      written === 'written' ? Effect.void : refuseTaken(input.client, input.key, input.bucket)
    ),
    Effect.withSpan('storage.create-only-in-catalog')
  )
