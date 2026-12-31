/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The owed byte deletes, retried as a promise: by every erasure sweep before
 * it erases anyone, by the scheduler, and once at boot (`owed-deletes.ts` holds
 * the ledger's own logic). Also the configured store's byte delete, built once
 * for a pass, which an erasure's post-commit removal shares.
 */

import { Cause, Effect, Exit, Layer } from 'effect'
import { StorageService, type StorageError } from '@/application/ports/services/storage-service'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { logError } from '@/infrastructure/logging/logger'
import { retryOwedDeletes } from './owed-deletes'
import { storeErrorLabel } from './storage-attempt'
import { StorageServiceLive } from './storage-service-live'
import { configuredStore } from './store-identity'
import type { OwedDeletesOutcome } from './owed-deletes-outcome'

/**
 * The storage service on `database`: a pass runs with no runtime in hand (it
 * is called as a promise), so its catalog is read through the database it
 * runs on.
 */
export const storageServiceOn = (database: DatabaseService) =>
  Layer.provide(StorageServiceLive, Layer.succeed(Database, database))

/** Delete one key's bytes where they are kept; succeeds when they are gone or were never there. */
export type ByteDeleter = (key: string) => Effect.Effect<void, StorageError>

/**
 * The edges of the byte removal a test replaces: the store's delete (a
 * fault-injected one), the identity of the store it deletes on, and the log
 * the outcome is reported to (a captured one). Live, the configured store's
 * `deleteUncataloguedBytes`, that store's identity, and `logError`.
 */
export interface ByteRemovalSeams {
  readonly deleteBytes?: ByteDeleter
  readonly store?: string
  readonly logError?: (message: string, cause?: unknown) => void
}

/**
 * The identity of the store the server is configured with: only its owed
 * deletes are attempted. A configuration that cannot be read matches no entry.
 */
const storeOf = (seams: ByteRemovalSeams | undefined): string =>
  seams?.store ?? configuredStore()?.identity ?? 'unconfigured'

/**
 * Run `use` with the configured store's byte delete, building the store once
 * for the whole pass. A store that cannot be built fails the pass.
 */
export const withStoreDelete = <A>(
  database: DatabaseService,
  seams: ByteRemovalSeams | undefined,
  use: (deleteBytes: ByteDeleter, store: string) => Effect.Effect<A, StorageError>
): Effect.Effect<A, unknown> =>
  seams?.deleteBytes !== undefined
    ? use(seams.deleteBytes, storeOf(seams))
    : Effect.gen(function* () {
        const storage = yield* StorageService
        return yield* use((key) => storage.deleteUncataloguedBytes(key), storeOf(seams))
      }).pipe(Effect.provide(storageServiceOn(database)))

/**
 * Retry every owed byte delete, as the erasure sweeps do before they erase
 * anyone and the server does once at boot. A pass that cannot run (the store
 * or the ledger unreachable) is logged without a key and answers `undefined`:
 * it never stops the erasures that follow, and the next pass tries again.
 */
export async function retryOwedObjectDeletes(
  database: DatabaseService,
  seams?: ByteRemovalSeams
): Promise<OwedDeletesOutcome | undefined> {
  const log = seams?.logError ?? logError
  // An Exit, not a Result: a store that cannot even be built (a defect) must
  // not reject either, or it would stop the erasures that follow.
  const exit = await Effect.runPromiseExit(
    withStoreDelete(database, seams, (deleteBytes, store) =>
      retryOwedDeletes(database.client, store, deleteBytes, log)
    )
  )
  if (Exit.isSuccess(exit)) return exit.value
  log(
    `[account-purge] owed object deletes could not be retried (${storeErrorLabel(Cause.squash(exit.cause))})`
  )
  return undefined
}
