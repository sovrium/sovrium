/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  captureCliOutput,
} from '@/specs/fixtures'
import {
  createTelemetryCollector,
  startTelemetryServer,
  TELEMETRY_OFF,
} from '@/specs/fixtures/telemetry'

/**
 * E2E Tests for Observability Export — Default-Off & Fail-Loud Validation
 *
 * Source: src/domain/models/process-env/telemetry/telemetry.ts (parseTelemetryConfig),
 *         src/domain/models/process-env/telemetry/sentry-dsn.ts (parseSentryDsn),
 *         validateTelemetryConfiguration in startServer
 * User Story: US-INFRASTRUCTURE-OBSERVABILITY-DEFAULT-OFF
 *
 * With no telemetry env set, the engine emits nothing and prints no banner line
 * (opt-in absence is silence). A set-but-malformed value (bad DSN, out-of-range
 * sample rate) aborts boot with an actionable, variable-naming message. An unset
 * variable is never an error.
 */

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-DEFAULT-OFF: Silent by default, fail-loud on misconfiguration', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'OBS-OFF-001: with no telemetry env, a server error produces zero outbound telemetry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server booted with NO telemetry env, plus an idle collector
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-off-silent' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath)
        try {
          // WHEN: A server error is triggered (which would emit telemetry if on)
          await fetch(`${server.url}/test/error`)
          await new Promise((r) => setTimeout(r, 750))

          // THEN: The collector received nothing — every signal is silent.
          expect(collector.requests).toHaveLength(0)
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
    'OBS-OFF-002: with no telemetry env, the startup banner prints no Telemetry line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: A server booted with NO telemetry env
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-off-banner' }),
        'json'
      )
      const server = await startTelemetryServer(configPath)
      try {
        // THEN: There is no `Telemetry` line at all — silence, not a warning.
        expect(server.startupOutput).not.toContain('Telemetry')
      } finally {
        await server.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'OBS-OFF-003: a malformed SENTRY_DSN aborts boot with an actionable message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config to boot with a set-but-malformed SENTRY_DSN
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-off-bad-dsn' }),
        'json'
      )
      try {
        // WHEN: The server is started with a DSN that does not parse
        const { output, exitCode } = await captureCliOutput(configPath, {
          env: { ...TELEMETRY_OFF, SENTRY_DSN: 'not-a-valid-dsn', PORT: '0' },
        })

        // THEN: Boot aborts (non-zero exit) with a message naming SENTRY_DSN.
        expect(exitCode).not.toBeNull()
        expect(exitCode).not.toBe(0)
        expect(output).toContain('SENTRY_DSN')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'OBS-OFF-004: an out-of-range SENTRY_TRACES_SAMPLE_RATE aborts boot with an actionable message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config to boot with a valid DSN but a sample rate outside (0,1]
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-off-bad-rate' }),
        'json'
      )
      try {
        // WHEN: The server is started with SENTRY_TRACES_SAMPLE_RATE=2
        const { output, exitCode } = await captureCliOutput(configPath, {
          env: {
            ...TELEMETRY_OFF,
            SENTRY_DSN: 'http://testkey@127.0.0.1:9/1',
            SENTRY_TRACES_SAMPLE_RATE: '2',
            PORT: '0',
          },
        })

        // THEN: Boot aborts (non-zero exit) with a message naming the variable.
        expect(exitCode).not.toBeNull()
        expect(exitCode).not.toBe(0)
        expect(output).toContain('SENTRY_TRACES_SAMPLE_RATE')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized workflow covering every @spec above.
  // ==========================================================================
  test(
    'OBS-OFF-REGRESSION: full default-off and fail-loud workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)

      // ----------------------------------------------------------------------
      // Scenario A: silent by default (zero telemetry + no banner line)
      // ----------------------------------------------------------------------
      const silentConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-off-regression-silent' }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(silentConfigPath)
        try {
          await fetch(`${server.url}/test/error`)
          await new Promise((r) => setTimeout(r, 750))

          await test.step('OBS-OFF-001: no outbound telemetry with no env', async () => {
            expect(collector.requests).toHaveLength(0)
          })

          await test.step('OBS-OFF-002: no Telemetry banner line with no env', async () => {
            expect(server.startupOutput).not.toContain('Telemetry')
          })
        } finally {
          await server.stop()
        }
      } finally {
        await collector.close()
        await cleanupTempConfigFile(silentConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario B: fail-loud on a malformed DSN
      // ----------------------------------------------------------------------
      const badDsnConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-off-regression-bad-dsn' }),
        'json'
      )
      try {
        await test.step('OBS-OFF-003: malformed SENTRY_DSN aborts boot', async () => {
          const { output, exitCode } = await captureCliOutput(badDsnConfigPath, {
            env: { ...TELEMETRY_OFF, SENTRY_DSN: 'not-a-valid-dsn', PORT: '0' },
          })
          expect(exitCode).not.toBeNull()
          expect(exitCode).not.toBe(0)
          expect(output).toContain('SENTRY_DSN')
        })
      } finally {
        await cleanupTempConfigFile(badDsnConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario C: fail-loud on an out-of-range sample rate
      // ----------------------------------------------------------------------
      const badRateConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'obs-off-regression-bad-rate' }),
        'json'
      )
      try {
        await test.step('OBS-OFF-004: out-of-range SENTRY_TRACES_SAMPLE_RATE aborts boot', async () => {
          const { output, exitCode } = await captureCliOutput(badRateConfigPath, {
            env: {
              ...TELEMETRY_OFF,
              SENTRY_DSN: 'http://testkey@127.0.0.1:9/1',
              SENTRY_TRACES_SAMPLE_RATE: '2',
              PORT: '0',
            },
          })
          expect(exitCode).not.toBeNull()
          expect(exitCode).not.toBe(0)
          expect(output).toContain('SENTRY_TRACES_SAMPLE_RATE')
        })
      } finally {
        await cleanupTempConfigFile(badRateConfigPath)
      }
    }
  )
})
