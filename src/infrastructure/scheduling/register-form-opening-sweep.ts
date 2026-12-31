/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Watch the forms an `event: opened` trigger names (`sweep-form-openings.ts`).
 *
 * Once at start-up, in the background (an opening passed while the server was
 * stopped runs now if the form is still open, and a published draft runs now),
 * then every 15 seconds on the server's one `CronScheduler`. Armed when some
 * automation declares `event: opened`, or when a run an opening queued is
 * still waiting (so it is started or cancelled): an app with neither reads
 * the openings ledger once at start and never again. `automations` is a
 * restart key, so a configuration adding or removing such a trigger re-takes
 * the decision on its next boot.
 *
 * A cron callback carries no requirements, so the services a run needs are
 * captured from the registering fiber, the server's domain context, and
 * provided to each tick.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import {
  armsFormOpeningSweep,
  sweepFormOpenings,
  type FormOpeningSweepRequirements,
} from '@/application/use-cases/automations/sweep-form-openings'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'

/** Every 15 seconds. */
const SWEEP_CRON_EXPRESSION = '*/15 * * * * *'

/** Stable scheduler job ids, so re-registration is idempotent. */
const SWEEP_JOB_ID = 'form-opening-sweep'
const BOOT_SWEEP_JOB_ID = 'form-opening-sweep-boot'

export const registerFormOpeningSweepScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | FormOpeningSweepRequirements> =>
  Effect.gen(function* () {
    if (!(yield* armsFormOpeningSweep(app))) return undefined
    const services = yield* Effect.context<FormOpeningSweepRequirements>()
    const sweep = sweepFormOpenings(app).pipe(Effect.provide(services), Effect.asVoid)
    const scheduler = yield* CronScheduler
    yield* scheduler.runOnce(() => sweep, { jobId: BOOT_SWEEP_JOB_ID })
    return yield* armSweepSchedule(scheduler, {
      cronExpression: SWEEP_CRON_EXPRESSION,
      jobId: SWEEP_JOB_ID,
      armFailure: '[form-openings] failed to arm the form-opening sweep',
      sweep,
    })
  }).pipe(Effect.withSpan('scheduling.register-form-opening-sweep'))
