/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { presentedTokenStands } from '@/presentation/api/auth/oauth-token-standing'
import type { Context } from 'hono'

/**
 * Token introspection (`POST /api/auth/oauth2/introspect`) held to the
 * connection a token was issued on.
 *
 * The provider's introspection of a self-contained access token checks its
 * signature, audience, client and session, but not whether the person still
 * grants the client anything. So once a connection has ended (a disconnect, a
 * ban, a password reset, two-step verification turned on), a resource server
 * introspecting the client's unexpired token is told `{ "active": false }`,
 * exactly as `/mcp` and the profile endpoint refuse it. The provider's answer,
 * and every claim in it, is discarded.
 *
 * This wraps the HTTP endpoint only. The MCP endpoint's own check calls the
 * provider's introspection as a function (`mcp-token-check.ts`), which never
 * goes through the router, and reads the connection itself: it is neither
 * charged twice nor looped through here.
 */

/** Whether the provider's introspection answer reports an active token. */
const reportsActive = async (answered: Response): Promise<boolean> => {
  if (answered.status !== 200) return false
  const body = (await answered
    .clone()
    .json()
    .catch(() => undefined)) as { readonly active?: unknown } | undefined
  return body?.active === true
}

/**
 * The provider's introspection answer for `token`, or `{ "active": false }`
 * when it reports active a token whose connection no longer stands. A token
 * the provider already reports inactive, and an error, are passed through.
 */
export const introspectionHeldToConnection = async (
  c: Context,
  token: string | undefined,
  answered: Response
): Promise<Response> => {
  if (token === undefined || token === '' || !(await reportsActive(answered))) return answered
  if (await presentedTokenStands(c, token)) return answered
  const headers = new Headers(answered.headers)
  headers.delete('content-length')
  return new Response(JSON.stringify({ active: false }), { status: 200, headers })
}
