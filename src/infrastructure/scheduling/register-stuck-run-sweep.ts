/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Arm the stuck-run sweep.
 *
 * Every five minutes, on a database other servers share, the runs of a server
 * whose hold on them lapsed are first closed as interrupted, settled and told as
 * a boot would (`reap-interrupted-runs.ts`): a stopped peer's runs do not wait
 * for a boot, nor for their timeout. Then the runs still `running` a minute past
 * their timeout are closed as `timed-out` and alerted (`sweep-stuck-runs.ts`). Last, the undo an
 * ended run still owes (a server stopped between a close and its undo) is paid
 * (`settle-write-journal.ts`). Registered on the
 * server's one `CronScheduler` beside the failure roll-up, in the operator's
 * timezone like every other platform job — for a five-minute cadence the zone
 * changes nothing, but one rule for all of them is easier to read than an
 * exception.
 *
 * At registration, once, on the scheduler's scope: when another server holds
 * runs, they are closed just after the latest of those holds lapses, so a
 * crashed server's runs wait about a minute, not up to six.
 *
 * The token-gated `POST /api/internal/automations/reap-interrupted` runs the
 * same sweep on demand, after the interrupted-run reaper.
 *
 * A cron callback carries no requirements, so the services the job reads
 * are captured from the registering fiber — the server's domain context — and
 * provided to each tick.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import {
  reapLapsedRuns,
  reapLapsedRunsOnceTheirHoldLapses,
} from '@/application/use-cases/automations/reap-interrupted-runs'
import { settleOwedUndos } from '@/application/use-cases/automations/run/settle-write-journal'
import { sweepStuckRuns } from '@/application/use-cases/automations/sweep-stuck-runs'
import { logError } from '@/infrastructure/logging/logger'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { EmailSender } from '@/application/ports/services/email-sender'
import type { FailureAlertHoldBack } from '@/application/ports/services/failure-alert-hold-back'
import type { App } from '@/domain/models/app'

/** Every five minutes. */
const SWEEP_CRON_EXPRESSION = '*/5 * * * *'

/** Stable scheduler job id so re-registration (config reload) is idempotent. */
const SWEEP_JOB_ID = 'stuck-run-sweep'

/** The one-off close, at boot, of the runs another server held then. */
const LAPSED_CLOSE_JOB_ID = 'lapsed-run-close-at-boot'

/** One sweep of a tick, its failure logged and swallowed: the other still runs. */
const loggedOnFailure = <R>(what: string, sweep: Effect.Effect<unknown, unknown, R>) =>
  sweep.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError(`[stuck-run-sweep] ${what} failed`, cause))
    ),
    // effect-swallow: logged above; the timer re-arms in five minutes.
    Effect.catchCause(() => Effect.void),
    Effect.asVoid
  )

/**
 * How recently closed a run's owed undo is left to the server that closed it:
 * every server ticks at the same minute, and a closer settles its run within
 * seconds. A run whose closer stopped is undone at a later tick.
 */
const CLOSER_SETTLES_WITHIN_MS = 60_000

/** One tick: lapsed runs closed, stuck runs timed out, then the undo ended runs still owe. */
const sweepTick = (app: App) =>
  Effect.andThen(
    loggedOnFailure('the close of lapsed runs', reapLapsedRuns(app)),
    loggedOnFailure('scheduled sweep', sweepStuckRuns(app))
  ).pipe(
    Effect.andThen(
      loggedOnFailure(
        'the undo owed by ended runs',
        settleOwedUndos(app, { sparingRunsClosedWithinMs: CLOSER_SETTLES_WITHIN_MS })
      )
    )
  )

export const registerStuckRunSweepScheduler = (
  app: App
): Effect.Effect<
  string | undefined,
  never,
  | CronScheduler
  | AutomationRunOutcomeRepository
  | AutomationRunRepository
  | AuthRepository
  | EmailSender
  | FailureAlertHoldBack
  | TableRepository
> =>
  Effect.gen(function* () {
    const services = yield* Effect.context<
      | AutomationRunOutcomeRepository
      | AutomationRunRepository
      | AuthRepository
      | EmailSender
      | FailureAlertHoldBack
      | TableRepository
    >()
    const scheduler = yield* CronScheduler
    // Once, at boot: the runs another server still held when this one booted are
    // closed just after that hold lapses, not up to a sweep later.
    yield* scheduler.runOnce(
      () =>
        loggedOnFailure(
          'the close of runs whose hold lapses',
          reapLapsedRunsOnceTheirHoldLapses(app)
        ).pipe(Effect.provide(services)),
      { jobId: LAPSED_CLOSE_JOB_ID }
    )
    return yield* scheduler
      .schedule(SWEEP_CRON_EXPRESSION, () => sweepTick(app).pipe(Effect.provide(services)), {
        jobId: SWEEP_JOB_ID,
        timezone: resolveOperatorTimezone(process.env),
      })
      .pipe(
        Effect.catch((err) =>
          Effect.sync(() => {
            logError('[stuck-run-sweep] failed to arm the stuck-run sweep', err)
            return undefined
          })
        )
      )
  })
