/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import {
  organizationOfRun,
  reachOfRun,
} from '@/application/use-cases/automations/run/run-organization-reach'
import { reachRunStartedIn } from '@/application/use-cases/automations/run/stored-run-reach'
import { staffProveThemselves } from '@/domain/models/app/auth/organizations-service'
import type { App } from '@/domain/models/app'
import type {
  ApprovalOrigin,
  ApprovalRecord,
} from '@/domain/models/app/agents/approval-record-service'

/**
 * Where a call held for a person is asked from: the organisation it works in,
 * and in its `origin` that staff were behind it, where the app asks them for a
 * passkey. The approved call reaches no more than the one held.
 */
export const askedFrom = Effect.fn('agents.asked-from')(function* (
  app: Parameters<typeof staffProveThemselves>[0] | undefined,
  origin: ApprovalOrigin
) {
  const reach = yield* OrganizationBoundary
  const asStaff = reach.kind === 'staff' && staffProveThemselves(app ?? {})
  return {
    ...(yield* organizationOfRun),
    origin: asStaff ? { ...origin, asStaff } : origin,
  }
})

/**
 * `program`, the approved call of `request`, run where it was asked: in the
 * organisation the request names, as the person who asked stands there now,
 * whoever approves it (staff read every organisation and write in none). A call
 * held in an automation serving every organisation reaches what that one does.
 */
export const inReachOfRequest =
  (app: App, request: Pick<ApprovalRecord, 'organizationId' | 'requestedById' | 'origin'>) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const started = yield* reachRunStartedIn(app, {
        organizationId: request.organizationId,
        startedByHand: request.requestedById !== undefined,
        triggeredByUserId: request.requestedById ?? null,
        triggerData: { startedAsStaff: request.origin?.asStaff },
      })
      const automation = app.automations?.find(({ name }) => name === request.origin?.automation)
      const reach = automation === undefined ? started : reachOfRun(app, automation, started)
      return yield* withinReach(reach)(program)
    }).pipe(Effect.withSpan('agents.in-reach-of-request'))
