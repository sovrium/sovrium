/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The people of a customer organisation: who reads the list, who changes it,
 * and how one leaves.
 *
 * Whether the caller may is decided here, from her membership as stored now,
 * and again inside the transaction that writes. An organisation she is not in,
 * one that does not exist and an act her role there does not allow are one and
 * the same `absent`, which the route answers 404.
 */

import { Effect } from 'effect'
import {
  OrganizationMemberRepository,
  type GoneMember,
  type MemberRefusal,
  type OrganizationMemberRecord,
} from '@/application/ports/repositories/auth/organization-member-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  PEOPLE_PER_READ,
  type OrganizationPeople,
} from '@/domain/models/app/auth/organization-people-service'
import {
  standsAsStaff,
  type OrganizationRole,
} from '@/domain/models/app/auth/organizations-service'
import {
  organizationOfPageReader,
  organizationRoleOf,
  ownedOrganization,
  roleInOrganization,
} from './active-organization'
import { closeLiveConnectionsOnGrantChange } from './close-live-connections'
import { authorActor } from './record-user-acts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** Who asks, and how she opened her session. */
export interface MemberActor {
  readonly userId: string
  readonly signInMethod: string | null | undefined
}

/** A person as the people of her organisation read her. */
const shownMember = ({ role, joinedAt, ...person }: OrganizationMemberRecord) => ({
  ...person,
  role: organizationRoleOf(role),
  joinedAt: joinedAt.toISOString(),
})

/** One page of the people of an organisation, as somebody of that role in it reads them. */
const pageOfPeople = Effect.fnUntraced(function* (
  organizationId: string,
  role: OrganizationRole,
  page: { readonly limit: number; readonly offset: number }
) {
  const { members, total, waitingInvitations } = yield* (yield* OrganizationMemberRepository).list(
    organizationId,
    page,
    role === 'owner' ? new Date() : undefined
  )
  return {
    members: members.map(shownMember),
    total,
    ...(waitingInvitations === undefined ? {} : { waitingInvitations }),
  }
})

/**
 * One page of its people, for one of them; `undefined` for anybody else. An
 * owner also reads how many invitations nobody has answered yet; for a member
 * the answer has no such key.
 */
export const listOrganizationMembers = Effect.fn('auth.organization-members.list')(function* (
  userId: string,
  organizationId: string,
  page: { readonly limit: number; readonly offset: number }
) {
  const role = yield* roleInOrganization(userId, organizationId)
  return role === undefined ? undefined : yield* pageOfPeople(organizationId, role, page)
})

/** What to call a person: her name, else her address, else, for an account holding neither, its id. */
const calledOf = ({ name, email, userId }: OrganizationMemberRecord): string =>
  [name?.trim(), email].find((word) => word !== undefined && word !== '') ?? userId

/**
 * One page of the people of any organisation, for staff, whose standing the
 * route already checked, with what to call each and whether staff are offered
 * to make her its owner: each of them, while it is open and nobody owns it.
 * One erased has none left; `undefined` for one that does not exist, or that
 * the caller does not reach.
 */
export const listOrganizationMembersForStaff = Effect.fn('auth.organization-members.for-staff')(
  function* (organizationId: string, page: { readonly limit: number; readonly offset: number }) {
    const reach = yield* OrganizationBoundary
    if (reach.kind === 'none') return undefined
    if (reach.kind === 'one' && reach.organizationId !== organizationId) return undefined
    const { organizations } = yield* (yield* OrganizationRepository).listForStaff({
      only: organizationId,
      limit: 1,
      offset: 0,
    })
    const [organization] = organizations
    if (organization === undefined) return undefined
    const mayBecomeOwner = organization.status === 'open' && organization.ownerCount === 0
    const { members, total } = yield* (yield* OrganizationMemberRepository).list(
      organizationId,
      page
    )
    return {
      members: members.map((member) => ({
        ...shownMember(member),
        nameLabel: calledOf(member),
        mayBecomeOwner,
      })),
      total,
    }
  }
)

/**
 * The first page of the people of the organisation a page's reader works in,
 * with its name: her membership and one read of the people, whatever their
 * number. `undefined`, and no statement, for a visitor, a guest, somebody who
 * works in none and an app serving no organisations.
 */
export const organizationPeopleOfPageReader = Effect.fn('auth.organization-members.of-page-reader')(
  function* (app: App, session: SessionInfo | undefined) {
    const reader = yield* organizationOfPageReader(app, session)
    if (reader === undefined) return undefined
    const { id, name, role, userId } = reader
    const people: OrganizationPeople = {
      organization: { id, name },
      readerId: userId,
      ...(yield* pageOfPeople(id, role, { limit: PEOPLE_PER_READ, offset: 0 })),
    }
    return people
  }
)

/**
 * Whether she acts here as staff: an administrator of the app, holding what the
 * app asks of one, who does not own the organisation herself.
 */
const actsAsStaff = (app: App, actor: MemberActor) =>
  Effect.map(getUserRole(actor.userId, app), (role) => standsAsStaff(app, role, actor.signInMethod))

/** Staff changed a role: the organisation, the person and who did it, by id. */
const recordStaffChange = Effect.fnUntraced(function* (
  staffId: string,
  organizationId: string,
  change: { readonly userId: string; readonly previousRole: string; readonly role: string }
) {
  yield* emitAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_MEMBER_ROLE_CHANGED,
    actor: yield* authorActor({ kind: 'user', userId: staffId }),
    resourceId: organizationId,
    severity: 'warning',
    result: 'success',
    transport: 'api',
    metadata: change,
  })
})

/**
 * Give a person the other role. An owner may, and so may staff, for an
 * organisation whose owner is gone; the last owner stays one whoever asks.
 */
export const changeMemberRole = Effect.fn('auth.organization-members.change-role')(function* (
  app: App,
  actor: MemberActor,
  target: { readonly organizationId: string; readonly memberId: string },
  role: OrganizationRole
) {
  const { organizationId } = target
  const owns = (yield* ownedOrganization(actor.userId, organizationId)) !== undefined
  if (!owns && !(yield* actsAsStaff(app, actor))) return { kind: 'absent' } as const
  const outcome = yield* (yield* OrganizationMemberRepository).changeRole(
    { ...target, ownerId: owns ? actor.userId : undefined },
    role
  )
  if (typeof outcome === 'string') return { kind: outcome } as const
  const { member, previousRole } = outcome
  if (previousRole !== role) yield* closeLiveConnectionsOnGrantChange(member.userId)
  if (!owns && previousRole !== role) {
    yield* recordStaffChange(actor.userId, organizationId, {
      userId: member.userId,
      previousRole,
      role,
    })
  }
  return { kind: 'changed', member: shownMember(member) } as const
})

/**
 * Say how a membership ended, once her open pages stopped listening: the
 * connections they hold were granted while she belonged to the organisation.
 */
const settleGone = Effect.fnUntraced(function* (outcome: MemberRefusal | GoneMember) {
  if (typeof outcome === 'string') return outcome
  yield* closeLiveConnectionsOnGrantChange(outcome.userId)
  return 'removed' as const
})

/**
 * Remove a person, as an owner. She has no access from her next request, and
 * the pages she has open are sent nothing more of it.
 */
export const removeMember = Effect.fn('auth.organization-members.remove')(function* (
  userId: string,
  target: { readonly organizationId: string; readonly memberId: string }
) {
  if ((yield* ownedOrganization(userId, target.organizationId)) === undefined) {
    return 'absent' as const
  }
  const repository = yield* OrganizationMemberRepository
  return yield* settleGone(yield* repository.remove({ ...target, ownerId: userId }))
})

/** Leave one she belongs to. What she filed there stays. */
export const leaveOrganization = Effect.fn('auth.leave-organization')(function* (
  userId: string,
  organizationId: string
) {
  const repository = yield* OrganizationMemberRepository
  return yield* settleGone(yield* repository.leave(organizationId, userId))
})
