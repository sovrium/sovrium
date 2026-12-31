/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getLocalJwksSource } from '@better-auth/oauth-provider/internal'
import { parseAccessTokenAuthorization, verifyJwsAccessToken } from 'better-auth/oauth2'
import { mcpTokenChallenge, type McpTokenExpectations } from './mcp-token-check'

/**
 * Tell a bearer token this server signed for its MCP endpoint from any other,
 * before anything is counted and without reading an account.
 *
 * The MCP endpoint counts a request against its address's ceiling unless it
 * carries a token this server signed for it: a person's assistant behind a
 * shared address spends only that person's budget. Telling the two apart must
 * cost nothing a stranger can multiply, so this check reads no account, no
 * session and no token row. It verifies the signature against this server's
 * own signing keys, which the sign-in library keeps in memory (refetched at
 * most once per lifetime, and at most once per cooldown for a key id it does
 * not hold), then the issuer and the audience, both from the configured
 * origin and never from the request.
 *
 * What it answers, by kind:
 *
 * - `absent`: no token at all. The caller counts the request first, as it
 *   counts any request carrying no credential.
 * - `foreign`: not a token this server signed for this endpoint (a made-up
 *   string, another server's token, a token for another resource, an opaque
 *   token, which this server never issues with an audience), with the
 *   challenge to send. The caller counts it after this check.
 * - `answered`: signed here for this endpoint but expired or not yet valid,
 *   with the challenge to send. Its true answer, never counted.
 * - `genuine`: signed here for this endpoint and inside its validity window,
 *   with the account it names. Not counted against its address; the full check
 *   (session, connection, account) follows, held to that account's budget.
 * - `unsure`: the keys could not be read (a database outage). The caller
 *   treats it as carrying no valid token: counted first, then fully checked.
 *
 * Nothing here tells one account from another: every verdict depends only on
 * the token's own bytes and this server's public keys.
 */
export type McpBearerScreen =
  | { readonly kind: 'absent' }
  | { readonly kind: 'foreign'; readonly response: Response }
  | { readonly kind: 'answered'; readonly response: Response }
  | {
      readonly kind: 'genuine'
      readonly token: string
      readonly expiresAtSec: number
      /** The account the token names (`sub`), held by its signature; absent when it names none. */
      readonly subject: string | undefined
    }
  | { readonly kind: 'unsure' }

/** The slice of the Better Auth instance the screen needs. */
export interface McpTokenScreenAuth {
  readonly $context: Promise<unknown>
}

/** The `jose` error codes that say a token was not signed here for this resource. */
const FOREIGN_CODES: ReadonlySet<string> = new Set([
  'ERR_JWS_INVALID',
  'ERR_JWT_INVALID',
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
  'ERR_JWKS_NO_MATCHING_KEY',
  'ERR_JWKS_MULTIPLE_MATCHING_KEYS',
  'ERR_JOSE_ALG_NOT_ALLOWED',
  'ERR_JOSE_NOT_SUPPORTED',
])

/** What a verification failure says about the token: who signed it, or nothing. */
type FailureVerdict = 'foreign' | 'expired' | 'not-yet-valid' | 'unsure'

/**
 * Read a verification failure by its `jose` error code (a string, so a second
 * copy of the library cannot defeat an `instanceof`). `jose` checks the issuer
 * and the audience before the validity window, so an expired or not-yet-valid
 * failure means the signature, the issuer and the audience all held.
 */
export const failureVerdict = (error: unknown): FailureVerdict => {
  if (error instanceof TypeError) return 'foreign'
  const { code, claim } = (typeof error === 'object' && error !== null ? error : {}) as {
    readonly code?: unknown
    readonly claim?: unknown
  }
  if (code === 'ERR_JWT_EXPIRED') return 'expired'
  if (code === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
    return claim === 'nbf' ? 'not-yet-valid' : 'foreign'
  }
  return typeof code === 'string' && FOREIGN_CODES.has(code) ? 'foreign' : 'unsure'
}

/** A verified token's screen, or nothing when it carries no expiry (answered as expired). */
const verifiedScreen = (
  token: string,
  claims: { readonly exp?: unknown; readonly sub?: unknown }
): McpBearerScreen | undefined => {
  if (typeof claims.exp !== 'number') return undefined
  const subject = typeof claims.sub === 'string' && claims.sub !== '' ? claims.sub : undefined
  return { kind: 'genuine', token, expiresAtSec: claims.exp, subject }
}

/** Screen the bearer token of `request`; see {@link McpBearerScreen}. */
export const screenMcpAccessToken = async (
  auth: McpTokenScreenAuth,
  request: Request,
  expected: McpTokenExpectations
): Promise<McpBearerScreen> => {
  const refuse = (description: string): Response =>
    mcpTokenChallenge(request, expected.audience, { description })
  const authorization = parseAccessTokenAuthorization(request.headers.get('authorization'))
  if (authorization === undefined || authorization.token === '') return { kind: 'absent' }
  if (authorization.scheme === 'Unknown') {
    return { kind: 'foreign', response: refuse('authorization scheme must be Bearer or DPoP') }
  }
  const source = getLocalJwksSource(
    (await auth.$context) as Parameters<typeof getLocalJwksSource>[0]
  )
  if (source === undefined) return { kind: 'unsure' }
  try {
    const claims = await verifyJwsAccessToken(authorization.token, {
      ...source,
      verifyOptions: { issuer: expected.issuer, audience: expected.audience },
    })
    return (
      verifiedScreen(authorization.token, claims) ?? {
        kind: 'answered',
        response: refuse('token expired'),
      }
    )
  } catch (error) {
    const verdict = failureVerdict(error)
    if (verdict === 'expired') return { kind: 'answered', response: refuse('token expired') }
    if (verdict === 'not-yet-valid') {
      return { kind: 'answered', response: refuse('token not yet valid') }
    }
    return verdict === 'foreign'
      ? { kind: 'foreign', response: refuse('invalid access token') }
      : { kind: 'unsure' }
  }
}
