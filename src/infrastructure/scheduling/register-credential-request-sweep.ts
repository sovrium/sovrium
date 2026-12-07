/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sweep the connections' credential requests past their expiry
 * (`credential-requests.ts`): deleted in bounded batches, earliest first, each
 * audited as expired. Once at start-up, in the background, then hourly at the
 * app's maintenance minute. Registered only when the app declares an
 * app-scoped OAuth2 connection, the only kind a request is asked for; a
 * request of a connection since removed from the config expires all the same
 * the next time one is declared, and its row is removed with its connection.
 */

import { Cause, Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { sweepExpiredCredentialRequests } from '@/application/use-cases/connections/credential-requests'
import { describeSweepFailure } from '@/infrastructure/database/read-write-sweep'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { armHourlySweep } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'

/** Stable scheduler job ids so re-registration (config reload) is idempotent. */
const SWEEP_JOB_ID = 'connection-credential-request-sweep'
const BOOT_SWEEP_JOB_ID = 'connection-credential-request-sweep-boot'

/** Whether the app declares a connection a credential request can be asked for. */
const hasAppScopedOAuth2 = (app: App): boolean =>
  (app.connections ?? []).some((conn) => {
    const props = conn.props as Readonly<Record<string, unknown>> | undefined
    return conn.type === 'oauth2' && props?.['scope'] !== 'user'
  })

/**
 * One sweep: a line when it deleted something, nothing when it deleted nothing;
 * its failure logged with its cause and absorbed, the next hour retries.
 */
const sweepOnce = (when: 'boot' | 'scheduled') =>
  Effect.suspend(() => sweepExpiredCredentialRequests({ now: new Date() })).pipe(
    Effect.tap((removed) =>
      removed === 0
        ? Effect.void
        : Effect.sync(() =>
            logInfo(
              `[connections] ${when} sweep deleted ${String(removed)} expired credential request(s)`
            )
          )
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          describeSweepFailure(
            `[connections] ${when} credential request sweep failed`,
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

type SweepRequirements = Effect.Services<ReturnType<typeof sweepExpiredCredentialRequests>>

export const registerCredentialRequestSweepScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | SweepRequirements> =>
  Effect.gen(function* () {
    if (!hasAppScopedOAuth2(app)) return undefined
    const services = yield* Effect.context<SweepRequirements>()
    const scheduler = yield* CronScheduler
    yield* scheduler.runOnce(() => sweepOnce('boot').pipe(Effect.provide(services)), {
      jobId: BOOT_SWEEP_JOB_ID,
    })
    return yield* armHourlySweep(scheduler, app.name, {
      jobId: SWEEP_JOB_ID,
      armFailure: '[connections] failed to arm the credential request sweep',
      sweep: sweepOnce('scheduled').pipe(Effect.provide(services)),
    })
  }).pipe(Effect.withSpan('scheduling.register-credential-request-sweep'))
