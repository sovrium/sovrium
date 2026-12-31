/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { expireHeldRuns } from '@/application/use-cases/automations/expire-held-runs'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { armHourlySweep } from './arm-sweep-schedule'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'

/** Stable scheduler job ids so re-registration (config reload) is idempotent. */
const SWEEP_JOB_ID = 'held-run-sweep'
const BOOT_SWEEP_JOB_ID = 'held-run-sweep-boot'

type SweepRequirements = AutomationRunRepository | AuditLogRepository

/** One pass, its outcome logged when it discarded anything, its failure absorbed. */
const sweepOnce = (when: 'boot' | 'scheduled') =>
  expireHeldRuns().pipe(
    Effect.tap((discarded) =>
      discarded === 0
        ? Effect.void
        : Effect.sync(() =>
            logInfo(`[held-runs] ${when} sweep discarded ${String(discarded)} expired held run(s)`)
          )
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError(`[held-runs] ${when} sweep failed`, cause))
    ),
    // effect-swallow: logged above; a failed pass never fails the boot, and the next hour retries.
    Effect.catchCause(() => Effect.void),
    Effect.asVoid
  )

/**
 * Discard the runs flood protection held for longer than
 * `SOVRIUM_AUTOMATION_HELD_RUN_DAYS` (`expire-held-runs.ts`): once at start-up,
 * then every hour at the app's maintenance minute, on the server's one
 * `CronScheduler`. Registered only when an automation declares flood
 * protection: no other app holds a run.
 */
export const registerHeldRunSweepScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | SweepRequirements> =>
  Effect.gen(function* () {
    const floods = (app.automations ?? []).some(
      (automation) => automation.concurrency?.floodProtection !== undefined
    )
    if (!floods) return undefined
    const services = yield* Effect.context<SweepRequirements>()
    const scheduler = yield* CronScheduler
    yield* scheduler.runOnce(() => sweepOnce('boot').pipe(Effect.provide(services)), {
      jobId: BOOT_SWEEP_JOB_ID,
    })
    return yield* armHourlySweep(scheduler, app.name, {
      jobId: SWEEP_JOB_ID,
      armFailure: '[held-runs] failed to arm the held-run sweep',
      sweep: sweepOnce('scheduled').pipe(Effect.provide(services)),
    })
  })
