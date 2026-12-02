/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Remind the approvers of pending requests (`remind-automation-approvals.ts`):
 * every minute, on the server's one `CronScheduler`, beside the approval
 * expiry sweep. The scheduler's layer acquires its jobs with
 * `Effect.acquireRelease`, so closing the server's scope interrupts a pass in
 * flight. Each reminder is claimed by a conditional UPDATE before it is sent,
 * so two processes on one database, or the token-gated
 * `POST /api/internal/automations/remind-approvals` beside the timer, send
 * each reminder once.
 *
 * A cron callback carries no requirements, so the services the sweep reads
 * are captured from the registering fiber and provided to each tick.
 * Registered only when the app declares automations.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import {
  remindAutomationApprovals,
  type RemindRequirements,
} from '@/application/use-cases/automations/remind-automation-approvals'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'

/** Every minute. */
const REMINDER_CRON_EXPRESSION = '* * * * *'

/** Stable scheduler job id so re-registration (config reload) is idempotent. */
const REMINDER_JOB_ID = 'approval-reminders'

/** One pass, its outcome logged when it reminded anyone, its failure absorbed. */
const sweepOnce = (app: App): Effect.Effect<void, never, RemindRequirements> =>
  remindAutomationApprovals(app).pipe(
    Effect.tap((reminded) =>
      reminded.length === 0
        ? Effect.void
        : Effect.sync(() =>
            logInfo(`[approval-reminders] reminded ${String(reminded.length)} approval request(s)`)
          )
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[approval-reminders] sweep failed', cause))
    ),
    // effect-swallow: logged above; a failed pass never fails the server, and the timer re-arms in a minute.
    Effect.catchCause(() => Effect.void),
    Effect.asVoid
  )

export const registerApprovalReminderScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | RemindRequirements> =>
  Effect.gen(function* () {
    if ((app.automations ?? []).length === 0) return undefined
    const services = yield* Effect.context<RemindRequirements>()
    const scheduler = yield* CronScheduler
    return yield* armSweepSchedule(scheduler, {
      cronExpression: REMINDER_CRON_EXPRESSION,
      jobId: REMINDER_JOB_ID,
      armFailure: '[approval-reminders] failed to arm the approval-reminder sweep',
      sweep: sweepOnce(app).pipe(Effect.provide(services)),
    })
  })
