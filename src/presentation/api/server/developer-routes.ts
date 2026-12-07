/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { resolveListenUnix } from '@/domain/models/process-env/server-lifecycle'
import { countBackgroundRuns } from '@/infrastructure/automations/background-runs'
import { isDevelopersOwnServer } from '@/infrastructure/process/developer-server'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import type { Context, Hono } from 'hono'

/**
 * Whether the developer-only routes are closed: unless the server is reachable
 * by its operator alone, whatever `NODE_ENV` says (the binary never sets it),
 * and under `NODE_ENV=production` on loopback too. "Alone" is the strict
 * reading: a loopback origin with no reverse proxy declared in front of it
 * (`TRUSTED_PROXY_HOPS`) and no Unix socket for one to front
 * (`SOVRIUM_LISTEN_UNIX`), since a server a proxy publishes binds loopback too.
 *
 * Read on every request, never once at registration.
 *
 * @param c - the request's context, whose environment names the socket
 */
export const developerRoutesClosed = (c: Context): boolean =>
  !isDevelopersOwnServer({ listenUnix: resolveListenUnix(requestEnv(c)) })

/**
 * The whole answer of `GET /test/background-runs`. It lives beside the route,
 * not in `models/api/`: the route is a developer's, absent from the OpenAPI
 * document and from every deployed server.
 */
const BackgroundRunsAnswer = Schema.Struct({ inFlight: Schema.Int })

/**
 * `GET /test/background-runs`: how many background runs (the record
 * automations, webhooks and other work a request starts without waiting for
 * it) are in flight on this process, as `{ "inFlight": <number> }`, so a test
 * can wait until the work a request started has drained. It reveals that count
 * and nothing else, and only on a developer's own server.
 *
 * Closed, it passes the request on, so the address resolves like any other:
 * an operator's own page at that path is served, and otherwise the answer is
 * the not-found page every unknown address gets, headers included.
 */
export function setupBackgroundRunsRoute(honoApp: Readonly<Hono>): Readonly<Hono> {
  return honoApp.get('/test/background-runs', (c, next) => {
    if (developerRoutesClosed(c)) return next()
    c.header('Cache-Control', 'no-store')
    return shapedJson(c, { inFlight: countBackgroundRuns() }, BackgroundRunsAnswer)
  })
}

/**
 * Setup test error route: a deliberate 500 for a developer's own server, after
 * the background-runs count beside it. Both are closed by the same gate
 * ({@link developerRoutesClosed}); closed, they pass the request on, so the
 * address resolves like any unknown one (the operator's own page, else the
 * not-found page).
 */
export function setupTestErrorRoute(honoApp: Readonly<Hono>): Readonly<Hono> {
  return setupBackgroundRunsRoute(honoApp).get('/test/error', (c, next) => {
    if (developerRoutesClosed(c)) return next()
    throw new Error('Test error')
  })
}
