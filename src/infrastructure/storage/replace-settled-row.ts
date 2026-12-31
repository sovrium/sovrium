/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The replace of a key whose settled row the check found, for a provider that
 * keeps the bytes outside the catalog: bytes, then an update of that row by its
 * id, under a hold on the key (`replace-hold.ts`). A key the check found free
 * is claimed instead (`replacing-write.ts`).
 */

import { Clock, Effect, Ref } from 'effect'
import {
  storageFileBusy,
  storageFileRemovedDuringReplace,
} from '@/application/ports/services/storage-service'
import { DATABASE_STORE_IDENTITY } from '@/domain/kernel/identity/store-identity'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { readFileMetadata, updateSettledFileMetadata, type CatalogWrite } from './bytea-adapter'
import { filedWrite } from './filed-write'
import { owedWaitAfter } from './owed-claims'
import { rowAt } from './owed-delete-guard'
import { oweByteDeletes } from './owed-ledger'
import {
  isGuardHeld,
  recordHoldSend,
  releaseHoldQuietly,
  takeHold,
  type ReplaceHold,
} from './replace-hold'
import { attemptStorage, toStorageError, type DriverCall } from './storage-attempt'
import type { OwingStore } from './store-identity'
import type { StorageError } from '@/application/ports/services/storage-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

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

/** The settled row a replace found: which one, and whose file it describes. */
export interface ReplacedRow {
  readonly id: string
  readonly organizationId: string | null
}

/**
 * The customer organisation a replaced file is of: its row's, which a replace
 * never changes, else the one the write is made for.
 */
const fileOwnerOf = (row: ReplacedRow, catalog: CatalogWrite): string | null =>
  row.organizationId ?? catalog.organizationId ?? null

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
 * The row step of a replace: update the settled `row` to describe the
 * bytes just written, on the store they went to. When the row's bytes were on
 * another store (`previousStore`), those are no row's once it is replaced, so
 * their delete is owed there, in the SAME transaction as the update.
 */
const updateRowOwingOldStore = (
  client: PortableDb,
  catalog: CatalogWrite,
  row: ReplacedRow,
  previousStore: string | undefined
): Effect.Effect<number, StorageError> => {
  const owed = previousStore
  return owed === undefined
    ? attemptStorage(() => updateSettledFileMetadata(client, catalog, row.id))
    : withPromiseTransaction(
        client,
        async (tx) => {
          const updated = await updateSettledFileMetadata(tx as PortableDb, catalog, row.id)
          if (updated > 0) {
            await oweByteDeletes(tx, owed, [catalog.key], {
              organizationId: fileOwnerOf(row, catalog),
            })
          }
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

/** A replace of the settled `row` the check read at `catalog.key`. */
export interface SettledReplace {
  readonly catalog: CatalogWrite
  readonly row: ReplacedRow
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
  { catalog, row: checked, writeBytes }: SettledReplace
): Effect.Effect<void, StorageError> =>
  Effect.gen(function* () {
    const row = yield* attemptStorage(() => readFileMetadata(client, catalog.key))
    if (row?.id !== checked.id) return yield* removedMeanwhile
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
      row,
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
 * Replace the bytes of a key whose settled row the check found, then
 * update that row: never re-create it. The key is held from before any byte is
 * sent until the write answers (`replace-hold.ts`), so no create of it lands
 * under the replace; the hold is released on every road, owing the key first
 * when its bytes were sent and no settled row holds it.
 */
export const replaceSettledRow = (
  client: PortableDb,
  store: Readonly<OwingStore>,
  replace: SettledReplace
): Effect.Effect<void, StorageError> => {
  const organizationId = fileOwnerOf(replace.row, replace.catalog)
  const { key, bucket } = replace.catalog
  return Effect.acquireUseRelease(
    filedWrite(client, organizationId, (db) =>
      takeHold(db, { key, store: store.identity, bucket, organizationId })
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
}
