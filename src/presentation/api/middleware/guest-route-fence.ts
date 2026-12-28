/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guest fence over the engine's own account routes.
 *
 * The auth library's endpoints are fenced for a guest session by the library's
 * own plugin (`plugins/anonymous.ts`). The routes the engine registers itself
 * under `/api/auth/*` and `/api/account/*`, and the invite link's page, are
 * classified here, each with why: allowed for a guest session, or fenced. A
 * fenced route, and every route under `/api/admin/`, answers a guest session
 * the canonical `404`, as a route that does not exist; a request with no
 * session or another account's passes through untouched. A unit test reads the
 * route registrations and fails on one this table does not classify.
 *
 * Mounted only when the app declares the anonymous strategy.
 */

import { anonymousStrategyOf } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { isGuestAccount } from '@/domain/models/app/auth/guest-session'
import { logError } from '@/infrastructure/logging/logger'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import type { Auth } from '@/domain/models/app/auth'
import type { MiddlewareHandler } from 'hono'

/** One classified route: whether a guest session reaches it, and why. */
interface GuestRouteRule {
  readonly allowed: boolean
  readonly why: string
}

const allowed = (why: string): GuestRouteRule => ({ allowed: true, why })
const fenced = (why: string): GuestRouteRule => ({ allowed: false, why })

/** Every route the engine registers under the two prefixes and the link page, by `METHOD path`. */
export const GUEST_ENGINE_ROUTES: Readonly<Record<string, GuestRouteRule>> = {
  'GET /api/account/export': allowed('her own data, exported'),
  'POST /api/account/delete': allowed('her own account, erased'),
  'GET /api/account/pending-erasure': allowed("her own account's pending erasure"),
  'GET /api/account/lists/:list': allowed(
    "her own sessions, passkeys and keys, each read through the auth library's endpoint, whose own fence answers a guest none; the members and invitations lists need an administrator"
  ),
  'GET /api/account/connected-apps': allowed('the AI clients connected to her own account'),
  'DELETE /api/account/connected-apps/:id': allowed('ending one of her own connections'),
  'PATCH /api/account/connected-apps/:id': allowed(
    'changing what one of her own connections may do'
  ),
  'POST /api/account/avatar': fenced('a file upload: not until she signs up'),
  'DELETE /api/account/avatar': fenced('the picture she cannot upload'),
  'POST /api/account/purge-due': fenced("an internal scheduler trigger, never a person's"),
  'POST /api/account/retention-due': fenced("an internal scheduler trigger, never a person's"),
  'POST /api/auth/session/refresh': allowed('her own session, refreshed'),
  'GET /api/auth/get-session': allowed('the session read'),
  'POST /api/auth/revoke-session': allowed('revoking one of her own sessions'),
  'POST /api/auth/decline-invitation': allowed('an invitation, authorised by its token alone'),
  'POST /api/auth/admin/accept-invitation': allowed(
    'an invitation, authorised by its token alone; the guest session ends with it'
  ),
  'POST /api/auth/admin/invite-user': fenced("an administrator's route"),
  'POST /api/auth/admin/set-user-attributes': fenced("an administrator's route"),
  'GET /api/auth/admin/list-users': fenced("an administrator's route"),
  'PATCH /api/auth/admin/users/:id': fenced("an administrator's route"),
  'POST /api/auth/invite-links': fenced('creating an invite link'),
  'GET /api/auth/invite-links': fenced('the invite links she made'),
  'DELETE /api/auth/invite-links/:id': fenced('revoking an invite link'),
  'POST /api/auth/access-requests': fenced('an access request'),
  'GET /api/auth/access-requests': fenced('the access requests'),
  'DELETE /api/auth/access-requests/:id': fenced('an access request'),
  'POST /api/auth/access-requests/:id/approve': fenced('deciding an access request'),
  'POST /api/auth/access-requests/:id/decline': fenced('deciding an access request'),
  'GET /api/auth/access-requests/email': fenced("an approver's decision link"),
  'POST /api/auth/access-requests/email': fenced("an approver's decision link"),
  'POST /api/auth/oauth2/introspect': fenced('an OAuth client'),
  'GET /api/auth/oauth2/authorize': fenced('an OAuth consent'),
  'GET /api/auth/oauth2/get-consent': allowed('an unknown address for every caller'),
  'GET /api/auth/error': allowed('the page a failed connection ends on, which writes nothing'),
  'GET /api/auth/oauth2/userinfo': fenced('an OAuth client'),
  'POST /api/auth/oauth2/userinfo': fenced('an OAuth client'),
  'GET /api/auth/organization/list-teams': fenced('not a member until she signs up'),
  'GET /api/auth/organization/list-team-members': fenced('not a member until she signs up'),
  'GET /api/auth/organization/get-team': fenced('not a member until she signs up'),
  'POST /api/auth/organization/delete-team': fenced('not a member until she signs up'),
  'POST /api/auth/organization/add-team-member': fenced('not a member until she signs up'),
  'GET /api/auth/openapi.json': fenced("the API's reference, as the library's is"),
  'GET /api/organizations': fenced('no organisation until she signs up'),
  'POST /api/organizations': fenced('no organisation until she signs up'),
  'POST /api/organizations/active': fenced('no organisation until she signs up'),
  'PATCH /api/organizations/:id': fenced('no organisation until she signs up'),
  'GET /api/organizations/:id/members': fenced('no organisation until she signs up'),
  'PATCH /api/organizations/:id/members/:memberId': fenced('no organisation until she signs up'),
  'DELETE /api/organizations/:id/members/:memberId': fenced('no organisation until she signs up'),
  'POST /api/organizations/:id/leave': fenced('no organisation until she signs up'),
  'GET /api/organizations/:id/export': fenced('no organisation until she signs up'),
  'POST /api/organizations/:id/close': fenced('no organisation until she signs up'),
  'GET /api/organizations/:id/api-keys': fenced('no organisation until she signs up'),
  'DELETE /api/organizations/:id/api-keys/:keyId': fenced('no organisation until she signs up'),
  'GET /api/organizations/:id/invitations': fenced('no organisation until she signs up'),
  'POST /api/organizations/:id/invitations': fenced('no organisation until she signs up'),
  'DELETE /api/organizations/:id/invitations/:invitationId': fenced(
    'no organisation until she signs up'
  ),
  'POST /api/organizations/invitations/:invitationId/accept': allowed(
    'an invitation, authorised by the token of its message alone; the guest session ends with it'
  ),
  'GET /invite/:secret': allowed('opening an invite link writes nothing'),
  'POST /invite/:secret': allowed('asking an invitation for an address through a link'),
}

/** Every route under it is an administrator's, fenced for a guest session whatever its path. */
const ADMIN_PREFIX = '/api/admin/'

/** `path` and `pattern` match segment by segment, a `:param` segment matching any one. */
const matches = (path: string, pattern: string): boolean => {
  const wanted = pattern.split('/')
  const given = path.split('/')
  return (
    wanted.length === given.length &&
    wanted.every((segment, index) => segment.startsWith(':') || segment === given[index])
  )
}

/** Whether a guest session is refused the route `method path`. */
export const isFencedForGuest = (method: string, path: string): boolean => {
  if (path.startsWith(ADMIN_PREFIX)) return true
  return Object.entries(GUEST_ENGINE_ROUTES).some(([route, rule]) => {
    const [routeMethod = '', pattern = ''] = route.split(' ')
    return !rule.allowed && routeMethod === method.toUpperCase() && matches(path, pattern)
  })
}

/** The session read the fence makes. */
interface GuestSessionReader {
  readonly api: {
    readonly getSession: (options: { readonly headers: Headers }) => Promise<unknown>
  }
}

/** Whether the request carries a guest session. A failed read is no guest. */
export const carriesGuestSession = async (auth: GuestSessionReader, headers: Headers) => {
  try {
    const found = (await auth.api.getSession({ headers })) as {
      readonly user?: { readonly isAnonymous?: boolean | null }
    } | null
    return isGuestAccount(found?.user)
  } catch (error) {
    logError('[guest-route-fence] the session read failed', error)
    return false
  }
}

/** The fence for `authConfig`, or none when the app declares no anonymous strategy. */
export const guestRouteFenceFor = (
  authConfig: Auth | undefined,
  auth: GuestSessionReader | undefined
): MiddlewareHandler | undefined => {
  if (auth === undefined || anonymousStrategyOf({ auth: authConfig }) === undefined)
    return undefined
  return async (c, next) => {
    if (
      isFencedForGuest(c.req.method, c.req.path) &&
      (await carriesGuestSession(auth, c.req.raw.headers))
    ) {
      return notFound(c, 'Not Found')
    }
    await next()
    return undefined
  }
}
