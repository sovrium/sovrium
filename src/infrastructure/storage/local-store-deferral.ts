/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The identity of a local store, prepared as the provider starts — or, when
 * the database cannot be reached yet, once it answers.
 *
 * The provider is built before the server migrates, and a server whose
 * database is down holds its port and answers 503 until the database returns
 * (`boot-database-hold.ts`), completing the boot in the same process. The
 * store's identity is read from the catalog (`local-store-preparation.ts`), so
 * an unreachable database must not fail that boot: the preparation is run
 * again, on the store's first use that needs the identity, until it succeeds.
 * Nothing is decided meanwhile: no mark is adopted or written on a guess, since
 * a mark decides where deletes go. Every other failure (a mark that cannot be
 * trusted, a folder holding several stores' files) still fails the start.
 */

import { Effect, Semaphore } from 'effect'
import { logWarning } from '@/infrastructure/logging/logger'
import { storeErrorLabel, toStorageError } from './storage-attempt'
import type { StoreCatalogUnreachable } from './local-store-preparation'
import type { StorageError } from '@/application/ports/services/storage-service'

/** A preparation that failed only because the database could not be reached: a storage failure. */
const asStorageError = (error: StorageError | StoreCatalogUnreachable): StorageError =>
  error._tag === 'StoreCatalogUnreachable' ? toStorageError(error.cause) : error

/**
 * The identity prepared on demand: `prepare` again, one caller at a time,
 * until it succeeds, and that identity from then on.
 */
const preparedOnDemand = <I extends string>(
  prepare: Effect.Effect<I, StorageError | StoreCatalogUnreachable>,
  unreachable: StoreCatalogUnreachable
): Effect.Effect<Effect.Effect<I, StorageError>> =>
  Effect.sync(() => {
    logWarning(
      `[storage] the database cannot be reached; the upload folder's store is prepared once it answers (${storeErrorLabel(unreachable.cause)})`
    )
    const lock = Semaphore.makeUnsafe(1)
    // The one identity, once prepared, is kept for every later caller.
    let prepared: I | undefined = undefined
    const prepareOnce = Effect.suspend(() =>
      prepared !== undefined
        ? Effect.succeed(prepared)
        : prepare.pipe(
            Effect.tap((identity) =>
              Effect.sync(() => {
                prepared = identity
              })
            ),
            Effect.mapError(asStorageError)
          )
    )
    return lock.withPermits(1)(prepareOnce)
  })

/**
 * Run `prepare` once now. Its identity when it succeeds; when the database
 * cannot be reached, the identity prepared on demand ({@link preparedOnDemand}).
 * Any other failure fails as it is.
 */
export const identityOnceCatalogReachable = <I extends string>(
  prepare: Effect.Effect<I, StorageError | StoreCatalogUnreachable>
): Effect.Effect<Effect.Effect<I, StorageError>, StorageError> =>
  prepare.pipe(
    Effect.map((identity): Effect.Effect<I, StorageError> => Effect.succeed(identity)),
    Effect.catchTag('StoreCatalogUnreachable', (unreachable) =>
      preparedOnDemand(prepare, unreachable)
    ),
    Effect.withSpan('storage.identity-once-catalog-reachable')
  )
