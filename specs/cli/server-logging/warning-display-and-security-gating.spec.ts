/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures'
import { getTemplateManager, generateTestDatabaseName } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for CLI Server Logging — Warning Display And Security Gating
 *
 * Source: src/infrastructure/server/server.ts, src/infrastructure/email/email-config.ts,
 *         src/infrastructure/process/env.ts, src/infrastructure/crypto/token-encrypt.ts
 * User Story: US-CLI-SERVER-LOGGING-WARNINGS
 *
 * Covers the ⚠ warning phase lines, their ordering before success phases, and the
 * "silent in dev, loud in prod via banner" security-warning gating.
 *
 * CLI-LOG-WARNINGS-005 and the 006 companion cover the encryption key, which is
 * provisioned per install: 005 asserts that a keyless boot is clean, and the 006
 * companion that a keyless server comes up with a real secret on disk.
 *
 * NOTE: this helper deliberately does NOT inject SOVRIUM_ENCRYPTION_KEY by default —
 * the warning-gating specs need to control whether the key is present, so each test
 * supplies its own env. AUTH_SECRET is provided so an auth-enabled config can boot.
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

// --------------------------------------------------------------------------
// Open sign-up exposure (CLI-LOG-WARNINGS-013..016). One knowledge-base app,
// varied one property at a time. Sign-up is opened explicitly (`true`) unless
// a spec closes it (`false`) or leaves the key out (`'omitted'`, the engine
// default, closed). Every table declares all four operations,
// because an omitted operation is open by default and would widen the list
// of exposed operations the warning is asserted to name.
// --------------------------------------------------------------------------
const knowledgeBaseApp = (overrides: {
  readonly allowSignUp?: boolean | 'omitted'
  readonly documentsRead?: 'authenticated' | readonly string[]
  readonly notesGrantsMember?: boolean
}) =>
  JSON.stringify({
    name: 'open-signup-exposure-test',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'editor', description: 'Can write documents' }],
      ...(overrides.allowSignUp === 'omitted'
        ? {}
        : { allowSignUp: overrides.allowSignUp ?? true }),
    },
    tables: [
      {
        id: 1,
        name: 'documents',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: {
          read: overrides.documentsRead ?? 'authenticated',
          create: ['editor'],
          update: ['editor'],
          delete: ['editor'],
        },
      },
      {
        id: 2,
        name: 'notes',
        fields: [{ id: 1, name: 'body', type: 'long-text' }],
        permissions:
          (overrides.notesGrantsMember ?? true)
            ? { read: ['member'], create: ['member'], update: ['editor'], delete: ['admin'] }
            : { read: ['editor'], create: ['editor'], update: ['editor'], delete: ['admin'] },
      },
      {
        id: 3,
        name: 'payroll',
        fields: [{ id: 1, name: 'salary', type: 'decimal' }],
        permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
      },
    ],
  })
const exposureEnv = { DATABASE_URL: '', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY }
const exposureLine = (output: string): string =>
  output.split('\n').find((line) => line.includes('Open sign-up')) ?? ''

// --------------------------------------------------------------------------
// Public-origin posture lines (CLI-LOG-WARNINGS-018..020). Each boots a bare
// email-and-password app and reads the ⚠ rows of the banner.
// --------------------------------------------------------------------------
const postureApp = (name: string): string =>
  JSON.stringify({ name, auth: { strategies: [{ type: 'emailAndPassword' }] } })
const postureEnv = {
  NODE_ENV: '',
  DATABASE_URL: '',
  SMTP_HOST: '',
  EMAIL_PROVIDER: '',
  SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
} as const
/** The banner rows that carry the ⚠ marker AND name `needle`. */
const warningRowsNaming = (output: string, needle: string): readonly string[] =>
  output.split('\n').filter((line) => line.includes('⚠') && line.includes(needle))

test.describe('US-CLI-SERVER-LOGGING-WARNINGS: Warning Display And Security Gating', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-LOG-WARNINGS-001: should show SMTP warning with ⚠ prefix when email is load-bearing and not configured',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: App config whose only way in is a magic link, and no SMTP_HOST.
      //
      // `magicLink` rather than a bare `emailAndPassword`: with a magic link, email
      // IS the credential — no SMTP means nobody can sign in at all, which is a
      // degradation the operator has to be told about at boot. Bare
      // `emailAndPassword` is the opposite case and has its own criterion
      // (CLI-LOG-WARNINGS-008): passwords work without SMTP, and the recovery links
      // that would need it are pruned, so there is nothing to warn about.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'smtp-warning-test',
          auth: {
            strategies: [{ type: 'magicLink' }],
          },
        }),
        'json'
      )

      try {
        // WHEN: Starting server via CLI without SMTP_HOST env var
        const output = await captureStartupOutput(configPath, {
          env: { SMTP_HOST: '' },
        })

        // THEN: Output contains the generic "email disabled" warning with ⚠ prefix
        expect(output).toContain(
          'Email sending disabled — SMTP not configured (set SMTP_HOST to enable)'
        )
        expect(output).toContain('⚠')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-007: should NOT show the SMTP warning when no email capability is configured',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: App config with OAuth-only auth (no email-sending capability)
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'smtp-no-warning-test',
          auth: {
            strategies: [{ type: 'oauth', providers: ['google'] }],
          },
        }),
        'json'
      )

      try {
        // WHEN: Starting server via CLI without SMTP_HOST env var
        const output = await captureStartupOutput(configPath, {
          env: { SMTP_HOST: '' },
        })

        // THEN: No email-disabled warning is emitted — email is not needed
        expect(output).not.toContain('Email sending disabled')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-002: should report the SQLite database phase when DATABASE_URL is not set',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: App config without DATABASE_URL environment variable
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'db-warning-test' }),
        'json'
      )

      try {
        // WHEN: Starting server via CLI without DATABASE_URL
        const output = await captureStartupOutput(configPath, {
          env: { DATABASE_URL: '' },
        })

        // THEN: With no DATABASE_URL, the server boots on the zero-config SQLite
        // default — a real database reported as a checkmark success phase, NOT a
        // skip warning.
        expect(output).toMatch(/✓ Database: SQLite/)
        expect(output).not.toContain('DATABASE_URL not set (skipping database)')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-003: should display warnings before success phases',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: App config that triggers both warnings and success phases.
      //
      // `magicLink` for the same reason as CLI-LOG-WARNINGS-001: it is the strategy
      // for which email is load-bearing, so it is what produces a ⚠ line to order. A
      // bare `emailAndPassword` app emits none (CLI-LOG-WARNINGS-008), which would
      // leave this ordering criterion with nothing to measure.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'warning-order-test',
          auth: {
            strategies: [{ type: 'magicLink' }],
          },
        }),
        'json'
      )

      try {
        // WHEN: Starting server via CLI
        const output = await captureStartupOutput(configPath, {
          env: { DATABASE_URL: '', SMTP_HOST: '' },
        })

        // THEN: All ⚠ lines appear before all ✓ lines in output
        // Find positions of warning and success markers
        const warningLines: number[] = []
        const successLines: number[] = []
        const lines = output.split('\n')

        lines.forEach((line, index) => {
          if (line.includes('⚠')) {
            warningLines.push(index)
          }
          if (line.includes('✓')) {
            successLines.push(index)
          }
        })

        // There should be at least one warning and one success
        expect(warningLines.length).toBeGreaterThan(0)
        expect(successLines.length).toBeGreaterThan(0)

        // All warnings should come before all successes
        const lastWarningLine = Math.max(...warningLines)
        const firstSuccessLine = Math.min(...successLines)
        expect(lastWarningLine).toBeLessThan(firstSuccessLine)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-004: dev/unset NODE_ENV suppresses the insecure-env warning, banner still clean',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A minimal app with NODE_ENV unset — the everyday local setup.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'dev-insecure-env-suppression-test' }),
        'json'
      )

      try {
        // WHEN: Starting the server with NODE_ENV unset
        const output = await captureStartupOutput(configPath, {
          env: { NODE_ENV: '', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        // THEN: The warnIfInsecureEnv() warning is suppressed when NODE_ENV is unset/dev
        expect(output).not.toContain('NODE_ENV is not set')
        expect(output).not.toContain('CSRF protection and secure cookies are')

        // THEN: Suppression does NOT swallow the normal banner — it stays clean
        expect(output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(output).toMatch(/✓ Mode: development/)
        expect(output).toMatch(/→ http:\/\/localhost:\d+/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-005: a keyless boot runs on a provisioned key with no key warning, and SOVRIUM_ALLOW_DEV_KEY changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)

      // GIVEN: A minimal app with NO SOVRIUM_ENCRYPTION_KEY.
      //
      // A keyless local boot produces clean output, on a real secret provisioned for
      // this install.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'keyless-boot-clean-output-test' }),
        'json'
      )

      try {
        // WHEN: Starting the server with no encryption key and no opt-out
        const withoutFlag = await captureStartupOutput(configPath, {
          env: { NODE_ENV: '', SOVRIUM_ENCRYPTION_KEY: '', SOVRIUM_ALLOW_DEV_KEY: '' },
        })

        // THEN: It boots on a provisioned key. The positive assertion is what
        // stops the two negatives below from being vacuous — without it they
        // would also hold for a server that never started.
        expect(withoutFlag).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(withoutFlag).toMatch(/→ http:\/\/localhost:\d+/)
        expect(withoutFlag).toMatch(/Encryption key:/i)

        // AND: No dev-fallback warning, because there is no dev fallback.
        expect(withoutFlag).not.toContain('[crypto] SOVRIUM_ENCRYPTION_KEY not set')
        expect(withoutFlag).not.toContain('deterministic dev fallback')

        // WHEN: The same boot is repeated WITH the removed opt-out set, a variable the
        // engine does not read
        const withFlag = await captureStartupOutput(configPath, {
          env: { NODE_ENV: '', SOVRIUM_ENCRYPTION_KEY: '', SOVRIUM_ALLOW_DEV_KEY: '1' },
        })

        // THEN: The flag is inert — same clean boot, no warning, and the key is still
        // the provisioned one.
        expect(withFlag).toMatch(/→ http:\/\/localhost:\d+/)
        expect(withFlag).toMatch(/Encryption key:/i)
        expect(withFlag).not.toContain('deterministic dev fallback')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-006: production banner shows "✓ Mode: production" (key set) and a keyless server provisions its own key',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: A production server WITH a valid encryption key boots cleanly.
      const okConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'prod-mode-banner-test' }),
        'json'
      )

      try {
        await test.step('prod banner shows "✓ Mode: production" with no security warnings', async () => {
          // WHEN: Starting a production server with the encryption key set
          const output = await captureStartupOutput(okConfigPath, {
            env: {
              NODE_ENV: 'production',
              SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            },
          })

          // THEN: The banner reports production mode...
          expect(output).toMatch(/✓ Mode: production/)
          expect(output).not.toContain('✓ Mode: development')

          // THEN: ...and with all prerequisites met, NO security ⚠ warning appears.
          // Asserted on the warning marker itself rather than on the bare substring
          // `SOVRIUM_ENCRYPTION_KEY`. The banner names the key's provenance on a SUCCESS
          // line (`✓ Encryption key: from SOVRIUM_ENCRYPTION_KEY`, CLI-ZEROCONF-008), so
          // the variable's name alone is not a warning.
          expect(output).not.toContain('⚠')
          expect(output).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
          expect(output).not.toContain('NODE_ENV is not set')
        })
      } finally {
        await cleanupTempConfigFile(okConfigPath)
      }

      // Companion: a missing encryption key is PROVISIONED, not refused.
      //
      // A real per-install secret is generated and persisted, so a fresh install
      // needs no key from the operator: boot succeeds, and the secret exists
      // afterwards.
      const provisionConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'missing-key-provisioned-test' }),
        'json'
      )
      const provisionDir = dirname(provisionConfigPath)

      try {
        await test.step('WARNINGS-006 companion: a keyless server provisions its own key and boots', async () => {
          // WHEN: Starting with NODE_ENV unset and no encryption key
          // (`captureStartupOutput` inherits the worker's key, so it is
          // explicitly blanked here to reproduce the keyless scenario)
          const output = await captureStartupOutput(provisionConfigPath, {
            env: { NODE_ENV: '', SOVRIUM_ENCRYPTION_KEY: '', SOVRIUM_ALLOW_DEV_KEY: '' },
          })

          // THEN: The server comes up and says where its key came from.
          expect(output).toMatch(/→ http:\/\/localhost:\d+/)
          expect(output).toMatch(/Encryption key:.*generated at/i)

          // AND: No refusal, and no advice to set an opt-out.
          expect(output).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
          expect(output).not.toContain('SOVRIUM_ALLOW_DEV_KEY')

          // AND: A real secret is on disk, owner-only, beside the database it
          // protects. Asserting the file rather than only the banner is what
          // makes this a claim about the deployment rather than about a string.
          const keyFile = join(provisionDir, '.sovrium', 'encryption-key')
          const contents = await readFile(keyFile, 'utf-8')
          expect(contents.trim()).toMatch(/^[0-9a-f]{64}$/)
          expect((await stat(keyFile)).mode & 0o777).toBe(0o600)
        })
      } finally {
        await cleanupTempConfigFile(provisionConfigPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-008: should NOT show the SMTP warning for a bare emailAndPassword app',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Email/password auth with nothing that makes email load-bearing —
      // no `requireEmailVerification`, no email-OTP template, no `email`
      // automation action — and no SMTP_HOST.
      //
      // Passwords are the credential here; email is only ever a convenience.
      // Sovrium already prunes the recovery links that would need SMTP when it
      // is unconfigured, so nothing in the running app is degraded and there is
      // nothing for the operator to act on. A warning that survives the
      // condition it described is noise, and the boot banner is precisely where
      // noise costs the most: it trains an operator to skim past the ⚠ block.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'smtp-not-load-bearing-test',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        }),
        'json'
      )

      try {
        // WHEN: Starting the server with SMTP deliberately unconfigured
        const output = await captureStartupOutput(configPath, {
          env: { SMTP_HOST: '', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        // THEN: No email-disabled warning...
        expect(output).not.toContain('Email sending disabled')

        // AND: The server came up regardless — the positive control that makes
        // the absence above a claim about the gate rather than about a boot
        // that never reached the banner.
        expect(output).toMatch(/✓ Server ready in/)
        expect(output).toMatch(/→ http:\/\/localhost:\d+/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-009: should warn that AI is disabled when the config uses AI and AI_PROVIDER is unset',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app that declares an agent — a surface that cannot do its job
      // without a provider. With `AI_PROVIDER` unset the agent still boots, but
      // INERT (DEC-057): discoverable, not runnable. That silence is exactly
      // the failure worth naming at boot, because from the outside an inert
      // agent looks identical to a working one until someone tries to use it.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'ai-disabled-warning-test',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'assistant',
              role: 'member',
              systemPrompt: 'You are a helpful in-app assistant.',
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: Starting the server with no AI provider chosen. All three AI
        // env vars are blanked EXPLICITLY: this file's helper spreads
        // `process.env` into the child, so a worker that inherited an
        // `AI_PROVIDER` from the shell or from a sibling fixture would make the
        // whole criterion silently test the configured path instead.
        const output = await captureStartupOutput(configPath, {
          env: {
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            AI_PROVIDER: '',
            AI_BASE_URL: '',
            AI_API_KEY: '',
          },
        })

        // THEN: The banner names the missing variable and what it costs — both
        // halves, because "AI disabled" alone leaves the operator to guess
        // whether their agents crashed or their ai-* columns went null.
        expect(output).toContain(
          '⚠ AI disabled — AI_PROVIDER not set (agents are inert, ai-* fields fall back to their baseline)'
        )

        // AND: The app still boots. The warning is a degradation notice, never
        // a refusal — a template deployed without an AI key must come up as a
        // working app with the assistant switched off.
        expect(output).toMatch(/✓ Server ready in/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-010: should NOT warn about AI when the config uses no AI surface',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with no agent, no `ai-*` field, no `ai` automation action
      // and no AI page component. `AI_PROVIDER` being unset takes nothing away
      // from it, so the warning would describe a capability the app never asked
      // for — which is the same reasoning that keeps the SMTP warning off an
      // OAuth-only app (CLI-LOG-WARNINGS-007).
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'ai-not-used-no-warning-test' }),
        'json'
      )

      try {
        // WHEN: Starting the server with the same blanked AI environment
        const output = await captureStartupOutput(configPath, {
          env: {
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            AI_PROVIDER: '',
            AI_BASE_URL: '',
            AI_API_KEY: '',
          },
        })

        // THEN: No AI warning in any form...
        expect(output).not.toContain('AI disabled')

        // AND: The server came up — the positive control for the absence.
        expect(output).toMatch(/✓ Server ready in/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-011: warns about an ephemeral encryption key only when an app declaring connections keeps its data in an external database',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      // GIVEN: an app declaring a connection — the only thing that writes a
      // token encrypted with the root secret — and one declaring none. Without
      // a connection, a key regenerated on every boot costs nothing, because
      // nothing durable was sealed with the old one.
      const connectionsConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'ephemeral-key-with-connections-test',
          connections: [
            { name: 'billing', type: 'bearer', props: { token: 'sealed-with-the-root-secret' } },
          ],
        }),
        'json'
      )
      const plainConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'ephemeral-key-no-connections-test' }),
        'json'
      )
      const dataDirs: string[] = []
      const freshDataDir = async (): Promise<string> => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-data-ephemeral-'))
        dataDirs.push(dir)
        return dir
      }

      try {
        // Both engines, in one test. The PostgreSQL boot is the subject: its
        // database is a real, reachable server (the suite's container, cloned
        // per test) that OUTLIVES the data directory the key is generated into
        // — so a key lost with that directory strands every sealed token. The
        // SQLite boot is the paired control: there the database file lives in
        // the same data directory as the key, so both are lost together and
        // there is nothing to warn about.
        for (const dialect of ['postgres', 'sqlite'] as const) {
          const databaseUrl =
            dialect === 'postgres'
              ? await (
                  await getTemplateManager()
                ).duplicateTemplate(generateTestDatabaseName(testInfo))
              : ''

          // WHEN: booting with no key supplied, so the root secret is generated
          // on this boot into a fresh data dir
          const withConnections = await captureStartupOutput(connectionsConfigPath, {
            env: {
              DATABASE_URL: databaseUrl,
              SOVRIUM_ENCRYPTION_KEY: '',
              SOVRIUM_DATA_DIR: await freshDataDir(),
            },
          })

          // THEN: every boot really generated its key — the provenance line is
          // the positive control that makes each absence below the gate rather
          // than a boot that reused a persisted key
          expect(withConnections, `${dialect}: key provenance`).toMatch(
            /Encryption key:.*generated at/i
          )

          if (dialect === 'postgres') {
            // ...and with an external database, the banner says the stored
            // connection tokens are about to become unreadable
            expect(withConnections, 'postgres: ephemeral-key warning').toContain(
              'Encryption key was generated on this boot'
            )
          } else {
            expect(withConnections, 'sqlite: no ephemeral-key warning').not.toContain(
              'Encryption key was generated on this boot'
            )
          }

          // WHEN: the same boot for an app that declares no connection
          const withoutConnections = await captureStartupOutput(plainConfigPath, {
            env: {
              DATABASE_URL: dialect === 'postgres' ? databaseUrl : '',
              SOVRIUM_ENCRYPTION_KEY: '',
              SOVRIUM_DATA_DIR: await freshDataDir(),
            },
          })

          // THEN: silence on either engine, with the key still generated
          expect(withoutConnections, `${dialect}: key provenance`).toMatch(
            /Encryption key:.*generated at/i
          )
          expect(withoutConnections, `${dialect}: no warning without connections`).not.toContain(
            'Encryption key was generated on this boot'
          )
        }
      } finally {
        await Promise.all(
          dataDirs.map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {}))
        )
        await cleanupTempConfigFile(connectionsConfigPath)
        await cleanupTempConfigFile(plainConfigPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-012: a first boot that bootstraps an admin from the environment names that admin instead of reporting none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app that declares its own role, as the mcp-server template
      // does, booted on an empty data directory (SQLite in the temp dir)
      const appWithCustomRole = JSON.stringify({
        name: 'first-boot-admin-test',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor', description: 'Can write documents' }],
        },
      })
      const bootstrappedPath = await createTempConfigFile(appWithCustomRole, 'json')
      const unbootstrappedPath = await createTempConfigFile(appWithCustomRole, 'json')
      try {
        // WHEN: the first boot carries the admin bootstrap variables
        const bootstrapped = await captureStartupOutput(bootstrappedPath, {
          env: {
            DATABASE_URL: '',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            AUTH_ADMIN_EMAIL: 'owner@first-boot.example',
            AUTH_ADMIN_PASSWORD: 'Correct-Horse-Battery-9',
          },
        })

        // THEN: the banner names the admin that boot created, and never says there is none
        expect(bootstrapped).toContain('Admin: owner@first-boot.example')
        expect(bootstrapped).not.toContain('No admin user')

        // AND (positive control): the same first boot without the variables says no admin exists
        const unbootstrapped = await captureStartupOutput(unbootstrappedPath, {
          env: {
            DATABASE_URL: '',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            AUTH_ADMIN_EMAIL: '',
            AUTH_ADMIN_PASSWORD: '',
          },
        })
        expect(unbootstrapped).toContain('No admin user')
      } finally {
        await cleanupTempConfigFile(bootstrappedPath)
        await cleanupTempConfigFile(unbootstrappedPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-013: open sign-up warns at boot, naming the new-account role and each table it can reach',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: sign-up opened and new accounts on the default
      // role `member`; documents readable by any signed-in user, notes readable
      // and writable by `member`, payroll reserved to admins
      const configPath = await createTempConfigFile(knowledgeBaseApp({}), 'json')
      try {
        // WHEN: the server boots
        const output = await captureStartupOutput(configPath, { env: exposureEnv })

        // THEN: one warning line names the role and the exposed tables with their operations
        const line = exposureLine(output)
        expect(line).toContain('⚠')
        expect(line).toContain("'member'")
        expect(output).toContain('documents (read)')
        expect(output).toContain('notes (read, create)')

        // AND: the table no new account can reach is not named
        expect(output).not.toContain('payroll')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-014: the open sign-up warning is absent when allowSignUp is false or omitted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same tables, with sign-up opened, closed, and not mentioned
      const openPath = await createTempConfigFile(knowledgeBaseApp({}), 'json')
      const closedPath = await createTempConfigFile(
        knowledgeBaseApp({ allowSignUp: false }),
        'json'
      )
      const omittedPath = await createTempConfigFile(
        knowledgeBaseApp({ allowSignUp: 'omitted' }),
        'json'
      )
      try {
        // WHEN: all three boot
        const open = await captureStartupOutput(openPath, { env: exposureEnv })
        const closed = await captureStartupOutput(closedPath, { env: exposureEnv })
        const omitted = await captureStartupOutput(omittedPath, { env: exposureEnv })

        // THEN (positive control): the open app warns
        expect(exposureLine(open)).toContain('⚠')

        // AND: the closed app, whose tables are identical, does not
        expect(closed).toMatch(/✓ Server ready in/)
        expect(closed).not.toContain('Open sign-up')

        // AND: neither does the app that never mentions sign-up, closed by default
        expect(omitted).toMatch(/✓ Server ready in/)
        expect(omitted).not.toContain('Open sign-up')
      } finally {
        await cleanupTempConfigFile(openPath)
        await cleanupTempConfigFile(closedPath)
        await cleanupTempConfigFile(omittedPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-015: the open sign-up warning is absent when no table grants the new-account role anything',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: sign-up open, every table reserved to `editor` or `admin`; and
      // the same app with documents readable by `member` again
      const scopedPath = await createTempConfigFile(
        knowledgeBaseApp({ documentsRead: ['editor'], notesGrantsMember: false }),
        'json'
      )
      const oneTableOpenPath = await createTempConfigFile(
        knowledgeBaseApp({ documentsRead: ['member'], notesGrantsMember: false }),
        'json'
      )
      try {
        // WHEN: both boot
        const scoped = await captureStartupOutput(scopedPath, { env: exposureEnv })
        const oneTableOpen = await captureStartupOutput(oneTableOpenPath, { env: exposureEnv })

        // THEN (positive control): granting `member` read on one table is enough to warn
        expect(exposureLine(oneTableOpen)).toContain('⚠')
        expect(oneTableOpen).toContain('documents (read)')

        // AND: with nothing granted to `member`, sign-up exposes nothing and the banner is silent
        expect(scoped).toMatch(/✓ Server ready in/)
        expect(scoped).not.toContain('Open sign-up')
      } finally {
        await cleanupTempConfigFile(scopedPath)
        await cleanupTempConfigFile(oneTableOpenPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-016: the open sign-up warning names both ways to close the exposure',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the exposed knowledge-base app
      const configPath = await createTempConfigFile(knowledgeBaseApp({}), 'json')
      try {
        // WHEN: the server boots
        const output = await captureStartupOutput(configPath, { env: exposureEnv })

        // THEN: the warning says how to close sign-up, and how to scope the tables instead
        expect(exposureLine(output)).toContain('⚠')
        expect(output).toContain('auth.allowSignUp: false')
        expect(output).toMatch(/restrict[^\n]*permissions/i)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  /**
   * CLI-LOG-WARNINGS-017 — an agent granted `email.send`. Without SMTP, every
   * email the agent is given to send would silently not go out.
   */
  test(
    'CLI-LOG-WARNINGS-017: should show the SMTP warning when an agent is granted email.send and SMTP is not configured',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an agent granted the email.send action, and nothing else that
      // makes email load-bearing — no magic link, no OTP, no email automation
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'smtp-agent-email-test',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'mailer',
              role: 'member',
              systemPrompt: 'Email each requester when their ticket closes.',
              tools: { tables: ['tickets'], actions: ['email.send'] },
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: starting the server with SMTP unconfigured
        const output = await captureStartupOutput(configPath, {
          env: { SMTP_HOST: '', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        // THEN: the email-disabled warning is shown with its ⚠ prefix
        expect(output).toMatch(/⚠[^\n]*Email sending disabled/)

        // AND: the server still came up — SMTP is environment, never a refusal
        expect(output).toMatch(/✓ Server ready in/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-018: a loopback server behind a declared reverse proxy with no BASE_URL warns once, naming BASE_URL and TRUSTED_PROXY_HOPS',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a server on the loopback socket, published by a reverse proxy on the
      // same machine (TRUSTED_PROXY_HOPS=1), whose operator never set BASE_URL — so
      // the server cannot know the address its visitors use.
      const configPath = await createTempConfigFile(postureApp('proxied-loopback-test'), 'json')

      try {
        // WHEN: it starts
        const output = await captureStartupOutput(configPath, {
          env: { ...postureEnv, BASE_URL: '', TRUSTED_PROXY_HOPS: '1' },
        })

        // THEN: exactly one ⚠ row names the proxy declaration, and it tells the
        // operator what to set — BASE_URL — rather than staying silent because
        // the socket happens to be loopback
        const rows = warningRowsNaming(output, 'TRUSTED_PROXY_HOPS')
        expect(rows, `no ⚠ row names TRUSTED_PROXY_HOPS:\n${output}`).toHaveLength(1)
        expect(rows[0]).toContain('BASE_URL')

        // AND: the server still came up — a posture warning is never a refusal
        expect(output).toMatch(/✓ Server ready in/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-019: on a public origin, an app with password sign-in and no mail transport warns that email is disabled, naming SMTP_HOST',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a bare email-and-password app — the shape CLI-LOG-WARNINGS-008
      // keeps quiet on a developer machine — deployed behind a public https
      // origin with no SMTP_HOST and no EMAIL_PROVIDER. Every password reset
      // its users ask for is dropped.
      const configPath = await createTempConfigFile(postureApp('public-no-smtp-test'), 'json')

      try {
        // WHEN: it starts
        const output = await captureStartupOutput(configPath, {
          env: { ...postureEnv, BASE_URL: 'https://app.example.com', TRUSTED_PROXY_HOPS: '1' },
        })

        // THEN: one ⚠ row says outgoing email is disabled and names SMTP_HOST
        const rows = warningRowsNaming(output, 'Email sending disabled')
        expect(rows, `no email-disabled ⚠ row on a public origin:\n${output}`).toHaveLength(1)
        expect(rows[0]).toContain('SMTP_HOST')

        // AND: the server still came up
        expect(output).toMatch(/✓ Server ready in/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-020: an https BASE_URL with no TRUSTED_PROXY_HOPS warns that every visitor shares one rate-limit address, and the line goes away once a proxy is declared',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a public https origin. Sovrium does not terminate TLS itself, so
      // something in front of it does — and with TRUSTED_PROXY_HOPS unset the
      // server reads the client address off the socket, which is that proxy's
      // address for every visitor alike.
      const configPath = await createTempConfigFile(postureApp('https-no-hops-test'), 'json')

      try {
        // WHEN: it starts with no proxy declared
        const output = await captureStartupOutput(configPath, {
          env: {
            ...postureEnv,
            SMTP_HOST: 'smtp.example.com',
            BASE_URL: 'https://app.example.com',
          },
        })

        // THEN: exactly one ⚠ row names TRUSTED_PROXY_HOPS and the shared
        // rate-limit address it causes
        const rows = warningRowsNaming(output, 'TRUSTED_PROXY_HOPS')
        expect(rows, `no ⚠ row names TRUSTED_PROXY_HOPS:\n${output}`).toHaveLength(1)
        expect(rows[0]).toContain('rate-limit')

        // WHEN: the same server starts with the proxy declared
        const declared = await captureStartupOutput(configPath, {
          env: {
            ...postureEnv,
            SMTP_HOST: 'smtp.example.com',
            BASE_URL: 'https://app.example.com',
            TRUSTED_PROXY_HOPS: '1',
          },
        })

        // THEN: the line is gone, and the banner itself is intact — the
        // positive control that keeps the absence from passing on a dead boot
        expect(declared).toMatch(/✓ Server ready in/)
        expect(warningRowsNaming(declared, 'TRUSTED_PROXY_HOPS')).toHaveLength(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-WARNINGS-021: a multi-language app with no BASE_URL prints the hreflang advice as one ⚠ banner row, never as a stamped Warning line above the banner',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a bakery's site in English and French, started with no BASE_URL,
      // so pages without an absolute canonical publish no hreflang alternates
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'orchard-bakery',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Orchard Bakery' },
              components: [{ type: 'text', element: 'h1', content: 'Orchard Bakery' }],
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: it starts with `sovrium start`, outside any dev session
        const output = await captureStartupOutput(configPath, {
          env: { ...postureEnv, BASE_URL: '', SOVRIUM_DEV_MODE: '' },
        })

        // THEN: the banner is intact (the positive control) and carries exactly
        // one ⚠ row naming BASE_URL and the hreflang alternates it costs
        expect(output).toMatch(/✓ Server ready in/)
        const rows = warningRowsNaming(output, 'hreflang')
        expect(rows, `no ⚠ row names hreflang:\n${output}`).toHaveLength(1)
        expect(rows[0]).toContain('BASE_URL')

        // AND: the row sits inside the banner, below its header and above its
        // `→` locator, not as a journal line printed before the banner
        const lines = output.split('\n')
        const header = lines.findIndex((line) => /orchard-bakery v\S+ \(Sovrium v/.test(line))
        const row = lines.findIndex((line) => line.includes('⚠') && line.includes('hreflang'))
        const locator = lines.findIndex((line) => /^\s+→ /.test(line))
        expect(row).toBeGreaterThan(header)
        expect(row).toBeLessThan(locator)
        expect(header).toBeGreaterThanOrEqual(0)

        // AND: no stamped `[seo]` warning line is printed anywhere
        expect(output).not.toContain('[seo]')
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
    'CLI-LOG-WARNINGS-REGRESSION: full warning-display-and-security-gating workflow',
    { tag: ['@regression', '@domain:cli'] },
    async ({}, testInfo) => {
      // ----------------------------------------------------------------------
      // Scenario A: missing-config warnings (auth enabled, no DATABASE_URL/SMTP)
      // ----------------------------------------------------------------------
      // `magicLink` is the strategy for which email is LOAD-BEARING, so it is what
      // produces the ⚠ line that -001 asserts and -003 orders. A bare
      // `emailAndPassword` app emits none — that is its own criterion, exercised as
      // its own step below.
      const warningConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'regression-warnings',
          auth: { strategies: [{ type: 'magicLink' }] },
        }),
        'json'
      )
      try {
        const warningOutput = await captureStartupOutput(warningConfigPath, {
          env: { DATABASE_URL: '', SMTP_HOST: '' },
        })

        await test.step('CLI-LOG-WARNINGS-001: email-disabled SMTP warning with ⚠ prefix', async () => {
          expect(warningOutput).toContain(
            'Email sending disabled — SMTP not configured (set SMTP_HOST to enable)'
          )
          expect(warningOutput).toContain('⚠')
        })

        await test.step('CLI-LOG-WARNINGS-002: SQLite database phase when DATABASE_URL unset', async () => {
          // No DATABASE_URL → the zero-config SQLite default. SQLite is a real
          // database, so it is a checkmark success phase, not a skip warning.
          expect(warningOutput).toMatch(/✓ Database: SQLite/)
          expect(warningOutput).not.toContain('DATABASE_URL not set (skipping database)')
        })

        await test.step('CLI-LOG-WARNINGS-003: warnings appear before success phases', async () => {
          const lines = warningOutput.split('\n')
          const warningLines: number[] = []
          const successLines: number[] = []
          lines.forEach((line, index) => {
            if (line.includes('⚠')) warningLines.push(index)
            if (line.includes('✓')) successLines.push(index)
          })
          expect(warningLines.length).toBeGreaterThan(0)
          expect(successLines.length).toBeGreaterThan(0)
          expect(Math.max(...warningLines)).toBeLessThan(Math.min(...successLines))
        })

        await test.step('CLI-LOG-WARNINGS-007: email-disabled warning omitted when no email capability is configured', async () => {
          // OAuth-only auth declares no email-sending capability, so the
          // email-disabled warning must NOT appear even without SMTP_HOST.
          const oauthConfigPath = await createTempConfigFile(
            JSON.stringify({
              name: 'regression-no-email',
              auth: { strategies: [{ type: 'oauth', providers: ['google'] }] },
            }),
            'json'
          )
          try {
            const oauthOutput = await captureStartupOutput(oauthConfigPath, {
              env: { SMTP_HOST: '' },
            })
            expect(oauthOutput).not.toContain('Email sending disabled')
          } finally {
            await cleanupTempConfigFile(oauthConfigPath)
          }
        })
      } finally {
        await cleanupTempConfigFile(warningConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario B: security-warning gating (silent in dev, loud in prod)
      // ----------------------------------------------------------------------
      const gatingConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'regression-security-gating' }),
        'json'
      )
      try {
        // Dev capture: NODE_ENV unset and NO encryption key. The server boots on a key
        // it provisions for itself.
        const devOutput = await captureStartupOutput(gatingConfigPath, {
          env: { NODE_ENV: '', SOVRIUM_ENCRYPTION_KEY: '', SOVRIUM_ALLOW_DEV_KEY: '' },
        })

        await test.step('CLI-LOG-WARNINGS-004: insecure-env warning suppressed in dev/unset', async () => {
          expect(devOutput).not.toContain('NODE_ENV is not set')
          expect(devOutput).not.toContain('CSRF protection and secure cookies are')
        })

        await test.step('CLI-LOG-WARNINGS-005: a keyless boot is clean, and SOVRIUM_ALLOW_DEV_KEY changes nothing', async () => {
          expect(devOutput).toMatch(/→ http:\/\/localhost:\d+/)
          expect(devOutput).toMatch(/Encryption key:/i)
          expect(devOutput).not.toContain('[crypto] SOVRIUM_ENCRYPTION_KEY not set')
          expect(devOutput).not.toContain('deterministic dev fallback')

          const withFlag = await captureStartupOutput(gatingConfigPath, {
            env: { NODE_ENV: '', SOVRIUM_ENCRYPTION_KEY: '', SOVRIUM_ALLOW_DEV_KEY: '1' },
          })
          expect(withFlag).toMatch(/→ http:\/\/localhost:\d+/)
          expect(withFlag).not.toContain('deterministic dev fallback')
        })

        await test.step('CLI-LOG-WARNINGS-006: production banner, and a keyless server provisions its own key and boots', async () => {
          // Key set → clean production banner, no security warning.
          const prodOutput = await captureStartupOutput(gatingConfigPath, {
            env: { NODE_ENV: 'production', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
          })
          expect(prodOutput).toMatch(/✓ Mode: production/)
          expect(prodOutput).not.toContain('NODE_ENV is not set')

          // Key missing → the server provisions one and comes up.
          expect(devOutput).toMatch(/Encryption key:.*generated at/i)
          expect(devOutput).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
          const keyFile = join(dirname(gatingConfigPath), '.sovrium', 'encryption-key')
          expect((await readFile(keyFile, 'utf-8')).trim()).toMatch(/^[0-9a-f]{64}$/)
          expect((await stat(keyFile)).mode & 0o777).toBe(0o600)
        })
      } finally {
        await cleanupTempConfigFile(gatingConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario C: the config-gated warnings — a degradation notice appears
      // only when the config declares the surface it degrades. One app that
      // uses AI but not load-bearing email, and one that uses neither.
      // ----------------------------------------------------------------------
      const usesAiConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'regression-uses-ai',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'assistant',
              role: 'member',
              systemPrompt: 'You are a helpful in-app assistant.',
            },
          ],
        }),
        'json'
      )
      const usesNeitherConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'regression-uses-neither' }),
        'json'
      )
      const mailerConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'regression-agent-email',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'mailer',
              role: 'member',
              systemPrompt: 'Email each requester when their ticket closes.',
              tools: { tables: ['tickets'], actions: ['email.send'] },
            },
          ],
        }),
        'json'
      )
      // All three AI vars blanked explicitly: this file's helper spreads
      // `process.env` into the child, so an inherited `AI_PROVIDER` would make
      // both steps below test the configured path instead.
      const noAiEnv = { AI_PROVIDER: '', AI_BASE_URL: '', AI_API_KEY: '' }
      try {
        const usesAiOutput = await captureStartupOutput(usesAiConfigPath, {
          env: { ...noAiEnv, SMTP_HOST: '', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        await test.step('CLI-LOG-WARNINGS-008: no email-disabled warning for a bare emailAndPassword app', async () => {
          expect(usesAiOutput).not.toContain('Email sending disabled')
          expect(usesAiOutput).toMatch(/✓ Server ready in/)
        })

        await test.step('CLI-LOG-WARNINGS-009: AI-disabled warning when the config uses AI and AI_PROVIDER is unset', async () => {
          expect(usesAiOutput).toContain(
            '⚠ AI disabled — AI_PROVIDER not set (agents are inert, ai-* fields fall back to their baseline)'
          )
        })

        await test.step('CLI-LOG-WARNINGS-010: no AI warning when the config uses no AI surface', async () => {
          const usesNeitherOutput = await captureStartupOutput(usesNeitherConfigPath, {
            env: { ...noAiEnv, SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
          })
          expect(usesNeitherOutput).not.toContain('AI disabled')
          expect(usesNeitherOutput).toMatch(/✓ Server ready in/)
        })

        await test.step('CLI-LOG-WARNINGS-017: email-disabled warning when an agent is granted email.send', async () => {
          const mailerOutput = await captureStartupOutput(mailerConfigPath, {
            env: { ...noAiEnv, SMTP_HOST: '', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
          })
          expect(mailerOutput).toMatch(/⚠[^\n]*Email sending disabled/)
          expect(mailerOutput).toMatch(/✓ Server ready in/)
        })
      } finally {
        await cleanupTempConfigFile(usesAiConfigPath)
        await cleanupTempConfigFile(usesNeitherConfigPath)
        await cleanupTempConfigFile(mailerConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario D: the ephemeral-key warning — only for an app whose sealed
      // connection tokens live in a database that outlives the data directory.
      // ----------------------------------------------------------------------
      await test.step('CLI-LOG-WARNINGS-011: the ephemeral-key warning names an external database holding connection tokens', async () => {
        const sealedConfigPath = await createTempConfigFile(
          JSON.stringify({
            name: 'regression-ephemeral-key',
            connections: [
              { name: 'billing', type: 'bearer', props: { token: 'sealed-with-the-root-secret' } },
            ],
          }),
          'json'
        )
        const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-ephemeral-regression-'))
        try {
          const databaseUrl = await (
            await getTemplateManager()
          ).duplicateTemplate(generateTestDatabaseName(testInfo))
          const output = await captureStartupOutput(sealedConfigPath, {
            env: {
              DATABASE_URL: databaseUrl,
              SOVRIUM_ENCRYPTION_KEY: '',
              SOVRIUM_DATA_DIR: dataDir,
            },
          })
          expect(output).toMatch(/Encryption key:.*generated at/i)
          expect(output).toContain('Encryption key was generated on this boot')
        } finally {
          await rm(dataDir, { recursive: true, force: true }).catch(() => {})
          await cleanupTempConfigFile(sealedConfigPath)
        }
      })

      {
        const { adminPath, openPath, closedPath, omittedPath, scopedPath } =
          await test.step('CLI-LOG-WARNINGS-REGRESSION-2: first-boot admin line and open sign-up exposure warning', async () => {
            const adminPath = await createTempConfigFile(
              JSON.stringify({
                name: 'regression-first-boot-admin',
                auth: {
                  strategies: [{ type: 'emailAndPassword' }],
                  roles: [{ name: 'editor', description: 'Can write documents' }],
                },
              }),
              'json'
            )
            const openPath = await createTempConfigFile(knowledgeBaseApp({}), 'json')
            const closedPath = await createTempConfigFile(
              knowledgeBaseApp({ allowSignUp: false }),
              'json'
            )
            const omittedPath = await createTempConfigFile(
              knowledgeBaseApp({ allowSignUp: 'omitted' }),
              'json'
            )
            const scopedPath = await createTempConfigFile(
              knowledgeBaseApp({ documentsRead: ['editor'], notesGrantsMember: false }),
              'json'
            )
            return { adminPath, openPath, closedPath, omittedPath, scopedPath }
          })

        try {
          await test.step('CLI-LOG-WARNINGS-012: a first boot that bootstraps an admin from the environment names that admin instead of reporting none', async () => {
            const output = await captureStartupOutput(adminPath, {
              env: {
                ...exposureEnv,
                AUTH_ADMIN_EMAIL: 'owner@first-boot.example',
                AUTH_ADMIN_PASSWORD: 'Correct-Horse-Battery-9',
              },
            })
            expect(output).toContain('Admin: owner@first-boot.example')
            expect(output).not.toContain('No admin user')
          })

          const open = await captureStartupOutput(openPath, { env: exposureEnv })

          await test.step('CLI-LOG-WARNINGS-013: open sign-up warns at boot, naming the new-account role and each table it can reach', async () => {
            expect(exposureLine(open)).toContain("'member'")
            expect(open).toContain('documents (read)')
            expect(open).toContain('notes (read, create)')
            expect(open).not.toContain('payroll')
          })

          await test.step('CLI-LOG-WARNINGS-014: the open sign-up warning is absent when allowSignUp is false or omitted', async () => {
            const closed = await captureStartupOutput(closedPath, { env: exposureEnv })
            expect(closed).toMatch(/✓ Server ready in/)
            expect(closed).not.toContain('Open sign-up')
            const omitted = await captureStartupOutput(omittedPath, { env: exposureEnv })
            expect(omitted).toMatch(/✓ Server ready in/)
            expect(omitted).not.toContain('Open sign-up')
          })

          await test.step('CLI-LOG-WARNINGS-015: the open sign-up warning is absent when no table grants the new-account role anything', async () => {
            const scoped = await captureStartupOutput(scopedPath, { env: exposureEnv })
            expect(scoped).toMatch(/✓ Server ready in/)
            expect(scoped).not.toContain('Open sign-up')
          })

          await test.step('CLI-LOG-WARNINGS-016: the open sign-up warning names both ways to close the exposure', async () => {
            expect(open).toContain('auth.allowSignUp: false')
            expect(open).toMatch(/restrict[^\n]*permissions/i)
          })
        } finally {
          await cleanupTempConfigFile(adminPath)
          await cleanupTempConfigFile(openPath)
          await cleanupTempConfigFile(closedPath)
          await cleanupTempConfigFile(omittedPath)
          await cleanupTempConfigFile(scopedPath)
        }
      }

      // ----------------------------------------------------------------------
      // Scenario: public-origin posture lines — one bare email-and-password
      // app, four boots that differ only in how the deployment is published.
      // ----------------------------------------------------------------------
      const posturePath = await createTempConfigFile(postureApp('regression-posture-lines'), 'json')
      try {
        await test.step('CLI-LOG-WARNINGS-018: a proxied loopback server with no BASE_URL warns once, naming BASE_URL and TRUSTED_PROXY_HOPS', async () => {
          const output = await captureStartupOutput(posturePath, {
            env: { ...postureEnv, BASE_URL: '', TRUSTED_PROXY_HOPS: '1' },
          })
          const rows = warningRowsNaming(output, 'TRUSTED_PROXY_HOPS')
          expect(rows, `no ⚠ row names TRUSTED_PROXY_HOPS:\n${output}`).toHaveLength(1)
          expect(rows[0]).toContain('BASE_URL')
          expect(output).toMatch(/✓ Server ready in/)
        })

        await test.step('CLI-LOG-WARNINGS-019: a public origin with password sign-in and no mail transport warns that email is disabled', async () => {
          const output = await captureStartupOutput(posturePath, {
            env: { ...postureEnv, BASE_URL: 'https://app.example.com', TRUSTED_PROXY_HOPS: '1' },
          })
          const rows = warningRowsNaming(output, 'Email sending disabled')
          expect(rows, `no email-disabled ⚠ row on a public origin:\n${output}`).toHaveLength(1)
          expect(rows[0]).toContain('SMTP_HOST')
          expect(output).toMatch(/✓ Server ready in/)
        })

        await test.step('CLI-LOG-WARNINGS-020: an https BASE_URL with no TRUSTED_PROXY_HOPS warns of one shared rate-limit address, until a proxy is declared', async () => {
          const output = await captureStartupOutput(posturePath, {
            env: {
              ...postureEnv,
              SMTP_HOST: 'smtp.example.com',
              BASE_URL: 'https://app.example.com',
            },
          })
          const rows = warningRowsNaming(output, 'TRUSTED_PROXY_HOPS')
          expect(rows, `no ⚠ row names TRUSTED_PROXY_HOPS:\n${output}`).toHaveLength(1)
          expect(rows[0]).toContain('rate-limit')
          const declared = await captureStartupOutput(posturePath, {
            env: {
              ...postureEnv,
              SMTP_HOST: 'smtp.example.com',
              BASE_URL: 'https://app.example.com',
              TRUSTED_PROXY_HOPS: '1',
            },
          })
          expect(declared).toMatch(/✓ Server ready in/)
          expect(warningRowsNaming(declared, 'TRUSTED_PROXY_HOPS')).toHaveLength(0)
        })
      } finally {
        await cleanupTempConfigFile(posturePath)
      }

      // ----------------------------------------------------------------------
      // Scenario: a two-language site with no BASE_URL — SEO advice in the banner.
      // ----------------------------------------------------------------------
      await test.step('CLI-LOG-WARNINGS-021: a multi-language app with no BASE_URL prints the hreflang advice as one ⚠ banner row, never as a stamped Warning line above the banner', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'orchard-bakery',
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
            },
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { title: 'Orchard Bakery' },
                components: [{ type: 'text', element: 'h1', content: 'Orchard Bakery' }],
              },
            ],
          }),
          'json'
        )
        try {
          const output = await captureStartupOutput(configPath, {
            env: { ...postureEnv, BASE_URL: '', SOVRIUM_DEV_MODE: '' },
          })
          expect(output).toMatch(/✓ Server ready in/)
          const rows = warningRowsNaming(output, 'hreflang')
          expect(rows, `no ⚠ row names hreflang:\n${output}`).toHaveLength(1)
          expect(rows[0]).toContain('BASE_URL')
          const lines = output.split('\n')
          const header = lines.findIndex((line) => /orchard-bakery v\S+ \(Sovrium v/.test(line))
          const row = lines.findIndex((line) => line.includes('⚠') && line.includes('hreflang'))
          const locator = lines.findIndex((line) => /^\s+→ /.test(line))
          expect(header).toBeGreaterThanOrEqual(0)
          expect(row).toBeGreaterThan(header)
          expect(row).toBeLessThan(locator)
          expect(output).not.toContain('[seo]')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })
    }
  )
})
