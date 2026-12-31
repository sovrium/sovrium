/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Network access rules (`auth.networkAccess`) where a session is created.
 *
 * From an address where the account's rules leave it no surface at all, no
 * sign-in opens a session, whatever the method: the refusal sits in
 * `session.create.before`, which every Better Auth road that opens a session
 * goes through, so a method added later cannot skip it. Each method fails as
 * it fails for any other reason, and never with a token or the account in the
 * answer:
 *
 *   - a password, as a wrong password (the password road is refused earlier
 *     too, by `network-sign-in-guard.ts`, after the same password check);
 *   - an emailed code, as a wrong code; a second-step code or recovery code,
 *     as a wrong one;
 *   - a sign-in link, as an invalid link (the redirect its own failure takes);
 *     a verification link that would sign in, as an invalid one;
 *   - a passkey, as a passkey that did not verify;
 *   - a social or single sign-on provider, as a session that could not be
 *     opened (the hook declines it, and the callback takes its own error road);
 *   - a device-code exchange, as access denied;
 *   - anything else, as Better Auth answers a session it failed to create.
 *
 * Deliberately left to the request gate, which judges the session at its first
 * request like any other: impersonation (an administrator's act, from her own
 * session the gate already admitted here), and every session opened from the
 * server itself with no client request (the sign-in that follows accepting an
 * invitation, which carries nothing back to the client but its cookie).
 *
 * A refused session is logged at warning level, with the account, the address
 * and the road.
 */

import { APIError } from 'better-auth/api'
import {
  CLIENT_ADDRESS_HEADER,
  networkRulesOf,
  reachesNoSurface,
} from '@/domain/models/app/auth/network-access-service'
import { logWarning } from '@/infrastructure/logging/logger'
import type { Auth } from '@/domain/models/app/auth'

/** The endpoint context a database hook is handed, as this guard reads it. */
export interface SessionCreateCtx {
  readonly path?: string
  readonly request?: unknown
  readonly headers?: Headers
  readonly query?: Readonly<Record<string, unknown>>
  readonly redirect?: (url: string) => unknown
  readonly context?: {
    readonly baseURL?: string
    readonly internalAdapter?: {
      readonly findUserById: (id: string) => Promise<unknown>
    }
  }
}

/** The roads left to the request gate. */
const EXEMPT_PATHS: ReadonlySet<string> = new Set(['/admin/impersonate-user'])

const failure = (status: 'BAD_REQUEST' | 'UNAUTHORIZED', code: string, message: string) =>
  APIError.from(status, { code, message })

/** The answer each road gives for a credential that is wrong, word for word. */
const ROAD_REFUSALS: Readonly<Record<string, () => APIError>> = {
  '/sign-in/email': () =>
    failure('UNAUTHORIZED', 'INVALID_EMAIL_OR_PASSWORD', 'Invalid email or password'),
  '/sign-in/email-otp': () => failure('BAD_REQUEST', 'INVALID_OTP', 'Invalid OTP'),
  '/email-otp/verify-email': () => failure('BAD_REQUEST', 'INVALID_OTP', 'Invalid OTP'),
  '/email-otp/reset-password': () => failure('BAD_REQUEST', 'INVALID_OTP', 'Invalid OTP'),
  '/phone-number/verify': () =>
    failure('BAD_REQUEST', 'PHONE_CODE_INVALID', 'This code is not valid. Ask for a new one.'),
  '/sign-in/wallet': () =>
    failure('UNAUTHORIZED', 'UNAUTHORIZED', 'The wallet sign-in was refused.'),
  '/two-factor/verify-totp': () => failure('UNAUTHORIZED', 'INVALID_CODE', 'Invalid code'),
  '/two-factor/verify-otp': () => failure('UNAUTHORIZED', 'INVALID_CODE', 'Invalid code'),
  '/two-factor/verify-backup-code': () =>
    failure('UNAUTHORIZED', 'INVALID_BACKUP_CODE', 'Invalid backup code'),
  '/passkey/verify-authentication': () =>
    failure('UNAUTHORIZED', 'AUTHENTICATION_FAILED', 'Authentication failed'),
  '/sign-up/email': () =>
    failure('BAD_REQUEST', 'FAILED_TO_CREATE_SESSION', 'Failed to create session'),
  '/device/token': () =>
    new APIError('BAD_REQUEST', { error: 'access_denied', error_description: 'Access denied' }),
}

/** Whether a road signs in through a federated provider, whose callback handles a declined session. */
const isFederatedRoad = (path: string): boolean =>
  path.includes('/callback') ||
  path.startsWith('/sso/') ||
  path === '/sign-in/social' ||
  path === '/one-tap/callback'

/** A query parameter, when it is a non-empty string. */
const queryText = (ctx: SessionCreateCtx, name: string): string | undefined => {
  const value = ctx.query?.[name]
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** The redirect a link road takes to `target` with `error=INVALID_TOKEN`. */
const invalidLinkRedirect = (ctx: SessionCreateCtx, target: string): unknown => {
  const url = new URL(target, ctx.context?.baseURL)
  url.searchParams.set('error', 'INVALID_TOKEN')
  return ctx.redirect?.(url.toString())
}

/** A sign-in link refused: the error redirect an invalid link takes. */
const magicLinkRefusal = (ctx: SessionCreateCtx): unknown =>
  invalidLinkRedirect(
    ctx,
    queryText(ctx, 'errorCallbackURL') ?? queryText(ctx, 'callbackURL') ?? '/'
  )

/** A verification link refused: its error redirect when it has a callback, else its 401. */
const verifyEmailRefusal = (ctx: SessionCreateCtx): unknown => {
  const callbackURL = queryText(ctx, 'callbackURL')
  return callbackURL === undefined
    ? failure('UNAUTHORIZED', 'INVALID_TOKEN', 'Invalid token')
    : invalidLinkRedirect(ctx, callbackURL)
}

/**
 * The refusal for a session the road `path` would open: a thrown answer, or
 * `false` for a federated road, whose callback answers a declined session.
 */
export const refusalFor = (ctx: SessionCreateCtx): unknown => {
  const path = ctx.path ?? ''
  const road = ROAD_REFUSALS[path]
  if (road !== undefined) return road()
  if (path === '/magic-link/verify' && ctx.redirect !== undefined) return magicLinkRefusal(ctx)
  if (path === '/verify-email' && ctx.redirect !== undefined) return verifyEmailRefusal(ctx)
  if (isFederatedRoad(path)) return false
  return failure('UNAUTHORIZED', 'FAILED_TO_CREATE_SESSION', 'Failed to create session')
}

/** The stored role of `userId`, or `undefined` when the account cannot be read. */
const storedRoleOf = async (
  ctx: SessionCreateCtx,
  userId: string
): Promise<{ readonly role: string | null | undefined } | undefined> => {
  const user = (await ctx.context?.internalAdapter?.findUserById(userId)) as
    { readonly role?: string | null } | null | undefined
  return user === null || user === undefined ? undefined : { role: user.role }
}

/** Whether, from `address`, the stored account's rules leave it no surface. */
const leavesNoSurface = async (
  ctx: SessionCreateCtx,
  rules: ReturnType<typeof networkRulesOf>,
  who: { readonly userId: string; readonly address: string }
): Promise<boolean> => {
  const stored = await storedRoleOf(ctx, who.userId)
  return stored !== undefined && reachesNoSurface(rules, stored.role, who.address)
}

/**
 * Whether the session is opened for a client request on a road this guard
 * judges. A session opened from the server itself has no client address.
 */
const isClientRoad = (ctx: SessionCreateCtx): boolean =>
  ctx.request !== undefined && !EXEMPT_PATHS.has(ctx.path ?? '')

/**
 * `false` (Better Auth then opens no session) or a thrown answer when the
 * session about to be created for `userId` comes from an address where the
 * account's rules leave it no surface; `undefined` to let it be created.
 */
export async function refuseSessionOutsideNetwork(
  userId: unknown,
  rawCtx: unknown,
  authConfig: Auth | undefined
): Promise<false | undefined> {
  const rules = networkRulesOf(authConfig)
  const ctx = (rawCtx ?? {}) as SessionCreateCtx
  if (rules.length === 0 || typeof userId !== 'string' || !isClientRoad(ctx)) return undefined
  const address = ctx.headers?.get(CLIENT_ADDRESS_HEADER) ?? ''
  if (!(await leavesNoSurface(ctx, rules, { userId, address }))) return undefined
  logWarning('[auth] session refused: no surface is reachable from this address', {
    userId,
    address,
    path: ctx.path ?? '',
  })
  const refusal = refusalFor(ctx)
  if (refusal === false) return false
  throw refusal
}
