/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type Context } from 'hono'
import { hasReachLimits } from '@/domain/models/app/auth/api-key-limits-service'
import { scopeAdmitsSurface } from '@/domain/models/app/auth/api-key-scope-service'
import { connectionOrganizationOf } from '@/domain/models/app/auth/oauth-connection-organization-service'
import { PASSKEY_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import { logError } from '@/infrastructure/logging/logger'
import { publishPresentedKey } from '@/infrastructure/logging/request-effect'
import { isHeldForPasskey } from '@/presentation/api/mcp/admin-passkey-proof'
import {
  MCP_ADMIN_TIER,
  mapUserRoleToMcpRole,
  type McpCallerRole,
} from '@/presentation/api/mcp/caller-tier'
import { bridgeClaimsToCaller } from '@/presentation/api/mcp/oauth-caller-bridge'
import {
  oauthClientRowIdFor,
  oauthConnectionStateFor,
} from '@/presentation/api/mcp/oauth-connection-standing'
import { mcpDpopUrl, mcpTokenExpectations } from '@/presentation/api/mcp/resource-server-options'
import { publishCallerReach } from '@/presentation/api/middleware/caller-reach'
import {
  refusedOAuthCallerAnswer,
  withoutCredential,
  type OAuthRefusalAnswers,
} from '@/presentation/api/runtime/oauth-caller-standing'
import { toErrorResponse } from '@/presentation/api/runtime/run-effect'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { ConnectionAccess } from '@/domain/models/app/auth/oauth-connection-access-service'
import type { OrganizationsAppLike } from '@/domain/models/app/auth/organizations-service'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { AuthRuntime } from '@/infrastructure/auth/better-auth/server-runtime'
import type { JWTPayload } from 'jose'

/**
 * MCP authentication helpers.
 *
 * Split from `mcp-routes.ts` to keep both modules under the project-wide
 * 400-line max-lines limit. Two responsibilities live here:
 *
 *  1. **Credential dispatch**: decide which verifier a request goes to from
 *     the header it presents — `x-api-key` to Better Auth's API-key plugin,
 *     `Authorization: Bearer` to the OAuth provider's introspection, called
 *     in-process (`mcp-token-check.ts`).
 *  2. **The caller**: a verified token's subject is bridged to a role
 *     (`oauth-caller-bridge.ts`), then judged by the app's access rules and
 *     held to what its connection allows.
 *
 * The RFC 9728 `WWW-Authenticate` challenge is not built here: the provider's
 * `createResourceServerChallenge` writes it (`mcp-token-check.ts`), so an
 * unauthenticated caller gets a conformant challenge.
 */

/** JSON-RPC 2.0 §5 null id, for a response whose request id is unknown. */
const JSONRPC_NULL_ID = null

/** Why a verified token whose connection has ended is refused. */
export const ENDED_CONNECTION = 'the connection this token was issued on has ended'

/**
 * Resolved caller identity.
 *
 * Both surviving credentials name a real Better Auth user, so `userId` is
 * populated on every authenticated path. That is the property the static
 * `MCP_TOKEN_*` gate could not offer: with no subject,
 * `resolveUserContextOrUndefined` returned `undefined` and the Z-3 row-level
 * `user_access` predicate was never evaluated at all. It is still typed
 * optional because `readCallerFromAuthInfo`'s fail-closed fallback constructs
 * a caller without one.
 */
export interface McpCaller {
  readonly role: McpCallerRole
  readonly userId: string | undefined
  /**
   * The owner's account role exactly as `auth.user.role` stores it, before
   * `mapUserRoleToMcpRole` collapses it. `role` above is the three-tier MCP
   * view (a custom `editor` reads as `member`), which is right for tool
   * visibility but wrong for a table's own `permissions`, which name roles as
   * the records API sees them. Absent on the fail-closed fallback caller.
   */
  readonly accountRole?: string
  /**
   * `true` when the caller is on the admin tier but the app requires a passkey
   * of its administrators and this credential does not prove one (see
   * `isHeldForPasskey`). It withholds the admin-only tools only: `role` and
   * `accountRole` are untouched, so the table tools keep every grant.
   */
  readonly heldForPasskey?: boolean
  /**
   * `true` when the caller is an API key minted to read only
   * (`scope.access: 'read'`), or an OAuth token whose connection the person
   * made read only: it is offered, and may call, the tools that change
   * nothing; every other tool answers as one the server does not have.
   */
  readonly readOnly?: boolean
  /**
   * The records and the automations an API key is limited to, when it is
   * limited to any: the tools outside them answer as ones the server does not
   * have (`read-key-tools.ts`).
   */
  readonly keyLimits?: Pick<ApiKeyScopeAnswer, 'records' | 'automations'>
  /** The credential presented: an API key, or an OAuth access token. */
  readonly credential?: 'api-key' | 'oauth'
  /** The scopes an OAuth access token was granted; `console` lists the console tools. */
  readonly scopes?: ReadonlyArray<string>
  /**
   * The stored row id of the OAuth client whose access token made the call
   * (`oauth_client.id`, never its `client_id`); absent for an API key.
   */
  readonly oauthClientRowId?: string | undefined
}

/**
 * The Better Auth instance the request is authenticated against. `/mcp` reuses
 * the one `createHonoApp` already built rather than minting a second: a
 * separate instance would carry a separate plugin array, and the ban check that
 * suspends a key rides on a wrapper around one of those plugins' hooks.
 */
export type McpAuthInstance = Readonly<ReturnType<typeof createAuthInstance>>

/**
 * The token checks of the auth runtime `createHonoApp` loaded at boot, handed
 * to the mount rather than imported: naming the runtime as a value here would
 * load the sign-in library into a boot without `app.auth`.
 */
export type McpTokenRuntime = Pick<
  AuthRuntime,
  | 'checkMcpAccessToken'
  | 'mcpTokenChallenge'
  | 'screenMcpAccessToken'
  | 'mcpTokenIssuer'
  | 'mcpResourceIdentifier'
>

/** The instance a request is checked against, with the runtime's token checks over it. */
export interface McpAuth {
  readonly instance: McpAuthInstance
  readonly tokens: McpTokenRuntime
}

/**
 * Outcome of the `/mcp` authentication gate.
 *
 * The failure branch carries a ready Response rather than `undefined` because
 * on the OAuth path the rejection is an RFC 9728 `WWW-Authenticate` challenge
 * wrapped in a JSON-RPC error envelope, written once in `mcp-token-check.ts`.
 */
export type McpAuthOutcome =
  | { readonly ok: true; readonly caller: McpCaller }
  | {
      readonly ok: false
      readonly response: Response
      /** Set when a verified token's connection was READ and found ended: final for that token. */
      readonly ended?: true
    }

/**
 * Authenticate an inbound `/mcp` request and resolve the calling identity.
 *
 * **Dispatch is on the header presented, not on a configured strategy.** An
 * `x-api-key` goes to Better Auth's API-key plugin; anything else goes to the
 * OAuth token check, which also answers a request carrying no credential at
 * all with the challenge. Header dispatch is total and decidable
 * per request, so no fallback chain exists in which one verifier's failure can
 * mask the other, and both credentials stay live simultaneously — a
 * Claude-Desktop user on OAuth and a CI job holding a key are the same
 * instance's callers.
 *
 * The key must ride on `x-api-key` and not on `Authorization: Bearer`. That is
 * the same rule `/api/*` enforces, and keeping it product-wide is what stops a
 * leaked `Authorization` header from meaning one thing on one path and
 * something else on another.
 *
 * On the OAuth path the token goes to the provider's introspection, called as a
 * function inside this process: no network request, and nothing read from the
 * request's host, so the check is the same behind a proxy. That call gives
 * Sovrium existence, expiry, per-token revocation where it applies, and
 * session liveness, all decided by the provider; issuer and audience are then
 * checked against the configured origin.
 *
 * Session liveness is the load-bearing one. `mcp()` mints audience-bound
 * access tokens as JWTs, and a JWT keeps verifying against the JWKS until it
 * expires no matter what happened to the user meanwhile. Introspection re-reads
 * the token's `sid` against the live session row, so signing out deactivates
 * the token at once — the control that per-token revocation cannot provide for
 * a self-contained token.
 */
export const authenticateMcpRequest = async (
  c: Context,
  auth: McpAuth | undefined,
  app: AdminRoleResolvable & OrganizationsAppLike,
  refusedHere?: OAuthRefusalAnswers['refusedHere']
): Promise<McpAuthOutcome> => {
  const presentedKey = c.req.header('x-api-key')
  if (presentedKey !== undefined && presentedKey.length > 0) {
    return authenticateWithApiKey(c, auth?.instance, app)
  }

  // Unreachable once mounted: boot refuses `MCP_ENABLED=true` without
  // `app.auth`, and the instance and its runtime exist whenever `app.auth`
  // does. Failing closed keeps a future caller honest, as the key path does.
  if (auth === undefined) return { ok: false, response: buildUnauthenticatedResponse() }
  const { checkMcpAccessToken, mcpTokenChallenge } = auth.tokens
  const expected = mcpTokenExpectations(auth.tokens)
  const answerWithoutToken = async (): Promise<Response> =>
    mcpTokenChallenge(withoutCredential(c.req.raw), expected.audience)

  const checked = await checkTokenInProcess(() =>
    checkMcpAccessToken(auth.instance, c.req.raw, expected, mcpDpopUrl(c))
  )
  if (checked === undefined) return { ok: false, response: toErrorResponse(c, TOKEN_CHECK_FAILED) }
  if (!checked.verified) return { ok: false, response: checked.response }
  // A token outlives neither a disconnect, a ban, a password reset nor a deletion.
  // One read tells standing (ended, or merely unread) and the access it leaves.
  const connection = await oauthConnectionStateFor(c, app, checked.claims)
  if (connection.standing !== 'stands') {
    const ended = { description: ENDED_CONNECTION }
    const response = mcpTokenChallenge(c.req.raw, expected.audience, ended)
    return connection.standing === 'ended'
      ? { ok: false, response, ended: true }
      : { ok: false, response }
  }

  const token = { claims: checked.claims, access: connection.access }
  return authenticateStandingToken(c, app, token, { answerWithoutToken, refusedHere })
}

/**
 * The caller a verified token whose connection stands makes: its account
 * bridged to an MCP role and judged by the app's access rules, held to what
 * the connection lets the client do, and naming the client's stored row for
 * the call ledger.
 */
const authenticateStandingToken = async (
  c: Context,
  app: AdminRoleResolvable,
  token: { readonly claims: Readonly<JWTPayload>; readonly access: ConnectionAccess },
  answers: OAuthRefusalAnswers
): Promise<McpAuthOutcome> => {
  const bridged = await bridgeClaimsToCaller(c, token.claims, app)
  if (bridged === undefined) return { ok: false, response: buildUnauthenticatedResponse() }
  // The account gate cannot see a token's account: its rules apply here instead.
  const refused = await refusedOAuthCallerAnswer(c, app, bridged.row, answers)
  if (refused !== undefined) return { ok: false, response: refused }
  const oauthClientRowId = await oauthClientRowIdFor(c, token.claims)
  // A connection works in the organisation its token names, whichever one she works in now.
  const { id: userId } = bridged.row
  const organization = connectionOrganizationOf(token.claims)
  const caller = withConnectionAccess(bridged.caller, token.access)
  // The bridge judged the session it was allowed from: the admin tools' answer is the reach's too.
  const signInMethod = caller.heldForPasskey === true ? undefined : PASSKEY_SIGN_IN_METHOD
  const asked = { userId, activeOrganizationId: organization, byKey: true, signInMethod }
  await publishCallerReach(c, asked)
  return { ok: true, caller: { ...caller, oauthClientRowId } }
}

/**
 * The caller a connection's access leaves: a connection the person made read
 * only (`access: 'read'`) is held to the read-only API key's rule
 * (`read-key-tools.ts`), on top of whatever else decides which tools the
 * caller is offered.
 */
const withConnectionAccess = (caller: McpCaller, access: ConnectionAccess): McpCaller =>
  access === 'read' ? { ...caller, readOnly: true } : caller

/** What the client is told when the token check itself broke: a plain server error. */
const TOKEN_CHECK_FAILED = new Error('The MCP token check failed')

/**
 * Run the token check, turning an unexpected failure (the database down, a bug)
 * into `undefined` after logging it with its cause. The client then gets the
 * sanitized 500, which names no infrastructure; a refused token never lands
 * here, it is a 401 answer.
 */
const checkTokenInProcess = async <A>(check: () => Promise<A>): Promise<A | undefined> => {
  try {
    return await check()
  } catch (error) {
    logError('[mcp-auth] the access-token check failed', error)
    return undefined
  }
}

/**
 * The limits of a presented key, made known to every program the call runs: they
 * keep to its records, and a run it starts to all of them.
 */
const limitsOfKey = (
  c: Context,
  { id, apiKeyName, apiKeyScope: scope }: Pick<UserSession, 'id' | 'apiKeyScope' | 'apiKeyName'>,
  userId: string
): Pick<McpCaller, 'keyLimits'> => {
  if (scope === undefined) return {}
  publishPresentedKey(c, { id, name: apiKeyName ?? null, userId, scope })
  return hasReachLimits(scope) ? { keyLimits: scope } : {}
}

/**
 * Resolve an `x-api-key` caller through `auth.api.getSession`, forwarding the
 * request headers VERBATIM.
 *
 * **`getSession` is the call, and `verifyApiKey` would be the bug.** The ban
 * check that suspends a banned owner's key is a decoration Sovrium applies to
 * the API-key plugin's `before` hook, whose matcher fires on any endpoint call
 * carrying `x-api-key` — and `getSession` is the call every other Sovrium route
 * makes, so `/mcp` inherits the check by taking the same path. Verifying the
 * key directly would mean re-deriving that check at a second site, which is
 * precisely the duplication that produced the original ban-bypass defect. The
 * headers go through untouched for the same reason: the plugin reads the key
 * off the header itself, and a reconstructed Headers is a second place for the
 * two to disagree.
 *
 * The role is the OWNER's, read live off `auth.user.role` through the same
 * `mapUserRoleToMcpRole` the OAuth path uses. So a demotion narrows every key
 * that user holds without re-issuing any of them, and a ban suspends them.
 *
 * Every failure is a 401 — no key row, a revoked key, a banned owner (which
 * arrives as a thrown `APIError`), or a lookup that blew up. The credential
 * failed to AUTHENTICATE, so the request is indistinguishable from a
 * credential-less one, and a database blip does not leak infrastructure detail
 * to MCP clients.
 */
const authenticateWithApiKey = async (
  c: Context,
  authInstance: McpAuthInstance | undefined,
  app: AdminRoleResolvable
): Promise<McpAuthOutcome> => {
  // Unreachable once mounted: boot refuses `MCP_ENABLED=true` without
  // `app.auth`, and the instance exists whenever `app.auth` does. Failing
  // closed here rather than asserting keeps a future caller honest.
  if (authInstance === undefined) return { ok: false, response: buildUnauthenticatedResponse() }

  try {
    const session = await authInstance.api.getSession({ headers: c.req.raw.headers })
    if (!session) return { ok: false, response: buildUnauthenticatedResponse() }
    // A key minted for other surfaces answers here as an unknown key does.
    const keyed = session.session as Pick<UserSession, 'id' | 'apiKeyScope' | 'apiKeyName'>
    const scope = keyed.apiKeyScope
    if (scope !== undefined && !scopeAdmitsSurface(scope, 'mcp')) {
      return { ok: false, response: buildUnauthenticatedResponse() }
    }
    const user = session.user as { readonly id: string; readonly role?: string }
    const role = mapUserRoleToMcpRole(user.role, app)
    if (role === undefined) return { ok: false, response: buildUnauthenticatedResponse() }
    // A key never proves a passkey: it records no sign-in session of its own.
    const heldForPasskey = role === MCP_ADMIN_TIER && (await isHeldForPasskey(c, app, undefined))
    const readOnly = scope?.access === 'read'
    const organization = scope?.organization
    const { id: userId } = user
    await publishCallerReach(c, { userId, activeOrganizationId: organization, byKey: true })
    return {
      ok: true,
      caller: {
        ...{ role, userId: user.id, accountRole: user.role, heldForPasskey, readOnly },
        ...limitsOfKey(c, keyed, user.id),
        credential: 'api-key',
      },
    }
  } catch {
    return { ok: false, response: buildUnauthenticatedResponse() }
  }
}

/**
 * The 401 used where upstream has not authored one: the API-key path, whose
 * rejections come back as a thrown `APIError` or a null session rather than as
 * a Response, and a verified OAuth token whose subject the role bridge refused.
 */
const buildUnauthenticatedResponse = (): Response =>
  new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      // JSON-RPC 2.0 §5: a response to a request whose id could not be
      // determined MUST carry a null id.
      id: JSONRPC_NULL_ID,
      error: { code: -32_000, message: 'Unauthorized' },
    }),
    { status: 401, headers: { 'Content-Type': 'application/json' } }
  )

/**
 * Extract the raw bearer token from the `Authorization` header, or `undefined`
 * if the header is missing / malformed. Exposed so the dispatcher can pass the
 * value through to the SDK's `authInfo.token` without duplicating the regex.
 */
export const readBearerToken = (c: Context): string | undefined => {
  const authHeader = c.req.header('Authorization') ?? ''
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i)
  return bearerMatch?.[1]
}
