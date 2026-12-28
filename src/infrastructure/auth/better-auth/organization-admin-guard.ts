/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getSessionFromCtx } from 'better-auth/api'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { adminPlaneAdmits } from '@/domain/models/app/auth/passkeys-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import { logError } from '@/infrastructure/logging/logger'
import { notFoundError } from './auth-not-found'
import {
  endpointSucceeded,
  readTargetUserId,
  sessionUserId,
  type AuthMiddlewareCtx,
} from './hook-context'
import { ensureOwnerMembership, ensurePlainMembership } from './org-team-seeder'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles/role'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The organisation plugin's CHANGING routes, as Better Auth names them (the
 * path without `/api/auth`). Sovrium's `delete-team` reaches Better Auth as
 * `remove-team`, so the guard sees the plugin's own names.
 *
 * Left out on purpose: every read (`list-*`, `get-*`, `has-permission`,
 * `check-slug`; the reads about other accounts are
 * {@link ORGANIZATION_ACCOUNT_READ_PATHS}) and the routes where a caller acts on their own state
 * (`set-active`, `set-active-team`, `leave`, `accept-invitation`,
 * `reject-invitation`).
 */
export const ORGANIZATION_MUTATION_PATHS: ReadonlySet<string> = new Set([
  '/organization/create',
  '/organization/update',
  '/organization/delete',
  '/organization/invite-member',
  '/organization/cancel-invitation',
  '/organization/remove-member',
  '/organization/update-member-role',
  '/organization/create-team',
  '/organization/update-team',
  '/organization/remove-team',
  '/organization/add-team-member',
  '/organization/remove-team-member',
  '/organization/create-role',
  '/organization/update-role',
  '/organization/delete-role',
])

/**
 * The organisation plugin's reads that answer about OTHER accounts: every
 * member with their address and organisation role, the organisation in full
 * (its members included), and every invitation it sent. In Sovrium the
 * organisation is the whole app, so these list every account of the app.
 *
 * The reads that name the account they are about are judged apart
 * ({@link ORGANIZATION_NAMED_ACCOUNT_READ_PATHS}): asked about the caller
 * herself they stay open.
 */
export const ORGANIZATION_ACCOUNT_READ_PATHS: ReadonlySet<string> = new Set([
  '/organization/list-members',
  '/organization/get-full-organization',
  '/organization/list-invitations',
])

/**
 * The organisation plugin's reads about ONE account, named by `?userId=`: its
 * organisation role, and the groups it is in. Without a `userId`, or with the
 * caller's own, the plugin answers about the caller.
 */
export const ORGANIZATION_NAMED_ACCOUNT_READ_PATHS: ReadonlySet<string> = new Set([
  '/organization/get-active-member-role',
  '/organization/list-user-teams',
])

/** Whether a read about one account names an account other than the caller's. */
const readsAnotherAccount = (ctx: AuthMiddlewareCtx, userId: string): boolean => {
  if (!ORGANIZATION_NAMED_ACCOUNT_READ_PATHS.has(ctx.path ?? '')) return false
  const asked = (ctx.query as { readonly userId?: unknown } | undefined)?.userId
  return typeof asked === 'string' && asked !== '' && asked !== userId
}

/** Whether the request reads about accounts other than the caller's. */
export const readsOtherAccounts = (ctx: AuthMiddlewareCtx, userId: string): boolean =>
  ORGANIZATION_ACCOUNT_READ_PATHS.has(ctx.path ?? '') || readsAnotherAccount(ctx, userId)

type UserLookup = {
  readonly internalAdapter?: {
    readonly findUserById: (id: string) => Promise<{ readonly role?: unknown } | null>
  }
}

/**
 * The account's role as stored now — never a cookie-cached copy. A failed read
 * is logged and answers no role, so the change is refused rather than let
 * through on a role nobody could read.
 */
const currentRole = async (ctx: AuthMiddlewareCtx, userId: string): Promise<string | undefined> => {
  const adapter = (ctx.context as UserLookup).internalAdapter
  const user = await adapter?.findUserById(userId).catch((error: unknown) => {
    logError('[organization-admin-guard] could not read the caller account role', error)
    return null
  })
  return typeof user?.role === 'string' ? user.role : undefined
}

/** Whether the account administers the app, by its role as stored now. */
const administersNow = async (
  ctx: AuthMiddlewareCtx,
  app: AdminRoleResolvable,
  userId: string
): Promise<boolean> => {
  const role = await currentRole(ctx, userId)
  return role !== undefined && isAdminEquivalent(role, app)
}

/**
 * Keep every change to the app's organisation and its groups to administrators.
 *
 * Sovrium groups are Better Auth teams inside the app's single organisation,
 * and the plugin decides who may change — and who may read — them from the
 * ORGANISATION role (`auth_member.role`), a column that says nothing about who
 * administers the app. So the decision is taken here, from the account role:
 *
 * - a caller who is not admin-equivalent gets 404 on every changing route, the
 *   answer a route that does not exist gives (the same anti-enumeration answer
 *   as every other refused door), whatever their organisation role says. The
 *   same 404 answers the reads about other accounts
 *   ({@link readsOtherAccounts}): the member list, the full organisation, the
 *   invitation list, another account's role and the groups it is in. Reads about the caller's own
 *   standing and about groups are left to the plugin, untouched;
 * - an admin-equivalent caller is made the organisation's `owner` first, on
 *   every organisation route, reads included (idempotent: no write when they
 *   already are), so an administrator created after other accounts — or
 *   promoted later — reads and manages groups as well as the first one;
 * - with a passkey required of administrators
 *   (`auth.passkeys.requireForAdmin`), an administrator whose session no
 *   passkey opened is answered as any other account, as at every other
 *   administrator door.
 *
 * An app serving customer organisations closes every one of these routes, so a
 * call that reaches the library there is the engine's own, made for a person
 * whose role inside that organisation it has checked: nothing is judged here.
 *
 * No session: the route answers 401 on its own, so it is let through. An API
 * key carries no session here (see `applyApiKeyAdminPlaneGuard`, which runs
 * first), so a keyed request raises nothing.
 */
export async function applyOrganizationAdminGuard(
  ctx: AuthMiddlewareCtx,
  app: AdminRoleResolvable & Parameters<typeof servesOrganizations>[0],
  client: PortableDb | undefined
): Promise<void> {
  const path = ctx.path ?? ''
  if (!path.startsWith('/organization/') || servesOrganizations(app)) return
  const changing = ORGANIZATION_MUTATION_PATHS.has(path)

  const session = await getSessionFromCtx(ctx, { disableRefresh: true })
  const userId = sessionUserId(session)
  if (userId === undefined) return

  const administers = await administersNow(ctx, app, userId)
  if (!adminPlaneAdmits(administers, app, session?.session.signInMethod)) {
    if (changing || readsOtherAccounts(ctx, userId)) throw notFoundError()
    return
  }
  // A hook set built with no client reads no row: it refuses instead.
  if (client === undefined) throw notFoundError()
  await ensureOwnerMembership(client, userId)
}

/** The administrator routes that can take an account's administrator role away. */
const ROLE_CHANGING_PATHS: ReadonlySet<string> = new Set(['/admin/set-role', '/admin/update-user'])

/**
 * Once a role change stood, an account that no longer administers the app is
 * no longer the organisation's `owner` either ({@link ensurePlainMembership}).
 * A promotion needs nothing here: the guard makes an administrator the owner
 * on her next organisation request. Runs after the last-admin rail, which may
 * have put the previous role back: the role is read as stored now.
 */
export async function settleOrganizationRole(
  ctx: AuthMiddlewareCtx,
  app: AdminRoleResolvable,
  client: PortableDb | undefined
): Promise<void> {
  if (client === undefined || !ROLE_CHANGING_PATHS.has(ctx.path ?? '')) return
  if (!endpointSucceeded(ctx.context.returned)) return
  const userId = readTargetUserId(ctx)
  if (userId === undefined) return
  const role = await currentRole(ctx, userId)
  if (role === undefined || isAdminEquivalent(role, app)) return
  await ensurePlainMembership(client, userId)
}
