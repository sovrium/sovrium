/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { createTelemetryCollector, startTelemetryServer } from '@/specs/fixtures/telemetry'

/**
 * E2E Tests for Observability Export — Metrics Export (OTLP-HTTP push)
 *
 * Source: src/domain/models/process-env/telemetry/telemetry.ts,
 *         src/infrastructure/telemetry/observability-runtime.ts (the unified
 *         ManagedRuntime the OtlpMetrics reader is teed onto),
 *         src/infrastructure/telemetry/telemetry-config.ts User Story:
 *         US-INFRASTRUCTURE-OBSERVABILITY-METRICS
 *
 * When an OTLP endpoint is set, the engine's `Metric` registry is exported as
 * OTLP-HTTP metric datapoints PUSHED to <endpoint>/v1/metrics on a polling
 * interval (a periodic reader that snapshots the global registry — NOT a
 * Prometheus /metrics scrape). HTTP-server instrumentation records a request
 * COUNTER (`http.server.request.count`) and a request-duration HISTOGRAM
 * (`http.server.request.duration`), each labeled with the templated route (never
 * a raw URL), the method, and the response status. Metrics stay default-off.
 *
 * THE GATE IS `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`, NOT THE BASE (DEC-111).
 *
 * A receiver may take logs and mount no `/v1/metrics` route (GlitchTip 6.2.2
 * answers it with a 404), so an operator must be able to export logs without
 * pushing metrics on a poll timer. Metrics require their own explicit endpoint,
 * exactly as traces require `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` — one signal,
 * one gate, per the ecoconception rule "emit nothing you didn't ask for".
 *
 * The per-signal override is used VERBATIM — the OTel convention, and the
 * behaviour `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` already has (OBS-LOG-004) — so
 * these specs point it at `<collector>/v1/metrics` in full.
 */

/**
 * A short metrics poll interval (ms). The OtlpMetrics reader snapshots the
 * `Metric` registry every `exportInterval`; a spec must tolerate/await one poll
 * cycle. The env knob sets `OtlpMetrics.layer({ exportInterval:
 * Duration.millis(...) })` (default 10s); the specs pass a short value so a
 * snapshot is exported within the wait window.
 */
const METRICS_POLL_MS = '500'

/** Metric snapshots push on the poll interval, so allow several cycles. */
const METRICS_WAIT_MS = 10_000

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-METRICS: HTTP-server metrics export over OTLP-HTTP', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-METRIC-001: an HTTP request increments http.server.request.count, pushed to /v1/metrics with {method, route, status} labels',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: A server booted with OTEL_EXPORTER_OTLP_METRICS_ENDPOINT — the
      // metrics gate. The base OTLP endpoint alone does NOT arm metrics; that
      // is OBS-METRIC-003's whole subject.
      // Plus a short metrics poll interval.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-metric-counter' }),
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
          // WHEN: A single HTTP request is served (GET / → 200)
          await fetch(`${server.url}/`)

          // THEN: A metrics snapshot is POSTed to <base>/v1/metrics carrying the
          // request counter, with a datapoint labeled by method + templated route
          // + status code, and a monotonic value of at least the one request.
          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' &&
              r.path === '/v1/metrics' &&
              r.body.includes('http.server.request.count'),
            METRICS_WAIT_MS
          )
          const { metrics } = collector.parseOtlpMetrics(req.body)
          const counter = metrics.find((m) => m.name === 'http.server.request.count')
          expect(counter).toBeDefined()

          const point = counter?.dataPoints.find(
            (dp) => dp.attributes['method'] === 'GET' && dp.attributes['route'] === '/'
          )
          expect(point).toBeDefined()
          // Status is the numeric response code (a bounded, low-cardinality label).
          expect(point?.attributes['status']).toBe('200')
          expect(point?.value ?? 0).toBeGreaterThanOrEqual(1)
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
    'OBS-METRIC-002: the request-duration histogram (http.server.request.duration) is pushed with a templated route label and an observation count',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: metrics export armed by its own explicit endpoint + a short poll
      // interval
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-metric-histogram' }),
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
          // WHEN: An HTTP request is timed by the server
          await fetch(`${server.url}/`)

          // THEN: The duration histogram is exported with a datapoint on the
          // templated route (`/`, never a raw URL) whose observation count
          // reflects at least the one served request.
          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' &&
              r.path === '/v1/metrics' &&
              r.body.includes('http.server.request.duration'),
            METRICS_WAIT_MS
          )
          const { metrics } = collector.parseOtlpMetrics(req.body)
          const histogram = metrics.find((m) => m.name === 'http.server.request.duration')
          expect(histogram).toBeDefined()
          expect(histogram?.kind).toBe('histogram')

          const point = histogram?.dataPoints.find((dp) => dp.attributes['route'] === '/')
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

  test(
    'OBS-METRIC-003: the base OTLP endpoint alone arms logs but pushes no metrics',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: a server booted with ONLY the base OTEL_EXPORTER_OTLP_ENDPOINT —
      // no OTEL_EXPORTER_OTLP_METRICS_ENDPOINT — and a metrics poll interval
      // short enough that, if the reader WERE armed, several snapshots would be
      // due inside the window below. A long interval would make the absence
      // assertion pass on timing alone.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-metric-gate' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
            OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
          },
        })
        try {
          // WHEN: a request is served — a request that produces a log record, and would
          // produce a metrics datapoint if the reader were armed.
          const response = await fetch(`${server.url}/`)
          expect(response.status).toBe(200)

          // POSITIVE CONTROL, and the reason this absence assertion is not
          // vacuous. Three separate ways for "no /v1/metrics POST" to be true
          // for the wrong reason — the server never booted, the collector was
          // never reachable, or the base variable armed nothing at all — are all
          // excluded by requiring that a /v1/logs POST DID arrive at this same
          // collector from this same boot. Without it, deleting the OTLP layer
          // entirely would make this test pass.
          await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/logs',
            METRICS_WAIT_MS
          )

          // Give the (unwanted) metrics reader ample opportunity to fire: several
          // poll cycles beyond the interval, well past the first snapshot a
          // running reader would have pushed.
          await new Promise((resolve) => setTimeout(resolve, Number(METRICS_POLL_MS) * 8))

          // THEN: nothing was ever POSTed to /v1/metrics. Metrics are silent
          // until the operator names their own endpoint.
          const metricsPosts = collector.requests.filter((r) => r.path === '/v1/metrics')
          expect(metricsPosts).toHaveLength(0)

          // And logs kept flowing throughout — the two signals are independently
          // gated, which is the whole point: turning metrics off must not cost
          // the operator their logs.
          expect(collector.requests.filter((r) => r.path === '/v1/logs').length).toBeGreaterThan(0)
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
    'OBS-METRIC-REGRESSION: full HTTP-server metrics-export workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // A single boot + a single /v1/metrics snapshot carries the whole
      // http-server instrument set (counter + histogram serialize together each
      // poll), so both steps assert against one captured export.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-metric-regression' }),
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
          await fetch(`${server.url}/`)

          // Wait for a snapshot that already contains the (later-serialized)
          // duration histogram — by then the counter is in the same body too.
          const req = await collector.waitForRequest(
            (r) =>
              r.method === 'POST' &&
              r.path === '/v1/metrics' &&
              r.body.includes('http.server.request.duration'),
            METRICS_WAIT_MS
          )
          const { metrics } = collector.parseOtlpMetrics(req.body)

          await test.step('OBS-METRIC-001: request counter pushed with {method, route, status}', async () => {
            const counter = metrics.find((m) => m.name === 'http.server.request.count')
            expect(counter).toBeDefined()
            const point = counter?.dataPoints.find(
              (dp) => dp.attributes['method'] === 'GET' && dp.attributes['route'] === '/'
            )
            expect(point).toBeDefined()
            expect(point?.attributes['status']).toBe('200')
            expect(point?.value ?? 0).toBeGreaterThanOrEqual(1)
          })

          await test.step('OBS-METRIC-002: request-duration histogram pushed with templated route + count', async () => {
            const histogram = metrics.find((m) => m.name === 'http.server.request.duration')
            expect(histogram).toBeDefined()
            expect(histogram?.kind).toBe('histogram')
            const point = histogram?.dataPoints.find((dp) => dp.attributes['route'] === '/')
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

      {
        const { configPath, collector } =
          await test.step('OBS-METRIC-REGRESSION-2: full metrics-gate workflow', async () => {
            const configPath = await createTempConfigFile(
              JSON.stringify({ name: 'obs-metric-regression-gate' }),
              'json'
            )
            const collector = await createTelemetryCollector()
            return { configPath, collector }
          })

        try {
          const server = await startTelemetryServer(configPath, {
            env: {
              OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
              OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
            },
          })
          try {
            await test.step('OBS-METRIC-003: the base endpoint arms logs but pushes no metrics', async () => {
              const response = await fetch(`${server.url}/`)
              expect(response.status).toBe(200)

              // Positive control: logs prove the boot, the collector and the base
              // gate all work, so the metrics absence below means something.
              await collector.waitForRequest(
                (r) => r.method === 'POST' && r.path === '/v1/logs',
                METRICS_WAIT_MS
              )
              await new Promise((resolve) => setTimeout(resolve, Number(METRICS_POLL_MS) * 8))

              expect(collector.requests.filter((r) => r.path === '/v1/metrics')).toHaveLength(0)
              expect(
                collector.requests.filter((r) => r.path === '/v1/logs').length
              ).toBeGreaterThan(0)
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
