/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for dialect-aware DDL parity on SQLite.
 *
 * Source story: docs/user-stories/as-developer/infrastructure/default-database-provider.md
 *   (US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-004)
 * Schema: the DDL generators in `src/infrastructure/database/` — `column-generators.ts`
 *   (FK targets), the CHECK-constraint emitters, and `createLookupViewsEffect`.
 *
 * ## Why this is its own file, split from the selection story
 *
 * `zero-config-sqlite-default-postgresql-when-configured.spec.ts` answers "which
 * engine does Sovrium pick, and does a working instance run on it?" — DATABASE_URL
 * parsing, boot, records, auth, the runtime label, the refusal paths and their
 * credential redaction. This file answers a different question: given that SQLite
 * was picked, is the SQL Sovrium GENERATES for each field type SQLite-flavoured?
 *
 * ## What each spec asserts, and why both halves are needed
 *
 * Each exercises one field type / pipeline whose PostgreSQL-only SQL would crash a SQLite
 * boot, then asserts BOTH:
 *
 *   (a) the server reaches `/api/health` at all — boot success; and
 *   (b) the generated DDL contains the SQLite-flavoured form, read back out of
 *       `sqlite_master`.
 *
 * (b) is the load-bearing half. A future refactor that re-introduced the PG-only
 * form would still pass (a) whenever the new SQL happened to be syntactically valid
 * on SQLite; only the `sqlite_master` grep discriminates. Each is therefore paired
 * with a NEGATIVE assertion naming the PG-only form it must not contain.
 *
 * ## DDL parity is not query parity
 *
 * Everything here concerns SQL generated at schema-init. The SQL Sovrium RUNS
 * afterwards resolves its table objects through the `resolveDialectSchema()` /
 * `authUsersTable()` selectors, and is covered by US-…-003 in
 * `sqlite-runtime-queries-resolve-dialect-correct-tables.spec.ts`. A green suite
 * here is compatible with a runtime query naming a table that does not exist.
 *
 * Each criterion is also a step of the file's `@regression` test.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * `posts` table with a `type: 'user'` author field — used by
 * API-DB-PROVIDER-023. The explicit user field emits a FK targeting the Better
 * Auth user table — `auth.user` on PG, `auth_user` on SQLite (no schemas).
 */
const postsTableWithUserField = {
  id: 1,
  name: 'posts',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'author', type: 'user' as const, allowMultiple: false },
  ],
}

/**
 * `uploads` table with a `multiple-attachments` field that has `maxFiles` —
 * used by API-DB-PROVIDER-024. Pins the `json_array_length` (SQLite) vs
 * `jsonb_array_length` (PG) CHECK-constraint translation.
 */
const uploadsTableWithMaxFiles = {
  id: 1,
  name: 'uploads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'files', type: 'multiple-attachments' as const, maxFiles: 5 },
  ],
  permissions: { read: 'all' } as const,
}

/**
 * `lists` table with an `array` field that has `maxItems` — used by
 * API-DB-PROVIDER-025. Pins the `json_array_length` (SQLite) vs
 * `array_length(col, 1)` (PG) CHECK-constraint translation. Stored as JSON
 * text under SQLite (no native arrays).
 */
const listsTableWithMaxItems = {
  id: 1,
  name: 'lists',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'tags',
      type: 'array' as const,
      itemType: 'text' as const,
      maxItems: 3,
    },
  ],
  permissions: { read: 'all' } as const,
}

/**
 * `articles` table with a `multi-select` field constrained to an enum — used
 * by API-DB-PROVIDER-026. Pins the `json_each` membership (SQLite) vs `<@
 * ARRAY[…]::text[]` (PG) CHECK-constraint translation.
 */
const articlesTableWithMultiSelect = {
  id: 1,
  name: 'articles',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'categories',
      type: 'multi-select' as const,
      options: ['news', 'tutorial', 'opinion'],
    },
  ],
  permissions: { read: 'all' } as const,
}

/**
 * `palettes` table with a `color` (hex) field — used by API-DB-PROVIDER-027.
 * Pins the GLOB (SQLite) vs regex `~` (PG) CHECK-constraint translation for
 * hex-color validation.
 */
const palettesTableWithColor = {
  id: 1,
  name: 'palettes',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'tint', type: 'color' as const },
  ],
  permissions: { read: 'all' } as const,
}

/**
 * Two-table fixture used by API-DB-PROVIDER-030 and -028:
 *   - `companies` is the "lookup target" table (just a `name` column).
 *   - `projects` has a many-to-one `relationship` field pointing at
 *     `companies`, plus a `lookup` field that follows the relationship to read
 *     the company's `name`. Pins STRING_AGG → group_concat, and CREATE OR
 *     REPLACE VIEW → CREATE VIEW with inline INSTEAD OF triggers on SQLite.
 */
const companiesTable = {
  id: 1,
  name: 'companies',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
  permissions: { read: 'all' } as const,
}

const projectsTableWithLookup = {
  id: 2,
  name: 'projects',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'company',
      type: 'relationship' as const,
      relatedTable: 'companies',
      relationType: 'many-to-one' as const,
    },
    {
      id: 3,
      name: 'company_name',
      type: 'lookup' as const,
      relationshipField: 'company',
      relatedField: 'name',
    },
  ],
  permissions: { read: 'all' } as const,
}

/** The parameters every DDL-parity walk below receives. */
type DdlParityFixtures = {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly request: APIRequestContext
  readonly executeQuery: ServerFixtures['executeQuery']
}

/** API-DB-PROVIDER-023: the walk the file's regression runs as a step; its @spec test keeps the same walk inline. */
const walkDdlParity023 = async ({
  startServerWithSchema,
  request,
  executeQuery,
}: DdlParityFixtures): Promise<void> => {
  // GIVEN: a SQLite app with auth and a table declaring a `type: 'user'`
  // explicit field.
  await startServerWithSchema(
    {
      name: 'sqlite-user-field-fk',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [postsTableWithUserField],
    },
    { databaseEngine: 'sqlite' }
  )

  // WHEN: health is polled
  const response = await request.get('/api/health')

  // THEN: boot succeeded (no `near "."` parser crash)
  expect(response.status()).toBe(200)

  // AND: the generated CREATE TABLE references `auth_user(id)` — the
  // SQLite-flavored flat-prefix form — and NOT `auth.user(id)` (PG only).
  const tableSql = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='posts'`
  )
  const ddl = String(tableSql.rows[0]?.sql ?? '')
  expect(ddl).toContain('REFERENCES auth_user')
  expect(ddl).not.toContain('REFERENCES auth.user')
}

/** API-DB-PROVIDER-024: the walk the file's regression runs as a step; its @spec test keeps the same walk inline. */
const walkDdlParity024 = async ({
  startServerWithSchema,
  request,
  executeQuery,
}: DdlParityFixtures): Promise<void> => {
  // GIVEN: a SQLite app with a capped attachments field — `documents:
  // multiple-attachments, maxFiles: N`.
  await startServerWithSchema(
    {
      name: 'sqlite-multiple-attachments',
      tables: [uploadsTableWithMaxFiles],
    },
    { databaseEngine: 'sqlite' }
  )

  // WHEN: health is polled
  const response = await request.get('/api/health')

  // THEN: boot succeeded — the CHECK constraint emitted by
  // `generateMultipleAttachmentsConstraints` switched to the SQLite JSON1
  // function and SQLite's parser accepted it.
  expect(response.status()).toBe(200)

  // AND: the DDL contains the SQLite form and NOT the PG-only form.
  const tableSql = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='uploads'`
  )
  const ddl = String(tableSql.rows[0]?.sql ?? '')
  expect(ddl).toContain('json_array_length(files)')
  expect(ddl).not.toContain('jsonb_array_length')
}

/** API-DB-PROVIDER-025: the walk the file's regression runs as a step; its @spec test keeps the same walk inline. */
const walkDdlParity025 = async ({
  startServerWithSchema,
  request,
  executeQuery,
}: DdlParityFixtures): Promise<void> => {
  await startServerWithSchema(
    {
      name: 'sqlite-array-max-items',
      tables: [listsTableWithMaxItems],
    },
    { databaseEngine: 'sqlite' }
  )

  const response = await request.get('/api/health')
  expect(response.status()).toBe(200)

  const tableSql = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='lists'`
  )
  const ddl = String(tableSql.rows[0]?.sql ?? '')
  expect(ddl).toContain('json_array_length(tags)')
  expect(ddl).not.toContain('array_length(tags, 1)')
}

/** API-DB-PROVIDER-026: the walk the file's regression runs as a step; its @spec test keeps the same walk inline. */
const walkDdlParity026 = async ({
  startServerWithSchema,
  request,
  executeQuery,
}: DdlParityFixtures): Promise<void> => {
  await startServerWithSchema(
    {
      name: 'sqlite-multi-select',
      tables: [articlesTableWithMultiSelect],
    },
    { databaseEngine: 'sqlite' }
  )

  const response = await request.get('/api/health')
  expect(response.status()).toBe(200)

  const tableSql = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='articles'`
  )
  const ddl = String(tableSql.rows[0]?.sql ?? '')
  // No PG-only forms.
  expect(ddl).not.toContain('<@')
  expect(ddl).not.toContain('::text[]')
  // No subquery-in-CHECK either (the partial-degradation contract).
  expect(ddl).not.toContain('check_categories_options')
}

/** API-DB-PROVIDER-027: the walk the file's regression runs as a step; its @spec test keeps the same walk inline. */
const walkDdlParity027 = async ({
  startServerWithSchema,
  request,
  executeQuery,
}: DdlParityFixtures): Promise<void> => {
  await startServerWithSchema(
    {
      name: 'sqlite-color-field',
      tables: [palettesTableWithColor],
    },
    { databaseEngine: 'sqlite' }
  )

  const response = await request.get('/api/health')
  expect(response.status()).toBe(200)

  const tableSql = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='palettes'`
  )
  const ddl = String(tableSql.rows[0]?.sql ?? '')
  expect(ddl).toContain('GLOB')
  expect(ddl).toContain('[0-9A-Fa-f]')
  expect(ddl).not.toContain(" ~ '^#")
}

/** API-DB-PROVIDER-028: the walk the file's regression runs as a step; its @spec test keeps the same walk inline. */
const walkDdlParity028 = async ({
  startServerWithSchema,
  request,
  executeQuery,
}: DdlParityFixtures): Promise<void> => {
  // GIVEN: a SQLite app with auth (so `auth_user` exists) and a `lookup`
  // field — this triggers `createLookupViewsEffect`, which on PG emits
  // `DROP TABLE IF EXISTS X CASCADE` before creating the VIEW. The
  // CASCADE keyword crashes SQLite (`near "CASCADE"`).
  await startServerWithSchema(
    {
      name: 'sqlite-lookup-no-cascade',
      tables: [companiesTable, projectsTableWithLookup],
    },
    { databaseEngine: 'sqlite' }
  )

  const response = await request.get('/api/health')
  expect(response.status()).toBe(200)

  // AND: no DDL stored in the SQLite catalog contains a stray CASCADE
  // keyword. `sqlite_master` stores the CREATE-time SQL for every object;
  // if a future regression re-introduces a PG-only ` CASCADE` (the
  // `DROP … CASCADE` form) into any object DDL the boot would fail anyway,
  // so this grep is belt-and-suspenders. The foreign-key referential
  // actions `ON DELETE CASCADE` / `ON UPDATE CASCADE` ARE valid SQLite
  // and legitimately appear in migration-created tables, so they are
  // stripped before the check; any other CASCADE still fails it.
  const allSql = await executeQuery(`SELECT sql FROM sqlite_master`)
  const allDdl = allSql.rows.map((row) => String(row.sql ?? '')).join('\n')
  const ddlWithoutReferentialActions = allDdl.replace(/\bON\s+(?:DELETE|UPDATE)\s+CASCADE\b/gi, '')
  expect(ddlWithoutReferentialActions).not.toContain(' CASCADE')
}

/** API-DB-PROVIDER-030: the walk the file's regression runs as a step; its @spec test keeps the same walk inline. */
const walkDdlParity030 = async ({
  startServerWithSchema,
  request,
  executeQuery,
}: DdlParityFixtures): Promise<void> => {
  // GIVEN: a SQLite app with a forward `lookup` (relationship through
  // a `type: 'user'` field). The VIEW SQL emits a LEFT JOIN expression
  // (no STRING_AGG / group_concat needed for forward lookups), and the
  // SQLite path also emits three inline INSTEAD OF triggers
  // (insert/update/delete) so the VIEW is writable — proving
  // `CREATE OR REPLACE VIEW` → `CREATE VIEW` dialect-aware translation
  // AND the SQLite inline-trigger emission both work.
  await startServerWithSchema(
    {
      name: 'sqlite-lookup-view',
      tables: [companiesTable, projectsTableWithLookup],
    },
    { databaseEngine: 'sqlite' }
  )

  const response = await request.get('/api/health')
  expect(response.status()).toBe(200)

  // THEN: the VIEW exists in the SQLite catalog (objects of type='view').
  const viewRow = await executeQuery(
    `SELECT name FROM sqlite_master WHERE type='view' AND name='projects'`
  )
  expect(viewRow.rows).toHaveLength(1)

  // AND: three `INSTEAD OF` triggers exist on the VIEW — the SQLite
  // path mirrors the PG plpgsql-trigger model via inline trigger
  // bodies. Names follow `<view>_<op>_trigger`
  // (see `generateInsertTriggerSqlite` / `generateUpdateTriggerSqlite`
  // / `generateDeleteTriggerSqlite` in
  // `src/infrastructure/database/lookup/lookup-view-triggers.ts`).
  const triggerRows = await executeQuery(
    `SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='projects'`
  )
  expect(triggerRows.rows.map((r) => r.name).sort()).toEqual([
    'projects_delete_trigger',
    'projects_insert_trigger',
    'projects_update_trigger',
  ])

  // AND: the VIEW DDL does NOT contain `CREATE OR REPLACE VIEW` (PG only)
  // nor any `STRING_AGG` (which would be PG-flavored). The forward-lookup
  // shape we used emits a LEFT JOIN, not an aggregation, so the absence
  // of `STRING_AGG` is also a positive grep. The VIEW IS writable on
  // SQLite, but via inline INSTEAD OF trigger bodies (no PL/pgSQL).
  const viewSql = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE type='view' AND name='projects'`
  )
  const ddl = String(viewSql.rows[0]?.sql ?? '')
  expect(ddl).not.toContain('OR REPLACE')
  expect(ddl).not.toContain('STRING_AGG')
}

test.describe('US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-004: Dialect-aware DDL parity on SQLite', () => {
  // API-DB-PROVIDER-023 — User-field FK references `auth_user(id)` on SQLite
  // (not `auth.user(id)` which crashes the parser).
  test(
    'API-DB-PROVIDER-023: on SQLite with a type:user field, the FK references auth_user (not auth.user)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a SQLite app with auth and a table declaring a `type: 'user'`
      // explicit field.
      await startServerWithSchema(
        {
          name: 'sqlite-user-field-fk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [postsTableWithUserField],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: health is polled
      const response = await request.get('/api/health')

      // THEN: boot succeeded (no `near "."` parser crash)
      expect(response.status()).toBe(200)

      // AND: the generated CREATE TABLE references `auth_user(id)` — the
      // SQLite-flavored flat-prefix form — and NOT `auth.user(id)` (PG only).
      const tableSql = await executeQuery(
        `SELECT sql FROM sqlite_master WHERE type='table' AND name='posts'`
      )
      const ddl = String(tableSql.rows[0]?.sql ?? '')
      expect(ddl).toContain('REFERENCES auth_user')
      expect(ddl).not.toContain('REFERENCES auth.user')
    }
  )

  // API-DB-PROVIDER-024 — `multiple-attachments` with `maxFiles` emits
  // `json_array_length` on SQLite (not `jsonb_array_length` which is PG-only).
  test(
    'API-DB-PROVIDER-024: on SQLite with a multiple-attachments field (maxFiles), the CHECK uses json_array_length (not jsonb_array_length)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a SQLite app with a capped attachments field — `documents:
      // multiple-attachments, maxFiles: N`.
      await startServerWithSchema(
        {
          name: 'sqlite-multiple-attachments',
          tables: [uploadsTableWithMaxFiles],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: health is polled
      const response = await request.get('/api/health')

      // THEN: boot succeeded — the CHECK constraint emitted by
      // `generateMultipleAttachmentsConstraints` switched to the SQLite JSON1
      // function and SQLite's parser accepted it.
      expect(response.status()).toBe(200)

      // AND: the DDL contains the SQLite form and NOT the PG-only form.
      const tableSql = await executeQuery(
        `SELECT sql FROM sqlite_master WHERE type='table' AND name='uploads'`
      )
      const ddl = String(tableSql.rows[0]?.sql ?? '')
      expect(ddl).toContain('json_array_length(files)')
      expect(ddl).not.toContain('jsonb_array_length')
    }
  )

  // API-DB-PROVIDER-025 — `array` with `maxItems` emits `json_array_length` on
  // SQLite (not `array_length(col, 1)` which is PG-only).
  test(
    'API-DB-PROVIDER-025: on SQLite with an array field (maxItems), the CHECK uses json_array_length (not array_length)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a SQLite app with an `array` field capped by `maxItems`
      await startServerWithSchema(
        {
          name: 'sqlite-array-max-items',
          tables: [listsTableWithMaxItems],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: the app boots and its health is polled
      const response = await request.get('/api/health')
      expect(response.status()).toBe(200)

      // THEN: the CHECK uses the SQLite JSON1 length, not the PostgreSQL array length
      const tableSql = await executeQuery(
        `SELECT sql FROM sqlite_master WHERE type='table' AND name='lists'`
      )
      const ddl = String(tableSql.rows[0]?.sql ?? '')
      expect(ddl).toContain('json_array_length(tags)')
      expect(ddl).not.toContain('array_length(tags, 1)')
    }
  )

  // API-DB-PROVIDER-026 — SQLite prohibits subqueries in CHECK constraints. The
  // only semantically-equivalent SQL idiom for "every JSON-array element is in a
  // fixed allowlist" uses `NOT EXISTS (SELECT 1 FROM json_each(col) …)`, which
  // is rejected at CREATE TABLE time. Application-layer validation enforces the
  // rule on writes; the DB-level CHECK is dropped on SQLite. This spec locks the
  // degradation: the boot succeeds AND the table DDL contains no `<@` /
  // `::text[]` PG-isms AND no `json_each` subquery either.
  test(
    'API-DB-PROVIDER-026: on SQLite with a multi-select field (constrained options), the constraint is omitted (subqueries prohibited in CHECK)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a SQLite app with a `multi-select` field restricted to its options
      await startServerWithSchema(
        {
          name: 'sqlite-multi-select',
          tables: [articlesTableWithMultiSelect],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: the app boots and its health is polled
      const response = await request.get('/api/health')
      expect(response.status()).toBe(200)

      // THEN: the options constraint is omitted rather than written in a PostgreSQL-only form
      const tableSql = await executeQuery(
        `SELECT sql FROM sqlite_master WHERE type='table' AND name='articles'`
      )
      const ddl = String(tableSql.rows[0]?.sql ?? '')
      // No PG-only forms.
      expect(ddl).not.toContain('<@')
      expect(ddl).not.toContain('::text[]')
      // No subquery-in-CHECK either (the partial-degradation contract).
      expect(ddl).not.toContain('check_categories_options')
    }
  )

  // API-DB-PROVIDER-027 — `color` field emits a `GLOB '#[0-9A-Fa-f]…'` CHECK on
  // SQLite (not the PG-only regex `~ '^#[0-9a-fA-F]{6}$'`).
  test(
    'API-DB-PROVIDER-027: on SQLite with a color field, the CHECK uses GLOB (not regex ~)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a SQLite app with a `color` field
      await startServerWithSchema(
        {
          name: 'sqlite-color-field',
          tables: [palettesTableWithColor],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: the app boots and its health is polled
      const response = await request.get('/api/health')
      expect(response.status()).toBe(200)

      // THEN: the CHECK matches with GLOB, not the PostgreSQL regex operator
      const tableSql = await executeQuery(
        `SELECT sql FROM sqlite_master WHERE type='table' AND name='palettes'`
      )
      const ddl = String(tableSql.rows[0]?.sql ?? '')
      expect(ddl).toContain('GLOB')
      expect(ddl).toContain('[0-9A-Fa-f]')
      expect(ddl).not.toContain(" ~ '^#")
    }
  )

  // API-DB-PROVIDER-028 — SQLite has no `CASCADE` keyword on any DROP statement.
  // This spec asserts the boot succeeds when there is a table present — a `DROP
  // TABLE … CASCADE` in the migration path would fail it; this covers the
  // boot-time invocation (`createLookupViewsEffect` always tries to drop the
  // base table before creating a VIEW, so a lookup-table schema exercises the
  // DROP path). The DDL grep confirms no `CASCADE` keyword leaked into the VIEW
  // or any related SQL.
  test(
    'API-DB-PROVIDER-028: on SQLite with a lookup field, schema-init drops/recreates VIEW without CASCADE keyword',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a SQLite app with auth (so `auth_user` exists) and a `lookup`
      // field — this triggers `createLookupViewsEffect`, which on PG emits
      // `DROP TABLE IF EXISTS X CASCADE` before creating the VIEW. The
      // CASCADE keyword crashes SQLite (`near "CASCADE"`).
      await startServerWithSchema(
        {
          name: 'sqlite-lookup-no-cascade',
          tables: [companiesTable, projectsTableWithLookup],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: the app boots and its health is polled
      const response = await request.get('/api/health')
      expect(response.status()).toBe(200)

      // AND: no DDL stored in the SQLite catalog contains a stray CASCADE
      // keyword. `sqlite_master` stores the CREATE-time SQL for every object;
      // if a future regression re-introduces a PG-only ` CASCADE` (the
      // `DROP … CASCADE` form) into any object DDL the boot would fail anyway,
      // so this grep is belt-and-suspenders. The foreign-key referential
      // actions `ON DELETE CASCADE` / `ON UPDATE CASCADE` ARE valid SQLite
      // and legitimately appear in migration-created tables, so they are
      // stripped before the check; any other CASCADE still fails it.
      // THEN: the stored DDL carries no stray CASCADE
      const allSql = await executeQuery(`SELECT sql FROM sqlite_master`)
      const allDdl = allSql.rows.map((row) => String(row.sql ?? '')).join('\n')
      const ddlWithoutReferentialActions = allDdl.replace(
        /\bON\s+(?:DELETE|UPDATE)\s+CASCADE\b/gi,
        ''
      )
      expect(ddlWithoutReferentialActions).not.toContain(' CASCADE')
    }
  )

  // API-DB-PROVIDER-030 — The lookup VIEW exists on
  // SQLite AND is writable via inline `INSTEAD OF` triggers, mirroring the
  // PG plpgsql-trigger model without requiring PL/pgSQL function wrappers
  // (which SQLite cannot represent). The VIEW body uses `group_concat` for
  // reverse / many-to-many lookups.
  //
  // See `generateLookupViewTriggers` in
  // `src/infrastructure/database/lookup/lookup-view-generators.ts` — the
  // SQLite branch emits plain inline `CREATE TRIGGER … INSTEAD OF … BEGIN
  // … END;` blocks, redirecting writes to the underlying `*_base` table
  // exactly the way the PG bodies do. Also see
  // `docs/architecture/testing-strategy/sqlite-parameterization-coverage.md`
  // which locks this contract.
  test(
    'API-DB-PROVIDER-030: on SQLite with a lookup field, the VIEW exists with writable INSTEAD OF triggers and forward-lookup boots cleanly',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a SQLite app with a forward `lookup` (relationship through
      // a `type: 'user'` field). The VIEW SQL emits a LEFT JOIN expression
      // (no STRING_AGG / group_concat needed for forward lookups), and the
      // SQLite path also emits three inline INSTEAD OF triggers
      // (insert/update/delete) so the VIEW is writable — proving
      // `CREATE OR REPLACE VIEW` → `CREATE VIEW` dialect-aware translation
      // AND the SQLite inline-trigger emission both work.
      await startServerWithSchema(
        {
          name: 'sqlite-lookup-view',
          tables: [companiesTable, projectsTableWithLookup],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: the app boots and its health is polled
      const response = await request.get('/api/health')
      expect(response.status()).toBe(200)

      // THEN: the VIEW exists in the SQLite catalog (objects of type='view').
      const viewRow = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type='view' AND name='projects'`
      )
      expect(viewRow.rows).toHaveLength(1)

      // AND: three `INSTEAD OF` triggers exist on the VIEW — the SQLite
      // path mirrors the PG plpgsql-trigger model via inline trigger
      // bodies. Names follow `<view>_<op>_trigger`
      // (see `generateInsertTriggerSqlite` / `generateUpdateTriggerSqlite`
      // / `generateDeleteTriggerSqlite` in
      // `src/infrastructure/database/lookup/lookup-view-triggers.ts`).
      const triggerRows = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='projects'`
      )
      expect(triggerRows.rows.map((r) => r.name).sort()).toEqual([
        'projects_delete_trigger',
        'projects_insert_trigger',
        'projects_update_trigger',
      ])

      // AND: the VIEW DDL does NOT contain `CREATE OR REPLACE VIEW` (PG only)
      // nor any `STRING_AGG` (which would be PG-flavored). The forward-lookup
      // shape we used emits a LEFT JOIN, not an aggregation, so the absence
      // of `STRING_AGG` is also a positive grep. The VIEW IS writable on
      // SQLite, but via inline INSTEAD OF trigger bodies (no PL/pgSQL).
      const viewSql = await executeQuery(
        `SELECT sql FROM sqlite_master WHERE type='view' AND name='projects'`
      )
      const ddl = String(viewSql.rows[0]?.sql ?? '')
      expect(ddl).not.toContain('OR REPLACE')
      expect(ddl).not.toContain('STRING_AGG')
    }
  )

  // ONE regression for the file: each criterion's walk, as a step, on a SQLite
  // database of its own.
  test(
    'API-DB-PROVIDER-SQLITE-DDL-REGRESSION: an app on SQLite boots every PostgreSQL-only DDL shape in its SQLite form',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      await test.step('API-DB-PROVIDER-023: on SQLite with a type:user field, the FK references auth_user (not auth.user)', async () => {
        await walkDdlParity023({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
        })
      })

      await test.step('API-DB-PROVIDER-024: on SQLite with a multiple-attachments field (maxFiles), the CHECK uses json_array_length (not jsonb_array_length)', async () => {
        await walkDdlParity024({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
        })
      })

      await test.step('API-DB-PROVIDER-025: on SQLite with an array field (maxItems), the CHECK uses json_array_length (not array_length)', async () => {
        await walkDdlParity025({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
        })
      })

      await test.step('API-DB-PROVIDER-026: on SQLite with a multi-select field (constrained options), the constraint is omitted (subqueries prohibited in CHECK)', async () => {
        await walkDdlParity026({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
        })
      })

      await test.step('API-DB-PROVIDER-027: on SQLite with a color field, the CHECK uses GLOB (not regex ~)', async () => {
        await walkDdlParity027({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
        })
      })

      await test.step('API-DB-PROVIDER-028: on SQLite with a lookup field, schema-init drops/recreates VIEW without CASCADE keyword', async () => {
        await walkDdlParity028({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
        })
      })

      await test.step('API-DB-PROVIDER-030: on SQLite with a lookup field, the VIEW exists with writable INSTEAD OF triggers and forward-lookup boots cleanly', async () => {
        await walkDdlParity030({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          request,
          executeQuery,
        })
      })
    }
  )
})
