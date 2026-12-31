/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a person approves when a program asks to act as her, on the device
 * approval or on the consent screen: the limits it asked for, over what she may
 * point at, and the one organisation it will work in, among hers.
 */

import { Effect } from 'effect'
import {
  OrganizationRepository,
  type OrganizationDatabaseError,
} from '@/application/ports/repositories/auth/organization-repository'
import { FULL_API_KEY_SCOPE } from '@/domain/models/app/auth/api-key-scope-service'
import {
  reachOfNobody,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { membershipOf, type ActiveOrganization } from './active-organization'
import { judgeKeyLimits } from './api-key-limits'
import type { ProgramApprovalJudgement } from '@/application/ports/contracts/auth-hook-policies'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { App } from '@/domain/models/app'

/**
 * The organisations a sign-in may be approved for: hers, by name, with her role
 * in each. `undefined` in an app serving none, at no statement.
 */
export const approvableOrganizations = (
  app: App,
  userId: string
): Effect.Effect<
  readonly ActiveOrganization[] | undefined,
  OrganizationDatabaseError,
  OrganizationRepository
> =>
  Effect.gen(function* () {
    if (!servesOrganizations(app)) return undefined
    const memberships = yield* (yield* OrganizationRepository).listMemberships(userId)
    return memberships.map(membershipOf)
  }).pipe(Effect.withSpan('auth.approvable-organizations'))

/** The organisation a decision is for: the one named, else her only one. */
const chosenAmong = (
  hers: readonly ActiveOrganization[],
  named: string | undefined
): string | Extract<ProgramApprovalJudgement, { ok: false }> => {
  const candidates = named === undefined ? hers : hers.filter(({ id }) => id === named)
  const [only, ...others] = candidates
  if (only === undefined) return { ok: false, reason: 'unknown-organization' }
  return others.length === 0 ? only.id : { ok: false, reason: 'unnamed-organization' }
}

/**
 * The reach a program works in once she allows it for one of `hers`, as the
 * owner or the member she is there: what it may do is judged in it, whichever
 * organisation she works in herself. Neutral in an app serving none.
 */
export const reachApprovedFor = (
  app: App,
  userId: string,
  organization: ActiveOrganization
): OrganizationReach =>
  reachOfOrganization(app, {
    id: organization.id,
    holder: { userId, role: organization.role },
  })

/**
 * The reach of a decision already accepted for the organisation it names, else
 * for her only one: nobody's when it names none that is hers. Her memberships
 * are one read; an app serving no organisations is asked nothing.
 */
export const reachOfApproval = Effect.fn('auth.reach-of-approval')(function* (
  app: App,
  userId: string,
  named: string | undefined
) {
  const hers = yield* approvableOrganizations(app, userId)
  if (hers === undefined) return reachOfNobody(app)
  const chosen = chosenAmong(hers, named)
  const organization = hers.find(({ id }) => id === chosen)
  return organization === undefined
    ? reachOfNobody(app)
    : reachApprovedFor(app, userId, organization)
})

/** Whether she may approve a program with these limits for this organisation, and which it is. */
export const judgeProgramApproval = Effect.fn('auth.judge-program-approval')(function* (
  app: App,
  decision: {
    readonly userId: string
    readonly organization: string | undefined
    readonly scope: ApiKeyScopeAnswer | undefined
  }
) {
  const { userId, organization: named, scope } = decision
  const hers = yield* approvableOrganizations(app, userId)
  const chosen = hers === undefined ? named : chosenAmong(hers, named)
  if (typeof chosen === 'object') return chosen
  const judged = yield* judgeKeyLimits(
    app,
    { userId, activeOrganizationId: chosen },
    {
      ...(scope ?? FULL_API_KEY_SCOPE),
      ...(chosen === undefined ? {} : { organization: chosen }),
    }
  )
  return judged satisfies ProgramApprovalJudgement
})
