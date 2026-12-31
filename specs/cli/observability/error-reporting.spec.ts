/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { createTelemetryCollector, startTelemetryServer } from '@/specs/fixtures/telemetry'
import { holdTable } from '@/specs/helpers/held-table'

/**
 * E2E Tests for Observability Export — Error Reporting
 *
 * Source: src/domain/models/process-env/telemetry/sentry-dsn.ts,
 *         src/infrastructure/telemetry/sentry-envelope.ts,
 *         src/infrastructure/telemetry/error-reporter.ts,
 *         src/infrastructure/server/server.ts (.onError boundary)
 * User Story: US-INFRASTRUCTURE-OBSERVABILITY-ERROR-REPORTING
 *
 * When SENTRY_DSN is set, unhandled server errors are POSTed as Sentry-protocol
 * envelopes to the DSN endpoint, carrying release/environment metadata, parsed
 * stack frames, and a header-scrubbed request context — fire-and-forget, so the
 * observed request is never blocked or broken. Deterministic trigger: the
 * existing non-production `/test/error` route.
 *
 * OBS-ERROR-006/007 cover the RECURRING-ERROR-SINGLETON case. `hono/timeout` raises a MODULE-LEVEL singleton
 * (`defaultTimeoutException`, constructed once at import time), so:
 *   - the reporter's identity guard (`isDuplicateObject`, a `WeakSet` keyed on object identity)
 *     must let it go again: a mark kept for the ENTIRE process lifetime would silently drop every
 *     later timeout; and
 *   - its `.stack` is frozen at IMPORT time, so the frames must be taken from the request that
 *     timed out rather than from the CLI's boot import graph. Their deterministic trigger is a
 *     write to a table the spec holds, behind a short `API_TIMEOUT_MS` (see `STOCK_CONFIG` below),
 *     not `/test/error` — `/test/error` throws a FRESH `Error` per request and therefore cannot
 *     exhibit either failure mode.
 */

/** One parsed V8 stack frame as serialized into a Sentry event. */
interface SentryStackFrame {
  readonly filename?: string
  readonly function?: string
  readonly lineno?: number
  readonly in_app?: boolean
}

/** Loose shape of a Sentry error event payload (the fields these specs assert). */
interface SentryEvent {
  readonly release?: string
  readonly environment?: string
  readonly server_name?: string
  readonly exception?: {
    readonly values?: ReadonlyArray<{
      readonly type?: string
      readonly value?: string
      readonly stacktrace?: { readonly frames?: readonly SentryStackFrame[] }
    }>
  }
  readonly request?: {
    readonly method?: string
    readonly url?: string
    readonly headers?: Record<string, string>
  }
}

const ENVELOPE_PATH = '/api/1/envelope/'

/**
 * A credential-shaped query-parameter value that cannot occur incidentally
 * anywhere in an envelope — so `body.includes(...)` returning true is proof the
 * value leaked, never a coincidence.
 */
const QUERY_SECRET_SENTINEL = 'sntl-1nv1t3-t0k3n-9f4c2a7b3e'

/** The literal every query-parameter VALUE is replaced with in a reported URL. */
const REDACTED = '[REDACTED]'

/** The stock-count table, as the database names it. */
const STOCK_TABLE = 'stock_counts'

/**
 * A config whose only API surface is one PostgreSQL table anyone may read and
 * add to. The spec holds the table (`holdTable`), so a request touching it
 * waits as long as the spec decides: behind `TIMEOUT_ENV` a write outlives the
 * `/api/*` deadline every time, and behind `IDLE_GUARD_ENV` a read outlives the
 * idle guard. Not a synchronous webhook: a run still going two seconds before
 * the earlier of the two limits is answered `202` with its run, so neither
 * limit ever answers a webhook.
 */
const STOCK_CONFIG = (name: string) =>
  ({
    name,
    tables: [
      {
        id: 1,
        name: STOCK_TABLE,
        permissions: { read: 'all', create: 'all' },
        fields: [
          { id: 1, name: 'shelf', type: 'single-line-text' },
          { id: 2, name: 'units', type: 'integer' },
        ],
      },
    ],
  }) as const

/** The route a held table makes slow, as a reported request names it. */
const STOCK_ROUTE = `/api/tables/${STOCK_TABLE}/records`

/**
 * A config whose only API surface is one table that anonymous callers may write
 * to, carrying a field with a DB-level CHECK (`format: 'EAN-13'` emits
 * `check_barcode_format`). Posting a value the format rejects is the cheapest
 * deterministic way to make the server produce a CALLER-fault driver failure —
 * an error that is correctly answered 400 and must therefore never be reported.
 *
 * `permissions.create: 'all'` keeps the trigger a single unauthenticated POST:
 * this spec is about what the SINK does with a declined write, and a sign-up /
 * sign-in dance in the spawned-CLI harness would add moving parts that have
 * nothing to do with the contract under test.
 */
const CALLER_FAULT_CONFIG = {
  name: 'obs-error-caller-fault',
  tables: [
    {
      id: 1,
      name: 'assets',
      permissions: { read: 'all', create: 'all' },
      fields: [
        { id: 1, name: 'label', type: 'single-line-text', required: true },
        { id: 2, name: 'barcode', type: 'barcode', format: 'EAN-13' },
      ],
    },
  ],
}

/**
 * Server environment shared by OBS-ERROR-006/007.
 *
 * - `API_TIMEOUT_MS` — 1.5 s `/api/*` ceiling, comfortably under the action's
 *   6 s sleep.
 * - `SENTRY_DEDUP_WINDOW_MS` — the reporter's fingerprint dedup window
 *   (`error-reporter.ts`), narrowed from its 60 s production default. The
 *   BEHAVIOUR under test is "suppression expires", not "suppression expires
 *   after exactly 60 s", so pinning the window here observes the same contract
 *   in ~2 s instead of parking the test process for over a minute.
 */
const TIMEOUT_ENV = { API_TIMEOUT_MS: '1500', SENTRY_DEDUP_WINDOW_MS: '1000' }

/**
 * A two-second idle guard, so the cut lands well inside the table's hold, while
 * `API_TIMEOUT_MS` (30 s by default) never fires: the cut under test is the
 * guard's, not the `/api/*` ceiling's.
 */
const IDLE_GUARD_ENV = { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' }

/**
 * How long to wait before re-triggering, so the second occurrence lands on the
 * far side of `TIMEOUT_ENV.SENTRY_DEDUP_WINDOW_MS`. Waiting past the window
 * isolates the IDENTITY guard under test in OBS-ERROR-006 from the (correct)
 * fingerprint collapse, so the spec asserts one guard at a time.
 */
const PAST_DEDUP_WINDOW_MS = 2000

/**
 * Trigger one `/api/*` request that is guaranteed to hit the timeout guard:
 * count a shelf into the stock table while the spec holds it.
 */
const triggerApiTimeout = (serverUrl: string): Promise<Response> =>
  fetch(`${serverUrl}${STOCK_ROUTE}`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ fields: { shelf: 'A-12', units: 212 } }),
  })

/**
 * A request body that is not parseable JSON. Sent with `content-type:
 * application/json` it makes Hono's `zValidator` middleware raise
 * `HTTPException(400, 'Malformed JSON in request body')` BEFORE the route
 * handler runs — the shape a truncated analytics beacon produces on `POST
 * /api/analytics/collect`.
 *
 * The route driven below is `/api/tables/1/records`, which `CALLER_FAULT_CONFIG`
 * already exposes and which the same `zValidator('json', …)` middleware guards.
 * Reusing it keeps the trigger a single unauthenticated POST against a config
 * the file already boots: the contract under test is what the `.onError`
 * boundary does with a 4xx `HTTPException`, which is a property of the boundary,
 * not of whichever validated route raised it.
 */
const MALFORMED_JSON_BODY = '{"p":'

/**
 * The message Hono's `zValidator` puts on the `HTTPException` it raises for an
 * unparseable body. Its presence anywhere in a captured envelope is proof the
 * caller-fault 400 was filed in the operator's error store.
 */
const MALFORMED_JSON_MESSAGE = 'Malformed JSON in request body'

/** POST a body that cannot be parsed as JSON to a `zValidator`-guarded route. */
const postMalformedJson = (serverUrl: string): Promise<Response> =>
  fetch(`${serverUrl}/api/tables/1/records`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: MALFORMED_JSON_BODY,
  })

/** Every envelope the collector has captured so far. */
const envelopesSoFar = (
  collector: Readonly<{ requests: readonly { readonly path: string }[] }>
): readonly { readonly path: string }[] =>
  collector.requests.filter((r) => r.path === ENVELOPE_PATH)

// Source runtime: OBS-ERROR-007 asserts a `/src/` stack frame, and a compiled binary's frames are `/$bunfs/root/…`.
test.use({ serverRuntime: 'source' })

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-ERROR-REPORTING: Error reporting to a Sentry-protocol backend', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-ERROR-001: unhandled server error POSTs a Sentry envelope with an X-Sentry-Auth key header',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with SENTRY_DSN pointing at the collector
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-error-envelope' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn() },
        })
        try {
          // WHEN: An unhandled error is triggered via the /test/error route
          await fetch(`${server.url}/test/error`)

          // THEN: An envelope is POSTed to the DSN's /api/<project_id>/envelope/
          // endpoint with an X-Sentry-Auth header carrying the DSN public key.
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === ENVELOPE_PATH
          )
          expect(req.headers['x-sentry-auth']).toContain('sentry_key=testkey')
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
    'OBS-ERROR-002: the event carries an exception with a parsed stacktrace',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with error reporting enabled
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-error-exception' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn() },
        })
        try {
          // WHEN: An unhandled error is triggered
          await fetch(`${server.url}/test/error`)

          // THEN: The event item (type "event") holds an exception value with a
          // type/value and a non-empty parsed stacktrace.frames array.
          const req = await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)
          const envelope = collector.parseEnvelope(req.body)
          const eventItem = envelope.items.find((i) => i.itemHeader.type === 'event')
          expect(eventItem).toBeDefined()

          const event = eventItem?.payload as SentryEvent
          const exception = event.exception?.values?.[0]
          expect(exception).toBeDefined()
          expect(typeof exception?.type).toBe('string')
          expect(exception?.stacktrace?.frames?.length ?? 0).toBeGreaterThan(0)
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
    'OBS-ERROR-003: the event carries release, environment, and server_name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with SENTRY_DSN and an explicit SENTRY_ENVIRONMENT
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-error-metadata' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_ENVIRONMENT: 'staging-e2e' },
        })
        try {
          // WHEN: An unhandled error is triggered
          await fetch(`${server.url}/test/error`)

          // THEN: The event's release is sovrium@<version>, the environment is
          // the configured SENTRY_ENVIRONMENT, and a server_name is present.
          const req = await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)
          const eventItem = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'event')
          const event = eventItem?.payload as SentryEvent

          expect(event.release).toMatch(/^sovrium@\d+\.\d+\.\d+/)
          expect(event.environment).toBe('staging-e2e')
          expect(typeof event.server_name).toBe('string')
          expect((event.server_name ?? '').length).toBeGreaterThan(0)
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
    'OBS-ERROR-004: cookie and authorization request headers are scrubbed from the event',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with error reporting enabled
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-error-scrub' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn() },
        })
        try {
          // WHEN: The erroring request carries a cookie and an authorization header
          await fetch(`${server.url}/test/error`, {
            headers: {
              cookie: 'session=super-secret-cookie-value',
              authorization: 'Bearer super-secret-token-abc',
            },
          })

          // THEN: The event's request context keeps the method and URL, but the
          // cookie/authorization headers (and their secret values) never appear.
          const req = await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)
          const eventItem = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'event')
          const event = eventItem?.payload as SentryEvent

          expect(event.request?.method).toBe('GET')
          expect(event.request?.url).toContain('/test/error')

          const headerKeys = Object.keys(event.request?.headers ?? {}).map((k) => k.toLowerCase())
          expect(headerKeys).not.toContain('cookie')
          expect(headerKeys).not.toContain('authorization')

          // Belt-and-braces: the secret values must be absent from the whole envelope.
          expect(req.body).not.toContain('super-secret-cookie-value')
          expect(req.body).not.toContain('super-secret-token-abc')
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
    'OBS-ERROR-005: reporting is fire-and-forget — the request still returns and the server keeps serving',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with error reporting enabled
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-error-resilience' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn() },
        })
        try {
          // WHEN: An unhandled error is triggered
          const errorResponse = await fetch(`${server.url}/test/error`)

          // THEN: The errored request still returns its normal 500 response...
          expect(errorResponse.status).toBe(500)

          // ...an envelope was still delivered (fire-and-forget)...
          await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)

          // ...and the server keeps serving subsequent requests (telemetry is non-fatal).
          const healthResponse = await fetch(`${server.url}/api/health`)
          expect(healthResponse.status).toBe(200)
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
    'OBS-ERROR-008: query-parameter VALUES are redacted from the reported URL, param names survive',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server with error reporting armed.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-error-url-scrub' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn() },
        })
        try {
          // WHEN: The erroring request carries a credential in its query string. `GET
          // /accept-invitation` reads a `token` and the OAuth callbacks read a `code`,
          // so a reported URL must never carry a parameter's value.
          await fetch(`${server.url}/test/error?token=${QUERY_SECRET_SENTINEL}&page=2`)

          const req = await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)
          const eventItem = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'event')
          const event = eventItem?.payload as SentryEvent
          const url = event.request?.url ?? ''

          // THEN: the path is still reported — a URL with no path would gut the
          // diagnostic value the request context exists for.
          expect(url).toContain('/test/error')

          // AND: every parameter NAME survives. Knowing a `token` was present
          // (vs. absent) is exactly what separates "malformed invitation link"
          // from "no invitation link", and a name carries no secret.
          expect(url).toContain('token')
          expect(url).toContain('page')

          // AND: every parameter VALUE is replaced — INCLUDING the innocuous
          // `page=2`. Redaction is unconditional by design: an allowlist of
          // "safe" names cannot be maintained over a config-driven query surface,
          // and a denylist of "sensitive" names is the easy-to-forget pattern the
          // header ALLOWLIST (OBS-ERROR-004) was built to avoid.
          expect(url).not.toContain(QUERY_SECRET_SENTINEL)
          expect(url).toContain(REDACTED)
          expect(url).not.toContain('page=2')

          // AND: belt-and-braces — the secret appears NOWHERE in the envelope,
          // not in the URL, a breadcrumb, a header, or the exception message.
          expect(req.body).not.toContain(QUERY_SECRET_SENTINEL)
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
    'OBS-ERROR-006: a recurring error SINGLETON is reported again once past the dedup window (identity suppression is not permanent)',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Boot + two 1.5 s timeouts + one dedup-window traversal (pinned short by
      // `TIMEOUT_ENV.SENTRY_DEDUP_WINDOW_MS`).
      test.setTimeout(120_000)

      // GIVEN: a server with error reporting armed and a 1.5 s `/api/*` ceiling,
      // and the stock table held long enough for both counts, so every count
      // raises the deadline's timeout — the SAME kind of failure every time.
      const collector = await createTelemetryCollector()
      try {
        const { url } = await startServerWithSchema(STOCK_CONFIG('obs-error-timeout'), {
          mode: 'spawn',
          env: { SENTRY_DSN: collector.dsn(), ...TIMEOUT_ENV },
        })
        const held = await holdTable(executeQuery, STOCK_TABLE, 12_000)

        // WHEN: a first request times out.
        expect((await triggerApiTimeout(url)).status).toBe(504)

        // THEN: it is reported (baseline — proves the trigger reaches the
        // reporter at all, so a later count of 1 cannot be a false negative).
        await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)
        expect(envelopesSoFar(collector)).toHaveLength(1)

        // WHEN: the same failure surfaces again past the fingerprint dedup
        // window, i.e. with every legitimate backpressure guard (fingerprint
        // dedup, rate cap, 429 mute) satisfied.
        await new Promise((resolve) => setTimeout(resolve, PAST_DEDUP_WINDOW_MS))
        expect((await triggerApiTimeout(url)).status).toBe(504)

        // THEN: the second occurrence is reported too. The double-report guard exists
        // to collapse ONE error surfacing at TWO boundaries — it must not blacklist a
        // long-lived singleton for the whole process lifetime, or a burst of timeouts
        // reads as a single occurrence.
        await expect
          .poll(() => envelopesSoFar(collector).length, { timeout: 10_000 })
          .toBeGreaterThanOrEqual(2)
        await held.released
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'OBS-ERROR-007: a reported API timeout carries a request-scoped stack, not the import-time boot graph',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)

      // GIVEN: a server with error reporting armed and a 1.5 s `/api/*` ceiling,
      // and the stock table held past it.
      const collector = await createTelemetryCollector()
      try {
        const { url } = await startServerWithSchema(STOCK_CONFIG('obs-error-timeout'), {
          mode: 'spawn',
          env: { SENTRY_DSN: collector.dsn(), ...TIMEOUT_ENV },
        })
        const held = await holdTable(executeQuery, STOCK_TABLE, 6000)

        // WHEN: a request outlives the timeout guard and is reported.
        expect((await triggerApiTimeout(url)).status).toBe(504)
        const req = await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)
        const eventItem = collector
          .parseEnvelope(req.body)
          .items.find((i) => i.itemHeader.type === 'event')
        const event = eventItem?.payload as SentryEvent
        const frames = event.exception?.values?.[0]?.stacktrace?.frames ?? []
        const filenames = frames.map((frame) => frame.filename ?? '')

        // THEN: the request context still names the route that timed out.
        expect(event.request?.method).toBe('POST')
        expect(event.request?.url).toContain(STOCK_ROUTE)

        // AND: the stack is scoped to the REQUEST — at least one frame points into
        // Sovrium's own source (the error boundary that captured it). A timeout raised
        // as a module-level singleton keeps the `.stack` captured when its module was
        // imported, whose frames have nothing to do with the failure.
        expect(filenames.some((name) => name.includes('/src/'))).toBe(true)

        // AND: no CLI boot frame is attributed to a request failure.
        expect(filenames.some((name) => name.includes('cli/index.ts'))).toBe(false)
        await held.released
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'OBS-ERROR-009: a constraint rejection answered 400 is NOT reported — only the genuine 500 is',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a server with error reporting armed, serving a table whose
      // `barcode` field declares `format: 'EAN-13'` (emitting
      // `check_barcode_format`) and which anonymous callers may write to.
      const configPath = await createTempConfigFile(JSON.stringify(CALLER_FAULT_CONFIG), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn() },
        })
        try {
          // WHEN: a caller posts a value the column's CHECK rejects — an
          // ordinary declined write, the single most common shape of bad input
          // a public endpoint sees.
          const rejected = await fetch(`${server.url}/api/tables/1/records`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ fields: { label: 'Trolley', barcode: 'not-an-ean' } }),
          })

          // THEN: the CLIENT is answered correctly. `sanitizeError` runs the cause chain
          // through `classifyDriverFailure` and maps `check` -> VALIDATION_ERROR -> 400.
          expect(rejected.status).toBe(400)

          // AND THEN, the positive control: a GENUINE server fault on the same
          // server IS reported. Without this the assertion below would pass on a
          // server whose reporting never armed at all — a silent vacuous test
          // rather than a contract. It is triggered AFTER the rejected write, so
          // any report the write initiated (fire-and-forget, but started
          // strictly earlier) has already reached the collector by the time this
          // envelope does.
          await fetch(`${server.url}/test/error`)
          const controlReq = await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)
          const controlEvent = collector
            .parseEnvelope(controlReq.body)
            .items.find((i) => i.itemHeader.type === 'event')?.payload as SentryEvent
          expect(controlEvent.exception?.values?.[0]?.type).toBeDefined()

          // THEN: the declined write was NEVER reported. The caller gets a clean 400,
          // and an operator must not be paged for it: the classifier that answers the
          // HTTP question also decides what the sink (`telemetry-sink.ts`
          // `emitTelemetryLog`) reports.
          const envelopeBodies = collector.requests
            .filter((r) => r.path === ENVELOPE_PATH)
            .map((r) => r.body)
            .join('\n')
          expect(envelopeBodies).not.toContain('Failed to create record')
          expect(envelopeBodies).not.toContain('check_barcode_format')

          // AND: the control is the ONLY thing that reached the error store, so
          // an operator's unresolved-issue list reflects real faults and nothing
          // else. Settle first: reporting is fire-and-forget, so a late-arriving
          // envelope must be given the chance to arrive and fail this.
          await new Promise((resolve) => setTimeout(resolve, 1000))
          expect(envelopesSoFar(collector)).toHaveLength(1)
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
    'OBS-ERROR-010: a 4xx HTTPException raised at the HTTP boundary is NOT reported — only the genuine 500 is',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a server with error reporting armed, serving a `zValidator`-guarded
      // API route that anonymous callers may POST to.
      const configPath = await createTempConfigFile(JSON.stringify(CALLER_FAULT_CONFIG), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn() },
        })
        try {
          // WHEN: a caller sends a body that is not parseable JSON — a truncated beacon,
          // a proxy that cut the stream, a bot probing the endpoint.
          const malformed = await postMalformedJson(server.url)

          // THEN: the CLIENT is answered correctly. `zValidator` raises
          // `HTTPException(400, …)` from middleware and `.onError` honours the
          // status it carries, answering the canonical `/api/*` error envelope.
          expect(malformed.status).toBe(400)
          const body = (await malformed.json()) as {
            readonly success?: boolean
            readonly message?: string
            readonly code?: string
          }
          expect(body.success).toBe(false)
          expect(typeof body.message).toBe('string')
          expect(typeof body.code).toBe('string')

          // AND THEN, the positive control: a GENUINE server fault on the same
          // server IS reported. Without it the absence asserted below would also
          // pass on a server whose reporting never armed — a vacuous test rather
          // than a contract. It is triggered AFTER the malformed request, so any
          // report that request initiated (fire-and-forget, but started strictly
          // earlier) has already reached the collector by the time this one does.
          await fetch(`${server.url}/test/error`)
          const controlReq = await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)
          const controlEvent = collector
            .parseEnvelope(controlReq.body)
            .items.find((i) => i.itemHeader.type === 'event')?.payload as SentryEvent
          expect(controlEvent.exception?.values?.[0]?.type).toBeDefined()

          // THEN: the caller-fault 400 was NEVER reported. Two roads could file it:
          // `.onError` (`server.ts`) and the `logError` that follows. The invariant both
          // hold is the one `isOperatorActionable` states: the classifier that decides
          // the status and the one that decides reportability cannot disagree.
          const envelopeBodies = collector.requests
            .filter((r) => r.path === ENVELOPE_PATH)
            .map((r) => r.body)
            .join('\n')
          expect(envelopeBodies).not.toContain(MALFORMED_JSON_MESSAGE)

          // AND: the control is the ONLY thing that reached the error store, so
          // an operator's unresolved-issue list reflects real faults and nothing
          // else. Settle first: reporting is fire-and-forget, so a late-arriving
          // envelope must be given the chance to arrive and fail this.
          await new Promise((resolve) => setTimeout(resolve, 1000))
          expect(envelopesSoFar(collector)).toHaveLength(1)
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
    'OBS-ERROR-011: a request the idle guard gives up on is reported to the error store, naming its method and route',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)

      // GIVEN: a server with error reporting armed and a two-second idle guard,
      // and the stock table held by a maintenance for eight seconds
      const collector = await createTelemetryCollector()
      try {
        const { url } = await startServerWithSchema(STOCK_CONFIG('obs-error-idle-guard'), {
          mode: 'spawn',
          env: { SENTRY_DSN: collector.dsn(), ...IDLE_GUARD_ENV },
        })
        const held = await holdTable(executeQuery, STOCK_TABLE, 8000)

        // WHEN: a caller reads the stock count and the guard gives up on it
        const status = await fetch(`${url}${STOCK_ROUTE}`).then(
          (response) => response.status,
          () => 0
        )

        // THEN: the caller was answered, not dropped
        expect(status).toBe(503)

        // AND: the cut reached the operator's error store as one event
        const reported = await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)
        const event = collector
          .parseEnvelope(reported.body)
          .items.find((i) => i.itemHeader.type === 'event')?.payload as SentryEvent

        // AND: the event names the request the guard gave up on, method and route
        expect(event.request?.method).toBe('GET')
        expect(event.request?.url).toContain(STOCK_ROUTE)
        // AND: it says what happened, so it is not mistaken for a crash in the read
        expect(event.exception?.values?.[0]?.value).toMatch(/idle guard/i)
        await held.released
      } finally {
        await collector.close()
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized workflow covering every @spec above as a
  // test.step(). A single booted server + collector, one erroring request that
  // carries the scrubbed headers, then per-facet assertions.
  // ==========================================================================
  test(
    'OBS-ERROR-REGRESSION: full error-reporting workflow',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(240_000)
      // Phase 2 (OBS-ERROR-006/007) boots a second server and traverses the
      // reporter's dedup window (pinned short by `TIMEOUT_ENV`), so the sweep
      // still needs headroom for two full server lifecycles.

      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-error-regression' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { SENTRY_DSN: collector.dsn(), SENTRY_ENVIRONMENT: 'staging-e2e' },
        })
        try {
          const errorResponse = await fetch(
            `${server.url}/test/error?token=${QUERY_SECRET_SENTINEL}&page=2`,
            {
              headers: {
                cookie: 'session=super-secret-cookie-value',
                authorization: 'Bearer super-secret-token-abc',
              },
            }
          )
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === ENVELOPE_PATH
          )
          const eventItem = collector
            .parseEnvelope(req.body)
            .items.find((i) => i.itemHeader.type === 'event')
          const event = eventItem?.payload as SentryEvent

          await test.step('OBS-ERROR-001: envelope delivered with X-Sentry-Auth key', async () => {
            expect(req.path).toBe(ENVELOPE_PATH)
            expect(req.headers['x-sentry-auth']).toContain('sentry_key=testkey')
          })

          await test.step('OBS-ERROR-002: exception with parsed stacktrace', async () => {
            const exception = event.exception?.values?.[0]
            expect(typeof exception?.type).toBe('string')
            expect(exception?.stacktrace?.frames?.length ?? 0).toBeGreaterThan(0)
          })

          await test.step('OBS-ERROR-003: release, environment, server_name', async () => {
            expect(event.release).toMatch(/^sovrium@\d+\.\d+\.\d+/)
            expect(event.environment).toBe('staging-e2e')
            expect((event.server_name ?? '').length).toBeGreaterThan(0)
          })

          await test.step('OBS-ERROR-004: cookie/authorization headers scrubbed', async () => {
            const headerKeys = Object.keys(event.request?.headers ?? {}).map((k) => k.toLowerCase())
            expect(headerKeys).not.toContain('cookie')
            expect(headerKeys).not.toContain('authorization')
            expect(req.body).not.toContain('super-secret-cookie-value')
            expect(req.body).not.toContain('super-secret-token-abc')
          })

          await test.step('OBS-ERROR-008: query-parameter values redacted, names kept', async () => {
            const url = event.request?.url ?? ''
            expect(url).toContain('/test/error')
            expect(url).toContain('token')
            expect(url).toContain(REDACTED)
            expect(url).not.toContain(QUERY_SECRET_SENTINEL)
            expect(req.body).not.toContain(QUERY_SECRET_SENTINEL)
          })

          await test.step('OBS-ERROR-005: fire-and-forget, server keeps serving', async () => {
            expect(errorResponse.status).toBe(500)
            const healthResponse = await fetch(`${server.url}/api/health`)
            expect(healthResponse.status).toBe(200)
          })
        } finally {
          await server.stop()
        }
      } finally {
        await collector.close()
        await cleanupTempConfigFile(configPath)
      }

      // ── Phase 2: the recurring-singleton path (a timed-out /api/* request) ──
      // `/test/error` throws a FRESH Error per request, so it can exhibit
      // neither the permanent identity suppression nor the frozen import-time
      // stack. This phase re-runs the same workflow against the `hono/timeout`
      // singleton on its own server + collector.
      const timeoutCollector = await createTelemetryCollector()
      try {
        const { url: timeoutUrl } = await startServerWithSchema(STOCK_CONFIG('obs-error-timeout'), {
          mode: 'spawn',
          env: { SENTRY_DSN: timeoutCollector.dsn(), ...TIMEOUT_ENV },
        })
        const timeoutHold = await holdTable(executeQuery, STOCK_TABLE, 12_000)
        await triggerApiTimeout(timeoutUrl)
        const timeoutReq = await timeoutCollector.waitForRequest(
          (r) => r.path === ENVELOPE_PATH,
          10_000
        )
        const timeoutEvent = timeoutCollector
          .parseEnvelope(timeoutReq.body)
          .items.find((i) => i.itemHeader.type === 'event')?.payload as SentryEvent

        await test.step('OBS-ERROR-007: the timeout report carries a request-scoped stack', async () => {
          const filenames = (timeoutEvent.exception?.values?.[0]?.stacktrace?.frames ?? []).map(
            (frame) => frame.filename ?? ''
          )
          expect(timeoutEvent.request?.url).toContain(STOCK_ROUTE)
          expect(filenames.some((name) => name.includes('/src/'))).toBe(true)
          expect(filenames.some((name) => name.includes('cli/index.ts'))).toBe(false)
        })

        await test.step('OBS-ERROR-006: the same singleton is reported again past the dedup window', async () => {
          await new Promise((resolve) => setTimeout(resolve, PAST_DEDUP_WINDOW_MS))
          await triggerApiTimeout(timeoutUrl)
          await expect
            .poll(() => envelopesSoFar(timeoutCollector).length, { timeout: 10_000 })
            .toBeGreaterThanOrEqual(2)
        })

        await timeoutHold.released
      } finally {
        await timeoutCollector.close()
      }

      {
        const { configPath, collector } =
          await test.step('OBS-ERROR-CALLER-FAULT-REGRESSION: only operator faults reach the error store', async () => {
            const configPath = await createTempConfigFile(
              JSON.stringify(CALLER_FAULT_CONFIG),
              'json'
            )
            const collector = await createTelemetryCollector()
            return { configPath, collector }
          })

        try {
          const server = await startTelemetryServer(configPath, {
            env: { SENTRY_DSN: collector.dsn() },
          })
          try {
            await test.step('OBS-ERROR-009: a constraint rejection answered 400 is not reported', async () => {
              // A declined write: answered 400, and never an operator's problem.
              const rejected = await fetch(`${server.url}/api/tables/1/records`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ fields: { label: 'Trolley', barcode: 'not-an-ean' } }),
              })
              expect(rejected.status).toBe(400)

              // Positive control: a genuine 500 on the SAME server IS reported,
              // so the absence asserted below is evidence rather than a server
              // whose reporting silently never armed.
              await fetch(`${server.url}/test/error`)
              await collector.waitForRequest((r) => r.path === ENVELOPE_PATH)

              const envelopeBodies = collector.requests
                .filter((r) => r.path === ENVELOPE_PATH)
                .map((r) => r.body)
                .join('\n')
              expect(envelopeBodies).not.toContain('Failed to create record')
              expect(envelopeBodies).not.toContain('check_barcode_format')

              // Settle, then confirm the control is the only thing filed.
              await new Promise((resolve) => setTimeout(resolve, 1000))
              expect(envelopesSoFar(collector)).toHaveLength(1)
            })

            await test.step('OBS-ERROR-010: a 4xx raised at the HTTP boundary is not reported', async () => {
              // An unparseable body: `zValidator` raises `HTTPException(400, …)` from
              // middleware, `.onError` answers 400, and the operator is not paged for a
              // request that is not their problem.
              const malformed = await postMalformedJson(server.url)
              expect(malformed.status).toBe(400)
              const body = (await malformed.json()) as {
                readonly success?: boolean
                readonly message?: string
                readonly code?: string
              }
              expect(body.success).toBe(false)
              expect(typeof body.message).toBe('string')
              expect(typeof body.code).toBe('string')

              // Positive control: the step above already filed exactly one
              // envelope for a genuine 500 on this server, so reporting is proven
              // armed. Anything the malformed request adds is a second envelope.
              const envelopeBodies = collector.requests
                .filter((r) => r.path === ENVELOPE_PATH)
                .map((r) => r.body)
                .join('\n')
              expect(envelopeBodies).not.toContain(MALFORMED_JSON_MESSAGE)

              await new Promise((resolve) => setTimeout(resolve, 1000))
              expect(envelopesSoFar(collector)).toHaveLength(1)
            })
          } finally {
            await server.stop()
          }
        } finally {
          await collector.close()
          await cleanupTempConfigFile(configPath)
        }
      }

      // ── Phase 4: a request the idle guard gives up on ──
      const idleCollector = await createTelemetryCollector()
      try {
        const { url: idleUrl } = await startServerWithSchema(STOCK_CONFIG('obs-error-idle-guard'), {
          mode: 'spawn',
          env: { SENTRY_DSN: idleCollector.dsn(), ...IDLE_GUARD_ENV },
        })
        const idleHold = await holdTable(executeQuery, STOCK_TABLE, 8000)

        await test.step('OBS-ERROR-011: a request the idle guard gives up on is reported, naming its method and route', async () => {
          const status = await fetch(`${idleUrl}${STOCK_ROUTE}`).then(
            (response) => response.status,
            () => 0
          )
          expect(status).toBe(503)
          const reported = await idleCollector.waitForRequest((r) => r.path === ENVELOPE_PATH)
          const event = idleCollector
            .parseEnvelope(reported.body)
            .items.find((i) => i.itemHeader.type === 'event')?.payload as SentryEvent
          expect(event.request?.method).toBe('GET')
          expect(event.request?.url).toContain(STOCK_ROUTE)
          expect(event.exception?.values?.[0]?.value).toMatch(/idle guard/i)
        })

        await idleHold.released
      } finally {
        await idleCollector.close()
      }
    }
  )
})
