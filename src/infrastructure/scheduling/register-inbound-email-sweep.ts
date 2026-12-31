/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sweep the received email past its trigger's `retentionDays`
 * (`inbound-email-ledger.ts`): the ledger row, the attachments it stored and
 * the runs it started, with their steps. Once at start-up, in the background,
 * then hourly at the app's maintenance minute. Registered for every app: mail
 * an automation received outlives the trigger that received it, and is still
 * forgotten after the default 30 days once that trigger is gone.
 */

import { Cause, Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { sweepExpiredInboundEmail } from '@/application/use-cases/automations/inbound-email-ledger'
import { describeSweepFailure } from '@/infrastructure/database/read-write-sweep'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { armHourlySweep } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'

/** Stable scheduler job ids so re-registration (config reload) is idempotent. */
const SWEEP_JOB_ID = 'inbound-email-retention-sweep'
const BOOT_SWEEP_JOB_ID = 'inbound-email-retention-sweep-boot'

/**
 * One sweep: a line when it deleted something, nothing when it deleted nothing;
 * its failure logged with its cause and absorbed, the next hour retries.
 */
const sweepOnce = (app: App, when: 'boot' | 'scheduled') =>
  Effect.suspend(() => sweepExpiredInboundEmail(app)).pipe(
    Effect.tap((removed) =>
      removed === 0
        ? Effect.void
        : Effect.sync(() =>
            logInfo(
              `[inbound-email] ${when} sweep deleted ${String(removed)} received message(s) past their retention`
            )
          )
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          describeSweepFailure(
            `[inbound-email] ${when} received-email retention sweep failed`,
            Cause.squash(cause)
          ),
          cause
        )
      )
    ),
    // effect-swallow: logged above; a failed sweep never fails the boot, and the next hour retries.
    Effect.catchCause(() => Effect.void),
    Effect.asVoid
  )

type SweepRequirements = Effect.Services<ReturnType<typeof sweepExpiredInboundEmail>>

export const registerInboundEmailSweepScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | SweepRequirements> =>
  Effect.gen(function* () {
    const services = yield* Effect.context<SweepRequirements>()
    const scheduler = yield* CronScheduler
    yield* scheduler.runOnce(() => sweepOnce(app, 'boot').pipe(Effect.provide(services)), {
      jobId: BOOT_SWEEP_JOB_ID,
    })
    return yield* armHourlySweep(scheduler, app.name, {
      jobId: SWEEP_JOB_ID,
      armFailure: '[inbound-email] failed to arm the received-email retention sweep',
      sweep: sweepOnce(app, 'scheduled').pipe(Effect.provide(services)),
    })
  }).pipe(Effect.withSpan('scheduling.register-inbound-email-sweep'))
