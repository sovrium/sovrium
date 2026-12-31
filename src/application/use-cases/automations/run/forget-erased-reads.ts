/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run ended by somebody else than itself keeps of an organisation whose
 * erasure has begun: nothing, as one that writes its own end
 * (`run-refs-hand-over.ts`). Asked once the run's writes are undone or kept, since
 * emptying a run takes with it what would undo them.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/** Empty those of the ended runs `runIds` holding something of an erased organisation. */
export const forgetErasedReads = (
  app: App,
  runIds: readonly string[]
): Effect.Effect<void, never, AutomationRunRepository> =>
  (servesOrganizations(app) && runIds.length > 0
    ? AutomationRunRepository.use((repo) => repo.forgetErasedReads(runIds))
    : Effect.void
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[automation] what ended runs keep of an erased organisation was not read', cause)
      )
    ),
    // effect-swallow: logged above; the run sweep reads the runs nobody indexed, and holds every erasure over them.
    Effect.ignoreCause,
    Effect.withSpan('automations.forget-erased-reads')
  )
