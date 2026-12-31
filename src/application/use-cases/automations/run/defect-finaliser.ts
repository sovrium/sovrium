/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guard that keeps an admitted run from being left `running` for good.
 *
 * Once the scheduler admits a run it holds a concurrency slot, a registered
 * canceller, and a row marked `running`; the normal path hands all three back in
 * `finaliseAndRelease`. A defect (an action handler that throws instead of
 * failing, a bug in the engine) or an interruption skips that path. The slot
 * and the canceller belong to the run's scope (`AutomationScheduler`), so they
 * go back however the run exits; the ROW is this guard's: nothing else on that
 * path closes it.
 *
 * The guard runs on EVERY exit of the admitted part of the run and does nothing
 * when the normal path already finalised it: `finaliseAndRelease` sets the
 * `finalised` flag, so a completed run is never finalised twice.
 */

import { Cause, Effect, Ref } from 'effect'
import {
  AutomationRunRepository,
  type RunDefect,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { leadingFrom } from '@/application/ports/services/message-run'
import { operatorFixOf } from '@/domain/errors/operator-fixable-error'
import {
  INTERRUPTED_RUN_ERROR,
  RUN_DEFECT_ERROR,
} from '@/domain/models/app/automations/automation-run-outcome-service'
import { describeKeptFailure } from '@/infrastructure/logging/internal-error-report'
import { logError } from '@/infrastructure/logging/logger'
import { finaliseRun } from './run-persistence'
import { rollBackClosedRuns } from './settle-write-journal'
import type { TriggerData } from '../resolve-trigger-data'
import type { ExecuteAutomationRunInput, ExecutedStep } from './types'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** What the guard needs to close a run the normal path did not. */
export interface AdmittedRun {
  readonly name: string
  readonly automationId: string
  readonly runId: string
  readonly triggerData: TriggerData
  readonly admittedAt: Date
  readonly userId: string | undefined
  /** A person started the run by hand: a fallback row keeps the marker. */
  readonly startedByHand?: boolean
  readonly startedAsGuest?: boolean
  /** The run as started: its trigger decides what the closed run keeps, its ledgers say what it read. */
  readonly source: Pick<
    ExecuteAutomationRunInput,
    'app' | 'name' | 'trigger' | 'writeOnly' | 'handRefsTo' | 'fedReads' | 'ledgers'
  >
  /** Set to `true` by `finaliseAndRelease` once the run's row is finalised. */
  readonly finalised: Ref.Ref<boolean>
  /** The steps the run settled so far (`runActionsWithTimeout`): the closed run keeps them. */
  readonly stepsSoFar?: Ref.Ref<readonly ExecutedStep[]>
}

/**
 * What the bug report a run abandoned on an internal error offers: the error's
 * class, its signature and its scrubbed in-repository frames. The message is
 * not kept — it can quote a value the trigger sent. A cause the operator can
 * fix (their database, their environment) is no defect of the engine, so none
 * is recorded and the run offers no report.
 */
const defectOf = (error: unknown): RunDefect | undefined => {
  if (operatorFixOf(error) !== undefined) return undefined
  const { errorClass, signature, frames } = describeKeptFailure(error)
  return frames === '' ? { errorClass, signature } : { errorClass, signature, frames }
}

/**
 * Keep the defect on the run's row. Logged and swallowed: the run is already
 * closed as failed, and a missing defect only costs its page the report title.
 */
const recordDefect = (
  runId: string,
  defect: RunDefect
): Effect.Effect<void, never, AutomationRunRepository> =>
  AutomationRunRepository.use((repo) => repo.recordDefect(runId, defect)).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError(`[automation] could not record the defect of run ${runId}`, cause))
    ),
    // effect-swallow: stated above — the run is closed either way; the defect only titles its report.
    Effect.ignore
  )

/**
 * Close an abandoned run as `failed`, with the steps it settled. Its slot and canceller
 * go back with the run's scope.
 *
 * Its journal is settled BEFORE its row is closed, never after: a run read as ended has
 * nothing left to undo. Cut at any instant (a stop's deadline, a SIGKILL, a crash), the run
 * is either still `running` and held, so the road that closes a run its server left (the
 * lapse of its hold, the next boot, the stuck-run sweep) closes it and undoes what is left,
 * or already closed with its journal settled. Each write is undone with the deletion of its
 * entry in one transaction (`undo-run-writes.ts`), so an undo cut half-way resumes with the
 * entries it had not reached, and undoes none twice.
 */
const closeAbandonedRun = (
  run: AdmittedRun,
  cause: Cause.Cause<unknown>
): Effect.Effect<void, never, AutomationRunRepository | TableRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    // E6: the cause is logged BEFORE the run is closed over it — nothing below
    // carries it any further.
    // An interruption is not an internal error: it is the server stopping the
    // run (a shutdown that could not wait for it), and the row says so.
    const interrupted = Cause.hasInterruptsOnly(cause)
    const defect = interrupted ? undefined : defectOf(Cause.squash(cause))
    logError(
      interrupted
        ? `[automation] run ${run.runId} of "${run.name}" was interrupted; closing it as stopped`
        : `[automation] run ${run.runId} of "${run.name}" stopped with an internal error; closing it as failed`,
      Cause.squash(cause)
    )
    // Its journal is settled as the restart sweep settles an interrupted run's: undone while
    // its automation says `onFailure: rollback`, forgotten otherwise; its last journaled write
    // lands first, even one made on a fiber of its own (a code step's `context.actions`).
    const unsettled = yield* rollBackClosedRuns(run.source.app, [
      { id: run.runId, automationName: run.name },
    ])
    // A journal that could not be settled (logged there) is left with its run under way:
    // the road of a server that is gone closes it, never this guard with writes left to undo.
    if (unsettled.length > 0) return
    yield* finaliseRun({
      runId: run.runId,
      automationId: run.automationId,
      engineStatus: 'failure',
      engineError: interrupted ? INTERRUPTED_RUN_ERROR : RUN_DEFECT_ERROR,
      triggerData: run.triggerData,
      startedAt: run.admittedAt,
      finishedAt: new Date(),
      steps: run.stepsSoFar === undefined ? [] : yield* Ref.get(run.stepsSoFar),
      userId: run.userId,
      ...(run.startedByHand === true ? { startedByHand: true } : {}),
      ...(run.startedAsGuest === true ? { startedAsGuest: true } : {}),
      source: run.source,
    })
    if (defect !== undefined) yield* recordDefect(run.runId, defect)
  })

/**
 * Run the admitted part of a run so that, whatever way it exits, the run ends
 * finalised. A defect or an interruption
 * still propagates to the caller unchanged: the guard closes the run, it does
 * not hide why it stopped. What a run received mail starts sets off, while it
 * runs and as it ends, records that it goes back to it (`message-run.ts`).
 */
export const finaliseOnAbandon = <A, R>(
  program: Effect.Effect<A, never, R>,
  run: AdmittedRun
): Effect.Effect<A, never, R | AutomationRunRepository | TableRepository | OrganizationBoundary> =>
  program.pipe(
    Effect.onError((cause) =>
      Ref.get(run.finalised).pipe(
        Effect.flatMap((finalised) => (finalised ? Effect.void : closeAbandonedRun(run, cause)))
      )
    ),
    leadingFrom({ runId: run.runId, trigger: run.source.trigger }),
    Effect.withSpan('automations.finalise-on-abandon')
  )
