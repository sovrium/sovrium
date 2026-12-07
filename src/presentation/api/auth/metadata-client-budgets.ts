/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The budget for OAuth clients the app does not know as connected, kept
 * BEFORE the sign-in library resolves the client.
 *
 * With MCP on, a `client_id` may be the https address of a metadata document,
 * which the library fetches (and stores as a client row) before it checks any
 * session. Its own fetch budgets are server-wide (120 a minute, 30 per
 * origin), so one caller naming strangers' documents could spend them and get
 * a connected client's refresh refused for capacity. So every request to an
 * endpoint that resolves a client, naming such an address that is not a
 * connected client, counts against three budgets per rate-limit window
 * (`RATE_LIMIT_WINDOW_SECONDS`):
 *
 * - {@link PER_ADDRESS_BUDGET} per caller address (`TRUSTED_PROXY_HOPS`
 *   decides which forwarding header is believed, as for every limit);
 * - {@link PER_ORIGIN_BUDGET} per origin of the client id;
 * - {@link SERVER_BUDGET} for the whole server.
 *
 * Past any of them the answer is the shared `RATE_LIMITED` 429 with a
 * `Retry-After`, sent before the library runs: nothing is fetched, nothing
 * stored, no redirect. A refused request is not counted. A CONNECTED client (a
 * metadata-document client holding a consent, or a live access or refresh
 * token) counts against none of them, only the general per-address ceiling,
 * so strangers cannot slow it. Telling the two apart is one indexed query,
 * made only for a request naming an https client id.
 *
 * The windows are built per server, as the general ceiling's are: an
 * in-process boot must not inherit the previous boot's counts.
 */

import { Effect, Result } from 'effect'
import { isConnectedMetadataClient } from '@/application/use-cases/auth/oauth-caller-standing'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { mcpToolsServedFor } from '@/presentation/api/runtime/request-mcp-tools'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import { getRateLimitWindowMs } from './auth-route-utils'
import { metadataDocumentOriginOf, oauthClientIdOf } from './oauth-client-id'
import type { Context, Hono, Next } from 'hono'

/** Unknown metadata-document clients one caller address may name per window. */
export const PER_ADDRESS_BUDGET = 10

/** Unknown metadata-document clients on one origin that may be named per window. */
export const PER_ORIGIN_BUDGET = 10

/** Unknown metadata-document clients the whole server may be asked for per window. */
export const SERVER_BUDGET = 60

/** The OAuth endpoints that resolve a client, so may fetch its document. */
export const CLIENT_RESOLVING_PATHS: readonly string[] = [
  '/api/auth/oauth2/authorize',
  '/api/auth/oauth2/token',
  '/api/auth/oauth2/consent',
  '/api/auth/oauth2/continue',
  '/api/auth/oauth2/revoke',
  '/api/auth/oauth2/introspect',
]

/** The one key of the server-wide window. */
const SERVER_KEY = 'server'

/** What the budgets answer for one request: admitted, or refused for `retryAfter` seconds. */
export type BudgetDecision =
  { readonly limited: false } | { readonly limited: true; readonly retryAfter: number }

/** The three windows of one server. */
export interface MetadataClientBudgets {
  /** Count one request naming an unknown client on `origin` from `address`, unless one window is full. */
  readonly admit: (
    address: string,
    origin: string,
    windowMs: number,
    now?: number
  ) => BudgetDecision
}

/**
 * Fresh windows. A request is admitted only when all three have room, and then
 * counted in all three; refused, it is counted in none, and waits for the
 * longest of the full windows to free a place.
 */
export const createMetadataClientBudgets = (): MetadataClientBudgets => {
  const windows = [
    { limiter: createSlidingWindowLimiter(), maxRequests: PER_ADDRESS_BUDGET, key: 'address' },
    { limiter: createSlidingWindowLimiter(), maxRequests: PER_ORIGIN_BUDGET, key: 'origin' },
    { limiter: createSlidingWindowLimiter(), maxRequests: SERVER_BUDGET, key: 'server' },
  ] as const
  return {
    admit: (address, origin, windowMs, now = Date.now()) => {
      const keys = { address, origin, server: SERVER_KEY }
      const full = windows.filter(({ limiter, maxRequests, key }) =>
        limiter.isExceeded(keys[key], { windowMs, maxRequests }, now)
      )
      if (full.length > 0) {
        const retryAfter = Math.max(
          ...full.map(({ limiter, key }) =>
            limiter.getRetryAfter(keys[key], windowMs, { now, minSeconds: 1 })
          )
        )
        return { limited: true, retryAfter }
      }
      windows.forEach(({ limiter, maxRequests, key }) =>
        limiter.record(keys[key], { windowMs, maxRequests }, now)
      )
      return { limited: false }
    },
  }
}

/** The client id a request names, its body read from a clone: the library reads the original. */
const clientIdOfRequest = async (c: Context): Promise<string | undefined> =>
  oauthClientIdOf({
    url: c.req.url,
    contentType: c.req.header('content-type'),
    body: c.req.method === 'POST' ? await c.req.raw.clone().text() : '',
    authorization: c.req.header('authorization'),
  })

/**
 * Whether people connected `clientId`. A failed read counts the request as a
 * stranger's: the budget is the safe side, and the library would fail the same
 * read a moment later. The failure is logged with its cause.
 */
const isConnected = async (c: Context, clientId: string): Promise<boolean> => {
  const read = await runOnRequest(
    c,
    isConnectedMetadataClient(clientId).pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning('[auth] client standing not read; counted as unknown', cause)
      )
    )
  )
  return Result.isSuccess(read) && read.success
}

const guardWith = (budgets: MetadataClientBudgets) => async (c: Context, next: Next) => {
  // Not served: a metadata-document client id is an unknown client, and
  // nothing is fetched (the client metadata plugin is not composed either).
  const clientId = mcpToolsServedFor(c) ? await clientIdOfRequest(c) : undefined
  const origin = metadataDocumentOriginOf(clientId)
  if (clientId !== undefined && origin !== undefined && !(await isConnected(c, clientId))) {
    const decision = budgets.admit(
      getRequestRateLimitKey(c),
      origin,
      getRateLimitWindowMs(requestEnv(c))
    )
    if (decision.limited) return rateLimitedResponse(c, decision.retryAfter)
  }
  await next()
  return undefined
}

/**
 * Mount the budget on every endpoint that resolves a client, ahead of the
 * routes and the sign-in library's catch-all. It counts only while the AI
 * tools are served over HTTP, when the client metadata plugin is composed:
 * otherwise a metadata-document client id is an unknown client, and nothing
 * is fetched.
 */
export const applyMetadataClientBudgetMiddleware = (honoApp: Readonly<Hono>): Readonly<Hono> => {
  const guard = guardWith(createMetadataClientBudgets())
  return CLIENT_RESOLVING_PATHS.reduce<Readonly<Hono>>((app, path) => app.use(path, guard), honoApp)
}
