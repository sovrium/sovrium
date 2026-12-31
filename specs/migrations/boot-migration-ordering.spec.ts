/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  CURRENT_MIGRATIONS_PG,
  RELEASED_BASELINE_PG,
  appliedMigrationCount,
  baselineRelationExists,
  dropReleasedBaseline,
  migrationCount,
  seedReleasedBaseline,
} from '@/specs/helpers/released-baseline'

/**
 * E2E Tests for Boot-Time Migration Ordering (upgrade over an older release's database)
 *
 * Source: src/infrastructure/database/drizzle/migrate.ts
 *
 * An app that declares `app.auth` boots over a PostgreSQL database an older release
 * created, applies the pending migrations, and serves.
 *
 * ## Why the order matters
 *
 * `auth.oauth_resource` is created by
 * `drizzle/20260826115558_crazy_beyonder/migration.sql` (the Better Auth 1.7 upgrade),
 * migration 12 of 14. A v0.22.2 database stops at the seventh: seven applied rows, no
 * such table. The boot builds the auth instance BEFORE its migration phase, and Better
 * Auth reconciles the resources the `mcp()` plugin declares at construction time by
 * SELECTing `auth.oauth_resource`. That query must therefore not be fatal when the
 * table is still missing: the seed defers to first access, and the migrations then
 * create the table.
 *
 * ## Why every auth-enabled app is concerned
 *
 * `buildOauthServerPlugin` returns `[]` on `if (!authConfig)` and on nothing else — it
 * never reads `authConfig.oauthServer` — so `mcp()` mounts whenever `app.auth` exists.
 * `MCP_ENABLED` does NOT gate it; that flag only gates `seedMcpResourceServerClient`,
 * which runs AFTER migrations and tolerates its own failure. -003 pins that.
 *
 * ## Dialect
 *
 * Postgres only, deliberately: on SQLite the driver's own message already lets the
 * missing table be tolerated, so the SQLite lane cannot tell a boot that handles it
 * from one that does not.
 *
 * Better Auth's `seedResources` tolerates a missing table ("defer the seed to first
 * access") by matching a REGEX against `err.message`. `bun:sqlite` puts `no such table:
 * …` straight on the message. Drizzle's `DrizzleQueryError` puts the driver's message
 * on `.cause` and only `Failed query: <sql>` on `.message`, so on Postgres the adapter
 * restores the driver's message for the tolerance to match.
 *
 * ## Why these specs seed their own database
 *
 * The E2E harness builds its template database by applying TODAY'S migration set and
 * clones it per test, so a fixture-provided database is never "older". These specs
 * instead create a database of their own and apply the FROZEN v0.22.2 fixture
 * (`src/infrastructure/database/drizzle/__fixtures__/v0.22.2/pg`), then point the
 * spawned server at it with `rawDatabaseUrl`. That fixture is deliberately left in the
 * PRE-v1 layout — a flat `<NNNN>_<label>.sql` set with a `meta/_journal.json` — and is
 * seeded by the helper's legacy writer, so the boot under test performs the one-time
 * v0 → v1 bookkeeping-table upgrade a real install performs exactly once. Never
 * regenerate it with `drizzle-kit generate` and never convert it with `drizzle-kit up`:
 * doing either makes every spec here silently vacuous.
 *
 * ## What these specs pin — and what they deliberately do not
 *
 * They pin the OUTCOME an operator cares about: an auth-enabled app boots over a
 * previous-release Postgres database, drains the migration set, and serves.
 *
 * They do NOT pin the order itself: the boot constructs the auth instance, and queries
 * `auth.oauth_resource`, BEFORE the migration phase. The driver's message is restored
 * at the adapter seam (`auth/better-auth/adapter-errors.ts`) so Better Auth's own
 * missing-table tolerance matches, and the seed defers to first access as upstream
 * designed.
 *
 * These specs cannot tell the two apart: "never queried before migrating" and "queried,
 * and was tolerated" are indistinguishable from outside the process. The mechanism is
 * pinned one level down, in `adapter-errors.test.ts`, which asserts Better Auth's two
 * regexes against the restored message directly.
 *
 * Deferring `createAuthInstance` to first use is not an alternative:
 * `mcpResourceIdentifier()` reads `PORT`/`BASE_URL` at CALL time, so moving
 * construction across the port-binding boundary would desynchronise the resource
 * identity between the `createAuthInstance` call sites
 * (`APP-AI-MCP-AUTH-OAUTH-REGRESSION`). See US-MIGRATIONS-BOOT-MIGRATION-ORDERING,
 * DEC-099.
 */

/**
 * The minimum config concerned: any `app.auth` at all, whatever auth feature it
 * declares.
 */
const authEnabledApp = {
  name: 'upgrading-app',
  // `as const` on the WHOLE object, not per-field: `auth.strategies` is a
  // non-empty TUPLE in AppSchema, so a widened `[...]` array does not satisfy it.
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'body', type: 'long-text', required: true }],
    },
  ],
} as const

test.describe('US-MIGRATIONS-BOOT-MIGRATION-ORDERING: Pending migrations apply before any application code queries the tables they create', () => {
  test(
    'MIGRATION-BOOT-ORDERING-001: should start and serve when an auth-enabled app boots against a database left at the previous release migration baseline',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a database at the exact schema v0.22.2 shipped — seven applied
      // migrations, and no `auth.oauth_resource` (created only by 0011).
      const databaseUrl = await seedReleasedBaseline()

      try {
        const before = await appliedMigrationCount(databaseUrl)
        expect(before).toBe(migrationCount(RELEASED_BASELINE_PG))

        const table = await baselineRelationExists(databaseUrl, 'auth.oauth_resource')
        expect(table).toBe(false)

        // WHEN: the operator upgrades — the current binary boots over that database
        // with `app.auth` configured, exactly as `Procfile: web: bin/sovrium start`
        // does on every redeploy.
        await startServerWithSchema(authEnabledApp, { rawDatabaseUrl: databaseUrl })

        // THEN: the upgrade boot completed and the app serves.
        const response = await page.goto('/')
        expect(response?.status()).toBe(200)
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'MIGRATION-BOOT-ORDERING-002: should apply every pending migration during that boot, so the previously-missing table exists afterwards',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the same previous-release baseline — seven applied migrations.
      const databaseUrl = await seedReleasedBaseline()

      try {
        // WHEN: the current binary boots over it.
        await startServerWithSchema(authEnabledApp, { rawDatabaseUrl: databaseUrl })

        // THEN: the boot drained the migration set rather than skipping it — every
        // migration the current build ships is recorded as applied. An operator whose
        // only entry point is `sovrium start` migrates and boots in the same action.
        const after = await appliedMigrationCount(databaseUrl)
        expect(after).toBe(migrationCount(CURRENT_MIGRATIONS_PG))

        // AND: the table the auth instance reads exists — the migration that creates
        // it (`crazy_beyonder`) really ran, rather than the boot having been made to
        // tolerate its absence.
        const table = await baselineRelationExists(databaseUrl, 'auth.oauth_resource')
        expect(table).toBe(true)
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'MIGRATION-BOOT-ORDERING-003: should hold with MCP disabled, because the exposure is `app.auth` being present and not the MCP feature flag',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the previous-release baseline again.
      const databaseUrl = await seedReleasedBaseline()

      try {
        // WHEN: the app boots with MCP explicitly OFF. `MCP_ENABLED` is default-off
        // already; setting it false states the claim under test rather than relying on
        // an unset var. It gates only `seedMcpResourceServerClient`, which runs after
        // migrations and tolerates its own failure.
        await startServerWithSchema(authEnabledApp, {
          rawDatabaseUrl: databaseUrl,
          env: { MCP_ENABLED: 'false' },
        })

        // THEN: the boot still succeeds and migrates. `buildOauthServerPlugin` returns
        // `[]` only on `if (!authConfig)`, so `mcp()` — and its construction-time
        // SELECT on `auth.oauth_resource` — mounts for every auth-enabled app
        // regardless of this flag.
        const response = await page.goto('/')
        expect(response?.status()).toBe(200)

        const after = await appliedMigrationCount(databaseUrl)
        expect(after).toBe(migrationCount(CURRENT_MIGRATIONS_PG))
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  // ============================================================================
  // @regression — one operator upgrade, end to end: an auth-enabled app whose
  // database is at the previous release's baseline boots, migrates, and serves.
  // ============================================================================
  test(
    'MIGRATION-BOOT-ORDERING-REGRESSION: operator upgrades an auth-enabled app over a previous-release database and the boot migrates it before serving',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a production-shaped database frozen at the previous release.
      const databaseUrl = await seedReleasedBaseline()

      try {
        await test.step('MIGRATION-BOOT-ORDERING-001: the upgrade boot starts and serves', async () => {
          const before = await appliedMigrationCount(databaseUrl)
          expect(before).toBe(migrationCount(RELEASED_BASELINE_PG))

          await startServerWithSchema(authEnabledApp, {
            rawDatabaseUrl: databaseUrl,
            env: { MCP_ENABLED: 'false' },
          })

          const response = await page.goto('/')
          expect(response?.status()).toBe(200)
        })

        await test.step('MIGRATION-BOOT-ORDERING-002: the boot applied every pending migration', async () => {
          const after = await appliedMigrationCount(databaseUrl)
          expect(after).toBe(migrationCount(CURRENT_MIGRATIONS_PG))

          const table = await baselineRelationExists(databaseUrl, 'auth.oauth_resource')
          expect(table).toBe(true)
        })

        await test.step('MIGRATION-BOOT-ORDERING-003: the same guarantee held with MCP disabled', async () => {
          // The boot above ran with MCP_ENABLED=false, so reaching here at all is
          // the assertion. Re-state it against the live app: auth routes are
          // mounted, which is what proves the auth instance was really built
          // rather than skipped.
          //
          // Asserted against the auth SURFACE, not against a page. `/login` is
          // not an engine route — every app that has one declares it as a page
          // (`pages: [{ name: 'login', path: '/login', … }]`, as in
          // `specs/pages/auth-form-native-styling.spec.ts` and
          // `specs/cli/commands/dev-notice.spec.ts`), and `authEnabledApp` declares
          // no pages at all, so a 404 there is correct behaviour and says
          // nothing about auth. `/api/auth/*` is the surface the auth instance
          // actually mounts; `specs/ai/mcp/server.spec.ts` makes the identical
          // MCP-off claim the identical way.
          const session = await request.get('/api/auth/get-session')
          expect(session.status()).not.toBe(404)
        })
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )
})
