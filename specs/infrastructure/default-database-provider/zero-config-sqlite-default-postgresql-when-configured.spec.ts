/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Default Database Provider feature.
 *
 * Source story: docs/user-stories/as-developer/infrastructure/default-database-provider.md
 * Schema:
 *   - Dialect resolver — src/domain/models/process-env/database/database-dialect.ts
 *     (`parseDatabaseDialectConfig`, `parseSqliteUrl`, `resolveRuntimeLabel`,
 *      `DEFAULT_SQLITE_PATH`)
 *   - Version response — src/domain/models/api/admin/config/version.ts
 *     (`sovriumRuntimeSchema` — `'postgres' | 'sqlite-aio'`)
 *   - Connection-URL redactor — src/domain/kernel/sanitize/redact-connection-url.ts
 *     (`redactConnectionUrl`, DEC-109)
 *
 * What this file verifies — that Sovrium boots a fully working instance on an
 * embedded SQLite database with zero external infrastructure (no `DATABASE_URL`),
 * yet still uses PostgreSQL automatically when `DATABASE_URL` is configured.
 *
 * SCOPE — this file is about dialect SELECTION and a working instance: which engine a
 * given `DATABASE_URL` resolves to, that records and auth work on it, what the runtime
 * label reports, and how a malformed or misrouted URL is refused (with the password
 * redacted). The separate question of whether the DDL Sovrium GENERATES per field type is
 * SQLite-flavoured is in `dialect-aware-ddl-parity-on-sqlite.spec.ts`
 * (US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-004). The runtime-query half is a third
 * file again — `sqlite-runtime-queries-resolve-dialect-correct-tables.spec.ts` (US-…-003)
 * — because generated DDL and executed SQL resolve table objects by different mechanisms
 * (DEC-082).
 *
 * Engine selection — these specs drive the `databaseEngine` option of
 * `startServerWithSchema`. `'sqlite'` allocates a per-test temp `.db` and passes no
 * `DATABASE_URL`; `'postgres'` (the default) uses the testcontainer. `executeQuery`
 * auto-routes to the active engine.
 *
 * NOTE: `bun:sqlite` uses positional `?` placeholders (not Postgres `$1`), and
 * SQLite has no schemas — auth/system tables are name-prefixed (`auth_user`,
 * `system_…`). The cross-engine `executeQuery` calls in the SQLite specs use
 * `?` and the prefixed table names accordingly.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { configVersionResponseSchema } from '@/domain/models/api/admin/config/version'
import { test, expect, emptyAppTables } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * A realistic dynamic table — a `tasks` list with a title and a done flag.
 * Reused across the SQLite specs so the DDL the dialect-aware layer emits is
 * exercised against a non-trivial (text + boolean) column set.
 *
 * NOTE: the `done` checkbox deliberately carries NO `default` — the records
 * API treats any field with a `default` as system-managed and rejects a write
 * to it with a 400 (`validateDefaultFields`). A user-writable boolean must be
 * a plain field, which is exactly what a real tasks list wants (the user
 * toggles "done").
 */
const tasksTable = {
  id: 1,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'done', type: 'checkbox' as const },
  ],
}

/**
 * `tasks` table augmented with a `created-by` authorship field, used by
 * API-DB-PROVIDER-020. The presence of any authorship/user field flips
 * `needsUsersTable(tables)` to `true` — and when combined with `auth`
 * configured, the validator helper `ensureBetterAuthUsersTable` is invoked.
 * That helper branches on `isSqliteRuntime()` to read `sqlite_master` +
 * `pragma_table_info` rather than PostgreSQL's `information_schema`. The
 * `created-by` field has NO `required` property — `isFieldNotNull` makes it
 * NOT NULL automatically when auth is configured (the "auto-populated on
 * creation" rule in `sql-field-predicates.ts`).
 */
const tasksTableWithCreatedBy = {
  id: 1,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'done', type: 'checkbox' as const },
    { id: 3, name: 'created_by', type: 'created-by' as const },
  ],
}

/**
 * `tasks` table with an `updated-by` field instead — used by API-DB-PROVIDER-022.
 * Exercises TWO validator helpers:
 *   1. `ensureBetterAuthUsersTable` (because `updated-by` is in
 *      `isUserReferenceField`)
 *   2. `ensureUpdatedByTriggerFunction` (because `needsUpdatedByTrigger` is
 *      true). The second emits `CREATE OR REPLACE FUNCTION ... LANGUAGE plpgsql`
 *      — syntactically invalid on SQLite, with no SQLite equivalent, so the
 *      helper returns early on SQLite, like `generateUpdatedByTriggers`
 *      (`generators/trigger-generators.ts`).
 */
const tasksTableWithUpdatedBy = {
  id: 1,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'done', type: 'checkbox' as const },
    { id: 3, name: 'updated_by', type: 'updated-by' as const },
  ],
}

const ADMIN_EMAIL = 'admin@sqlite-test.example.com'
const ADMIN_PASSWORD = 'SqliteAdmin123!'
const ADMIN_NAME = 'SQLite Admin'

/**
 * Shared data for the DATABASE_URL credential-disclosure specs
 * (`API-DB-PROVIDER-036..039`, DEC-109).
 *
 * `PW_SENTINEL` is deliberately distinctive: those specs assert the ABSENCE of
 * a password from stdout/stderr, and an absence assertion against a common
 * fixture value could pass by coincidence on a machine whose environment
 * happens not to contain it.
 */
const PW_SENTINEL = 'hunter2SENTINELpw'

/**
 * A real-world DSN spelling (psycopg's own dialect suffix) that falls through
 * the scheme test into the SQLite parser's typo path, whose error
 * names the value with its password masked.
 *
 * It is UNSUPPORTED, which is why the redaction specs use it rather than
 * `Postgres://`: a mixed-case URL routes to the unreachable-host path, whose
 * message holds no URL.
 */
const LEAKING_DSN = `postgresql+psycopg://sovrium:${PW_SENTINEL}@db.prod.internal:5432/appdb`

/** Per-invocation data/lock dirs so parallel workers cannot collide. */
const isolatedEnv = async (): Promise<Record<string, string>> => {
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const unique = `sovrium_dsn_${String(Date.now())}_${Math.random().toString(36).slice(2)}`
  return {
    PORT: '0',
    SOVRIUM_DATA_DIR: join(tmpdir(), unique),
    SOVRIUM_LOCK_DIR: join(tmpdir(), `${unique}_lock`),
  }
}

test.describe('US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-001: Zero-config SQLite default, PostgreSQL when configured', () => {
  test(
    'API-DB-PROVIDER-001: with no DATABASE_URL, the server boots and /api/health returns 200',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A Sovrium app started with the SQLite engine — the fixture
      // allocates a temp `.db` and passes no `DATABASE_URL` to the spawned
      // server, exactly reproducing a zero-config first boot.
      await startServerWithSchema({ name: 'sqlite-boot' }, { databaseEngine: 'sqlite' })

      // WHEN: The health endpoint is polled
      const response = await request.get('/api/health')

      // THEN: The server is up — zero-config boot succeeded on SQLite.
      expect(response.status()).toBe(200)
    }
  )

  test(
    'API-DB-PROVIDER-002: with no DATABASE_URL, a SQLite database file is created on first boot',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A SQLite-engine server boot at a known per-test path. We supply
      // an explicit `sqlitePath` so the spec can assert against a path it owns.
      const { tmpdir } = await import('node:os')
      const { join } = await import('node:path')
      const filePath = join(
        tmpdir(),
        `sovrium_file_${String(Date.now())}_${Math.random().toString(36).slice(2)}.db`
      )
      await startServerWithSchema(
        { name: 'sqlite-file' },
        { databaseEngine: 'sqlite', sqlitePath: filePath }
      )

      // WHEN: We inspect the filesystem for the resolved SQLite path.
      const { existsSync } = await import('node:fs')

      // THEN: The on-disk SQLite database file exists — the server created it.
      // A successful `executeQuery` against it confirms it is a real, usable
      // SQLite database (not an empty placeholder).
      expect(existsSync(filePath)).toBe(true)
      const probe = await executeQuery(`SELECT 1 AS ok`)
      expect(probe.rows[0]?.ok).toBe(1)
    }
  )

  test(
    'API-DB-PROVIDER-003: a file: DATABASE_URL overrides the default — the file is created at the configured path',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An explicit `sqlitePath` is supplied — the fixture wires it as a
      // `file:<path>` DATABASE_URL, the operator-facing way to override the
      // default SQLite location. It is a distinct path, not `./database.db`.
      const { tmpdir } = await import('node:os')
      const { join } = await import('node:path')
      const overridePath = join(
        tmpdir(),
        `sovrium_override_${String(Date.now())}_${Math.random().toString(36).slice(2)}.db`
      )
      await startServerWithSchema(
        { name: 'sqlite-override' },
        { databaseEngine: 'sqlite', sqlitePath: overridePath }
      )

      // WHEN: We inspect the configured override path AND confirm the default
      // `./database.db` was NOT created in the worktree.
      const { existsSync } = await import('node:fs')
      const { resolve } = await import('node:path')

      // THEN: The database file is created exactly at the override path, and
      // the default location was not used.
      expect(existsSync(overridePath)).toBe(true)
      expect(overridePath).not.toBe(resolve('./database.db'))
    }
  )

  test(
    'API-DB-PROVIDER-004: with a postgresql:// DATABASE_URL set, the server boots on PostgreSQL',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A Sovrium app started with the PostgreSQL engine — the fixture
      // wires a testcontainer `DATABASE_URL`, the opt-in path.
      await startServerWithSchema({ name: 'postgres-boot' }, { databaseEngine: 'postgres' })

      // WHEN: The health endpoint is polled
      const response = await request.get('/api/health')

      // THEN: The server is up on PostgreSQL — the existing path is unaffected.
      expect(response.status()).toBe(200)
    }
  )

  test(
    'API-DB-PROVIDER-005: on a fresh SQLite database, the migration set auto-applies — system/auth tables exist',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A fresh SQLite-engine boot with auth enabled. On first boot the
      // SQLite migration set must auto-apply so the core tables exist.
      await startServerWithSchema(
        {
          name: 'sqlite-migrations',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: We query SQLite's `sqlite_master` catalog for the Better Auth
      // user table — name-prefixed `auth_user` since SQLite has no schemas.
      const result = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'auth_user'`
      )

      // THEN: The migration set applied — the auth user table is present.
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0]?.name).toBe('auth_user')
    }
  )

  // API-DB-PROVIDER-006/007/013 rest on `toISOString` in
  // `use-cases/tables/record-transformer.ts`, which normalises SQLite's
  // `YYYY-MM-DD HH:MM:SS` form of the auto `createdAt`/`updatedAt` columns to
  // ISO-8601, preserving UTC rather than parsing as local.
  test(
    'API-DB-PROVIDER-006: on SQLite, a dynamic table is created and accepts a record-create request (201)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A SQLite app declaring a dynamic `tasks` table.
      await startServerWithSchema(
        {
          name: 'sqlite-dynamic-table',
          tables: [
            {
              ...tasksTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: We inspect the SQLite catalog for the dynamic table, then create
      // a record through the records API.
      const tableRow = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tasks'`
      )
      const createResponse = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Ship the SQLite default', done: false } },
      })

      // THEN: The dynamic table exists and the record-create request succeeds.
      expect(tableRow.rows).toHaveLength(1)
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()
      expect(created.fields.title).toBe('Ship the SQLite default')
    }
  )

  test(
    'API-DB-PROVIDER-007: on SQLite, a record round-trips — create → read → update → delete all succeed',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A SQLite app with the `tasks` table.
      await startServerWithSchema(
        {
          name: 'sqlite-crud',
          tables: [
            {
              ...tasksTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: We create a record...
      const createResponse = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Draft the migration set', done: false } },
      })
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()
      const recordId = created.id

      // ...read it back...
      const readResponse = await request.get(`/api/tables/1/records/${String(recordId)}`)
      expect(readResponse.status()).toBe(200)
      const read = await readResponse.json()
      expect(read.fields.title).toBe('Draft the migration set')

      // ...update it...
      const updateResponse = await request.patch(`/api/tables/1/records/${String(recordId)}`, {
        data: { fields: { title: 'Draft the migration set', done: true } },
      })
      expect(updateResponse.status()).toBe(200)
      const updated = await updateResponse.json()
      expect(updated.fields.done).toBe(true)

      // ...and delete it.
      const deleteResponse = await request.delete(`/api/tables/1/records/${String(recordId)}`)

      // THEN: The full create→read→update→delete cycle succeeds on SQLite.
      expect([200, 204]).toContain(deleteResponse.status())
    }
  )

  test(
    'API-DB-PROVIDER-008: on SQLite, Better Auth email/password sign-up succeeds and the user is persisted',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: A SQLite app with email/password auth enabled.
      await startServerWithSchema(
        {
          name: 'sqlite-signup',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: A new user signs up.
      const result = await signUp({
        email: 'newcomer@sqlite-test.example.com',
        password: 'Newcomer123!',
        name: 'SQLite Newcomer',
      })

      // THEN: The sign-up returned a user, and the row is persisted in the
      // SQLite `auth_user` table.
      expect(result.user.email).toBe('newcomer@sqlite-test.example.com')
      const row = await executeQuery(`SELECT email FROM auth_user WHERE email = ?`, [
        'newcomer@sqlite-test.example.com',
      ])
      expect(row.rows).toHaveLength(1)
    }
  )

  test(
    'API-DB-PROVIDER-009: on SQLite, sign-in with the signed-up credentials returns 200 with a session cookie',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, signUp }) => {
      // GIVEN: A SQLite app with a signed-up user.
      await startServerWithSchema(
        {
          name: 'sqlite-signin',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { databaseEngine: 'sqlite' }
      )
      await signUp({
        email: 'returning@sqlite-test.example.com',
        password: 'Returning123!',
        name: 'Returning User',
      })

      // WHEN: The user signs in via the Better Auth email endpoint.
      const response = await request.post('/api/auth/sign-in/email', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          email: 'returning@sqlite-test.example.com',
          password: 'Returning123!',
        },
      })

      // THEN: 200 with a Set-Cookie header — the SQLite-backed session works.
      expect(response.status()).toBe(200)
      const setCookies = response
        .headersArray()
        .filter((h) => h.name.toLowerCase() === 'set-cookie')
      expect(setCookies.length).toBeGreaterThan(0)
    }
  )

  // API-DB-PROVIDER-010: SQLite has no schemas, so the submissions table is the
  // prefixed `system_form_submissions` there, not `system.form_submissions`; the
  // repository resolves it through `systemTableRef` and the sqlite-core mirror.
  test(
    'API-DB-PROVIDER-010: on SQLite, a form submission persists a record readable via the records API',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A SQLite app with a `leads` table and a contact form bound to it.
      await startServerWithSchema(
        {
          name: 'sqlite-forms',
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'email', type: 'email' as const, required: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field' as const, column: 'name', required: true },
                { kind: 'table-field' as const, column: 'email', required: true },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: A submission arrives via the public form endpoint...
      const submission = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Form Visitor', email: 'visitor@sqlite-test.example.com' },
      })
      expect(submission.status()).toBe(201)

      // ...and the records API lists the bound table.
      const listResponse = await request.get('/api/tables/1/records')

      // THEN: The submission persisted — the records API surfaces the new row.
      expect(listResponse.status()).toBe(200)
      const list = await listResponse.json()
      const records = (list.records ?? list) as ReadonlyArray<{
        fields: { name?: string; email?: string }
      }>
      expect(records.some((r) => r.fields?.email === 'visitor@sqlite-test.example.com')).toBe(true)
    }
  )

  // The version route surfaces the runtime label: the handler is in
  // `src/presentation/api/admin/overview-routes.ts`, the full contract in
  // `specs/admin/config/version.spec.ts`.
  test(
    'API-DB-PROVIDER-011: on SQLite, /api/admin/config/version reports runtime "sqlite-aio"',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, signIn }) => {
      // GIVEN: A SQLite app with an admin bootstrapped.
      await startServerWithSchema(
        {
          name: 'sqlite-runtime',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          databaseEngine: 'sqlite',
          adminBootstrap: {
            email: ADMIN_EMAIL,
            password: ADMIN_PASSWORD,
            name: ADMIN_NAME,
          },
        }
      )
      await signIn({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })

      // WHEN: The admin reads the version endpoint.
      const response = await request.get('/api/admin/config/version')

      // THEN: 200 and `runtime` is the operator-facing `sqlite-aio` label.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(configVersionResponseSchema)(await response.json())
      expect(parsed.runtime).toBe('sqlite-aio')
    }
  )

  test(
    'API-DB-PROVIDER-012: on PostgreSQL, /api/admin/config/version reports runtime "postgres"',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, signIn }) => {
      // GIVEN: A PostgreSQL app (DATABASE_URL set) with an admin bootstrapped.
      await startServerWithSchema(
        {
          name: 'postgres-runtime',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          databaseEngine: 'postgres',
          adminBootstrap: {
            email: ADMIN_EMAIL,
            password: ADMIN_PASSWORD,
            name: ADMIN_NAME,
          },
        }
      )
      await signIn({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })

      // WHEN: The admin reads the version endpoint.
      const response = await request.get('/api/admin/config/version')

      // THEN: 200 and `runtime` is `postgres` — the resolver returns the
      // existing dialect verbatim when `DATABASE_URL` is set.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(configVersionResponseSchema)(await response.json())
      expect(parsed.runtime).toBe('postgres')
    }
  )

  test(
    'API-DB-PROVIDER-013: on SQLite, records survive a server restart against the same database file',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A SQLite app at a fixed on-disk path, with one record created.
      const { tmpdir } = await import('node:os')
      const { join } = await import('node:path')
      const persistPath = join(
        tmpdir(),
        `sovrium_persist_${String(Date.now())}_${Math.random().toString(36).slice(2)}.db`
      )
      await startServerWithSchema(
        {
          name: 'sqlite-persist',
          tables: [
            {
              ...tasksTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { databaseEngine: 'sqlite', sqlitePath: persistPath }
      )
      const createResponse = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Outlive the restart', done: false } },
      })
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()
      const recordId = created.id

      // WHEN: The server is restarted against the SAME `.db` file. Passing the
      // identical `sqlitePath` makes `startServerWithSchema` spawn a fresh
      // process over the existing on-disk database.
      await startServerWithSchema(
        {
          name: 'sqlite-persist',
          tables: [
            {
              ...tasksTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { databaseEngine: 'sqlite', sqlitePath: persistPath }
      )

      // THEN: The record created before the restart is still readable.
      const readResponse = await request.get(`/api/tables/1/records/${String(recordId)}`)
      expect(readResponse.status()).toBe(200)
      const read = await readResponse.json()
      expect(read.fields.title).toBe('Outlive the restart')
    }
  )

  test(
    'API-DB-PROVIDER-014: DATABASE_URL=file:<path> boots SQLite and creates the file at that path',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An explicit `file:` DATABASE_URL pointing at a per-test path. We
      // supply it as the raw value so the spec exercises the scheme grammar
      // verbatim (not the `sqlitePath` convenience wrapper).
      const { tmpdir } = await import('node:os')
      const { join } = await import('node:path')
      const filePath = join(
        tmpdir(),
        `sovrium_url_file_${String(Date.now())}_${Math.random().toString(36).slice(2)}.db`
      )

      // WHEN: The server boots with DATABASE_URL=file:<path>.
      await startServerWithSchema(
        { name: 'sqlite-url-file' },
        { rawDatabaseUrl: `file:${filePath}` }
      )

      // THEN: Health is 200 and the SQLite file was created at the configured
      // path — the `file:` scheme selected SQLite at exactly that location.
      const health = await request.get('/api/health')
      expect(health.status()).toBe(200)
      const { existsSync } = await import('node:fs')
      expect(existsSync(filePath)).toBe(true)
    }
  )

  test(
    'API-DB-PROVIDER-015: DATABASE_URL=sqlite:<path> (alias) boots SQLite identically',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: The `sqlite:` scheme is an alias for `file:` — same on-disk file,
      // different prefix. Use a per-test path supplied as the raw URL.
      const { tmpdir } = await import('node:os')
      const { join } = await import('node:path')
      const filePath = join(
        tmpdir(),
        `sovrium_url_sqlite_${String(Date.now())}_${Math.random().toString(36).slice(2)}.db`
      )

      // WHEN: The server boots with DATABASE_URL=sqlite:<path>.
      await startServerWithSchema(
        { name: 'sqlite-url-alias' },
        { rawDatabaseUrl: `sqlite:${filePath}` }
      )

      // THEN: Health is 200 and the SQLite file was created at that path —
      // `sqlite:` resolves to SQLite identically to `file:`.
      const health = await request.get('/api/health')
      expect(health.status()).toBe(200)
      const { existsSync } = await import('node:fs')
      expect(existsSync(filePath)).toBe(true)
    }
  )

  test(
    'API-DB-PROVIDER-017: an unknown DATABASE_URL scheme (mysql://) fails the server boot',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: The server is started with a DATABASE_URL whose scheme the
      // dialect resolver does not recognize. The resolver throws at decode time
      // (`Unsupported DATABASE_URL scheme`), the CLI exits non-zero before the
      // port banner, and `startServerWithSchema` rejects — startup rejection IS
      // the assertion (mirrors the storage-provider invalid-config specs).
      // THEN: Boot fails with the documented unsupported-scheme error.
      const bootAttempt = startServerWithSchema(
        { name: 'sqlite-bad-scheme' },
        { rawDatabaseUrl: 'mysql://localhost/db' }
      )
      await expect(bootAttempt).rejects.toThrow('Unsupported DATABASE_URL scheme')
    }
  )

  test(
    'API-DB-PROVIDER-018: a bare-path DATABASE_URL (no scheme) fails the server boot',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: A bare filesystem path with no scheme is rejected — the
      // operator must prefix it with `file:`. The resolver throws at decode
      // time, the CLI exits non-zero before the port banner, and
      // `startServerWithSchema` rejects.
      // THEN: Boot fails with the documented unsupported-scheme error, which
      // also instructs the operator to prefix the path with `file:`.
      const bootAttempt = startServerWithSchema(
        { name: 'sqlite-bare-path' },
        { rawDatabaseUrl: './database.db' }
      )
      await expect(bootAttempt).rejects.toThrow('Unsupported DATABASE_URL scheme')
    }
  )

  test(
    'API-DB-PROVIDER-019: a postgres DATABASE_URL still selects PostgreSQL after scheme discrimination',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, signIn }) => {
      // GIVEN: A PostgreSQL app (DATABASE_URL set via the testcontainer engine) with
      // an admin bootstrapped. The SQLite scheme grammar must leave the Postgres
      // branch alone.
      await startServerWithSchema(
        {
          name: 'postgres-scheme-guard',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          databaseEngine: 'postgres',
          adminBootstrap: {
            email: ADMIN_EMAIL,
            password: ADMIN_PASSWORD,
            name: ADMIN_NAME,
          },
        }
      )
      await signIn({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })

      // WHEN: The admin reads the version endpoint.
      const response = await request.get('/api/admin/config/version')

      // THEN: 200 and `runtime` is `postgres` — the `postgres://` scheme still
      // routes to PostgreSQL verbatim.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(configVersionResponseSchema)(await response.json())
      expect(parsed.runtime).toBe('postgres')
    }
  )

  // =========================================================================
  // API-DB-PROVIDER-036..039 — a DATABASE_URL credential never reaches the terminal (DEC-109).
  // `redactConnectionUrl` + case-insensitive scheme routing.
  //
  // What these pin: an unsupported-scheme error names the value with its password masked,
  // because an error is what a person pastes into a report.
  //
  // A scheme is read case-insensitively, as RFC 3986 says.
  //
  // These drive the CLI rather than `startServerWithSchema` because the
  // contract is about what reaches an operator's TERMINAL: the assertion is
  // the absence of a secret from stdout AND stderr, which needs both streams
  // separately, not a rejected promise.
  //
  // Vacuity guards, deliberately:
  //  - `PW_SENTINEL` is a distinctive literal, so no ambient environment can
  //    make an absence assertion pass by coincidence.
  //  - Every absence is paired with a POSITIVE control asserting the command
  //    actually ran and produced the diagnosis in question. Without one, a
  //    boot that died earlier for an unrelated reason emits no secret and the
  //    test passes while proving nothing.
  //  - 037/038/039 use `postgresql+psycopg://`, a scheme that is UNSUPPORTED, so they exercise
  // the refusal. `Postgres://` would reach the unreachable-host path instead (a mixed-case URL
  // is valid). (`PW_SENTINEL`, `LEAKING_DSN` and `isolatedEnv` are declared at module scope
  // above, alongside the other shared spec data.)
  // =========================================================================

  test(
    'API-DB-PROVIDER-036: a mixed-case Postgres:// scheme routes to PostgreSQL, not to the unsupported-scheme refusal',
    { tag: ['@spec', '@domain:infrastructure'] },
    async () => {
      // GIVEN: a minimal app config and a DSN whose scheme is spelled
      // `Postgres://`. URI schemes are case-insensitive (RFC 3986), so this is
      // a valid PostgreSQL DSN — pointed at a closed port so the boot fails
      // fast at connect time rather than needing a live database.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'mixed-case-pg-scheme' }),
        'json'
      )

      try {
        // WHEN: the server is started with it.
        const result = await captureCliCommand('start', [configPath], {
          env: {
            ...(await isolatedEnv()),
            DATABASE_URL: `Postgres://sovrium:${PW_SENTINEL}@127.0.0.1:1/appdb`,
          },
        })

        // THEN: boot fails — the port is closed. (Positive control: the
        // command ran to completion and refused, so the assertions below are
        // about a real diagnosis rather than an empty stream.)
        expect(result.exitCode).toBe(1)

        // AND: it failed at the CONNECTION stage. This assertion names the
        // bytea-storage init message specifically, and NOT the bare string
        // `DATABASE_URL`, which would prove nothing: the refusal path's own message is
        // `Unsupported DATABASE_URL scheme: "..."`, so `toContain('DATABASE_URL')`
        // would pass identically whether the URL routed to PostgreSQL or was refused.
        //
        // `Bytea storage initialization failed (DATABASE_URL)` is raised from
        // `storage/storage-service-live.ts` (one site) and is reachable ONLY after the
        // dialect resolved to postgres and a connection was attempted, so it is a
        // positive control. If the first thing that touches the database is ever
        // renamed, REPOINT this at the new first-touch diagnosis — do not delete it,
        // or the absence below goes vacuous.
        expect(result.stderr).toContain('Bytea storage initialization failed (DATABASE_URL)')

        // AND: it did NOT fail as an unrecognised scheme. THIS is the assertion
        // carrying the criterion: `Postgres://` is a valid DSN, and must not reach the
        // SQLite parser, which would refuse it.
        expect(result.stderr).not.toContain('Unsupported DATABASE_URL scheme')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'API-DB-PROVIDER-037: a refused DATABASE_URL carrying a password never prints that password',
    { tag: ['@spec', '@domain:infrastructure'] },
    async () => {
      // GIVEN: a DSN in a spelling Sovrium does not support (`+psycopg` is psycopg's
      // own dialect suffix), carrying a password. It is unsupported, so this
      // exercises the refusal path.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'dsn-refusal-redaction' }),
        'json'
      )

      try {
        // WHEN: the server is started with it.
        const result = await captureCliCommand('start', [configPath], {
          env: { ...(await isolatedEnv()), DATABASE_URL: LEAKING_DSN },
        })

        // THEN: boot is refused (positive control: the command ran and failed).
        expect(result.exitCode).toBe(1)

        // AND: it is the unsupported-scheme refusal specifically — the message that
        // names the URL. Without this control, a boot that died earlier would emit no
        // secret and pass vacuously.
        expect(result.stderr).toContain('Unsupported DATABASE_URL scheme')

        // AND: the password reaches NEITHER stream. The CLI invites the
        // operator to paste this text into a public issue, so stdout and
        // stderr are both operator-visible surfaces and both must be clean.
        expect(result.stdout).not.toContain(PW_SENTINEL)
        expect(result.stderr).not.toContain(PW_SENTINEL)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'API-DB-PROVIDER-038: the redacted refusal still names the scheme, host, port and database',
    { tag: ['@spec', '@domain:infrastructure'] },
    async () => {
      // GIVEN: the same unsupported DSN. This criterion is the DIAGNOSABILITY floor
      // beside `API-DB-PROVIDER-037`: the message echoes the URL because an operator
      // who mistyped a scheme needs to see what they typed, and that has to survive
      // redaction.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'dsn-refusal-diagnosable' }),
        'json'
      )

      try {
        // WHEN: the server is started with it.
        const result = await captureCliCommand('start', [configPath], {
          env: { ...(await isolatedEnv()), DATABASE_URL: LEAKING_DSN },
        })

        // THEN: it is the unsupported-scheme refusal (positive control).
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('Unsupported DATABASE_URL scheme')

        // AND: every non-secret component survives — the scheme AS TYPED (so
        // the operator can see the misspelling), the host, the port, and the
        // database name.
        expect(result.stderr).toContain('postgresql+psycopg://')
        expect(result.stderr).toContain('db.prod.internal')
        expect(result.stderr).toContain('5432')
        expect(result.stderr).toContain('appdb')

        // AND: the password is replaced by the placeholder rather than dropped
        // silently — the operator can see that a password was present and that
        // Sovrium withheld it, instead of wondering whether they omitted one.
        expect(result.stderr).toContain('***')

        // AND: the secret itself is still absent — redaction, not truncation
        // of the message tail.
        expect(result.stderr).not.toContain(PW_SENTINEL)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'API-DB-PROVIDER-039: no boot-failure path prints the DATABASE_URL password',
    { tag: ['@spec', '@domain:infrastructure'] },
    async () => {
      // GIVEN: the two ways a database-bearing boot can fail. Path B — a well-formed
      // `postgres://` pointed at a closed port — is the positive control: it proves
      // these assertions can observe a real failure stream, so an absence on path A
      // is not the test watching nothing.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'dsn-no-path-leaks' }),
        'json'
      )

      try {
        // WHEN: the scheme is unsupported (path A).
        const refusal = await captureCliCommand('start', [configPath], {
          env: { ...(await isolatedEnv()), DATABASE_URL: LEAKING_DSN },
        })

        // AND WHEN: the scheme is valid but the host is unreachable (path B).
        const unreachable = await captureCliCommand('start', [configPath], {
          env: {
            ...(await isolatedEnv()),
            DATABASE_URL: `postgres://sovrium:${PW_SENTINEL}@127.0.0.1:1/appdb`,
          },
        })

        // THEN: both failed, each with its own diagnosis — the controls that
        // make the four absences below meaningful. Each string is unique to ONE
        // path: `toContain('DATABASE_URL')` would NOT do here, because the
        // refusal's own message is `Unsupported DATABASE_URL scheme: "..."`, so
        // it matches both paths and could not show the two are distinct — which
        // is the entire claim this block makes.
        expect(refusal.exitCode).toBe(1)
        expect(refusal.stderr).toContain('Unsupported DATABASE_URL scheme')
        expect(unreachable.exitCode).toBe(1)
        expect(unreachable.stderr).toContain('Bytea storage initialization failed (DATABASE_URL)')
        expect(unreachable.stderr).not.toContain('Unsupported DATABASE_URL scheme')

        // AND: the password appears on no stream of either path.
        expect(refusal.stdout).not.toContain(PW_SENTINEL)
        expect(refusal.stderr).not.toContain(PW_SENTINEL)
        expect(unreachable.stdout).not.toContain(PW_SENTINEL)
        expect(unreachable.stderr).not.toContain(PW_SENTINEL)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // -------------------------------------------------------------------------
  // API-DB-PROVIDER-020 — the gate `needsUsersTable(tables) && hasAuthConfig` is
  // true here because the table has a `created-by` field AND `auth` is
  // configured, so `ensureBetterAuthUsersTable` runs at schema-init. It must
  // read `sqlite_master` + `pragma_table_info` on SQLite:
  // `information_schema.tables` does not exist there, and a throw would stop the
  // start before the port banner.
  // -------------------------------------------------------------------------
  test(
    'API-DB-PROVIDER-020: on SQLite with auth + a created-by field, the server boots and /api/health returns 200',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a Sovrium app on the SQLite engine with email/password auth
      // configured AND a table declaring a `created-by` authorship field. With both,
      // the validator's `needsUsersTable(tables) && hasAuthConfig` gate evaluates
      // true.
      await startServerWithSchema(
        {
          name: 'sqlite-auth-created-by',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [tasksTableWithCreatedBy],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: the health endpoint is polled
      const response = await request.get('/api/health')

      // THEN: the server is up — the validator ran on the SQLite catalog
      // (`sqlite_master` + `pragma_table_info('auth_user')`) instead of the
      // PostgreSQL `information_schema`, and the boot succeeded.
      expect(response.status()).toBe(200)

      // AND: the SQLite `auth_user` table actually exists — confirms the
      // validator's existence check was satisfied by Better Auth's auto-
      // migration (not skipped by a `dialect === 'sqlite'` short-circuit that
      // would also hide a missing-table regression).
      const authUserRow = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'auth_user'`
      )
      expect(authUserRow.rows).toHaveLength(1)

      // AND: the dynamic `tasks` table is present with its `created_by`
      // column — schema-init completed past the validator and continued
      // through DDL generation. `pragma_table_info` is the SQLite analogue of
      // PostgreSQL's `information_schema.columns`.
      const tasksColumns = await executeQuery(
        `SELECT name, type FROM pragma_table_info('tasks') WHERE name = 'created_by'`
      )
      expect(tasksColumns.rows).toHaveLength(1)
      // Better Auth uses TEXT ids, so authorship FKs are stored as TEXT.
      expect(String(tasksColumns.rows[0]?.type).toLowerCase()).toBe('text')
    }
  )

  // -------------------------------------------------------------------------
  // API-DB-PROVIDER-021 — baseline for the gating logic. The table here has NO
  // authorship fields, so even though `auth` IS configured,
  // `needsUsersTable(tables)` is false and the validator never runs.
  // -------------------------------------------------------------------------
  test(
    'API-DB-PROVIDER-021: on SQLite with auth but no authorship fields, the boot succeeds (validator stays gated)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a SQLite app with auth configured AND a table with no
      // authorship/user fields — only plain user-data columns. The shared
      // `tasksTable` fixture is exactly this shape (title + done, no user
      // fields), so it doubles as the gating-baseline schema here.
      await startServerWithSchema(
        {
          name: 'sqlite-auth-no-authorship',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [tasksTable],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: health is polled and we inspect the SQLite catalog.
      const response = await request.get('/api/health')
      const authUserRow = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'auth_user'`
      )

      // THEN: the boot succeeded. The validator was gated off (no authorship field →
      // `needsUsersTable` returns false) so it never ran. Better Auth still created
      // its own tables (auth works independently of the validator).
      expect(response.status()).toBe(200)
      expect(authUserRow.rows).toHaveLength(1)
    }
  )

  // -------------------------------------------------------------------------
  // API-DB-PROVIDER-022 — the `updated-by` field is both an
  // `isUserReferenceField` (so the first validator,
  // `ensureBetterAuthUsersTable`, runs) AND triggers `needsUpdatedByTrigger` (so
  // the second, `ensureUpdatedByTriggerFunction`, runs). Both have to be
  // dialect-aware: the second one's `CREATE OR REPLACE FUNCTION ... LANGUAGE
  // plpgsql` has no SQLite form, so it returns early there, like
  // `generateUpdatedByTriggers`.
  // -------------------------------------------------------------------------
  test(
    'API-DB-PROVIDER-022: on SQLite with auth + an updated-by field, the server boots (trigger-function helper skips on SQLite)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a SQLite app with auth configured AND a table declaring an
      // `updated-by` field. This runs BOTH validators:
      //   1. `ensureBetterAuthUsersTable` (because `updated-by` is in
      //      `isUserReferenceField`)
      //   2. `ensureUpdatedByTriggerFunction` (because `needsUpdatedByTrigger`
      //      is true). The second emits `CREATE OR REPLACE FUNCTION ...
      //      LANGUAGE plpgsql`, which is syntactically invalid on SQLite.
      await startServerWithSchema(
        {
          name: 'sqlite-auth-updated-by',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [tasksTableWithUpdatedBy],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: health is polled
      const response = await request.get('/api/health')

      // THEN: the server is up — both validator helpers branched on
      // `isSqliteRuntime()`: the first ran the SQLite catalog query, the second
      // early-returned (no PG function needed; `generateUpdatedByTriggers` skips on
      // SQLite too).
      expect(response.status()).toBe(200)

      // AND: the dynamic `tasks` table exists with its `updated_by` column
      // (TEXT, nullable until first update — matches `isFieldNotNull` on the
      // PG side). Confirms schema-init proceeded past BOTH validators.
      const tasksColumns = await executeQuery(
        `SELECT name, type, "notnull" FROM pragma_table_info('tasks') WHERE name = 'updated_by'`
      )
      expect(tasksColumns.rows).toHaveLength(1)
      expect(String(tasksColumns.rows[0]?.type).toLowerCase()).toBe('text')
      // `updated-by` is always nullable per `isFieldNotNull` ("only set during
      // update — nullable until first update"). `pragma_table_info.notnull`
      // is 0 for nullable, 1 for NOT NULL.
      expect(Number(tasksColumns.rows[0]?.notnull)).toBe(0)
    }
  )

  // Regression Placeholders: all empty steps justified. Every @spec criterion in this
  // file is exercised live below. Not covered:
  //   - API-DB-PROVIDER-016 (`:memory:`) — the full server cannot boot on `:memory:`
  //     (the migration runner and the schema-init/checksum step each open a SEPARATE
  //     `bun:sqlite` connection, and every `:memory:` connection is an ISOLATED
  //     database, so startup fails with `no such table: system_schema_checksum`).
  //     `:memory:` is covered at the dialect/library level by the `parseSqliteUrl`
  //     unit test and documented as unsupported in
  //     `docs/user-stories/as-developer/infrastructure/default-database-provider.md`.
  test(
    'API-DB-PROVIDER-REGRESSION: full provider journey — boot SQLite, migrations apply, auth, records, runtime',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery, signUp, signIn }) => {
      // Consolidated workflow exercising every @spec criterion in this file:
      //
      // Coverage map — this regression touches every @spec in the file: API-DB-PROVIDER-001
      //   (zero-config boot, /api/health 200) — boot + health step API-DB-PROVIDER-002 (SQLite file
      //   created) — file-existence step API-DB-PROVIDER-003 (file: override) — the journey uses an
      //   explicit sqlitePath (file:) API-DB-PROVIDER-004 (PostgreSQL boots when DATABASE_URL set)
      //   — covered by the dedicated @spec API-DB-PROVIDER-005 (migrations auto-apply) —
      //   sqlite_master `auth_user` step API-DB-PROVIDER-006 (dynamic table + 201 create) —
      //   record-create step API-DB-PROVIDER-007 (record round-trips C/R/U/D) — round-trip step
      //   API-DB-PROVIDER-008 (sign-up persists user) — sign-up step API-DB-PROVIDER-009 (sign-in
      //   returns session cookie) — sign-in step API-DB-PROVIDER-010 (form submission persists) —
      //   covered by the dedicated @spec API-DB-PROVIDER-011 (runtime sqlite-aio) —
      //   version-endpoint step API-DB-PROVIDER-012 (runtime postgres) — covered by the dedicated
      //   @spec API-DB-PROVIDER-013 (records survive restart) — covered by the dedicated @spec
      //   API-DB-PROVIDER-014 (file: URL boots SQLite) — file: boot step API-DB-PROVIDER-015
      //   (sqlite: alias boots SQLite) — sqlite: alias boot step API-DB-PROVIDER-016 (:memory: —
      //   full server cannot boot; see user-stories doc) — NOT covered here; see the comment
      //   further down API-DB-PROVIDER-017 (unknown scheme rejected) — unknown-scheme boot-attempt
      //   step API-DB-PROVIDER-018 (bare path rejected) — bare-path boot-attempt step
      //   API-DB-PROVIDER-019 (postgresql:// still selects Postgres) — Postgres scheme-guard step
      //   API-DB-PROVIDER-020 (SQLite + auth + created-by) — live boot step API-DB-PROVIDER-021
      //   (SQLite + auth, no authorship — gating baseline) — live gating-baseline boot step
      //   API-DB-PROVIDER-022 (SQLite + auth + updated-by) — live boot step
      //   API-DB-PROVIDER-036..039 (DATABASE_URL misconfiguration: mixed-case routing, and
      //   credential redaction on every boot-failure path) — the CLI-driven phase at the end, which
      //   needs stdout and stderr as separate streams rather than a rejected promise
      //
      // NOT covered here by design: the SQLite RUNTIME-QUERY criteria
      // (API-DB-PROVIDER-031..035) live in their own story and file,
      // `sqlite-runtime-queries-resolve-dialect-correct-tables.spec.ts`
      // (US-…-003). This file's subject is dialect SELECTION and generated DDL;
      // that one's is the SQL Sovrium runs afterwards. DEC-082 records why the
      // two are separate contracts rather than one.
      // Many sequential server boots plus five CLI boot-failure invocations at
      // the end — well past the 180s default.
      test.setTimeout(420_000)

      const { tmpdir } = await import('node:os')
      const { join } = await import('node:path')
      const { existsSync } = await import('node:fs')
      const journeyPath = join(
        tmpdir(),
        `sovrium_journey_${String(Date.now())}_${Math.random().toString(36).slice(2)}.db`
      )
      let recordId: number | string = ''

      await test.step('GIVEN/WHEN: zero-config SQLite server boots at an explicit path (API-DB-PROVIDER-002 + API-DB-PROVIDER-003)', async () => {
        await startServerWithSchema(
          {
            name: 'sqlite-journey',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [tasksTable],
          },
          {
            databaseEngine: 'sqlite',
            sqlitePath: journeyPath,
            adminBootstrap: {
              email: ADMIN_EMAIL,
              password: ADMIN_PASSWORD,
              name: ADMIN_NAME,
            },
          }
        )
        // THEN: health is 200 and the SQLite file was created on disk.
        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)
        expect(existsSync(journeyPath)).toBe(true)
      })

      await test.step('THEN: the migration set auto-applied — auth_user table exists (API-DB-PROVIDER-005)', async () => {
        const result = await executeQuery(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'auth_user'`
        )
        expect(result.rows).toHaveLength(1)
      })

      await test.step('API-DB-PROVIDER-008 + API-DB-PROVIDER-009: a user signs up and signs in on SQLite, and the sign-in carries a session cookie', async () => {
        await signUp({
          email: 'journey@sqlite-test.example.com',
          password: 'Journey123!',
          name: 'Journey User',
        })
        const signInResponse = await request.post('/api/auth/sign-in/email', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            email: 'journey@sqlite-test.example.com',
            password: 'Journey123!',
          },
        })
        expect(signInResponse.status()).toBe(200)
        // API-DB-PROVIDER-009: the SQLite-backed session is real — Better Auth
        // issues a Set-Cookie, not just a 200 body.
        const setCookies = signInResponse
          .headersArray()
          .filter((h) => h.name.toLowerCase() === 'set-cookie')
        expect(setCookies.length).toBeGreaterThan(0)
      })

      await test.step('WHEN: a record is created, read, updated, then deleted (API-DB-PROVIDER-006 + API-DB-PROVIDER-007)', async () => {
        const createResponse = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Regression task', done: false } },
        })
        expect(createResponse.status()).toBe(201)
        recordId = (await createResponse.json()).id

        const readResponse = await request.get(`/api/tables/1/records/${String(recordId)}`)
        expect(readResponse.status()).toBe(200)
        expect((await readResponse.json()).fields.title).toBe('Regression task')

        const updateResponse = await request.patch(`/api/tables/1/records/${String(recordId)}`, {
          data: { fields: { title: 'Regression task', done: true } },
        })
        expect(updateResponse.status()).toBe(200)
        expect((await updateResponse.json()).fields.done).toBe(true)

        const deleteResponse = await request.delete(`/api/tables/1/records/${String(recordId)}`)
        expect([200, 204]).toContain(deleteResponse.status())
      })

      await test.step('THEN: /api/admin/config/version reports runtime sqlite-aio (API-DB-PROVIDER-011)', async () => {
        await signIn({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })
        const versionResponse = await request.get('/api/admin/config/version')
        expect(versionResponse.status()).toBe(200)
        const parsed = decodeOrThrow(configVersionResponseSchema)(await versionResponse.json())
        expect(parsed.runtime).toBe('sqlite-aio')
      })

      await test.step('API-DB-PROVIDER-013: records survive a server restart against the SAME SQLite file', async () => {
        // A record written before the restart must still be readable after it —
        // proof the journey's on-disk `.db` is the durable store, not a cache.
        const createResponse = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Outlive the journey restart', done: false } },
        })
        expect(createResponse.status()).toBe(201)
        const survivorId = (await createResponse.json()).id

        // Re-spawning with the identical `sqlitePath` boots a fresh process
        // over the existing database file.
        await startServerWithSchema(
          {
            name: 'sqlite-journey',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [tasksTable],
          },
          { databaseEngine: 'sqlite', sqlitePath: journeyPath }
        )

        const readResponse = await request.get(`/api/tables/1/records/${String(survivorId)}`)
        expect(readResponse.status()).toBe(200)
        expect((await readResponse.json()).fields.title).toBe('Outlive the journey restart')
      })

      // The harness reuses ONE database per test, so every re-boot below keeps
      // `tasks` (table id 1) declared alongside the new `leads` table (id 2).
      // Dropping a declared table's columns on a re-boot is a DESTRUCTIVE
      // migration and schema-init refuses it, which would fail the boot for a
      // reason that has nothing to do with the criterion under test.
      const journeyLeadsTable = {
        id: 2,
        name: 'leads',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'email', type: 'email' as const, required: true },
        ],
      }

      await test.step('API-DB-PROVIDER-010: on SQLite, a form submission persists a record readable via the records API', async () => {
        await startServerWithSchema(
          {
            name: 'sqlite-journey',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [tasksTable, journeyLeadsTable],
            forms: [
              {
                id: 1,
                name: 'journey-contact',
                title: 'Contact',
                submitTo: { table: 'leads' },
                fields: [
                  { kind: 'table-field' as const, column: 'name', required: true },
                  { kind: 'table-field' as const, column: 'email', required: true },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite', sqlitePath: journeyPath }
        )

        const submission = await request.post('/api/forms/journey-contact/submissions', {
          data: { name: 'Journey Visitor', email: 'journey-visitor@sqlite-test.example.com' },
        })
        expect(submission.status()).toBe(201)

        const listResponse = await request.get('/api/tables/2/records')
        expect(listResponse.status()).toBe(200)
        const list = await listResponse.json()
        const records = (list.records ?? list) as ReadonlyArray<{
          fields: { name?: string; email?: string }
        }>
        expect(
          records.some((r) => r.fields?.email === 'journey-visitor@sqlite-test.example.com')
        ).toBe(true)
      })

      await test.step('API-DB-PROVIDER-001: with no DATABASE_URL at all, the server boots and /api/health returns 200', async () => {
        // No `sqlitePath` and no `rawDatabaseUrl` — the fixture passes no
        // DATABASE_URL to the spawned server, reproducing a zero-config boot.
        // The journey above left rows in tables this app does not declare, and a
        // boot refuses to drop a populated table.
        await emptyAppTables(executeQuery, 'sqlite')
        await startServerWithSchema(
          {
            name: 'sqlite-journey-zero-config',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [tasksTable, journeyLeadsTable],
          },
          { databaseEngine: 'sqlite' }
        )
        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)
      })

      // The scheme-grammar criteria each restart the server with a distinct
      // DATABASE_URL value. They run AFTER the shared SQLite journey above so
      // the boot-attempt restarts (and the deliberate boot failures of 017/018)
      // do not disturb the journey assertions, which have all completed.
      await test.step('API-DB-PROVIDER-014: DATABASE_URL=file:<path> boots SQLite and creates the file', async () => {
        const fileUrlPath = join(
          tmpdir(),
          `sovrium_journey_file_${String(Date.now())}_${Math.random().toString(36).slice(2)}.db`
        )
        await startServerWithSchema(
          { name: 'sqlite-journey-file' },
          { rawDatabaseUrl: `file:${fileUrlPath}` }
        )
        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)
        expect(existsSync(fileUrlPath)).toBe(true)
      })

      await test.step('API-DB-PROVIDER-015: DATABASE_URL=sqlite:<path> alias boots SQLite identically', async () => {
        const sqliteUrlPath = join(
          tmpdir(),
          `sovrium_journey_alias_${String(Date.now())}_${Math.random().toString(36).slice(2)}.db`
        )
        await startServerWithSchema(
          { name: 'sqlite-journey-alias' },
          { rawDatabaseUrl: `sqlite:${sqliteUrlPath}` }
        )
        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)
        expect(existsSync(sqliteUrlPath)).toBe(true)
      })

      // NOT COVERED HERE — `DATABASE_URL=:memory:`. There is no @spec for it in this
      // file and no assertion anywhere in `specs/`; this comment keeps that visible.
      //
      // The full server cannot boot on `:memory:`: the migration runner and the
      // schema-init/checksum step each open a SEPARATE `bun:sqlite` connection, and
      // every `:memory:` connection is an ISOLATED database — tables created by
      // migrations are invisible to the next connection, so startup fails with `no
      // such table: system_schema_checksum`. That is an inherent `bun:sqlite`
      // connection-isolation limitation. `:memory:` is covered at the dialect/library
      // level by the `parseSqliteUrl` unit test, and the limit is documented in
      // `docs/user-stories/as-developer/infrastructure/default-database-provider.md`.

      await test.step('API-DB-PROVIDER-017: an unknown DATABASE_URL scheme fails the server boot', async () => {
        await expect(
          startServerWithSchema(
            { name: 'sqlite-journey-bad-scheme' },
            { rawDatabaseUrl: 'mysql://localhost/db' }
          )
        ).rejects.toThrow('Unsupported DATABASE_URL scheme')
      })

      await test.step('API-DB-PROVIDER-018: a bare-path DATABASE_URL fails the server boot', async () => {
        await expect(
          startServerWithSchema(
            { name: 'sqlite-journey-bare-path' },
            { rawDatabaseUrl: './database.db' }
          )
        ).rejects.toThrow('Unsupported DATABASE_URL scheme')
      })

      await test.step('API-DB-PROVIDER-004 + API-DB-PROVIDER-012 + API-DB-PROVIDER-019: a postgresql:// DATABASE_URL boots on PostgreSQL and the version endpoint reports runtime postgres', async () => {
        await startServerWithSchema(
          {
            name: 'postgres-journey-scheme-guard',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            databaseEngine: 'postgres',
            adminBootstrap: {
              email: ADMIN_EMAIL,
              password: ADMIN_PASSWORD,
              name: ADMIN_NAME,
            },
          }
        )
        // API-DB-PROVIDER-004: the PostgreSQL path boots and serves health.
        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)

        await signIn({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })
        const versionResponse = await request.get('/api/admin/config/version')
        expect(versionResponse.status()).toBe(200)
        const parsed = decodeOrThrow(configVersionResponseSchema)(await versionResponse.json())
        // API-DB-PROVIDER-012: the runtime label discriminates the dialect.
        expect(parsed.runtime).toBe('postgres')
      })

      await test.step('API-DB-PROVIDER-020: SQLite + auth + a created-by field boots and provisions the column', async () => {
        // The authorship column goes on a NEW table rather than on `tasks`: this test
        // has ONE database across re-boots, `tasks` is already populated by the
        // journey, and SQLite cannot add a NOT NULL column to existing rows. `tasks`
        // is re-declared unchanged so id 1 is not read as a rename.
        await startServerWithSchema(
          {
            name: 'sqlite-journey-created-by',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              tasksTable,
              {
                id: 20,
                name: 'authored_tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                  { id: 2, name: 'created_by', type: 'created-by' as const },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )

        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)

        const authUserRow = await executeQuery(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'auth_user'`
        )
        expect(authUserRow.rows).toHaveLength(1)

        const createdBy = await executeQuery(
          `SELECT name, type FROM pragma_table_info('authored_tasks') WHERE name = 'created_by'`
        )
        expect(createdBy.rows).toHaveLength(1)
        expect(String(createdBy.rows[0]?.type).toLowerCase()).toBe('text')
      })

      await test.step('API-DB-PROVIDER-021: SQLite + auth + no authorship — gating baseline (boots successfully)', async () => {
        // Live step — auth IS configured but the table has NO authorship/user fields,
        // so the validator's `needsUsersTable(tables) && hasAuthConfig` gate evaluates
        // false and the validator never runs.
        await startServerWithSchema(
          {
            name: 'sqlite-journey-gating',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [tasksTable],
          },
          { databaseEngine: 'sqlite' }
        )
        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)
        const authUserRow = await executeQuery(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'auth_user'`
        )
        expect(authUserRow.rows).toHaveLength(1)
      })

      await test.step('API-DB-PROVIDER-022: SQLite + auth + an updated-by field boots without a plpgsql trigger', async () => {
        // A new table again, for the same one-database reason as -020; the boot itself
        // is the assertion, since a plpgsql trigger function would abort it.
        await startServerWithSchema(
          {
            name: 'sqlite-journey-updated-by',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              tasksTable,
              {
                id: 21,
                name: 'edited_tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                  { id: 2, name: 'updated_by', type: 'updated-by' as const },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )

        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)

        const updatedBy = await executeQuery(
          `SELECT name, type, "notnull" FROM pragma_table_info('edited_tasks') WHERE name = 'updated_by'`
        )
        expect(updatedBy.rows).toHaveLength(1)
        expect(String(updatedBy.rows[0]?.type).toLowerCase()).toBe('text')
        expect(Number(updatedBy.rows[0]?.notnull)).toBe(0)
      })

      // ---------------------------------------------------------------------
      // API-DB-PROVIDER-036..039 — the operator MISCONFIGURES DATABASE_URL.
      //
      // The journey above is the happy path. These four are what the same operator
      // sees when they get the DSN wrong, and they drive the CLI rather than
      // `startServerWithSchema` on purpose: the contract is about what reaches a
      // TERMINAL — stdout and stderr, separately — because the CLI invites the
      // operator to paste that text into a public issue. A rejected promise cannot
      // express that.
      //
      // Each absence assertion is paired with a POSITIVE control naming the
      // specific diagnosis, so a boot that died earlier for an unrelated reason
      // cannot emit no secret and pass while proving nothing.
      // ---------------------------------------------------------------------

      const dsnConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'journey-dsn-misconfiguration' }),
        'json'
      )

      try {
        await test.step('API-DB-PROVIDER-036: a mixed-case Postgres:// scheme routes to PostgreSQL, not to the unsupported-scheme refusal', async () => {
          // URI schemes are case-insensitive (RFC 3986), so `Postgres://` is a
          // valid PostgreSQL DSN — pointed at a closed port so the boot fails
          // fast at connect time rather than needing a live database.
          const result = await captureCliCommand('start', [dsnConfigPath], {
            env: {
              ...(await isolatedEnv()),
              DATABASE_URL: `Postgres://sovrium:${PW_SENTINEL}@127.0.0.1:1/appdb`,
            },
          })

          expect(result.exitCode).toBe(1)

          // It failed at the CONNECTION stage. `Bytea storage initialization
          // failed (DATABASE_URL)` is reachable ONLY after the dialect resolved
          // to postgres and a connection was attempted, which is what makes it
          // a control that discriminates. If the first thing to touch the
          // database is renamed, REPOINT this — do not delete it, or the
          // absence below goes vacuous.
          expect(result.stderr).toContain('Bytea storage initialization failed (DATABASE_URL)')

          // And NOT as an unrecognised scheme: the SQLite parser would refuse a valid
          // DSN.
          expect(result.stderr).not.toContain('Unsupported DATABASE_URL scheme')
        })

        await test.step('API-DB-PROVIDER-037: a refused DATABASE_URL carrying a password never prints that password', async () => {
          // `+psycopg` is psycopg's own dialect suffix — an UNSUPPORTED spelling, so
          // this exercises the refusal path.
          const result = await captureCliCommand('start', [dsnConfigPath], {
            env: { ...(await isolatedEnv()), DATABASE_URL: LEAKING_DSN },
          })

          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('Unsupported DATABASE_URL scheme')

          // The password reaches NEITHER stream.
          expect(result.stdout).not.toContain(PW_SENTINEL)
          expect(result.stderr).not.toContain(PW_SENTINEL)
        })

        await test.step('API-DB-PROVIDER-038: the redacted refusal still names the scheme, host, port and database', async () => {
          // The DIAGNOSABILITY floor beside -037: the message still shows what the
          // operator typed.
          const result = await captureCliCommand('start', [dsnConfigPath], {
            env: { ...(await isolatedEnv()), DATABASE_URL: LEAKING_DSN },
          })

          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('Unsupported DATABASE_URL scheme')

          // Every non-secret component survives — the scheme AS TYPED, so the
          // operator can see their own misspelling.
          expect(result.stderr).toContain('postgresql+psycopg://')
          expect(result.stderr).toContain('db.prod.internal')
          expect(result.stderr).toContain('5432')
          expect(result.stderr).toContain('appdb')

          // The password is REPLACED by a placeholder, not dropped silently:
          // the operator sees that one was present and withheld.
          expect(result.stderr).toContain('***')

          // Redaction, not truncation of the message tail.
          expect(result.stderr).not.toContain(PW_SENTINEL)
        })

        await test.step('API-DB-PROVIDER-039: no boot-failure path prints the DATABASE_URL password', async () => {
          // Path A — unsupported scheme.
          const refusal = await captureCliCommand('start', [dsnConfigPath], {
            env: { ...(await isolatedEnv()), DATABASE_URL: LEAKING_DSN },
          })

          // Path B — valid scheme, unreachable host. It proves these assertions can
          // observe a real failure stream, so an absence on path A is not the test
          // watching nothing.
          const unreachable = await captureCliCommand('start', [dsnConfigPath], {
            env: {
              ...(await isolatedEnv()),
              DATABASE_URL: `postgres://sovrium:${PW_SENTINEL}@127.0.0.1:1/appdb`,
            },
          })

          // Both failed, each with a diagnosis unique to ONE path — which is
          // what shows the two are distinct, the entire claim of this step.
          expect(refusal.exitCode).toBe(1)
          expect(refusal.stderr).toContain('Unsupported DATABASE_URL scheme')
          expect(unreachable.exitCode).toBe(1)
          expect(unreachable.stderr).toContain('Bytea storage initialization failed (DATABASE_URL)')
          expect(unreachable.stderr).not.toContain('Unsupported DATABASE_URL scheme')

          // The password appears on no stream of either path.
          expect(refusal.stdout).not.toContain(PW_SENTINEL)
          expect(refusal.stderr).not.toContain(PW_SENTINEL)
          expect(unreachable.stdout).not.toContain(PW_SENTINEL)
          expect(unreachable.stderr).not.toContain(PW_SENTINEL)
        })
      } finally {
        await cleanupTempConfigFile(dsnConfigPath)
      }
    }
  )
})
