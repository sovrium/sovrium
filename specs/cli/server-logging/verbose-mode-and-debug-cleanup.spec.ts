/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for CLI Server Logging — Verbose Mode And Debug Cleanup
 *
 * Source: src/infrastructure/logging/logger.ts, src/infrastructure/css/compiler.ts,
 *         src/infrastructure/database/schema/schema-initializer.ts,
 *         src/application/use-cases/auth/bootstrap-admin.ts,
 *         src/infrastructure/database/schema/migration-audit-trail.ts
 * User Story: US-CLI-SERVER-LOGGING-VERBOSITY
 *
 * Covers LOG_LEVEL=debug diagnostics, default-level suppression, the
 * migration/checksum trace (revealed at debug level), and raw DEBUG-prefixed dump
 * lines (which never appear, even at debug level).
 */

/**
 * Spawn the CLI server, collect all output until the URL line appears,
 * then kill the process and return the captured output.
 */
async function captureStartupOutput(
  configPath: string,
  options?: { env?: Record<string, string> }
): Promise<string> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  return new Promise<string>((resolve, reject) => {
    const child = spawn(...sovriumArgv(['start', configPath]), {
      env: {
        ...process.env,
        PORT: '0',
        AUTH_SECRET: 'test-secret-for-e2e-testing-32chars',
        // Required when this helper is called with NODE_ENV=production (e.g. CLI-LOG-VERBOSE-004).
        // src/infrastructure/crypto/token-encrypt.ts throws at module load otherwise.
        SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        SOVRIUM_LOCK_DIR: lockDir,
        ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
          SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
        }),
        ...options?.env,
      },
      stdio: 'pipe',
      cwd: dirname(configPath),
    })

    const chunks: string[] = []
    child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
    child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))

    child.on('error', (error) => {
      reject(new Error(`Failed to start CLI: ${error.message}`))
    })

    const interval = setInterval(() => {
      const output = chunks.join('')
      if (output.includes('http://localhost:')) {
        clearInterval(interval)
        child.kill()
        resolve(output)
      }
    }, 100)

    setTimeout(() => {
      clearInterval(interval)
      child.kill()
      const output = chunks.join('')
      if (output.includes('http://localhost:')) {
        resolve(output)
      } else {
        reject(new Error(`Server did not start within 15s. Output:\n${output}`))
      }
    }, 15_000)
  }).finally(() => rm(lockDir, { recursive: true, force: true }).catch(() => {}))
}

test.describe('US-CLI-SERVER-LOGGING-VERBOSITY: Verbose Mode And Debug Cleanup', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-LOG-VERBOSE-001: should show CSS compiler diagnostics in debug mode',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid app config with theme
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'css-debug-test',
          design: {
            colors: {
              primary: '#3B82F6',
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: Starting server with LOG_LEVEL=debug
        const output = await captureStartupOutput(configPath, {
          env: { LOG_LEVEL: 'debug' },
        })

        // THEN: Output contains "[CSS]" diagnostic messages
        expect(output).toContain('[CSS]')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-VERBOSE-002: should show schema initializer details in debug mode',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid app config with DATABASE_URL set
      const databaseUrl = process.env.DATABASE_URL
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'schema-debug-test' }),
        'json'
      )

      try {
        if (databaseUrl) {
          // WHEN: Starting server with LOG_LEVEL=debug and DATABASE_URL
          const output = await captureStartupOutput(configPath, {
            env: { LOG_LEVEL: 'debug', DATABASE_URL: databaseUrl },
          })

          // THEN: Output contains schema initialization step details
          const hasSchemaDebug =
            output.includes('[initializeSchemaInternal]') ||
            output.includes('[executeSchemaInit]') ||
            output.includes('[Schema]')
          expect(hasSchemaDebug).toBe(true)
        } else {
          // WHEN: No DATABASE_URL, schema init is never called (server skips it entirely)
          const output = await captureStartupOutput(configPath, {
            env: { LOG_LEVEL: 'debug', DATABASE_URL: '' },
          })

          // THEN: Debug mode still shows CSS diagnostics (verifying debug level works)
          // Schema init is skipped at server level, so no [Schema] messages appear
          expect(output).toContain('[CSS]')
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-VERBOSE-003: should show bootstrap admin details in debug mode',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: App config with auth enabled
      const databaseUrl = process.env.DATABASE_URL
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'bootstrap-debug-test',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        }),
        'json'
      )

      try {
        if (databaseUrl) {
          // WHEN: Starting server with LOG_LEVEL=debug and DATABASE_URL
          const output = await captureStartupOutput(configPath, {
            env: { LOG_LEVEL: 'debug', DATABASE_URL: databaseUrl },
          })

          // THEN: Output contains "[bootstrap-admin]" messages
          expect(output).toContain('[bootstrap-admin]')
        } else {
          // WHEN: No DATABASE_URL — bootstrap admin may not run but debug output is still present
          // Bootstrap admin logs "No admin bootstrap config found" when no ADMIN_EMAIL env
          const output = await captureStartupOutput(configPath, {
            env: { LOG_LEVEL: 'debug', DATABASE_URL: '' },
          })

          // THEN: Debug mode still shows CSS diagnostics (verifying debug level works)
          // Bootstrap admin may not emit logs without a database, but CSS debug always runs
          expect(output).toContain('[CSS]')
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-VERBOSE-004: should hide debug messages at default log level',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid app config
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'default-level-test',
          design: {
            colors: {
              primary: '#3B82F6',
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: Starting server without LOG_LEVEL (default)
        // Explicitly unset LOG_LEVEL and set NODE_ENV to non-development
        // to ensure debug messages are suppressed
        const output = await captureStartupOutput(configPath, {
          env: { LOG_LEVEL: '', NODE_ENV: 'production' },
        })

        // THEN: Output does NOT contain "[CSS]", "[Schema]", "[bootstrap-admin]" messages
        expect(output).not.toContain('[CSS]')
        expect(output).not.toContain('[Schema]')
        expect(output).not.toContain('[bootstrap-admin]')
        expect(output).not.toContain('[executeSchemaInit]')
        expect(output).not.toContain('[initializeSchemaInternal]')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-VERBOSE-005: LOG_LEVEL=debug reveals demoted migration/checksum trace (not deleted dumps)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app whose migration/checksum path runs and a DATABASE_URL so
      // the audit trail actually executes. The trace lines were demoted from
      // logInfo to logDebug, so they SHOULD reappear at debug level — while the
      // 4 deleted DEBUG dump lines must stay gone.
      const databaseUrl = process.env.DATABASE_URL
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'verbose-migration-trace-test' }),
        'json'
      )

      try {
        if (databaseUrl) {
          // WHEN: Starting with LOG_LEVEL=debug and a real database
          const output = await captureStartupOutput(configPath, {
            env: {
              LOG_LEVEL: 'debug',
              DATABASE_URL: databaseUrl,
              SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            },
          })

          // THEN: At least one demoted migration/checksum trace line is revealed.
          const hasDemotedTrace =
            output.includes('[recordMigration]') ||
            output.includes('[storeSchemaChecksum]') ||
            output.includes('[validateStoredChecksum]')
          expect(hasDemotedTrace).toBe(true)

          // AND: The deleted DEBUG dump lines remain gone even when revealed.
          expect(output).not.toContain('[calculateChecksum] DEBUG')
          expect(output).not.toContain('[storeSchemaChecksum] DEBUG')
          expect(output).not.toContain('[validateStoredChecksum] DEBUG')
        } else {
          // WHEN: No DATABASE_URL is available, the migration audit trail does
          // not run against Postgres — fall back to asserting debug level is
          // genuinely active via the always-present CSS diagnostics, and that
          // the deleted dumps still never appear.
          const output = await captureStartupOutput(configPath, {
            env: {
              LOG_LEVEL: 'debug',
              DATABASE_URL: '',
              SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            },
          })
          expect(output).toContain('[CSS]')
          expect(output).not.toContain('[calculateChecksum] DEBUG')
          expect(output).not.toContain('[storeSchemaChecksum] DEBUG')
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-CLEANUP-001: no DEBUG-prefixed dump leftovers even at LOG_LEVEL=debug',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A minimal app started with LOG_LEVEL=debug — the loudest level.
      // The 4 raw `... DEBUG ...` dump lines in migration-audit-trail.ts are
      // DELETED (not demoted), so they must never print, even here.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'no-debug-dump-leftovers-test' }),
        'json'
      )

      try {
        // WHEN: Starting the server with LOG_LEVEL=debug
        const output = await captureStartupOutput(configPath, {
          env: { LOG_LEVEL: 'debug', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        // THEN: None of the deleted DEBUG dump lines appear at any level.
        expect(output).not.toContain('[calculateChecksum] DEBUG')
        expect(output).not.toContain('[storeSchemaChecksum] DEBUG')
        expect(output).not.toContain('[validateStoredChecksum] DEBUG')
        // The bare "DEBUG -" / "DEBUG " dump fragment must not survive anywhere.
        expect(output).not.toMatch(/\] DEBUG (-|[A-Za-z])/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized integration test covering all @spec
  // scenarios in this file as test.step()s.
  // ==========================================================================
  test(
    'CLI-LOG-VERBOSITY-REGRESSION: full verbose-mode-and-debug-cleanup workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // ----------------------------------------------------------------------
      // Scenario A: default level hides debug; debug level reveals diagnostics
      // ----------------------------------------------------------------------
      const verboseConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'regression-verbose',
          design: { colors: { primary: '#3B82F6' } },
        }),
        'json'
      )
      try {
        await test.step('CLI-LOG-VERBOSE-004: default mode hides debug messages', async () => {
          const prodOutput = await captureStartupOutput(verboseConfigPath, {
            env: { LOG_LEVEL: '', NODE_ENV: 'production' },
          })
          // Intent: default LOG_LEVEL in production must hide [DEBUG] diagnostics
          // (which use module-bracket prefixes like [CSS], [Schema], [bootstrap-admin]).
          // Legitimate [WARN]/[ERROR]/[INFO] lines that happen to mention the same
          // module names are NOT debug spam. Match only on `[DEBUG] [<module>]` so we
          // don't conflate warnings with debug noise.
          expect(prodOutput).not.toMatch(/\[DEBUG\] \[CSS\]/)
          expect(prodOutput).not.toMatch(/\[DEBUG\] \[Schema\]/)
          expect(prodOutput).not.toMatch(/\[DEBUG\] \[bootstrap-admin\]/)
          expect(prodOutput).not.toMatch(/\[DEBUG\] \[executeSchemaInit\]/)
          expect(prodOutput).not.toMatch(/\[DEBUG\] \[initializeSchemaInternal\]/)
        })

        await test.step('CLI-LOG-VERBOSE-001: LOG_LEVEL=debug reveals CSS diagnostics', async () => {
          const debugOutput = await captureStartupOutput(verboseConfigPath, {
            env: { LOG_LEVEL: 'debug' },
          })
          expect(debugOutput).toContain('[CSS]')
        })

        await test.step('CLI-LOG-VERBOSE-002: schema initializer details in debug mode', async () => {
          const databaseUrl = process.env.DATABASE_URL
          if (databaseUrl) {
            const debugOutput = await captureStartupOutput(verboseConfigPath, {
              env: { LOG_LEVEL: 'debug', DATABASE_URL: databaseUrl },
            })
            const hasSchemaDebug =
              debugOutput.includes('[initializeSchemaInternal]') ||
              debugOutput.includes('[executeSchemaInit]') ||
              debugOutput.includes('[Schema]')
            expect(hasSchemaDebug).toBe(true)
          } else {
            const debugOutput = await captureStartupOutput(verboseConfigPath, {
              env: { LOG_LEVEL: 'debug', DATABASE_URL: '' },
            })
            expect(debugOutput).toContain('[CSS]')
          }
        })

        await test.step('CLI-LOG-VERBOSE-003: bootstrap admin details in debug mode', async () => {
          const databaseUrl = process.env.DATABASE_URL
          if (databaseUrl) {
            const authConfigPath = await createTempConfigFile(
              JSON.stringify({
                name: 'regression-bootstrap-debug',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
              }),
              'json'
            )
            try {
              const debugOutput = await captureStartupOutput(authConfigPath, {
                env: { LOG_LEVEL: 'debug', DATABASE_URL: databaseUrl },
              })
              expect(debugOutput).toContain('[bootstrap-admin]')
            } finally {
              await cleanupTempConfigFile(authConfigPath)
            }
          } else {
            const debugOutput = await captureStartupOutput(verboseConfigPath, {
              env: { LOG_LEVEL: 'debug', DATABASE_URL: '' },
            })
            expect(debugOutput).toContain('[CSS]')
          }
        })
      } finally {
        await cleanupTempConfigFile(verboseConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario B: DEBUG dump cleanup + demoted-trace reveal at debug level
      // ----------------------------------------------------------------------
      const debugConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'regression-debug-cleanup' }),
        'json'
      )
      try {
        const debugOutput = await captureStartupOutput(debugConfigPath, {
          env: { LOG_LEVEL: 'debug', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        await test.step('CLI-LOG-CLEANUP-001: no DEBUG-prefixed dump leftovers even at debug level', async () => {
          expect(debugOutput).not.toContain('[calculateChecksum] DEBUG')
          expect(debugOutput).not.toContain('[storeSchemaChecksum] DEBUG')
          expect(debugOutput).not.toContain('[validateStoredChecksum] DEBUG')
          expect(debugOutput).not.toMatch(/\] DEBUG (-|[A-Za-z])/)
        })

        await test.step('CLI-LOG-VERBOSE-005: debug reveals demoted migration trace (not deleted dumps)', async () => {
          // Without a Postgres DATABASE_URL the migration audit trail does not run,
          // so assert debug level is genuinely active (CSS diagnostics present) and
          // that the deleted DEBUG dump lines remain absent. With a real database the
          // demoted [recordMigration]/[storeSchemaChecksum]/[validateStoredChecksum]
          // trace surfaces; the @spec CLI-LOG-VERBOSE-005 covers that branch exhaustively.
          const databaseUrl = process.env.DATABASE_URL
          if (databaseUrl) {
            const dbDebugOutput = await captureStartupOutput(debugConfigPath, {
              env: {
                LOG_LEVEL: 'debug',
                DATABASE_URL: databaseUrl,
                SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
              },
            })
            const hasDemotedTrace =
              dbDebugOutput.includes('[recordMigration]') ||
              dbDebugOutput.includes('[storeSchemaChecksum]') ||
              dbDebugOutput.includes('[validateStoredChecksum]')
            expect(hasDemotedTrace).toBe(true)
            expect(dbDebugOutput).not.toContain('[calculateChecksum] DEBUG')
          } else {
            expect(debugOutput).toContain('[CSS]')
            expect(debugOutput).not.toContain('[calculateChecksum] DEBUG')
          }
        })
      } finally {
        await cleanupTempConfigFile(debugConfigPath)
      }
    }
  )
})
