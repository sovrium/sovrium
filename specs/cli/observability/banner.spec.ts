/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { startTelemetryServer } from '@/specs/fixtures/telemetry'

/**
 * E2E Tests for Observability Export — Startup Banner
 *
 * Source: src/infrastructure/server/startup-degradation-phases.ts
 *         (collectTelemetryPhases), src/domain/models/process-env/telemetry/telemetry.ts
 * User Story: US-INFRASTRUCTURE-OBSERVABILITY-BANNER
 *
 * When telemetry is active the startup banner gains a `✓ Telemetry:` line per
 * signal, naming the destination HOST ONLY — the DSN key and OTLP header values
 * are never printed. A disabled signal contributes no line. The test collector's
 * host is 127.0.0.1; the DSN key is `testkey`.
 */

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-BANNER: Telemetry destinations in the startup banner', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-BANNER-001: error reporting prints a host-only banner line with the DSN key masked',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: A server booted with error reporting enabled
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-banner-errors' }),
        'json'
      )
      const server = await startTelemetryServer(configPath, {
        env: { SENTRY_DSN: 'http://testkey@127.0.0.1:9/1' },
      })
      try {
        // THEN: The banner names the errors destination host only, and the DSN
        // key never appears in stdout.
        expect(server.startupOutput).toMatch(/✓ Telemetry: errors → 127\.0\.0\.1/)
        expect(server.startupOutput).not.toContain('testkey')
      } finally {
        await server.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'OBS-BANNER-002: log export prints an (OTLP) banner line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: A server booted with log export enabled
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-banner-logs' }),
        'json'
      )
      const server = await startTelemetryServer(configPath, {
        env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' },
      })
      try {
        // THEN: The banner names the logs destination host and tags it (OTLP).
        expect(server.startupOutput).toMatch(/✓ Telemetry: logs → 127\.0\.0\.1.*\(OTLP\)/)
      } finally {
        await server.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'OBS-BANNER-003: performance prints the sample percentage',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: A server booted with performance sampling at rate 0.1
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-banner-performance' }),
        'json'
      )
      const server = await startTelemetryServer(configPath, {
        env: { SENTRY_DSN: 'http://testkey@127.0.0.1:9/1', SENTRY_TRACES_SAMPLE_RATE: '0.1' },
      })
      try {
        // THEN: The banner shows the performance destination host and the 10% rate.
        expect(server.startupOutput).toMatch(
          /✓ Telemetry: performance → 127\.0\.0\.1.*\(10% sampled\)/
        )
      } finally {
        await server.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'OBS-BANNER-004: OTLP header secret values never appear in stdout',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: A server booted with log export and a secret OTLP header
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-banner-header-mask' }),
        'json'
      )
      const server = await startTelemetryServer(configPath, {
        env: {
          OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9',
          OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer super-secret-header-token',
        },
      })
      try {
        // THEN: The logs line is shown (host only) but the header token is masked.
        expect(server.startupOutput).toContain('Telemetry: logs')
        expect(server.startupOutput).not.toContain('super-secret-header-token')
      } finally {
        await server.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'OBS-BANNER-005: all three signals print together with every secret masked',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: A server booted with errors, logs, and performance all on
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-banner-all' }),
        'json'
      )
      const server = await startTelemetryServer(configPath, {
        env: {
          SENTRY_DSN: 'http://testkey@127.0.0.1:9/1',
          SENTRY_TRACES_SAMPLE_RATE: '0.1',
          OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9',
          OTEL_EXPORTER_OTLP_HEADERS: 'x-token=super-secret-header-token',
        },
      })
      try {
        // THEN: All three `✓ Telemetry:` lines appear and no secret leaks to stdout.
        expect(server.startupOutput).toMatch(/✓ Telemetry: errors →/)
        expect(server.startupOutput).toMatch(/✓ Telemetry: logs →.*\(OTLP\)/)
        expect(server.startupOutput).toMatch(/✓ Telemetry: performance →.*\(10% sampled\)/)
        expect(server.startupOutput).not.toContain('testkey')
        expect(server.startupOutput).not.toContain('super-secret-header-token')
      } finally {
        await server.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized workflow: a single all-signals boot covers
  // every banner assertion as a test.step().
  // ==========================================================================
  test(
    'OBS-BANNER-REGRESSION: full telemetry-banner workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(45_000)

      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-banner-regression' }),
        'json'
      )
      const server = await startTelemetryServer(configPath, {
        env: {
          SENTRY_DSN: 'http://testkey@127.0.0.1:9/1',
          SENTRY_TRACES_SAMPLE_RATE: '0.1',
          OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9',
          OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer super-secret-header-token',
        },
      })
      try {
        const banner = server.startupOutput

        await test.step('OBS-BANNER-001: errors line, DSN key masked', async () => {
          expect(banner).toMatch(/✓ Telemetry: errors → 127\.0\.0\.1/)
          expect(banner).not.toContain('testkey')
        })

        await test.step('OBS-BANNER-002: logs line tagged (OTLP)', async () => {
          expect(banner).toMatch(/✓ Telemetry: logs → 127\.0\.0\.1.*\(OTLP\)/)
        })

        await test.step('OBS-BANNER-003: performance line with sample percentage', async () => {
          expect(banner).toMatch(/✓ Telemetry: performance → 127\.0\.0\.1.*\(10% sampled\)/)
        })

        await test.step('OBS-BANNER-004: OTLP header value masked', async () => {
          expect(banner).not.toContain('super-secret-header-token')
        })

        await test.step('OBS-BANNER-005: all three lines present, no secret leaks', async () => {
          expect(banner).toMatch(/✓ Telemetry: errors →/)
          expect(banner).toMatch(/✓ Telemetry: logs →/)
          expect(banner).toMatch(/✓ Telemetry: performance →/)
          expect(banner).not.toContain('testkey')
          expect(banner).not.toContain('super-secret-header-token')
        })
      } finally {
        await server.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )
})
