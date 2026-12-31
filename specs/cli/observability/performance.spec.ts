/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { createTelemetryCollector, startTelemetryServer } from '@/specs/fixtures/telemetry'

/**
 * E2E Tests for Observability Export — Performance Transactions
 *
 * Source: src/domain/models/process-env/telemetry/telemetry.ts (isPerformanceEnabled),
 *         src/infrastructure/telemetry/sentry-envelope.ts (buildTransactionEnvelope),
 *         the Hono timing middleware in server assembly
 * User Story: US-INFRASTRUCTURE-OBSERVABILITY-PERFORMANCE
 *
 * When SENTRY_DSN is set and SENTRY_TRACES_SAMPLE_RATE is in (0,1], sampled HTTP
 * requests emit Sentry transaction envelopes (op http.server); static-asset
 * paths are excluded, and an unset/0 rate emits nothing.
 *
 * OBS-PERF-005..009 cover what makes a transaction useful: its spans[], its tags, its
 * measurements and an honest status, so a 500 is never filed as a success and an
 * operator sees where a slow request spent its time.
 *
 * TRANSACTION NAMES ARE TEMPLATED, NOT CONCRETE (OBS-PERF-010).
 *
 * A transaction is named `METHOD <templated route>` — `POST
 * /api/forms/:name/submissions`, never `POST /api/forms/contact/submissions`.
 * The name is a GROUPING KEY: GlitchTip aggregates p50/p95/throughput per
 * distinct name, so a name carrying a record id, a slug or a form name mints a
 * new group per value and the aggregate it was supposed to produce never
 * exists. Concrete naming does not merely add noise — it destroys the only
 * thing the transaction stream is for.
 *
 * This is the same cardinality discipline already required of the `route` span
 * attribute (OBS-TRACE-001) and the `route` metric label (OBS-METRIC-001/002). All
 * three signals group a request the same way and can be read side by side.
 *
 * The trade is real and accepted: the concrete path is no longer recoverable from the
 * transaction NAME. It stays available where high cardinality belongs — the
 * request-scoped log record (`request.id`, OBS-LOG-007) and the span/tag payload —
 * which is where an operator drilling into one slow request looks anyway. Do not use
 * the concrete name to make a single request easier to find; that breaks every
 * aggregate.
 *
 * WHAT THE RECEIVER ACCEPTS (GlitchTip 6.2.2's ingest contract):
 *
 *   SpanSchema is FLAT — {span_id, op, description, start_timestamp, timestamp,
 *   status, data}. There is no parent_span_id and no trace_id on a span, so the
 *   tree is not reconstructible receiver-side; `spans[]` is a flat list of what
 *   the request did. TransactionEventSchema additionally declares `tags` and
 *   `measurements`. Server-side: span_id is truncated to 32 chars, op to 255,
 *   at most 1000 spans per transaction, and duration is `timestamp -
 *   start_timestamp` (0.0 when either is missing).
 *
 *   Every schema here is a LaxIngestSchema with no `extra=` setting, so
 *   pydantic's default `ignore` applies: an unknown key is silently DROPPED,
 *   never rejected. A 2xx from GlitchTip is therefore NOT evidence that
 *   anything was stored — which is why these specs assert the envelope body
 *   against the local collector fixture and never against a real backend.
 */

/**
 * Loose shape of ONE entry of a transaction's `spans[]`, mirroring GlitchTip's
 * flat SpanSchema. Deliberately has no `parent_span_id` / `trace_id`: the
 * receiver declares neither, so a span carrying them would have those keys
 * silently dropped at ingest and the spec would be asserting a fiction.
 */
interface SentrySpan {
  readonly span_id?: string
  readonly op?: string
  readonly description?: string
  readonly start_timestamp?: number | string
  readonly timestamp?: number | string
  readonly status?: string
}

/** Loose shape of a Sentry transaction event payload. */
interface SentryTransaction {
  readonly type?: string
  readonly transaction?: string
  readonly start_timestamp?: number | string
  readonly timestamp?: number | string
  readonly contexts?: {
    readonly trace?: {
      readonly op?: string
      readonly trace_id?: string
      readonly span_id?: string
      readonly status?: string
    }
  }
  /** Flat list of the spans the request opened (GlitchTip: `list | None`). */
  readonly spans?: readonly SentrySpan[]
  /** Filterable key/value pairs (GlitchTip: KeyValueFormat). */
  readonly tags?: Readonly<Record<string, string>>
  /** Numeric per-transaction measurements (GlitchTip: free-form JsonValue). */
  readonly measurements?: Readonly<Record<string, { readonly value?: number }>>
}

const ENVELOPE_PATH = '/api/1/envelope/'
const TRANSACTION_MARKER = '"type":"transaction"'

/**
 * A config with a real page, so `GET /` exercises the SSR render seam — the
 * one child span guaranteed to exist on every page request (`page.render`, from
 * `page-render-pipeline.ts`). OBS-PERF-005 reads it out of `spans[]`.
 */
const renderedPageConfig = (name: string): string =>
  JSON.stringify({
    name,
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Perf home', description: 'Performance spec home page' },
        components: [{ type: 'text', element: 'h1', content: 'Perf home' }],
      },
    ],
  })

/**
 * A config with a table-bound form. An anonymous submission (201) writes the
 * bound record AND the ledger row, so the request issues a NON-ZERO number of
 * SQL statements — which is what makes OBS-PERF-008's count comparison
 * discriminating rather than a match of two zeros. (`GET /` and `GET
 * /api/health` issue none.)
 */
const formCaptureConfig = (name: string): string =>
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

/**
 * A config with TWO table-bound forms, so two DIFFERENT concrete paths
 * (`/api/forms/contact/submissions` and `/api/forms/support/submissions`) are
 * served by the SAME registered route (`/api/forms/:name/submissions`).
 *
 * This is the only shape that can tell templated naming from concrete naming:
 * a single request proves nothing, because one request produces one name under
 * either scheme. OBS-PERF-010 needs two.
 */
const twoFormConfig = (name: string): string =>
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
      {
        id: 2,
        name: 'support',
        title: 'Contact Support',
        submitTo: { table: 'leads' },
        fields: [
          { kind: 'table-field', column: 'name' },
          { kind: 'table-field', column: 'email' },
        ],
      },
    ],
  })

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-PERFORMANCE: Sampled HTTP performance transactions', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-PERF-001: with sample rate 1 a request emits a Sentry transaction envelope',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with SENTRY_DSN and SENTRY_TRACES_SAMPLE_RATE=1
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-perf-emit' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        try {
          // WHEN: A (non-asset) request is made
          await fetch(`${server.url}/robots.txt`)

          // THEN: A transaction envelope is POSTed to the DSN envelope endpoint.
          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' && r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
          )
          const txItem = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'transaction')
          expect(txItem).toBeDefined()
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
    'OBS-PERF-002: the transaction carries a METHOD templated-route name, timestamps, and an http.server trace',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with performance sampling at rate 1
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-perf-payload' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        try {
          // WHEN: A request is made
          await fetch(`${server.url}/robots.txt`)

          // THEN: The transaction event names the route, has start/end timestamps,
          // and a trace context with op http.server.
          const req = await collector.waitForRequest(
            (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
          )
          const txItem = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'transaction')
          const tx = txItem?.payload as SentryTransaction

          expect(tx.type).toBe('transaction')
          expect(tx.transaction).toMatch(/^GET \//)
          expect(tx.start_timestamp).toBeDefined()
          expect(tx.timestamp).toBeDefined()
          expect(tx.contexts?.trace?.op).toBe('http.server')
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
    'OBS-PERF-003: with the sample rate unset, no transaction is emitted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with SENTRY_DSN but NO SENTRY_TRACES_SAMPLE_RATE
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-perf-off' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn() },
        })
        try {
          // WHEN: A request is made (which would be sampled if performance were on)
          await fetch(`${server.url}/robots.txt`)
          await new Promise((r) => setTimeout(r, 750))

          // THEN: No transaction envelope is emitted (the rate gate is off).
          const transactions = collector.requests.filter(
            (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
          )
          expect(transactions).toHaveLength(0)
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
    'OBS-PERF-004: static-asset requests are excluded from sampling even at rate 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with performance sampling at rate 1
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-perf-static' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        try {
          // WHEN: Only a static-asset path is requested
          const assetResponse = await fetch(`${server.url}/assets/output.css`)
          expect(assetResponse.status).toBe(200)
          await new Promise((r) => setTimeout(r, 750))

          // THEN: No transaction envelope is emitted for the static asset.
          const transactions = collector.requests.filter(
            (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
          )
          expect(transactions).toHaveLength(0)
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
    'OBS-PERF-005: with traces UNSET, the transaction still carries the request span tree in spans[]',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: performance armed under the Sentry gate ALONE — SENTRY_DSN +
      // SENTRY_TRACES_SAMPLE_RATE=1 with OTEL_EXPORTER_OTLP_TRACES_ENDPOINT
      // deliberately UNSET. This is a common configuration: the OTLP trace pipeline
      // is disarmed, so if span collection depended on it the backend would receive
      // transactions with no spans.
      //
      // Spans nonetheless EXIST in memory here: `Tracer.Tracer` is a
      // Context.Reference with a native-tracer default, so `Effect.withSpan`
      // is not a no-op when OTLP is off. This asserts they reach the envelope.
      const configPath = await createTempConfigFile(renderedPageConfig('obs-perf-spans'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        try {
          // WHEN: a page request is served (the SSR seam opens a `page.render`
          // child span under the request root)
          const response = await fetch(`${server.url}/`)
          expect(response.status).toBe(200)

          // THEN: the transaction's `spans[]` is non-empty and carries the
          // render seam, in GlitchTip's FLAT SpanSchema shape — {span_id, op,
          // start_timestamp, timestamp}. GlitchTip ignores unknown keys
          // silently (pydantic default), so only the declared fields count.
          const req = await collector.waitForRequest(
            (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
          )
          const tx = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'transaction')?.payload as SentryTransaction

          expect(tx.spans ?? []).not.toHaveLength(0)

          const render = (tx.spans ?? []).find((s) => s.op === 'page.render')
          expect(render).toBeDefined()
          // A 16-hex span id — the Sentry/OTLP span-id width. GlitchTip
          // truncates at 32 chars server-side, so an over-wide id would be
          // silently mangled rather than rejected.
          expect(render?.span_id ?? '').toMatch(/^[0-9a-f]{16}$/)
          expect(Number(render?.start_timestamp)).toBeLessThan(Number(render?.timestamp))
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
    'OBS-PERF-006: the transaction trace context and the OTLP root span share one trace_id and span_id',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: BOTH pipelines armed at full sampling on one server — the Sentry
      // performance gate and the OTLP traces endpoint.
      const configPath = await createTempConfigFile(renderedPageConfig('obs-perf-identity'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            SENTRY_DSN: collector.dsn(),
            SENTRY_TRACES_SAMPLE_RATE: '1',
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
            OTEL_TRACES_SAMPLER: 'always_on',
            OTEL_BSP_SCHEDULE_DELAY: '500',
          },
        })
        try {
          // WHEN: exactly ONE request is served, so the transaction and the span
          // batch describe the same request with no ambiguity
          const response = await fetch(`${server.url}/`)
          expect(response.status).toBe(200)

          // THEN: the two pipelines report ONE identity for that request. The
          // transaction's contexts.trace ids string-equal the OTLP root span's. Ids
          // minted independently of the span the request ran in would leave a
          // transaction that can never be joined to its trace.
          const txReq = await collector.waitForRequest(
            (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
          )
          const tx = collector
            .parseEnvelope(txReq.body)
            .items.find((i) => i.itemHeader.type === 'transaction')?.payload as SentryTransaction

          const traceReq = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('http.server'),
            15_000
          )
          const root = collector
            .parseOtlpTraces(traceReq.body)
            .spans.find((s) => s.name.startsWith('http.server') && s.parentSpanId === '')
          expect(root).toBeDefined()

          expect(tx.contexts?.trace?.trace_id).toBe(root?.traceId)
          expect(tx.contexts?.trace?.span_id).toBe(root?.spanId)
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
    'OBS-PERF-007: a request that 500s reports internal_error and an http.status_code tag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: performance armed at rate 1
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-perf-status' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        try {
          // WHEN: a request that fails is served (`/test/error` throws outside
          // production, and Hono's error handler turns it into a real 500 —
          // the timing middleware still completes and still reports)
          const errorResponse = await fetch(`${server.url}/test/error`)
          expect(errorResponse.status).toBe(500)

          // THEN: the transaction says the request FAILED. A failure filed as a success
          // would hide the one number an operator uses to find a broken route.
          const req = await collector.waitForRequest(
            (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
          )
          const tx = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'transaction')?.payload as SentryTransaction

          expect(tx.transaction).toBe('GET /test/error')
          expect(tx.contexts?.trace?.status).toBe('internal_error')
          // `tags` is declared on GlitchTip's TransactionEventSchema
          // (KeyValueFormat), so the status code survives ingest and stays
          // filterable.
          expect(tx.tags?.['http.status_code']).toBe('500')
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
    'OBS-PERF-008: the transaction reports the same DB-query count as the X-Sovrium-Db-Queries header',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: performance armed at rate 1 AND the DB query-count header turned
      // on, so the SAME request exposes its query count through an INDEPENDENT
      // channel. Asserting the transaction against a literal would only restate
      // whatever the implementation chose to send; asserting it against the
      // header cross-validates two separately-derived numbers.
      const configPath = await createTempConfigFile(formCaptureConfig('obs-perf-dbcount'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            SENTRY_DSN: collector.dsn(),
            SENTRY_TRACES_SAMPLE_RATE: '1',
            SOVRIUM_DB_QUERY_HEADER: 'on',
          },
        })
        try {
          // WHEN: a request that genuinely hits the database is served (a form
          // submission writes the bound record AND the ledger row)
          const submission = await fetch(`${server.url}/api/forms/contact/submissions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Ada Lovelace', email: 'ada@example.com' }),
          })
          expect(submission.status).toBe(201)

          const headerCount = Number(submission.headers.get('x-sovrium-db-queries'))
          // POSITIVE CONTROL: without this the whole assertion could be
          // satisfied by two zeros, and a transaction that reported a hardcoded
          // 0 would pass. The route must actually issue queries for the
          // equality below to mean anything.
          expect(headerCount).toBeGreaterThan(0)

          // THEN: the transaction carries the same count as a measurement.
          // `measurements` is declared on GlitchTip's TransactionEventSchema,
          // so the number survives ingest and is readable per transaction.
          const req = await collector.waitForRequest(
            (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
          )
          const tx = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'transaction')?.payload as SentryTransaction

          // The transaction is named with the TEMPLATED route, not the concrete
          // path — `/api/forms/:name/submissions`, never `/api/forms/contact/…`.
          // See OBS-PERF-010 for the cardinality property this buys.
          expect(tx.transaction).toBe('POST /api/forms/:name/submissions')
          expect(tx.measurements?.['db.queries']?.value).toBe(headerCount)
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
    'OBS-PERF-009: a request served outside Effect still emits a complete transaction with no spans',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: performance armed at rate 1
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-perf-fallback' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        try {
          // WHEN: `GET /robots.txt` is served — a route that runs NO Effect program at
          // all, so the per-request span bucket stays empty. Not `/api/health`, the
          // other Effect-less route: it is excluded from sampling (OBS-PERF-011).
          const health = await fetch(`${server.url}/robots.txt`)
          expect(health.status).toBe(200)

          // THEN: the transaction is still complete — the span-collection work
          // must not make the Effect-less path emit a degraded transaction, and
          // must not invent spans that never ran.
          const req = await collector.waitForRequest(
            (r) =>
              r.path === ENVELOPE_PATH &&
              r.body.includes(TRANSACTION_MARKER) &&
              r.body.includes('/robots.txt')
          )
          const tx = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'transaction')?.payload as SentryTransaction

          expect(tx.transaction).toBe('GET /robots.txt')
          expect(Number(tx.start_timestamp)).toBeGreaterThan(0)
          expect(Number(tx.timestamp)).toBeGreaterThanOrEqual(Number(tx.start_timestamp))
          // A 200 is a successful request, reported as such — and tagged with the code,
          // the same way OBS-PERF-007 requires on the failure path. The tag is what
          // makes this assertion discriminating: the empty-spans clause below could not
          // catch a regression in the fallback path on its own.
          expect(tx.contexts?.trace?.status).toBe('ok')
          expect(tx.tags?.['http.status_code']).toBe('200')
          // No Effect ran, so there is nothing to report — an ABSENT or EMPTY
          // spans[] both satisfy GlitchTip's `spans: list | None`.
          expect(tx.spans ?? []).toHaveLength(0)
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
    'OBS-PERF-010: two requests to the same route with different path params share one transaction name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: performance armed at rate 1, on a config with TWO forms bound to
      // the SAME registered route `/api/forms/:name/submissions`.
      const configPath = await createTempConfigFile(twoFormConfig('obs-perf-cardinality'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        try {
          // WHEN: two submissions are served on two DIFFERENT concrete paths
          for (const form of ['contact', 'support']) {
            const submission = await fetch(`${server.url}/api/forms/${form}/submissions`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ name: 'Ada Lovelace', email: `ada+${form}@example.com` }),
            })
            // POSITIVE CONTROL: both paths must actually be served. Without
            // this, a 404 on either one would leave a single transaction — and
            // a one-element set trivially satisfies the size-1 assertion below
            // under the CONCRETE naming this spec exists to reject.
            expect(submission.status).toBe(201)
          }

          // THEN: both requests produce ONE transaction name — the templated
          // route — so the group count is bounded by the route table rather
          // than by the number of distinct form names ever submitted.
          // Every transaction name captured so far that belongs to the forms
          // route family. Recomputed on each poll because the two envelopes
          // arrive independently.
          const formNames = (): readonly string[] =>
            collector.requests
              .filter((r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER))
              .map(
                (r) =>
                  (
                    collector
                      .parseEnvelope(r.body)
                      .items.find((i) => i.itemHeader.type === 'transaction')
                      ?.payload as SentryTransaction
                  )?.transaction
              )
              .filter((n): n is string => typeof n === 'string' && n.includes('/api/forms/'))

          await collector.waitForRequest(() => formNames().length >= 2, 20_000)

          // Both transactions were captured (the wait above guarantees it), and
          // they collapse to a single name.
          const names = formNames()
          expect(names.length).toBeGreaterThanOrEqual(2)
          expect(new Set(names)).toEqual(new Set(['POST /api/forms/:name/submissions']))
          // And the concrete form names never reach the transaction name — the clause
          // that fails loudly if the name is the raw path.
          expect(names.some((n) => n.includes('contact') || n.includes('support'))).toBe(false)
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
    'OBS-PERF-011: GET and HEAD /api/health emit no transaction, while the next request still emits its own',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: performance armed at rate 1, so every sampled request emits
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-perf-health-probe' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        try {
          // WHEN: a load balancer probes the health route the three ways it
          // does — GET, HEAD, and the readiness probe `?probe=db` —
          // and then one real request is served
          expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
          expect((await fetch(`${server.url}/api/health`, { method: 'HEAD' })).status).toBe(200)
          expect((await fetch(`${server.url}/api/health?probe=db`)).status).toBe(200)
          expect((await fetch(`${server.url}/robots.txt`)).status).toBe(200)

          // THEN: the real request's transaction arrives — the positive
          // control proving the pipeline is armed and delivering
          await collector.waitForRequest(
            (r) =>
              r.path === ENVELOPE_PATH &&
              r.body.includes(TRANSACTION_MARKER) &&
              r.body.includes('GET /robots.txt')
          )
          // Transactions are sent in request order, fire-and-forget; leave the
          // probes' would-be envelopes a moment to land before judging them.
          await new Promise((r) => setTimeout(r, 750))

          // AND: none of the three probes produced a transaction
          const names = collector.requests
            .filter((r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER))
            .flatMap((r) => collector.parseEnvelope(r.body).items)
            .filter((item) => item.itemHeader.type === 'transaction')
            .map((item) => (item.payload as SentryTransaction).transaction)
          expect(names).toContain('GET /robots.txt')
          expect(names.filter((name) => name?.includes('/api/health'))).toEqual([])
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
  // OBS-PERF-REGRESSION covers the sampling gates (001–004).
  // OBS-PERF-REGRESSION-2 covers the payload gates (005–009). They are split so
  // a payload regression names itself rather than hiding inside one 90-second
  // workflow.
  //
  // OBS-PERF-REGRESSION-3 covers the templated-name gate (010).
  // ==========================================================================
  test(
    'OBS-PERF-REGRESSION: full performance workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // ----------------------------------------------------------------------
      // Scenario A: rate 1 — transaction emitted for an API route, excluded for
      // a static asset.
      // ----------------------------------------------------------------------
      const onConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-perf-regression-on' }),
        'json'
      )
      const onCollector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(onConfigPath, {
          env: { SENTRY_DSN: onCollector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        try {
          await fetch(`${server.url}/robots.txt`)
          const req = await onCollector.waitForRequest(
            (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
          )
          const tx = onCollector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'transaction')?.payload as SentryTransaction

          await test.step('OBS-PERF-001: transaction envelope emitted at rate 1', async () => {
            expect(req.path).toBe(ENVELOPE_PATH)
            expect(req.body).toContain(TRANSACTION_MARKER)
          })

          await test.step('OBS-PERF-002: transaction name, timestamps, http.server trace', async () => {
            expect(tx.type).toBe('transaction')
            expect(tx.transaction).toMatch(/^GET \//)
            expect(tx.start_timestamp).toBeDefined()
            expect(tx.timestamp).toBeDefined()
            expect(tx.contexts?.trace?.op).toBe('http.server')
          })

          await test.step('OBS-PERF-004: static-asset request excluded from sampling', async () => {
            const before = onCollector.requests.length
            const assetResponse = await fetch(`${server.url}/assets/output.css`)
            expect(assetResponse.status).toBe(200)
            await new Promise((r) => setTimeout(r, 750))
            const assetTransactions = onCollector.requests
              .slice(before)
              .filter((r) => r.body.includes(TRANSACTION_MARKER))
            expect(assetTransactions).toHaveLength(0)
          })

          await test.step('OBS-PERF-011: GET and HEAD /api/health emit no transaction, while the next request still emits its own', async () => {
            const before = onCollector.requests.length
            expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
            expect((await fetch(`${server.url}/api/health`, { method: 'HEAD' })).status).toBe(200)
            expect((await fetch(`${server.url}/api/health?probe=db`)).status).toBe(200)
            expect((await fetch(`${server.url}/robots.txt`)).status).toBe(200)
            await onCollector.waitForRequest(
              (r) =>
                onCollector.requests.indexOf(r) >= before &&
                r.path === ENVELOPE_PATH &&
                r.body.includes(TRANSACTION_MARKER) &&
                r.body.includes('GET /robots.txt')
            )
            await new Promise((r) => setTimeout(r, 750))
            const names = onCollector.requests
              .slice(before)
              .filter((r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER))
              .flatMap((r) => onCollector.parseEnvelope(r.body).items)
              .filter((item) => item.itemHeader.type === 'transaction')
              .map((item) => (item.payload as SentryTransaction).transaction)
            expect(names).toContain('GET /robots.txt')
            expect(names.filter((name) => name?.includes('/api/health'))).toEqual([])
          })
        } finally {
          await server.stop()
        }
      } finally {
        await onCollector.close()
        await cleanupTempConfigFile(onConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario B: rate unset — nothing emitted.
      // ----------------------------------------------------------------------
      const offConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-perf-regression-off' }),
        'json'
      )
      const offCollector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(offConfigPath, {
          env: { SENTRY_DSN: offCollector.dsn() },
        })
        try {
          await fetch(`${server.url}/robots.txt`)
          await new Promise((r) => setTimeout(r, 750))

          await test.step('OBS-PERF-003: no transaction when the sample rate is unset', async () => {
            const transactions = offCollector.requests.filter(
              (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
            )
            expect(transactions).toHaveLength(0)
          })
        } finally {
          await server.stop()
        }
      } finally {
        await offCollector.close()
        await cleanupTempConfigFile(offConfigPath)
      }

      {
        const { pageConfigPath, pageCollector } =
          await test.step('OBS-PERF-REGRESSION-2: full transaction-payload workflow (spans, identity, status, db count, fallback)', async () => {
            // ----------------------------------------------------------------------
            // Scenario A: both pipelines armed on a page-rendering app — one request
            // yields the transaction (with spans[]) AND the OTLP batch, so the span
            // tree and the shared identity are read off one captured pair.
            // ----------------------------------------------------------------------
            const pageConfigPath = await createTempConfigFile(
              renderedPageConfig('obs-perf-regression2-page'),
              'json'
            )
            const pageCollector = await createTelemetryCollector()
            return { pageConfigPath, pageCollector }
          })

        try {
          const server = await startTelemetryServer(pageConfigPath, {
            env: {
              SENTRY_DSN: pageCollector.dsn(),
              SENTRY_TRACES_SAMPLE_RATE: '1',
              OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: pageCollector.url,
              OTEL_TRACES_SAMPLER: 'always_on',
              OTEL_BSP_SCHEDULE_DELAY: '500',
            },
          })
          try {
            expect((await fetch(`${server.url}/`)).status).toBe(200)

            const txReq = await pageCollector.waitForRequest(
              (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
            )
            const tx = pageCollector
              .parseEnvelope(txReq.body)
              .items.find((i) => i.itemHeader.type === 'transaction')?.payload as SentryTransaction

            await test.step('OBS-PERF-005: the transaction carries the request span tree', async () => {
              expect(tx.spans ?? []).not.toHaveLength(0)
              const render = (tx.spans ?? []).find((sp) => sp.op === 'page.render')
              expect(render).toBeDefined()
              expect(render?.span_id ?? '').toMatch(/^[0-9a-f]{16}$/)
              expect(Number(render?.start_timestamp)).toBeLessThan(Number(render?.timestamp))
            })

            await test.step('OBS-PERF-006: transaction and OTLP root span share one identity', async () => {
              const traceReq = await pageCollector.waitForRequest(
                (r) => r.path === '/v1/traces' && r.body.includes('http.server'),
                15_000
              )
              const root = pageCollector
                .parseOtlpTraces(traceReq.body)
                .spans.find((sp) => sp.name.startsWith('http.server') && sp.parentSpanId === '')
              expect(root).toBeDefined()
              expect(tx.contexts?.trace?.trace_id).toBe(root?.traceId)
              expect(tx.contexts?.trace?.span_id).toBe(root?.spanId)
            })

            await test.step('OBS-PERF-007: a 500 reports internal_error + status-code tag', async () => {
              expect((await fetch(`${server.url}/test/error`)).status).toBe(500)
              const errReq = await pageCollector.waitForRequest(
                (r) =>
                  r.path === ENVELOPE_PATH &&
                  r.body.includes(TRANSACTION_MARKER) &&
                  r.body.includes('/test/error')
              )
              const errTx = pageCollector
                .parseEnvelope(errReq.body)
                .items.find((i) => i.itemHeader.type === 'transaction')
                ?.payload as SentryTransaction
              expect(errTx.contexts?.trace?.status).toBe('internal_error')
              expect(errTx.tags?.['http.status_code']).toBe('500')
            })

            await test.step('OBS-PERF-009: an Effect-less route emits a complete, span-free transaction', async () => {
              expect((await fetch(`${server.url}/robots.txt`)).status).toBe(200)
              const healthReq = await pageCollector.waitForRequest(
                (r) =>
                  r.path === ENVELOPE_PATH &&
                  r.body.includes(TRANSACTION_MARKER) &&
                  r.body.includes('/robots.txt')
              )
              const healthTx = pageCollector
                .parseEnvelope(healthReq.body)
                .items.find((i) => i.itemHeader.type === 'transaction')
                ?.payload as SentryTransaction
              expect(Number(healthTx.start_timestamp)).toBeGreaterThan(0)
              expect(Number(healthTx.timestamp)).toBeGreaterThanOrEqual(
                Number(healthTx.start_timestamp)
              )
              expect(healthTx.contexts?.trace?.status).toBe('ok')
              expect(healthTx.tags?.['http.status_code']).toBe('200')
              expect(healthTx.spans ?? []).toHaveLength(0)
            })
          } finally {
            await server.stop()
          }
        } finally {
          await pageCollector.close()
          await cleanupTempConfigFile(pageConfigPath)
        }

        // ----------------------------------------------------------------------
        // Scenario B: a DB-touching request with the query-count header on, so the
        // transaction's count can be cross-validated against an independently
        // observable number.
        // ----------------------------------------------------------------------
        const formConfigPath = await createTempConfigFile(
          formCaptureConfig('obs-perf-regression2-form'),
          'json'
        )
        const formCollector = await createTelemetryCollector()
        try {
          const server = await startTelemetryServer(formConfigPath, {
            env: {
              SENTRY_DSN: formCollector.dsn(),
              SENTRY_TRACES_SAMPLE_RATE: '1',
              SOVRIUM_DB_QUERY_HEADER: 'on',
            },
          })
          try {
            await test.step('OBS-PERF-008: the transaction db count matches the response header', async () => {
              const submission = await fetch(`${server.url}/api/forms/contact/submissions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name: 'Ada Lovelace', email: 'ada@example.com' }),
              })
              expect(submission.status).toBe(201)
              const headerCount = Number(submission.headers.get('x-sovrium-db-queries'))
              expect(headerCount).toBeGreaterThan(0)

              const req = await formCollector.waitForRequest(
                (r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER)
              )
              const tx = formCollector
                .parseEnvelope(req.body)
                .items.find((i) => i.itemHeader.type === 'transaction')
                ?.payload as SentryTransaction
              expect(tx.measurements?.['db.queries']?.value).toBe(headerCount)
            })
          } finally {
            await server.stop()
          }
        } finally {
          await formCollector.close()
          await cleanupTempConfigFile(formConfigPath)
        }
      }

      {
        const { configPath, collector } =
          await test.step('OBS-PERF-REGRESSION-3: full templated-transaction-name workflow', async () => {
            const configPath = await createTempConfigFile(
              twoFormConfig('obs-perf-regression-names'),
              'json'
            )
            const collector = await createTelemetryCollector()
            return { configPath, collector }
          })

        try {
          const server = await startTelemetryServer(configPath, {
            env: { SENTRY_DSN: collector.dsn(), SENTRY_TRACES_SAMPLE_RATE: '1' },
          })
          try {
            await test.step('OBS-PERF-010: two path params collapse to one transaction name', async () => {
              for (const form of ['contact', 'support']) {
                const submission = await fetch(`${server.url}/api/forms/${form}/submissions`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ name: 'Ada Lovelace', email: `ada+${form}@example.com` }),
                })
                expect(submission.status).toBe(201)
              }

              const formNames = (): readonly string[] =>
                collector.requests
                  .filter((r) => r.path === ENVELOPE_PATH && r.body.includes(TRANSACTION_MARKER))
                  .map(
                    (r) =>
                      (
                        collector
                          .parseEnvelope(r.body)
                          .items.find((i) => i.itemHeader.type === 'transaction')
                          ?.payload as SentryTransaction
                      )?.transaction
                  )
                  .filter((n): n is string => typeof n === 'string' && n.includes('/api/forms/'))

              await collector.waitForRequest(() => formNames().length >= 2, 20_000)

              const names = formNames()
              expect(names.length).toBeGreaterThanOrEqual(2)
              expect(new Set(names)).toEqual(new Set(['POST /api/forms/:name/submissions']))
              expect(names.some((n) => n.includes('contact') || n.includes('support'))).toBe(false)
            })
          } finally {
            await server.stop()
          }
        } finally {
          await collector.close()
          await cleanupTempConfigFile(configPath)
        }
      }
    }
  )
})
