/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * No automation works inside an organisation that has closed. A run belonging
 * to one never starts there, and one under way does no further step: it ends
 * `cancelled`, the closure as its reason, so nobody is alerted and what it had
 * written stays. An automation serving every organisation works in none of
 * them, and goes on.
 *
 * The closure ends the runs it finds (`end-organization-runs.ts`); the checks
 * here hold for the rest: a record written there since, a run started while it
 * closed, and a closure written by another process. Each is one lookup by key,
 * made only for a run of an organisation.
 */

import { Effect } from 'effect'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { logError } from '@/infrastructure/logging/logger'
import type { RunAccumulator } from './types'

/** Why a run of a closed organisation ended. */
export const ORGANIZATION_CLOSED = 'The organisation was closed.'

/** Whether the run works inside an organisation that has closed. */
export const inClosedOrganization: Effect.Effect<
  boolean,
  never,
  OrganizationBoundary | OrganizationLifecycleRepository
> = Effect.gen(function* () {
  const reach = yield* OrganizationBoundary
  if (reach.kind !== 'one') return false
  const { organizationId } = reach
  return yield* (yield* OrganizationLifecycleRepository).isClosed({ organizationId }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[automation] whether the organisation of a run closed could not be read', cause)
      )
    ),
    // effect-swallow: logged above; a run is never dropped because a check failed, and the next step asks again.
    Effect.orElseSucceed(() => false)
  )
}).pipe(Effect.withSpan('automations.in-closed-organization'))

/**
 * `state` as a run cancelled mid-flight ends: `cancelled`, because its
 * organisation closed when it did, else with its own error when it had one.
 */
export const asCancelled = (
  state: RunAccumulator
): Effect.Effect<RunAccumulator, never, OrganizationBoundary | OrganizationLifecycleRepository> =>
  Effect.map(inClosedOrganization, (closed): RunAccumulator => ({
    ...state,
    runStatus: 'cancelled',
    runError: closed ? ORGANIZATION_CLOSED : (state.runError ?? 'Run cancelled'),
  })).pipe(Effect.withSpan('automations.as-cancelled'))

/** End the row a start already had (a held run released), the closure as its reason. */
export const endStartInClosed = (
  runId: string
): Effect.Effect<void, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    yield* (yield* AutomationRunRepository).finaliseRun({
      id: runId,
      status: 'cancelled',
      error: ORGANIZATION_CLOSED,
      completedAt: new Date(),
    })
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[automation] a run of a closed organisation could not be ended', cause)
      )
    ),
    // effect-swallow: logged above; the run does not start either way, and a sweep closes its row.
    Effect.ignoreCause,
    Effect.withSpan('automations.end-start-in-closed')
  )
