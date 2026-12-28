/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Keep browser screenshots no longer than `BROWSER_ARTIFACT_RETENTION_DAYS`
 * (`sweep-browser-artifacts.ts`).
 *
 * Once at start-up, in the background, then every day on the server's one
 * `CronScheduler`. Registered only when the app declares a `browser/run`
 * action: an app with none has no picture to delete, and no reason to list
 * storage every day. The token-gated
 * `POST /api/internal/automations/sweep-browser-artifacts` runs the same sweep
 * on demand.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { sweepBrowserArtifacts } from '@/application/use-cases/automations/sweep-browser-artifacts'
import { reachOfInstanceJob } from '@/domain/models/app/auth/organization-reach-service'
import { browserArtifactRetentionDays } from '@/domain/models/process-env/browser'
import { logError } from '@/infrastructure/logging/logger'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'

/** Every day at 03:17. */
const SWEEP_CRON_EXPRESSION = '17 3 * * *'

const SWEEP_JOB_ID = 'browser-artifact-sweep'
const BOOT_SWEEP_JOB_ID = 'browser-artifact-sweep-boot'

type SweepRequirements = StorageService | AutomationRunRepository

/** Whether the app runs a browser anywhere. */
const usesBrowser = (app: App): boolean =>
  JSON.stringify(app.automations ?? []).includes('"browser"')

/** One sweep, its failure logged and absorbed: the next day retries. */
const sweepOnce = (
  app: App,
  processEnv: Readonly<Record<string, string | undefined>>
): Effect.Effect<void, never, SweepRequirements> =>
  sweepBrowserArtifacts(browserArtifactRetentionDays(processEnv)).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[browser-artifacts] retention sweep failed', cause))
    ),
    // effect-swallow: logged above; a failed sweep never fails the boot, and it runs again tomorrow.
    Effect.catchCause(() => Effect.void),
    Effect.asVoid,
    // Every organisation's captures age the same way.
    withinReach(reachOfInstanceJob(app))
  )

export const registerBrowserArtifactSweepScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | SweepRequirements> =>
  Effect.gen(function* () {
    if (!usesBrowser(app)) return undefined
    const processEnv = yield* ProcessEnv
    const services = yield* Effect.context<SweepRequirements>()
    const scheduler = yield* CronScheduler
    yield* scheduler.runOnce(() => sweepOnce(app, processEnv).pipe(Effect.provide(services)), {
      jobId: BOOT_SWEEP_JOB_ID,
    })
    return yield* armSweepSchedule(scheduler, {
      cronExpression: SWEEP_CRON_EXPRESSION,
      jobId: SWEEP_JOB_ID,
      armFailure: '[browser-artifacts] failed to arm the retention sweep',
      sweep: sweepOnce(app, processEnv).pipe(Effect.provide(services)),
    })
  })
