/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Global-role reads and writes, as Effects.
 *
 * Each function DECLARES `AuthRepository` rather than binding one (standing
 * rule E1), so the composition root that owns a runtime discharges it. On the
 * request path that is `runDomainPromise(c, …)`, which hands the program the
 * services the server resolved at boot; the role read happens on the request's
 * own fiber, inside its span, instead of on a detached one.
 *
 * There is no Promise-based injection seam for unit tests to bypass Effect DI:
 * with the requirement declared, a test provides a `Layer` instead — which is
 * the seam Effect already has, and one that cannot drift from the real call path.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { rememberedForCaller } from '@/application/ports/services/identity-stamp'
import { heldRolesOf } from '@/domain/models/app/agents/member-allowance-service'
import { toGrantingRole } from '@/domain/models/app/auth/roles/granting-role-service'
import type { AuthDatabaseError } from '@/application/ports/repositories/auth/auth-repository'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

/**
 * Retrieves the role the user is judged on, from the stored `role` column.
 *
 * Role resolution (`toGrantingRole`):
 * 1. Fetch the stored global role via AuthRepository
 * 2. Absent (no row, NULL) or empty → `NO_GRANT_ROLE`, which grants nothing.
 *    It does not fall back to `member`, whose bare-table default opens every
 *    table without a `permissions` block — the widest guess, not the safest.
 * 3. A name the app does not declare → `NO_GRANT_ROLE` too
 *
 * The app is required, so a raw read of the column cannot pass for a role: a
 * role removed from the config grants nothing on any path that asks here.
 *
 * @param userId - The user ID to look up
 * @param app - The app whose role vocabulary judges the stored name
 */
export const getUserRole = (
  userId: string,
  app: AdminRoleResolvable
): Effect.Effect<string, AuthDatabaseError, AuthRepository> =>
  Effect.gen(function* () {
    const repo = yield* AuthRepository
    const role = yield* rememberedForCaller({ kind: 'role' }, userId, repo.getUserRole(userId))
    return toGrantingRole(role, app)
  }).pipe(Effect.withSpan('tables.get-user-role'))

/**
 * The stored `role` column with every role it names judged against `app`: the
 * column may list several roles separated by commas (a member's allowance takes
 * the largest of them, `heldRolesOf`), so each is judged on its own — a whole
 * column judged as one name would be no role at all. A name the app does not
 * declare reads as `NO_GRANT_ROLE`, which no allowance lists.
 *
 * @param userId - The user ID to look up
 * @param app - The app whose role vocabulary judges each stored name
 */
export const getUserRoleColumn = (
  userId: string,
  app: AdminRoleResolvable
): Effect.Effect<string, AuthDatabaseError, AuthRepository> =>
  Effect.gen(function* () {
    const repo = yield* AuthRepository
    // The same stored column `getUserRole` remembers, so the caller's memory answers it too:
    // it keeps the RAW column, and every name in it is judged against `app` on each call.
    const stored = yield* rememberedForCaller({ kind: 'role' }, userId, repo.getUserRole(userId))
    return heldRolesOf(stored ?? '')
      .map((role) => toGrantingRole(role, app))
      .join(',')
  }).pipe(Effect.withSpan('tables.get-user-role-column'))

/**
 * Resolves the global role of MANY users in ONE query.
 *
 * The bulk form of {@link getUserRole}. Reach for it whenever the input is a
 * LIST of user ids: calling `getUserRole` in a loop — or, worse, inside a
 * `Promise.all` — issues one pooled read per id, so a roster of ten rows takes
 * the whole ten-connection pool and starves every co-firing request. See
 * `docs/architecture/patterns/bounded-database-fan-out.md`.
 *
 * Every requested id gets an entry: an id with no user row, an unset `role`
 * column, or a name `app` does not declare resolves to `NO_GRANT_ROLE` — the
 * same judgement `getUserRole` applies — so callers may index the returned map
 * unconditionally.
 *
 * @param userIds - The user IDs to look up. Duplicates are harmless.
 * @param app - The app whose role vocabulary judges each stored name
 */
export const getUserRoles = (
  userIds: readonly string[],
  app: AdminRoleResolvable
): Effect.Effect<ReadonlyMap<string, string>, AuthDatabaseError, AuthRepository> =>
  Effect.gen(function* () {
    const repo = yield* AuthRepository
    const resolved = yield* repo.getUserRoles(userIds)
    return new Map(userIds.map((userId) => [userId, toGrantingRole(resolved.get(userId), app)]))
  }).pipe(Effect.withSpan('tables.get-user-roles'))

/**
 * Updates the user's global role in the database
 *
 * @param userId - The user ID to update
 * @param role - The new role to assign
 */
export const updateUserRole = (
  userId: string,
  role: string
): Effect.Effect<void, AuthDatabaseError, AuthRepository> =>
  Effect.gen(function* () {
    const repo = yield* AuthRepository
    yield* repo.updateUserRole(userId, role)
  }).pipe(Effect.withSpan('tables.update-user-role'))
