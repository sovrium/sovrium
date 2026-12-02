/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run with a write journal (`onFailure: rollback`) does with it once
 * its action loop ends:
 *
 * - paused (an approval, a long wait): nothing yet, the journal spans the pause;
 * - ended `failed`, `timed-out` or `exhausted`: its writes are undone, newest
 *   first, back to the start or its last `flow/commit` (`undo-run-writes.ts`),
 *   its error gains the line counting them, and the audit trail one entry;
 * - ended any other way (a success, `completed-with-errors`, an error
 *   `flow/stop`, a refusal, a cancel): its writes stay and its journal is forgotten.
 */

import { Effect, Option } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { forgetRunWrites, type RunWriteJournal } from './run-write-journal'
import { auditRolledBack, undoRunWrites, undoSummaryLine, type UndoTally } from './undo-run-writes'
import type { RunAccumulator, StepContext } from './types'
import type { App } from '@/domain/models/app'

/** The statuses whose run is undone: a failure, a timeout, spent retries. */
const UNDONE_STATUSES: ReadonlySet<RunAccumulator['runStatus']> = new Set([
  'failure',
  'timed-out',
  'exhausted',
])

/** Whether a run that ended as `acc` has its writes undone. */
export const isRolledBackEnd = (acc: Pick<RunAccumulator, 'runStatus' | 'stopped'>): boolean =>
  UNDONE_STATUSES.has(acc.runStatus) && acc.stopped !== true

/** `error` with the undo's line after it. */
const withUndoLine = (error: string | undefined, tally: UndoTally): string =>
  error === undefined || error === ''
    ? undoSummaryLine(tally)
    : `${error}\n${undoSummaryLine(tally)}`

/**
 * Undo every write the run journalled, audit it, and answer the error with
 * the undo's line: what a run's end and the stuck-run sweep share. Answers the
 * error unchanged when the journal held nothing.
 */
export const rollBackRun = (input: {
  readonly journal: Pick<RunWriteJournal, 'store' | 'runId'>
  readonly app: App
  readonly automationName: string
  readonly error: string | undefined
}): Effect.Effect<string | undefined, never, AuditLogRepository> =>
  Effect.gen(function* () {
    const { journal } = input
    const tally = yield* undoRunWrites({
      store: journal.store,
      runId: journal.runId,
      app: input.app,
    })
    if (tally.undone === 0 && tally.left.length === 0) return input.error
    yield* auditRolledBack({ runId: journal.runId, automationName: input.automationName, tally })
    return withUndoLine(input.error, tally)
  }).pipe(Effect.withSpan('automations.roll-back-run'))

/**
 * Settle the run's write journal once its action loop ended as `ended` (see the module header).
 * A cancelled run keeps its writes: the cancel stops the step in flight with a failure
 * outcome, so the loop ends `failure`, but the run is recorded `cancelled` and is not undone.
 */
export const settleWriteJournal = (
  ctx: StepContext,
  ended: RunAccumulator
): Effect.Effect<RunAccumulator, never, AuditLogRepository | AutomationScheduler> => {
  const journal = ctx.writeJournal
  if (journal === undefined || ended.runStatus.startsWith('waiting-')) return Effect.succeed(ended)
  if (!isRolledBackEnd(ended)) return Effect.as(journal.forget(), ended)
  return Effect.gen(function* () {
    const cancelled = yield* AutomationScheduler.use((scheduler) =>
      scheduler.isCancelled(journal.runId)
    )
    if (cancelled) return yield* Effect.as(journal.forget(), ended)
    const runError = yield* rollBackRun({
      journal,
      app: ctx.app,
      automationName: ctx.automation.name,
      error: ended.runError,
    })
    return { ...ended, runError }
  }).pipe(Effect.withSpan('automations.settle-write-journal'))
}

/** Whether the app's automation `automationName` still says `onFailure: rollback`. */
const stillRollsBack = (app: App, automationName: string): boolean =>
  app.automations?.find((automation) => automation.name === automationName)?.onFailure ===
  'rollback'

/**
 * Settle the journals of runs a sweep ended (the stuck-run sweep, the boot's
 * interrupted runs): undone from their persisted journals when their
 * automation still says `onFailure: rollback`, deleted without undoing when the
 * app no longer has it or it now says `keep`. Audited where the sweep's services hold the
 * audit trail.
 */
export const rollBackClosedRuns = (
  app: App,
  runs: readonly { readonly id: string; readonly automationName: string }[]
): Effect.Effect<void, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    if (runs.length === 0) return
    const store = yield* AutomationRunRepository
    const audit = yield* Effect.serviceOption(AuditLogRepository)
    yield* Effect.forEach(
      runs,
      (run) =>
        stillRollsBack(app, run.automationName)
          ? Effect.gen(function* () {
              const tally = yield* undoRunWrites({ store, runId: run.id, app })
              if (Option.isNone(audit) || (tally.undone === 0 && tally.left.length === 0)) return
              yield* Effect.provideService(
                auditRolledBack({ runId: run.id, automationName: run.automationName, tally }),
                AuditLogRepository,
                audit.value
              )
            })
          : forgetRunWrites(store, run.id),
      { discard: true }
    )
  }).pipe(Effect.withSpan('automations.roll-back-closed-runs'))
