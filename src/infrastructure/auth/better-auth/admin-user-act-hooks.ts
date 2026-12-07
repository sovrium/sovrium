/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError, getSessionFromCtx } from 'better-auth/api'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import { logError } from '@/infrastructure/logging/logger'
import {
  endpointSucceeded,
  readTargetUserId,
  requestKey,
  sessionUserId,
  type AuthMiddlewareCtx,
} from './hook-context'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles/role'

/**
 * What follows the account acts Better Auth performs on its own routes:
 * `POST /admin/ban-user`, `/admin/unban-user` and `/admin/set-user-password`.
 * Each that stood goes on the admin audit trail, and a password an admin set
 * also ends the target's sessions.
 *
 * All of it runs from the `after` hook and only when the endpoint succeeded, so
 * a refused request — a self-ban, an unknown user, a password that is too short
 * or too long — records nothing and ends no session. The actor is the
 * signed-in admin; the account is named by its id alone.
 */

/**
 * The ban read and the three recorders, built by the server and handed in
 * (`AuthHookPolicies`), so unit tests exercise the hooks without a database
 * (and without `mock.module()`).
 */
export type AdminUserActPolicies = Pick<
  AuthHookPolicies,
  'isUserBanned' | 'recordBan' | 'recordUnban' | 'recordPasswordSet' | 'endOAuthConnections'
>

/**
 * The id of the caller of a request when she holds the permission the unban
 * endpoint asks for; `undefined` when she does not.
 */
export type UnbanAuthorization = (ctx: AuthMiddlewareCtx) => Promise<string | undefined>

/**
 * How the caller's session is read: Better Auth's `getSessionFromCtx`, handed
 * in so a unit test can see the options it is read with.
 */
export type UnbanSessionRead = (
  ctx: AuthMiddlewareCtx,
  options: { readonly disableRefresh: true; readonly disableCookieCache: true }
) => Promise<unknown>

/**
 * The unban endpoint's own test of its caller, read in the `before` hook: a
 * signed-in caller one of whose roles is admin-equivalent, the roles the admin
 * plugin grants `user: ['ban']` (`plugins/admin.ts`). The role is read from the
 * session as the endpoint reads it, from the session store with the cookie
 * cache off, so a role changed since the cookie was cached is never read here
 * when the endpoint reads another.
 */
export const unbanAuthorizationOf =
  (
    app: AdminRoleResolvable,
    readSession: UnbanSessionRead = getSessionFromCtx
  ): UnbanAuthorization =>
  async (ctx) => {
    const session = await readSession(ctx, {
      disableRefresh: true,
      disableCookieCache: true,
    }).catch(() => null)
    const user = (
      session as { readonly user?: { readonly id?: unknown; readonly role?: unknown } } | null
    )?.user
    const role = user?.role
    if (typeof role !== 'string' || typeof user?.id !== 'string' || user.id === '') return undefined
    return role.split(',').some((name) => isAdminEquivalent(name.trim(), app)) ? user.id : undefined
  }

/**
 * What an unban whose account's connections could not be ended, or whose ban
 * state could not be read, is answered: the ban stays.
 */
const unbanKeptRefusal = () =>
  new APIError('INTERNAL_SERVER_ERROR', {
    message: 'The ban could not be lifted. Try again.',
  })

/** The Better Auth routes whose successful requests this module follows up. */
const RECORDED_PATHS: ReadonlySet<string> = new Set([
  '/admin/ban-user',
  '/admin/unban-user',
  '/admin/set-user-password',
])

/**
 * Unban requests whose target was banned when the request arrived, keyed by
 * the request's endpoint context (see {@link requestKey}).
 */
const bannedBeforeUnban = new WeakSet<object>()

/**
 * The `before` half: remember whether the account an unban names is banned
 * right now. Lifting a ban nobody had is not a change, and the `after` hook can
 * no longer tell — by then the columns read "not banned" either way.
 *
 * For an account that is banned, and a caller the endpoint will let unban it,
 * the account's connections to OAuth clients end here, before the ban is
 * lifted: a failure refuses the request, so the ban stays and a retry still
 * finds the account banned and ends them. An account that is not banned keeps
 * its connections, and an unauthorized request ends nothing. A ban state that
 * cannot be read refuses the request the same way, ending nothing, since
 * reading it as "not banned" would lift the ban and leave the connections.
 */
export async function applyAdminUserActBeforeHooks(
  ctx: AuthMiddlewareCtx,
  policies: AdminUserActPolicies,
  mayUnban: UnbanAuthorization
) {
  if (ctx.path !== '/admin/unban-user') return
  const userId = readTargetUserId(ctx)
  const key = requestKey(ctx)
  if (userId === undefined || key === undefined) return
  const banned = await policies.isUserBanned(userId).catch(() => 'unreadable' as const)
  if (banned === 'unreadable') {
    // The reader logged the cause. Refused for a caller the endpoint would let
    // through, so nothing is ended and nothing lifted; any other caller gets the
    // endpoint's own refusal.
    if ((await mayUnban(ctx)) !== undefined) throw unbanKeptRefusal()
    return
  }
  if (banned !== true) return
  const adminId = await mayUnban(ctx)
  if (adminId !== undefined) {
    await policies
      .endOAuthConnections({ userId, cause: 'unban', actorId: adminId })
      .catch((cause: unknown) => {
        logError(
          '[auth] a ban was kept because its OAuth client connections could not be ended',
          cause
        )
        throw unbanKeptRefusal()
      })
  }
  bannedBeforeUnban.add(key)
}

/**
 * The end of the ban Better Auth just wrote, read from the user it returned:
 * an ISO timestamp, or `null` when the ban has no end.
 */
const returnedBanExpiry = (returned: unknown): string | null => {
  const value = (returned as { readonly user?: { readonly banExpires?: unknown } } | undefined)
    ?.user?.banExpires
  if (value === undefined || value === null) return null
  const date = new Date(value as string | number | Date)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/**
 * Revoke every session of the user whose password an admin has just set.
 *
 * An admin resets a password for one reason: the old one can no longer be
 * trusted. Leaving the sessions minted under it alive keeps whoever obtained it
 * signed in indefinitely, and the reset that was supposed to lock them out
 * instead only stops them signing in AGAIN. Rotating the credential and
 * rotating what the credential already bought are one action, not two.
 *
 * Unconditional, deliberately. `POST /admin/set-user-password` accepts exactly
 * `{ userId, newPassword }` — its body schema admits nothing else, so a
 * `revokeOtherSessions` flag on the request is parsed away before any handler
 * sees it. Branching on one would produce a condition that is never true and a
 * gap that looks closed. There is also no case for the other branch: an admin
 * who wants to change a password while preserving the sessions is describing
 * the user's own self-service password change, not this endpoint.
 *
 * It uses the same `internalAdapter.deleteUserSessions` that the plugin's own
 * `ban-user`, `revoke-user-sessions` and `remove-user` routes call, so
 * revocation stays one mechanism with one set of semantics rather than a
 * parallel Sovrium-side implementation of session teardown.
 *
 * The caller runs it only for a set that stood: on a 400 or a 404 nothing was
 * rotated, and killing sessions anyway would turn a rejected request into a
 * logout. It does not wait for a readable admin id either — the recording
 * needs one, the revocation does not.
 */
const revokeSessionsAfterPasswordSet = (ctx: AuthMiddlewareCtx, userId: string) =>
  ctx.context.internalAdapter.deleteUserSessions(userId)

/**
 * The `after` half: record a ban, a lifted ban or an admin-set password that
 * stood, and end the sessions of an account whose password an admin set. Runs
 * once Better Auth's handler has returned; nothing happens unless the endpoint
 * succeeded, read through {@link endpointSucceeded} — Better Auth hands a
 * refusal to the after hooks as an `APIError` in `returned`, so "a value came
 * back" is not success.
 */
export async function applyAdminUserActAfterHooks(
  ctx: AuthMiddlewareCtx,
  policies: AdminUserActPolicies
) {
  const { path } = ctx
  if (!RECORDED_PATHS.has(path)) return
  const { returned, session } = ctx.context
  const userId = readTargetUserId(ctx)
  if (!endpointSucceeded(returned) || userId === undefined) return
  if (path === '/admin/set-user-password') {
    await revokeSessionsAfterPasswordSet(ctx, userId)
  }
  const adminId = sessionUserId(session)
  if (adminId === undefined) return

  if (path === '/admin/ban-user') {
    await policies.recordBan({ adminId, userId, expiresAt: returnedBanExpiry(returned) })
    return
  }
  if (path === '/admin/unban-user') {
    const key = requestKey(ctx)
    if (key === undefined || !bannedBeforeUnban.has(key)) return
    await policies.recordUnban({ adminId, userId })
    return
  }
  await policies.recordPasswordSet({ adminId, userId })
}
