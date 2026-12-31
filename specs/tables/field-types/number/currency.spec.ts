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
  getColumnNullability,
  getIndexCountForColumn,
} from '@/specs/fixtures'

/**
 * E2E Tests for Currency Field
 *
 * Source: src/domain/models/app/table/field-types/currency-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (12 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. currency
 * stores as NUMERIC/DECIMAL (PG) / NUMERIC affinity (SQLite) → `getColumnInfo`
 * normalizes both to `'real'`. Value assertions coerce through Number() so the
 * decimal-as-string return divergence is dialect-portable; CHECK-range /
 * duplicate / NOT-NULL rejection, DEFAULT-application, and index presence are
 * portable.
 */

test.describe('US-TABLES-FIELD-TYPES-NUMBER-CURRENCY: Currency Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-CURRENCY-001: should create PostgreSQL DECIMAL column for currency storage when table configuration has currency field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with currency field 'price'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'price', type: 'currency', currency: 'USD' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL DECIMAL column is created for precise currency values
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='products' AND column_name='price'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('price')
      expect(columnInfo.data_type).toMatch(/numeric|decimal/)
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        'INSERT INTO products (price) VALUES (19.99) RETURNING price'
      )
      // THEN: assertion
      expect(parseFloat(validInsert.price)).toBe(19.99)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CURRENCY-002: should reject values outside min/max range when CHECK constraint enforces range validation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with currency field 'budget' (min=0, max=10000)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'budget',
                type: 'currency',
                currency: 'USD',
                min: 0,
                max: 10_000,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: CHECK constraint enforces range validation
      // THEN: PostgreSQL rejects values outside min/max range
      const validInsert = await executeQuery(
        'INSERT INTO projects (budget) VALUES (5000.00) RETURNING budget'
      )
      // THEN: assertion
      expect(parseFloat(validInsert.budget)).toBe(5000)

      // THEN: assertion
      await expect(executeQuery('INSERT INTO projects (budget) VALUES (-0.01)')).rejects.toThrow(
        /violates check constraint/
      )

      // THEN: assertion
      await expect(executeQuery('INSERT INTO projects (budget) VALUES (10000.01)')).rejects.toThrow(
        /violates check constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CURRENCY-003: should enforce NOT NULL and UNIQUE constraints when currency field is required and unique',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with currency field 'transaction_id' (required, unique)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'transactions',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'amount',
                type: 'currency',
                currency: 'USD',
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
      await executeQuery(['INSERT INTO transactions (amount) VALUES (100.50)'])

      // WHEN: constraints are applied
      // THEN: PostgreSQL enforces NOT NULL and UNIQUE constraints
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='transactions' AND column_name='amount'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // THEN: assertion
      await expect(
        executeQuery('INSERT INTO transactions (amount) VALUES (100.50)')
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      // THEN: assertion
      await expect(executeQuery('INSERT INTO transactions (amount) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CURRENCY-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with currency field 'fee' and default value 9.99
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'subscriptions',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'fee', type: 'currency', currency: 'USD', default: 9.99 },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: row inserted without providing fee value
      // THEN: PostgreSQL applies DEFAULT value 9.99
      const defaultInsert = await executeQuery(
        'INSERT INTO subscriptions (id) VALUES (DEFAULT) RETURNING fee'
      )
      // THEN: assertion
      expect(parseFloat(defaultInsert.fee)).toBe(9.99)

      const explicitInsert = await executeQuery(
        'INSERT INTO subscriptions (fee) VALUES (14.99) RETURNING fee'
      )
      // THEN: assertion
      expect(parseFloat(explicitInsert.fee)).toBe(14.99)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CURRENCY-005: should index a currency field a view sorts on, for fast queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an orders table whose "Largest orders" view lists orders by total, largest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'orders',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'total',
                type: 'currency',
                currency: 'USD',
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
            views: [
              {
                id: 'largest_orders',
                name: 'Largest orders',
                sorts: [{ field: 'total', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      // THEN: PostgreSQL btree index exists for fast queries
      const indexExists = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_orders_total'"
      )
      // THEN: assertion
      expect(indexExists).toMatchObject({
        indexname: 'sovrium_orders_total',
        tablename: 'orders',
      })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 5 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-CURRENCY-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-CURRENCY-REGRESSION: user can complete full currency-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // Setup: Start server with currency fields demonstrating all configurations
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'price', type: 'currency', currency: 'USD' },
                  { id: 3, name: 'budget', type: 'currency', currency: 'USD', min: 0, max: 10_000 },
                  {
                    id: 4,
                    name: 'amount',
                    type: 'currency',
                    currency: 'USD',
                    unique: true,
                    required: true,
                  },
                  { id: 5, name: 'fee', type: 'currency', currency: 'USD', default: 9.99 },
                  { id: 6, name: 'total', type: 'currency', currency: 'USD' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all' },
                views: [
                  {
                    id: 'by_total',
                    name: 'By total',
                    sorts: [{ field: 'total', direction: 'desc' }],
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-CURRENCY-001: Creates DECIMAL column for currency storage', async () => {
          // currency stores as NUMERIC/DECIMAL (PG) / NUMERIC affinity (SQLite)
          // — both normalize to 'real'; column is nullable.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'price')
          expect(info.normalizedType).toBe('real')
          expect(info.nullable).toBe(true)

          // WHEN: inserting currency value
          const validInsert = await executeQuery(
            'INSERT INTO data (id, price, amount) VALUES (1, 19.99, 1.00) RETURNING price'
          )
          // THEN: value roundtrips with precision (dialect-portable via Number()).
          expect(Number(validInsert.price)).toBe(19.99)
        })

        await test.step('APP-TABLES-FIELD-TYPES-CURRENCY-002: Enforces range via CHECK constraint', async () => {
          // WHEN: inserting valid budget within range
          const validInsert = await executeQuery(
            'INSERT INTO data (id, budget, amount) VALUES (2, 5000.00, 2.00) RETURNING budget'
          )
          // THEN: value roundtrips (dialect-portable via Number()).
          expect(Number(validInsert.budget)).toBe(5000)

          // WHEN/THEN: out-of-range rejected by CHECK (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, budget, amount) VALUES (3, -0.01, 3.00)')
          ).rejects.toThrow(/check constraint/i)
          await expect(
            executeQuery('INSERT INTO data (id, budget, amount) VALUES (4, 10000.01, 4.00)')
          ).rejects.toThrow(/check constraint/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-CURRENCY-003: Enforces NOT NULL and UNIQUE constraints', async () => {
          // WHEN: querying NOT NULL constraint via cross-dialect helper
          const amountNullable = await getColumnNullability(executeQuery, dialect, 'data', 'amount')
          // THEN: column has NOT NULL constraint
          expect(amountNullable).toBe(false)

          // WHEN/THEN: duplicate amount rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, amount) VALUES (5, 1.00)')
          ).rejects.toThrow(/duplicate key|unique constraint/i)

          // WHEN/THEN: NULL for required amount rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, amount) VALUES (6, NULL)')
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-CURRENCY-004: Applies DEFAULT value', async () => {
          // A column DEFAULT is declared on both dialects.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'fee')
          expect(info.hasDefault).toBe(true)

          // WHEN: inserting row without providing fee value
          const defaultInsert = await executeQuery(
            'INSERT INTO data (id, amount) VALUES (7, 5.00) RETURNING fee'
          )
          // THEN: DEFAULT value is applied (dialect-portable via Number()).
          expect(Number(defaultInsert.fee)).toBe(9.99)

          // WHEN: inserting with explicit value
          const explicitInsert = await executeQuery(
            'INSERT INTO data (id, amount, fee) VALUES (8, 6.00, 14.99) RETURNING fee'
          )
          // THEN: explicit value overrides default
          expect(Number(explicitInsert.fee)).toBe(14.99)
        })

        await test.step('APP-TABLES-FIELD-TYPES-CURRENCY-005: The field a view sorts on is indexed', async () => {
          // WHEN: checking for an index on the currency field via the
          // cross-dialect catalog helper.
          const indexCount = await getIndexCountForColumn(executeQuery, dialect, 'data', 'total')
          // THEN: at least one index covers the column the view reads
          expect(indexCount).toBeGreaterThan(0)
        })
      }
    )
  })
})
