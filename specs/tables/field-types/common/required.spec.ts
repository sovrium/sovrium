/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, getColumnNullability, emptyAppTables } from '@/specs/fixtures'

/**
 * E2E Tests for Required Field Property
 *
 * Source: src/domain/models/app/table/field-types/base-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (4 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-FIELD-TYPES-COMMON-REQUIRED: Required Field Property', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-REQUIRED-001: should reject NULL values when field has required: true',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: field with required: true
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(["INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com')"])

      // WHEN: field migration creates column with NOT NULL constraint
      // THEN: PostgreSQL rejects NULL values in column
      const notNullConstraint = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='name'"
      )
      // THEN: assertion
      expect(notNullConstraint.is_nullable).toBe('NO')

      // NULL value should be rejected
      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO users (name, email) VALUES (NULL, 'null@example.com')")
      ).rejects.toThrow(/null value in column "name".*violates not-null constraint/)

      // Valid value should succeed
      const validInsert = await executeQuery(
        "INSERT INTO users (name, email) VALUES ('Bob', 'bob@example.com') RETURNING name"
      )
      // THEN: assertion
      expect(validInsert.name).toBe('Bob')
    }
  )

  test(
    'APP-TABLES-FIELD-REQUIRED-002: should allow NULL values when field has required: false (default)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: field with required: false (default)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'description', type: 'long-text', required: false },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO products (name, description) VALUES ('Product 1', 'Description 1')",
      ])

      // WHEN: field migration creates column without NOT NULL constraint
      // THEN: PostgreSQL allows NULL values in column
      const nullable = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='products' AND column_name='description'"
      )
      // THEN: assertion
      expect(nullable.is_nullable).toBe('YES')

      // NULL value should be allowed
      const nullInsert = await executeQuery(
        "INSERT INTO products (name, description) VALUES ('Product 2', NULL) RETURNING id"
      )
      // THEN: assertion
      expect(nullInsert.id).toBe(2)

      // Non-NULL value should also be allowed
      const nonNullInsert = await executeQuery(
        "INSERT INTO products (name, description) VALUES ('Product 3', 'Some description') RETURNING description"
      )
      // THEN: assertion
      expect(nonNullInsert.description).toBe('Some description')
    }
  )

  test(
    'APP-TABLES-FIELD-REQUIRED-003: should fail migration when attempting to add NOT NULL constraint with existing NULL values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Initialize test database with minimal schema (placeholder table required by validation)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 999,
            name: 'placeholder',
            fields: [{ id: 1, name: 'id', type: 'integer' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // GIVEN: required field with existing NULL values
      await executeQuery([
        'CREATE TABLE items (id SERIAL PRIMARY KEY, title VARCHAR(255))',
        "INSERT INTO items (title) VALUES ('Item 1'), (NULL), ('Item 3')",
      ])

      // WHEN: attempting to add NOT NULL constraint
      const currentlyNullable = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='items' AND column_name='title'"
      )
      // THEN: assertion
      expect(currentlyNullable.is_nullable).toBe('YES')

      const nullsExist = await executeQuery(
        'SELECT COUNT(*) as count FROM items WHERE title IS NULL'
      )
      // THEN: assertion
      expect(nullsExist.count).toBe('1')

      // THEN: PostgreSQL migration fails if existing NULLs present
      await expect(
        executeQuery('ALTER TABLE items ALTER COLUMN title SET NOT NULL')
      ).rejects.toThrow(/column "title" of relation "items" contains null values/)
    }
  )

  test(
    'APP-TABLES-FIELD-REQUIRED-004: should reject INSERT/UPDATE missing any required field when multiple required fields in same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: multiple required fields in same table
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'first_name', type: 'single-line-text', required: true },
              { id: 3, name: 'last_name', type: 'single-line-text', required: true },
              { id: 4, name: 'email', type: 'email' },
              { id: 5, name: 'phone', type: 'phone-number' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO employees (first_name, last_name, email) VALUES ('Alice', 'Smith', 'alice@example.com')",
      ])

      // WHEN: all required fields must have values
      // THEN: PostgreSQL rejects INSERT/UPDATE missing any required field
      const bothNotNull = await executeQuery(
        "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name='employees' AND column_name IN ('first_name', 'last_name') ORDER BY column_name"
      )
      // THEN: assertion
      expect(bothNotNull.rows).toEqual([
        { column_name: 'first_name', is_nullable: 'NO' },
        { column_name: 'last_name', is_nullable: 'NO' },
      ])

      // Missing first_name should be rejected
      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO employees (last_name) VALUES ('Jones')")
      ).rejects.toThrow(/null value in column "first_name".*violates not-null constraint/)

      // Missing last_name should be rejected
      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO employees (first_name) VALUES ('Bob')")
      ).rejects.toThrow(/null value in column "last_name".*violates not-null constraint/)

      // All required fields provided should succeed
      const validInsert = await executeQuery(
        "INSERT INTO employees (first_name, last_name) VALUES ('Bob', 'Jones') RETURNING first_name, last_name"
      )
      // THEN: assertion
      expect(validInsert).toMatchObject({ first_name: 'Bob', last_name: 'Jones' })
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================
  // (Wrapped in eachDialect — column nullability reads delegate to
  //  the cross-dialect catalog-helpers fixture. Step 003 is NOT skipped on
  //  SQLite: it carries a dedicated SQLite arm that pins the version-independent
  //  oracles rather than an error string — see the comment above that step.)
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-REQUIRED-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-REQUIRED-REGRESSION: user can complete full required-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        await test.step('APP-TABLES-FIELD-REQUIRED-001: Reject NULL values when field has required: true', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 1,
                  name: 'users',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text', required: true },
                    { id: 3, name: 'email', type: 'email' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery([
            "INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com')",
          ])
          const nameNullable = await getColumnNullability(executeQuery, dialect, 'users', 'name')
          expect(nameNullable).toBe(false)
          // Error message text differs by dialect: PG says
          // `null value in column "name" of relation "users" violates not-null constraint`;
          // SQLite says `NOT NULL constraint failed: users.name`. Broaden the
          // regex to either form.
          await expect(
            executeQuery("INSERT INTO users (name, email) VALUES (NULL, 'null@example.com')")
          ).rejects.toThrow(/not.null|null value/i)
          const validInsert = await executeQuery(
            "INSERT INTO users (name, email) VALUES ('Bob', 'bob@example.com') RETURNING name"
          )
          expect(validInsert.name).toBe('Bob')
        })

        await test.step('APP-TABLES-FIELD-REQUIRED-002: Allow NULL values when field has required: false (default)', async () => {
          await emptyAppTables(executeQuery, dialect)
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 2,
                  name: 'products',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text', required: true },
                    { id: 3, name: 'description', type: 'long-text', required: false },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery([
            "INSERT INTO products (name, description) VALUES ('Product 1', 'Description 1')",
          ])
          const descNullable = await getColumnNullability(
            executeQuery,
            dialect,
            'products',
            'description'
          )
          expect(descNullable).toBe(true)
          const nullInsert = await executeQuery(
            "INSERT INTO products (name, description) VALUES ('Product 2', NULL) RETURNING id"
          )
          expect(nullInsert.id).toBe(2)
          const nonNullInsert = await executeQuery(
            "INSERT INTO products (name, description) VALUES ('Product 3', 'Some description') RETURNING description"
          )
          expect(nonNullInsert.description).toBe('Some description')
        })

        await test.step('APP-TABLES-FIELD-REQUIRED-003: Fail migration when adding NOT NULL with existing NULLs', async () => {
          await emptyAppTables(executeQuery, dialect)
          // The BEHAVIOUR under test — "tightening a column to NOT NULL is refused while a NULL row
          // exists, and the NULL row survives" — holds on BOTH engines, but they refuse for
          // different reasons, and on SQLite the reason depends on the engine VERSION. Do not pin
          // this arm on an error string:
          //
          //   SQLite 3.51 → `near "ALTER": syntax error`¶ (no ALTER COLUMN clause exists)¶ SQLite
          //   3.53 → `constraint failed`¶ (the clause parses, and is refused by the NULL row)
          //
          // Bun links the system SQLite on macOS and its bundled one elsewhere, so both are met.
          //
          // The engine never emits `ALTER COLUMN` on SQLite (`generateColumnReshapeStatements`
          // returns `[]`): a nullability change goes through recreate-and-copy. That path has its
          // own coverage in
          // `specs/migrations/schema-evolution/field-property-modifications.spec.ts`
          // (`MIGRATION-MODIFY-REQUIRED-005`).
          //
          // So this arm admits either refusal message and leans on the oracles that are
          // version-independent: the column is STILL nullable afterwards (the tightening did not
          // take effect), the NULL row is still there, and no row was dropped — i.e. the refusal is
          // total, never a partial application that silently coerced or deleted data.
          if (dialect === 'sqlite') {
            await startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 998,
                    name: 'placeholder',
                    fields: [{ id: 1, name: 'id', type: 'integer' }],
                    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
            await executeQuery([
              'CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT)',
              "INSERT INTO items (title) VALUES ('Item 1'), (NULL), ('Item 3')",
            ])
            expect(await getColumnNullability(executeQuery, dialect, 'items', 'title')).toBe(true)
            const nullsBefore = await executeQuery(
              'SELECT COUNT(*) as count FROM items WHERE title IS NULL'
            )
            expect(Number(nullsBefore.count)).toBe(1)
            await expect(
              executeQuery('ALTER TABLE items ALTER COLUMN title SET NOT NULL')
            ).rejects.toThrow(/syntax error|near "ALTER"|constraint failed/i)
            // The refusal took nothing with it: schema unchanged, data intact.
            expect(await getColumnNullability(executeQuery, dialect, 'items', 'title')).toBe(true)
            const survivingNulls = await executeQuery(
              'SELECT COUNT(*) as count FROM items WHERE title IS NULL'
            )
            expect(Number(survivingNulls.count)).toBe(1)
            const survivingRows = await executeQuery('SELECT COUNT(*) as count FROM items')
            expect(Number(survivingRows.count)).toBe(3)
            return
          }
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 999,
                  name: 'placeholder',
                  fields: [{ id: 1, name: 'id', type: 'integer' }],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery([
            'CREATE TABLE items (id SERIAL PRIMARY KEY, title VARCHAR(255))',
            "INSERT INTO items (title) VALUES ('Item 1'), (NULL), ('Item 3')",
          ])
          const currentlyNullable = await getColumnNullability(
            executeQuery,
            dialect,
            'items',
            'title'
          )
          expect(currentlyNullable).toBe(true)
          const nullsExist = await executeQuery(
            'SELECT COUNT(*) as count FROM items WHERE title IS NULL'
          )
          expect(Number(nullsExist.count)).toBe(1)
          await expect(
            executeQuery('ALTER TABLE items ALTER COLUMN title SET NOT NULL')
          ).rejects.toThrow(/column "title" of relation "items" contains null values/)
        })

        await test.step('APP-TABLES-FIELD-REQUIRED-004: Reject INSERT/UPDATE missing any required field', async () => {
          await emptyAppTables(executeQuery, dialect)
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 3,
                  name: 'employees',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'first_name', type: 'single-line-text', required: true },
                    { id: 3, name: 'last_name', type: 'single-line-text', required: true },
                    { id: 4, name: 'email', type: 'email' },
                    { id: 5, name: 'phone', type: 'phone-number' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery([
            "INSERT INTO employees (first_name, last_name, email) VALUES ('Alice', 'Smith', 'alice@example.com')",
          ])
          const firstNullable = await getColumnNullability(
            executeQuery,
            dialect,
            'employees',
            'first_name'
          )
          const lastNullable = await getColumnNullability(
            executeQuery,
            dialect,
            'employees',
            'last_name'
          )
          expect(firstNullable).toBe(false)
          expect(lastNullable).toBe(false)
          await expect(
            executeQuery("INSERT INTO employees (last_name) VALUES ('Jones')")
          ).rejects.toThrow(/not.null|null value/i)
          await expect(
            executeQuery("INSERT INTO employees (first_name) VALUES ('Bob')")
          ).rejects.toThrow(/not.null|null value/i)
          const validInsert = await executeQuery(
            "INSERT INTO employees (first_name, last_name) VALUES ('Bob', 'Jones') RETURNING first_name, last_name"
          )
          expect(validInsert).toMatchObject({ first_name: 'Bob', last_name: 'Jones' })
        })
      }
    )
  })
})
