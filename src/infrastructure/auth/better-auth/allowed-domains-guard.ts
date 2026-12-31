/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `auth.allowedEmailDomains` where accounts and sessions are made.
 *
 * Three seams, each one every road of its kind goes through, so a road added
 * later cannot skip them:
 *
 *  - the request `before` hook ({@link applyAllowedDomainsRequestGuard}): a
 *    password sign-up of another domain is refused exactly as a closed sign-up
 *    is (the same status, code and message), an administrator's account
 *    creation is refused with 400 naming the domain rule, and an
 *    impersonation of such an account is answered as for an unknown account;
 *  - `user.create.before` ({@link refuseAccountOutsideAllowedDomains}): no
 *    other road (a sign-in link or code that would create the account, a
 *    social or single sign-on provider) makes one; each fails as it fails for
 *    any other reason, so nothing is written, mailed or set off. Whether a
 *    provider proved the address is `provider-proof-gate.ts`'s, judged by
 *    where the address came from;
 *  - `session.create.before` ({@link refuseSessionOutsideAllowedDomains}): an
 *    account made before the list, or renamed outside it, opens no session by
 *    any road, each failing as `network-session-guard.ts` answers a wrong
 *    credential for that road.
 *
 * Credentials already issued are the account gate's (`account-gate.ts`) and,
 * for an OAuth access token, `oauth-caller-standing.ts`. The emailed sign-in
 * links and codes are not sent to an address outside the list at all
 * (`plugins/magic-link.ts`, `plugins/email-otp.ts`). Nobody is exempt.
 */

import { APIError } from 'better-auth/api'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import {
  accountStandsInAllowedDomains,
  emailDomainAllowed,
  restrictsEmailDomains,
} from '@/domain/models/app/auth/allowed-email-domains-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { refusalFor, type SessionCreateCtx } from './network-session-guard'
import { oauthStoredTokenKey } from './oauth-stored-token-key'
import type { Auth } from '@/domain/models/app/auth'
import type { createAuthMiddleware } from 'better-auth/api'

/** The Better Auth `before`-hook context (same derivation as the other guards'). */
type AuthMiddlewareCtx = Parameters<typeof createAuthMiddleware>[0] extends (
  ctx: infer C
) => unknown
  ? C
  : never

/** What a closed password sign-up answers, word for word (Better Auth's own refusal). */
const closedSignUp = () =>
  APIError.from('BAD_REQUEST', {
    message: 'Email and password sign up is not enabled',
    code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED',
  })

/** What a password sign-in of an unknown address answers (Better Auth's own refusal). */
const unknownCredentials = () =>
  APIError.from('UNAUTHORIZED', {
    message: 'Invalid email or password',
    code: 'INVALID_EMAIL_OR_PASSWORD',
  })

/** What an administrator is told when she creates or invites an address outside the list. */
export const outsideAllowedDomainsRefusal = () =>
  APIError.from('BAD_REQUEST', {
    message: "This address's domain is not among the app's allowed email domains.",
    code: 'EMAIL_DOMAIN_NOT_ALLOWED',
  })

/** What an impersonation of an unknown account answers (Better Auth's own refusal). */
const unknownAccount = () =>
  APIError.from('NOT_FOUND', { message: 'User not found', code: 'USER_NOT_FOUND' })

/** The refusal of a typed address outside the list, by the endpoint it was typed on. */
const TYPED_ADDRESS_REFUSALS: Readonly<Record<string, () => APIError>> = {
  '/sign-up/email': closedSignUp,
  '/sign-in/email': unknownCredentials,
  '/admin/create-user': outsideAllowedDomainsRefusal,
}

const bodyOf = (ctx: AuthMiddlewareCtx): Readonly<Record<string, unknown>> =>
  (ctx.body ?? {}) as Readonly<Record<string, unknown>>

/** The account `userId` names, as stored, or `undefined` when there is none. */
const storedAccountOf = async (
  ctx: { readonly context?: unknown },
  userId: unknown
): Promise<
  | { readonly email?: unknown; readonly emailVerified?: unknown; readonly isAnonymous?: unknown }
  | undefined
> => {
  if (typeof userId !== 'string' || userId === '') return undefined
  const adapter = (
    ctx.context as
      { readonly internalAdapter?: { findUserById: (id: string) => Promise<unknown> } } | undefined
  )?.internalAdapter
  const user = (await adapter?.findUserById(userId)) as {
    readonly email?: unknown
    readonly emailVerified?: unknown
    readonly isAnonymous?: unknown
  } | null
  return typeof user?.email === 'string' ? user : undefined
}

/** The email of the account `userId` names, or `undefined` when there is none. */
const storedEmailOf = async (
  ctx: { readonly context?: unknown },
  userId: unknown
): Promise<string | undefined> => {
  const email = (await storedAccountOf(ctx, userId))?.email
  return typeof email === 'string' ? email : undefined
}

/**
 * Whether a request would set an address outside the list on an account: a
 * person's own change of address, or an administrator's update of one.
 */
const movesOutside = (
  path: string,
  body: Readonly<Record<string, unknown>>,
  authConfig: Auth | undefined
): boolean => {
  if (path === '/change-email') return !emailDomainAllowed(authConfig, body['newEmail'])
  if (path !== '/admin/update-user') return false
  const data = body['data'] as Readonly<Record<string, unknown>> | undefined
  return data?.['email'] !== undefined && !emailDomainAllowed(authConfig, data['email'])
}

/** The request `before` hook's part: the sign-up, the admin creation and the impersonation. */
export async function applyAllowedDomainsRequestGuard(
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): Promise<void> {
  if (!restrictsEmailDomains(authConfig)) return
  const { path } = ctx
  // A typed address outside the list: a sign-up is a closed one, a password
  // sign-in an unknown one (before the password or its confirmation is read,
  // either of which would say the account exists), an admin creation refused.
  const typedRefusal = TYPED_ADDRESS_REFUSALS[path]
  if (typedRefusal !== undefined && !emailDomainAllowed(authConfig, bodyOf(ctx)['email'])) {
    throw typedRefusal()
  }
  // No road moves an account outside the list, and nothing is mailed to the new address.
  if (movesOutside(path, bodyOf(ctx), authConfig)) throw outsideAllowedDomainsRefusal()
  if (path === '/admin/impersonate-user') {
    const email = await storedEmailOf(ctx, bodyOf(ctx)['userId'])
    if (email !== undefined && !emailDomainAllowed(authConfig, email)) throw unknownAccount()
  }
}

/**
 * `false` (Better Auth then makes no account) when `user` is an address
 * outside the list; `undefined` to let it be made. Whether a provider proved
 * the address is judged before, by where the address came from
 * (`provider-proof-gate.ts`).
 */
export const refuseAccountOutsideAllowedDomains = (
  user: Readonly<Record<string, unknown>>,
  authConfig: Auth | undefined
): false | undefined => {
  if (emailDomainAllowed(authConfig, user['email'])) return undefined
  logWarning('[auth] account refused: its email domain is not allowed', {})
  return false
}

/**
 * `false` or a thrown answer when the session about to be created is for an
 * account outside the list; `undefined` to let it be created. A session the
 * server opens with no client request (none today but the invitation's) is
 * judged too: an account outside the list never holds one.
 */
export async function refuseSessionOutsideAllowedDomains(
  userId: unknown,
  rawCtx: unknown,
  authConfig: Auth | undefined
): Promise<false | undefined> {
  if (!restrictsEmailDomains(authConfig)) return undefined
  const ctx = (rawCtx ?? {}) as SessionCreateCtx
  // A listed address counts once proved: a password or a passkey opens nothing before.
  const account = await storedAccountOf(ctx, userId)
  if (account !== undefined && accountStandsInAllowedDomains(authConfig, account)) return undefined
  logWarning('[auth] session refused: the account email is not a proved listed one', {
    path: ctx.path ?? '',
  })
  if (ctx.path === undefined) return false
  const refusal = refusalFor(ctx)
  if (refusal === false) return false
  throw refusal
}

/** The JSON body an endpoint returned, as an object, whether a Response or a value. */
const returnedBody = async (
  returned: unknown
): Promise<Readonly<Record<string, unknown>> | undefined> => {
  if (returned instanceof Response) {
    if (!returned.ok) return undefined
    return (await returned
      .clone()
      .json()
      .catch(() => undefined)) as Readonly<Record<string, unknown>> | undefined
  }
  return typeof returned === 'object' && returned !== null
    ? (returned as Readonly<Record<string, unknown>>)
    : undefined
}

/** The subject a signed access token names, read from its payload (the token is ours). */
const subjectOfJwt = (token: unknown): string | undefined => {
  if (typeof token !== 'string') return undefined
  const [, payload] = token.split('.')
  if (payload === undefined) return undefined
  const sub = parseJsonRecord(Buffer.from(payload, 'base64url').toString('utf8'))?.['sub']
  return typeof sub === 'string' ? sub : undefined
}

/** A stored token's account: its id, no row (`none`), or a lookup that failed (`failed`). */
type TokenRowUser = string | 'none' | 'failed'

/** The user a stored token row of `model` names. */
const tokenRowUser = async (
  ctx: AuthMiddlewareCtx,
  model: 'oauthRefreshToken' | 'oauthAccessToken',
  token: unknown
): Promise<TokenRowUser> => {
  if (typeof token !== 'string' || token === '') return 'none'
  const row = (await ctx.context.adapter
    .findOne({ model, where: [{ field: 'token', value: oauthStoredTokenKey(token) }] })
    .then(
      (found) => found ?? 'none',
      () => 'failed' as const
    )) as { readonly userId?: unknown } | 'none' | 'failed'
  if (row === 'none' || row === 'failed') return row
  return typeof row.userId === 'string' ? row.userId : 'none'
}

/** A token row's account id, or `undefined` for none and for a failed lookup alike. */
const userOf = (row: TokenRowUser): string | undefined =>
  row === 'none' || row === 'failed' ? undefined : row

/**
 * The account a token grant is for, whatever the token's form: a refresh is
 * judged by the refresh token being exchanged, any other grant by the access
 * token it answered (signed: its subject; opaque: its stored row). A refresh
 * whose account no lookup could read (both failed) is `unreadable`: it is
 * refused rather than let through unjudged.
 */
const grantSubjectOf = async (
  ctx: AuthMiddlewareCtx,
  body: Readonly<Record<string, unknown>>
): Promise<string | 'unreadable' | undefined> => {
  const request = bodyOf(ctx)
  const refreshing = request['grant_type'] === 'refresh_token'
  const exchanged = refreshing
    ? await tokenRowUser(ctx, 'oauthRefreshToken', request['refresh_token'])
    : 'none'
  if (userOf(exchanged) !== undefined) return userOf(exchanged)
  const signed = subjectOfJwt(body['access_token'])
  if (signed !== undefined) return signed
  const answered = await tokenRowUser(ctx, 'oauthAccessToken', body['access_token'])
  if (refreshing && exchanged === 'failed' && answered === 'failed') return 'unreadable'
  return userOf(answered)
}

/** The subject an introspection answers active, or `undefined`. */
const activeSubject = (body: Readonly<Record<string, unknown>>): string | undefined =>
  body['active'] === true && typeof body['sub'] === 'string' ? body['sub'] : undefined

/** What the token endpoint answers a grant the account's standing refuses. */
const refusedGrant = () =>
  APIError.from('BAD_REQUEST', {
    message: 'The grant is no longer valid.',
    code: 'INVALID_GRANT',
    error: 'invalid_grant',
    error_description: 'The grant is no longer valid.',
  } as never)

/**
 * The stored account a grant is for: `undefined` for none (left to the
 * endpoint); a refresh whose account could not be read is refused here.
 */
const grantAccountOf = async (ctx: AuthMiddlewareCtx, subject: string | undefined) => {
  if (subject === 'unreadable') {
    logWarning('[auth] OAuth token refused: the account a refresh is for could not be read', {})
    throw refusedGrant()
  }
  return subject === undefined ? undefined : await storedAccountOf(ctx, subject)
}

/** Whether the guard judges this call: the token endpoint, or an introspection over HTTP. */
const judgesTokens = (ctx: AuthMiddlewareCtx): boolean =>
  ctx.path === '/oauth2/token' || (ctx.path === '/oauth2/introspect' && ctx.request !== undefined)

/**
 * The `after` hook's part on the OAuth endpoints: a refresh is a new
 * credential, so the token endpoint mints none for an account outside the
 * list, and introspection answers that account's tokens inactive. An account
 * that does not exist (a client acting for itself) is left to the endpoint; a
 * refresh whose account could not be read at all mints nothing.
 *
 * An introspection called inside the process (no HTTP request) is left as the
 * provider answered it: its one caller, the MCP endpoint, judges the account
 * itself (`oauth-caller-standing.ts`) and answers it as a request carrying no
 * token, which an inactive answer here would turn into a refused token.
 */
export async function applyAllowedDomainsTokenGuard(
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): Promise<unknown> {
  if (!restrictsEmailDomains(authConfig) || !judgesTokens(ctx)) return undefined
  const introspecting = ctx.path === '/oauth2/introspect'
  const body = await returnedBody(ctx.context.returned)
  if (body === undefined) return undefined
  const subject = introspecting ? activeSubject(body) : await grantSubjectOf(ctx, body)
  const account = await grantAccountOf(ctx, subject)
  if (account === undefined || accountStandsInAllowedDomains(authConfig, account)) return undefined
  logWarning('[auth] OAuth token refused: the account email domain is not allowed', {
    path: ctx.path,
  })
  if (introspecting) return ctx.json({ active: false })
  throw refusedGrant()
}
