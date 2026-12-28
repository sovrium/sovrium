/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { sweepStartedBookingLinks } from '@/application/use-cases/forms/sweep-started-booking-links'
import { reachOfInstanceJob } from '@/domain/models/app/auth/organization-reach-service'
import { describeSweepFailure } from '@/infrastructure/database/read-write-sweep'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { BookingRepository } from '@/application/ports/repositories/forms/booking-repository'
import type { App } from '@/domain/models/app'

/** Daily, at 03:40 in the operator's timezone. */
const SWEEP_CRON_EXPRESSION = '0 40 3 * * *'

/** Stable scheduler job ids, so re-registration (a config reload) is idempotent. */
const SWEEP_JOB_ID = 'booking-link-sweep'
const BOOT_SWEEP_JOB_ID = 'booking-link-sweep-boot'

/** True when some form of the app books slots: only then is there a link to sweep. */
const booksSlots = (app: App): boolean =>
  (app.forms ?? []).some((form) => form.fields.some((field) => field.kind === 'appointment'))

/**
 * One sweep: a line when it deleted something, nothing when it deleted nothing;
 * a failure logged and swallowed, so the next day retries.
 */
const sweepOnce = (app: App, when: 'boot' | 'scheduled') =>
  sweepStartedBookingLinks().pipe(
    Effect.tap((removed) =>
      removed === 0
        ? Effect.void
        : Effect.sync(() =>
            logInfo(
              `[booking-links] ${when} sweep deleted ${String(removed)} started booking link(s)`
            )
          )
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          describeSweepFailure(`[booking-links] ${when} sweep failed`, Cause.squash(cause)),
          cause
        )
      )
    ),
    // effect-swallow: logged above; a failed sweep never fails the boot, and the next day retries.
    Effect.catchCause(() => Effect.void),
    Effect.asVoid,
    // Every organisation's bookings start the same way.
    withinReach(reachOfInstanceJob(app))
  )

/**
 * The private links of bookings that started: deleted at boot, then daily.
 * Armed only for an app with an appointment question.
 */
export const registerBookingLinkSweepScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | BookingRepository> =>
  Effect.gen(function* () {
    if (!booksSlots(app)) return undefined
    const services = yield* Effect.context<BookingRepository>()
    const scheduler = yield* CronScheduler
    yield* scheduler.runOnce(() => sweepOnce(app, 'boot').pipe(Effect.provide(services)), {
      jobId: BOOT_SWEEP_JOB_ID,
    })
    return yield* armSweepSchedule(scheduler, {
      cronExpression: SWEEP_CRON_EXPRESSION,
      jobId: SWEEP_JOB_ID,
      armFailure: '[booking-links] failed to arm the booking-link sweep',
      sweep: sweepOnce(app, 'scheduled').pipe(Effect.provide(services)),
    })
  }).pipe(Effect.withSpan('scheduling.register-booking-link-sweep'))
