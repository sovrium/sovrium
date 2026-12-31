/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The TEMPLATED route of the handler that responded, read by a middleware after
 * its `next()` resolves: the `route` label of the HTTP-server metrics
 * (`requestLogger`) and the name of a performance transaction
 * (`createRequestTraceMiddleware`).
 *
 * `routePath(c)` cannot answer that question from a middleware. Hono's compose
 * sets `c.req.routeIndex` to each handler as it dispatches it, then RESTORES it
 * when that handler's `next()` settles, so after `await next()` a middleware's
 * `routePath(c)` is its own pattern (`/*`), never the responder's. And
 * `routePath(c, -1)` is the last MATCHED route, which is a later catch-all
 * (`GET /*`) whenever a specific route answered first.
 *
 * The responder is the deepest route the dispatch reached. `watchRespondingRoute`
 * records it by observing the writes to `c.req.routeIndex` from the moment it is
 * called; call it BEFORE `next()`. It is idempotent per request, so every
 * middleware that reads the responder may call it: the first call (the outermost
 * middleware) sees the whole dispatch.
 *
 * An unmatched request reaches no handler: its deepest route is the last
 * middleware that called `next()` before the not-found handler, a wildcard,
 * which `createRequestTraceMiddleware` collapses into one transaction name.
 */

import { routePath } from 'hono/route'
import type { Context } from 'hono'

/** The deepest `routeIndex` the dispatch has reached, per request. */
const deepestRouteIndex = new WeakMap<Context['req'], { deepest: number }>()

/**
 * Start recording the deepest route the dispatch of this request reaches.
 * Call it before `await next()`; a second call for the same request is a no-op.
 */
export const watchRespondingRoute = (c: Context): void => {
  if (deepestRouteIndex.has(c.req)) return
  const state = { current: c.req.routeIndex, deepest: c.req.routeIndex }
  Object.defineProperty(c.req, 'routeIndex', {
    configurable: true,
    enumerable: true,
    get: () => state.current,
    set: (index: number) => {
      state.current = index
      if (index > state.deepest) state.deepest = index
    },
  })
  deepestRouteIndex.set(c.req, state)
}

/**
 * The templated pattern of the route that responded (`/`, `/api/tables/:slug/records`).
 * Without a prior `watchRespondingRoute` it is the current route's pattern.
 */
export const respondingRoutePath = (c: Context): string =>
  routePath(c, deepestRouteIndex.get(c.req)?.deepest)
