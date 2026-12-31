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
 * E2E Tests for Observability Export — Seam Tracing on the automation runner
 *
 * Source: src/infrastructure/server/run-request-effect.ts (the request-edge root
 *         span), src/application/use-cases/automations/run-automation.ts
 *         (`executeAutomationRun` — the ONE run-loop orchestrator every trigger path
 *         funnels through: manual, webhook, cron, record-event, form),
 *         src/infrastructure/telemetry/metrics.ts (the `Metric` instrument set),
 *         src/infrastructure/telemetry/observability-runtime.ts (the unified runtime)
 *         User Story: US-INFRASTRUCTURE-OBSERVABILITY-TRACING
 *
 * tracing-db-seam.spec.ts proves the two-signal seam contract (child span + duration
 * metric) on the shared DB executor, and tracing-ai-seam.spec.ts on the AI service.
 * This sibling proves it on the automation runner. Serving one authenticated `POST
 * /api/automations/:name/trigger` (a MANUAL trigger, which runs synchronously and
 * returns the run's terminal status in its response — no async fire-and-forget window
 * to race) must emit BOTH signals from that single seam:
 *
 *   1. an `automation.run` span that CHAINS UNDER the request's root
 *      `http.server POST /api/automations/:name/trigger` span, carrying
 *      `automation` (the definition name, config-bounded) and `status`
 *      (`success` | `error`) as span attributes; and
 *   2. `automation.run.duration` (histogram, labeled `{ automation }`) +
 *      `automation.run.count` (sum, labeled `{ automation, status }`) datapoints —
 *      the automation instruments already named in the METRICS story's "The Metric
 *      Set".
 *
 * Because the seam is the ONE run-loop orchestrator every trigger funnels through
 * (`executeAutomationRun`), instrumenting it once covers every trigger type
 * (manual, webhook, cron, record-event, form).
 *
 * The MANUAL trigger is chosen deliberately: `handleManualTrigger` awaits the run
 * (`Effect.runPromise(Effect.either(provideAutomationLive(program)))`) and returns
 * `{ success, id, status }` in the same request, so the run has provably completed
 * by the time the 200 lands — no polling/settling heuristic, no flaky async gap.
 * The trigger declares `requiredRole: 'member'`, satisfied by the first signed-up
 * user (a plain `member` — the admin plugin does not auto-promote the first user,
 * and the raw sign-up path takes no admin-promotion step).
 *
 * TRACE SHAPE (four levels, not two). The seam span is a DESCENDANT of the
 * request root, never its direct child:
 *
 *   `http.server POST /api/automations/:name/trigger`
 *     └── `automations.run-manual-automation`     ← the use-case's own span
 *           └── `automations.execute-automation-run`
 *                 └── `automation.run`            ← the seam
 *
 * The use-case layer is asserted explicitly below rather than merely tolerated, so a
 * future change that drops it is a failure and not a silent flattening. The
 * intermediate `execute-automation-run` step is deliberately NOT pinned by name: it
 * is a shared sub-step of the run loop, and the descendant walk already refuses a
 * seam span that has escaped the use-case's subtree. What is promised is ANCESTRY,
 * not depth: a direct-parent assertion would pin how many layers happen to exist.
 */

/** Full trace sampling for deterministic capture (mirrors OBS-TRACE-001). */
const SAMPLE_EVERYTHING = 'always_on'

/** Short span-batch flush + metrics-poll intervals so the run exports inside the wait window. */
const TRACES_FLUSH_MS = '500'
const METRICS_POLL_MS = '500'

/** Spans batch + metrics poll on their intervals, so allow several cycles. */
const TRACES_WAIT_MS = 15_000
const METRICS_WAIT_MS = 10_000

/** The automation definition name — the value the `automation` attribute/label must carry. */
const AUTOMATION = 'trace-seam-run'
/** The terminal run status for a successful run — the `status` attribute/label. */
const RUN_STATUS = 'success'

/** The templated route (`c.req.routePath`) — the root span's `route` attribute, bounded cardinality. */
const TRIGGER_ROUTE = '/api/automations/:name/trigger'
/** The concrete manual-trigger path exercised. */
const TRIGGER_PATH = `/api/automations/${AUTOMATION}/trigger`

/**
 * The use-case span the manual trigger opens between the request root and the
 * run-loop seam (`Effect.withSpan` in
 * `src/application/use-cases/automations/run-manual-automation.ts`).
 */
const MANUAL_TRIGGER_USE_CASE = 'automations.run-manual-automation'

/**
 * A config with email/password auth and one manual-trigger automation whose single
 * action writes a row to a tiny log table (a self-contained action with no external
 * dependency — the same shape the manual-trigger spec corpus uses). The trigger
 * declares `requiredRole: 'member'`, satisfied by the first signed-up user (a plain
 * `member`); the manual-trigger role gate passes on `userRole === requiredRole`.
 */
const automationSeamConfig = (name: string): string =>
  JSON.stringify({
    name,
    auth: { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true },
    tables: [
      {
        id: 1,
        name: 'run_log',
        fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
      },
    ],
    automations: [
      {
        name: AUTOMATION,
        trigger: { type: 'manual', label: 'Trace Seam Run', requiredRole: 'member' },
        actions: [
          {
            name: 'logRun',
            type: 'record',
            operator: 'create',
            props: { table: 'run_log', data: { note: 'traced manual run' } },
          },
        ],
      },
    ],
  })

/**
 * Per-run database cost (OBS-TRACE-AUTO-003..005). The automation, its table and
 * the budget each criterion states. The budget is a guard, not a target: on
 * SQLite this one-record cron read costs 11 statements, one catalog lookup and no
 * transaction (US-INFRASTRUCTURE-OBSERVABILITY-TRACING, _Per-run database cost_).
 */
const COST_AUTOMATION = 'cost-tick-read'
const COST_MIN_STATEMENTS = 2
const COST_MAX_STATEMENTS = 25
const COST_MAX_TRANSACTIONS = 4
const COST_MAX_CATALOG_PROBES = 3

/** The three per-run cost histograms, each labeled `{ automation }`. */
const COST_HISTOGRAMS = [
  'automation.run.db.statements',
  'automation.run.db.transactions',
  'automation.run.db.catalog_probes',
] as const

/** A scheduled run fires every second, so the first snapshot holding one arrives within a few polls. */
const COST_WAIT_MS = 20_000

/**
 * A config whose one automation fires every second (6-field cron, seconds
 * first) and reads one record from a small contacts table — the automation
 * whose database cost an operator most needs to see.
 */
const scheduledReadConfig = (name: string): string =>
  JSON.stringify({
    name,
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [{ id: 1, name: 'email', type: 'single-line-text' }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    automations: [
      {
        name: COST_AUTOMATION,
        trigger: { type: 'cron', expression: '* * * * * *' },
        actions: [
          {
            name: 'readOne',
            type: 'record',
            operator: 'list',
            props: { table: 'contacts', limit: 1 },
          },
        ],
      },
    ],
  })

/**
 * The same one-record read behind a manual trigger, so the run happens inside a
 * request: the span attributes must report the run's own cost, not the
 * request's sign-in and routing statements around it.
 */
const manualReadConfig = (name: string): string =>
  JSON.stringify({
    name,
    auth: { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true },
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [{ id: 1, name: 'email', type: 'single-line-text' }],
      },
    ],
    automations: [
      {
        name: COST_AUTOMATION,
        trigger: { type: 'manual', label: 'Read One Contact', requiredRole: 'member' },
        actions: [
          {
            name: 'readOne',
            type: 'record',
            operator: 'list',
            props: { table: 'contacts', limit: 1 },
          },
        ],
      },
    ],
  })

/**
 * The regression's one config: the manual seam automation plus the per-second
 * one-record read, so the single boot proves both the request-scoped run and a
 * scheduled run outside any request.
 */
const regressionConfig = (name: string): string => {
  const seam = JSON.parse(automationSeamConfig(name))
  const scheduled = JSON.parse(scheduledReadConfig(name))
  return JSON.stringify({
    ...seam,
    tables: [...seam.tables, { ...scheduled.tables[0], id: 2 }],
    automations: [...seam.automations, ...scheduled.automations],
  })
}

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
 * matching the auth pattern in specs/cli/observability/tracing-db-seam.spec.ts.
 */
async function signInAndGetCookie(baseUrl: string): Promise<string> {
  const email = `automation-seam-${Date.now()}@example.com`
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

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-TRACING: the automation runner seam emits a descendant span and duration/count metrics', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-TRACE-AUTO-001: an authenticated manual trigger emits an automation.run span chaining under the http.server request root, through the manual-trigger use-case span, with {automation, status} attributes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: a server booted with an EXPLICIT traces endpoint + full sampling,
      // and one manual-trigger automation any signed-in member can run.
      const configPath = await createTempConfigFile(
        automationSeamConfig('obs-trace-automation-span'),
        'json'
      )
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
          // WHEN: an authenticated member manually triggers the automation. The manual
          // trigger awaits the run, so the 200 proves the run COMPLETED, and a failure
          // below is a missing span, not an unfinished run.
          const cookie = await signInAndGetCookie(server.url)
          const res = await fetch(`${server.url}${TRIGGER_PATH}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({}),
          })
          expect(res.status).toBe(200)

          // THEN: a span batch reaches /v1/traces carrying an `automation.run` child
          // span whose parentSpanId equals the root http.server span for THIS
          // templated route, with the definition name + terminal status as span
          // attributes.
          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('automation.run'),
            TRACES_WAIT_MS
          )
          const { spans } = collector.parseOtlpTraces(req.body)

          const root = spans.find(
            (s) => s.name.startsWith('http.server') && s.attributes['route'] === TRIGGER_ROUTE
          )
          expect(root).toBeDefined()
          expect(root?.parentSpanId).toBe('')

          // The use-case span sits between the root and the seam, and is pinned
          // here so the multi-level shape is a contract rather than something
          // the descendant walk below merely tolerates.
          const useCase = spans.find((s) => s.name === MANUAL_TRIGGER_USE_CASE)
          expect(useCase).toBeDefined()
          expect(useCase?.parentSpanId).toBe(root?.spanId)

          const runSpan = spans.find((s) => s.name === 'automation.run')
          expect(runSpan).toBeDefined()
          // The automation run chains under the request root — transitively,
          // through the use-case span above.
          expect(isDescendantOf(runSpan!, root!.spanId, spans)).toBe(true)
          expect(isDescendantOf(runSpan!, useCase!.spanId, spans)).toBe(true)
          expect(runSpan?.traceId).toBe(root?.traceId)
          // Bounded, config-derived attributes (never trigger payload / user ids).
          expect(runSpan?.attributes['automation']).toBe(AUTOMATION)
          expect(runSpan?.attributes['status']).toBe(RUN_STATUS)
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
    'OBS-TRACE-AUTO-002: the same run pushes automation.run.duration + automation.run.count datapoints labeled {automation} / {automation, status}',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: a server booted with metrics export armed by its own endpoint
      // variable — the only thing that arms it (DEC-111) — plus a short poll
      // interval. Metrics do not require traces to be on.
      const configPath = await createTempConfigFile(
        automationSeamConfig('obs-trace-automation-metric'),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
            OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
          },
        })
        try {
          // WHEN: an authenticated member manually triggers the automation (awaited)
          const cookie = await signInAndGetCookie(server.url)
          const res = await fetch(`${server.url}${TRIGGER_PATH}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({}),
          })
          expect(res.status).toBe(200)

          // THEN: a metrics snapshot to /v1/metrics carries BOTH the run-latency
          // histogram (labeled by the automation name) and the run counter (labeled
          // by name + terminal status), each with an observation reflecting the one
          // completed run.
          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' &&
              r.path === '/v1/metrics' &&
              r.body.includes('automation.run.duration'),
            METRICS_WAIT_MS
          )
          const { metrics } = collector.parseOtlpMetrics(req.body)

          const histogram = metrics.find((m) => m.name === 'automation.run.duration')
          expect(histogram).toBeDefined()
          expect(histogram?.kind).toBe('histogram')
          const durationPoint = histogram?.dataPoints.find(
            (dp) => dp.attributes['automation'] === AUTOMATION
          )
          expect(durationPoint).toBeDefined()
          expect(durationPoint?.count ?? 0).toBeGreaterThanOrEqual(1)

          const counter = metrics.find((m) => m.name === 'automation.run.count')
          expect(counter).toBeDefined()
          expect(counter?.kind).toBe('sum')
          const countPoint = counter?.dataPoints.find(
            (dp) =>
              dp.attributes['automation'] === AUTOMATION && dp.attributes['status'] === RUN_STATUS
          )
          expect(countPoint).toBeDefined()
          expect(countPoint?.value ?? 0).toBeGreaterThanOrEqual(1)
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
    'OBS-TRACE-AUTO-003: a scheduled run pushes the three per-run database-cost histograms labeled {automation}',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: metrics armed by their own endpoint, and one automation that fires
      // every second and reads one record. Nothing triggers it by hand: every run
      // below is a scheduled run, outside any request.
      const configPath = await createTempConfigFile(
        scheduledReadConfig('obs-run-db-cost-histograms'),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
            OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
          },
        })
        try {
          // WHEN: the scheduler has fired at least once. The run counter is the positive
          // control: waiting on it proves a run completed and a snapshot was pushed, so
          // a failure below is missing cost histograms, not a run that never happened.
          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' &&
              r.path === '/v1/metrics' &&
              r.body.includes('automation.run.count') &&
              r.body.includes(COST_AUTOMATION),
            COST_WAIT_MS
          )
          const { metrics } = collector.parseOtlpMetrics(req.body)
          const runCount = metrics
            .find((m) => m.name === 'automation.run.count')
            ?.dataPoints.find((dp) => dp.attributes['automation'] === COST_AUTOMATION)
          expect(runCount?.value ?? 0).toBeGreaterThanOrEqual(1)

          // THEN: each of the three cost histograms is in the same snapshot, with a
          // datapoint for this automation holding at least one observed run.
          for (const name of COST_HISTOGRAMS) {
            const histogram = metrics.find((m) => m.name === name)
            expect(histogram, `${name} is exported`).toBeDefined()
            expect(histogram?.kind).toBe('histogram')
            const point = histogram?.dataPoints.find(
              (dp) => dp.attributes['automation'] === COST_AUTOMATION
            )
            expect(point, `${name} has a datapoint for ${COST_AUTOMATION}`).toBeDefined()
            expect(point?.count ?? 0).toBeGreaterThanOrEqual(1)
            // Bounded labels only: never a run id or a status on a cost histogram.
            expect(point?.attributes['run_id']).toBeUndefined()
            expect(point?.attributes['status']).toBeUndefined()
          }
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
    'OBS-TRACE-AUTO-004: a scheduled one-record read stays within its per-run statement, transaction and catalog-lookup budget',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: the same per-second automation reading one record, metrics armed
      const configPath = await createTempConfigFile(
        scheduledReadConfig('obs-run-db-cost-budget'),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
            OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
          },
        })
        try {
          // WHEN: a snapshot carries the statements histogram for this automation
          // with at least two observed runs, so the averages below are over more
          // than the first run alone.
          const req = await collector.waitForRequest((r) => {
            if (r.method !== 'POST' || r.path !== '/v1/metrics') return false
            if (!r.body.includes('automation.run.db.statements')) return false
            const point = collector
              .parseOtlpMetrics(r.body)
              .metrics.find((m) => m.name === 'automation.run.db.statements')
              ?.dataPoints.find((dp) => dp.attributes['automation'] === COST_AUTOMATION)
            return (point?.count ?? 0) >= 2
          }, COST_WAIT_MS)
          const { metrics } = collector.parseOtlpMetrics(req.body)

          const averageOf = (name: string): number => {
            const point = metrics
              .find((m) => m.name === name)
              ?.dataPoints.find((dp) => dp.attributes['automation'] === COST_AUTOMATION)
            expect(point, `${name} has a datapoint for ${COST_AUTOMATION}`).toBeDefined()
            const count = point?.count ?? 0
            expect(count).toBeGreaterThanOrEqual(1)
            return (point?.sum ?? 0) / count
          }

          // THEN: statements per run are counted (never zero: the run books itself
          // and reads the table) and stay under the ceiling.
          const statements = averageOf('automation.run.db.statements')
          expect(statements).toBeGreaterThanOrEqual(COST_MIN_STATEMENTS)
          expect(statements).toBeLessThanOrEqual(COST_MAX_STATEMENTS)

          // AND: transactions and catalog lookups per run stay under theirs.
          const transactions = averageOf('automation.run.db.transactions')
          expect(transactions).toBeGreaterThanOrEqual(0)
          expect(transactions).toBeLessThanOrEqual(COST_MAX_TRANSACTIONS)

          const catalogProbes = averageOf('automation.run.db.catalog_probes')
          expect(catalogProbes).toBeGreaterThanOrEqual(0)
          expect(catalogProbes).toBeLessThanOrEqual(COST_MAX_CATALOG_PROBES)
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
    "OBS-TRACE-AUTO-005: the automation.run span carries the run's own statement, transaction and catalog-lookup counts",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: traces armed with full sampling, and a manual-trigger automation
      // whose one action reads one record. The run happens INSIDE a request, so
      // the request's own statements (session lookup, role check) surround it.
      const configPath = await createTempConfigFile(
        manualReadConfig('obs-run-db-cost-span'),
        'json'
      )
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
          // WHEN: a signed-in member triggers it; the 200 proves the run finished.
          const cookie = await signInAndGetCookie(server.url)
          const res = await fetch(`${server.url}/api/automations/${COST_AUTOMATION}/trigger`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({}),
          })
          expect(res.status).toBe(200)

          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('automation.run'),
            TRACES_WAIT_MS
          )
          const { spans } = collector.parseOtlpTraces(req.body)
          const runSpan = spans.find(
            (s) => s.name === 'automation.run' && s.attributes['automation'] === COST_AUTOMATION
          )
          expect(runSpan).toBeDefined()
          const root = spans.find(
            (s) => s.name.startsWith('http.server') && s.attributes['route'] === TRIGGER_ROUTE
          )
          expect(root).toBeDefined()

          // THEN: the run span carries its three cost counts as integers.
          const countOf = (key: string): number => {
            const raw = runSpan?.attributes[key]
            expect(raw, `${key} is set on automation.run`).toBeDefined()
            const value = Number(raw)
            expect(Number.isInteger(value), `${key} is an integer, got ${raw}`).toBe(true)
            return value
          }

          // Statements are the run's own: at least its bookkeeping plus the read,
          // within the budget a scheduled run is held to, and strictly fewer than
          // the whole request counted on its root span. The request also looked
          // up the caller's session before the run started, so a run figure that
          // equals the request's total was charged for work that was not its own.
          const statements = countOf('db.query.count')
          expect(statements).toBeGreaterThanOrEqual(COST_MIN_STATEMENTS)
          expect(statements).toBeLessThanOrEqual(COST_MAX_STATEMENTS)
          const requestStatements = Number(root?.attributes['db.query.count'])
          expect(Number.isInteger(requestStatements)).toBe(true)
          expect(statements).toBeLessThan(requestStatements)

          const transactions = countOf('db.transaction.count')
          expect(transactions).toBeGreaterThanOrEqual(0)
          expect(transactions).toBeLessThanOrEqual(COST_MAX_TRANSACTIONS)

          const catalogProbes = countOf('db.catalog_probe.count')
          expect(catalogProbes).toBeGreaterThanOrEqual(0)
          expect(catalogProbes).toBeLessThanOrEqual(COST_MAX_CATALOG_PROBES)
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
    'OBS-TRACE-AUTO-REGRESSION: full automation-seam workflow (descendant span chaining + correlated duration/count metrics)',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // A single boot with traces + metrics + full sampling: one authenticated
      // manual trigger produces one /v1/traces batch (root + automation.run child)
      // and one /v1/metrics snapshot (automation.run.duration +
      // automation.run.count), so the manual-run steps assert against one
      // completed run. A second automation fires every second and reads one
      // record, so the per-run cost steps also see scheduled runs.
      const configPath = await createTempConfigFile(
        regressionConfig('obs-trace-automation-regression'),
        'json'
      )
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
          const res = await fetch(`${server.url}${TRIGGER_PATH}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({}),
          })
          expect(res.status).toBe(200)

          await test.step('OBS-TRACE-AUTO-001: automation.run span chains under the http.server request root via its use-case span', async () => {
            const traceReq = await collector.waitForRequest(
              (r) =>
                r.method === 'POST' &&
                r.path === '/v1/traces' &&
                r.body.includes('automation.run') &&
                r.body.includes(AUTOMATION),
              TRACES_WAIT_MS
            )
            const { spans } = collector.parseOtlpTraces(traceReq.body)
            const root = spans.find(
              (s) => s.name.startsWith('http.server') && s.attributes['route'] === TRIGGER_ROUTE
            )
            expect(root).toBeDefined()
            const useCase = spans.find((s) => s.name === MANUAL_TRIGGER_USE_CASE)
            expect(useCase).toBeDefined()
            expect(useCase?.parentSpanId).toBe(root?.spanId)
            const runSpan = spans.find(
              (s) => s.name === 'automation.run' && s.attributes['automation'] === AUTOMATION
            )
            expect(runSpan).toBeDefined()
            expect(isDescendantOf(runSpan!, root!.spanId, spans)).toBe(true)
            expect(isDescendantOf(runSpan!, useCase!.spanId, spans)).toBe(true)
            expect(runSpan?.attributes['automation']).toBe(AUTOMATION)
            expect(runSpan?.attributes['status']).toBe(RUN_STATUS)
          })

          await test.step('OBS-TRACE-AUTO-002: automation.run.duration + automation.run.count datapoints labeled {automation} / {automation, status}', async () => {
            // The per-second automation may finish a run before the manual one, so
            // the first snapshot can hold the scheduled run alone: wait for the one
            // that holds the manual run's own points.
            const metricReq = await collector.waitForRequest((r) => {
              if (r.method !== 'POST' || r.path !== '/v1/metrics') return false
              if (!r.body.includes('automation.run.duration')) return false
              const { metrics } = collector.parseOtlpMetrics(r.body)
              const hasDuration = metrics
                .find((m) => m.name === 'automation.run.duration')
                ?.dataPoints.some((dp) => dp.attributes['automation'] === AUTOMATION)
              const hasCount = metrics
                .find((m) => m.name === 'automation.run.count')
                ?.dataPoints.some(
                  (dp) =>
                    dp.attributes['automation'] === AUTOMATION &&
                    dp.attributes['status'] === RUN_STATUS
                )
              return hasDuration === true && hasCount === true
            }, METRICS_WAIT_MS)
            const { metrics } = collector.parseOtlpMetrics(metricReq.body)

            const histogram = metrics.find((m) => m.name === 'automation.run.duration')
            expect(histogram).toBeDefined()
            expect(histogram?.kind).toBe('histogram')
            const durationPoint = histogram?.dataPoints.find(
              (dp) => dp.attributes['automation'] === AUTOMATION
            )
            expect(durationPoint).toBeDefined()
            expect(durationPoint?.count ?? 0).toBeGreaterThanOrEqual(1)

            const counter = metrics.find((m) => m.name === 'automation.run.count')
            expect(counter).toBeDefined()
            expect(counter?.kind).toBe('sum')
            const countPoint = counter?.dataPoints.find(
              (dp) =>
                dp.attributes['automation'] === AUTOMATION && dp.attributes['status'] === RUN_STATUS
            )
            expect(countPoint).toBeDefined()
            expect(countPoint?.value ?? 0).toBeGreaterThanOrEqual(1)
          })

          await test.step('OBS-TRACE-AUTO-003: a scheduled run pushes the three per-run database-cost histograms labeled {automation}', async () => {
            // The manual run fills these histograms too, so a metric name and an
            // automation name in one body do not prove the scheduled run's points.
            const req = await collector.waitForRequest((r) => {
              if (r.method !== 'POST' || r.path !== '/v1/metrics') return false
              if (!r.body.includes('automation.run.db.statements')) return false
              const { metrics } = collector.parseOtlpMetrics(r.body)
              return COST_HISTOGRAMS.every((name) =>
                metrics
                  .find((m) => m.name === name)
                  ?.dataPoints.some((dp) => dp.attributes['automation'] === COST_AUTOMATION)
              )
            }, COST_WAIT_MS)
            const { metrics } = collector.parseOtlpMetrics(req.body)
            for (const name of COST_HISTOGRAMS) {
              const histogram = metrics.find((m) => m.name === name)
              expect(histogram, `${name} is exported`).toBeDefined()
              expect(histogram?.kind).toBe('histogram')
              const point = histogram?.dataPoints.find(
                (dp) => dp.attributes['automation'] === COST_AUTOMATION
              )
              expect(point, `${name} has a datapoint for ${COST_AUTOMATION}`).toBeDefined()
              expect(point?.count ?? 0).toBeGreaterThanOrEqual(1)
              expect(point?.attributes['run_id']).toBeUndefined()
              expect(point?.attributes['status']).toBeUndefined()
            }
          })

          await test.step('OBS-TRACE-AUTO-004: a scheduled one-record read stays within its per-run statement, transaction and catalog-lookup budget', async () => {
            const req = await collector.waitForRequest((r) => {
              if (r.method !== 'POST' || r.path !== '/v1/metrics') return false
              if (!r.body.includes('automation.run.db.statements')) return false
              const point = collector
                .parseOtlpMetrics(r.body)
                .metrics.find((m) => m.name === 'automation.run.db.statements')
                ?.dataPoints.find((dp) => dp.attributes['automation'] === COST_AUTOMATION)
              return (point?.count ?? 0) >= 2
            }, COST_WAIT_MS)
            const { metrics } = collector.parseOtlpMetrics(req.body)
            const averageOf = (name: string): number => {
              const point = metrics
                .find((m) => m.name === name)
                ?.dataPoints.find((dp) => dp.attributes['automation'] === COST_AUTOMATION)
              expect(point, `${name} has a datapoint for ${COST_AUTOMATION}`).toBeDefined()
              const count = point?.count ?? 0
              expect(count).toBeGreaterThanOrEqual(1)
              return (point?.sum ?? 0) / count
            }
            const statements = averageOf('automation.run.db.statements')
            expect(statements).toBeGreaterThanOrEqual(COST_MIN_STATEMENTS)
            expect(statements).toBeLessThanOrEqual(COST_MAX_STATEMENTS)
            expect(averageOf('automation.run.db.transactions')).toBeLessThanOrEqual(
              COST_MAX_TRANSACTIONS
            )
            expect(averageOf('automation.run.db.catalog_probes')).toBeLessThanOrEqual(
              COST_MAX_CATALOG_PROBES
            )
          })

          await test.step("OBS-TRACE-AUTO-005: the automation.run span carries the run's own statement, transaction and catalog-lookup counts", async () => {
            const req = await collector.waitForRequest(
              (r) =>
                r.method === 'POST' &&
                r.path === '/v1/traces' &&
                r.body.includes('automation.run') &&
                r.body.includes(AUTOMATION),
              TRACES_WAIT_MS
            )
            const { spans } = collector.parseOtlpTraces(req.body)
            const runSpan = spans.find(
              (s) => s.name === 'automation.run' && s.attributes['automation'] === AUTOMATION
            )
            expect(runSpan).toBeDefined()
            const root = spans.find(
              (s) => s.name.startsWith('http.server') && s.attributes['route'] === TRIGGER_ROUTE
            )
            expect(root).toBeDefined()
            const countOf = (key: string): number => {
              const raw = runSpan?.attributes[key]
              expect(raw, `${key} is set on automation.run`).toBeDefined()
              const value = Number(raw)
              expect(Number.isInteger(value), `${key} is an integer, got ${raw}`).toBe(true)
              return value
            }
            const statements = countOf('db.query.count')
            expect(statements).toBeGreaterThanOrEqual(COST_MIN_STATEMENTS)
            expect(statements).toBeLessThanOrEqual(COST_MAX_STATEMENTS)
            expect(statements).toBeLessThan(Number(root?.attributes['db.query.count']))
            expect(countOf('db.transaction.count')).toBeLessThanOrEqual(COST_MAX_TRANSACTIONS)
            expect(countOf('db.catalog_probe.count')).toBeLessThanOrEqual(COST_MAX_CATALOG_PROBES)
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
