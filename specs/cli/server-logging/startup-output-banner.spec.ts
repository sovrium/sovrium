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
 * E2E Tests for CLI Server Logging — Startup Output Banner
 *
 * Source: src/infrastructure/logging/logger.ts, src/infrastructure/logging/startup-summary.ts, src/infrastructure/server/server.ts
 * User Story: US-CLI-SERVER-LOGGING-STARTUP-OUTPUT
 *
 * Covers the startup banner: the app-identity header and its optional description
 * row, completed-phase lines, human-readable timing, server URL, CSS size, database
 * phase, and the `✓ Mode:` banner line.
 */

/**
 * Spawn the CLI server, collect all output until the URL line appears,
 * then kill the process and return the captured output.
 *
 * By default the window ends at the first `http://localhost:` in the buffer,
 * which is the banner's `→ http://localhost:<port>` row. The server prints the
 * banner BEFORE its `[server] listening on …` row (the last line of boot), and
 * the two can arrive in separate pipe reads, so a caller that asserts on any
 * line after the banner must pass `until` to keep reading up to it.
 */
async function captureStartupOutput(
  configPath: string,
  options?: {
    env?: Record<string, string>
    /** Keep reading past the server URL until the output satisfies this. */
    until?: (output: string) => boolean
  }
): Promise<string> {
  const isComplete = (output: string): boolean =>
    output.includes('http://localhost:') && (options?.until?.(output) ?? true)
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  return new Promise<string>((resolve, reject) => {
    const child = spawn(...sovriumArgv(['start', configPath]), {
      env: {
        ...process.env,
        PORT: '0',
        AUTH_SECRET: 'test-secret-for-e2e-testing-32chars',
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
      if (isComplete(output)) {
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

/**
 * The bare server-URL row: `→ http://localhost:<port>` and nothing after it.
 *
 * Anchored at BOTH ends, which is the whole point. The `/→
 * http:\/\/localhost:\d+/` in `CLI-LOG-OUTPUT-004` is unanchored and would
 * match the admin-console row too (`→ Admin console: http://localhost:…`), so
 * "the row after the URL" could not be located with it — the search would stop
 * on whichever of the two came first.
 */
const BARE_SERVER_URL_ROW = /^→ http:\/\/localhost:(\d+)$/

/** The banner's own indent is banner furniture (T12) and never part of a row's text. */
const bannerRows = (output: string): readonly string[] =>
  output.split('\n').map((line) => line.trimEnd().trimStart())

/**
 * Locate the bare server-URL row and read the port off it.
 *
 * Returns the trimmed rows alongside the index so a caller can assert on the
 * row that FOLLOWS — adjacency is the property `CLI-LOG-OUTPUT-013` exists to
 * pin, and a `toContain` on the whole buffer cannot express it.
 */
function locateServerUrlRow(output: string): {
  readonly rows: readonly string[]
  readonly index: number
  readonly port: string
} {
  const rows = bannerRows(output)
  const index = rows.findIndex((row) => BARE_SERVER_URL_ROW.test(row))
  const port = BARE_SERVER_URL_ROW.exec(rows[index] ?? '')?.[1] ?? ''
  return { rows, index, port }
}

/**
 * The engine version as a trailing parenthesised qualifier — the structural
 * marker of the app-identity header row (`<name> v<ver> (Sovrium v<engine>)`).
 *
 * Anchored at the END, which is what makes it a locator rather than a match.
 * The unanchored `/Sovrium v\d+\.\d+\.\d+/` that `CLI-LOG-OUTPUT-001` uses
 * would also match a bare `Sovrium v0.24.0` header, so it cannot tell the two
 * shapes apart. Keeping the engine version itself out of the pattern is
 * deliberate: pinning it would make every one of these tests fail on the next
 * release for a reason that has nothing to do with the criterion.
 */
const APP_IDENTITY_HEADER_ROW = /\(Sovrium v\d+\.\d+\.\d+\)$/

/**
 * Locate the app-identity header row.
 *
 * Returns the trimmed rows alongside the index so a caller can assert on the
 * rows that FOLLOW — the description occupies the next row and the block's
 * closing blank the one after, and both are adjacency properties that a
 * `toContain` on the whole buffer cannot express.
 *
 * Callers MUST assert the index is found before indexing off it. Without that
 * control a crashed boot returns `-1`, `rows[-1 + 1]` silently reads `rows[0]`,
 * and the test would grade the first line of a stack trace.
 */
function locateAppIdentityHeaderRow(output: string): {
  readonly rows: readonly string[]
  readonly index: number
} {
  const rows = bannerRows(output)
  return { rows, index: rows.findIndex((row) => APP_IDENTITY_HEADER_ROW.test(row)) }
}

/**
 * The one line emitted exactly once per `runDatabaseStartup`, and why it is the
 * marker rather than something more obvious.
 *
 * `runAdminSearchIndexPurge` has exactly ONE call site in the whole tree —
 * `src/infrastructure/server/startup-database.ts`, inside the chain itself — so
 * its line is 1:1 with a chain run.
 *
 * Other lines do not count chain runs: `[migrations] migrations applied` has
 * several call sites, and `system.boot_ledger` gets one row per start whatever
 * the chain does (`ADMIN-RELEASES-LEDGER-014`).
 */
const DATABASE_STARTUP_MARKER = '[admin-search] index purged at boot'

/** How many times the database startup chain ran. See the marker's note above. */
const countDatabaseStartupRuns = (output: string): number =>
  (output.match(/\[admin-search\] index purged at boot/g) ?? []).length

/**
 * The line emitted once per `runDeferredStartupMaintenance`, via the RAG step.
 *
 * It names SQLite because that branch is what prints, and SQLite is the lane
 * these CLI specs run in: `captureStartupOutput` sets no `DATABASE_URL` and
 * neither does `playwright.config.ts`, so the spawned server resolves the
 * zero-config default. That is also the engine most self-hosted installs run,
 * which makes it the right lane for this criterion rather than a compromise.
 */
const DEFERRED_MAINTENANCE_MARKER = '[ai-rag] table-knowledge sync and change listener disabled'

/** How many times deferred startup maintenance ran. See the marker's note above. */
const countDeferredMaintenanceRuns = (output: string): number =>
  (output.match(/\[ai-rag\] table-knowledge sync and change listener disabled/g) ?? []).length

/**
 * The line emitted once per listener that was BOUND and then STOPPED.
 *
 * `createStopEffect` (`infrastructure/server/bun-listener.ts`) ends with
 * `logInfo('[server] stopped')`, and that is its ONLY call site in `src/`. It is
 * `logInfo` rather than `logDebug` and it sits OUTSIDE the `if (!config.silent)`
 * block, so a server created with `silent: true` prints it too.
 *
 * It counts LISTENERS, not stops in the abstract: a stop only exists because
 * `startBunServer` bound a socket for that server to close. The render pass binds
 * none (`buildRenderApp`, `render-app.ts`), so nothing is stopped before the real
 * listener binds — which is the zero -023 grades.
 */
const SERVER_STOPPED_MARKER = '[server] stopped'

/** How many listeners were bound and stopped. See the marker's note above. */
const countStoppedListeners = (output: string): number =>
  (output.match(/\[server\] stopped/g) ?? []).length

/**
 * The line emitted once per `generateMultiLanguageFiles` — i.e. once per render
 * pass. Also a single call site (`static-language-generators.ts`).
 *
 * This is the POSITIVE CONTROL for a criterion whose target is ZERO. "No
 * listener was stopped" is satisfied by a boot that never rendered at all, by a
 * renamed log line, and by a crash — so the count alone grades nothing. This
 * marker says the render pass ran, which is what makes the zero mean something.
 */
const RENDER_PASS_MARKER = '[ssg] generating multi-language static site...'

/**
 * The minimal config that makes the engine render on its way up.
 *
 * Two declarations are load-bearing and neither is decoration. The page-scoped
 * `search-input` opens the search-index gate, which is what sends the boot
 * through the static render pass before the listener binds. The `tables` entry
 * is what gives the chain real schema work to repeat — without it the
 * repetition is cheap and the criterion looks academic.
 *
 * `languages` carries a single supported language on purpose. The
 * multi-language generator renders once per language PLUS once for the root
 * index, and this criterion is about how MANY times the chain runs, so two
 * renders are all it needs.
 */
const RENDERING_APP = {
  name: 'startup-chain-once',
  version: '1.0.0',
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
    translations: { en: { 'quotes.heading': 'Quotes' } },
  },
  tables: [
    {
      name: 'quotes',
      fields: [{ name: 'reference', type: 'single-line-text', required: true }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'Quotes',
      path: '/quotes',
      meta: { lang: 'en-US', title: 'Quotes' },
      components: [
        { type: 'search-input', scope: 'page', placeholder: 'Search quotes' },
        { type: 'text', element: 'h1', content: '$t:quotes.heading' },
      ],
    },
  ],
} as const

// --------------------------------------------------------------------------
// A quiet journal (CLI-LOG-OUTPUT-026/-027). Housekeeping speaks only when it
// is about this app: a sweep that deleted nothing says nothing, and the
// hourly-maintenance line names only the hourly jobs the app has.
// --------------------------------------------------------------------------

/** Monday to Friday, 09:00 to 12:00 and 14:00 to 17:00. */
const STUDIO_HOURS = Object.fromEntries(
  ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].map((day) => [
    day,
    [
      { from: '09:00', to: '12:00' },
      { from: '14:00', to: '17:00' },
    ],
  ])
)

/** An enquiry form that saves drafts: the form-draft sweep has a job here. */
const enquiriesTable = {
  id: 1,
  name: 'enquiries',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text', required: true },
    { id: 2, name: 'message', type: 'long-text', required: true },
  ],
} as const
const enquiryForm = {
  id: 1,
  name: 'enquiry',
  title: 'Tell us about your project',
  submitTo: { table: 'enquiries' },
  saveAndResume: { enabled: true },
  fields: [
    { kind: 'table-field', column: 'full_name', required: true },
    { kind: 'table-field', column: 'message', required: true },
  ],
} as const

/** A photo studio taking enquiries and booking consultations: both sweeps armed. */
const sweptStudioApp = {
  name: 'lumen-studio',
  tables: [
    enquiriesTable,
    {
      id: 2,
      name: 'bookings',
      fields: [
        { id: 1, name: 'visitor_name', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'email', required: true },
        { id: 3, name: 'starts_at', type: 'datetime' },
        { id: 4, name: 'ends_at', type: 'datetime' },
        { id: 5, name: 'seat', type: 'integer' },
        { id: 6, name: 'status', type: 'single-select', options: ['confirmed', 'cancelled'] },
        { id: 7, name: 'visitor_timezone', type: 'single-line-text' },
      ],
      unique: [{ fields: ['starts_at', 'seat'] }],
    },
  ],
  forms: [
    enquiryForm,
    {
      id: 2,
      name: 'consultation',
      title: 'Book a consultation',
      submitTo: { table: 'bookings' },
      fields: [
        { kind: 'table-field', column: 'visitor_name', label: 'Your name', required: true },
        { kind: 'table-field', column: 'email', label: 'Email', required: true },
        {
          kind: 'appointment',
          name: 'slot',
          label: 'Appointment',
          bind: {
            start: 'starts_at',
            end: 'ends_at',
            seat: 'seat',
            status: 'status',
            timezone: 'visitor_timezone',
          },
          email: 'email',
          timezone: 'Europe/Paris',
          duration: '30m',
          weeklyHours: STUDIO_HOURS,
        },
      ],
    },
  ],
} as const

/** A brochure site: pages only, nothing for any hourly job to do. */
const brochureSiteApp = {
  name: 'quiet-brochure',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { title: 'Orchard Bakery' },
      components: [{ type: 'text', element: 'h1', content: 'Orchard Bakery' }],
    },
  ],
} as const

/** A members area: sign-in and nothing else, so only the account purge applies. */
const signInOnlyApp = {
  name: 'members-area',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/** An intake desk: a draft-saving form and an automation, no sign-in. */
const intakeDeskApp = {
  name: 'intake-desk',
  tables: [enquiriesTable],
  forms: [enquiryForm],
  automations: [
    {
      name: 'log-enquiry',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'store_enquiry',
          type: 'record',
          operator: 'create',
          props: {
            table: 'enquiries',
            data: {
              full_name: '{{trigger.data.body.name}}',
              message: '{{trigger.data.body.message}}',
            },
          },
        },
      ],
    },
  ],
} as const

/** The hourly-maintenance boot line of a start's output, or undefined. */
const hourlyLineOf = (output: string): string | undefined =>
  output.split('\n').find((line) => line.includes('hourly maintenance'))

test.describe('US-CLI-SERVER-LOGGING-STARTUP-OUTPUT: Startup Output Banner', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-LOG-OUTPUT-001: should display Sovrium version header on startup',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid minimal app config
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'version-header-test' }),
        'json'
      )

      try {
        // WHEN: Starting server via CLI
        const output = await captureStartupOutput(configPath)

        // THEN: Output contains "Sovrium v{version}" header
        expect(output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-002: should show only completed phases, not internal steps',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid app config
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'no-debug-test' }),
        'json'
      )

      try {
        // WHEN: Starting server (default log level)
        const output = await captureStartupOutput(configPath)

        // THEN: No "[Schema]", "[CSS]", "[Migrations]" debug messages in output
        expect(output).not.toContain('[Schema]')
        expect(output).not.toContain('[CSS]')
        expect(output).not.toContain('[Migrations]')
        expect(output).not.toContain('[bootstrap-admin]')
        expect(output).not.toContain('[executeSchemaInit]')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-003: should display human-readable startup time',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid minimal app config
      const configPath = await createTempConfigFile(JSON.stringify({ name: 'timing-test' }), 'json')

      try {
        // WHEN: Starting server via CLI
        const output = await captureStartupOutput(configPath)

        // THEN: Output contains "Server ready in" with ms or s format
        expect(output).toMatch(/Server ready in \d+(\.\d+)?(ms|s)/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-004: should show server URL with arrow prefix',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid minimal app config
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'url-format-test' }),
        'json'
      )

      try {
        // WHEN: Starting server via CLI
        const output = await captureStartupOutput(configPath)

        // THEN: Output contains "→ http://localhost:{port}"
        expect(output).toMatch(/→ http:\/\/localhost:\d+/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-005: should show CSS size in KB',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid app config with theme
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'css-size-test',
          design: {
            colors: {
              primary: '#3B82F6',
              secondary: '#10B981',
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: Starting server via CLI
        const output = await captureStartupOutput(configPath)

        // THEN: Output contains "CSS compiled ({N} KB)"
        expect(output).toMatch(/CSS compiled \(\d+ KB\)/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-006: should show minimal phases for app without DB or auth',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Minimal app config (no database, no auth)
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'minimal-phases-test' }),
        'json'
      )

      try {
        // WHEN: Starting server via CLI (SOVRIUM_CSS_FILE cleared so the
        // theme-less app exercises the real compile phase — the harness's
        // precompiled-CSS fast path would otherwise log "loaded from file")
        const output = await captureStartupOutput(configPath, {
          env: { SOVRIUM_CSS_FILE: '' },
        })

        // THEN: Output shows CSS and Server phases (with ✓ prefix)
        expect(output).toMatch(/✓ CSS compiled/)
        expect(output).toMatch(/✓ Server ready in/)

        // THEN: With no DATABASE_URL, the server boots on the zero-config
        // SQLite default — the database phase reports SQLite, not Postgres.
        expect(output).toMatch(/✓ Database: SQLite \(\.\/\.sovrium\/database\.db\)/)
        expect(output).not.toContain('Database: PostgreSQL')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-007: should show database phase when DATABASE_URL is set',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: App config with DATABASE_URL set
      const databaseUrl = process.env.DATABASE_URL
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'db-phase-test' }),
        'json'
      )

      try {
        if (databaseUrl) {
          // WHEN: Starting server via CLI with DATABASE_URL available
          const output = await captureStartupOutput(configPath, {
            env: { DATABASE_URL: databaseUrl },
          })

          // THEN: Output reports the PostgreSQL database phase
          expect(output).toMatch(/✓ Database: PostgreSQL/)
          expect(output).not.toContain('Database: SQLite')
        } else {
          // WHEN: No DATABASE_URL available, the server falls through to the
          // zero-config SQLite default
          const output = await captureStartupOutput(configPath, {
            env: { DATABASE_URL: '' },
          })

          // THEN: Output reports the SQLite database phase
          expect(output).toMatch(/✓ Database: SQLite \(\.\/\.sovrium\/database\.db\)/)
          expect(output).not.toContain('Database: PostgreSQL')
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-008: dev banner shows "✓ Mode: development"',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A minimal app started in development mode
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'mode-banner-dev-test' }),
        'json'
      )

      try {
        // WHEN: Starting the server with NODE_ENV=development
        const output = await captureStartupOutput(configPath, {
          env: { NODE_ENV: 'development', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        // THEN: The banner reports the active mode as a ✓ success phase
        expect(output).toMatch(/✓ Mode: development/)
        expect(output).not.toContain('✓ Mode: production')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-009: no migration/checksum/schema-storage [INFO] spam at default level',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A minimal app at the default log level (debug not enabled).
      // The migration audit trail's logInfo() trace lines are demoted to
      // logDebug, so none of them should appear at the default level.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'no-migration-info-spam-test' }),
        'json'
      )

      try {
        // WHEN: Starting the server at default level (no LOG_LEVEL), with the
        // SQLite zero-config default exercising the migration/checksum path.
        const output = await captureStartupOutput(configPath, {
          env: {
            LOG_LEVEL: '',
            NODE_ENV: 'production',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
          },
        })

        // THEN: None of the migration-audit-trail trace lines leak at default level.
        expect(output).not.toContain('[recordMigration]')
        expect(output).not.toContain('[storeSchemaChecksum]')
        expect(output).not.toContain('[validateStoredChecksum]')
        expect(output).not.toContain('[calculateChecksum]')
        expect(output).not.toContain('[getPreviousSchema]')
        expect(output).not.toContain('[getStoredChecksum]')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-010: no [ensureBetterAuthUsersTable] [INFO] trace at default level; trace re-appears when LOG_LEVEL=debug',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An auth-enabled app with a table that uses a `created-by`
      // field — that triggers `needsUsersTable` in
      // `src/infrastructure/database/schema/schema-initializer.ts:79-87`,
      // so `ensureBetterAuthUsersTable` runs as part of schema init and
      // exercises the demotion under test. The two happy-path
      // `logInfo('[ensureBetterAuthUsersTable] ...')` calls at lines 62 and
      // 109 are demoted to `logDebug` — NOT deleted — so they are silent at
      // the default level but remain reachable via Sovrium's existing
      // verbosity gate (`LOG_LEVEL=debug`, see
      // US-CLI-SERVER-LOGGING-VERBOSITY / CLI-LOG-VERBOSE-005, and the
      // `logDebug()` filter in `src/infrastructure/logging/logger.ts`). The
      // `BetterAuthUsersTableRequired` throw paths are unchanged — real
      // configuration failures still surface loudly.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'better-auth-validator-debug-gating-test',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'posts',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'created_by', type: 'created-by' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        }),
        'json'
      )

      // Each branch gets its own isolated SOVRIUM_DATA_DIR so the SQLite
      // database is fresh and `executeSchemaInit` (which is what invokes the
      // `ensureBetterAuthUsersTable` verifier) actually runs — without
      // isolation the second run hits the checksum-matches fast path and
      // skips the verifier entirely (`schema-initializer.ts:543-546`).
      const defaultDataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-default-'))
      const debugDataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-debug-'))

      try {
        // WHEN (1/2): Starting the server at default level (no LOG_LEVEL set),
        // so the validator runs on a fresh SQLite DB where the `auth_user`
        // table is created by migrations and the verifier confirms it exists.
        // NODE_ENV is forced to 'production' so the `logDebug()` filter is
        // genuinely silent — in 'development', `logDebug` emits
        // unconditionally (see `src/infrastructure/logging/logger.ts`) which
        // would defeat the silence assertion.
        const defaultOutput = await captureStartupOutput(configPath, {
          env: {
            LOG_LEVEL: '',
            NODE_ENV: 'production',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            SOVRIUM_DATA_DIR: defaultDataDir,
          },
        })

        // THEN (1/2): Neither the "Verifying ..." nor the "verified
        // successfully" trace line appears anywhere in the startup output.
        // The bracketed module tag is the sentinel — once demoted to
        // logDebug, the entire line is filtered out at default level (matches
        // CLI-LOG-OUTPUT-009).
        expect(defaultOutput).not.toContain('[ensureBetterAuthUsersTable]')

        // AND: The banner itself still completes normally — verifier silence
        // must not regress the rest of the startup pipeline.
        expect(defaultOutput).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(defaultOutput).toMatch(/Server ready in \d+(\.\d+)?(ms|s)/)

        // WHEN (2/2): Re-starting the same app with `LOG_LEVEL=debug`, the
        // standard Sovrium verbosity gate. NODE_ENV is forced to 'production'
        // so the `logDebug()` filter is driven ONLY by LOG_LEVEL (in
        // 'development', logDebug emits unconditionally — see
        // `src/infrastructure/logging/logger.ts`). This isolates the
        // env-var-as-gate behavior the AC asserts.
        const debugOutput = await captureStartupOutput(configPath, {
          env: {
            LOG_LEVEL: 'debug',
            NODE_ENV: 'production',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            SOVRIUM_DATA_DIR: debugDataDir,
          },
        })

        // THEN (2/2): BOTH demoted trace lines re-appear in the captured
        // output. The bracketed module tag is the sentinel; the verifying-
        // and the verified-successfully lines must both be present so the
        // demotion is provably a *gating* change, not a deletion.
        expect(debugOutput).toContain('[ensureBetterAuthUsersTable] Verifying')
        expect(debugOutput).toContain(
          '[ensureBetterAuthUsersTable] Better Auth users table verified successfully'
        )
      } finally {
        await rm(defaultDataDir, { recursive: true, force: true }).catch(() => {})
        await rm(debugDataDir, { recursive: true, force: true }).catch(() => {})
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-011: banner shows "✓ Admin: <email>" when an admin user exists',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An auth-enabled app started with AUTH_ADMIN_EMAIL/PASSWORD env
      // vars set, which makes `bootstrapAdmin()` provision the named user as
      // an admin during the boot sequence (see
      // `src/application/use-cases/auth/bootstrap-admin.ts:48-60`). The
      // banner-time admin lookup (`AuthRepository.findFirstAdmin()`) returns
      // the seeded admin, so the renderer emits a `✓ Admin: <email>` phase
      // line after the database phase.
      const adminEmail = 'founder@example.com'
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'admin-banner-line-test',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        }),
        'json'
      )

      try {
        // WHEN: Starting the server with AUTH_ADMIN_EMAIL set so an admin
        // exists by the time the banner renders.
        const output = await captureStartupOutput(configPath, {
          env: {
            NODE_ENV: 'development',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            AUTH_ADMIN_EMAIL: adminEmail,
            AUTH_ADMIN_PASSWORD: 'correct-horse-battery-staple',
            AUTH_ADMIN_NAME: 'Test Founder',
          },
        })

        // THEN: The banner contains a `✓ Admin: <email>` success-phase line.
        // The exact-email match is the assertion — the lookup must resolve
        // through the real Better Auth users table, not a placeholder.
        expect(output).toContain(`✓ Admin: ${adminEmail}`)

        // AND: The bootstrap-token banner does NOT appear — env-var bootstrap
        // closes the token window (`bootstrap-token.ts:119`), so the renderer
        // must not double-up the "No admin user" warning + token footer.
        expect(output).not.toContain('No admin user — claim one within 1 hour')
        expect(output).not.toContain('First-admin token')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-012: banner stays silent on admin line when app has no auth block',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with NO `auth` block at all (auth-less Sovrium instance).
      // The admin concept doesn't apply, so the admin phase must silently skip
      // — no `Admin:` line, no `No admin user` warning. This mirrors the
      // silent-skip contract used by `collectPublicDirPhases` and
      // `collectAiListenerPhases`.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'no-auth-no-admin-line-test' }),
        'json'
      )

      try {
        // WHEN: Starting the auth-less server at default log level.
        const output = await captureStartupOutput(configPath, {
          env: {
            NODE_ENV: 'development',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
          },
        })

        // THEN: No admin-related banner line in any form. Auth-less apps must
        // not surface admin status, even as a warning.
        expect(output).not.toContain('Admin:')
        expect(output).not.toContain('No admin user')
        expect(output).not.toContain('sovrium admin create')

        // AND: The rest of the banner still renders normally.
        expect(output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(output).toMatch(/✓ Server ready in/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-013: banner shows "→ Admin console: <url>/_admin/login" directly under the server URL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An auth-enabled app that leaves the operator console in place.
      // The console is mounted whenever `admin` is absent or `true` and
      // `SOVRIUM_ADMIN` is not `off` (`src/domain/models/app/admin/index.ts`),
      // and the sign-in page it opens on is `/_admin/login`
      // (`src/admin/config/pages/login.ts:29`, under the FIXED `/_admin` base).
      //
      // `auth` is what makes the locator worth printing: without it nobody can
      // sign in, so the address would send the operator to a page that cannot
      // let them through. That is the second half of the gate, asserted by
      // CLI-LOG-OUTPUT-015.
      //
      // An admin is seeded from the environment, and that is not incidental:
      // on a FRESH auth-enabled install the bootstrap-token footer
      // (`bootstrap-banner.ts`) prints its own `→ First-admin token (POST
      // /api/admin/bootstrap/claim):` block immediately under the server URL.
      // Env-var bootstrap closes that window (`bootstrap-token.ts:119`), which
      // leaves exactly one candidate for the row under the URL and keeps this
      // criterion about the console locator rather than about which of two
      // blocks wins the position. How the locator and the token footer share
      // the space on a first boot is a separate question and is deliberately
      // NOT settled here.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'admin-console-locator-test',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        }),
        'json'
      )

      try {
        // WHEN: Starting the server
        const output = await captureStartupOutput(configPath, {
          env: {
            NODE_ENV: 'development',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            AUTH_ADMIN_EMAIL: 'console-locator@example.com',
            AUTH_ADMIN_PASSWORD: 'correct-horse-battery-staple',
            AUTH_ADMIN_NAME: 'Console Locator',
          },
        })

        // THEN: The bootstrap-token footer is closed, so the row under the URL
        // is not contested. Asserted rather than assumed — if the seeding ever
        // stops closing it, this criterion must fail on THAT, not report a
        // confusing mismatch against a token line.
        expect(output).not.toContain('First-admin token')

        // THEN: The bare server-URL row is present — the anchor everything
        // below is measured against, and the positive control that stops the
        // adjacency claim from being satisfied by an empty capture.
        const { rows, index, port } = locateServerUrlRow(output)
        expect(index, `no bare server-URL row in the banner:\n${output}`).toBeGreaterThanOrEqual(0)

        // AND: The console locator is the row IMMEDIATELY under it, carrying
        // the same port and the console's sign-in path. Adjacency rather than
        // mere presence: the two addresses are one block, and a locator that
        // drifted below the CSS or timing rows would stop reading as the
        // second door into the same server.
        expect(rows[index + 1]).toBe(`→ Admin console: http://localhost:${port}/_admin/login`)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-014: banner omits the admin-console locator when the console is not served',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The same auth-enabled app with the console switched off — once
      // through the config (`admin: false`) and once through the deployment
      // kill switch (`SOVRIUM_ADMIN=off`). Both take the console away, and the
      // banner must not advertise an address that answers nothing.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'admin-console-locator-off-test',
          admin: false,
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        }),
        'json'
      )
      const envConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'admin-console-locator-killswitch-test',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        }),
        'json'
      )

      try {
        // WHEN: Starting the server whose CONFIG switches the console off
        const configOff = await captureStartupOutput(configPath, {
          env: { NODE_ENV: 'development', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        // THEN: No console locator — paired with the bare server URL, which
        // proves the server actually booted and the banner actually rendered.
        expect(configOff).toMatch(/→ http:\/\/localhost:\d+/)
        expect(configOff).not.toContain('Admin console:')

        // WHEN: Starting a server whose config keeps the console but whose
        // ENVIRONMENT takes it away. The env wins over `admin: true` and never
        // fails boot for disagreeing with it.
        const envOff = await captureStartupOutput(envConfigPath, {
          env: {
            NODE_ENV: 'development',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            SOVRIUM_ADMIN: 'off',
          },
        })

        // THEN: Same silence, same positive control.
        expect(envOff).toMatch(/→ http:\/\/localhost:\d+/)
        expect(envOff).not.toContain('Admin console:')
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(envConfigPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-015: banner omits the admin-console locator when the app declares no auth',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with no `auth` block. The console is still MOUNTED — the
      // `admin` key says nothing about auth — but nobody can sign into it, so
      // printing its address would hand the operator a door with no key. This
      // is the same silent-skip reasoning that keeps the admin-email line off
      // an auth-less banner (CLI-LOG-OUTPUT-012).
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'admin-console-locator-no-auth-test' }),
        'json'
      )

      try {
        // WHEN: Starting the auth-less server
        const output = await captureStartupOutput(configPath, {
          env: { NODE_ENV: 'development', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        // THEN: No console locator, and the banner still renders normally —
        // the positive control that keeps the absence from being vacuous.
        expect(output).toMatch(/→ http:\/\/localhost:\d+/)
        expect(output).toMatch(/✓ Server ready in/)
        expect(output).not.toContain('Admin console:')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-016: banner shows the "✓ Storage:" phase when the config uses storage',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app that declares a bucket. Declaring one is a statement that
      // this app stores files, which is what makes the resolved provider worth
      // a banner row: the operator needs to know WHERE those files land.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'storage-phase-used-test',
          buckets: [{ name: 'files' }],
        }),
        'json'
      )

      try {
        // WHEN: Starting the server
        const output = await captureStartupOutput(configPath, {
          env: { NODE_ENV: 'development', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        // THEN: The resolved provider is named on a success phase. The
        // alternation covers all three providers rather than pinning one,
        // because which one resolves depends on the lane's `DATABASE_URL` /
        // `STORAGE_PROVIDER` — the criterion is that the line is THERE.
        expect(output).toMatch(/✓ Storage: (Local|S3|PostgreSQL)/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-017: banner omits the storage phase when the config uses no storage',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A minimal app: no buckets, no attachment field, no file-upload
      // form field. Nothing in it can ever put a byte in storage, so naming a
      // provider tells the operator about a subsystem their app does not use —
      // a row that costs attention on every boot and answers no question.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'storage-phase-unused-test' }),
        'json'
      )

      try {
        // WHEN: Starting the server
        const output = await captureStartupOutput(configPath, {
          env: { NODE_ENV: 'development', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        // THEN: No storage row in any of its forms — neither the resolved
        // provider nor the "Not configured" warning, since an app that cannot
        // store a file has nothing to be warned about.
        expect(output).not.toContain('Storage:')

        // AND: The rest of the infra block still renders, so the absence above
        // is a gating decision rather than a banner that never got that far.
        expect(output).toMatch(/✓ Database:/)
        expect(output).toMatch(/✓ Server ready in/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-018: banner opens with "<app name> v1.0.0 (Sovrium v<engine>)" when the config declares no version',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app that declares a name and no `version`. With several
      // previews running on distinct ports, a header naming only the engine
      // identifies every terminal identically — the app is what tells them
      // apart, so it is the subject and the engine only qualifies it.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'app-identity-default' }),
        'json'
      )

      try {
        // WHEN: Starting the server
        const output = await captureStartupOutput(configPath)

        // THEN: The header row leads with the app, and the absent version
        // displays as the banner's own `v1.0.0` default.
        const { rows, index } = locateAppIdentityHeaderRow(output)
        expect(index, `no app-identity header row:\n${output}`).toBeGreaterThan(-1)
        expect(rows[index]).toMatch(/^app-identity-default v1\.0\.0 \(Sovrium v\d+\.\d+\.\d+\)$/)

        // AND: With no description declared, the header block closes on the
        // next row. This is what makes the description row in -020 an ADDED
        // row rather than one that was always there and merely empty — an
        // empty row here would double the block's closing blank.
        expect(rows[index + 1]).toBe('')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-019: banner shows the declared app version before the Sovrium version instead of the v1.0.0 default',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app that declares its own version. The `1.0.0` in -018 is
      // banner chrome standing in for an absent value, so it must never
      // outrank a value the operator actually wrote.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'app-identity-declared', version: '2.1.0' }),
        'json'
      )

      try {
        // WHEN: Starting the server
        const output = await captureStartupOutput(configPath)

        // THEN: The declared version is what the header carries, and it sits
        // before the engine version rather than after it.
        const { rows, index } = locateAppIdentityHeaderRow(output)
        expect(index, `no app-identity header row:\n${output}`).toBeGreaterThan(-1)
        expect(rows[index]).toMatch(/^app-identity-declared v2\.1\.0 \(Sovrium v\d+\.\d+\.\d+\)$/)

        // AND: The default never appears alongside it. Guarded by the positive
        // assertion above, so this cannot pass on a banner that printed nothing.
        expect(output).not.toContain('app-identity-declared v1.0.0')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-020: banner shows the app description on its own row directly under the header row, never joined to it by an em dash',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app whose description itself contains an em dash — the case
      // that decides the layout. Sovrium's own `src/admin/app.ts` ships one,
      // so joining `<name> v<ver> — <description>` onto a single row would put
      // two dashes on that row and violate T19, from a shipped config rather
      // than a hypothetical one. `DescriptionSchema` admits any non-newline
      // text, so the render site cannot control the dash count.
      const description = 'A CRM workspace — contacts, deals, and tasks.'
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'app-identity-described',
          version: '2.1.0',
          description,
        }),
        'json'
      )

      try {
        // WHEN: Starting the server
        const output = await captureStartupOutput(configPath)

        // THEN: The header row carries identity only — no description spliced
        // onto it — and the description follows verbatim on its own row.
        const { rows, index } = locateAppIdentityHeaderRow(output)
        expect(index, `no app-identity header row:\n${output}`).toBeGreaterThan(-1)
        expect(rows[index]).toMatch(/^app-identity-described v2\.1\.0 \(Sovrium v\d+\.\d+\.\d+\)$/)
        expect(rows[index + 1]).toBe(description)

        // AND: The two rows sit in ONE block (T13), so the block's closing
        // blank comes after the description rather than between the two.
        expect(rows[index + 2]).toBe('')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-021: a boot that renders runs the database startup chain once per start, not once per render',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app the engine has to RENDER on its way up. The page-scoped
      // `search-input` is what makes that happen — it opens the gate
      // `hasPageSearchComponent` reads, so `startServer` runs
      // `prepareSearchArtifacts` → `prebuildSearchIndex` → `generateStatic`
      // BEFORE the listener binds, and that build is the render pass this
      // criterion counts. Declaring site search is an ordinary thing to do;
      // a public website and `src/admin` both do it.
      const configPath = await createTempConfigFile(JSON.stringify(RENDERING_APP), 'json')
      try {
        // WHEN: the server boots with the chain's own narration turned on
        const output = await captureStartupOutput(configPath, { env: { LOG_LEVEL: 'debug' } })

        // THEN: the positive control. Without it a run that never reached the
        // chain at all — a crashed boot, a renamed log line — would satisfy
        // every "not more than one" comparison by printing nothing.
        const runs = countDatabaseStartupRuns(output)
        expect(
          runs,
          `expected the database startup chain to narrate itself at least once; ` +
            `saw no "${DATABASE_STARTUP_MARKER}" line at all, so this test graded nothing:\n${output}`
        ).toBeGreaterThan(0)

        // THEN: exactly one. A render and the boot it happens inside are ONE start,
        // and the chain — migrations, schema init, both reconcilers, the search-index
        // purge, every seeder, the JWKS rekey survey — is work a second run repeats
        // rather than extends.
        expect(
          runs,
          `expected the database startup chain to run exactly once per start, saw ${runs} runs ` +
            `of "${DATABASE_STARTUP_MARKER}" — the render pass is reaching the database again ` +
            `through serverFactory.create, or the chain is being run from two places:\n${output}`
        ).toBe(1)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-022: a boot that renders runs deferred startup maintenance once per start, not once per render',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same rendering app. `runDeferredStartupMaintenance` is a SEPARATE
      // chain from the database one — `createServer` runs it after the listener
      // binds — so it needs its own criterion: a boot that repeated only this one
      // would pass -021 and still re-run the attachment-URL backfill, the
      // storage-bucket backfill, RAG embedding and the link-shadow sweep once per
      // render.
      const configPath = await createTempConfigFile(JSON.stringify(RENDERING_APP), 'json')
      try {
        // WHEN: the server boots with debug narration on
        const output = await captureStartupOutput(configPath, { env: { LOG_LEVEL: 'debug' } })

        // THEN: the positive control, for the same reason as -021.
        const runs = countDeferredMaintenanceRuns(output)
        expect(
          runs,
          `expected deferred startup maintenance to narrate itself at least once; ` +
            `saw no "${DEFERRED_MAINTENANCE_MARKER}" line at all, so this test graded nothing:\n${output}`
        ).toBeGreaterThan(0)

        // THEN: exactly one. RAG embedding is the slowest boot step there is when
        // agents exist — network-bound against the AI provider — so running it once
        // per render is the most expensive repetition of the lot.
        expect(
          runs,
          `expected deferred startup maintenance to run exactly once per start, saw ${runs} runs ` +
            `of "${DEFERRED_MAINTENANCE_MARKER}" — the render pass is running the maintenance ` +
            `chain again through serverFactory.create, or the start is running it from two ` +
            `places:\n${output}`
        ).toBe(1)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-023: a boot that renders binds no listener for the render pass — one start opens one socket',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same rendering app -021 and -022 use. Its page-scoped
      // `search-input` makes `startServer` run `prepareSearchArtifacts` →
      // `generateStatic` BEFORE `createServerInstance` binds anything, and that
      // pass renders once per supported language plus once for the root index.
      //
      // A render exists to produce HTML, and nothing else. `ssg-adapter.ts` drives
      // `toSSG` through `app.fetch` — the Hono app, in-process — so it needs no TCP
      // socket: the pass asks for an app and no address (`buildRenderApp`,
      // `render-app.ts`).
      const configPath = await createTempConfigFile(JSON.stringify(RENDERING_APP), 'json')
      try {
        // WHEN: the server boots with the render pass's own narration turned on
        // The window is held open until the `listening on` row, the last line of
        // boot: the banner's URL row is printed before it and can arrive in a
        // separate read, so stopping at the first `http://localhost:` could
        // kill the child before the row asserted below is ever captured.
        const output = await captureStartupOutput(configPath, {
          env: { LOG_LEVEL: 'debug' },
          until: (captured) => captured.includes('[server] listening on http://localhost:'),
        })

        // THEN: the positive control, and it is what makes the zero below mean
        // anything. A boot that never rendered would satisfy every "no listener
        // was stopped" comparison by not rendering — so assert the render pass
        // ran before grading what it cost.
        expect(
          output,
          `expected the render pass to narrate itself; saw no "${RENDER_PASS_MARKER}" line, ` +
            `so this test graded nothing:\n${output}`
        ).toContain(RENDER_PASS_MARKER)

        // AND: the second control. The capture window runs from spawn to the
        // real server's own `[server] listening on` row, the last line of boot
        // (it follows the banner's URL row, and the `until` above waits for it).
        // So the window provably contains the render pass, which runs before the
        // server binds, and provably excludes the real server's own shutdown,
        // which happens only after `captureStartupOutput` kills the child.
        expect(output).toContain('[server] listening on http://localhost:')

        // THEN: no listener was bound and stopped on the way up. `[server] stopped` is
        // emitted once per `createStopEffect`, and a stop exists only because
        // `startBunServer` bound a socket for it to close — so this counts any
        // listener the render pass opened.
        //
        // Rendering is `app.fetch`; it needs a Hono app, not a socket.
        const stopped = countStoppedListeners(output)
        expect(
          stopped,
          `expected a start to bind exactly one listener — its own — so no server is stopped ` +
            `before it; saw ${stopped} "${SERVER_STOPPED_MARKER}" line(s): the render pass is ` +
            `binding sockets again instead of building pages through ` +
            `serverFactory.buildRenderApp:\n${output}`
        ).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized integration test covering all @spec
  // scenarios in this file as test.step()s. Each scenario spins its own CLI
  // server (per-step reset/cleanup) — independent server lifecycles.
  // ==========================================================================
  test(
    'CLI-LOG-OUTPUT-024: a start whose AUTH_ADMIN_EMAIL names no account, while other accounts exist, warns naming the variable, why it was ignored and the command that creates it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an auth-enabled app whose database already holds an account —
      // Inès, created by a first start that bootstrapped her as the admin
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'kestrel-crm',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        }),
        'json'
      )
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-admin-ignored-'))
      const startWith = (email: string) =>
        captureStartupOutput(configPath, {
          env: {
            NODE_ENV: 'production',
            DATABASE_URL: '',
            SOVRIUM_DATA_DIR: dataDir,
            AUTH_ADMIN_EMAIL: email,
            AUTH_ADMIN_PASSWORD: 'Kestrel-Admin-2026!',
            AUTH_ADMIN_NAME: 'Kestrel Admin',
          },
        })

      try {
        const first = await startWith('ines.moreau@kestrel.example')
        expect(first).toContain('✓ Admin: ines.moreau@kestrel.example')

        // WHEN: the operator restarts it with AUTH_ADMIN_EMAIL naming another
        // address, for which no account exists
        const output = await startWith('admin@kestrel.example')

        // THEN: the existing admin is kept, and no account was created for the
        // new address (the bootstrap only ever runs on an empty database)
        expect(output).toContain('✓ Admin: ines.moreau@kestrel.example')

        // AND: a warning names the variable and the address it was ignored
        // for, says why (accounts already exist), and gives the command that
        // creates that account
        const warning = output.split('\n').find((line) => line.includes('AUTH_ADMIN_EMAIL'))
        expect(warning, output).toBeDefined()
        expect(warning).toContain('admin@kestrel.example')
        expect(warning).toMatch(/exist/i)
        expect(output).toContain('sovrium admin create admin@kestrel.example')

        // AND: it never prints the password it was given
        expect(output).not.toContain('Kestrel-Admin-2026!')
      } finally {
        await rm(dataDir, { recursive: true, force: true }).catch(() => {})
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-025: a start logs the minute of each hour at which its hourly maintenance runs, the same minute on every start of an app and spread across apps, never minute 0 for all',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: three apps that an operator runs side by side on one host
      const names = ['kestrel-crm', 'heron-payroll', 'osprey-inventory'] as const
      const configs = await Promise.all(
        names.map((name) =>
          createTempConfigFile(
            JSON.stringify({ name, auth: { strategies: [{ type: 'emailAndPassword' }] } }),
            'json'
          )
        )
      )
      const dataDirs = await Promise.all(
        names.map((name) => mkdtemp(join(tmpdir(), `sovrium-hourly-${name}-`)))
      )
      const hourlyLine = /hourly maintenance[^\n]*minute (\d{1,2})\b/i
      const startApp = (index: number) =>
        captureStartupOutput(configs[index]!, {
          env: { DATABASE_URL: '', SOVRIUM_DATA_DIR: dataDirs[index]! },
          until: (output) => hourlyLine.test(output),
        })
      const minuteOf = (output: string): number => {
        const match = output.match(hourlyLine)
        expect(match, output).not.toBeNull()
        return Number(match![1])
      }

      try {
        // WHEN: each app starts, and the first one starts a second time
        const minutes = []
        for (let index = 0; index < names.length; index++) {
          minutes.push(minuteOf(await startApp(index)))
        }
        const restarted = minuteOf(await startApp(0))

        // THEN: each start says at which minute of the hour its hourly
        // maintenance (form drafts, failure roll-up, account purge) runs
        for (const minute of minutes) {
          expect(minute).toBeGreaterThanOrEqual(0)
          expect(minute).toBeLessThanOrEqual(59)
        }

        // AND: an app keeps its minute from one start to the next
        expect(restarted).toBe(minutes[0])

        // AND: apps with different names do not all run theirs at the same
        // minute, so a host running several does not peak at one second
        expect(new Set(minutes).size).toBeGreaterThan(1)
      } finally {
        await Promise.all([
          ...configs.map((config) => cleanupTempConfigFile(config)),
          ...dataDirs.map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})),
        ])
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-026: a sweep that deleted nothing prints nothing, NODE_ENV=development included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: a studio's booking site with both sweeps armed and nothing to
      // sweep: a consultation form with an appointment question (the booking
      // link sweep) and an enquiry form that saves drafts (the draft sweep),
      // on a fresh data directory, so no draft and no booking exists
      const configPath = await createTempConfigFile(JSON.stringify(sweptStudioApp), 'json')
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-quiet-sweeps-'))

      try {
        // WHEN: it starts in development, where the log level resolves to
        // debug, and runs for the whole capture window (the boot sweeps run
        // before the server is announced; the window never closes early)
        const output = await captureStartupOutput(configPath, {
          env: {
            NODE_ENV: 'development',
            LOG_LEVEL: '',
            DATABASE_URL: '',
            SOVRIUM_DATA_DIR: dataDir,
          },
          until: () => false,
        })

        // THEN: the server booted and announced itself — the positive control
        // that keeps the absences below from passing on a dead boot
        expect(output).toMatch(/✓ Server ready in/)
        expect(output).toContain('[server] listening on')

        // AND: neither sweep reports its zero, at any level
        expect(output).not.toContain('[form-drafts]')
        expect(output).not.toContain('[booking-links]')
        expect(output).not.toMatch(/sweep deleted 0 /)
      } finally {
        await rm(dataDir, { recursive: true, force: true }).catch(() => {})
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-OUTPUT-027: the hourly-maintenance line names only the jobs the app has, and is absent from an app with none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: three apps — a brochure site with nothing to maintain, a members
      // area with sign-in only, and an intake desk with a draft-saving form and
      // an automation but no sign-in
      const apps = [
        { name: 'quiet-brochure', config: brochureSiteApp },
        { name: 'members-area', config: signInOnlyApp },
        { name: 'intake-desk', config: intakeDeskApp },
      ] as const
      const configs = await Promise.all(
        apps.map(({ config }) => createTempConfigFile(JSON.stringify(config), 'json'))
      )
      const dataDirs = await Promise.all(
        apps.map(({ name }) => mkdtemp(join(tmpdir(), `sovrium-hourly-${name}-`)))
      )
      const startApp = (index: number) =>
        captureStartupOutput(configs[index]!, {
          env: {
            NODE_ENV: '',
            LOG_LEVEL: '',
            DATABASE_URL: '',
            SOVRIUM_DATA_DIR: dataDirs[index]!,
          },
          until: (output) => output.includes('[server] listening on'),
        })

      try {
        // WHEN: each starts
        const [brochure, members, intake] = [
          await startApp(0),
          await startApp(1),
          await startApp(2),
        ]

        // THEN: the brochure site booted and prints no hourly-maintenance line
        expect(brochure).toContain('[server] listening on')
        expect(hourlyLineOf(brochure), brochure).toBeUndefined()

        // AND: the members area names the account purge, and only it
        const membersLine = hourlyLineOf(members) ?? ''
        expect(membersLine, members).toMatch(
          /hourly maintenance runs at minute \d{1,2} of each hour/
        )
        expect(membersLine).toContain('account purge')
        expect(membersLine).not.toContain('form drafts')
        expect(membersLine).not.toContain('failure roll-up')

        // AND: the intake desk names the form drafts and the failure roll-up,
        // and not the account purge it has no accounts for
        const intakeLine = hourlyLineOf(intake) ?? ''
        expect(intakeLine, intake).toMatch(/hourly maintenance runs at minute \d{1,2} of each hour/)
        expect(intakeLine).toContain('form drafts')
        expect(intakeLine).toContain('failure roll-up')
        expect(intakeLine).not.toContain('account purge')
      } finally {
        await Promise.all([
          ...configs.map((config) => cleanupTempConfigFile(config)),
          ...dataDirs.map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})),
        ])
      }
    }
  )

  test(
    'CLI-LOG-STARTUP-OUTPUT-REGRESSION: full startup-output-banner workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)

      // ----------------------------------------------------------------------
      // Scenario A: default startup output (minimal app, default log level)
      // ----------------------------------------------------------------------
      const defaultConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'regression-default-startup',
          design: { colors: { primary: '#3B82F6', secondary: '#10B981' } },
        }),
        'json'
      )
      try {
        const defaultOutput = await captureStartupOutput(defaultConfigPath)

        await test.step('CLI-LOG-OUTPUT-001: version header present', async () => {
          expect(defaultOutput).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        })

        await test.step('CLI-LOG-OUTPUT-018: header leads with the app, absent version defaults to v1.0.0', async () => {
          // This config declares no `version`, so the banner's own default
          // stands in; and no `description`, so the block closes right after.
          const { rows, index } = locateAppIdentityHeaderRow(defaultOutput)
          expect(index, `no app-identity header row:\n${defaultOutput}`).toBeGreaterThan(-1)
          expect(rows[index]).toMatch(
            /^regression-default-startup v1\.0\.0 \(Sovrium v\d+\.\d+\.\d+\)$/
          )
          expect(rows[index + 1]).toBe('')
        })

        await test.step('CLI-LOG-OUTPUT-002: no internal debug noise at default level', async () => {
          expect(defaultOutput).not.toContain('[Schema]')
          expect(defaultOutput).not.toContain('[CSS]')
          expect(defaultOutput).not.toContain('[Migrations]')
          expect(defaultOutput).not.toContain('[bootstrap-admin]')
          expect(defaultOutput).not.toContain('[executeSchemaInit]')
        })

        await test.step('CLI-LOG-OUTPUT-003: human-readable startup time', async () => {
          expect(defaultOutput).toMatch(/Server ready in \d+(\.\d+)?(ms|s)/)
        })

        await test.step('CLI-LOG-OUTPUT-004: server URL with → prefix', async () => {
          expect(defaultOutput).toMatch(/→ http:\/\/localhost:\d+/)
        })

        await test.step('CLI-LOG-OUTPUT-005: CSS size shown in KB', async () => {
          expect(defaultOutput).toMatch(/CSS compiled \(\d+ KB\)/)
        })

        await test.step('CLI-LOG-OUTPUT-006: minimal phases (SQLite default, no auth)', async () => {
          expect(defaultOutput).toMatch(/✓ CSS compiled/)
          expect(defaultOutput).toMatch(/✓ Server ready in/)
          // No DATABASE_URL → the zero-config SQLite default database phase.
          expect(defaultOutput).toMatch(/✓ Database: SQLite \(\.\/\.sovrium\/database\.db\)/)
        })

        await test.step('CLI-LOG-OUTPUT-007: database phase reflects DATABASE_URL', async () => {
          const databaseUrl = process.env.DATABASE_URL
          if (databaseUrl) {
            const dbOutput = await captureStartupOutput(defaultConfigPath, {
              env: { DATABASE_URL: databaseUrl },
            })
            expect(dbOutput).toMatch(/✓ Database: PostgreSQL/)
            expect(dbOutput).not.toContain('Database: SQLite')
          } else {
            const noDbOutput = await captureStartupOutput(defaultConfigPath, {
              env: { DATABASE_URL: '' },
            })
            expect(noDbOutput).toMatch(/✓ Database: SQLite \(\.\/\.sovrium\/database\.db\)/)
            expect(noDbOutput).not.toContain('Database: PostgreSQL')
          }
        })
      } finally {
        await cleanupTempConfigFile(defaultConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario B: Mode banner + default-level migration-spam suppression
      // ----------------------------------------------------------------------
      const modeBannerConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'regression-mode-banner' }),
        'json'
      )
      try {
        await test.step('CLI-LOG-OUTPUT-008: dev banner shows "✓ Mode: development"', async () => {
          const devOutput = await captureStartupOutput(modeBannerConfigPath, {
            env: { NODE_ENV: 'development', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
          })
          expect(devOutput).toMatch(/✓ Mode: development/)
          expect(devOutput).not.toContain('✓ Mode: production')
        })

        await test.step('CLI-LOG-OUTPUT-009: no migration/checksum [INFO] spam at default level', async () => {
          const defaultLevelOutput = await captureStartupOutput(modeBannerConfigPath, {
            env: {
              LOG_LEVEL: '',
              NODE_ENV: 'production',
              SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            },
          })
          expect(defaultLevelOutput).not.toContain('[recordMigration]')
          expect(defaultLevelOutput).not.toContain('[storeSchemaChecksum]')
          expect(defaultLevelOutput).not.toContain('[validateStoredChecksum]')
        })

        await test.step('CLI-LOG-OUTPUT-012: banner stays silent on admin line when app has no auth block', async () => {
          // Reuses modeBannerConfigPath (which has no `auth` block) so the
          // admin phase silently skips. No need to re-create a temp config.
          const noAuthOutput = await captureStartupOutput(modeBannerConfigPath, {
            env: {
              NODE_ENV: 'development',
              SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            },
          })
          expect(noAuthOutput).not.toContain('Admin:')
          expect(noAuthOutput).not.toContain('No admin user')
          expect(noAuthOutput).not.toContain('sovrium admin create')
        })

        // One capture, two criteria: this config declares neither `auth` nor
        // any storage-using surface, which is exactly what -015 and -017 gate on.
        const gatedOutput = await captureStartupOutput(modeBannerConfigPath, {
          env: {
            NODE_ENV: 'development',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
          },
        })

        await test.step('CLI-LOG-OUTPUT-015: no admin-console locator when the app declares no auth', async () => {
          // Same reasoning as the admin-email line above: the console is
          // mounted, but nobody can sign into it.
          expect(gatedOutput).toMatch(/→ http:\/\/localhost:\d+/)
          expect(gatedOutput).not.toContain('Admin console:')
        })

        await test.step('CLI-LOG-OUTPUT-017: no storage phase when the config uses no storage', async () => {
          // No bucket, no attachment field, no file-upload form field, so the
          // storage row is gated away while the rest of the infra block stays.
          expect(gatedOutput).not.toContain('Storage:')
          expect(gatedOutput).toMatch(/✓ Database:/)
          expect(gatedOutput).toMatch(/✓ Server ready in/)
        })
      } finally {
        await cleanupTempConfigFile(modeBannerConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario C: Better Auth verifier silence + admin display when an
      // admin user is seeded via AUTH_ADMIN_EMAIL/PASSWORD env vars.
      //
      // The schema is given a `created-by` field (which triggers
      // `needsUsersTable`) so `ensureBetterAuthUsersTable` actually runs
      // during schema init — that's what CLI-LOG-OUTPUT-010 needs to assert
      // silence on. The data dir is isolated so `bootstrapAdmin` sees a
      // fresh users table (without isolation other tests in this file leave
      // a different admin in the shared SQLite DB and the env-var bootstrap
      // is a no-op once any user exists — see `bootstrap-admin.ts:287-291`).
      // ----------------------------------------------------------------------
      const authConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'regression-auth-banner',
          // Declared `version` + an em-dashed `description` ride along on this
          // boot to cover CLI-LOG-OUTPUT-019/020 without a fifth server. Neither
          // key touches auth or schema init, so the criteria this scenario
          // already owns are unaffected.
          version: '2.1.0',
          description: 'A CRM workspace — contacts, deals, and tasks.',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'posts',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'created_by', type: 'created-by' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        }),
        'json'
      )
      const authDataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-regression-'))
      try {
        const adminEmail = 'regression-admin@example.com'
        const authOutput = await captureStartupOutput(authConfigPath, {
          env: {
            LOG_LEVEL: '',
            NODE_ENV: 'production',
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            AUTH_ADMIN_EMAIL: adminEmail,
            AUTH_ADMIN_PASSWORD: 'correct-horse-battery-staple',
            AUTH_ADMIN_NAME: 'Regression Admin',
            SOVRIUM_DATA_DIR: authDataDir,
          },
        })

        await test.step('CLI-LOG-OUTPUT-010: no [ensureBetterAuthUsersTable] [INFO] trace at default level; trace re-appears when LOG_LEVEL=debug', async () => {
          // The verifier MUST run on this boot (auth is configured) — the
          // sentinel is absence of the bracketed module tag in the captured
          // output, proving the two logInfo lines were demoted to logDebug.
          // The default-level branch is what the regression workflow exercises;
          // the LOG_LEVEL=debug branch is asserted exhaustively in the @spec
          // (CLI-LOG-OUTPUT-010), so we don't re-launch a debug-level server
          // here to keep the regression workflow single-shot.
          expect(authOutput).not.toContain('[ensureBetterAuthUsersTable]')
        })

        await test.step('CLI-LOG-OUTPUT-011: banner shows "✓ Admin: <email>" when an admin user exists', async () => {
          // AUTH_ADMIN_EMAIL was set → `bootstrapAdmin` provisioned the user
          // before the listener bound; the banner-time lookup must find them.
          expect(authOutput).toContain(`✓ Admin: ${adminEmail}`)
          // AND: env-var bootstrap closes the bootstrap-token window
          // (`bootstrap-token.ts:119`), so no token banner should appear.
          expect(authOutput).not.toContain('No admin user — claim one within 1 hour')
          expect(authOutput).not.toContain('First-admin token')
        })

        await test.step('CLI-LOG-OUTPUT-013: the admin-console locator sits directly under the server URL', async () => {
          // This config declares `auth` and leaves `admin` alone, so the
          // console is both served and reachable — the two conditions that
          // make the second address worth printing.
          const { rows, index, port } = locateServerUrlRow(authOutput)
          expect(index, `no bare server-URL row:\n${authOutput}`).toBeGreaterThanOrEqual(0)
          expect(rows[index + 1]).toBe(`→ Admin console: http://localhost:${port}/_admin/login`)
        })

        await test.step('CLI-LOG-OUTPUT-019: the declared app version displaces the v1.0.0 default', async () => {
          const { rows, index } = locateAppIdentityHeaderRow(authOutput)
          expect(index, `no app-identity header row:\n${authOutput}`).toBeGreaterThan(-1)
          expect(rows[index]).toMatch(
            /^regression-auth-banner v2\.1\.0 \(Sovrium v\d+\.\d+\.\d+\)$/
          )
          expect(authOutput).not.toContain('regression-auth-banner v1.0.0')
        })

        await test.step('CLI-LOG-OUTPUT-020: the description sits on its own row under the header', async () => {
          const { rows, index } = locateAppIdentityHeaderRow(authOutput)
          expect(index, `no app-identity header row:\n${authOutput}`).toBeGreaterThan(-1)
          expect(rows[index + 1]).toBe('A CRM workspace — contacts, deals, and tasks.')
          expect(rows[index + 2]).toBe('')
        })

        await test.step('CLI-LOG-OUTPUT-024: a start whose AUTH_ADMIN_EMAIL names no account, while other accounts exist, warns naming the variable, why it was ignored and the command that creates it', async () => {
          // A restart is the subject: the same data dir, now holding the admin
          // seeded above, started with AUTH_ADMIN_EMAIL naming another address.
          const restarted = await captureStartupOutput(authConfigPath, {
            env: {
              LOG_LEVEL: '',
              NODE_ENV: 'production',
              SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
              AUTH_ADMIN_EMAIL: 'second-admin@example.com',
              AUTH_ADMIN_PASSWORD: 'correct-horse-battery-staple',
              SOVRIUM_DATA_DIR: authDataDir,
            },
          })
          expect(restarted).toContain(`✓ Admin: ${adminEmail}`)
          const warning = restarted.split('\n').find((line) => line.includes('AUTH_ADMIN_EMAIL'))
          expect(warning, restarted).toBeDefined()
          expect(warning).toContain('second-admin@example.com')
          expect(warning).toMatch(/exist/i)
          expect(restarted).toContain('sovrium admin create second-admin@example.com')
          expect(restarted).not.toContain('correct-horse-battery-staple')
        })
      } finally {
        await rm(authDataDir, { recursive: true, force: true }).catch(() => {})
        await cleanupTempConfigFile(authConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario D: the two gates read the other way round — a config that
      // switches the console OFF while declaring a bucket. One boot covers
      // both the locator's absence and the storage row's presence.
      // ----------------------------------------------------------------------
      const gatedConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'regression-banner-gates',
          admin: false,
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'files' }],
        }),
        'json'
      )
      try {
        const gatesOutput = await captureStartupOutput(gatedConfigPath, {
          env: { NODE_ENV: 'development', SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
        })

        await test.step('CLI-LOG-OUTPUT-014: no admin-console locator when the console is not served', async () => {
          expect(gatesOutput).toMatch(/→ http:\/\/localhost:\d+/)
          expect(gatesOutput).not.toContain('Admin console:')
        })

        await test.step('CLI-LOG-OUTPUT-016: the storage phase appears when the config uses storage', async () => {
          expect(gatesOutput).toMatch(/✓ Storage: (Local|S3|PostgreSQL)/)
        })
      } finally {
        await cleanupTempConfigFile(gatedConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario E: a boot that RENDERS. One capture, two criteria — the two
      // startup chains are separate but are counted out of the same debug
      // narration, and booting the server is the expensive part rather than
      // the counting.
      // ----------------------------------------------------------------------
      const renderingConfigPath = await createTempConfigFile(JSON.stringify(RENDERING_APP), 'json')
      try {
        // Held open until the `listening on` row (the last line of boot) that
        // CLI-LOG-OUTPUT-023 asserts: the banner's URL row precedes it and can
        // arrive in a separate read, so the default stop could cut it off.
        const renderingOutput = await captureStartupOutput(renderingConfigPath, {
          env: { LOG_LEVEL: 'debug' },
          until: (captured) => captured.includes('[server] listening on http://localhost:'),
        })

        await test.step('CLI-LOG-OUTPUT-021: the database startup chain runs once per start, not once per render', async () => {
          // Positive control first: a crashed boot or a renamed log line would
          // otherwise satisfy "exactly one" by printing nothing at all.
          const runs = countDatabaseStartupRuns(renderingOutput)
          expect(
            runs,
            `saw no "${DATABASE_STARTUP_MARKER}" line, so this step graded nothing:\n${renderingOutput}`
          ).toBeGreaterThan(0)
          expect(
            runs,
            `expected one database startup chain per start, saw ${runs}:\n${renderingOutput}`
          ).toBe(1)
        })

        await test.step('CLI-LOG-OUTPUT-022: deferred startup maintenance runs once per start, not once per render', async () => {
          const runs = countDeferredMaintenanceRuns(renderingOutput)
          expect(
            runs,
            `saw no "${DEFERRED_MAINTENANCE_MARKER}" line, so this step graded nothing:\n${renderingOutput}`
          ).toBeGreaterThan(0)
          expect(
            runs,
            `expected one deferred maintenance pass per start, saw ${runs}:\n${renderingOutput}`
          ).toBe(1)
        })

        await test.step('CLI-LOG-OUTPUT-023: a boot that renders binds no listener for the render pass — one start opens one socket', async () => {
          // Two controls before the zero, because a boot that never rendered
          // and a boot that never started both satisfy "nothing was stopped".
          // The render pass ran, and the capture window reaches the real
          // server's own `listening on` row — the last line of boot, which the
          // capture's `until` waits for, so the window still ends before the
          // child is killed and excludes the real server's own `stopped`.
          expect(
            renderingOutput,
            `saw no "${RENDER_PASS_MARKER}" line, so this step graded nothing:\n${renderingOutput}`
          ).toContain(RENDER_PASS_MARKER)
          expect(renderingOutput).toContain('[server] listening on http://localhost:')

          const stopped = countStoppedListeners(renderingOutput)
          expect(
            stopped,
            `expected a start to bind exactly one listener — its own — so no server is stopped ` +
              `before it; saw ${stopped} "${SERVER_STOPPED_MARKER}" line(s):\n${renderingOutput}`
          ).toBe(0)
        })
      } finally {
        await cleanupTempConfigFile(renderingConfigPath)
      }

      await test.step('CLI-LOG-OUTPUT-025: a start logs the minute of each hour at which its hourly maintenance runs, the same minute on every start of an app and spread across apps, never minute 0 for all', async () => {
        // GIVEN: three apps that an operator runs side by side on one host
        const names = ['kestrel-crm', 'heron-payroll', 'osprey-inventory'] as const
        const configs = await Promise.all(
          names.map((name) =>
            createTempConfigFile(
              JSON.stringify({ name, auth: { strategies: [{ type: 'emailAndPassword' }] } }),
              'json'
            )
          )
        )
        const dataDirs = await Promise.all(
          names.map((name) => mkdtemp(join(tmpdir(), `sovrium-hourly-${name}-`)))
        )
        const hourlyLine = /hourly maintenance[^\n]*minute (\d{1,2})\b/i
        const startApp = (index: number) =>
          captureStartupOutput(configs[index]!, {
            env: { DATABASE_URL: '', SOVRIUM_DATA_DIR: dataDirs[index]! },
            until: (output) => hourlyLine.test(output),
          })
        const minuteOf = (output: string): number => {
          const match = output.match(hourlyLine)
          expect(match, output).not.toBeNull()
          return Number(match![1])
        }

        try {
          // WHEN: each app starts, and the first one starts a second time
          const minutes = []
          for (let index = 0; index < names.length; index++) {
            minutes.push(minuteOf(await startApp(index)))
          }
          const restarted = minuteOf(await startApp(0))

          // THEN: each start says at which minute of the hour its hourly
          // maintenance (form drafts, failure roll-up, account purge) runs
          for (const minute of minutes) {
            expect(minute).toBeGreaterThanOrEqual(0)
            expect(minute).toBeLessThanOrEqual(59)
          }

          // AND: an app keeps its minute from one start to the next
          expect(restarted).toBe(minutes[0])

          // AND: apps with different names do not all run theirs at the same
          // minute, so a host running several does not peak at one second
          expect(new Set(minutes).size).toBeGreaterThan(1)
        } finally {
          await Promise.all([
            ...configs.map((config) => cleanupTempConfigFile(config)),
            ...dataDirs.map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})),
          ])
        }
      })

      await test.step('CLI-LOG-OUTPUT-026: a sweep that deleted nothing prints nothing, NODE_ENV=development included', async () => {
        // GIVEN: a studio's booking site with both sweeps armed and nothing to sweep
        const configPath = await createTempConfigFile(JSON.stringify(sweptStudioApp), 'json')
        const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-quiet-sweeps-'))
        try {
          // WHEN: it starts in development and runs for the whole capture window
          const output = await captureStartupOutput(configPath, {
            env: {
              NODE_ENV: 'development',
              LOG_LEVEL: '',
              DATABASE_URL: '',
              SOVRIUM_DATA_DIR: dataDir,
            },
            until: () => false,
          })
          // THEN: the server booted, and neither sweep reports its zero
          expect(output).toMatch(/✓ Server ready in/)
          expect(output).toContain('[server] listening on')
          expect(output).not.toContain('[form-drafts]')
          expect(output).not.toContain('[booking-links]')
          expect(output).not.toMatch(/sweep deleted 0 /)
        } finally {
          await rm(dataDir, { recursive: true, force: true }).catch(() => {})
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-LOG-OUTPUT-027: the hourly-maintenance line names only the jobs the app has, and is absent from an app with none', async () => {
        // GIVEN: a brochure site, a members area with sign-in only, and an
        // intake desk with a draft-saving form and an automation
        const apps = [
          { name: 'quiet-brochure', config: brochureSiteApp },
          { name: 'members-area', config: signInOnlyApp },
          { name: 'intake-desk', config: intakeDeskApp },
        ] as const
        const configs = await Promise.all(
          apps.map(({ config }) => createTempConfigFile(JSON.stringify(config), 'json'))
        )
        const dataDirs = await Promise.all(
          apps.map(({ name }) => mkdtemp(join(tmpdir(), `sovrium-hourly-${name}-`)))
        )
        const startApp = (index: number) =>
          captureStartupOutput(configs[index]!, {
            env: {
              NODE_ENV: '',
              LOG_LEVEL: '',
              DATABASE_URL: '',
              SOVRIUM_DATA_DIR: dataDirs[index]!,
            },
            until: (output) => output.includes('[server] listening on'),
          })
        try {
          // WHEN: each starts
          const [brochure, members, intake] = [
            await startApp(0),
            await startApp(1),
            await startApp(2),
          ]
          // THEN: the brochure site prints no hourly-maintenance line
          expect(brochure).toContain('[server] listening on')
          expect(hourlyLineOf(brochure), brochure).toBeUndefined()
          // AND: the members area names the account purge, and only it
          const membersLine = hourlyLineOf(members) ?? ''
          expect(membersLine, members).toMatch(
            /hourly maintenance runs at minute \d{1,2} of each hour/
          )
          expect(membersLine).toContain('account purge')
          expect(membersLine).not.toContain('form drafts')
          expect(membersLine).not.toContain('failure roll-up')
          // AND: the intake desk names the form drafts and the failure roll-up only
          const intakeLine = hourlyLineOf(intake) ?? ''
          expect(intakeLine, intake).toMatch(
            /hourly maintenance runs at minute \d{1,2} of each hour/
          )
          expect(intakeLine).toContain('form drafts')
          expect(intakeLine).toContain('failure roll-up')
          expect(intakeLine).not.toContain('account purge')
        } finally {
          await Promise.all([
            ...configs.map((config) => cleanupTempConfigFile(config)),
            ...dataDirs.map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})),
          ])
        }
      })
    }
  )
})
