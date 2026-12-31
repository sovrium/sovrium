/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  eachDialect,
  getColumnInfo,
  getColumnMaxLength,
  getColumnNullability,
  getIndexCountForColumn,
} from '@/specs/fixtures'

/**
 * E2E Tests for Phone Number Field
 *
 * Source: src/domain/models/app/table/field-types/phone-number-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. Phone
 * stores as VARCHAR(255) (PG) / TEXT affinity (SQLite) → `getColumnInfo`
 * normalizes both to `'text'`; nullability + index use the cross-dialect
 * catalog helpers. The VARCHAR(255) length cap is a PG-only sub-assertion;
 * the as-is format storage, behavioral duplicate-rejection, NOT-NULL
 * rejection, and index presence are portable.
 */

test.describe('US-TABLES-FIELD-TYPES-SPECIAL-PHONE-NUMBER: Phone Number Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-PHONE-NUMBER-001: should create PostgreSQL VARCHAR(255) column for phone number storage when table configuration has phone-number field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with phone-number field 'phone'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'phone', type: 'phone-number' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL VARCHAR(255) column is created for phone number storage
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, character_maximum_length, is_nullable FROM information_schema.columns WHERE table_name='contacts' AND column_name='phone'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('phone')
      expect(columnInfo.data_type).toBe('character varying')
      expect(columnInfo.character_maximum_length).toBe(255)
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        "INSERT INTO contacts (phone) VALUES ('+1-555-123-4567') RETURNING phone"
      )
      // THEN: assertion
      expect(validInsert.phone).toBe('+1-555-123-4567')
    }
  )

  test(
    'APP-TABLES-FIELD-PHONE-NUMBER-002: should store all formats as-is without validation when inserting international phone numbers with different formats',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'customers' with phone-number field 'mobile'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'customers',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'mobile', type: 'phone-number' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: insert international phone numbers with different formats
      // THEN: all formats are stored as-is without validation (VARCHAR accepts any text)
      const frenchInsert = await executeQuery(
        "INSERT INTO customers (mobile) VALUES ('+33 1 99 00 45 67') RETURNING mobile"
      )
      // THEN: assertion
      expect(frenchInsert.mobile).toBe('+33 1 99 00 45 67')

      const ukInsert = await executeQuery(
        "INSERT INTO customers (mobile) VALUES ('+44 20 7946 0567') RETURNING mobile"
      )
      // THEN: assertion
      expect(ukInsert.mobile).toBe('+44 20 7946 0567')

      const japaneseInsert = await executeQuery(
        "INSERT INTO customers (mobile) VALUES ('+49 30-23125-678') RETURNING mobile"
      )
      // THEN: assertion
      expect(japaneseInsert.mobile).toBe('+49 30-23125-678')

      const allStored = await executeQuery(
        "SELECT COUNT(*) as count FROM customers WHERE mobile LIKE '+%'"
      )
      // THEN: assertion
      expect(allStored.count).toBe('3')
    }
  )

  test(
    'APP-TABLES-FIELD-PHONE-NUMBER-003: should reject duplicate phone number when table has phone-number field with unique constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' with phone-number field 'phone' (required, unique), existing row phone='+1-555-1234'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'phone',
                type: 'phone-number',
                unique: true,
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // GIVEN: table configuration
      await executeQuery(["INSERT INTO users (phone) VALUES ('+1-555-1234')"])

      // WHEN: attempt to insert duplicate phone='+1-555-1234'
      // THEN: PostgreSQL UNIQUE constraint rejects insertion
      const uniqueConstraint = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%phone%'"
      )
      // THEN: assertion
      expect(uniqueConstraint.count).toBe('1')

      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO users (phone) VALUES ('+1-555-1234')")
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      const rowCount = await executeQuery('SELECT COUNT(*) as count FROM users')
      // THEN: assertion
      expect(rowCount.count).toBe('1')
    }
  )

  test(
    'APP-TABLES-FIELD-PHONE-NUMBER-004: should reject NULL value when table has required phone-number field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'support_tickets' with required phone-number field 'contact_phone'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'support_tickets',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'contact_phone', type: 'phone-number', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: attempt to insert NULL value for required contact_phone
      // THEN: PostgreSQL NOT NULL constraint rejects insertion
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='support_tickets' AND column_name='contact_phone'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      const validInsert = await executeQuery(
        "INSERT INTO support_tickets (contact_phone) VALUES ('+1-800-SUPPORT') RETURNING contact_phone"
      )
      // THEN: assertion
      expect(validInsert.contact_phone).toBe('+1-800-SUPPORT')

      // THEN: assertion
      await expect(
        executeQuery('INSERT INTO support_tickets (contact_phone) VALUES (NULL)')
      ).rejects.toThrow(/violates not-null constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-PHONE-NUMBER-005: should index a phone number a view looks employees up by, for fast lookups',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: employees sharing desk phones, read by a "By phone" view that looks them up by number
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'phone', type: 'phone-number' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
            views: [
              {
                id: 'by_phone',
                name: 'By phone',
                filters: { field: 'phone', operator: 'equals', value: '+33199000000' },
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      // THEN: the engine has built a btree index over the phone number the view filters on
      const indexExists = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_employees_phone'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_employees_phone')
      expect(indexExists.tablename).toBe('employees')

      const indexDef = await executeQuery(
        "SELECT indexdef FROM pg_indexes WHERE indexname = 'sovrium_employees_phone'"
      )
      // THEN: assertion
      expect(indexDef.indexdef).toBe(
        'CREATE INDEX sovrium_employees_phone ON public.employees USING btree (phone)'
      )
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-PHONE-NUMBER-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-PHONE-NUMBER-REGRESSION: phone number field works correctly',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // Setup: Start server with phone-number field configured with all constraints
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 6,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'phone_field',
                    type: 'phone-number',
                    required: true,
                    unique: true,
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-PHONE-NUMBER-001: Creates VARCHAR(255)/TEXT column for phone number storage', async () => {
          // phone stores as VARCHAR(255) (PG) / TEXT affinity (SQLite) — both
          // normalize to 'text'.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'phone_field')
          expect(info.normalizedType).toBe('text')
          // The declared length cap, asserted on BOTH engines. Postgres declares
          // VARCHAR(255); SQLite has no per-column length cap at all, so the helper
          // reports `undefined` there. Stating the divergence beats gating the
          // assertion away — a gate cannot distinguish "SQLite has no cap" from
          // "nobody checked".
          expect(await getColumnMaxLength(executeQuery, dialect, 'data', 'phone_field')).toBe(
            dialect === 'postgres' ? 255 : undefined
          )

          // THEN: Valid phone number can be inserted
          const validInsert = await executeQuery(
            "INSERT INTO data (id, phone_field) VALUES (1, '+1-555-123-4567') RETURNING phone_field"
          )
          expect(validInsert.phone_field).toBe('+1-555-123-4567')
        })

        await test.step('APP-TABLES-FIELD-PHONE-NUMBER-002: Stores all formats as-is without validation', async () => {
          // WHEN: insert international phone numbers with different formats
          // THEN: all formats are stored as-is without validation
          const frenchInsert = await executeQuery(
            "INSERT INTO data (id, phone_field) VALUES (2, '+33 1 99 00 45 67') RETURNING phone_field"
          )
          expect(frenchInsert.phone_field).toBe('+33 1 99 00 45 67')

          const ukInsert = await executeQuery(
            "INSERT INTO data (id, phone_field) VALUES (3, '+44 20 7946 0567') RETURNING phone_field"
          )
          expect(ukInsert.phone_field).toBe('+44 20 7946 0567')
        })

        await test.step('APP-TABLES-FIELD-PHONE-NUMBER-003: Rejects duplicate phone number with unique constraint', async () => {
          // WHEN: attempt to insert duplicate phone number
          // THEN: UNIQUE constraint rejects insertion (broadened regex).
          await expect(
            executeQuery("INSERT INTO data (id, phone_field) VALUES (4, '+1-555-123-4567')")
          ).rejects.toThrow(/duplicate key|unique constraint/i)
        })

        await test.step('APP-TABLES-FIELD-PHONE-NUMBER-004: Rejects NULL value with required constraint', async () => {
          // WHEN: querying NOT NULL constraint via cross-dialect helper
          const phoneNullable = await getColumnNullability(
            executeQuery,
            dialect,
            'data',
            'phone_field'
          )
          expect(phoneNullable).toBe(false)

          // THEN: NOT NULL constraint rejects insertion (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, phone_field) VALUES (5, NULL)')
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-PHONE-NUMBER-005: The unique phone number is indexed', async () => {
          // WHEN: checking for an index on the unique phone field via the
          // cross-dialect catalog helper.
          const indexCount = await getIndexCountForColumn(
            executeQuery,
            dialect,
            'data',
            'phone_field'
          )
          // THEN: at least one index covers the indexed column
          expect(indexCount).toBeGreaterThan(0)
        })
      }
    )
  })
})
