/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The OAuth authorization address answers GET only.
 *
 * The sign-in library also takes an authorization as a form POSTed to the same
 * address. Every rule the engine keeps on starting an authorization is written
 * around the GET (`auth/better-auth-routes.ts` and the plugins it reads), so a
 * second way in would have to repeat each of them and stay in step with them.
 * Instead a POST is answered `405` with `Allow: GET`.
 *
 * Mounted by the composition root ahead of every other access gate and every
 * route: the request is answered before any client is read, any metadata
 * document fetched, any session looked up or anything written, and nothing is
 * sent to the redirect address it names. HEAD and OPTIONS are left as they
 * were: they never reach the library's authorization.
 *
 * The library matches the address exactly (letter case kept, a trailing slash
 * refused), so `/api/auth/oauth2/authorize` is its one spelling. The match
 * here is wider on purpose (any letter case, trailing slashes) so a spelling
 * the library might accept later is closed too.
 */

import type { MiddlewareHandler } from 'hono'

/** The address the library serves its authorization endpoint at. */
const AUTHORIZE_PATH = '/api/auth/oauth2/authorize'

/** Whether a request path names the authorization address, in any spelling of it. */
const isAuthorizePath = (path: string): boolean =>
  path.toLowerCase().replace(/\/+$/, '') === AUTHORIZE_PATH

/** Whether this request starts an authorization by any method but the one the engine serves. */
export const isRefusedAuthorizeMethod = (method: string, path: string): boolean =>
  method.toUpperCase() === 'POST' && isAuthorizePath(path)

/**
 * The answer to an authorization started by POST: `405` naming GET, with no
 * body. It says nothing about the client, the account or the request.
 */
const answerGetOnly = (): Response => new Response(null, { status: 405, headers: { Allow: 'GET' } })

/** The gate: a POST to the authorization address is answered here; anything else goes on. */
export const authorizeGetOnly: MiddlewareHandler = async (c, next) => {
  if (isRefusedAuthorizeMethod(c.req.method, c.req.path)) return answerGetOnly()
  await next()
  return undefined
}
