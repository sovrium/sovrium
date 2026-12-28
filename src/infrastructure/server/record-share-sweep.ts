/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { sweepRecordShares } from '@/application/use-cases/tables/record-share-received-programs'
import { reachOfInstanceJob } from '@/domain/models/app/auth/organization-reach-service'
import { RecordShareRepositoryLive } from '@/infrastructure/database/repositories/tables/record-share-repository-live'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/**
 * The boot hook deleting the shares of every table that no longer declares
 * `permissions.share` (`sweepRecordShares`), once, as the server's runtime is
 * built. Those shares are already inert: every door judges `share` at each
 * request. Only a server's boot sweeps, for the reason `form-clock-sweep.ts`
 * gives: another runtime over the same database may read another config.
 */
export const makeRecordShareSweepLayer = (
  app: App | undefined,
  options: { readonly atServerBoot: boolean }
) =>
  options.atServerBoot
    ? Layer.effectDiscard(
        sweepRecordShares(app?.tables ?? []).pipe(
          withinReach(reachOfInstanceJob(app ?? {})),
          Effect.tapCause((cause) =>
            Effect.sync(() =>
              logError('[tables] the shares of unshared tables could not be swept', cause)
            )
          ),
          // effect-swallow: housekeeping at boot. The shares left behind give
          // nothing (no door opens on a table without `share`), so a failure
          // never refuses to start the app; the cause is logged above.
          Effect.ignore
        )
      ).pipe(Layer.provide(RecordShareRepositoryLive))
    : Layer.empty

/** The record-share repository, and its boot sweep on a server's boot. */
export const recordShareLayers = (
  app: App | undefined,
  host: { readonly atServerBoot?: boolean | undefined }
) =>
  Layer.mergeAll(
    RecordShareRepositoryLive,
    makeRecordShareSweepLayer(app, { atServerBoot: host.atServerBoot === true })
  )
