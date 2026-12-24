/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The automation runs a write started in the BACKGROUND, held so a shutdown
 * can wait for them (the chained-run shutdown and cross-automation cycle rule, standing rule E3).
 *
 * A record an automation step writes starts the record automations of its
 * table, and that dispatch does not wait (`run/record-event-channel.ts`
 * explains why). Such a run was a root fiber nothing owned: stopping the
 * server exited the process under it and left it `running` in run history
 * forever. Every such run now registers its fiber here for as long as it
 * runs, and the listener's stop (`createStopEffect`) drains the set AFTER the
 * socket closes and BEFORE the services behind the runs are released: each run
 * either finishes inside the grace window, or is interrupted — which closes its
 * row as stopped by the shutdown (`run/defect-finaliser.ts`) — never dropped.
 *
 * Process-wide rather than per-server on purpose: a background run outlives
 * the request that started it and belongs to the process that will exit.
 */

import { Effect, Fiber } from 'effect'
import { outsideStatementScope } from '@/infrastructure/database/sql/statement-abandonment'
import { recordBackgroundWork } from '@/infrastructure/telemetry/automation-work-metrics'
import { withFreshDbCostBox } from '@/infrastructure/telemetry/db-query-counter'
import type { BackgroundWorkKind } from '@/application/ports/services/automation-fiber-bridge'

const inFlight: Set<Fiber.Fiber<unknown, unknown>> = new Set()

/**
 * Run `program` as a tracked background run: its fiber is held from start to
 * exit, so a shutdown can wait for it or interrupt it. It runs outside the
 * statement scope of the request that started it: neither that request's
 * reader leaving nor its deadline stops a statement of the run. Its statements
 * count in a box of its own, recorded under `kind` when it ends, its automation
 * runs' own statements left out (`background.work.*`). A run its request waits
 * for (`awaited`) counts in the request's box too, so its answer counts it.
 */
export const trackBackgroundRun = <A, E, R>(
  kind: BackgroundWorkKind,
  program: Effect.Effect<A, E, R>,
  awaited?: 'awaited-by-request'
): Effect.Effect<A, E, R> =>
  Effect.withFiber((fiber) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        inFlight.add(fiber)
      }),
      () =>
        outsideStatementScope(
          withFreshDbCostBox(
            program,
            (cost) => recordBackgroundWork(kind, cost),
            awaited === 'awaited-by-request'
          )
        ),
      () =>
        Effect.sync(() => {
          inFlight.delete(fiber)
        })
    )
  )

/**
 * Wait up to `graceMs` for every tracked background run to finish, then
 * interrupt the ones still going — each closes its run as stopped by the
 * shutdown. Returns at once when none is in flight.
 */
export const drainBackgroundRuns = (graceMs: number): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (inFlight.size === 0) return
    // A timeout is the expected way out, not a failure: the runs still going
    // are interrupted below.
    yield* Fiber.awaitAll([...inFlight]).pipe(Effect.timeoutOption(graceMs))
    const remaining = [...inFlight]
    if (remaining.length > 0) yield* Fiber.interruptAll(remaining)
  })

/** How many tracked background runs are in flight right now. */
export const countBackgroundRuns = (): number => inFlight.size
