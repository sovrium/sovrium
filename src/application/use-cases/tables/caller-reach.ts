/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { organizationRoleOf } from '@/application/use-cases/auth/active-organization'
import { resolveOrganizationStanding } from '@/application/use-cases/auth/organization-standing'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  NEUTRAL_REACH,
  isHeldByCredential,
  organizationReferencesOf,
  reachOfCaller,
  reachOfNobody,
  reachOfOrganization,
  type ReachCaller,
  type ReachSurface,
} from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations, standsAsStaff } from '@/domain/models/app/auth/organizations-service'
import { logError } from '@/infrastructure/logging/logger'
import { getUserRole } from './user-role'
import type { App } from '@/domain/models/app'

/**
 * Whose records a signed-in caller reaches on `surface`, in an app serving
 * organisations: read from her role in the app, how she opened her session and
 * her membership, never from what the request says. A key or a connected client that names an organisation
 * works there alone wherever it asks from: reading every organisation belongs
 * to an administrator signed in, never to a credential naming one.
 */
export const resolveCallerReach = Effect.fn('tables.resolve-caller-reach')(function* (
  app: App,
  caller: ReachCaller,
  surface: ReachSurface
) {
  const { userId } = caller
  const isAdministrator = standsAsStaff(app, yield* getUserRole(userId, app), caller.signInMethod)
  const standing = yield* resolveOrganizationStanding(app, { ...caller, isAdministrator })
  const heldToOrganization = isHeldByCredential(caller)
  return reachOfCaller(app, { userId, isAdministrator, standing, heldToOrganization }, surface)
})

/**
 * Judge `program` as the caller an address names (a calendar feed's owner),
 * where that address was made, and not as who presents it. An address proves no
 * passkey, no more than a key does.
 */
export const asCaller =
  (app: App, caller: ReachCaller) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      if (!servesOrganizations(app)) return yield* program
      return yield* withinReach(yield* resolveCallerReach(app, caller, 'app'))(program)
    })

/**
 * {@link resolveCallerReach} for the holder of a connection still open, whose
 * session is as old as it is: the organisation the session names is read now.
 * A key names its own, which never changes.
 */
export const resolveOpenCallerReach = Effect.fn('tables.resolve-open-caller-reach')(function* (
  app: App,
  caller: ReachCaller & { readonly sessionId: string },
  surface: ReachSurface
) {
  if (caller.byKey === true) return yield* resolveCallerReach(app, caller, surface)
  const chosen = yield* (yield* OrganizationRepository).findChosenBy(caller.sessionId)
  return yield* resolveCallerReach(app, { ...caller, activeOrganizationId: chosen }, surface)
})

/**
 * The roles `userId` holds inside the organisation this request works in, as
 * the `organization:<role>` entries they satisfy: what a rule naming one role
 * (a trigger's `requiredRole`) is judged on beside her role in the app. None
 * for a caller nobody signed in, and in an app serving no organisations.
 */
export const organizationRolesHeldBy = (
  userId: string | undefined
): Effect.Effect<readonly string[], never, OrganizationBoundary> =>
  Effect.map(OrganizationBoundary, (reach) =>
    userId === undefined ? [] : organizationReferencesOf(reach, userId)
  ).pipe(Effect.withSpan('tables.organization-roles-held-by'))

/**
 * Store what `program` stores for a record of `tableName` where that record is:
 * in the caller's organisation, or in none for a table every organisation
 * shares, whose files everyone who reads the record opens.
 */
export const besideRecordsOf =
  (tableName: string) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.flatMap(OrganizationBoundary, (reach) =>
      withinReach(
        reach.kind === 'neutral' || reach.tables.has(sanitizeTableName(tableName))
          ? reach
          : NEUTRAL_REACH
      )(program)
    )

/**
 * The organisation what this request writes is filed under, for something that
 * outlives it and says so itself (a signed upload link). None for staff, for a
 * visitor, and in an app serving no organisations.
 */
export const filingOrganization: Effect.Effect<string | undefined, never, OrganizationBoundary> =
  Effect.map(OrganizationBoundary, (reach) =>
    reach.kind === 'one' ? reach.organizationId : undefined
  ).pipe(Effect.withSpan('tables.filing-organization'))

/**
 * Whose records `userId` reaches where the current caller works, for a rule
 * judged for somebody else than who asks (the person behind a share): the same
 * organisation, as what she is in it NOW, and none once she has left it. The
 * caller herself, and an app serving no organisations, cost no statement.
 */
export const reachOfColleague = Effect.fn('tables.reach-of-colleague')(function* (
  app: App,
  userId: string
) {
  const reach = yield* OrganizationBoundary
  if (reach.kind !== 'one' || reach.holder?.userId === userId) return reach
  const { organizationId: id } = reach
  const membership = yield* (yield* OrganizationRepository).findMembership(userId, id).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[tables] a membership could not be read', cause))
    ),
    // effect-swallow: failing closed, a person whose membership cannot be read reaches nothing.
    Effect.orElseSucceed(() => undefined)
  )
  return membership === undefined
    ? reachOfNobody(app)
    : reachOfOrganization(app, {
        id,
        holder: { userId, role: organizationRoleOf(membership.role) },
      })
})

/** {@link reachOfColleague}, as the reach `program` is judged in. */
export const asColleague =
  (app: App, userId: string) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.flatMap(reachOfColleague(app, userId), (reach) => withinReach(reach)(program))
