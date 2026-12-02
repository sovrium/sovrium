/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { Deferred, Effect, Fiber, Semaphore } from 'effect'
import {
  describeWriteListenerOmission,
  planDatabaseConnections,
  writeListenerMinimum,
} from '@/domain/models/process-env/database/database-connection-plan'
import { resolveDatabasePoolMax } from '@/domain/models/process-env/database/database-dialect'
import { readReplicaUrlsOf } from '@/domain/models/process-env/database/database-replica-settings'
import { postgresClientOptions, probePostgresRuntimeSettings } from './postgres-client-options'
import type { Scope } from 'effect'

/**
 * The `LISTEN` connections this process has said it will open, as the start
 * declared them before the request pool was first built (see
 * `DatabaseMigrator.migrate`). Process-wide: there is one request pool per
 * process, and it is sized against this number.
 */
let reservedListeners = 0

/** Whether this process is a server, which hears other processes' writes when its budget has room. */
let wantsWriteListener = false

/**
 * Declare how many AI `LISTEN` connections this process will hold, and whether
 * it wants the write listener (a server does, a command does not), so the
 * request pool leaves room for them inside `DATABASE_POOL_MAX`. A pool already
 * built with another size is rebuilt on the next `getDb()`, and the one it
 * replaces is closed.
 */
export const reserveListenerConnections = (listeners: number, writeListener = false): void => {
  reservedListeners = Math.max(0, Math.floor(listeners))
  wantsWriteListener = writeListener
}

/** The plan of today's budget, with the read replicas the environment names. */
const plannedConnections = () =>
  planDatabaseConnections({
    poolMax: resolveDatabasePoolMax(process.env),
    listeners: reservedListeners,
    replicas: readReplicaUrlsOf(process.env).length,
    writeListener: wantsWriteListener,
  })

/**
 * Whether this server may open the connection that hears other processes'
 * writes, and, when it may not, the warning it prints once: the budget leaves
 * no room for it beside one request connection (the value read, and the one
 * that would open it). A budget the plan refuses never reaches a server.
 */
export const writeListenerBudget = ():
  { readonly open: true } | { readonly open: false; readonly warning: string } => {
  const poolMax = resolveDatabasePoolMax(process.env)
  const replicas = readReplicaUrlsOf(process.env).length
  const planned = plannedConnections()
  return planned.ok && planned.plan.writeListener === 1
    ? { open: true }
    : {
        open: false,
        warning: describeWriteListenerOmission(
          poolMax,
          writeListenerMinimum(reservedListeners, replicas)
        ),
      }
}

/**
 * The size of the request pool: `DATABASE_POOL_MAX`, minus the maintenance
 * slot every short-lived client shares, minus the reserved listeners (the
 * write listener's slot included, when the budget holds it), minus
 * the read replicas' share when there are any (`planDatabaseConnections`).
 *
 * A budget too small for the plan is refused before the server starts
 * (`validateBootEnvironment`); a command that opens the database without
 * starting a server (`sovrium migrate`, `seed`) still gets a pool of one rather
 * than none.
 */
export const requestPoolSize = (): number => {
  const planned = plannedConnections()
  return planned.ok ? planned.plan.requestPool : 1
}

/**
 * The size of EACH read replica's pool, from the same plan: at least two, one
 * kept for health checks and one for reads (two when the plan is refused).
 */
export const replicaPoolSize = (): number => {
  const planned = plannedConnections()
  return planned.ok ? Math.max(2, planned.plan.replicaPool) : 2
}

/**
 * Check that `url` answers, on one short-lived connection (the maintenance
 * slot), after probing its runtime settings. For a start's first read: it
 * builds no request pool, so the pool is built once, after the probe answered.
 */
export const pingThroughMaintenanceSlot = async (url: string): Promise<void> => {
  await probePostgresRuntimeSettings(url)
  const client = new SQL(postgresClientOptions(url, { max: 1 }))
  try {
    await client.unsafe('SELECT 1')
  } finally {
    await client.close()
  }
}

/**
 * The maintenance slot as a scoped resource: one connection on `url`, closed
 * on EVERY exit of the scope. A `try`/`finally` around `yield*` cannot do
 * this, because `Effect.gen` abandons its generator on failure and never runs
 * the `finally` — a failed start would keep the connection open against
 * `DATABASE_POOL_MAX`.
 */
export const acquireMaintenanceClient = (url: string): Effect.Effect<SQL, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => new SQL(postgresClientOptions(url, { max: 1 }))),
    // effect-promise: total -- `SQL.close()` resolves once the pool is drained and has no rejection path; as the RELEASE arm it must stay infallible, or a teardown failure would displace the outcome of the work it served.
    (client) => Effect.promise(() => client.close())
  )

/**
 * The maintenance slot while a server serves. A start's short-lived clients
 * run one after another before it listens, so they need no turn. Two can meet
 * after it: the derived-index reconciliation, which holds its connection for
 * as long as a build takes, and a short-lived client the same process opens
 * meanwhile (the `--watch` pre-flight's dry run). Without a turn they would
 * hold two connections where the budget keeps one.
 */
const maintenanceTurn = Semaphore.makeUnsafe(1)

/** Short-lived clients waiting for the slot, which a background holder gives up to. */
let foregroundWaiting = 0

/** Completed to ask the background holder of the slot to give it up. */
let yieldRequest: Deferred.Deferred<void> | undefined

/**
 * Run `use` on the maintenance slot. A background holder (the derived-index
 * reconciliation) is interrupted first, its statement cancelled and its client
 * closed, and runs again once `use` is done: a short-lived client never waits
 * for a build that can take minutes.
 */
export const withMaintenanceSlot = <A, E, R>(use: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    const waiting = { counted: true }
    const stopWaiting = Effect.sync(() => {
      if (waiting.counted) foregroundWaiting -= 1
      waiting.counted = false
    })
    foregroundWaiting += 1
    if (yieldRequest !== undefined) Deferred.doneUnsafe(yieldRequest, Effect.void)
    // Counted until its turn begins, and uncounted however it leaves the queue.
    return Semaphore.withPermit(maintenanceTurn, Effect.andThen(stopWaiting, use)).pipe(
      Effect.ensuring(stopWaiting)
    )
  })

/**
 * Run `use` on the maintenance slot in the background, for as long as it
 * takes: whenever a short-lived client asks for the slot, `use` is interrupted
 * (and awaited, so its connection is closed), the client runs, and `use`
 * starts again. Interrupting the returned effect interrupts `use` and waits
 * for it too.
 */
export const withBackgroundMaintenanceSlot = (use: Effect.Effect<void>): Effect.Effect<void> =>
  Semaphore.withPermit(
    maintenanceTurn,
    Effect.gen(function* () {
      // A client that queued before this turn began goes first.
      if (foregroundWaiting > 0) return true
      const request = yield* Deferred.make<void>()
      yieldRequest = request
      const running = yield* Effect.forkChild(use)
      return yield* Effect.raceFirst(
        Fiber.await(running).pipe(Effect.as(false)),
        Deferred.await(request).pipe(Effect.as(true))
      ).pipe(
        // Awaited: the slot is handed on only once `use` has closed its connection.
        Effect.ensuring(Fiber.interrupt(running)),
        Effect.ensuring(
          Effect.sync(() => {
            if (yieldRequest === request) yieldRequest = undefined
          })
        )
      )
    })
  ).pipe(Effect.flatMap((yielded) => (yielded ? withBackgroundMaintenanceSlot(use) : Effect.void)))
