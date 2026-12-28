/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Close the runs stuck `running` past their timeout.
 *
 * Every run executes under a timeout — its automation's `timeout`, else the
 * operator default — and the engine closes it as `timed-out` when it exceeds
 * it. A run whose fiber died without finalising it (a defect the run guard
 * could not reach, a hung driver call) would still stay `running` for good,
 * holding the console's attention and never alerting anyone. This sweep is the
 * safety net: a run still `running` a {@link STUCK_RUN_GRACE_MS} past its
 * timeout is closed as `timed-out` with {@link STUCK_RUN_ERROR}, and alerted
 * like any other timeout — the hold-back of repeated alerts applies. It keeps
 * what its trigger's history level keeps (`run/run-history-drop.ts`).
 *
 * The timeout counts from admission, which is when `started_at` is written,
 * so a run that waited long for a concurrency slot is never swept early. On a
 * PostgreSQL database other servers share, a run another live server holds is
 * that server's to sweep (`infrastructure/database/automation-run-lease.ts`).
 *
 * Run every five minutes by `register-stuck-run-sweep.ts`, and on demand by
 * the token-gated `POST /api/internal/automations/reap-interrupted`.
 */

import { Effect } from 'effect'
import { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { STUCK_RUN_ERROR } from '@/domain/models/app/automations/automation-run-outcome-service'
import { resolveAutomationDefaultTimeoutMs } from '@/domain/models/process-env/automations'
import { onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import { notifyPlatformFailure } from './notify-platform-failure'
import { forgetErasedReads } from './run/forget-erased-reads'
import { dropClosedRunHistory } from './run/run-history-drop'
import { rollBackClosedRuns } from './run/settle-write-journal'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type {
  AutomationRunOutcomeDatabaseError,
  ClosedRun,
} from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { EmailSender } from '@/application/ports/services/email-sender'
import type { FailureAlertHoldBack } from '@/application/ports/services/failure-alert-hold-back'
import type { App } from '@/domain/models/app'

/** How long past its timeout a run may still be `running` before it is swept. */
export const STUCK_RUN_GRACE_MS = 60_000

/** An automation's own timeout, when it declares a usable one. */
const declaredTimeoutMs = (automation: NonNullable<App['automations']>[number]) => {
  const raw = (automation as { readonly timeout?: number }).timeout
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : undefined
}

/** A swept run keeps what its trigger's history level keeps. */
const keepHistoryLevelOf = (app: App, run: ClosedRun) =>
  dropClosedRunHistory({
    app,
    automationName: run.automationName,
    triggerName: run.triggerName,
    status: 'timed-out',
    runId: run.id,
  })

/**
 * Close every stuck run and alert each one, answering the ids closed.
 *
 * @param now - the instant the cutoffs are measured from (defaults to now, on the
 *   timeline the runs are stamped on — the pinned one on a development host).
 */
export const sweepStuckRuns = (
  app: App,
  now: Readonly<Date> = onDevTimeline()
): Effect.Effect<
  readonly string[],
  AutomationRunOutcomeDatabaseError,
  | AutomationRunOutcomeRepository
  | AutomationRunRepository
  | TableRepository
  | AuthRepository
  | EmailSender
  | FailureAlertHoldBack
> =>
  Effect.gen(function* () {
    const defaultTimeoutMs = resolveAutomationDefaultTimeoutMs(yield* ProcessEnv)
    const cutoffOf = (timeoutMs: number) => new Date(now.getTime() - timeoutMs - STUCK_RUN_GRACE_MS)
    const repository = yield* AutomationRunOutcomeRepository
    const closed = yield* repository.timeOutStuckRuns({
      cutoffs: (app.automations ?? []).map((automation) => ({
        automationName: automation.name,
        startedBefore: cutoffOf(declaredTimeoutMs(automation) ?? defaultTimeoutMs),
      })),
      defaultStartedBefore: cutoffOf(defaultTimeoutMs),
      error: STUCK_RUN_ERROR,
    })
    const closedAt = new Date().toISOString()
    // Each run the sweep ends has its journal settled: undone while its automation
    // still says `onFailure: rollback`, deleted without undoing otherwise.
    yield* rollBackClosedRuns(app, closed)
    yield* forgetErasedReads(
      app,
      closed.map((run) => run.id)
    )
    yield* Effect.forEach(closed, (run) => keepHistoryLevelOf(app, run), { discard: true })
    yield* Effect.forEach(
      closed,
      (run) =>
        notifyPlatformFailure({
          app,
          automationName: run.automationName,
          runId: run.id,
          error: STUCK_RUN_ERROR,
          failedAt: closedAt,
          kind: 'timed-out',
        }),
      { discard: true }
    )
    return closed.map((run) => run.id)
  }).pipe(Effect.withSpan('automations.sweep-stuck-runs'))
