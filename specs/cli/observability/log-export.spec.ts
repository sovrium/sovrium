/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { createTelemetryCollector, startTelemetryServer } from '@/specs/fixtures/telemetry'

/**
 * E2E Tests for Observability Export — Log Export (OTLP-HTTP)
 *
 * Source: src/domain/models/process-env/telemetry/telemetry.ts,
 *         src/infrastructure/telemetry/telemetry-sink.ts,
 *         src/infrastructure/telemetry/telemetry-runtime.ts,
 *         src/infrastructure/logging/logger.ts (dual-write)
 * User Story: US-INFRASTRUCTURE-OBSERVABILITY-LOG-EXPORT
 *
 * When an OTLP endpoint is set, Logger lines are exported as OTLP-HTTP log
 * records to <endpoint>/v1/logs (or a verbatim LOGS_ENDPOINT), carrying service
 * identity + severity, with custom headers passed through — while stdout stays
 * byte-identical (dual-write). Deterministic error-level line: the /test/error
 * route logs `[server] GET /test/error → 500`.
 */

/** Loose shape of an OTLP-JSON LogRecord (the fields these specs assert). */
interface OtlpLogRecord {
  readonly severityText?: string
  readonly severityNumber?: number
  readonly body?: { readonly stringValue?: string }
  readonly attributes?: ReadonlyArray<{
    readonly key?: string
    readonly value?: { readonly stringValue?: string }
  }>
}

/** OTLP log records batch and flush on an interval, so allow a generous window. */
const OTLP_WAIT_MS = 12_000

/**
 * Whether an OTLP-JSON body carries the ERROR record the `/test/error` route logs.
 *
 * The exporter batches on an interval, so the FIRST `/v1/logs` POST can be a
 * batch of boot lines flushed before the request was made. Waiting for "any"
 * `/v1/logs` request and then looking for the ERROR record in it races that
 * flush; waiting for the batch that actually holds the record does not.
 */
const holdsTestErrorRecord = (body: string): boolean => {
  try {
    const parsed = JSON.parse(body) as {
      resourceLogs?: ReadonlyArray<{
        scopeLogs?: ReadonlyArray<{ logRecords?: ReadonlyArray<OtlpLogRecord> }>
      }>
    }
    return (parsed.resourceLogs ?? []).some((rl) =>
      (rl.scopeLogs ?? []).some((sl) =>
        (sl.logRecords ?? []).some(
          (rec) =>
            rec.severityText === 'ERROR' && (rec.body?.stringValue ?? '').includes('/test/error')
        )
      )
    )
  } catch {
    return false
  }
}

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-LOG-EXPORT: Structured log export over OTLP-HTTP', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-LOG-001: an error-level line is exported to <base>/v1/logs with severityText ERROR and the message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: A server booted with OTEL_EXPORTER_OTLP_ENDPOINT pointing at the collector
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-export' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { OTEL_EXPORTER_OTLP_ENDPOINT: collector.url },
        })
        try {
          // WHEN: An error-level log is produced (via the /test/error route)
          await fetch(`${server.url}/test/error`)

          // THEN: An OTLP log record is POSTed to <base>/v1/logs with an ERROR
          // record whose body carries the logged message.
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/logs' && holdsTestErrorRecord(r.body),
            OTLP_WAIT_MS
          )
          const { records } = collector.parseOtlpLogs(req.body)
          const errorRecord = records.find((rec) => (rec as OtlpLogRecord).severityText === 'ERROR')
          expect(errorRecord).toBeDefined()
          expect((errorRecord as OtlpLogRecord).body?.stringValue).toContain('/test/error')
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
    'OBS-LOG-002: the OTLP resource carries service.name, service.version and deployment.environment',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: A server booted with an explicit OTEL_SERVICE_NAME
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-resource' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
            OTEL_SERVICE_NAME: 'sovrium-e2e',
          },
        })
        try {
          // WHEN: A log line is exported
          await fetch(`${server.url}/test/error`)

          // THEN: The OTLP resource attributes identify the service and environment.
          const req = await collector.waitForRequest((r) => r.path === '/v1/logs', OTLP_WAIT_MS)
          const { resourceAttributes } = collector.parseOtlpLogs(req.body)

          expect(resourceAttributes['service.name']).toBe('sovrium-e2e')
          expect(resourceAttributes['service.version'] ?? '').toMatch(/^\d+\.\d+\.\d+/)
          expect((resourceAttributes['deployment.environment'] ?? '').length).toBeGreaterThan(0)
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
    'OBS-LOG-003: OTEL_EXPORTER_OTLP_HEADERS are passed through on the /v1/logs request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: A server booted with custom OTLP headers (k=v,k2=v2)
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-headers' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
            OTEL_EXPORTER_OTLP_HEADERS: 'x-otlp-token=secret-otlp-token,x-tenant=acme',
          },
        })
        try {
          // WHEN: A log line is exported
          await fetch(`${server.url}/test/error`)

          // THEN: The configured headers appear on the OTLP request.
          const req = await collector.waitForRequest((r) => r.path === '/v1/logs', OTLP_WAIT_MS)
          expect(req.headers['x-otlp-token']).toBe('secret-otlp-token')
          expect(req.headers['x-tenant']).toBe('acme')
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
    'OBS-LOG-004: OTEL_EXPORTER_OTLP_LOGS_ENDPOINT is used verbatim (no /v1/logs append)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: A LOGS_ENDPOINT override with a non-standard path, plus a base endpoint
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-override' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `${collector.url}/custom/logs/ingest`,
            OTEL_EXPORTER_OTLP_ENDPOINT: `${collector.url}/should-not-be-used`,
          },
        })
        try {
          // WHEN: A log line is exported
          await fetch(`${server.url}/test/error`)

          // THEN: The request lands at the verbatim override path, and the base
          // endpoint's appended /v1/logs path is never used.
          const req = await collector.waitForRequest(
            (r) => r.path === '/custom/logs/ingest',
            OTLP_WAIT_MS
          )
          expect(req.path).toBe('/custom/logs/ingest')
          expect(collector.requests.some((r) => r.path === '/should-not-be-used/v1/logs')).toBe(
            false
          )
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
    'OBS-LOG-005: export is dual-write — the same line still appears on stdout',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: A server booted with log export enabled
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-dual-write' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { OTEL_EXPORTER_OTLP_ENDPOINT: collector.url },
        })
        try {
          // WHEN: An error-level line is produced and exported
          await fetch(`${server.url}/test/error`)
          const req = await collector.waitForRequest(
            (r) => r.path === '/v1/logs' && holdsTestErrorRecord(r.body),
            OTLP_WAIT_MS
          )

          // THEN: The OTLP record was delivered AND the same line is still on
          // stdout in the existing console format (dual-write, not replace).
          const { records } = collector.parseOtlpLogs(req.body)
          expect(records.some((rec) => (rec as OtlpLogRecord).severityText === 'ERROR')).toBe(true)
          await expect.poll(() => server.output()).toContain('[server] GET /test/error → 500')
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
    'OBS-LOG-006: a debug-level line is exported with severityText DEBUG when LOG_LEVEL=debug',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: A server booted with log export enabled AND LOG_LEVEL=debug, so
      // debug-level lines (here the per-request access log) are both EMITTED (the
      // stdout gate opens) AND eligible for OTLP export. The OTLP runtime's minimum
      // log level must track LOG_LEVEL, not sit at the Info default. The negative
      // direction (default level exports NO debug) is locked by the env/logging unit
      // tests — the single source of truth for the level gate.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-debug' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { OTEL_EXPORTER_OTLP_ENDPOINT: collector.url, LOG_LEVEL: 'debug' },
        })
        try {
          // WHEN: A request produces a debug-level access-log line
          await fetch(`${server.url}/`)

          // THEN: That debug line is exported as an OTLP record with DEBUG severity.
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/logs' && r.body.includes('<-- GET'),
            OTLP_WAIT_MS
          )
          const { records } = collector.parseOtlpLogs(req.body)
          const debugRecord = records.find(
            (rec) =>
              (rec as OtlpLogRecord).severityText === 'DEBUG' &&
              ((rec as OtlpLogRecord).body?.stringValue ?? '').includes('<-- GET')
          )
          expect(debugRecord).toBeDefined()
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
    'OBS-LOG-007: request.id is exported as a structured OTLP attribute (not just body text)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      // GIVEN: log export + LOG_LEVEL=debug, so the per-request access-log line
      // (which carries the request correlation id) is emitted and exported.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-attrs' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: { OTEL_EXPORTER_OTLP_ENDPOINT: collector.url, LOG_LEVEL: 'debug' },
        })
        try {
          // WHEN: a request produces an access-log line carrying [req:<id>]
          await fetch(`${server.url}/`)

          // THEN: the exported record carries request.id as a real OTLP attribute
          // (key/value) for correlation/filtering — not only as substring text.
          const req = await collector.waitForRequest(
            (r) => r.method === 'POST' && r.path === '/v1/logs' && r.body.includes('<-- GET'),
            OTLP_WAIT_MS
          )
          const accessRecord = collector
            .parseOtlpLogs(req.body)
            .records.find((rec) =>
              ((rec as OtlpLogRecord).body?.stringValue ?? '').includes('<-- GET')
            ) as OtlpLogRecord | undefined
          expect(accessRecord).toBeDefined()
          const requestIdAttr = (accessRecord?.attributes ?? []).find(
            (attr) => attr.key === 'request.id'
          )
          expect(requestIdAttr).toBeDefined()
          expect((requestIdAttr?.value?.stringValue ?? '').length).toBeGreaterThan(0)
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
    'OBS-LOG-REGRESSION: full log-export workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)

      // ----------------------------------------------------------------------
      // Scenario A: base endpoint — delivery, resource attrs, headers, dual-write
      // ----------------------------------------------------------------------
      const baseConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-regression-base' }),
        'json'
      )
      const baseCollector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(baseConfigPath, {
          env: {
            OTEL_EXPORTER_OTLP_ENDPOINT: baseCollector.url,
            OTEL_SERVICE_NAME: 'sovrium-e2e',
            OTEL_EXPORTER_OTLP_HEADERS: 'x-otlp-token=secret-otlp-token,x-tenant=acme',
          },
        })
        try {
          await fetch(`${server.url}/test/error`)
          const req = await baseCollector.waitForRequest(
            (r) => r.path === '/v1/logs' && holdsTestErrorRecord(r.body),
            OTLP_WAIT_MS
          )
          const parsed = baseCollector.parseOtlpLogs(req.body)

          await test.step('OBS-LOG-001: error record delivered to /v1/logs', async () => {
            const errorRecord = parsed.records.find(
              (rec) => (rec as OtlpLogRecord).severityText === 'ERROR'
            )
            expect(errorRecord).toBeDefined()
            expect((errorRecord as OtlpLogRecord).body?.stringValue).toContain('/test/error')
          })

          await test.step('OBS-LOG-002: resource identifies service + environment', async () => {
            expect(parsed.resourceAttributes['service.name']).toBe('sovrium-e2e')
            expect(parsed.resourceAttributes['service.version'] ?? '').toMatch(/^\d+\.\d+\.\d+/)
            expect(
              (parsed.resourceAttributes['deployment.environment'] ?? '').length
            ).toBeGreaterThan(0)
          })

          await test.step('OBS-LOG-003: custom OTLP headers passed through', async () => {
            expect(req.headers['x-otlp-token']).toBe('secret-otlp-token')
            expect(req.headers['x-tenant']).toBe('acme')
          })

          await test.step('OBS-LOG-005: dual-write keeps the console line', async () => {
            // Polled: stdout reaches this process over a pipe, independently of
            // the OTLP POST above, so its arrival order is not guaranteed.
            await expect.poll(() => server.output()).toContain('[server] GET /test/error → 500')
          })
        } finally {
          await server.stop()
        }
      } finally {
        await baseCollector.close()
        await cleanupTempConfigFile(baseConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario B: verbatim LOGS_ENDPOINT override
      // ----------------------------------------------------------------------
      const overrideConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-regression-override' }),
        'json'
      )
      const overrideCollector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(overrideConfigPath, {
          env: {
            OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `${overrideCollector.url}/custom/logs/ingest`,
            OTEL_EXPORTER_OTLP_ENDPOINT: `${overrideCollector.url}/should-not-be-used`,
          },
        })
        try {
          await fetch(`${server.url}/test/error`)

          await test.step('OBS-LOG-004: LOGS_ENDPOINT used verbatim (no /v1/logs append)', async () => {
            const req = await overrideCollector.waitForRequest(
              (r) => r.path === '/custom/logs/ingest',
              OTLP_WAIT_MS
            )
            expect(req.path).toBe('/custom/logs/ingest')
            expect(
              overrideCollector.requests.some((r) => r.path === '/should-not-be-used/v1/logs')
            ).toBe(false)
          })
        } finally {
          await server.stop()
        }
      } finally {
        await overrideCollector.close()
        await cleanupTempConfigFile(overrideConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario C: debug-level export gated on LOG_LEVEL=debug
      // ----------------------------------------------------------------------
      const debugConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-log-regression-debug' }),
        'json'
      )
      const debugCollector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(debugConfigPath, {
          env: { OTEL_EXPORTER_OTLP_ENDPOINT: debugCollector.url, LOG_LEVEL: 'debug' },
        })
        try {
          await fetch(`${server.url}/`)

          await test.step('OBS-LOG-006: debug line exported with DEBUG severity', async () => {
            const req = await debugCollector.waitForRequest(
              (r) => r.path === '/v1/logs' && r.body.includes('<-- GET'),
              OTLP_WAIT_MS
            )
            const { records } = debugCollector.parseOtlpLogs(req.body)
            expect(
              records.some(
                (rec) =>
                  (rec as OtlpLogRecord).severityText === 'DEBUG' &&
                  ((rec as OtlpLogRecord).body?.stringValue ?? '').includes('<-- GET')
              )
            ).toBe(true)
          })

          await test.step('OBS-LOG-007: request.id exported as a structured attribute', async () => {
            const req = await debugCollector.waitForRequest(
              (r) => r.path === '/v1/logs' && r.body.includes('<-- GET'),
              OTLP_WAIT_MS
            )
            const accessRecord = debugCollector
              .parseOtlpLogs(req.body)
              .records.find((rec) =>
                ((rec as OtlpLogRecord).body?.stringValue ?? '').includes('<-- GET')
              ) as OtlpLogRecord | undefined
            expect((accessRecord?.attributes ?? []).some((attr) => attr.key === 'request.id')).toBe(
              true
            )
          })
        } finally {
          await server.stop()
        }
      } finally {
        await debugCollector.close()
        await cleanupTempConfigFile(debugConfigPath)
      }
    }
  )
})
