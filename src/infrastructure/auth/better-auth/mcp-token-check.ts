/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createResourceServerChallenge } from '@better-auth/oauth-provider'
import { APIError, isAPIError } from 'better-auth/api'
import {
  createDpopReplayStore,
  enforceDpopBinding,
  isDpopBindingError,
  parseAccessTokenAuthorization,
  type DpopReplayAuthContext,
} from 'better-auth/oauth2'
import { logDebug } from '@/infrastructure/logging/logger'
import { mcpResourceServerCredentials } from './mcp-resource-identity'
import type { JWTPayload } from 'jose'

/**
 * Check an MCP bearer token inside this process.
 *
 * The token is handed to the OAuth provider's own introspection endpoint as a
 * function call (`auth.api.oauth2Introspect`), not as an HTTP request. So the
 * check never leaves the process, never depends on the address the request
 * names (its URL, `Host`, or forwarded headers), and works the same behind a
 * proxy as on a developer's machine.
 *
 * Introspection is what sees a sign-out: the provider re-reads the token's
 * session and reports the token inactive once that session has ended. It also
 * checks the client that issued the token and that this server's own client may
 * read it. On top of that, this module checks the issuer, the audience and the
 * expiry of the answer, and the DPoP binding for a token tied to a key.
 *
 * The provider's rate limit on `/oauth2/introspect` does not apply here: it is
 * enforced by the router when an HTTP request arrives, and a function call
 * never goes through the router.
 */

/** The values a token must carry to be one this MCP endpoint accepts. */
export interface McpTokenExpectations {
  /** The `iss` every token the provider mints carries. */
  readonly issuer: string
  /** The MCP resource identifier, bound into every token's `aud`. */
  readonly audience: string
}

/** The slice of the Better Auth instance this check needs. */
export interface McpTokenCheckAuth {
  readonly api: {
    readonly oauth2Introspect: (input: {
      readonly body: {
        readonly token: string
        readonly client_id: string
        readonly client_secret: string
        readonly token_type_hint: 'access_token'
      }
    }) => Promise<unknown>
  }
  readonly $context: Promise<unknown>
}

/**
 * The outcome: the token's claims, or the 401 answer to send. An unexpected
 * failure (the database down, a bug) is thrown, so the caller answers it as
 * the server error it is rather than as a refused token.
 */
export type McpTokenCheck =
  | { readonly verified: true; readonly claims: Readonly<JWTPayload> }
  | { readonly verified: false; readonly response: Response }

/** Why a presented token failed, and the error code the challenge names. */
export interface McpTokenFailure {
  readonly description: string
  /** `invalid_dpop_proof` for a failed DPoP proof (RFC 9449 §7.1); `invalid_token` otherwise. */
  readonly code?: 'invalid_token' | 'invalid_dpop_proof'
}

/**
 * The answer to a request carrying no token, or a token that failed: 401, the
 * RFC 9728 `WWW-Authenticate` challenge pointing at the resource document, and
 * a JSON-RPC error body whose message says why. A presented token that failed
 * also gets its error code: `invalid_token` (RFC 6750 §3.1), or
 * `invalid_dpop_proof` for a failed DPoP proof (RFC 9449 §7.1).
 */
export const mcpTokenChallenge = (
  request: Request,
  audience: string,
  failure?: McpTokenFailure
): Response => {
  const error =
    failure === undefined
      ? new APIError('UNAUTHORIZED', { message: 'missing authorization header' })
      : new APIError('UNAUTHORIZED', {
          message: failure.description,
          error: failure.code ?? 'invalid_token',
          error_description: failure.description,
        })
  // `createResourceServerChallenge` answers every UNAUTHORIZED error, so the
  // fallback below is never reached; it keeps the answer a 401 if that changes.
  const challenge = createResourceServerChallenge(error, audience, { request })
  const headers = new Headers(
    (challenge?.headers as HeadersInit | undefined) ?? {
      'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadataUrl(audience)}"`,
    }
  )
  headers.set('Content-Type', 'application/json')
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32_000, message: challenge?.message ?? 'Unauthorized' },
      id: null,
    }),
    { status: 401, headers }
  )
}

/** RFC 9728 §3.1: the resource document sits at the origin, before the resource path. */
const resourceMetadataUrl = (audience: string): string => {
  const url = new URL(audience)
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname.replace(/\/$/, '')}`
}

/**
 * Verify the bearer token of `request`.
 *
 * `dpopUrl` is the address the client sent the request to, as a DPoP proof
 * names it (`htu`). The caller builds it from the configured public origin,
 * never from the request's own host.
 */
export const checkMcpAccessToken = async (
  auth: McpTokenCheckAuth,
  request: Request,
  expected: McpTokenExpectations,
  dpopUrl: string
): Promise<McpTokenCheck> => {
  const refuse = (description: string, code?: McpTokenFailure['code']): McpTokenCheck => ({
    verified: false,
    response: mcpTokenChallenge(request, expected.audience, { description, code }),
  })

  const authorization = parseAccessTokenAuthorization(request.headers.get('authorization'))
  if (authorization === undefined || authorization.token === '') {
    return { verified: false, response: mcpTokenChallenge(request, expected.audience) }
  }
  if (authorization.scheme === 'Unknown')
    return refuse('authorization scheme must be Bearer or DPoP')

  const introspected = await introspect(auth, authorization.token)
  if (introspected === undefined || introspected['active'] !== true) {
    return refuse('invalid access token')
  }
  const claimsProblem = claimsRefusal(introspected, expected, Date.now())
  if (claimsProblem !== undefined) return refuse(claimsProblem)

  try {
    await enforceDpopBinding({
      payload: introspected,
      authorization,
      proofJwt: request.headers.get('dpop'),
      method: request.method,
      url: dpopUrl,
      replayStore: createDpopReplayStore((await auth.$context) as DpopReplayAuthContext),
    })
  } catch (error) {
    if (isDpopBindingError(error)) return refuse(error.message, error.code)
    throw error
  }
  return { verified: true, claims: introspected }
}

/**
 * Ask the provider about the token, as this server's own confidential client.
 *
 * A refusal the provider answers with a 4xx (an unknown or malformed token) is
 * `undefined`: the token is simply not valid. It is logged at debug level with
 * the provider's reason first, so the refusal is never silent.
 *
 * One 4xx is not about the token: `invalid_client` means this server's OWN
 * client was refused (missing, disabled, or its secret no longer matches). Then
 * every token would be refused, so it is thrown as the server fault it is: the
 * caller logs it and answers 500 instead of a misleading 401.
 */
const introspect = async (
  auth: McpTokenCheckAuth,
  token: string
): Promise<JWTPayload | undefined> => {
  const { clientId, clientSecret } = mcpResourceServerCredentials()
  try {
    const answer = await auth.api.oauth2Introspect({
      body: {
        token,
        client_id: clientId,
        client_secret: clientSecret,
        token_type_hint: 'access_token',
      },
    })
    return typeof answer === 'object' && answer !== null ? (answer as JWTPayload) : undefined
  } catch (error) {
    if (!isAPIError(error) || error.statusCode < 400 || error.statusCode >= 500) throw error
    const reason = providerReason(error.body)
    if (reason.error === 'invalid_client') {
      throw new Error(
        `The OAuth provider refused this server's own client: ${reason.description}`,
        { cause: error }
      )
    }
    logDebug('[mcp-auth] the OAuth provider refused the token', {
      status: String(error.statusCode),
      error: reason.error,
      description: reason.description,
    })
    return undefined
  }
}

/** `value` when it is a string, else `''`. */
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The `error` and `error_description` of a provider refusal, as plain strings. */
const providerReason = (
  body: unknown
): { readonly error: string; readonly description: string } => {
  const fields = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  return {
    error: text(fields['error']),
    description: text(fields['error_description']) || text(fields['message']),
  }
}

/**
 * The checks the network path made on an introspection answer, made again:
 * the issuer, the audience (the token was minted for THIS resource), and the
 * validity window. A token with no expiry is refused. Returns why the claims fail, or `undefined` when they pass.
 */
export const claimsRefusal = (
  claims: Readonly<JWTPayload>,
  expected: McpTokenExpectations,
  nowMs: number
): string | undefined => {
  if (claims.iss !== expected.issuer) return 'unexpected "iss" claim value'
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!audiences.includes(expected.audience)) return 'unexpected "aud" claim value'
  const now = Math.floor(nowMs / 1000)
  if (typeof claims.exp !== 'number' || claims.exp <= now) return 'token expired'
  if (typeof claims.nbf === 'number' && claims.nbf > now) return 'token not yet valid'
  return undefined
}
