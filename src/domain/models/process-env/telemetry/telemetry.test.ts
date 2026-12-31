/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isErrorReportingEnabled,
  isLogExportEnabled,
  isMetricsExportEnabled,
  isPerformanceEnabled,
  parseTelemetryConfig,
} from './telemetry'

const DSN = 'http://testkey@127.0.0.1:9/1'

describe('parseTelemetryConfig — default off', () => {
  test('an empty environment resolves every signal to off', () => {
    const config = parseTelemetryConfig({})
    expect(isErrorReportingEnabled(config)).toBe(false)
    expect(isLogExportEnabled(config)).toBe(false)
    expect(isMetricsExportEnabled(config)).toBe(false)
    expect(isPerformanceEnabled(config)).toBe(false)
    expect(config.traces).toBeUndefined()
  })

  test('empty-string gate values count as unset (off), not malformed', () => {
    const config = parseTelemetryConfig({
      SENTRY_DSN: '',
      SENTRY_TRACES_SAMPLE_RATE: '',
      OTEL_EXPORTER_OTLP_ENDPOINT: '',
    })
    expect(isErrorReportingEnabled(config)).toBe(false)
    expect(isLogExportEnabled(config)).toBe(false)
    expect(isMetricsExportEnabled(config)).toBe(false)
    expect(isPerformanceEnabled(config)).toBe(false)
  })
})

describe('parseTelemetryConfig — error reporting', () => {
  test('a valid DSN enables error reporting with the resolved environment', () => {
    const config = parseTelemetryConfig({ SENTRY_DSN: DSN, SENTRY_ENVIRONMENT: 'staging' })
    expect(isErrorReportingEnabled(config)).toBe(true)
    expect(config.errorReporting?.dsn.publicKey).toBe('testkey')
    expect(config.errorReporting?.environment).toBe('staging')
  })

  test('environment falls back to NODE_ENV then development', () => {
    expect(
      parseTelemetryConfig({ SENTRY_DSN: DSN, NODE_ENV: 'production' }).errorReporting?.environment
    ).toBe('production')
    expect(parseTelemetryConfig({ SENTRY_DSN: DSN }).errorReporting?.environment).toBe(
      'development'
    )
  })

  test('a malformed DSN throws naming SENTRY_DSN', () => {
    expect(() => parseTelemetryConfig({ SENTRY_DSN: 'not-a-valid-dsn' })).toThrow(/SENTRY_DSN/)
  })
})

describe('parseTelemetryConfig — performance', () => {
  test('a sample rate in (0,1] with a DSN enables performance', () => {
    const config = parseTelemetryConfig({ SENTRY_DSN: DSN, SENTRY_TRACES_SAMPLE_RATE: '0.1' })
    expect(isPerformanceEnabled(config)).toBe(true)
    expect(config.performance?.sampleRate).toBe(0.1)
  })

  test('rate 0 disables performance', () => {
    const config = parseTelemetryConfig({ SENTRY_DSN: DSN, SENTRY_TRACES_SAMPLE_RATE: '0' })
    expect(isPerformanceEnabled(config)).toBe(false)
  })

  test('a valid rate without a DSN does not enable performance', () => {
    const config = parseTelemetryConfig({ SENTRY_TRACES_SAMPLE_RATE: '1' })
    expect(isPerformanceEnabled(config)).toBe(false)
  })

  test('an out-of-range rate throws naming the variable', () => {
    expect(() => parseTelemetryConfig({ SENTRY_DSN: DSN, SENTRY_TRACES_SAMPLE_RATE: '2' })).toThrow(
      /SENTRY_TRACES_SAMPLE_RATE/
    )
    expect(() =>
      parseTelemetryConfig({ SENTRY_DSN: DSN, SENTRY_TRACES_SAMPLE_RATE: 'abc' })
    ).toThrow(/SENTRY_TRACES_SAMPLE_RATE/)
  })
})

describe('parseTelemetryConfig — log export', () => {
  test('a base endpoint appends /v1/logs', () => {
    const config = parseTelemetryConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318' })
    expect(config.logExport?.endpoint).toBe('http://127.0.0.1:4318/v1/logs')
    expect(config.logExport?.host).toBe('127.0.0.1')
  })

  test('a trailing slash on the base endpoint does not double up', () => {
    const config = parseTelemetryConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318/' })
    expect(config.logExport?.endpoint).toBe('http://127.0.0.1:4318/v1/logs')
  })

  test('the LOGS_ENDPOINT override is used verbatim and wins over the base', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'http://127.0.0.1:4318/custom/logs',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318/should-not-be-used',
    })
    expect(config.logExport?.endpoint).toBe('http://127.0.0.1:4318/custom/logs')
  })

  test('OTEL_SERVICE_NAME and headers are captured (split on the first = only)', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
      OTEL_SERVICE_NAME: 'sovrium-e2e',
      OTEL_EXPORTER_OTLP_HEADERS: 'x-tenant=acme,Authorization=Bearer key=with=equals',
    })
    expect(config.logExport?.serviceName).toBe('sovrium-e2e')
    expect(config.logExport?.headers['x-tenant']).toBe('acme')
    expect(config.logExport?.headers['Authorization']).toBe('Bearer key=with=equals')
  })
})

describe('parseTelemetryConfig — metrics export', () => {
  // Metrics are armed by OTEL_EXPORTER_OTLP_METRICS_ENDPOINT and by
  // nothing else. If the base endpoint armed them too, metrics would be welded
  // to logs — an operator could not silence one without losing the other.
  test('the base endpoint alone arms logs but NOT metrics', () => {
    const config = parseTelemetryConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318' })
    expect(isMetricsExportEnabled(config)).toBe(false)
    expect(config.metricsExport).toBeUndefined()
    // POSITIVE CONTROL: the base variable is not being ignored wholesale — it
    // still arms log export, so the assertion above is about the metrics gate
    // and not about a config that failed to parse.
    expect(isLogExportEnabled(config)).toBe(true)
  })

  test('the metrics endpoint arms metrics and defaults the interval to 10000ms', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:4318/v1/metrics',
    })
    expect(isMetricsExportEnabled(config)).toBe(true)
    expect(config.metricsExport?.endpoint).toBe('http://127.0.0.1:4318/v1/metrics')
    expect(config.metricsExport?.host).toBe('127.0.0.1')
    expect(config.metricsExport?.exportIntervalMs).toBe(10_000)
  })

  test('the metrics endpoint is used verbatim — no /v1/metrics is appended', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:4318/custom/metrics',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318/should-not-be-used',
    })
    // Verbatim, and the base endpoint contributes nothing to it.
    expect(config.metricsExport?.endpoint).toBe('http://127.0.0.1:4318/custom/metrics')
  })

  test('a trailing slash survives — the endpoint is not normalised', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:4318/v1/metrics/',
    })
    expect(config.metricsExport?.endpoint).toBe('http://127.0.0.1:4318/v1/metrics/')
  })

  test('OTEL_METRIC_EXPORT_INTERVAL overrides the default poll interval', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:4318/v1/metrics',
      OTEL_METRIC_EXPORT_INTERVAL: '500',
    })
    expect(config.metricsExport?.exportIntervalMs).toBe(500)
  })

  test('a non-positive / non-numeric interval throws naming the variable', () => {
    expect(() =>
      parseTelemetryConfig({
        OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:4318/v1/metrics',
        OTEL_METRIC_EXPORT_INTERVAL: '0',
      })
    ).toThrow(/OTEL_METRIC_EXPORT_INTERVAL/)
    expect(() =>
      parseTelemetryConfig({
        OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:4318/v1/metrics',
        OTEL_METRIC_EXPORT_INTERVAL: 'abc',
      })
    ).toThrow(/OTEL_METRIC_EXPORT_INTERVAL/)
  })

  test('the interval is inert while metrics are off — a bad value cannot abort boot', () => {
    // The interval is read only once an endpoint has armed the signal, so a
    // malformed value on an instance that never exports metrics is dead config
    // rather than a boot failure.
    expect(() =>
      parseTelemetryConfig({
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
        OTEL_METRIC_EXPORT_INTERVAL: '0',
      })
    ).not.toThrow()
  })

  test('OTEL_SERVICE_NAME and headers are captured for the metrics resource', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:4318/v1/metrics',
      OTEL_SERVICE_NAME: 'sovrium-e2e',
      OTEL_EXPORTER_OTLP_HEADERS: 'x-tenant=acme,Authorization=Bearer key=with=equals',
    })
    expect(config.metricsExport?.serviceName).toBe('sovrium-e2e')
    expect(config.metricsExport?.headers['x-tenant']).toBe('acme')
    expect(config.metricsExport?.headers['Authorization']).toBe('Bearer key=with=equals')
  })

  test('the metrics endpoint alone arms metrics without arming log export', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:4318/v1/metrics',
    })
    expect(isMetricsExportEnabled(config)).toBe(true)
    expect(isLogExportEnabled(config)).toBe(false)
  })
})

describe('parseTelemetryConfig — dormant traces', () => {
  test('an explicit traces endpoint is captured with its resource identity', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
      OTEL_SERVICE_NAME: 'sovrium-e2e',
      OTEL_EXPORTER_OTLP_HEADERS: 'x-tenant=acme',
      NODE_ENV: 'production',
    })
    expect(config.traces?.endpoint).toBe('http://127.0.0.1:4318/v1/traces')
    expect(config.traces?.serviceName).toBe('sovrium-e2e')
    expect(config.traces?.environment).toBe('production')
    expect(config.traces?.headers['x-tenant']).toBe('acme')
  })

  test('a base OTLP endpoint alone does NOT arm traces (explicit endpoint required)', () => {
    const config = parseTelemetryConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318' })
    expect(config.traces).toBeUndefined()
  })

  test('an armed traces endpoint defaults to the low ratio sampler + the tracer flush default', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
    })
    expect(config.traces?.sampler).toBe('parentbased_traceidratio')
    expect(config.traces?.sampleRatio).toBe(0.1)
    expect(config.traces?.scheduleDelayMs).toBeUndefined()
  })

  test('OTEL_TRACES_SAMPLER=always_on collapses to a sample ratio of 1', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
      OTEL_TRACES_SAMPLER: 'always_on',
      OTEL_BSP_SCHEDULE_DELAY: '500',
    })
    expect(config.traces?.sampler).toBe('always_on')
    expect(config.traces?.sampleRatio).toBe(1)
    expect(config.traces?.scheduleDelayMs).toBe(500)
  })

  test('OTEL_TRACES_SAMPLER=always_off collapses to a sample ratio of 0', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
      OTEL_TRACES_SAMPLER: 'always_off',
    })
    expect(config.traces?.sampleRatio).toBe(0)
  })

  test('a ratio sampler honors OTEL_TRACES_SAMPLER_ARG', () => {
    const config = parseTelemetryConfig({
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
      OTEL_TRACES_SAMPLER: 'traceidratio',
      OTEL_TRACES_SAMPLER_ARG: '0.5',
    })
    expect(config.traces?.sampleRatio).toBe(0.5)
  })

  test('an unknown sampler name aborts the boot (fail-loud)', () => {
    expect(() =>
      parseTelemetryConfig({
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
        OTEL_TRACES_SAMPLER: 'bogus',
      })
    ).toThrow(/OTEL_TRACES_SAMPLER/)
  })

  test('an out-of-range sampler arg aborts the boot (fail-loud)', () => {
    expect(() =>
      parseTelemetryConfig({
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
        OTEL_TRACES_SAMPLER_ARG: '2',
      })
    ).toThrow(/OTEL_TRACES_SAMPLER_ARG/)
  })

  test('a non-positive flush delay aborts the boot (fail-loud)', () => {
    expect(() =>
      parseTelemetryConfig({
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
        OTEL_BSP_SCHEDULE_DELAY: '0',
      })
    ).toThrow(/OTEL_BSP_SCHEDULE_DELAY/)
  })
})
