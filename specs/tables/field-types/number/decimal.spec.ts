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
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for Decimal Field
 *
 * Source: src/domain/models/app/table/field-types/decimal-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. decimal
 * stores as NUMERIC/DECIMAL (PG) / NUMERIC affinity (SQLite) → `getColumnInfo`
 * normalizes both to `'real'`. The `pg` driver returns NUMERIC as a STRING `'99.99'`, the
 * bun-sqlite driver as a JS NUMBER `99.99`; the value assertions are made dialect-portable by
 * coercing through `Number()` so they hold on both. CHECK-range / duplicate / NOT-NULL rejection,
 * DEFAULT-application, and index presence are portable.
 */

test.describe('US-TABLES-FIELD-TYPES-NUMBER-DECIMAL: Decimal Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-DECIMAL-001: should create PostgreSQL DECIMAL column when table configuration has decimal field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with decimal field 'price'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'price', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL DECIMAL/NUMERIC column is created
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='products' AND column_name='price'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('price')
      expect(columnInfo.data_type).toMatch(/numeric|decimal/)
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        'INSERT INTO products (price) VALUES (99.99) RETURNING price'
      )
      // THEN: assertion
      expect(validInsert.price).toBe('99.99')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DECIMAL-002: should reject values outside min/max range when CHECK constraint enforces range validation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with decimal field 'amount' (min=0, max=1000)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'transactions',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'amount', type: 'decimal', min: 0, max: 1000 },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: CHECK constraint enforces range validation
      // THEN: PostgreSQL rejects values outside min/max range
      const validInsert = await executeQuery(
        'INSERT INTO transactions (amount) VALUES (500.50) RETURNING amount'
      )
      // THEN: assertion
      expect(validInsert.amount).toBe('500.50')

      // THEN: assertion
      await expect(
        executeQuery('INSERT INTO transactions (amount) VALUES (-0.01)')
      ).rejects.toThrow(/violates check constraint/)

      // THEN: assertion
      await expect(
        executeQuery('INSERT INTO transactions (amount) VALUES (1000.01)')
      ).rejects.toThrow(/violates check constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DECIMAL-003: should enforce NOT NULL and UNIQUE constraints when decimal field is required and unique',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with decimal field 'value' (required, unique)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'measurements',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'value', type: 'decimal', unique: true, required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // GIVEN: table configuration
      await executeQuery(['INSERT INTO measurements (value) VALUES (123.45)'])

      // WHEN: constraints are applied
      // THEN: PostgreSQL enforces NOT NULL and UNIQUE constraints
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='measurements' AND column_name='value'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // THEN: assertion
      await expect(
        executeQuery('INSERT INTO measurements (value) VALUES (123.45)')
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      // THEN: assertion
      await expect(executeQuery('INSERT INTO measurements (value) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DECIMAL-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with decimal field 'rate' and default value 1.5
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'config',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'rate', type: 'decimal', default: 1.5 },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: row inserted without providing rate value
      // THEN: PostgreSQL applies DEFAULT value 1.5
      const defaultInsert = await executeQuery(
        'INSERT INTO config (id) VALUES (DEFAULT) RETURNING rate'
      )
      // THEN: assertion
      expect(parseFloat(defaultInsert.rate)).toBe(1.5)

      const explicitInsert = await executeQuery(
        'INSERT INTO config (rate) VALUES (2.75) RETURNING rate'
      )
      // THEN: assertion
      expect(parseFloat(explicitInsert.rate)).toBe(2.75)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DECIMAL-005: should index a decimal field a view sorts on, for fast numerical queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a scores table whose "Best scores" view lists rows by score, highest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'scores',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'score', type: 'decimal', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
            views: [
              {
                id: 'best_scores',
                name: 'Best scores',
                sorts: [{ field: 'score', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      // THEN: PostgreSQL btree index exists for fast numerical queries
      const indexExists = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_scores_score'"
      )
      // THEN: assertion
      expect(indexExists.rows[0]).toEqual({
        indexname: 'sovrium_scores_score',
        tablename: 'scores',
      })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 5 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-DECIMAL-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-DECIMAL-REGRESSION: user can complete full decimal-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        test.setTimeout(60_000)

        // Setup: Start server with decimal fields demonstrating all configurations
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'price', type: 'decimal' },
                  { id: 3, name: 'amount', type: 'decimal', min: 0, max: 1000 },
                  { id: 4, name: 'value', type: 'decimal', unique: true, required: true },
                  { id: 5, name: 'rate', type: 'decimal', default: 1.5 },
                  { id: 6, name: 'score', type: 'decimal' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all' },
                views: [
                  {
                    id: 'by_score',
                    name: 'By score',
                    sorts: [{ field: 'score', direction: 'desc' }],
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-DECIMAL-001: Creates DECIMAL/NUMERIC column', async () => {
          // decimal stores as NUMERIC/DECIMAL (PG) / NUMERIC affinity (SQLite)
          // — both normalize to 'real'; column is nullable.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'price')
          expect(info.normalizedType).toBe('real')
          expect(info.nullable).toBe(true)

          // WHEN: inserting decimal value
          const validInsert = await executeQuery(
            'INSERT INTO data (id, price, value) VALUES (1, 99.99, 1.00) RETURNING price'
          )
          // THEN: value roundtrips. The pg driver returns NUMERIC as a STRING
          // '99.99', bun-sqlite as a NUMBER 99.99 — coerce through Number() so
          // the assertion is dialect-portable (the documented decimal contract).
          expect(Number(validInsert.price)).toBe(99.99)
        })

        await test.step('APP-TABLES-FIELD-TYPES-DECIMAL-002: Enforces range via CHECK constraint', async () => {
          // WHEN: inserting valid amount within range
          const validInsert = await executeQuery(
            'INSERT INTO data (id, amount, value) VALUES (2, 500.50, 2.00) RETURNING amount'
          )
          // THEN: value roundtrips (dialect-portable via Number()).
          expect(Number(validInsert.amount)).toBe(500.5)

          // WHEN/THEN: out-of-range rejected by CHECK (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, amount, value) VALUES (3, -0.01, 3.00)')
          ).rejects.toThrow(/check constraint/i)
          await expect(
            executeQuery('INSERT INTO data (id, amount, value) VALUES (4, 1000.01, 4.00)')
          ).rejects.toThrow(/check constraint/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-DECIMAL-003: Enforces NOT NULL and UNIQUE constraints', async () => {
          // WHEN: querying NOT NULL constraint via cross-dialect helper
          const valueNullable = await getColumnNullability(executeQuery, dialect, 'data', 'value')
          // THEN: column has NOT NULL constraint
          expect(valueNullable).toBe(false)

          // WHEN/THEN: duplicate value rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, value) VALUES (5, 1.00)')
          ).rejects.toThrow(/duplicate key|unique constraint/i)

          // WHEN/THEN: NULL for required value rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, value) VALUES (6, NULL)')
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-DECIMAL-004: Applies DEFAULT value', async () => {
          // A column DEFAULT is declared on both dialects.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'rate')
          expect(info.hasDefault).toBe(true)

          // WHEN: inserting row without providing rate value
          const defaultInsert = await executeQuery(
            'INSERT INTO data (id, value) VALUES (7, 5.00) RETURNING rate'
          )
          // THEN: DEFAULT value is applied (dialect-portable via Number()).
          expect(Number(defaultInsert.rate)).toBe(1.5)

          // WHEN: inserting with explicit value
          const explicitInsert = await executeQuery(
            'INSERT INTO data (id, value, rate) VALUES (8, 6.00, 2.75) RETURNING rate'
          )
          // THEN: explicit value overrides default
          expect(Number(explicitInsert.rate)).toBe(2.75)
        })

        await test.step('APP-TABLES-FIELD-TYPES-DECIMAL-005: The field a view sorts on is indexed', async () => {
          // WHEN: checking for an index on the decimal field via the
          // cross-dialect catalog helper.
          const indexCount = await getIndexCountForColumn(executeQuery, dialect, 'data', 'score')
          // THEN: at least one index covers the column the view reads
          expect(indexCount).toBeGreaterThan(0)
        })

        // ── Story: APP-TABLES-FIELD-TYPES-DECIMAL-REGRESSION-2 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-FIELD-TYPES-DECIMAL-REGRESSION-2: number validates as decimal, and an unknown field type is refused by name — APP-TABLES-FIELD-TYPES-DECIMAL-006: number is accepted; foobar is refused with the known types listed', async () => {
            const productFields = [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'weight_kg', type: 'number', precision: 2, min: 0 },
            ]
            const unknownTypePath = await createTempConfigFile(
              JSON.stringify({
                name: 'inventory',
                tables: [
                  {
                    id: 1,
                    name: 'products',
                    fields: [...productFields, { id: 3, name: 'sku', type: 'foobar' }],
                    permissions: { read: 'all' },
                  },
                ],
              }),
              'json'
            )
            try {
              const { exitCode, stderr } = await captureCliCommand('validate', [unknownTypePath])
              expect(exitCode).toBe(1)
              expect(stderr).toContain('Unknown field type "foobar" in field "sku"')
              const knownList = stderr.slice(stderr.indexOf('Known field types:'))
              expect(knownList).toContain('single-line-text')
              expect(knownList).toContain('number')
            } finally {
              await cleanupTempConfigFile(unknownTypePath)
            }

            const aliasPath = await createTempConfigFile(
              JSON.stringify({
                name: 'inventory',
                tables: [
                  { id: 1, name: 'products', fields: productFields, permissions: { read: 'all' } },
                ],
              }),
              'json'
            )
            try {
              const { exitCode, stdout } = await captureCliCommand('validate', [aliasPath])
              expect(exitCode).toBe(0)
              expect(stdout).toContain('Valid')
            } finally {
              await cleanupTempConfigFile(aliasPath)
            }
          })
        }
      }
    )
  })

  test(
    'APP-TABLES-FIELD-TYPES-DECIMAL-006: should validate number as an alias of decimal and refuse a type that exists nowhere, naming the known types',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: An inventory table whose weight is declared with `number` (the
      // alias of `decimal`) and whose SKU carries a field type that exists nowhere
      const productFields = [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'weight_kg', type: 'number', precision: 2, min: 0 },
      ]
      const unknownTypePath = await createTempConfigFile(
        JSON.stringify({
          name: 'inventory',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [...productFields, { id: 3, name: 'sku', type: 'foobar' }],
              permissions: { read: 'all' },
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: The validate command runs against it
        const { exitCode, stderr } = await captureCliCommand('validate', [unknownTypePath])

        // THEN: The single-word type is refused — it is not waved through as an
        // alias — and the message names it, its field, and the types that exist
        expect(exitCode).toBe(1)
        expect(stderr).toContain('Unknown field type "foobar" in field "sku"')
        expect(stderr).toContain('Known field types:')
        const knownList = stderr.slice(stderr.indexOf('Known field types:'))
        expect(knownList).toContain('single-line-text')
        expect(knownList).toContain('number')
      } finally {
        await cleanupTempConfigFile(unknownTypePath)
      }

      // AND: The same table without the unknown field validates — `number` is a
      // recognised type (positive control: the refusal above is about `foobar`)
      const aliasPath = await createTempConfigFile(
        JSON.stringify({
          name: 'inventory',
          tables: [
            { id: 1, name: 'products', fields: productFields, permissions: { read: 'all' } },
          ],
        }),
        'json'
      )

      try {
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [aliasPath])
        expect(stderr).not.toContain('Unknown field type')
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await cleanupTempConfigFile(aliasPath)
      }

      // AND: `number` takes decimal's options and decimal's rules — a precision
      // past 10 is refused for its value, not merely as an unexpected key
      const outOfRangePath = await createTempConfigFile(
        JSON.stringify({
          name: 'inventory',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [{ id: 1, name: 'weight_kg', type: 'number', precision: 11 }],
              permissions: { read: 'all' },
            },
          ],
        }),
        'json'
      )

      try {
        const { exitCode, stderr } = await captureCliCommand('validate', [outOfRangePath])
        expect(exitCode).toBe(1)
        expect(stderr).toContain('less than or equal to 10')
      } finally {
        await cleanupTempConfigFile(outOfRangePath)
      }
    }
  )
})
