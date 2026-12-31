/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { sweepConfidentialRuns } from '@/application/use-cases/automations/sweep-confidential-runs'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { armHourlySweep } from './arm-sweep-schedule'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'

/** Stable scheduler job ids so re-registration (config reload) is idempotent. */
const SWEEP_JOB_ID = 'confidential-run-sweep'
const BOOT_SWEEP_JOB_ID = 'confidential-run-sweep-boot'

/**
 * One pass, its outcome logged when it withheld anything, its failure absorbed:
 * the next hour retries.
 */
const sweepOnce = (when: 'boot' | 'scheduled') =>
  sweepConfidentialRuns.pipe(
    Effect.tap((withheld) =>
      withheld === 0
        ? Effect.void
        : Effect.sync(() =>
            logInfo(
              `[confidential-runs] ${when} sweep withheld the values of ${String(withheld)} ended run(s)`
            )
          )
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError(`[confidential-runs] ${when} sweep failed`, cause))
    ),
    // effect-swallow: logged above; a failed pass never fails the boot, and the next hour retries.
    Effect.catchCause(() => Effect.void),
    Effect.asVoid
  )

/**
 * Withhold the ended confidential runs that still hold a value
 * (`sweep-confidential-runs.ts`): once at start-up, then every hour at the
 * app's maintenance minute. Both live on the server's one `CronScheduler`,
 * whose layer acquires its jobs with `Effect.acquireRelease`: closing the
 * server's scope interrupts a pass in flight, so the sweep outlives nothing.
 * Registered whatever the config declares: a run's mark, not the config, says
 * whether it is confidential.
 */
export const registerConfidentialRunSweepScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | AutomationRunRepository> =>
  Effect.gen(function* () {
    const services = yield* Effect.context<AutomationRunRepository>()
    const scheduler = yield* CronScheduler
    yield* scheduler.runOnce(() => sweepOnce('boot').pipe(Effect.provide(services)), {
      jobId: BOOT_SWEEP_JOB_ID,
    })
    return yield* armHourlySweep(scheduler, app.name, {
      jobId: SWEEP_JOB_ID,
      armFailure: '[confidential-runs] failed to arm the confidential-run sweep',
      sweep: sweepOnce('scheduled').pipe(Effect.provide(services)),
    })
  })
