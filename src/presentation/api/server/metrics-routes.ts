/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/metrics` — the server metrics, for a Prometheus scraper.
 *
 * The scrape token (`SOVRIUM_METRICS_TOKEN`, read once at start into the
 * server environment) is the only key: the app's own sign-in plays no part,
 * so a session or an API key opens nothing here, with or without an `auth`
 * block.
 *
 *   - no token set → every request answers 404, as an unknown address does;
 *   - set → the caller must send `Authorization: Bearer <token>`, and any other
 *     request (no header, another scheme, another token, the token in the
 *     query string) answers the same 404.
 *
 * `HEAD` answers as on an unknown address too, token or not: only `GET`
 * serves. 404 rather than 401/403, so a probe cannot even confirm the route
 * exists.
 *
 * The route is mounted behind the per-address ceiling and the request guards,
 * ahead of every session lookup, so a scrape counts against the address's
 * budget like any other `/api` request. The request logger leaves this path out
 * of the HTTP instruments, so a scrape never counts itself.
 */

import { Effect } from 'effect'
import { MetricsExposition } from '@/application/ports/services/metrics-exposition'
import { ServerEnv } from '@/application/ports/services/server-env'
import { readBearerToken } from '@/domain/kernel/identity/bearer-token'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { presentsSecret } from '@/presentation/api/runtime/constant-time-equal'
import { runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import type { Context } from 'hono'

/** The exposition's media type, as Prometheus asks for it. */
const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

/** Whether this request is a scrape: a `GET` carrying the configured token. */
const isScrapeRequest = (c: Context, configured: string | undefined): boolean =>
  c.req.method === 'GET' &&
  presentsSecret(configured, readBearerToken(c.req.header('Authorization')))

/**
 * Answer one scrape: the exposition to a `GET` with the token, an unknown
 * address to anything else (`HEAD` included, which builds no exposition).
 */
export const handleMetricsScrape = (c: Context): Promise<Response> =>
  runHandlerEffect(
    c,
    Effect.gen(function* () {
      const { metricsToken } = yield* ServerEnv
      if (!isScrapeRequest(c, metricsToken)) return notFound(c)
      const body = yield* (yield* MetricsExposition).exposition
      return c.body(body, 200, {
        'Content-Type': PROMETHEUS_CONTENT_TYPE,
        'Cache-Control': 'no-store',
      })
    })
  )
