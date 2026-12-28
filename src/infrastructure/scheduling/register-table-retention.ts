/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Data, Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { expireAiComputeProposals } from '@/infrastructure/database/ai-compute-status-repository'
import { declaresAiFields } from '@/infrastructure/database/ai-status-orphans'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { purgeReadNotifications } from '@/infrastructure/database/notification-retention'
import { declaresLegalKeep } from '@/infrastructure/database/organizations/organization-keep-sweep'
import { describeSweepFailure } from '@/infrastructure/database/read-write-sweep'
import { purgeExpiredTableRows } from '@/infrastructure/database/table-retention'
import { logError } from '@/infrastructure/logging/logger'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * Table retention scheduler registration: arms the daily sweep that deletes the
 * rows past each `tables[].retention` window.
 *
 * A clone of `registerActivityLogRetentionScheduler`: the same in-process
 * `CronScheduler`, whose scoped layer stops the timer with the server; the same
 * swallow-and-log posture so one failed sweep never stops the timer re-arming;
 * and the same relationship to its token-gated trigger route —
 * `POST /api/internal/tables/retention-due` runs the SAME
 * `purgeExpiredTableRows` for tests, never as the production path.
 *
 * Not at boot: a restart must not become a delete.
 */

/** Typed failure for a sweep; logged, then swallowed so the timer re-arms. */
class TableRetentionSweepError extends Data.TaggedError('TableRetentionSweepError')<{
  readonly cause: unknown
}> {}

/**
 * Daily, at 03:30 in the operator timezone (`SOVRIUM_TIMEZONE`, UTC when unset)
 * — after the account purge (03:00) and the activity-log sweep (03:15).
 */
const TABLE_RETENTION_CRON_EXPRESSION = '30 3 * * *'

/** Stable scheduler job id so re-registration (config reload) is idempotent. */
const TABLE_RETENTION_JOB_ID = 'table-retention'

/**
 * Whether any table of the app declares a retention window, the app sends
 * notifications, whose read ones are kept `notifications.retention.days` (90
 * by default), it declares an AI field, whose statuses outliving their
 * record are deleted, or it keeps records of erased organisations for a number
 * of years: all swept by the same daily run.
 */
const declaresRetention = (app: App): boolean =>
  app.notifications !== undefined ||
  declaresAiFields(app) ||
  declaresLegalKeep(app) ||
  (app.tables ?? []).some((table) => table.retention !== undefined)

/** One half of the daily sweep, its failure logged with its cause and then left behind. */
const sweepPart = (label: string, purge: () => Promise<unknown>) =>
  Effect.tryPromise({
    try: purge,
    catch: (cause) => new TableRetentionSweepError({ cause }),
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        const failure = Cause.squash(cause)
        const thrown = failure instanceof TableRetentionSweepError ? failure.cause : failure
        logError(describeSweepFailure(`[table-retention] ${label} failed`, thrown), thrown)
      })
    ),
    // effect-swallow: one half failing must neither skip the other half nor stop the timer re-arming.
    Effect.catch(() => Effect.void),
    Effect.asVoid
  )

/**
 * The daily sweep: the tables' rows, the notifications, then the proposals of
 * reviewed AI fields older than 30 days. Each part stands alone, so a table
 * purge that throws still lets the notifications and proposals expire.
 */
const dailySweep = (database: DatabaseService, app: App) =>
  Effect.andThen(
    Effect.andThen(
      sweepPart('scheduled table retention sweep', () => purgeExpiredTableRows(database, app)),
      sweepPart('scheduled notification retention sweep', () =>
        purgeReadNotifications(database.client, app)
      )
    ),
    sweepPart('scheduled proposal expiry sweep', () =>
      declaresAiFields(app)
        ? expireAiComputeProposals(database.client, app.name)
        : Promise.resolve(0)
    )
  )

/**
 * Arm the daily table retention sweep. Yields the scheduled job id, or
 * `undefined` when no table declares a window or the scheduler could not be
 * armed (logged, non-fatal).
 */
export const registerTableRetentionScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | Database> =>
  Effect.gen(function* () {
    if (!declaresRetention(app)) return undefined
    const database = yield* Database
    const scheduler = yield* CronScheduler
    return yield* armSweepSchedule(scheduler, {
      cronExpression: TABLE_RETENTION_CRON_EXPRESSION,
      jobId: TABLE_RETENTION_JOB_ID,
      armFailure: '[table-retention] failed to arm the table retention sweep',
      sweep: dailySweep(database, app),
    })
  }).pipe(Effect.withSpan('scheduling.register-table-retention'))
