/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Load the set of operationally-paused automation names, once per dispatch.
 *
 * `isAutomationOperationallyEnabled` is deliberately pure and synchronous — see
 * `domain/models/app/automations/automation-operational-state.ts` for why — so the paused-name
 * set has to be read at the ENTRY POINT and threaded down into the gate. This
 * module is that read, in the one shape every Effect-based entry point needs.
 *
 * ## Why a database failure yields an EMPTY set rather than an error
 *
 * The alternative is fail-CLOSED: treat "cannot read the pause table" as
 * "everything is paused". That turns a transient database blip into a total
 * automation outage across every trigger path at once — strictly worse than the
 * thing it protects against, and it would take down webhook, cron, record,
 * form, auth and comment dispatch simultaneously.
 *
 * Failing OPEN degrades to exactly the behaviour that shipped before this
 * feature existed: the config `enabled` flag still gates, and the operational
 * pause is momentarily not enforced. It is a real weakening, so it is LOGGED at
 * error level rather than swallowed — a pause that silently stops working is
 * the failure mode this feature exists to prevent, and an operator needs to see
 * it in the logs.
 *
 * In practice a failure here is near-inseparable from a database outage, in
 * which case the run itself cannot persist and fails downstream regardless.
 */

import { Duration, Effect, Exit } from 'effect'
import { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import { PAUSE_READING_MAX_AGE_MS } from '@/domain/models/app/automations/automation-operational-state'
import { logError } from '@/infrastructure/logging/logger'

/** The fail-open value: no automation is paused. */
const NO_PAUSES: ReadonlySet<string> = new Set<string>()

/** Every paused automation name, failing when the pauses cannot be read. */
const readPausedAutomationNames = Effect.gen(function* () {
  const repository = yield* AutomationPauseRepository
  return yield* repository.listPausedNames
})

/** A failed reading, logged, reads as "nothing paused" (fail-open, see the module note). */
const failingOpen = <E, R>(
  read: Effect.Effect<ReadonlySet<string>, E, R>
): Effect.Effect<ReadonlySet<string>, never, R> =>
  read.pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logError('[automations] failed to read operational pauses; treating none as paused', error)
        return NO_PAUSES
      })
    )
  )

/**
 * Read every paused automation name.
 *
 * Never fails (`E = never`) so it can be `yield*`ed inside the dispatch
 * use-cases whose own error channel is `never` (`triggerRecordEventAutomations`
 * and its siblings) without widening their contract.
 */
export const loadPausedAutomationNames: Effect.Effect<
  ReadonlySet<string>,
  never,
  AutomationPauseRepository
> = failingOpen(readPausedAutomationNames).pipe(
  Effect.withSpan('automations.load-paused-automation-names')
)

/**
 * One reading of the pauses shared by the events of a batch write. `read` reads
 * them on its first call and hands that reading back until it is
 * `PAUSE_READING_MAX_AGE_MS` old or `stale` was run, then reads again. A FAILED
 * reading is never kept: that call answers "nothing paused" (logged, as
 * {@link loadPausedAutomationNames}), and the next call reads again.
 *
 * Its events must be walked one after another, each run awaited before the
 * next event reads: callers walking them concurrently would share one in-flight
 * reading and start runs a pause written meanwhile should have stopped.
 */
export interface SharedPauseReading {
  readonly read: Effect.Effect<ReadonlySet<string>, never, AutomationPauseRepository>
  /** Drop the reading, so the next `read` reads again: after a run that may have paused its automation. */
  readonly stale: Effect.Effect<void>
}

/** A fresh {@link SharedPauseReading} that has read nothing yet. The age is measured on Effect's clock. */
export const sharedPauseReading: Effect.Effect<SharedPauseReading> = Effect.map(
  Effect.cachedInvalidateWithTTL(readPausedAutomationNames, (exit) =>
    Exit.isSuccess(exit) ? Duration.millis(PAUSE_READING_MAX_AGE_MS) : Duration.zero
  ),
  ([cached, invalidate]): SharedPauseReading => ({
    read: failingOpen(cached).pipe(Effect.withSpan('automations.read-shared-pauses')),
    stale: invalidate,
  })
).pipe(Effect.withSpan('automations.shared-pause-reading'))
