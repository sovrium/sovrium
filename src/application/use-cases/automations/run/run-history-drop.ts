/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import {
  CONFIDENTIAL_WITHHELD_NOTE,
  isConfidentialAutomation,
} from '@/domain/models/app/automations/confidential-run-service'
import {
  dropsRunHistory,
  dropsRunRow,
  hasRunEnded,
  hasRunSucceeded,
} from '@/domain/models/app/automations/trigger/trigger-history-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { logError } from '@/infrastructure/logging/logger'
import { endHandOffOf } from './handed-values'
import type { RunRefsHandOver } from '@/application/ports/repositories/automations/automation-run-refs'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * The run's id, and where its refs go before it drops them (a waiting caller,
 * or nowhere). A run that did not succeed keeps its error, which can quote a
 * record it read: it keeps its refs as it keeps its error.
 */
const handOverOf = (
  run: string | { readonly id: string; readonly handRefsTo?: string | undefined },
  status: string
): { readonly id: string; readonly handOver?: RunRefsHandOver } => {
  const { id, handRefsTo } = typeof run === 'string' ? { id: run, handRefsTo: undefined } : run
  const handOver: RunRefsHandOver = {
    ...(handRefsTo === undefined ? {} : { handRefsTo }),
    ...(hasRunSucceeded(status) ? {} : { keepsRefs: true as const }),
  }
  return Object.keys(handOver).length === 0 ? { id } : { id, handOver }
}

/**
 * Drop what a run of a `history: 'minimal'` or `'none'` trigger keeps no longer
 * once `status` says it ended — the steps an earlier paused segment wrote
 * included, and, called by the approval road, the paused parent a run resumed
 * from: its whole row when a `none` run succeeded, unless one of its agents
 * holds a call for approval, its trigger data and step rows otherwise. A run of
 * a `confidential` automation that ended keeps its outline and none of its values (`confidential-run-service.ts`), the steps an
 * earlier segment wrote and the paused parent included. Logged and swallowed:
 * the run itself is finalised either way.
 *
 * `confidential` is `true` when the caller knows the run is confidential,
 * `'if-marked'` when only the run's row can tell (a closer, an approval road
 * whose config may have dropped the key since the run started): its values are
 * then withheld only if the row carries the mark.
 *
 * `run` is the run's id, or the id and `handRefsTo`, the run that waited for
 * this one (a synchronous call's caller): the record refs this run drops are
 * copied to it first, in the same transaction, since it keeps what this run returned.
 */
export const dropEndedRunHistory = (
  trigger: Trigger | undefined,
  status: string,
  run: string | { readonly id: string; readonly handRefsTo?: string | undefined },
  confidential: boolean | 'if-marked' = false
): Effect.Effect<void, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const { id: runId, handOver } = handOverOf(run, status)
    const dropsRow = dropsRunRow(trigger, status)
    const dropsHistory = !dropsRow && dropsRunHistory(trigger, status)
    if (dropsRow || dropsHistory) {
      const repo = yield* AutomationRunRepository
      const deleted = dropsRow ? repo.deleteRun(runId, handOver) : Effect.succeed(false)
      const dropped = yield* Effect.result(
        Effect.tap(deleted, (gone) => (gone ? Effect.void : repo.clearRunHistory(runId, handOver)))
      )
      if (dropped._tag === 'Failure') {
        logError('[automation] failed to drop the history of an ended run', dropped.failure)
      } else if (dropped.success) return
    }
    if (confidential !== false && hasRunEnded(status)) {
      yield* withholdEndedRunValues(runId, confidential === 'if-marked')
    }
  }).pipe(Effect.withSpan('automations.drop-ended-run-history'))

/** Keep an ended confidential run's outline and none of its values. Logged and swallowed. */
const withholdEndedRunValues = (
  runId: string,
  onlyIfMarked: boolean
): Effect.Effect<void, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const withheld = yield* Effect.result(
      repo.withholdRunValues(runId, CONFIDENTIAL_WITHHELD_NOTE, { onlyIfMarked })
    )
    if (withheld._tag === 'Failure') {
      logError('[automation] failed to withhold the values of a confidential run', withheld.failure)
    }
  }).pipe(Effect.withSpan('automations.withhold-ended-run-values'))

/**
 * {@link dropEndedRunHistory} for a run whose automation is known (an approval's
 * or a confirmation's target): its trigger decides the level, its automation
 * whether the run is confidential.
 */
export const dropEndedTargetHistory = (
  target: {
    readonly trigger: Trigger | undefined
    readonly automation: { readonly confidential?: boolean | undefined }
  },
  status: string,
  runId: string
): Effect.Effect<void, never, AutomationRunRepository> =>
  // A run ended outside its finalisation keeps none of the values it was handed in plaintext.
  Effect.andThen(
    endHandOffOf(runId),
    dropEndedRunHistory(
      target.trigger,
      status,
      runId,
      // The run's own mark decides when the config no longer says it.
      isConfidentialAutomation(target.automation) ? true : 'if-marked'
    )
  ).pipe(Effect.withSpan('automations.drop-ended-target-history'))

/**
 * {@link dropEndedRunHistory} for a closer that only knows the row: a sweep, a
 * cancel, a wait that cannot resume. The level is read off the entry the run
 * recorded, by its exact name. Once that entry cannot be found (the automation
 * or the trigger left the config, or the row names none) the level the run
 * started under is unknown, so the row is kept alone, whatever the level was.
 *
 * Every status a closer writes is unsuccessful, so a `none` run keeps its row.
 */
export const dropClosedRunHistory = (input: {
  readonly app: App
  readonly automationName: string
  readonly triggerName: string | null | undefined
  readonly status: string
  readonly runId: string
}): Effect.Effect<void, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const { app, automationName, triggerName, status, runId } = input
    // A closed run keeps none of the values it was handed in plaintext.
    yield* endHandOffOf(runId)
    const automation = app.automations?.find((entry) => entry.name === automationName)
    const trigger = automation?.triggers.find((entry) => triggerEntryName(entry) === triggerName)
    // The run's own mark decides when the config no longer says it.
    const confidential = isConfidentialAutomation(automation) ? true : 'if-marked'
    if (trigger !== undefined) {
      return yield* dropEndedRunHistory(trigger, status, runId, confidential)
    }
    const repo = yield* AutomationRunRepository
    // A closed run did not succeed: it keeps its refs, as a failed run does.
    const cleared = yield* Effect.result(repo.clearRunHistory(runId, { keepsRefs: true }))
    if (cleared._tag === 'Failure') {
      logError('[automation] failed to drop the history of a closed run', cleared.failure)
    }
    yield* dropEndedRunHistory(undefined, status, runId, confidential)
  }).pipe(Effect.withSpan('automations.drop-closed-run-history'))
