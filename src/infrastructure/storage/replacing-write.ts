/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A replacing write (`upload` in `replace` mode) for a provider that keeps the
 * bytes outside the catalog (S3, local).
 *
 * A key whose catalog row exists at the check, in a binding this write may
 * record, is replaced under a HOLD on the key (`replace-hold.ts`): bytes, then
 * an update of that settled row by its id, never an insert; a row gone or
 * replaced meanwhile answers a conflict, owing the bytes when they were sent,
 * and a create of the key is refused while the hold lives. A key
 * the check finds FREE is CLAIMED first ({@link claimProviderOf}): the row is
 * inserted, never upserted, before any byte is stored. A create-only write
 * racing it then loses the row race and refuses, as it already does; and when
 * this write loses it — a row appeared after the check — it refuses in the
 * not-found shape and stores nothing, so a row another writer created never
 * ends up describing this write's bytes. Bytes that cannot be stored release
 * the claim. The other spellings are checked only once the claim is held, so
 * two processes sharing one store and one catalog never both write two
 * spellings of one key (`claim-then-check.ts`).
 */

import { Clock, Effect, Ref } from 'effect'
import {
  storageFileBusy,
  storageFileRemovedDuringReplace,
  storageObjectNotFound,
} from '@/application/ports/services/storage-service'
import { DATABASE_STORE_IDENTITY } from '@/domain/kernel/identity/store-identity'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { logError } from '@/infrastructure/logging/logger'
import {
  bucketBindingPermitsWrite,
  readFileMetadata,
  updateSettledFileMetadata,
  type CatalogWrite,
} from './bytea-adapter'
import {
  recordClaimSend,
  settleClaim,
  withdrawSettledClaim,
  type CatalogClaim,
} from './catalog-claim'
import { assertNoOtherSpelling } from './catalog-guards'
import { claimThenCheck, releaseClaimQuietly } from './claim-then-check'
import {
  oweBytesWithoutRow,
  owedWaitAfter,
  releaseStaleClaim,
  releaseUnconfirmedWrite,
} from './owed-claims'
import { rowAt } from './owed-delete-guard'
import { oweByteDeletes } from './owed-ledger'
import {
  isGuardHeld,
  recordHoldSend,
  releaseHoldQuietly,
  takeHold,
  type ReplaceHold,
} from './replace-hold'
import { attemptStorage, logThenSwallow, toStorageError, type DriverCall } from './storage-attempt'
import type { OwingStore } from './store-identity'
import type { StorageError } from '@/application/ports/services/storage-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** Another bucket's key, or one another writer took: never told apart from an absent one. */
const refuseAsAbsent = (key: string): Effect.Effect<never, StorageError> =>
  Effect.fail(toStorageError(storageObjectNotFound(key)))

/**
 * Bytes written beside their key, not yet at it: `commit` moves them into
 * place, `discard` removes them. What a store that can move a file in one step
 * (a local disk) offers, so a write is placed only once its claim is settled.
 */
export interface StagedWrite {
  readonly commit: () => Promise<void>
  readonly discard: () => Promise<void>
}

/** Remove staged bytes; a failure is logged, and leaves a file no listing shows. */
const discardQuietly = (staged: StagedWrite): Effect.Effect<void> =>
  attemptStorage(staged.discard).pipe(
    // effect-swallow: the write already answers for itself; a staged file sits under a fresh random name no listing shows. Logged.
    logThenSwallow((cause) => logError('[storage] staged bytes could not be removed', cause))
  )

/**
 * Staged bytes that could not be moved to their key after the claim settled:
 * they are removed, and so is the row the claim settled into, so no row is
 * left describing a file that is not there. Either failure is logged.
 */
const abandonSettled = (
  client: PortableDb,
  staged: StagedWrite,
  claim: CatalogClaim
): Effect.Effect<void> =>
  discardQuietly(staged).pipe(
    Effect.andThen(attemptStorage(() => withdrawSettledClaim(client, claim))),
    // effect-swallow: the failed move already answers for the write; a row left behind is replaced by the next write to the key. Logged.
    logThenSwallow((cause) =>
      logError('[storage] a settled key with no bytes could not be removed', cause)
    )
  )

/**
 * Bytes that landed after their row may have gone: a delete or an erasure that
 * removed the row in between ran before they were in place, and left them
 * described by nothing. A key that no longer holds a settled row is owed a
 * delete here (`owed-claims.ts`), answering `owed`; a settled row keeps them
 * (`held`). A failed look is owed too (`unread`): the guard every retry runs
 * keeps a live row's bytes.
 */
const oweUnlessSettled = (
  client: PortableDb,
  store: Readonly<OwingStore>,
  key: string
): Effect.Effect<'held' | 'owed' | 'unread'> =>
  attemptStorage(() => rowAt(client, key, store.identity)).pipe(
    Effect.flatMap((row) =>
      row === 'settled'
        ? Effect.succeed('held' as const)
        : oweBytesWithoutRow(client, key, store).pipe(Effect.as('owed' as const))
    ),
    Effect.catch(() => oweBytesWithoutRow(client, key, store).pipe(Effect.as('unread' as const)))
  )

/** A replace whose row went while its bytes were on their way: a conflict, naming nothing. */
const removedMeanwhile: Effect.Effect<never, StorageError> = Effect.fail(
  toStorageError(storageFileRemovedDuringReplace())
)

/**
 * A replace that found the owed-delete guard removing another store's copy at
 * its key: a conflict, with nothing sent and nothing owed; trying again works.
 */
const busyMeanwhile: Effect.Effect<never, StorageError> = Effect.fail(
  toStorageError(storageFileBusy())
)

/**
 * Whether a settled row is at `key` now; a look that fails answers `true`, so a
 * failed row step keeps its own error rather than claim a removal it did not see.
 */
const settledAt = (client: PortableDb, key: string): Effect.Effect<boolean> =>
  attemptStorage(() => rowAt(client, key)).pipe(
    Effect.map((row) => row === 'settled'),
    // effect-swallow: the answer only chooses between the row step's own error and the conflict; the bytes are owed by the hold's release either way.
    Effect.orElseSucceed(() => true)
  )

/**
 * The store a row's bytes are on when it is not the one this write sends to:
 * the row recorded another store (a change of storage since it was written).
 * A row that recorded no store, or the database's own, owes nothing there.
 */
const foreignStoreOf = (recorded: string | null, catalog: CatalogWrite): string | undefined =>
  recorded === null || recorded === DATABASE_STORE_IDENTITY || recorded === catalog.store
    ? undefined
    : recorded

/**
 * The row step of a replace: update the settled row `rowId` to describe the
 * bytes just written, on the store they went to. When the row's bytes were on
 * another store (`previousStore`), those are no row's once it is replaced, so
 * their delete is owed there, in the SAME transaction as the update.
 */
const updateRowOwingOldStore = (
  client: PortableDb,
  catalog: CatalogWrite,
  rowId: string,
  previousStore: string | undefined
): Effect.Effect<number, StorageError> => {
  const owed = previousStore
  return owed === undefined
    ? attemptStorage(() => updateSettledFileMetadata(client, catalog, rowId))
    : withPromiseTransaction(
        client,
        async (tx) => {
          const updated = await updateSettledFileMetadata(tx as PortableDb, catalog, rowId)
          if (updated > 0) await oweByteDeletes(tx, owed, [catalog.key])
          return updated
        },
        toStorageError
      )
}

/**
 * A hold this replace took, and whether it recorded its send: what its release
 * owes on, even once the hold row itself was released as stale meanwhile. And
 * the store it writes to, whose spellings a guard hold is looked for under.
 */
interface HeldReplace {
  readonly hold: ReplaceHold
  readonly sent: Ref.Ref<boolean>
  /** Set when the byte write gave up on a request still in flight: the owed delete waits until then. */
  readonly wait: Ref.Ref<Date | undefined>
  readonly store: Readonly<OwingStore>
}

/** A replace of the settled row `rowId` the check read at `catalog.key`. */
interface SettledReplace {
  readonly catalog: CatalogWrite
  readonly rowId: string
  readonly writeBytes: DriverCall<unknown>
}

/**
 * The replace under its hold. Hold, then check: the row is read again, and a
 * row gone or replaced by another (another id at the key) is a conflict with
 * nothing sent; so is a live guard hold at the key (the owed-delete guard is
 * removing another store's copy there, `owed-delete-guard.ts`), which the
 * replace refuses at before it sends a byte. The send is recorded on the hold just before the bytes go; a
 * hold gone by then (released as stale) sends nothing. The row step updates
 * the row by the id the check read, never by key alone: 0 rows means a delete
 * or an erasure removed it while the bytes were on their way, a conflict. A
 * row step that fails is a conflict too once no settled row is at the key; a
 * byte write that fails keeps its own error. Whatever is owed is owed by the
 * hold's release (`releaseHold`), before the key is free again.
 */
const replaceUnderHold = (
  client: PortableDb,
  { hold, sent, wait, store }: HeldReplace,
  { catalog, rowId, writeBytes }: SettledReplace
): Effect.Effect<void, StorageError> =>
  Effect.gen(function* () {
    const row = yield* attemptStorage(() => readFileMetadata(client, catalog.key))
    if (row?.id !== rowId) return yield* removedMeanwhile
    const now = yield* Clock.currentTimeMillis
    if (yield* isGuardHeld(client, catalog.key, store, now)) return yield* busyMeanwhile
    if (!(yield* attemptStorage(() => recordHoldSend(client, hold)))) return yield* removedMeanwhile
    yield* Ref.set(sent, true)
    yield* attemptStorage(writeBytes).pipe(
      Effect.tapError((error) =>
        owedWaitAfter(error).pipe(Effect.flatMap((notBefore) => Ref.set(wait, notBefore)))
      )
    )
    const updated = yield* updateRowOwingOldStore(
      client,
      catalog,
      rowId,
      foreignStoreOf(row.store, catalog)
    ).pipe(
      Effect.catch((error) =>
        settledAt(client, catalog.key).pipe(
          Effect.flatMap((held) => (held ? Effect.fail(error) : removedMeanwhile))
        )
      )
    )
    if (updated === 0) return yield* removedMeanwhile
  })

/**
 * Replace the bytes of a key whose settled row the check found (`rowId`), then
 * update that row: never re-create it. The key is held from before any byte is
 * sent until the write answers (`replace-hold.ts`), so no create of it lands
 * under the replace; the hold is released on every road, owing the key first
 * when its bytes were sent and no settled row holds it.
 */
const replaceSettledRow = (
  client: PortableDb,
  store: Readonly<OwingStore>,
  replace: SettledReplace
): Effect.Effect<void, StorageError> =>
  Effect.acquireUseRelease(
    attemptStorage(() =>
      takeHold(client, {
        key: replace.catalog.key,
        store: store.identity,
        bucket: replace.catalog.bucket,
      })
    ).pipe(
      Effect.zipWith(
        Effect.all([Ref.make(false), Ref.make<Date | undefined>(undefined)]),
        (hold, [sent, wait]) => ({ hold, sent, wait, store })
      )
    ),
    (held) => replaceUnderHold(client, held, replace),
    ({ hold, sent, wait }) =>
      Effect.all([Ref.get(sent), Ref.get(wait)]).pipe(
        Effect.flatMap(([wasSent, notBefore]) =>
          releaseHoldQuietly(client, hold, wasSent, notBefore)
        )
      )
  )

/**
 * Store the bytes of a claimed key, releasing the claim when they cannot be
 * stored. Bytes written straight to the key are recorded on the claim first
 * ({@link recordClaimSend}), so a write whose answer is lost, or whose writer
 * dies, owes the key a delete (`owed-claims.ts`); a claim gone by then is no
 * longer this write's, and nothing is sent. Staged bytes reach the key only
 * once the claim is settled, so they are never recorded: a writer whose claim
 * went stale while it wrote — and was taken by a newer writer — finds no claim
 * to settle, and its bytes are discarded instead of landing over the newer
 * writer's. Bytes that land once their claim or row is gone are owed by the
 * write itself ({@link oweUnlessSettled}).
 */
const storeClaimed = (
  client: PortableDb,
  store: Readonly<OwingStore>,
  bytes: { readonly write: DriverCall<unknown> } | { readonly stage: () => Promise<StagedWrite> },
  claim: CatalogClaim
): Effect.Effect<void, StorageError> => {
  const release = releaseClaimQuietly(client, claim)
  // A claim released as stale meanwhile is no longer this write's row, even
  // when another writer has claimed the key since: the markers differ.
  const settle = attemptStorage(() => settleClaim(client, claim))
  if ('write' in bytes) {
    const unconfirmed = (sendRecorded: boolean) => (failure: unknown) =>
      releaseUnconfirmedWrite(client, claim, store, { failure, sendRecorded })
    return attemptStorage(() => recordClaimSend(client, claim)).pipe(
      Effect.tapError(unconfirmed(false)),
      Effect.flatMap((recorded) =>
        recorded
          ? attemptStorage(bytes.write).pipe(
              Effect.tapError(unconfirmed(true)),
              Effect.andThen(settle),
              Effect.flatMap((settled) =>
                settled
                  ? Effect.void
                  : // The bytes landed after the claim went: owed here.
                    oweBytesWithoutRow(client, claim.key, store).pipe(
                      Effect.andThen(refuseAsAbsent(claim.key))
                    )
              )
            )
          : refuseAsAbsent(claim.key)
      )
    )
  }
  return attemptStorage(bytes.stage).pipe(
    Effect.tapError(() => release),
    Effect.flatMap((staged) =>
      settle.pipe(
        Effect.tapError(() => discardQuietly(staged)),
        Effect.flatMap((settled) =>
          settled
            ? attemptStorage(staged.commit).pipe(
                Effect.tapError(() => abandonSettled(client, staged, claim)),
                Effect.andThen(oweUnlessSettled(client, store, claim.key)),
                Effect.asVoid
              )
            : discardQuietly(staged).pipe(Effect.andThen(refuseAsAbsent(claim.key)))
        )
      )
    )
  )
}

/**
 * The replacing write: `writeBytes` stores the bytes, overwriting what is
 * there. See the module comment for the claim it takes on a free key.
 * `readRow` is the check (the catalog row at the key, a claim reading as
 * none): the seam a test places another writer behind.
 */
export const replaceOutsideCatalog = (input: {
  /** The catalog's database. */
  readonly client: PortableDb
  readonly catalog: CatalogWrite
  readonly store: Readonly<OwingStore>
  readonly writeBytes: DriverCall<unknown>
  /** Write the bytes beside the key for a claimed write; absent, a claimed write uses `writeBytes`. */
  readonly stageBytes?: () => Promise<StagedWrite>
  readonly readRow?: (key: string) => ReturnType<typeof readFileMetadata>
}): Effect.Effect<void, StorageError> =>
  Effect.gen(function* () {
    const { client } = input
    const { key, bucket } = input.catalog
    const now = yield* Clock.currentTimeMillis
    yield* releaseStaleClaim(client, key, now, input.store)
    // A claim is invisible here: a key another writer is claiming reads as free.
    const readRow = input.readRow ?? ((rowKey: string) => readFileMetadata(client, rowKey))
    const row = yield* attemptStorage(() => readRow(key))
    if (!bucketBindingPermitsWrite(bucket, row?.bucket)) return yield* refuseAsAbsent(key)
    if (row !== undefined) {
      // The row is settled and visible to every other writer's check: no claim needed.
      yield* assertNoOtherSpelling(client, key, bucket, input.store)
      return yield* replaceSettledRow(client, input.store, {
        catalog: input.catalog,
        rowId: row.id,
        writeBytes: input.writeBytes,
      })
    }
    // A free key: claim it, then check the other spellings (`claim-then-check.ts`).
    const claim = yield* claimThenCheck(client, input.catalog, input.store)
    if (claim === undefined) return yield* refuseAsAbsent(key)
    const { stageBytes } = input
    return yield* storeClaimed(
      client,
      input.store,
      stageBytes === undefined ? { write: input.writeBytes } : { stage: stageBytes },
      claim
    )
  }).pipe(Effect.withSpan('storage.replace-outside-catalog'))
