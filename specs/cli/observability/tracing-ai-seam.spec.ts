/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { AiTestHelper, traceHeaders, type AiTestRequest } from '@/specs/fixtures/ai'
import {
  createTelemetryCollector,
  isDescendantOf,
  startTelemetryServer,
} from '@/specs/fixtures/telemetry'

/**
 * E2E Tests for Observability Export — Seam Tracing on the AI service layer
 *
 * Source: src/infrastructure/server/run-request-effect.ts (the request-edge root span),
 *         src/infrastructure/ai/ai-service-live.ts (`AiLive` — the shared
 *         `AiService.chat` provider seam every AI request funnels through: the chat
 *         route, the agent action handler, and AI-compute field refinement),
 *         src/infrastructure/telemetry/metrics.ts (the `Metric` instrument set),
 *         src/infrastructure/telemetry/observability-runtime.ts (the unified runtime)
 *         User Story: US-INFRASTRUCTURE-OBSERVABILITY-TRACING
 *
 * tracing-db-seam.spec.ts proves the two-signal seam contract (child span + duration
 * metric) on the shared DB executor. This sibling proves it on the AI service. Serving
 * one authenticated `POST /api/ai/chat` (a `chat` request to the provider through the
 * shared `AiService.chat` port) must emit BOTH signals from that single seam:
 *
 *   1. an `ai.request` DESCENDANT span whose `parentSpanId` chain reaches the
 *      request's root `http.server POST /api/ai/chat` span (through the agent
 *      turn's use-case span — depth is not the contract), carrying `provider`, `model`,
 *      and `operation` (`chat`) as span attributes; and
 *   2. `ai.request.duration` (histogram) + `ai.request.count` (sum) datapoints
 *      (the AI instruments already named in the METRICS story's "The Metric Set")
 *      labeled `{ provider, model, operation }`.
 *
 * Because the seam is the ONE port every AI provider call funnels through
 * (`AiService.chat` in `AiLive`), instrumenting it once covers every surface that
 * reaches the provider (chat, agent actions, AI-compute fields).
 *
 * The provider is the in-process OpenAI-compatible mock (global-setup starts it on
 * `AI_TEST_PORT`); `ai.getEnv({ provider: 'openai' })` points the spawned CLI at it
 * with `AI_PROVIDER=openai` / `AI_MODEL=mock-model`, so the seam's `provider` /
 * `model` attributes/labels are deterministic (`openai` / `mock-model`) and no real
 * provider is contacted.
 */

/** Full trace sampling for deterministic capture (mirrors OBS-TRACE-001). */
const SAMPLE_EVERYTHING = 'always_on'

/** Short span-batch flush + metrics-poll intervals so the run exports inside the wait window. */
const TRACES_FLUSH_MS = '500'
const METRICS_POLL_MS = '500'

/** Spans batch + metrics poll on their intervals, so allow several cycles. */
const TRACES_WAIT_MS = 15_000
const METRICS_WAIT_MS = 10_000

/**
 * The provider/model the seam attributes must carry — deterministic because the
 * spawned CLI is pointed at the OpenAI-compatible mock via `ai.getEnv`.
 */
const AI_PROVIDER = 'openai'
const AI_MODEL = 'mock-model'
/** The AI operation the chat route exercises — the `operation` attribute/label. */
const AI_OPERATION = 'chat'

/** The templated route (`c.req.routePath`) — the root span's `route` attribute, bounded cardinality. */
const CHAT_ROUTE = '/api/ai/chat'

/** A benign greeting that trips none of the query/mutation/trigger post-turn parsers. */
const CHAT_MESSAGE = 'Say hello in a friendly way.'
/** Case-insensitive substring the mock matches to return the seeded reply. */
const SEED_PATTERN = 'hello'
const SEED_REPLY = 'Hello there! Lovely to meet you.'

/** True when a metric datapoint's label set is the AI seam's `{ provider, model, operation }`. */
const matchesAiLabels = (attributes: Record<string, string>): boolean =>
  attributes['provider'] === AI_PROVIDER &&
  attributes['model'] === AI_MODEL &&
  attributes['operation'] === AI_OPERATION

/** The manual automation whose one AI step reaches the provider (OBS-TRACE-AI-003). */
const AI_AUTOMATION = 'draft-welcome-note'
const AI_AUTOMATION_PATH = `/api/automations/${AI_AUTOMATION}/trigger`
/** The automation step's prompt; it carries {@link SEED_PATTERN}, so the mock answers it. */
const AI_STEP_PROMPT = 'Write a short hello note for a visitor who just joined the club.'

/**
 * A config with email/password auth and NO tables — the generic `/api/ai/chat`
 * route is always registered and `requireAuth`-gated, and reaches the provider as
 * long as `AI_PROVIDER` is set (which `ai.getEnv` supplies). No agents/tables are
 * needed: an agent-less greeting turn funnels straight through `AiService.chat`.
 * One manual automation with a single AI `generate` step gives OBS-TRACE-AI-003 a
 * second road to the provider; it names no connection, so it uses the instance's
 * own provider, the same one the chat turn uses.
 */
const aiSeamConfig = (name: string): string =>
  JSON.stringify({
    name,
    auth: { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true },
    automations: [
      {
        name: AI_AUTOMATION,
        trigger: { type: 'manual', label: 'Draft Welcome Note', requiredRole: 'member' },
        actions: [
          {
            name: 'draftNote',
            type: 'ai',
            operator: 'generate',
            props: { prompt: AI_STEP_PROMPT },
          },
        ],
      },
    ],
  })

/**
 * The provider requests that the chat turn and the automation step made, found
 * by the text each one sent. Both must be present: an assertion over an empty
 * list would pass without either reaching the provider.
 */
async function providerRequestsOfBothRoads(
  ai: AiTestHelper
): Promise<{ readonly chat: AiTestRequest; readonly step: AiTestRequest }> {
  const requests = await ai.getRequests()
  const sent = (request: AiTestRequest): string => JSON.stringify(request.body)
  const chat = requests.find((request) => sent(request).includes(CHAT_MESSAGE))
  const step = requests.find((request) => sent(request).includes(AI_STEP_PROMPT))
  expect(chat, 'the chat turn never reached the provider').toBeDefined()
  expect(step, 'the automation AI step never reached the provider').toBeDefined()
  return { chat: chat!, step: step! }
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
  const email = `ai-seam-${Date.now()}@example.com`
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

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-TRACING: the AI service seam emits a child span and duration/count metrics', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-TRACE-AI-001: an authenticated chat turn emits an ai.request child span chaining to the http.server request root with {provider, model, operation} attributes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: the OpenAI-compatible mock seeded with a greeting reply, and a
      // server booted with an EXPLICIT traces endpoint + full sampling, pointed at
      // the mock via `ai.getEnv`.
      const ai = new AiTestHelper()
      await ai.reset()
      await ai.seedResponse(SEED_PATTERN, SEED_REPLY)
      const configPath = await createTempConfigFile(aiSeamConfig('obs-trace-ai-span'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
            OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
            OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
            ...ai.getEnv({ provider: 'openai' }),
          },
        })
        try {
          // WHEN: an authenticated chat turn is served (a `chat` request through the
          // shared `AiService.chat` seam). The 200 proves the provider WAS reached, so a
          // failure below is a missing span, not a blocked request.
          const cookie = await signInAndGetCookie(server.url)
          const res = await fetch(`${server.url}${CHAT_ROUTE}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ message: CHAT_MESSAGE }),
          })
          expect(res.status).toBe(200)

          // THEN: a span batch reaches /v1/traces carrying an `ai.request` span
          // that descends from the root http.server span for THIS templated
          // route, with provider/model/operation as span attributes.
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('ai.request'),
            TRACES_WAIT_MS
          )
          const { spans } = collector.parseOtlpTraces(req.body)

          const root = spans.find(
            (s) => s.name.startsWith('http.server') && s.attributes['route'] === CHAT_ROUTE
          )
          expect(root).toBeDefined()
          expect(root?.parentSpanId).toBe('')

          const aiSpan = spans.find((s) => s.name === 'ai.request')
          expect(aiSpan).toBeDefined()
          // The AI request chains under the request root (transitively: the
          // agent turn's use-case span sits between them).
          expect(isDescendantOf(aiSpan!, root!.spanId, spans)).toBe(true)
          expect(aiSpan?.traceId).toBe(root?.traceId)
          // Bounded, config-derived attributes (never prompt text / user ids).
          expect(aiSpan?.attributes['provider']).toBe(AI_PROVIDER)
          expect(aiSpan?.attributes['model']).toBe(AI_MODEL)
          expect(aiSpan?.attributes['operation']).toBe(AI_OPERATION)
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
    'OBS-TRACE-AI-002: the same chat turn pushes ai.request.duration + ai.request.count datapoints labeled {provider, model, operation}',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: a server booted with metrics export armed by its own endpoint
      // variable — the only thing that arms it (DEC-111) — plus a short poll
      // interval, pointed at the seeded mock. Metrics do not require traces to be on.
      const ai = new AiTestHelper()
      await ai.reset()
      await ai.seedResponse(SEED_PATTERN, SEED_REPLY)
      const configPath = await createTempConfigFile(aiSeamConfig('obs-trace-ai-metric'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
            OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
            ...ai.getEnv({ provider: 'openai' }),
          },
        })
        try {
          // WHEN: an authenticated chat turn runs a `chat` request through the seam
          const cookie = await signInAndGetCookie(server.url)
          const res = await fetch(`${server.url}${CHAT_ROUTE}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ message: CHAT_MESSAGE }),
          })
          expect(res.status).toBe(200)

          // THEN: a metrics snapshot to /v1/metrics carries BOTH the AI-request
          // latency histogram and the AI-request counter, each with a datapoint
          // labeled by provider/model/operation.
          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' &&
              r.path === '/v1/metrics' &&
              r.body.includes('ai.request.duration'),
            METRICS_WAIT_MS
          )
          const { metrics } = collector.parseOtlpMetrics(req.body)

          const histogram = metrics.find((m) => m.name === 'ai.request.duration')
          expect(histogram).toBeDefined()
          expect(histogram?.kind).toBe('histogram')
          const durationPoint = histogram?.dataPoints.find((dp) => matchesAiLabels(dp.attributes))
          expect(durationPoint).toBeDefined()
          expect(durationPoint?.count ?? 0).toBeGreaterThanOrEqual(1)

          const counter = metrics.find((m) => m.name === 'ai.request.count')
          expect(counter).toBeDefined()
          expect(counter?.kind).toBe('sum')
          const countPoint = counter?.dataPoints.find((dp) => matchesAiLabels(dp.attributes))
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
    'OBS-TRACE-AI-003: with tracing armed, a chat turn and an automation AI step reach the provider with no trace header',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: a server booted with traces armed and full sampling, so every AI
      // request runs inside a sampled span whose context the HTTP client would
      // write as `traceparent` / `b3` unless told not to; pointed at the mock.
      const ai = new AiTestHelper()
      await ai.reset()
      await ai.seedResponse(SEED_PATTERN, SEED_REPLY)
      const configPath = await createTempConfigFile(aiSeamConfig('obs-trace-ai-headers'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
            OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
            OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
            ...ai.getEnv({ provider: 'openai' }),
          },
        })
        try {
          // WHEN: an authenticated chat turn is served, then the manual automation
          // runs its AI step
          const cookie = await signInAndGetCookie(server.url)
          const chat = await fetch(`${server.url}${CHAT_ROUTE}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ message: CHAT_MESSAGE }),
          })
          expect(chat.status).toBe(200)
          const run = await fetch(`${server.url}${AI_AUTOMATION_PATH}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({}),
          })
          expect(run.status).toBe(200)

          // THEN: tracing was live — the AI request was exported as a span, so
          // there WAS a trace context to propagate
          await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('ai.request'),
            TRACES_WAIT_MS
          )

          // AND: neither provider request carried a trace header (traceparent,
          // tracestate, baggage, b3, x-b3-*, and the other vendors' forms)
          const { chat: chatRequest, step: stepRequest } = await providerRequestsOfBothRoads(ai)
          expect(traceHeaders(chatRequest)).toEqual({})
          expect(traceHeaders(stepRequest)).toEqual({})

          // AND (positive control): the recorded headers are the real ones, so an
          // empty trace set means none was sent, not that none was recorded
          expect(chatRequest.headers['content-type']).toMatch(/^application\/json/)
          expect(stepRequest.headers['content-type']).toMatch(/^application\/json/)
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
    'OBS-TRACE-AI-REGRESSION: full AI-seam workflow (child span chaining, correlated duration/count metrics, no trace header to the provider)',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)

      // A single boot with traces + metrics + full sampling: one authenticated
      // chat turn produces one /v1/traces batch (root + ai.request child) and one
      // /v1/metrics snapshot (ai.request.duration + ai.request.count), so all steps
      // assert against one exercised request.
      const ai = new AiTestHelper()
      await ai.reset()
      await ai.seedResponse(SEED_PATTERN, SEED_REPLY)
      const configPath = await createTempConfigFile(aiSeamConfig('obs-trace-ai-regression'), 'json')
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
            OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
            OTEL_TRACES_SAMPLER: SAMPLE_EVERYTHING,
            OTEL_BSP_SCHEDULE_DELAY: TRACES_FLUSH_MS,
            OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
            ...ai.getEnv({ provider: 'openai' }),
          },
        })
        try {
          const cookie = await signInAndGetCookie(server.url)
          const res = await fetch(`${server.url}${CHAT_ROUTE}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ message: CHAT_MESSAGE }),
          })
          expect(res.status).toBe(200)

          await test.step('OBS-TRACE-AI-001: ai.request child span chains under the http.server request root', async () => {
            const traceReq = await collector.waitForRequest(
              (r) =>
                r.method === 'POST' && r.path === '/v1/traces' && r.body.includes('ai.request'),
              TRACES_WAIT_MS
            )
            const { spans } = collector.parseOtlpTraces(traceReq.body)
            const root = spans.find(
              (s) => s.name.startsWith('http.server') && s.attributes['route'] === CHAT_ROUTE
            )
            expect(root).toBeDefined()
            const aiSpan = spans.find((s) => s.name === 'ai.request')
            expect(aiSpan).toBeDefined()
            expect(isDescendantOf(aiSpan!, root!.spanId, spans)).toBe(true)
            expect(aiSpan?.traceId).toBe(root?.traceId)
            expect(aiSpan?.attributes['provider']).toBe(AI_PROVIDER)
            expect(aiSpan?.attributes['model']).toBe(AI_MODEL)
            expect(aiSpan?.attributes['operation']).toBe(AI_OPERATION)
          })

          await test.step('OBS-TRACE-AI-002: ai.request.duration + ai.request.count datapoints labeled {provider, model, operation}', async () => {
            const metricReq = await collector.waitForRequest(
              (r) =>
                r.method === 'POST' &&
                r.path === '/v1/metrics' &&
                r.body.includes('ai.request.duration'),
              METRICS_WAIT_MS
            )
            const { metrics } = collector.parseOtlpMetrics(metricReq.body)

            const histogram = metrics.find((m) => m.name === 'ai.request.duration')
            expect(histogram).toBeDefined()
            expect(histogram?.kind).toBe('histogram')
            const durationPoint = histogram?.dataPoints.find((dp) => matchesAiLabels(dp.attributes))
            expect(durationPoint).toBeDefined()
            expect(durationPoint?.count ?? 0).toBeGreaterThanOrEqual(1)

            const counter = metrics.find((m) => m.name === 'ai.request.count')
            expect(counter).toBeDefined()
            expect(counter?.kind).toBe('sum')
            const countPoint = counter?.dataPoints.find((dp) => matchesAiLabels(dp.attributes))
            expect(countPoint).toBeDefined()
            expect(countPoint?.value ?? 0).toBeGreaterThanOrEqual(1)
          })

          await test.step('OBS-TRACE-AI-003: the chat turn and an automation AI step reach the provider with no trace header', async () => {
            const run = await fetch(`${server.url}${AI_AUTOMATION_PATH}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Cookie: cookie },
              body: JSON.stringify({}),
            })
            expect(run.status).toBe(200)
            const { chat, step } = await providerRequestsOfBothRoads(ai)
            expect(traceHeaders(chat)).toEqual({})
            expect(traceHeaders(step)).toEqual({})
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
