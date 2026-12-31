/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { declaredBaseUrl, preBindOrigin } from '@/domain/models/process-env/server'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import type { AuthRuntime } from '@/infrastructure/auth/better-auth/server-runtime'
import type { Context } from 'hono'

/** The auth runtime's reading of the MCP resource's identity, handed in at mount. */
export type McpResourceIdentity = Pick<AuthRuntime, 'mcpTokenIssuer' | 'mcpResourceIdentifier'>

/**
 * What an MCP access token is checked against.
 *
 * `issuer` and `audience` are the values the provider wrote into the token. Both
 * come from the configured origin (`BASE_URL`), never from the request. Behind a
 * proxy the request names the public host, or whatever host a client chose to
 * send, and neither may change what a valid token looks like.
 */
export const mcpTokenExpectations = (identity: McpResourceIdentity) =>
  ({ issuer: identity.mcpTokenIssuer(), audience: identity.mcpResourceIdentifier() }) as const

/**
 * The origin a DPoP proof must name (`htu`), from the environment and the URL
 * the request reached.
 *
 * - `BASE_URL` declared: that origin, never the request's. Behind a proxy the
 *   request names an internal or client-chosen host, and neither may change
 *   what a valid proof looks like.
 * - `BASE_URL` not declared and the request reached a loopback address: the
 *   request's own origin. A local client may reach the server as `127.0.0.1`
 *   rather than `localhost`, or on the port a `PORT=0` server picked, and its
 *   proof names the address it actually used.
 * - `BASE_URL` not declared and the request is not loopback: the configured
 *   fallback origin. A request-derived origin is never trusted off loopback.
 */
export const mcpDpopOrigin = (
  env: Readonly<Record<string, string | undefined>>,
  requestUrl: string
): string => {
  if (declaredBaseUrl(env) !== undefined) return preBindOrigin(env)
  const reached = new URL(requestUrl)
  return isLoopbackHostname(reached.hostname) ? reached.origin : preBindOrigin(env)
}

/**
 * The address a DPoP proof for this request must name: {@link mcpDpopOrigin}
 * plus the path the request reached.
 */
export const mcpDpopUrl = (c: Context): string =>
  `${mcpDpopOrigin(requestEnv(c), c.req.url)}${new URL(c.req.url).pathname}`
