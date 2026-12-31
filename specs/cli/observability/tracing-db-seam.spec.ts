/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import {
  createTelemetryCollector,
  isDescendantOf,
  startTelemetryServer,
} from '@/specs/fixtures/telemetry'

/**
 * E2E Tests for Observability Export — Seam Tracing on the DB access layer
 *
 * Source: src/infrastructure/server/run-request-effect.ts (the request-edge root
 *         span), src/infrastructure/database/table-queries/crud/crud-read.ts +
 *         src/infrastructure/database/sql/dialect-execute.ts (the shared query
 *         executor every table read/write funnels through — the seam the `db.query`
 *         child span + `db.query.duration` metric attach to),
 *         src/infrastructure/telemetry/metrics.ts (the `Metric` instrument set),
 *         src/infrastructure/telemetry/observability-runtime.ts (the unified runtime)
 *         User Story: US-INFRASTRUCTURE-OBSERVABILITY-TRACING
 *
 * tracing-export.spec.ts proves the tracing mechanism on the page/SSR seam of a `GET
 * /` request. This sibling proves it on a SHARED use-case seam: the DB access layer.
 * Serving one authenticated `GET /api/tables/:tableId/records` (a `SELECT`) must emit
 * BOTH signals from that single seam:
 *
 *   1. a `db.query` span that CHAINS UNDER the request's root
 *      `http.server GET /api/tables/:tableId/records` span, carrying `operation`
 *      (the SQL verb) and `table` (the logical table) as span attributes; and
 *   2. a `db.query.duration` HISTOGRAM datapoint (the instrument already named in
 *      the METRICS story's "The Metric Set") labeled `{ operation, table }`.
 *
 * Because the seam is the ONE executor every table read/write funnels through
 * (`listRecords` / `getRecord` / the CRUD writers, over `executeRawTypedOn`),
 * instrumenting it once covers every route that touches the database.
 *
 * TRACE SHAPE (three levels, not two). The seam span is a DESCENDANT of the
 * request root, never its direct child:
 *
 *   `http.server GET /api/tables/:tableId/records`
 *     └── `tables.create-list-records-program`   ← the use-case's own span
 *           └── `db.query`                       ← the seam
 *
 * The use-case layer is asserted explicitly below rather than merely tolerated, so a
 * future change that drops it is a failure and not a silent flattening. Ancestry, not
 * depth, is what "chains under the request root" means: a direct-parent assertion
 * would pin how many layers happen to exist.
 */

/** Full trace sampling for deterministic capture (mirrors OBS-TRACE-001). */
const SAMPLE_EVERYTHING = 'always_on'

/** Short span-batch flush + metrics-poll intervals so the run exports inside the wait window. */
const TRACES_FLUSH_MS = '500'
const METRICS_POLL_MS = '500'

/** Spans batch + metrics poll on their intervals, so allow several cycles. */
const TRACES_WAIT_MS = 15_000
const METRICS_WAIT_MS = 10_000

/** The logical table the request reads — the value the `table` attribute/label must carry. */
const TABLE = 'tasks'

/** The templated route (`c.req.routePath`) — the root span's `route` attribute, bounded cardinality. */
const RECORDS_ROUTE = '/api/tables/:tableId/records'

/**
 * The use-case span the records read opens between the request root and the DB seam
 * (`Effect.withSpan` in `src/application/use-cases/tables/list-records-program.ts`, one span per
 * program).
 */
const LIST_RECORDS_USE_CASE = 'tables.create-list-records-program'

/**
 * A config with email/password auth and one table readable by any signed-in user
 * (`read: 'authenticated'`), so an authenticated `GET /api/tables/tasks/records`
 * returns 200 and its `SELECT` runs through the shared DB executor (the seam).
 * The table needs no seeded rows — an empty list is still a `SELECT` that fires
 * the seam.
 */
const dbSeamConfig = (name: string): string =>
  JSON.stringify({
    name,
    auth: { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true },
    tables: [
      {
        id: 1,
        name: TABLE,
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: 'authenticated' },
      },
    ],
  })

/** Collapse a Set-Cookie header list to a `Cookie` request header (name=value; …). */
function toCookieHeader(headers: Headers): string {
  const setCookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  return setCookies
    .map((cookie) => cookie.split(';')[0])
    .filter((pair): pair is string => Boolean(pair))
    .join('; ')
}

/**
 * Sign up the first user (becomes admin, auto-signed-in) against a spawned CLI
 * server via raw fetch and return its session `Cookie` header. Falls back to an
 * explicit sign-in if sign-up did not set a session cookie. Raw fetch (not a
 * Playwright fixture) because the telemetry server is a separate spawned process,
 * matching the auth pattern in specs/cli/server-logging/.
 */
async function signInAndGetCookie(baseUrl: string): Promise<string> {
  const email = `db-seam-${Date.now()}@example.com`
  const password = 'SeamTracing123!'

  const signUp = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name: 'Seam Tracer' }),
  })
  const signUpCookie = toCookieHeader(signUp.headers)
  if (signUpCookie !== '') return signUpCookie

  const signIn = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  return toCookieHeader(signIn.headers)
}

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-TRACING: the DB access-layer seam emits a descendant span and a duration metric', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-TRACE-DB-001: an authenticated records read emits a db.query span chaining under the http.server request root, through the list-records use-case span, with {operation, table} attributes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: a server booted with an EXPLICIT traces endpoint + full sampling,
      // and a table any signed-in user can read.
      const configPath = await createTempConfigFile(dbSeamConfig('obs-trace-db-span'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
            OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
            OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
          },
        })
        try {
          // WHEN: an authenticated GET on the records endpoint is served (a SELECT
          // through the shared DB executor). The 200 proves the DB query DID run, so a
          // failure below is a missing span, not a blocked request.
          const cookie = await signInAndGetCookie(server.url)
          const res = await fetch(`${server.url}/api/tables/${TABLE}/records`, {
            headers: { Cookie: cookie },
          })
          expect(res.status).toBe(200)

          // THEN: a span batch reaches /v1/traces carrying a `db.query` child span
          // whose parentSpanId equals the root http.server span for THIS templated
          // route, with the SQL verb + logical table as span attributes.
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('db.query'),
            TRACES_WAIT_MS
          )
          const { spans } = collector.parseOtlpTraces(req.body)

          const root = spans.find(
            (s) => s.name.startsWith('http.server') && s.attributes['route'] === RECORDS_ROUTE
          )
          expect(root).toBeDefined()
          expect(root?.parentSpanId).toBe('')

          // The use-case span sits between the root and the seam, and is pinned
          // here so the three-level shape is a contract rather than something
          // the descendant walk below merely tolerates.
          const useCase = spans.find((s) => s.name === LIST_RECORDS_USE_CASE)
          expect(useCase).toBeDefined()
          expect(useCase?.parentSpanId).toBe(root?.spanId)

          const dbSpan = spans.find((s) => s.name === 'db.query')
          expect(dbSpan).toBeDefined()
          // The DB query chains under the request root — transitively, through
          // the use-case span above.
          expect(isDescendantOf(dbSpan!, root!.spanId, spans)).toBe(true)
          expect(isDescendantOf(dbSpan!, useCase!.spanId, spans)).toBe(true)
          expect(dbSpan?.traceId).toBe(root?.traceId)
          // Bounded, config-derived attributes (never raw SQL / ids).
          expect(dbSpan?.attributes['operation']).toBe('select')
          expect(dbSpan?.attributes['table']).toBe(TABLE)
        } finally {
          await server.stop()
        }
      } finally {
        await collector.close()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'OBS-TRACE-DB-002: the same read pushes a db.query.duration histogram datapoint labeled {operation, table}',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: a server booted with metrics export armed by its own endpoint
      // variable — the only thing that arms it (DEC-111) — plus a short poll
      // interval. Metrics do not require traces to be on.
      const configPath = await createTempConfigFile(dbSeamConfig('obs-trace-db-metric'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
            OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
          },
        })
        try {
          // WHEN: an authenticated records read runs a SELECT through the seam
          const cookie = await signInAndGetCookie(server.url)
          const res = await fetch(`${server.url}/api/tables/${TABLE}/records`, {
            headers: { Cookie: cookie },
          })
          expect(res.status).toBe(200)

          // THEN: a metrics snapshot to /v1/metrics carries the db-query-latency
          // histogram with a datapoint labeled by the SQL verb + logical table and
          // an observation count reflecting at least the one served query.
          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' &&
              r.path === '/v1/metrics' &&
              r.body.includes('db.query.duration'),
            METRICS_WAIT_MS
          )
          const { metrics } = collector.parseOtlpMetrics(req.body)
          const histogram = metrics.find((m) => m.name === 'db.query.duration')
          expect(histogram).toBeDefined()
          expect(histogram?.kind).toBe('histogram')

          const point = histogram?.dataPoints.find(
            (dp) => dp.attributes['operation'] === 'select' && dp.attributes['table'] === TABLE
          )
          expect(point).toBeDefined()
          expect(point?.count ?? 0).toBeGreaterThanOrEqual(1)
        } finally {
          await server.stop()
        }
      } finally {
        await collector.close()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized workflow covering every @spec above.
  // ==========================================================================
  test(
    'OBS-TRACE-DB-REGRESSION: full DB-seam workflow (descendant span chaining + correlated duration metric)',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)

      // A single boot with traces + metrics + full sampling: one authenticated
      // records read produces one /v1/traces batch (root + db.query child) and one
      // /v1/metrics snapshot (db.query.duration), so both steps assert against one
      // exercised request.
      const configPath = await createTempConfigFile(dbSeamConfig('obs-trace-db-regression'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
            OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
            OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
            OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
            OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
          },
        })
        try {
          const cookie = await signInAndGetCookie(server.url)
          const res = await fetch(`${server.url}/api/tables/${TABLE}/records`, {
            headers: { Cookie: cookie },
          })
          expect(res.status).toBe(200)

          await test.step('OBS-TRACE-DB-001: db.query span chains under the http.server request root via its use-case span', async () => {
            const traceReq = await collector.waitForRequest(
              (r) => r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('db.query'),
              TRACES_WAIT_MS
            )
            const { spans } = collector.parseOtlpTraces(traceReq.body)
            const root = spans.find(
              (s) => s.name.startsWith('http.server') && s.attributes['route'] === RECORDS_ROUTE
            )
            expect(root).toBeDefined()
            const useCase = spans.find((s) => s.name === LIST_RECORDS_USE_CASE)
            expect(useCase).toBeDefined()
            expect(useCase?.parentSpanId).toBe(root?.spanId)
            const dbSpan = spans.find((s) => s.name === 'db.query')
            expect(dbSpan).toBeDefined()
            expect(isDescendantOf(dbSpan!, root!.spanId, spans)).toBe(true)
            expect(isDescendantOf(dbSpan!, useCase!.spanId, spans)).toBe(true)
            expect(dbSpan?.attributes['operation']).toBe('select')
            expect(dbSpan?.attributes['table']).toBe(TABLE)
          })

          await test.step('OBS-TRACE-DB-002: db.query.duration histogram datapoint labeled {operation, table}', async () => {
            const metricReq = await collector.waitForRequest(
              (r) =>
                r.method === 'POST' &&
                r.path === '/v1/metrics' &&
                r.body.includes('db.query.duration'),
              METRICS_WAIT_MS
            )
            const { metrics } = collector.parseOtlpMetrics(metricReq.body)
            const histogram = metrics.find((m) => m.name === 'db.query.duration')
            expect(histogram).toBeDefined()
            expect(histogram?.kind).toBe('histogram')
            const point = histogram?.dataPoints.find(
              (dp) => dp.attributes['operation'] === 'select' && dp.attributes['table'] === TABLE
            )
            expect(point).toBeDefined()
            expect(point?.count ?? 0).toBeGreaterThanOrEqual(1)
          })
        } finally {
          await server.stop()
        }
      } finally {
        await collector.close()
        await cleanupTempConfigFile(configPath)
      }
    }
  )
})
