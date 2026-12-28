/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { sweepFormClocks } from '@/application/use-cases/forms/sweep-form-clocks'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
} from '@/domain/models/app/auth/organization-reach-service'
import { FormClockRepositoryLive } from '@/infrastructure/database/repositories/forms/form-clock-repository-live'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/**
 * The sweep itself, over whichever clock repository it is given: deletes the
 * clocks of forms no longer declared or no longer timed (`sweepFormClocks`).
 * It provides nothing, and a failure never refuses the boot.
 */
export const formClockSweep = (app: App | undefined) =>
  Layer.effectDiscard(
    sweepFormClocks(app?.forms ?? []).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[forms] the clocks of untimed forms could not be swept', cause))
      ),
      // effect-swallow: housekeeping at boot. A clock left behind keeps its
      // form closed to one respondent until the next restart, which is no
      // reason to refuse to start the whole app; the cause is logged above.
      Effect.ignore,
      withinReach(app === undefined ? NEUTRAL_REACH : reachOfInstanceJob(app))
    )
  )

/**
 * The boot hook that runs {@link formClockSweep} on the live table, once, as
 * the server's runtime is built, before the port binds.
 *
 * Only a server's boot sweeps (`atServerBoot`). Any other runtime built over
 * the same database (`sovrium automations test`, a static build, a unit test)
 * may read another config than the one the server runs, so it deletes nothing:
 * a command that only tries a config must never forget the clocks of the
 * respondents of the app that is running.
 */
export const makeFormClockSweepLayer = (
  app: App | undefined,
  options: { readonly atServerBoot: boolean }
) =>
  options.atServerBoot
    ? formClockSweep(app).pipe(Layer.provide(FormClockRepositoryLive))
    : Layer.empty
