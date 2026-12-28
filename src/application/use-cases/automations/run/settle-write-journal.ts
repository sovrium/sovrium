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
 *   `flow/stop`, a refusal, a cancel): its writes stay, and its journal is
 *   deleted in the transaction that writes its end (`forgetsWrites`), so a
 *   failed run's journal means an undo is owed (another end's is forgotten).
 *
 * That end lands only while this server still owns the run: a run stopped
 * because another server or a sweep took it (which reads here as cancelled)
 * leaves its status and its entries to the road that closed it, which undoes
 * them, or to the next sweep (`settleOwedUndos`).
 */

import { Cause, Clock, Effect, Option } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import {
  AutomationRunRepository,
  type AutomationRunDatabaseError,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { isFinalFailureStatus } from '@/domain/models/app/automations/automation-run-outcome-service'
import { logError } from '@/infrastructure/logging/logger'
import { forgetRunWrites, type RunWriteJournal } from './run-write-journal'
import { reachStoredRunIsUndoneIn } from './stored-run-reach'
import { auditRolledBack, undoRunWrites, undoSummaryLine, type UndoTally } from './undo-run-writes'
import type { RunAccumulator, StepContext } from './types'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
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
}): Effect.Effect<
  string | undefined,
  never,
  AuditLogRepository | TableRepository | OrganizationBoundary
> =>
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
): Effect.Effect<
  RunAccumulator,
  never,
  AuditLogRepository | AutomationScheduler | TableRepository | OrganizationBoundary
> => {
  const journal = ctx.writeJournal
  if (journal === undefined || ended.runStatus.startsWith('waiting-')) return Effect.succeed(ended)
  if (!isRolledBackEnd(ended)) return Effect.succeed(keepingWrites(ended, journal))
  return Effect.gen(function* () {
    const cancelled = yield* AutomationScheduler.use((scheduler) =>
      scheduler.isCancelled(journal.runId)
    )
    if (cancelled) return keepingWrites(ended, journal)
    const runError = yield* rollBackRun({
      journal,
      app: ctx.app,
      automationName: ctx.automation.name,
      error: ended.runError,
    })
    return { ...ended, runError }
  }).pipe(Effect.withSpan('automations.settle-write-journal'))
}

/** `ended`, its journal to be deleted with its end, fenced by the journal's owner. */
const keepingWrites = (ended: RunAccumulator, journal: RunWriteJournal): RunAccumulator => ({
  ...ended,
  forgetsWrites: { owner: journal.owner },
})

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
 *
 * A run this server still executes (one the stuck-run sweep closed under its
 * fiber) may have a journaled write in flight: it is never cut short, so each
 * run's undo first waits until this server's writes of it settled; at once for a
 * run another server ran. That server's write in flight was ordered before the
 * close by its own fence (`run-write-journal.ts`), and one after it changed nothing.
 *
 * Each run is settled on its own: a defect in one run's journal (an engine bug)
 * is logged with its cause and the others are still settled, audited and,
 * by the caller, alerted. Answers the ids of the runs whose journal could not be
 * settled, so a caller that has not closed them yet leaves them under way for
 * the road of a server that is gone, never closed with writes left to undo.
 */
export const rollBackClosedRuns = (
  app: App,
  runs: readonly { readonly id: string; readonly automationName: string }[]
): Effect.Effect<readonly string[], never, AutomationRunRepository | TableRepository> =>
  Effect.gen(function* () {
    if (runs.length === 0) return []
    const store = yield* AutomationRunRepository
    const audit = yield* Effect.serviceOption(AuditLogRepository)
    const scheduler = Option.getOrUndefined(yield* Effect.serviceOption(AutomationScheduler))
    if (scheduler !== undefined)
      yield* Effect.forEach(runs, (run) => scheduler.writesSettled(run.id), { discard: true })
    const outcomes = yield* Effect.forEach(runs, (run) =>
      (stillRollsBack(app, run.automationName)
        ? Effect.gen(function* () {
            const reach = yield* reachStoredRunIsUndoneIn(app, run.id, run.automationName)
            const tally = yield* undoRunWrites({ store, runId: run.id, app }).pipe(
              withinReach(reach)
            )
            if (Option.isNone(audit) || (tally.undone === 0 && tally.left.length === 0)) return
            yield* Effect.provideService(
              auditRolledBack({ runId: run.id, automationName: run.automationName, tally }),
              AuditLogRepository,
              audit.value
            )
          })
        : forgetRunWrites(store, run.id)
      ).pipe(
        Effect.as(undefined),
        // An interruption is the caller's to see (a stop's deadline): it is never contained here.
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.sync(() => {
              // effect-swallow: logged here; the run's id is answered, so its caller leaves it under way.
              logError(
                `[automation] the write journal of run ${run.id} could not be settled; the other runs go on`,
                Cause.squash(cause)
              )
              return run.id
            })
        )
      )
    )
    return outcomes.filter((id): id is string => id !== undefined)
  }).pipe(Effect.withSpan('automations.roll-back-closed-runs'))

/**
 * Pay the undo a run still owes after it ended: a sweep closes a run first and
 * undoes its journal after, so a server stopped between the two leaves an
 * ended run whose journal is still there. Each such journal is settled as the
 * sweep would have settled it (`rollBackClosedRuns`) when the run ended on a
 * failure, and forgotten otherwise (a run that succeeded or was cancelled keeps
 * its writes). The run's status and error are not rewritten, and nobody is
 * alerted again. Two sweepers at once undo each write once: each entry's undo
 * takes the entry first (`undoRunWrites`). Answers the ids settled.
 *
 * With `sparingRunsClosedWithinMs` (the periodic sweep), a run closed more
 * recently than that is left to the server that closed it, which may still be
 * settling it: that server first waits for the run's last journaled write to
 * land (`rollBackClosedRuns`), and a peer undoing the journal before would
 * forget that write's entry without undoing it. The boot spares none.
 *
 * One read of the journal per sweep; nothing more when no undo is owed.
 */
export const settleOwedUndos = (
  app: App,
  options: { readonly sparingRunsClosedWithinMs?: number } = {}
): Effect.Effect<
  readonly string[],
  AutomationRunDatabaseError,
  AutomationRunRepository | TableRepository
> =>
  Effect.gen(function* () {
    const store = yield* AutomationRunRepository
    const spared = options.sparingRunsClosedWithinMs
    const closedBefore =
      spared === undefined ? undefined : new Date((yield* Clock.currentTimeMillis) - spared)
    const owed = yield* store.endedRunsOwingUndo({ closedBefore })
    if (owed.length === 0) return []
    const failed = owed.filter((run) => isFinalFailureStatus(run.status))
    yield* Effect.forEach(
      owed.filter((run) => !isFinalFailureStatus(run.status)),
      (run) => forgetRunWrites(store, run.id),
      { discard: true }
    )
    const unsettled = new Set(yield* rollBackClosedRuns(app, failed))
    return owed.map((run) => run.id).filter((id) => !unsettled.has(id))
  }).pipe(Effect.withSpan('automations.settle-owed-undos'))
