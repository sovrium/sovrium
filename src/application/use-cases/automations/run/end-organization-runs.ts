/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What closing a customer organisation does to its runs still open: each ends
 * `cancelled` with the closure as its reason, by the road of a cancel. One
 * under way stops at the step it is on; one waiting for a date, an answer, a
 * slot or a release never goes on, and what it was asking is asked no more.
 * What a run had written stays, and nobody is alerted. The runs of an
 * automation serving every organisation belong to none, and are left alone.
 */

import { Effect } from 'effect'
import {
  AutomationRunRepository,
  type UnendedRun,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { logError } from '@/infrastructure/logging/logger'
import { ORGANIZATION_CLOSED } from './closed-organization'
import { closeCancelledRun } from './run-cancellation'
import type { App } from '@/domain/models/app'

/** How many one read of the runs answers; every one is ended. */
const PAGE = 200

/** End one run; one that cannot be ended is logged and holds back no other. */
const endRun = (app: App, run: UnendedRun) =>
  Effect.gen(function* () {
    if (run.status === 'held') {
      yield* (yield* AutomationRunRepository).discardHeldRun({
        id: run.id,
        error: ORGANIZATION_CLOSED,
      })
      return
    }
    yield* closeCancelledRun(app, run.id, run, ORGANIZATION_CLOSED)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[automation] a run of an organisation that closed was not ended', cause, {
          'sovrium.automation.run_id': run.id,
        })
      )
    ),
    // effect-swallow: logged above; the organisation is closed either way, and the run stops at its next step.
    Effect.ignoreCause
  )

/** End the runs past `after`, one page after the other. */
const endFrom = (
  app: App,
  after: string | undefined
): Effect.Effect<void, Effect.Error<ReturnType<typeof listed>>, EndingRequirements> =>
  Effect.gen(function* () {
    const page = yield* listed(after)
    yield* Effect.forEach(page, (run) => endRun(app, run), { discard: true })
    const last = page.at(-1)
    if (page.length === PAGE && last !== undefined) yield* endFrom(app, last.id)
  })

const listed = (after: string | undefined) =>
  Effect.flatMap(AutomationRunRepository, (runs) => runs.listUnended({ after, limit: PAGE }))

type EndingRequirements =
  Effect.Services<ReturnType<typeof listed>> | Effect.Services<ReturnType<typeof endRun>>

/** End every run of the organisation still open. Ending them again finds none. */
export const endOrganizationRuns = Effect.fn('automations.end-organization-runs')(function* (
  app: App,
  organizationId: string
) {
  yield* endFrom(app, undefined).pipe(withinReach(reachOfOrganization(app, { id: organizationId })))
})
