/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { anonymousStrategyOf } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { resolvePurgeTableAuthorship } from '@/infrastructure/database/account-purge-authorship'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { sweepIdleGuestAccounts } from '@/infrastructure/database/guest-account-sweep'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { armHourlySweep } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'

/** Stable scheduler job id so re-registration (config reload) is idempotent. */
const SWEEP_JOB_ID = 'guest-account-sweep'

/** A failed pass of the guest-account sweep. */
class GuestAccountSweepError extends Data.TaggedError('GuestAccountSweepError')<{
  readonly cause: unknown
}> {}

/**
 * Erase the guest accounts nobody has used for the anonymous strategy's
 * `deleteAfter` (`guest-account-sweep.ts`): once at start-up, in the
 * background so the start never waits on it, then every hour at the app's maintenance minute, on
 * the server's one `CronScheduler`. Armed only when the app declares the
 * anonymous strategy. A failed pass is logged and never fails the start; the
 * next hour tries again.
 */
export const registerGuestAccountSweepScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | Database> =>
  Effect.gen(function* () {
    const strategy = anonymousStrategyOf(app)
    if (strategy === undefined) return undefined
    const appTables = (app.tables ?? []).map((table) =>
      resolvePurgeTableAuthorship(app.tables, table.name)
    )
    const database = yield* Database
    const scheduler = yield* CronScheduler
    const sweepOnce = (when: 'boot' | 'scheduled') =>
      Effect.tryPromise({
        try: () =>
          sweepIdleGuestAccounts(database, strategy, { appTables, app: { ...app, runs: app } }),
        catch: (cause) => new GuestAccountSweepError({ cause }),
      }).pipe(
        Effect.tap((erased) =>
          erased === 0
            ? Effect.void
            : Effect.sync(() =>
                logInfo(
                  `[guest-accounts] ${when} sweep deleted ${String(erased)} idle guest account(s)`
                )
              )
        ),
        Effect.tapError((error) =>
          Effect.sync(() => logError(`[guest-accounts] ${when} sweep failed`, error.cause))
        ),
        // effect-swallow: logged above; a failed pass never fails the start, and the next hour retries.
        Effect.catch(() => Effect.void),
        Effect.asVoid
      )
    // In the background: the start never waits on the purge, whatever the number due.
    yield* scheduler.runOnce(() => sweepOnce('boot'), { jobId: `${SWEEP_JOB_ID}-boot` })
    return yield* armHourlySweep(scheduler, app.name, {
      jobId: SWEEP_JOB_ID,
      armFailure: '[guest-accounts] failed to arm the guest-account sweep',
      sweep: sweepOnce('scheduled'),
    })
  })
