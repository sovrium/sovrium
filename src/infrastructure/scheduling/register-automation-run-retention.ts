/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { holdErasuresOverRequests } from '@/infrastructure/database/approval-request-erasure-sweep'
import { holdErasuresOverRuns } from '@/infrastructure/database/automation-run-erasure-sweep'
import { sweepAutomationRuns } from '@/infrastructure/database/automation-run-retention'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { describeSweepFailure } from '@/infrastructure/database/read-write-sweep'
import { logError } from '@/infrastructure/logging/logger'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import type { RunPeopleApp } from '@/domain/models/app/automations/run-named-people-service'

/**
 * The run-history sweep's registration: a daily job that deletes the ended runs
 * older than `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` (ninety days when unset),
 * then empties the runs, and the approval requests, that still name a person
 * whose account was erased. The
 * token-gated `POST /api/internal/automations/prune-runs` runs the same sweep.
 *
 * The second half also runs once at start-up, in the background, so the start
 * never waits on it: an erasure done before an upgrade is honoured the day of
 * the upgrade, and one a stop cut short is ended by the next start. An app that
 * declares no automation today may hold the runs of those it had, so it runs there too.
 */

/** Typed failure for a sweep; logged, then swallowed so the timer re-arms. */
class AutomationRunRetentionSweepError extends Data.TaggedError(
  'AutomationRunRetentionSweepError'
)<{
  readonly cause: unknown
}> {}

/** Daily, at 03:45 in the operator timezone — after the table sweep (03:30). */
const RUN_RETENTION_CRON_EXPRESSION = '45 3 * * *'

/** Stable scheduler job id so re-registration (config reload) is idempotent. */
const RUN_RETENTION_JOB_ID = 'automation-run-retention'

/** The id the start-up pass runs under. */
const BOOT_JOB_ID = 'automation-run-erasures-boot'

/** One run of `sweep`, its failure logged and absorbed: the next one retries. */
const absorbed = (when: string, sweep: () => Promise<unknown>): Effect.Effect<void> =>
  Effect.tryPromise({
    try: sweep,
    catch: (cause) => new AutomationRunRetentionSweepError({ cause }),
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        logError(
          describeSweepFailure(`[automation-run-retention] ${when} sweep failed`, error.cause),
          error.cause
        )
      })
    ),
    // effect-swallow: logged above; a failed sweep never fails the start, and the daily one re-arms.
    Effect.catch(() => Effect.void),
    Effect.asVoid
  )

/**
 * Arm the daily run-history sweep of `app` and start the background pass. Yields
 * the scheduled job id, or `undefined` when the scheduler could not be armed
 * (logged, non-fatal). The window is read from `ProcessEnv` (validated at boot).
 */
export const registerAutomationRunRetentionScheduler = (
  app: RunPeopleApp
): Effect.Effect<string | undefined, never, CronScheduler | Database> =>
  Effect.gen(function* () {
    const env = yield* ProcessEnv
    const database = yield* Database
    const scheduler = yield* CronScheduler
    yield* scheduler.runOnce(
      () =>
        absorbed('start-up', async () => {
          await holdErasuresOverRequests(database)
          await holdErasuresOverRuns(database, app)
        }),
      { jobId: BOOT_JOB_ID }
    )
    return yield* scheduler
      .schedule(
        RUN_RETENTION_CRON_EXPRESSION,
        () => absorbed('scheduled', () => sweepAutomationRuns(database, app, env)),
        { jobId: RUN_RETENTION_JOB_ID, timezone: resolveOperatorTimezone(process.env) }
      )
      .pipe(
        Effect.catch((err) =>
          Effect.sync(() => {
            logError('[automation-run-retention] failed to arm the run-history sweep', err)
            return undefined
          })
        )
      )
  }).pipe(Effect.withSpan('scheduling.register-automation-run-retention'))
