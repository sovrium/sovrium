/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { logError } from '@/infrastructure/logging/logger'
import {
  endpointSucceeded,
  readTargetUserId,
  returnedBody,
  sessionUserId,
  stringOf,
  type AuthMiddlewareCtx,
} from './hook-context'
import type {
  AuthHookPolicies,
  OAuthConnectionEnding,
  OAuthEndingCause,
} from '@/application/ports/contracts/auth-hook-policies'

/**
 * The account acts that end every connection the account holds to an OAuth
 * client (an AI client such as Claude), in the same request as the act.
 *
 * A connection is the consent the person gave a client and the refresh grant
 * it bought, and it outlives a sign-out on purpose: an assistant that stops
 * working every time its person signs out reads as broken. So the acts an
 * operator or a person reaches for after a compromise end it explicitly:
 *
 * - an administrator banning the account (`POST /admin/ban-user`); lifting the
 *   ban restores nothing, the person connects again. The ban stands when the
 *   ending fails: the failure is logged with its cause, the live ban check
 *   holds the connection off while the ban stands, and lifting it ends what
 *   was left;
 * - an administrator lifting a ban of an account that is banned
 *   (`POST /admin/unban-user`), BEFORE the ban is lifted, by the `before` hook
 *   (`admin-user-act-hooks.ts`): no connection can be given while the account
 *   is banned, so this ends nothing legitimate, and it ends a connection a ban
 *   written straight to the account left standing, held off only by the live
 *   ban check. A failure keeps the ban;
 * - the password reset, by any way the sign-in library offers (the emailed
 *   link, a code by email or by text), through `onPasswordReset`;
 * - an administrator setting the account's password (`/admin/set-user-password`),
 *   which is a reset done for the person;
 * - the person changing her own password and asking to sign out her other
 *   devices (`/change-password` with `revokeOtherSessions`): she is shutting
 *   out whoever else holds the account. A plain password change, which keeps
 *   her other sessions, keeps her connections too;
 * - the person signing out of her other devices (`/revoke-other-sessions`),
 *   the same intent without the password: a connected client acts as her from
 *   somewhere else. Recorded as her own disconnection. Her API keys stay: each
 *   is named, listed and revoked on its own, and runs work nobody watches.
 *
 * Deleting or erasing the account ends them before the account row goes
 * (`auth-database-hooks.ts`), so no stored token outlives it. The MCP token
 * check reads the consent on every call, so the client's outstanding access
 * tokens are refused at once, not at expiry.
 */

/** What these hooks ask of the application. */
export type OAuthConnectionPolicies = Pick<
  AuthHookPolicies,
  'endOAuthConnections' | 'recordOAuthConsentAnswer'
>

/** The administrator acts on another account that end its connections, and the cause each records. */
const ADMIN_ENDING_PATHS: ReadonlyMap<string, OAuthEndingCause> = new Map([
  ['/admin/ban-user', 'ban'],
  ['/admin/set-user-password', 'password_set'],
])

/** Signing out of the other devices: the person's own act, recorded as her disconnection. */
const otherDevicesEnding = (ctx: AuthMiddlewareCtx): OAuthConnectionEnding | undefined => {
  const userId = sessionUserId(ctx.context.session)
  return userId === undefined ? undefined : { userId, cause: 'disconnected', actorId: userId }
}

/**
 * The ending this request makes, when it is one that does and it stood: the
 * account, the cause, and who acted (the signed-in administrator, or the
 * person changing her own password).
 */
const endingOf = (ctx: AuthMiddlewareCtx): OAuthConnectionEnding | undefined => {
  if (!endpointSucceeded(ctx.context.returned)) return undefined
  const adminCause = ADMIN_ENDING_PATHS.get(ctx.path)
  if (adminCause !== undefined) {
    const userId = readTargetUserId(ctx)
    const actorId = sessionUserId(ctx.context.session)
    return userId === undefined ? undefined : { userId, cause: adminCause, actorId }
  }
  if (ctx.path === '/revoke-other-sessions') return otherDevicesEnding(ctx)
  if (ctx.path !== '/change-password') return undefined
  const body = ctx.body as { readonly revokeOtherSessions?: unknown } | undefined
  if (body?.revokeOtherSessions !== true) return undefined
  const userId = sessionUserId(ctx.context.session) ?? sessionUserId(ctx.context.newSession)
  return userId === undefined ? undefined : { userId, cause: 'password_change', actorId: userId }
}

/**
 * The `after` half: end the account's connections once a ban, an
 * administrator's password set, a password change signing out every other
 * device, or signing out of every other device has stood. A refused request (a self-ban, an unknown account, a wrong
 * current password) ends nothing.
 *
 * A ban that stood is answered as one even when ending its connections fails:
 * the failure is logged with its cause, and the ban, already recorded, holds
 * the connections off. Any other ending that fails fails the request.
 */
export async function applyOAuthConnectionAfterHooks(
  ctx: AuthMiddlewareCtx,
  policies: OAuthConnectionPolicies
): Promise<void> {
  await recordConsentAnswer(ctx, policies)
  const ending = endingOf(ctx)
  if (ending === undefined) return
  if (ctx.path !== '/admin/ban-user') {
    await policies.endOAuthConnections(ending)
    return
  }
  await policies.endOAuthConnections(ending).catch((cause: unknown) => {
    logError('[oauth] a ban stood but its OAuth client connections could not be ended', cause)
  })
}

/** The `client_id` the consent screen's signed authorization query names, when it names one. */
const consentClientIdOf = (ctx: AuthMiddlewareCtx): string | undefined => {
  const query = (ctx.body as { readonly oauth_query?: unknown } | undefined)?.oauth_query
  if (typeof query !== 'string' || query === '') return undefined
  const clientId = new URLSearchParams(query).get('client_id')
  return clientId === null || clientId === '' ? undefined : clientId
}

/**
 * Whether the consent endpoint's answer sends the client the person's refusal
 * (`access_denied`). Any other answer (a sign-in asked again first) recorded
 * nothing.
 */
const answeredDenied = async (returned: unknown): Promise<boolean> => {
  const url = stringOf((await returnedBody(returned))['url'])
  const parsed = url === undefined ? null : URL.parse(url, 'http://localhost')
  return parsed?.searchParams.get('error') === 'access_denied'
}

/**
 * The person's refusal on the consent screen (`POST /oauth2/consent`) that
 * stood: `ai_client.denied`, her act. An Allow is recorded by the consent
 * door once its access is recorded, so its entry says what it gave. A refused
 * request, or an answer that asked her to sign in again first, records
 * nothing. The recording never rejects, so it never changes the answer the
 * client receives.
 */
const recordConsentAnswer = async (
  ctx: AuthMiddlewareCtx,
  policies: OAuthConnectionPolicies
): Promise<void> => {
  if (ctx.path !== '/oauth2/consent' || !endpointSucceeded(ctx.context.returned)) return
  const userId = sessionUserId(ctx.context.session)
  const clientId = consentClientIdOf(ctx)
  if (userId === undefined || clientId === undefined) return
  if ((ctx.body as { readonly accept?: unknown } | undefined)?.accept === true) return
  if (!(await answeredDenied(ctx.context.returned))) return
  // Swallowed on purpose, logged first: the answer already stood, and a defect
  // in its record must not turn it into a server error or skip the later hooks.
  await policies
    .recordOAuthConsentAnswer({ userId, clientId, allowed: false })
    .catch((cause: unknown) => {
      logError('[oauth] a consent answer stood but could not be recorded', cause)
    })
}

/** What the sign-in library hands `onPasswordReset`: the account whose password was reset. */
type PasswordResetEvent = { readonly user: Readonly<Record<string, unknown>> }

/**
 * Wrap `onPasswordReset` so a reset ends the account's connections before
 * `next` runs. `policies` is absent on an instance built without hook
 * policies, which then ends none.
 */
export const endingOAuthConnectionsOnReset =
  (
    policies: OAuthConnectionPolicies | undefined,
    next: (event: PasswordResetEvent) => Promise<void>
  ) =>
  async (event: PasswordResetEvent): Promise<void> => {
    const userId = event.user['id']
    if (policies !== undefined && typeof userId === 'string' && userId !== '') {
      // No session follows an emailed link: the act is the account's own.
      await policies.endOAuthConnections({ userId, cause: 'password_reset', actorId: userId })
    }
    await next(event)
  }
