/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The team reads Sovrium's group-management API adds on top of the sign-in
 * library's organization plugin (`presentation/api/auth/organization-team-routes.ts`):
 * one team by id, the roster an organization manager may list, and the
 * membership and capacity checks of an add.
 *
 * The organization scoping lives in the port: a team of another organization
 * answers as absent, so no caller names a tenant id.
 */

import { Effect } from 'effect'
import { OrganizationTeamRepository } from '@/application/ports/repositories/auth/organization-team-repository'
import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import type { App } from '@/domain/models/app'

/** The team with this id in the organization, or `undefined` (absent, or another organization's). */
export const readOrganizationTeam = Effect.fn('auth.read-organization-team')(function* (
  teamId: string
) {
  const repository = yield* OrganizationTeamRepository
  return yield* repository.findTeamById(teamId)
})

/**
 * True when the account is the organization owner (or admin). This is the
 * sign-in library's ORGANIZATION role namespace, not Sovrium's RBAC role:
 * `isAdminRole` is used for the literal, not for the semantics.
 */
const isOrganizationManager = (userId: string) =>
  OrganizationTeamRepository.use((repository) => repository.findOrganizationRole(userId)).pipe(
    Effect.map((role) => role === 'owner' || isAdminRole(role))
  )

/**
 * The roster of `teamId` for an organization manager who is not on the team,
 * or `undefined` when `userId` manages no organization or no team is named.
 * The manager is judged first, as the library already refused the caller.
 */
export const listManagedTeamMembers = Effect.fn('auth.list-managed-team-members')(function* (
  userId: string,
  teamId: string | undefined
) {
  if (!(yield* isOrganizationManager(userId))) return undefined
  if (!teamId) return undefined
  const repository = yield* OrganizationTeamRepository
  return yield* repository.listTeamMembers(teamId)
})

/**
 * The configured `maxMembers` of a team: Sovrium groups (`app.auth.groups[]`)
 * are the library's teams matched by name. `undefined` when the team is unknown
 * or its group declares no limit.
 */
const resolveMaxMembers = (teamId: string, app: App) =>
  Effect.gen(function* () {
    const groups = app.auth?.groups ?? []
    if (groups.length === 0) return undefined
    const repository = yield* OrganizationTeamRepository
    const team = yield* repository.findTeamById(teamId)
    const teamName = team?.name
    if (!teamName) return undefined
    return groups.find((group) => group.name === teamName)?.maxMembers
  })

/**
 * The team's `maxMembers` cap when the team is already at (or over) it, so an
 * add would breach it; `undefined` when it declares none or has room.
 */
export const breachedTeamCapacity = Effect.fn('auth.breached-team-capacity')(function* (
  teamId: string,
  app: App
) {
  const maxMembers = yield* resolveMaxMembers(teamId, app)
  if (maxMembers === undefined) return undefined
  const repository = yield* OrganizationTeamRepository
  const currentCount = yield* repository.countTeamMembers(teamId)
  return currentCount >= maxMembers ? maxMembers : undefined
})

/**
 * True when a membership already links the account to the team. A malformed
 * add naming neither cannot be confirmed, so it answers `false` and the
 * library refuses the request itself.
 */
export const isExistingTeamMember = Effect.fn('auth.is-existing-team-member')(function* (
  teamId: string | undefined,
  userId: string | undefined
) {
  if (teamId === undefined || userId === undefined) return false
  const repository = yield* OrganizationTeamRepository
  return yield* repository.isTeamMember(teamId, userId)
})
