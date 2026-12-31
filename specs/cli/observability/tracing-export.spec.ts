/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { createTelemetryCollector, startTelemetryServer } from '@/specs/fixtures/telemetry'

/**
 * E2E Tests for Observability Export — OTel Traces (OTLP-HTTP spans)
 *
 * Source: src/domain/models/process-env/telemetry/telemetry.ts (TracesConfig / resolveTraces),
 *         src/infrastructure/telemetry/observability-runtime.ts (the unified ManagedRuntime
 *         the OtlpTracer is teed onto), src/infrastructure/telemetry/telemetry-config.ts User
 *         Story: US-INFRASTRUCTURE-OBSERVABILITY-TRACING
 *
 * When OTEL_EXPORTER_OTLP_TRACES_ENDPOINT is set, each HTTP request becomes a ROOT
 * `http.server …` span (carrying {method, templated route, request.id}) with CHILD spans on
 * the use-case seams it touches (page/SSR render, DB query, …), PUSHed as OTLP-HTTP spans to
 * <endpoint>/v1/traces. Because OtlpLogger stamps the emitting fiber's span onto each record,
 * a log emitted INSIDE the request span auto-correlates to the trace (shared traceId). Traces
 * are default-off and gated by an EXPLICIT traces endpoint (the base OTLP endpoint alone does
 * not arm them).
 *
 * The OtlpTracer is teed onto the pre-built observability runtime, `runRequestEffect` wraps
 * each Hono handler Effect in `Effect.withSpan('http.server …')`, and the page/SSR seam opens
 * a child span.
 *
 * NOTE ON THE COLLECTOR: the spec's own fixture mounts /v1/traces, so 001–003
 * prove the EMITTER. A real backend need not mount that route — GlitchTip 6.2.2
 * answers 404 and the exporter drops the batch silently. Whether the backend
 * STORES the spans stays out of scope, but the silence does not: OBS-TRACE-005
 * points the exporter at a collector answering 404 (`respondWith`) and requires
 * the operator to be told which variable is wrong.
 *
 * OBS-TRACE-004 guards the other end. `runRequestEffect` is root-or-adopt, so a handler that
 * runs several Effect programs must still yield ONE trace.
 */

/** Loose shape of an OTLP-JSON LogRecord's correlation fields (top-level traceId). */
interface OtlpLogRecordCorrelation {
  readonly traceId?: string
  readonly body?: { readonly stringValue?: string }
}

/**
 * Full trace sampling for deterministic capture: `always_on` samples every
 * request (mirrors OBS-PERF-001's `SENTRY_TRACES_SAMPLE_RATE=1`). In production
 * the operator instead sets the ratio lever `OTEL_TRACES_SAMPLER_ARG` low — the
 * ecoconception volume control — but the E2E spec needs certainty that the one
 * request it drives is sampled.
 */
const SAMPLE_EVERYTHING = 'always_on'

/**
 * A short span-batch flush interval (ms). OtlpTracer batches spans and flushes on
 * `exportInterval` (default 5s). `OTEL_BSP_SCHEDULE_DELAY` sets that interval;
 * the specs pass a short value so a batch is exported within the wait window.
 */
const TRACES_FLUSH_MS = '500'

/** Spans batch + flush on the interval, so allow several cycles. */
const TRACES_WAIT_MS = 15_000

/** A config with a real page so the SSR render seam does substantive work (its
 * span is the child that reliably chains under the request root on `GET /`). */
const tracedPageConfig = (name: string): string =>
  JSON.stringify({
    name,
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Traced home', description: 'Tracing spec home page' },
        components: [{ type: 'text', element: 'h1', content: 'Traced home' }],
      },
    ],
  })

/**
 * A config with a table-bound form. `POST /api/forms/contact/submissions` is
 * the one anonymous, config-only route whose handler runs SEVERAL Effect
 * programs in one request (`forms.ts`: the multipart transform, the
 * inline-prefill revalidation, then the submit program), which is what
 * OBS-TRACE-004 needs to observe a multi-root trace without any auth or seeded
 * data.
 */
const formSubmitConfig = (name: string): string =>
  JSON.stringify({
    name,
    tables: [
      {
        id: 1,
        name: 'leads',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', required: true },
          { id: 2, name: 'email', type: 'email', required: true },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'contact',
        title: 'Contact Sales',
        submitTo: { table: 'leads' },
        fields: [
          { kind: 'table-field', column: 'name' },
          { kind: 'table-field', column: 'email' },
        ],
      },
    ],
  })

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-TRACING: HTTP requests become correlated OTLP traces', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-TRACE-001: an HTTP request emits a root http.server span to /v1/traces with {method, route, request.id} attributes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: a server booted with an EXPLICIT traces endpoint + full sampling
      const configPath = await createTempConfigFile(tracedPageConfig('obs-trace-root'), 'json')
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
          // WHEN: a single HTTP request is served (GET / → 200)
          await fetch(`${server.url}/`)

          // THEN: a span batch is POSTed to <base>/v1/traces carrying a ROOT
          // http.server span (no parent) labeled with the method, the TEMPLATED
          // route (`/`, never a raw URL — same discipline as the metrics `route`
          // label), and the request correlation id.
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('http.server'),
            TRACES_WAIT_MS
          )
          const { spans } = collector.parseOtlpTraces(req.body)
          const root = spans.find((s) => s.name.startsWith('http.server'))
          expect(root).toBeDefined()
          // A root span has no parent — it IS the request.
          expect(root?.parentSpanId).toBe('')
          expect(root?.attributes['method']).toBe('GET')
          expect(root?.attributes['route']).toBe('/')
          expect((root?.attributes['request.id'] ?? '').length).toBeGreaterThan(0)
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
    'OBS-TRACE-002: a child span chains to the request root (parentSpanId === root spanId)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: a server booted with traces armed + full sampling
      const configPath = await createTempConfigFile(tracedPageConfig('obs-trace-child'), 'json')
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
          // WHEN: a request that renders the home page is served (SSR render seam)
          await fetch(`${server.url}/`)

          // THEN: the trace batch carries at least one CHILD span whose
          // parentSpanId chains to the root http.server span — the page/SSR-render
          // seam nested inside the request. (DB/automation/AI child spans are the
          // same mechanism on their seams; this asserts the guaranteed one.)
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('http.server'),
            TRACES_WAIT_MS
          )
          const { spans } = collector.parseOtlpTraces(req.body)
          const root = spans.find((s) => s.name.startsWith('http.server'))
          expect(root).toBeDefined()

          const child = spans.find((s) => s.parentSpanId !== '' && s.parentSpanId === root?.spanId)
          expect(child).toBeDefined()
          // The child rides the same trace as its root.
          expect(child?.traceId).toBe(root?.traceId)
          expect((child?.name ?? '').length).toBeGreaterThan(0)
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
    'OBS-TRACE-003: a log record emitted during the request carries the root span traceId (auto log↔trace correlation)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: traces AND logs armed, at LOG_LEVEL=debug so the per-request
      // access-log line is emitted+exported (like OBS-LOG-006/007). Once request
      // logs are emitted inside the request span, OtlpLogger stamps the span's
      // traceId onto them — no extra wiring.
      const configPath = await createTempConfigFile(tracedPageConfig('obs-trace-correlate'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
            OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
            OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
            OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
            LOG_LEVEL: 'debug',
          },
        })
        try {
          // WHEN: a request is served (produces both a trace and request logs)
          await fetch(`${server.url}/`)

          // THEN(1): capture the trace and read the root span's traceId
          const traceReq = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('http.server'),
            TRACES_WAIT_MS
          )
          const root = collector
            .parseOtlpTraces(traceReq.body)
            .spans.find((s) => s.name.startsWith('http.server'))
          expect(root).toBeDefined()
          const traceId = root?.traceId ?? ''
          expect(traceId.length).toBeGreaterThan(0)

          // THEN(2): a /v1/logs record emitted during the request carries the SAME
          // traceId. Boot logs (emitted outside any span) carry no traceId, so a
          // match is exact evidence of in-span correlation.
          const logReq = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/logs',
            TRACES_WAIT_MS
          )
          const correlated = collector
            .parseOtlpLogs(logReq.body)
            .records.find((rec) => (rec as OtlpLogRecordCorrelation).traceId === traceId)
          expect(correlated).toBeDefined()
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
    'OBS-TRACE-004: a route that runs several Effect programs still produces exactly ONE root span',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: traces armed + full sampling on an app with a table-bound form.
      //
      // `POST /api/forms/:name/submissions` is the honest witness for this: its
      // handler calls `runRequestEffect` THREE times in sequence on the happy path —
      // the multipart-file transform, the inline-prefill revalidation, and the
      // submit program itself (`forms.ts` handlePostSubmission / runSubmitProgram).
      // It is also anonymous and config-only, so the spec needs no auth setup.
      const configPath = await createTempConfigFile(formSubmitConfig('obs-trace-roots'), 'json')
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
          // WHEN: exactly ONE request is served, so every captured span belongs
          // to it and the counts below are unambiguous
          const submission = await fetch(`${server.url}/api/forms/contact/submissions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Ada Lovelace', email: 'ada@example.com' }),
          })
          expect(submission.status).toBe(201)

          // THEN: one request is one trace. A root span opened by each
          // `runRequestEffect` call would send a single submission as three disconnected
          // traces, with the `db.query` child under whichever fragment happened to issue
          // it.
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('http.server'),
            TRACES_WAIT_MS
          )
          // Read across EVERY captured batch, not just the first: the exporter
          // may split one request's spans over several flushes, and counting
          // roots in one batch would then undercount and pass vacuously.
          const spans = collector.requests
            .filter((r) => r.path === '/v1/traces')
            .flatMap((r) => collector.parseOtlpTraces(r.body).spans)
          expect(spans.length).toBeGreaterThan(0)
          expect(req.path).toBe('/v1/traces')

          const roots = spans.filter((s) => s.parentSpanId === '')
          expect(roots).toHaveLength(1)

          // ...and every other span rides that one root's trace. Asserting the
          // set of distinct trace ids is size 1 catches the fragmentation even
          // if a future refactor changes which fragment wins the root.
          const traceIds = new Set(spans.map((s) => s.traceId))
          expect([...traceIds]).toHaveLength(1)
          expect([...traceIds][0]).toBe(roots[0]?.traceId)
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
    'OBS-TRACE-005: a traces endpoint that refuses the batch is reported as a WARN naming the env var',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: traces armed against a collector that answers 404 on /v1/traces —
      // precisely what GlitchTip 6.2.2 does, since it mounts no such route.
      const configPath = await createTempConfigFile(tracedPageConfig('obs-trace-404'), 'json')
      const collector = await createTelemetryCollector()
      try {
        collector.respondWith('/v1/traces', 404)

        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
            OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
            OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
          },
        })
        try {
          // WHEN: a request is served and its span batch is POSTed — and refused
          await fetch(`${server.url}/`)
          await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/traces',
            TRACES_WAIT_MS
          )
          // Give the exporter a moment to observe the non-2xx and log.
          await new Promise((r) => setTimeout(r, 2000))

          // THEN: the operator is TOLD. A silently-dropped batch is indistinguishable
          // from "no traffic yet". The warning must name the variable the operator has
          // to fix — a generic "export failed" line does not tell them which of the
          // three OTLP endpoints is wrong.
          const output = server.output()
          const warned = output
            .split('\n')
            .some(
              (line) => /warn/i.test(line) && line.includes('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT')
            )
          expect(
            warned,
            `expected a WARN line naming OTEL_EXPORTER_OTLP_TRACES_ENDPOINT; server output was:\n${output}`
          ).toBe(true)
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
  // @regression tests — SPLIT, deliberately.
  //
  // OBS-TRACE-REGRESSION covers the span gates (001–003). OBS-TRACE-REGRESSION-2
  // covers one request being one trace and a refused span batch being reported
  // (004–005). They are split so a fragmentation regression names itself rather
  // than hiding inside one 90-second workflow.
  // ==========================================================================
  test(
    'OBS-TRACE-REGRESSION: full tracing workflow (root span + attributes, child chaining, log correlation)',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // A single boot with traces + logs + debug + full sampling: one request
      // produces one /v1/traces batch (root + child) and correlated /v1/logs
      // records, so all three steps assert against one captured pair.
      const configPath = await createTempConfigFile(
        tracedPageConfig('obs-trace-regression'),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
            OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
            OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
            OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
            LOG_LEVEL: 'debug',
          },
        })
        try {
          await fetch(`${server.url}/`)

          // ACROSS EVERY BATCH, NEVER ONE — the same hazard OBS-TRACE-004 names
          // a hundred lines up. The exporter flushes on a schedule and a span is
          // queued when it ENDS, so a child that ended before a flush tick rides
          // out in an earlier batch than its parent: reading only the batch that
          // happens to carry `http.server` can find a root with none of its
          // children beside it.
          //
          // Waiting on the ROOT is what makes the accumulated set complete
          // rather than merely bigger. The request span ends LAST, the batch
          // processor drains its queue in arrival order, and every span of that
          // request is therefore already delivered by the time the root is — so
          // the two steps below still assert, instantaneously, over a set that
          // cannot grow underneath them.
          const capturedSpans = () =>
            collector.requests
              .filter((r) => r.path === '/v1/traces')
              .flatMap((r) => collector.parseOtlpTraces(r.body).spans)
          const rootIn = (captured: ReturnType<typeof capturedSpans>) =>
            captured.find((s) => s.name.startsWith('http.server'))

          await expect
            .poll(() => rootIn(capturedSpans()) !== undefined, { timeout: TRACES_WAIT_MS })
            .toBe(true)
          const spans = capturedSpans()
          const root = rootIn(spans)

          await test.step('OBS-TRACE-001: root http.server span with {method, route, request.id}', async () => {
            expect(root).toBeDefined()
            expect(root?.parentSpanId).toBe('')
            expect(root?.attributes['method']).toBe('GET')
            expect(root?.attributes['route']).toBe('/')
            expect((root?.attributes['request.id'] ?? '').length).toBeGreaterThan(0)
          })

          await test.step('OBS-TRACE-002: a child span chains to the request root', async () => {
            const child = spans.find(
              (s) => s.parentSpanId !== '' && s.parentSpanId === root?.spanId
            )
            expect(child).toBeDefined()
            expect(child?.traceId).toBe(root?.traceId)
          })

          await test.step('OBS-TRACE-003: a log record carries the root span traceId', async () => {
            // The logs pipeline batches on its OWN schedule, independent of the traces
            // one, so the correlated record is not required to be in the first `/v1/logs`
            // body to arrive — so every body is read. A correlated record must appear, and
            // this fails if none ever does.
            await expect
              .poll(
                () =>
                  collector.requests
                    .filter((r) => r.path === '/v1/logs')
                    .flatMap((r) => collector.parseOtlpLogs(r.body).records)
                    .some(
                      (rec) => (rec as OtlpLogRecordCorrelation).traceId === (root?.traceId ?? '')
                    ),
                { timeout: TRACES_WAIT_MS }
              )
              .toBe(true)
          })
        } finally {
          await server.stop()
        }
      } finally {
        await collector.close()
        await cleanupTempConfigFile(configPath)
      }

      {
        const { formConfigPath, formCollector } =
          await test.step('OBS-TRACE-REGRESSION-2: one request is one trace, and a refused batch is reported', async () => {
            // ----------------------------------------------------------------------
            // Scenario A: a multi-Effect route on an accepting collector — one
            // submission must yield exactly one root and one trace id.
            // ----------------------------------------------------------------------
            const formConfigPath = await createTempConfigFile(
              formSubmitConfig('obs-trace-regression2-form'),
              'json'
            )
            const formCollector = await createTelemetryCollector()
            return { formConfigPath, formCollector }
          })

        try {
          const server = await startTelemetryServer(formConfigPath, {
            env: {
              OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: formCollector.url,
              OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
              OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
            },
          })
          try {
            await test.step('OBS-TRACE-004: a multi-Effect route yields exactly one root span', async () => {
              const submission = await fetch(`${server.url}/api/forms/contact/submissions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name: 'Ada Lovelace', email: 'ada@example.com' }),
              })
              expect(submission.status).toBe(201)

              await formCollector.waitForRequest(
                (r) => r.path === '/v1/traces' && r.body.includes('http.server'),
                TRACES_WAIT_MS
              )
              const spans = formCollector.requests
                .filter((r) => r.path === '/v1/traces')
                .flatMap((r) => formCollector.parseOtlpTraces(r.body).spans)
              expect(spans.length).toBeGreaterThan(0)
              expect(spans.filter((s) => s.parentSpanId === '')).toHaveLength(1)
              expect([...new Set(spans.map((s) => s.traceId))]).toHaveLength(1)
            })
          } finally {
            await server.stop()
          }
        } finally {
          await formCollector.close()
          await cleanupTempConfigFile(formConfigPath)
        }

        // ----------------------------------------------------------------------
        // Scenario B: a collector that refuses /v1/traces with 404 (GlitchTip
        // 6.2.2's real behaviour) — the drop must not be silent.
        // ----------------------------------------------------------------------
        const pageConfigPath = await createTempConfigFile(
          tracedPageConfig('obs-trace-regression2-404'),
          'json'
        )
        const refusingCollector = await createTelemetryCollector()
        try {
          refusingCollector.respondWith('/v1/traces', 404)
          const server = await startTelemetryServer(pageConfigPath, {
            env: {
              OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: refusingCollector.url,
              OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
              OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
            },
          })
          try {
            await test.step('OBS-TRACE-005: a refused span batch is warned about by env-var name', async () => {
              await fetch(`${server.url}/`)
              await refusingCollector.waitForRequest((r) => r.path === '/v1/traces', TRACES_WAIT_MS)
              await new Promise((r) => setTimeout(r, 2000))
              const output = server.output()
              expect(
                output
                  .split('\n')
                  .some(
                    (line) =>
                      /warn/i.test(line) && line.includes('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT')
                  ),
                `expected a WARN line naming OTEL_EXPORTER_OTLP_TRACES_ENDPOINT; server output was:\n${output}`
              ).toBe(true)
            })
          } finally {
            await server.stop()
          }
        } finally {
          await refusingCollector.close()
          await cleanupTempConfigFile(pageConfigPath)
        }
      }
    }
  )
})
