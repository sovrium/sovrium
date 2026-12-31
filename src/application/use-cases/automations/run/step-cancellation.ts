/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { RunHoldCheck } from '@/application/ports/services/run-hold-check'
import { inClosedOrganization } from './closed-organization'
import type { ActionOutcome } from '../action-handlers/shared'
import type { StepRequirements } from './step-requirements'
import type { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** The outcome of a step a cancel stopped while it ran, or before it started. */
const STOPPED_BY_CANCEL: ActionOutcome = { status: 'failure', error: 'Run cancelled' }

/**
 * Whether the run may start its next step, at the top level or inside a path or
 * a loop: a server that stalled past its hold checks it still holds the run
 * first, and stops it when a peer closed it meanwhile (`RunHoldCheck`). A run
 * whose organisation closed is cancelled here. A run with no id is never checked.
 */
export const mayStartNextStep = (
  runId: string | undefined
): Effect.Effect<
  boolean,
  never,
  AutomationScheduler | OrganizationBoundary | OrganizationLifecycleRepository
> =>
  runId === undefined
    ? Effect.succeed(true)
    : Effect.gen(function* () {
        if (!(yield* (yield* RunHoldCheck).beforeNextStep(runId))) return false
        if (!(yield* inClosedOrganization)) return true
        yield* (yield* AutomationScheduler).signalCancellation(runId)
        return false
      }).pipe(Effect.withSpan('automations.step.hold-check'))

/**
 * Run `write`, a statement writing run `runId`'s hold from now (its admission,
 * its move to `running`, a resume's claim), the run's stall clock starting at
 * the instant read just before it once `landed` says the statement took the
 * run: the check before its first step then counts from there (`RunHoldCheck`).
 */
export const withHoldWritten = <A, E, R>(
  runId: string,
  write: Effect.Effect<A, E, R>,
  landed: (result: A) => boolean = () => true
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const note = yield* (yield* RunHoldCheck).holdWriteStarts
    const result = yield* write
    if (landed(result)) yield* note(runId)
    return result
  }).pipe(Effect.withSpan('automations.run.hold-written'))

/**
 * The step of a path or a loop, unless its run was stopped before it (see
 * {@link mayStartNextStep}): it then fails unrun, as a cancelled step does.
 */
export const unlessStoppedBeforeStep = <R>(
  runId: string | undefined,
  step: Effect.Effect<ActionOutcome, never, R>
) =>
  Effect.flatMap(mayStartNextStep(runId), (mayStart) =>
    mayStart ? step : Effect.succeed(STOPPED_BY_CANCEL)
  ).pipe(Effect.withSpan('automations.step.unless-stopped-before-step'))

/**
 * The step, stopped the moment its run is cancelled: the step's fiber is
 * interrupted, which aborts an outbound request in flight and terminates a
 * code step's worker. Steps already completed are not undone.
 */
export const stoppedOnCancel = (
  runId: string | undefined,
  step: Effect.Effect<ActionOutcome, never, StepRequirements>
): Effect.Effect<ActionOutcome, never, StepRequirements> =>
  runId === undefined
    ? step
    : Effect.raceFirst(
        step,
        AutomationScheduler.use((scheduler) => scheduler.awaitCancellation(runId)).pipe(
          Effect.as(STOPPED_BY_CANCEL)
        )
      ).pipe(Effect.withSpan('automations.step.stopped-on-cancel'))
