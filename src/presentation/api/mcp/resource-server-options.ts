/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  mcpResourceIdentifier,
  mcpResourceServerCredentials,
  mcpTokenIssuer,
} from '@/infrastructure/auth/better-auth/mcp-resource-identity'
import type { Context } from 'hono'

/**
 * Verification options for the OAuth provider's resource-server handler.
 *
 * `issuer` and `audience` are the values the provider minted into the token at
 * boot and must NOT be request-derived — a token signed for
 * `http://localhost:0/api/auth` does not verify against an issuer read off the
 * request. The two URLs are the opposite: they are fetched over HTTP by this
 * process, and the boot-time base URL is not reachable when the server was
 * started on port 0 and assigned a real port afterwards, so they are derived
 * from the request the client actually reached us on.
 *
 * `jwksUrl` is currently inert: upstream skips local JWKS verification whenever
 * `remoteVerify.force` is set. It is supplied anyway so that turning `force`
 * off is a one-line change rather than a debugging session.
 */
export const buildResourceServerOptions = (c: Context) => {
  const origin = resolveRequestOrigin(c)
  const { clientId, clientSecret } = mcpResourceServerCredentials()
  return {
    issuer: mcpTokenIssuer(),
    audience: mcpResourceIdentifier(),
    jwksUrl: `${origin}/api/auth/jwks`,
    remoteVerify: {
      introspectUrl: `${origin}/api/auth/oauth2/introspect`,
      clientId,
      clientSecret,
      force: true,
    },
  } as const
}

/**
 * Derive the origin through which the MCP client reached this server.
 * `BASE_URL` is not usable for the self-directed HTTP calls of the OAuth
 * verification: a server started with `PORT=0` is assigned its real port after
 * the base URL is computed, so the configured value points at port 0. The
 * request URL is what the client actually addressed.
 */
const resolveRequestOrigin = (c: Context): string => {
  try {
    const url = new URL(c.req.url)
    return `${url.protocol}//${url.host}`
  } catch {
    return `http://localhost:${process.env['PORT'] ?? '3000'}`
  }
}
