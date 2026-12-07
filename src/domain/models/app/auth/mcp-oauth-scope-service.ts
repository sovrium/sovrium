/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The OAuth scopes the authorization server accepts, and the one Sovrium adds.
 *
 * `console` changes only what an MCP connection is OFFERED: an administrator's
 * client that asks for it is listed the operator console's tools beside the
 * app's. It grants nothing: every console tool re-checks the caller's role
 * when it is called, so a member holding it is offered nothing more.
 */

/** The scope an administrator's client asks for to be offered the console tools. */
export const MCP_CONSOLE_SCOPE = 'console'

/** The identity scopes the server advertises, as it did before `console` existed. */
export const ADVERTISED_OAUTH_SCOPES: readonly string[] = [
  'openid',
  'profile',
  'email',
  'offline_access',
]

/**
 * Every scope the server accepts: the advertised ones and `console`, which no
 * metadata document lists, so a client asks for it only when told to.
 */
export const ACCEPTED_OAUTH_SCOPES: readonly string[] = [
  ...ADVERTISED_OAUTH_SCOPES,
  MCP_CONSOLE_SCOPE,
]

/** The scopes an access token's space-separated `scope` claim grants. */
export const scopesOfClaim = (claim: unknown): readonly string[] =>
  typeof claim === 'string' ? claim.split(' ').filter((scope) => scope.length > 0) : []
