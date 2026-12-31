/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { rememberedForCaller } from '@/application/ports/services/identity-stamp'
import { isHeldByCredential } from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { membershipOf, resolveActiveOrganization } from './active-organization'
import type { App } from '@/domain/models/app'
import type {
  OrganizationStanding,
  ReachCaller,
} from '@/domain/models/app/auth/organization-reach-service'

/** {@link ReachCaller}, once her role in the app is read and judged. */
interface StandingCaller extends ReachCaller {
  /** Whether she stands as an administrator with the session she asks with (`standsAsStaff`). */
  readonly isAdministrator: boolean
}

/** Her one organisation, when she belongs to exactly one: nobody has to choose it. */
const soleOrganization = Effect.fnUntraced(function* (userId: string) {
  const memberships = yield* (yield* OrganizationRepository).listMemberships(userId)
  const [only] = memberships
  return memberships.length === 1 && only !== undefined ? membershipOf(only) : undefined
})

const standingOf = Effect.fnUntraced(function* (app: App, caller: StandingCaller) {
  const { userId, activeOrganizationId, byKey, isAdministrator } = caller
  const held = isHeldByCredential(caller)
  const chosen =
    byKey === true && !held
      ? yield* soleOrganization(userId)
      : yield* resolveActiveOrganization(app, { userId, activeOrganizationId })
  if (chosen !== undefined) return { kind: 'one', id: chosen.id, role: chosen.role } as const
  if (!isAdministrator || held) return { kind: 'none' } as const
  const memberships = yield* (yield* OrganizationRepository).listMemberships(userId)
  return memberships.length === 0 ? ({ kind: 'staff' } as const) : ({ kind: 'none' } as const)
})

/**
 * What a signed-in caller is to the app's customer organisations, read once per
 * request. She works in the one she chose, for as long as she belongs to it. An
 * administrator who belongs to none is staff; anyone else who belongs to none,
 * or chose none, is nobody here. An app serving no organisations is not asked:
 * `undefined`, and no statement runs.
 *
 * The answer is a fact about her like her role and her groups: what the
 * identity stamp vouches for costs no statement, and a membership withdrawn or
 * an organisation closed moves the stamp, so it is read again on her next request.
 */
export const resolveOrganizationStanding = Effect.fn('auth.resolve-organization-standing')(
  function* (app: App, caller: StandingCaller) {
    if (!servesOrganizations(app)) return undefined
    const asked = [
      caller.activeOrganizationId ?? null,
      caller.byKey === true,
      caller.isAdministrator,
    ]
    const standing: OrganizationStanding = yield* rememberedForCaller(
      { kind: 'organization', scope: JSON.stringify(asked) },
      caller.userId,
      standingOf(app, caller)
    )
    return standing
  }
)
