/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context as EffectContext } from 'effect'
import { ServerEnv } from '@/application/ports/services/server-env'
import { METRICS_ROUTE_PATH } from '@/domain/models/process-env/telemetry/metrics-endpoint'
import { logDebug } from '@/infrastructure/logging/logger'
import { loggedRequestPath } from '@/infrastructure/logging/request-log-path'
import { publishedDomainContext } from '@/infrastructure/server/request-services'
import { respondingRoutePath, watchRespondingRoute } from '@/infrastructure/server/responding-route'
import { recordHttpRequest } from '@/infrastructure/telemetry/metrics'
import { emitMetric } from '@/infrastructure/telemetry/observability-runtime'
import { getTelemetryConfig } from '@/infrastructure/telemetry/telemetry-config'
import type { Context, MiddlewareHandler } from 'hono'

const EXCLUDED_PREFIXES = ['/assets/', '/favicon'] as const

/**
 * Whether something reads the HTTP instruments: the OTLP push, or the scrape
 * endpoint, whose token this server's environment holds (read once at start).
 */
const httpMetricsArmed = (c: Context): boolean => {
  if (getTelemetryConfig().metricsExport !== undefined) return true
  const domain = publishedDomainContext(c)
  return domain !== undefined && EffectContext.get(domain, ServerEnv).metricsToken !== undefined
}

/**
 * Request access log + HTTP-server metrics middleware.
 *
 * Logs method, path, status, duration, and the request correlation ID for each
 * request at debug level, AND — when the OTLP metrics push or the scrape
 * endpoint is armed — records the `http.server.request.count` counter and
 * `http.server.request.duration` histogram at the request edge. Static asset
 * paths are excluded from both, and the scrape endpoint from the metrics.
 *
 * The correlation ID is set by the `hono/request-id` middleware (mounted first
 * in `createHonoApp`); this middleware reads `c.get('requestId')` rather than
 * minting its own.
 *
 * CARDINALITY: the metric `route` label is `respondingRoutePath(c)` — the
 * TEMPLATED pattern (`/`, `/api/tables/:slug`, …) of the handler that responded,
 * read AFTER `next()` — NEVER the raw `c.req.path` (which would
 * explode label cardinality). `status` is the numeric response code as a string.
 *
 * Enable the access log with LOG_LEVEL=debug or NODE_ENV=development.
 *
 * Format: `<-- GET / 200 12ms [req:<id>]`
 */
export const requestLogger: MiddlewareHandler = async (c, next) => {
  const start = Date.now()
  watchRespondingRoute(c)
  await next()

  const { path } = c.req
  if (EXCLUDED_PREFIXES.some((prefix) => path.startsWith(prefix))) return

  const duration = Date.now() - start
  const requestId = c.get('requestId')
  const suffix = requestId ? ` [req:${requestId}]` : ''
  // Keep the [req:id] suffix on the human-readable stdout line (byte-identical)
  // AND attach request.id as a structured OTLP attribute for backend correlation.
  // A path whose segment is a credential (a calendar feed token) is logged as
  // its route template, never as written.
  logDebug(
    `<-- ${c.req.method} ${loggedRequestPath(c.req.raw, path)} ${c.res.status} ${duration}ms${suffix}`,
    requestId ? { 'request.id': requestId } : undefined
  )

  // HTTP-server metrics — only when something reads them, the OTLP push or the
  // scrape endpoint (zero overhead otherwise, mirroring the perf-middleware
  // contract). `respondingRoutePath(c)` is the templated pattern of the handler
  // that responded (bounded cardinality).
  if (path !== METRICS_ROUTE_PATH && httpMetricsArmed(c)) {
    emitMetric(
      recordHttpRequest(c.req.method, respondingRoutePath(c), String(c.res.status), duration / 1000)
    )
  }
}
