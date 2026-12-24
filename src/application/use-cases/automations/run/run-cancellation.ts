/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { BrowserDriver } from '@/application/ports/services/browser-driver'
import { dropClosedRunHistory } from './run-history-drop'
import type { App } from '@/domain/models/app'

/**
 * The cancellable statuses no fiber is behind: a run waiting on an answer ended
 * its segment. Every other one is under way, or may be: its own finaliser, which
 * still needs what the run holds, closes it by its history level.
 */
const STATUSES_WITHOUT_A_FIBER: ReadonlySet<string> = new Set([
  'waiting-approval',
  'pending',
  'retrying',
])

/**
 * The statuses a run can still be cancelled from: it waits for a slot, runs,
 * or waits for an approval (`pending` and `retrying` are never written by the
 * engine; a client that reads one may still cancel it). Every other status is
 * an ended run.
 */
export const CANCELLABLE_RUN_STATUSES: ReadonlySet<string> = new Set([
  'queued',
  'running',
  'waiting-approval',
  'waiting-delay',
  'pending',
  'retrying',
])

/**
 * Cancel one run that can still be cancelled: its request, its row, its fiber, its
 * history. Answers the run as it now stands: `cancelled`, or, when its own end
 * landed first, as it ended (a natural success the cancel lost to); `undefined`
 * when no such run is left.
 */
export const closeCancelledRun = Effect.fn('automations.close-cancelled-run')(function* (
  app: App,
  id: string,
  run: {
    readonly automationName: string
    readonly triggerName?: string | null
    readonly status: string
  }
) {
  const scheduler = yield* AutomationScheduler
  // Fire the in-memory flag first so any concurrent finaliser sees it
  // before it updates the row. `signalCancellation` answers `false` when
  // no run holds a registration (i.e. the run already terminated). The
  // boolean is ignored — a missing registration is normal for runs that
  // already completed; the DB UPDATE below is the durable signal.
  yield* scheduler.signalCancellation(id)
  // A run parked on a browser confirmation: its held browser closes now, and
  // with it the hold's timer, which would otherwise end the run as abandoned.
  yield* (yield* BrowserDriver).releaseHeld(id)
  const approvals = yield* AutomationApprovalRepository
  const pendingId = yield* approvals.findPendingIdByRunId(id)
  const claimed =
    pendingId === undefined
      ? undefined
      : yield* approvals.resolvePending({ id: pendingId, status: 'rejected' })
  const repo = yield* AutomationRunRepository
  // A cancelled run keeps its writes: what it kept to undo them goes with its end, in one write.
  const forgetWrites = {}
  const { automationName, triggerName, status: current } = run
  const keepHistoryLevel = dropClosedRunHistory({
    app,
    automationName,
    triggerName,
    status: 'cancelled',
    runId: id,
  })
  if (
    current === 'waiting-delay' &&
    (yield* repo.cancelWaitingRun({ id, error: 'Run cancelled', forgetWrites }))
  ) {
    yield* keepHistoryLevel
    return yield* repo.findById(id)
  }
  // A run resumed meanwhile has registered its canceller: abort it too.
  const underWay = yield* scheduler.signalCancellation(id)
  const closed = yield* repo.updateStatus({ id, status: 'cancelled', forgetWrites })
  // An approver who answered first has resumed the run: it is not this cancel's to clear.
  const answeredFirst = pendingId !== undefined && claimed === undefined
  if (
    closed !== undefined &&
    !underWay &&
    !answeredFirst &&
    STATUSES_WITHOUT_A_FIBER.has(current)
  ) {
    yield* keepHistoryLevel
  }
  // Nothing moved: the run ended on its own first, and keeps the status it ended with.
  return closed ?? (yield* repo.findById(id))
})

/**
 * Cancel the run `runId` that outlived its deadline, through the cancel
 * request's own road. A cancel that fails is logged with its cause and
 * swallowed: the caller's answer is the same whether or not it landed.
 */
export const cancelOverdueRun = (app: App, runId: string) =>
  Effect.gen(function* () {
    // Stop the step in flight at once, before the run is read: a step whose own
    // timeout falls at the same moment must not finish the run first.
    yield* (yield* AutomationScheduler).signalCancellation(runId)
    const repo = yield* AutomationRunRepository
    const run = yield* repo.findById(runId)
    if (run === undefined || !CANCELLABLE_RUN_STATUSES.has(run.status)) return
    yield* closeCancelledRun(app, runId, run)
  }).pipe(
    Effect.withSpan('automations.cancel-overdue-run'),
    Effect.tapCause((cause) =>
      Effect.logError('a function run past its deadline could not be cancelled', cause)
    ),
    // Swallowed on purpose: the answer is the 504 whether or not the cancel landed.
    Effect.ignoreCause
  )
