/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two helpers every admin invitation route shares: the authorization guard
 * and the accept-link base URL.
 *
 * They live in their own module so the issue/accept routes and the lifecycle
 * (list/resend/revoke) routes can both reach them WITHOUT importing each other, which
 * would form an import cycle.
 * Keeping the guards in one place is the point: every endpoint on the invitation surface
 * DENIES identically.
 *
 * There are two guards, and the difference between them is what they ADMIT, never
 * how they refuse:
 *
 *   - {@link requireAdminCaller} — admin-equivalent only. Guards the lifecycle
 *     endpoints (list / resend / revoke), which enumerate the whole app's
 *     invitations and so must stay closed to a tenant-scoped caller.
 *   - {@link requireInviteCaller} — admin-equivalent OR a role holding the
 *     `auth.roles[].canInvite` grant, bounded by the invited role's level.
 *     Guards issuing an invitation, and nothing else.
 *
 * Both refuse with the same 404 body ({@link denyNotFound}) and the same 401 for
 * an anonymous caller, so the widening changes who gets in without changing what
 * a refused caller can learn.
 */

import { Data, Effect } from 'effect'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { adminPlaneNeedsPasskey } from '@/domain/models/app/auth/passkeys-service'
import { canInviteRole, isAdminEquivalent, isAdminTier } from '@/domain/models/app/auth/roles'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import type { AdminRoleResolvable, App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * What the guards read of the auth instance: whose session a request carries.
 * Structural, so a route holding the instance through a narrower type of its
 * own shares these guards.
 */
interface SessionReader {
  readonly api: {
    readonly getSession: (context: { readonly headers: Headers }) => Promise<unknown>
  }
}

/** Better Auth did not answer whose session a request carries. */
export class CallerSessionError extends Data.TaggedError('CallerSessionError')<{
  readonly cause: unknown
}> {}

export interface SessionLike {
  readonly user: { readonly id: string; readonly name?: string }
  readonly session: { readonly userId: string; readonly signInMethod?: string | null }
}

/**
 * The absolute base URL an emailed invitation link points at: the instance's
 * own origin (`ServerOrigin`), the one every other mail of the engine names.
 *
 *   1. The configured `BASE_URL` environment variable, when set.
 *   2. Otherwise the address the server is bound to.
 *
 * Nothing the request carries is read: not its `Host`, forwarded or not, and
 * not the inviter's `Origin` or `Referer`. All of them are text the caller
 * writes, while the link is mailed to someone else; it names THIS instance.
 * Shared by the issue and resend routes so both build the link the same way.
 */
export const invitationLinkBase: Effect.Effect<string, never, ServerOrigin> = Effect.gen(
  function* () {
    return yield* (yield* ServerOrigin).current
  }
)

/**
 * Resolve the admin caller's session and verify their role is admin-EQUIVALENT
 * for this app (`isAdminEquivalent`: the resolved top role ∪ the built-in
 * `admin`) — the same predicate `applyAdminRoleCheckMiddleware` applies to the
 * rest of `/api/auth/admin/*`. The denial is **404**, never 403, as that middleware's is.
 *
 * Guards the invitation LIFECYCLE endpoints; issuing an invitation is
 * {@link requireInviteCaller}'s. List / resend / revoke range over every invitation in
 * the app, so they are for an administrator only.
 *
 * Returns the JSON Response when authorization fails (401 anonymous / 404
 * non-admin). Returns the authenticated session when successful so the handler
 * has access to the inviter's display name.
 */
export const requireAdminCaller = (
  authInstance: SessionReader,

  c: Context,
  app: Readonly<AdminRoleResolvable> | undefined
) =>
  Effect.map(resolveCaller(authInstance, c, app ?? {}), (caller) => {
    if (caller instanceof Response) return caller
    if (!isAdminEquivalent(caller.role, app ?? {})) return denyNotFound(c)
    return { session: caller.session }
  })

/**
 * The 404 every denial on this surface answers with — never 403.
 *
 * Shared so the admin guard and the invite guard are byte-identical in refusal: the
 * answer says nothing of which one refused.
 */
const denyNotFound = (c: Context): Response => notFound(c, 'Not Found')

/**
 * Resolve the caller's session and stored role, or the refusal that replaces
 * them: 401 with no session at all, 404 for a session whose user carries no
 * resolvable role, and 404 for an admin-tier account's session the app's
 * passkey requirement holds at the door (`auth.passkeys.requireForAdmin`: a
 * session she did not open with a passkey), as the rest of the admin plane
 * holds it.
 *
 * Both guards below share ONE authentication path, so the
 * passkey requirement is checked once for every door they guard. They differ
 * only in the authorization predicate they then apply.
 */
const resolveCaller = (authInstance: SessionReader, c: Context, app: AdminRoleResolvable) =>
  Effect.gen(function* () {
    const callerSession = (yield* Effect.tryPromise({
      try: () => authInstance.api.getSession({ headers: c.req.raw.headers }),
      catch: (cause) => new CallerSessionError({ cause }),
    })) as SessionLike | null

    if (!callerSession) {
      return c.json(
        { success: false, message: 'Authentication required', code: 'UNAUTHORIZED' },
        401
      )
    }

    const role = yield* getUserRole(callerSession.session.userId, app)
    if (role === undefined) return denyNotFound(c)
    if (isAdminTier(role, app) && adminPlaneNeedsPasskey(app, callerSession.session.signInMethod)) {
      return denyNotFound(c)
    }

    return { session: callerSession, role }
  })

/**
 * The authorization gate for `POST /api/auth/admin/invite-user` specifically:
 * admin-equivalent, OR a role declaring `canInvite` and inviting at or below its own
 * level ({@link canInviteRole}).
 *
 * DELIBERATELY NOT `requireAdminCaller`, and the two must not be merged. The ceiling that
 * bounds the grant is a comparison against the INVITED role, which exists only in this
 * endpoint's request body: list, resend and revoke name no role at all, so they stay an
 * administrator's.
 *
 * Returns the caller's role alongside the session because the invitation flow
 * needs it downstream: an inviter who is not admin-equivalent is a scoped
 * inviter, and their assignments are what the invitee inherits.
 */
export const requireInviteCaller = (
  authInstance: SessionReader,

  c: Context,
  app: Readonly<App> | undefined,
  invitedRole: string | undefined
) =>
  Effect.map(resolveCaller(authInstance, c, app ?? {}), (caller) => {
    if (caller instanceof Response) return caller
    if (!canInviteRole(caller.role, invitedRole, app ?? {})) return denyNotFound(c)
    return caller
  })
