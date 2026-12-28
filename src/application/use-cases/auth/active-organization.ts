/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  OrganizationRepository,
  type OrganizationMembershipRecord,
} from '@/application/ports/repositories/auth/organization-repository'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  servesOrganizations,
  type OrganizationRole,
} from '@/domain/models/app/auth/organizations-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** The organisation a request works in, and what its caller is there. */
export interface ActiveOrganization {
  readonly id: string
  readonly name: string
  readonly role: OrganizationRole
}

/** Who asks, and the organisation her session names. */
export interface OrganizationCaller {
  readonly userId: string
  readonly activeOrganizationId: string | null | undefined
}

/**
 * The stored role as one of the two there are. Anything but `owner` is a
 * `member`: an unknown value never gives more than belonging does.
 */
export const organizationRoleOf = (stored: string): OrganizationRole =>
  stored === 'owner' ? 'owner' : 'member'

/** An organisation as its people read it, from a membership as stored. */
export const membershipOf = ({
  id,
  name,
  role,
}: OrganizationMembershipRecord): ActiveOrganization => ({
  id,
  name,
  role: organizationRoleOf(role),
})

/** What a person is in an organisation, from her membership as stored now, or `undefined`. */
export const roleInOrganization = Effect.fn('auth.role-in-organization')(function* (
  userId: string,
  organizationId: string
) {
  const membership = yield* (yield* OrganizationRepository).findMembership(userId, organizationId)
  return membership === undefined ? undefined : organizationRoleOf(membership.role)
})

/**
 * Her membership of an organisation she owns, as stored now: THE question asked
 * before an act only an owner has. `undefined` alike for one that does not
 * exist, one that closed, one she is not in and one she is a member of.
 */
export const ownedOrganization = Effect.fn('auth.owned-organization')(function* (
  userId: string,
  organizationId: string
) {
  const membership = yield* (yield* OrganizationRepository).findMembership(userId, organizationId)
  return membership !== undefined && organizationRoleOf(membership.role) === 'owner'
    ? membership
    : undefined
})

/**
 * The organisation a request works in: THE answer, for every surface that asks.
 *
 * What the session names is a preference, never a grant. Her membership is read
 * from its row on every call, so a person removed from an organisation has
 * none from her next request, on every session she holds, whatever they still
 * name. She is not moved to another one of hers here: a request never lands in
 * an organisation nobody chose.
 *
 * `undefined` is no organisation: a visitor, a person who belongs to none or
 * chose none, one removed from the one she chose, and every caller of an app
 * that serves no organisations, for whom no statement runs.
 */
export const resolveActiveOrganization = Effect.fn('auth.resolve-active-organization')(function* (
  app: App,
  caller: OrganizationCaller | undefined
) {
  if (!servesOrganizations(app)) return undefined
  const chosen = caller?.activeOrganizationId
  if (caller === undefined || chosen === undefined || chosen === null) return undefined
  const repository = yield* OrganizationRepository
  const membership = yield* repository.findMembership(caller.userId, chosen)
  return membership === undefined ? undefined : membershipOf(membership)
})

/**
 * The organisation a page's reader works in, with what she is there: THE guard
 * of every block drawn from it, asked before anything of it is read. One
 * statement, her membership as stored now.
 *
 * `undefined`, and no statement, for a visitor, a guest, somebody who works in
 * none, an API key whoever holds it, and an app serving no organisations.
 */
export const organizationOfPageReader = Effect.fn('auth.organization-of-page-reader')(function* (
  app: App,
  session: SessionInfo | undefined
) {
  if (session?.standing?.kind !== 'one' || isGuestSession(session.userId)) return undefined
  if (session.byKey === true) return undefined
  const { userId, standing } = session
  const works = yield* resolveActiveOrganization(app, { userId, activeOrganizationId: standing.id })
  return works === undefined ? undefined : { ...works, userId }
})

/** An organisation of hers, as an answer names it. */
export interface NamedOrganization {
  readonly id: string
  readonly name: string
}

const named = (organization: NamedOrganization | undefined): NamedOrganization | null =>
  organization === undefined ? null : { id: organization.id, name: organization.name }

/**
 * What somebody is told when a page of hers was drawn in another organisation
 * than the one she works in: the one she works in, and the one the page was
 * drawn in, `null` when there is none to name.
 *
 * The second is looked for among the open organisations she belongs to NOW, by
 * `drawnIn`, and never read from what the page sent: one she left, one closed
 * and one she never belonged to are all `null`, and none is named.
 */
export const organizationsOfDrawnPage = Effect.fn('auth.organizations-of-drawn-page')(function* (
  app: App,
  caller: OrganizationCaller,
  drawnIn: (organizationId: string) => boolean
) {
  const active = yield* resolveActiveOrganization(app, caller)
  const memberships = yield* (yield* OrganizationRepository).listMemberships(caller.userId)
  const drawn = memberships.find(({ id }) => drawnIn(id))
  return { organization: named(active), drawnIn: named(drawn) }
})
