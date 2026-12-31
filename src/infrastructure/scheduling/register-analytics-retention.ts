/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { analyticsIsEnabled } from '@/domain/models/app/analytics/analytics-enabled'
import { purgeExpiredAnalyticsEvents } from '@/infrastructure/database/analytics-retention'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { describeSweepFailure } from '@/infrastructure/database/read-write-sweep'
import { logError } from '@/infrastructure/logging/logger'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'

/**
 * Analytics retention scheduler registration: arms the daily sweep that
 * deletes the analytics events older than `analytics.retentionDays`.
 *
 * Built like `registerActivityLogRetentionScheduler`: the same in-process
 * `CronScheduler`, the same swallow-and-log posture so one failed sweep never
 * stops the timer re-arming, and the same relationship to its token-gated
 * trigger route — `POST /api/internal/analytics/retention-due` runs the SAME
 * `purgeExpiredAnalyticsEvents` for tests, never as the production path.
 *
 * Not at boot and never on a request: a restart, a page request or a page-view
 * beacon must not become a delete over the whole events table. An event can
 * outlive its window by up to a day, against a window of 1 to 730 days.
 */

/** Typed failure for a sweep; logged, then swallowed so the timer re-arms. */
class AnalyticsRetentionSweepError extends Data.TaggedError('AnalyticsRetentionSweepError')<{
  readonly cause: unknown
}> {}

/**
 * Daily, at 03:20 in the operator timezone (`SOVRIUM_TIMEZONE`, UTC when unset)
 * — between the activity-log sweep (03:15) and the table sweep (03:30).
 */
const ANALYTICS_RETENTION_CRON_EXPRESSION = '20 3 * * *'

/** Stable scheduler job id so re-registration (config reload) is idempotent. */
const ANALYTICS_RETENTION_JOB_ID = 'analytics-retention'

/**
 * Arm the daily analytics retention sweep. Yields the scheduled job id, or
 * `undefined` when analytics is off or the scheduler could not be armed
 * (logged, non-fatal).
 */
export const registerAnalyticsRetentionScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | Database> =>
  Effect.gen(function* () {
    if (!analyticsIsEnabled(app)) return undefined
    const retentionDays =
      typeof app.analytics === 'object' ? app.analytics.retentionDays : undefined
    const database = yield* Database
    const scheduler = yield* CronScheduler
    return yield* armSweepSchedule(scheduler, {
      cronExpression: ANALYTICS_RETENTION_CRON_EXPRESSION,
      jobId: ANALYTICS_RETENTION_JOB_ID,
      armFailure: '[analytics-retention] failed to arm the analytics retention sweep',
      sweep: Effect.tryPromise({
        try: () => purgeExpiredAnalyticsEvents(database, app.name, retentionDays),
        catch: (cause) => new AnalyticsRetentionSweepError({ cause }),
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            logError(
              describeSweepFailure(
                '[analytics-retention] scheduled retention sweep failed',
                error.cause
              ),
              error.cause
            )
          })
        ),
        // effect-swallow: logged above; one failed sweep must not stop the timer re-arming.
        Effect.catch(() => Effect.void),
        Effect.asVoid
      ),
    })
  }).pipe(Effect.withSpan('scheduling.register-analytics-retention'))
