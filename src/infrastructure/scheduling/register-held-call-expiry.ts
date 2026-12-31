/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Close the calls agents hold that nobody answered before their deadline
 * (`held-call-sweep.ts`), and those nobody is known to have asked for: the agents' counterpart of
 * `register-approval-expiry.ts`, on the same cadence.
 *
 * Once at start-up, in the background, for those that expired while the server
 * was stopped; that run also clears the rows already closed that still hold a
 * secret argument. Then every minute, on the server's one `CronScheduler`.
 *
 * The start-up run is registered whatever the config declares, since the rows of
 * an agent since removed are cleared too; the clock only for an app with agents,
 * as an app with none holds no call.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  clearClosedCalls,
  closeExpiredCalls,
  closeUnaskedCalls,
} from '@/application/use-cases/agents/held-call-sweep'
import { reachOfInstanceJob } from '@/domain/models/app/auth/organization-reach-service'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import type { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import type { App } from '@/domain/models/app'

/** Every minute. */
const EXPIRY_CRON_EXPRESSION = '* * * * *'

/** Stable scheduler job ids so re-registration (config reload) is idempotent. */
const EXPIRY_JOB_ID = 'held-call-expiry'
const BOOT_SWEEP_JOB_ID = 'held-call-expiry-boot'

type HeldCallServices = AgentApprovalStore | ApprovalRepository

/** One step of a sweep: a line when it changed something, its failure logged and absorbed. */
const sweepStep = <R>(
  what: string,
  program: Effect.Effect<number, unknown, R>
): Effect.Effect<void, never, R> =>
  program.pipe(
    Effect.tap((changed) =>
      changed === 0
        ? Effect.void
        : Effect.sync(() => logInfo(`[held-calls] ${what}: ${String(changed)}`))
    ),
    Effect.tapCause((cause) => Effect.sync(() => logError(`[held-calls] ${what} failed`, cause))),
    // effect-swallow: logged above; a failed sweep never fails the boot, and the next one retries.
    Effect.catchCause(() => Effect.void),
    Effect.asVoid
  )

/**
 * What each tick closes, whichever organisation a call is of: first those nobody
 * asked for, so that none of them reads `expired`.
 */
const closeUndecided = (app: App) =>
  Effect.andThen(
    sweepStep('calls nobody asked for closed', closeUnaskedCalls()),
    sweepStep(
      'expired calls closed',
      closeExpiredCalls(app).pipe(withinReach(reachOfInstanceJob(app)))
    )
  )

export const registerHeldCallExpiryScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | HeldCallServices> =>
  Effect.gen(function* () {
    const services = yield* Effect.context<HeldCallServices>()
    const scheduler = yield* CronScheduler
    const boot = Effect.andThen(
      closeUndecided(app),
      sweepStep('closed calls cleared', clearClosedCalls(app))
    )
    yield* scheduler.runOnce(() => boot.pipe(Effect.provide(services)), {
      jobId: BOOT_SWEEP_JOB_ID,
    })
    if ((app.agents ?? []).length === 0) return undefined
    return yield* armSweepSchedule(scheduler, {
      cronExpression: EXPIRY_CRON_EXPRESSION,
      jobId: EXPIRY_JOB_ID,
      armFailure: '[held-calls] failed to arm the held-call expiry sweep',
      sweep: closeUndecided(app).pipe(Effect.provide(services)),
    })
  })
