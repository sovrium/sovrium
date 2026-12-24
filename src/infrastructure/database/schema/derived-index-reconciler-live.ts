/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The derived indexes of a PostgreSQL database, and the command palette's
 * search indexes after them (`command-search-fts-concurrent.ts`), reconciled in
 * the background of the server that serves it: one reconciliation at a time,
 * for the life of that server.
 *
 * A server starts it once it is listening, so a concurrent build that takes
 * minutes on a large table never holds the start (`derived-indexes-step.ts`
 * says why the schema leaves it). A read meanwhile runs without its index:
 * slower on a large table, never wrong.
 *
 * - **One at a time.** {@link DerivedIndexReconcilerShape.reconcile} interrupts
 *   the running reconciliation, and waits for its statement to be cancelled,
 *   before it starts the next one. A hot swap that leaves what the app reads
 *   unchanged starts none: interrupting a build only to begin it again would
 *   push the index further away.
 * - **Stopped with the server.** The fiber lives in this layer's scope, which is
 *   the server's runtime: disposing it interrupts the build, the step cancels the
 *   statement on the database and closes its client, and the invalid index left
 *   behind is dropped and built again by the next reconciliation. A stop never
 *   waits for a build.
 * - **SQLite** is reconciled inline, in the start; this does nothing there.
 */

import { Context, Effect, Fiber, Layer, Semaphore } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { withOwnTablesOnly } from '@/domain/models/app/tables/source-service'
import {
  parseDatabaseDialectConfig,
  type DatabaseDialectConfig,
} from '@/domain/models/process-env/database/database-dialect'
import { withBackgroundMaintenanceSlot } from '@/infrastructure/database/sql/postgres-connection-budget'
import { logDebug } from '@/infrastructure/logging/logger'
import { resolveTargets } from './command-search-fts'
import {
  commandSearchTablesOf,
  reconcileCommandSearchIndexesConcurrently,
} from './command-search-fts-concurrent'
import { derivedIndexWork, reconcileDerivedIndexes } from './derived-indexes-step'
import type { App } from '@/domain/models/app'

/** The one reconciliation this server runs, started and replaced on demand. */
export interface DerivedIndexReconcilerShape {
  /**
   * Start reconciling the derived indexes of `app` in the background, after
   * interrupting the one running. Returns once it is started, never once it is
   * done. Does nothing on SQLite, or when the running one wants the same indexes.
   */
  readonly reconcile: (
    dialectConfig: Readonly<DatabaseDialectConfig>,
    app: App
  ) => Effect.Effect<void>
}

export class DerivedIndexReconciler extends Context.Service<
  DerivedIndexReconciler,
  DerivedIndexReconcilerShape
>()('DerivedIndexReconciler') {}

/** The reconciliation in hand: its fiber, and what it was started for. */
interface Slot {
  fiber: Fiber.Fiber<void> | undefined
  key: string | undefined
}

/**
 * A reconciler running `reconcileOnce` (the step itself in production, a probe
 * in a unit test) in the scope it is built in. The scope's close interrupts
 * the running one and waits for its release.
 */
export const makeDerivedIndexReconciler = (
  reconcileOnce: (dialectConfig: Readonly<DatabaseDialectConfig>, app: App) => Effect.Effect<void>
) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const slot = yield* Effect.acquireRelease(
      Effect.sync((): Slot => ({ fiber: undefined, key: undefined })),
      (held) => (held.fiber === undefined ? Effect.void : Fiber.interrupt(held.fiber))
    )
    const turn = yield* Semaphore.make(1)
    const reconcile: DerivedIndexReconcilerShape['reconcile'] = (dialectConfig, app) => {
      if (dialectConfig.dialect !== 'postgres') return Effect.void
      // What the app reads, not its fields: a field edit that leaves the reads
      // unchanged starts no new reconciliation.
      const reads = derivedIndexWork(app).map(({ relation, wanted }) => [relation, wanted])
      // And what the palette searches: a search index the reads leave unchanged.
      const searched = resolveTargets(commandSearchTablesOf(app))
      const key = JSON.stringify([dialectConfig.databaseUrl, reads, searched])
      return Semaphore.withPermit(
        turn,
        Effect.gen(function* () {
          if (slot.key === key) return
          if (slot.fiber !== undefined) yield* Fiber.interrupt(slot.fiber)
          slot.key = key
          slot.fiber = yield* Effect.forkIn(
            reconcileOnce(dialectConfig, app).pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() =>
                  logDebug('[derived-indexes] reconciliation interrupted; the next one resumes it')
                )
              )
            ),
            scope
          )
        })
      )
    }
    return { reconcile } satisfies DerivedIndexReconcilerShape
  })

/**
 * The server's reconciler, over the derived-indexes step. Its connection is the
 * maintenance slot of the connection budget, which it gives up to any
 * short-lived client this process opens meanwhile and takes back after.
 */
export const DerivedIndexReconcilerLive = Layer.effect(
  DerivedIndexReconciler,
  makeDerivedIndexReconciler((dialectConfig, app) =>
    withBackgroundMaintenanceSlot(
      reconcileDerivedIndexes(dialectConfig, app).pipe(
        Effect.andThen(
          reconcileCommandSearchIndexesConcurrently(dialectConfig, commandSearchTablesOf(app))
        )
      )
    )
  )
)

/**
 * Reconcile the derived indexes of the tables the engine's own database holds
 * for `app`, in the background of this server: called once it listens, and
 * again by a hot swap, which starts a fresh one only when the reads changed.
 */
export const reconcileDerivedIndexesInBackground = (
  app: App
): Effect.Effect<void, never, DerivedIndexReconciler> =>
  Effect.gen(function* () {
    const reconciler = yield* DerivedIndexReconciler
    const dialectConfig = parseDatabaseDialectConfig(yield* ProcessEnv)
    yield* reconciler.reconcile(dialectConfig, withOwnTablesOnly(app))
  })
