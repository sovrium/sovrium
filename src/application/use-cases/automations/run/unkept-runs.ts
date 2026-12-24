/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A run counted rather than kept (`unkept-run-service.ts`), at its end.
 *
 * The run loop knows each step it ran; the one thing it does not see from the
 * steps is what a code step called, so the run keeps a cell of the actions its
 * scripts dispatched ({@link RunCalledActions}). When the run ends, its kind of
 * end decides: a counted run's row is deleted, and the run is added to its
 * automation's hour. Should the row not delete, the run is finalised and kept
 * as any other, never left `running` for the stuck-run sweep to fail.
 */

import { Effect, MutableRef } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationUnkeptRunRepository } from '@/application/ports/repositories/automations/automation-unkept-run-repository'
import {
  ranOnlyReads,
  unkeptRunCount,
  unkeptRunDurationMs,
  unkeptRunHour,
} from '@/domain/models/app/automations/unkept-run-service'
import { logError } from '@/infrastructure/logging/logger'
import { finalisePausableRun } from './run-persistence'
import { refsToIndexOf } from './run-refs-hand-over'
import type { ExecuteAutomationRunInput, RunAccumulator } from './types'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/** The actions a run's scripts dispatched, as `type/operator`, in call order. */
export interface RunCalledActions {
  readonly note: (kind: string) => void
  readonly kinds: () => readonly string[]
}

/** Most kinds kept: past it, the run is judged as one that called something else. */
const MAX_KINDS = 1000

/** An empty cell, for one run. */
export const createRunCalledActions = (): RunCalledActions => {
  // A cell is the point: a script's calls arrive one by one as it runs, and the
  // run reads them all once it ends. Each record replaces the list.
  const buffer = MutableRef.make<readonly string[]>([])
  return {
    note: (kind) =>
      MutableRef.update(buffer, (kinds) =>
        kinds.length >= MAX_KINDS ? [...kinds.slice(0, MAX_KINDS - 1), 'unknown'] : [...kinds, kind]
      ),
    kinds: () => MutableRef.get(buffer),
  }
}

/**
 * Whether a webhook run's answer goes back to the request that started it: a
 * trigger that answers when the run ends, never one answering 202 at once, and
 * a request from outside, never one the app sent its own origin from a run.
 * Only such a run may be counted rather than kept: its caller has its answer.
 */
export const answersItsCaller = (trigger: Trigger, selfCall: unknown): boolean =>
  trigger.type === 'webhook' && trigger.respondImmediately !== true && selfCall === undefined

/** The status a run's webhook answer carried, when a step chose one. */
const answerStatusOf = (state: RunAccumulator): number | undefined => {
  const answer = state.responseOverride
  if (answer === undefined) return undefined
  return typeof answer['status'] === 'number' ? answer['status'] : 200
}

/** How the ended run is counted, or `undefined` when it is kept. */
const countOf = (run: ExecuteAutomationRunInput, state: RunAccumulator, calls: readonly string[]) =>
  unkeptRunCount({
    history: run.trigger.history,
    answeredWebhook: run.answersWebhookCaller === true,
    status: state.runStatus,
    answerStatus: answerStatusOf(state),
    readOnly: ranOnlyReads(state.steps, calls),
    reveals: run.trigger.type === 'webhook' && run.trigger.revealWriteOnly !== undefined,
  })

/** What the end of a run tells whether it is counted, and how. */
export interface EndedRun {
  readonly run: ExecuteAutomationRunInput
  readonly state: RunAccumulator
  /** What its scripts dispatched ({@link RunCalledActions}). */
  readonly calls: readonly string[]
}

type FinaliseInput = Parameters<typeof finalisePausableRun>[0]

/**
 * Whether a run counted for answering its caller does: a caller answered `202`
 * instead reads the run by its id, so it is kept. A trigger keeping no history
 * (`none`) keeps no run, whoever was answered; it is counted as before.
 */
const callerHasItsAnswer = (run: ExecuteAutomationRunInput): boolean =>
  run.trigger.history === 'none' || run.callerStillWaits?.() !== false

/**
 * Count the ended run rather than keep it, when its end says so: its row is
 * deleted and the run added to its automation's hour. Answers whether it was
 * counted; `false` leaves the run to be finalised as any other. A failed count
 * after the row went is logged: the run is then neither kept nor counted.
 */
const countedInsteadOfKept = (
  ended: EndedRun,
  timing: FinaliseInput
): Effect.Effect<boolean, never, AutomationRunRepository | AutomationUnkeptRunRepository> =>
  Effect.gen(function* () {
    const count = countOf(ended.run, ended.state, ended.calls)
    if (count === undefined || !callerHasItsAnswer(ended.run)) return false
    const runs = yield* AutomationRunRepository
    // A run its caller waited for hands that caller what it read, in the delete's transaction.
    const { handRefsTo } = ended.run
    const deleted = yield* Effect.result(
      runs.deleteRun(
        timing.runId,
        handRefsTo === undefined ? undefined : { handRefsTo, unindexed: refsToIndexOf(timing) }
      )
    )
    if (deleted._tag === 'Failure') {
      logError(
        '[automation] a run counted rather than kept could not drop its row',
        deleted.failure
      )
      return false
    }
    const tally = yield* AutomationUnkeptRunRepository
    yield* tally
      .count({
        automationName: ended.run.name,
        hour: unkeptRunHour(timing.finishedAt),
        durationMs: unkeptRunDurationMs(timing.startedAt, timing.finishedAt),
        clientError: count.clientError,
      })
      .pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[automation] a counted run could not be counted', cause))
        ),
        // effect-swallow: the run already ended and answered; a lost count is logged above, never a failed run.
        Effect.ignoreCause
      )
    return true
  })

/**
 * Finalise an ended run's row (`finalisePausableRun`), or count the run and
 * drop its row when it is counted rather than kept. Answers the run's id as
 * finalisation does.
 */
export const finaliseOrCount = (
  ended: EndedRun,
  finalise: FinaliseInput
): Effect.Effect<
  string | undefined,
  never,
  AutomationRunRepository | AutomationUnkeptRunRepository | StorageService
> =>
  Effect.flatMap(countedInsteadOfKept(ended, finalise), (counted) =>
    counted ? Effect.succeed(finalise.runId) : finalisePausableRun(finalise)
  ).pipe(Effect.withSpan('automations.finalise-or-count'))
