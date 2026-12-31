/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Cross-origin access to the data API for the origins `SOVRIUM_CORS_ORIGINS`
 * lists: the records routes (`/api/tables*`) and the files routes
 * (`/api/buckets/*`). Nothing else under `/api/*` answers another origin.
 *
 * Mounted by the server's guard chain right after the cross-site guard, AHEAD
 * of the per-address ceiling, the admission line and every session lookup: a
 * preflight is answered `204` before `authMiddleware` could refuse it `401`,
 * without waiting in line, and a `429` or busy `503` still carries the headers
 * that let the listed origin's script read it. An origin the list does not
 * name gets no CORS header here: the browser enforces the denial on a read,
 * and `cross-site-request-guard.ts` refuses a write. With the variable unset,
 * the link passes every request on untouched.
 */

import { cors } from 'hono/cors'
import { resolveCorsOrigins } from '@/infrastructure/process/security-posture'
import type { MiddlewareHandler } from 'hono'

/** Whether `path` is one of the data API families a listed origin may call. */
const isDataApiPath = (path: string): boolean =>
  path === '/api/tables' ||
  path.startsWith('/api/tables/') ||
  path === '/api/buckets' ||
  path.startsWith('/api/buckets/')

/**
 * Hono's `cors` answers a listed origin. It is only ever called for a listed
 * origin: run for any other, it would still send `Allow-Credentials`.
 */
const listedOriginCors = (origins: readonly string[]): MiddlewareHandler => {
  const answer = cors({
    origin: (origin) => (origins.includes(origin) ? origin : ''),
    allowMethods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // A record write's wait choice, and the delivery ids it answers with.
    allowHeaders: ['Content-Type', 'X-Api-Key', 'X-Sovrium-Await-Deliveries'],
    exposeHeaders: ['X-Sovrium-Delivery-Ids'],
    maxAge: 600,
    credentials: true,
  })
  return async (c, next) => {
    const origin = c.req.header('origin')
    if (origin !== undefined && origins.includes(origin)) return answer(c, next)
    await next()
    c.header('Vary', 'Origin', { append: true })
    return undefined
  }
}

/**
 * The listed-origin answer on every data API family, as the guard chain's one
 * link; a pass-through when the operator lists no origin. A cookie-bearing
 * write from an origin the list does not name is refused ahead of this, on
 * every route, by `cross-site-request-guard.ts`.
 */
export const dataApiCorsLink = (): MiddlewareHandler => {
  const origins = resolveCorsOrigins()
  if (origins.length === 0) return async (_c, next) => next()
  const answer = listedOriginCors(origins)
  return async (c, next) => (isDataApiPath(c.req.path) ? answer(c, next) : next())
}
