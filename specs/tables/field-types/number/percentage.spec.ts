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
 * E2E Tests for Percentage Field
 *
 * Source: src/domain/models/app/table/field-types/percentage-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. percentage
 * stores as NUMERIC/DECIMAL (PG) / NUMERIC affinity (SQLite) → `getColumnInfo`
 * normalizes both to `'real'`. Value assertions coerce through Number() so the
 * decimal-as-string return divergence is dialect-portable; CHECK-range /
 * duplicate / NOT-NULL rejection, DEFAULT-application, and index presence are
 * portable.
 */

test.describe('US-TABLES-FIELD-TYPES-NUMBER-PERCENTAGE: Percentage Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-PERCENTAGE-001: should create PostgreSQL DECIMAL column for percentage storage when table configuration has percentage field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with percentage field 'completion'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'completion', type: 'percentage' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL DECIMAL column is created for percentage values
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='completion'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('completion')
      expect(columnInfo.data_type).toMatch(/numeric|decimal/)
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        'INSERT INTO tasks (completion) VALUES (75.5) RETURNING completion'
      )
      // THEN: assertion
      expect(parseFloat(validInsert.completion)).toBe(75.5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-PERCENTAGE-002: should reject values outside min/max range when CHECK constraint enforces range validation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with percentage field 'progress' (min=0, max=100)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'progress', type: 'percentage', min: 0, max: 100 },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: CHECK constraint enforces range validation
      // THEN: PostgreSQL rejects values outside min/max range
      const validInsert = await executeQuery(
        'INSERT INTO projects (progress) VALUES (50.0) RETURNING progress'
      )
      // THEN: assertion
      expect(parseFloat(validInsert.progress)).toBe(50)

      // THEN: assertion
      await expect(executeQuery('INSERT INTO projects (progress) VALUES (-0.1)')).rejects.toThrow(
        /violates check constraint/
      )

      // THEN: assertion
      await expect(executeQuery('INSERT INTO projects (progress) VALUES (100.1)')).rejects.toThrow(
        /violates check constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-PERCENTAGE-003: should enforce NOT NULL and UNIQUE constraints when percentage field is required and unique',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with percentage field 'score' (required, unique)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'scores',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'score',
                type: 'percentage',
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
      await executeQuery(['INSERT INTO scores (score) VALUES (95.5)'])

      // WHEN: constraints are applied
      // THEN: PostgreSQL enforces NOT NULL and UNIQUE constraints
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='scores' AND column_name='score'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // THEN: assertion
      await expect(executeQuery('INSERT INTO scores (score) VALUES (95.5)')).rejects.toThrow(
        /duplicate key value violates unique constraint/
      )

      // THEN: assertion
      await expect(executeQuery('INSERT INTO scores (score) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-PERCENTAGE-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with percentage field 'discount' and default value 10.0
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'promotions',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'discount', type: 'percentage', default: 10.0 },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: row inserted without providing discount value
      // THEN: PostgreSQL applies DEFAULT value 10.0
      const defaultInsert = await executeQuery(
        'INSERT INTO promotions (id) VALUES (DEFAULT) RETURNING discount'
      )
      // THEN: assertion
      expect(parseFloat(defaultInsert.discount)).toBe(10)

      const explicitInsert = await executeQuery(
        'INSERT INTO promotions (discount) VALUES (25.0) RETURNING discount'
      )
      // THEN: assertion
      expect(parseFloat(explicitInsert.discount)).toBe(25)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-PERCENTAGE-005: should index a percentage field a view sorts on, for fast queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a reviews table whose "Best rated" view lists reviews by rating, highest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'reviews',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'rating',
                type: 'percentage',
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
            views: [
              {
                id: 'best_rated',
                name: 'Best rated',
                sorts: [{ field: 'rating', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      // THEN: PostgreSQL btree index exists for fast queries
      const indexExists = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_reviews_rating'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_reviews_rating')
      expect(indexExists.tablename).toBe('reviews')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 5 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-PERCENTAGE-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-PERCENTAGE-REGRESSION: user can complete full percentage-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // Setup: Start server with percentage fields demonstrating all configurations
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'completion', type: 'percentage' },
                  { id: 3, name: 'progress', type: 'percentage', min: 0, max: 100 },
                  { id: 4, name: 'score', type: 'percentage', unique: true, required: true },
                  { id: 5, name: 'discount', type: 'percentage', default: 10.0 },
                  { id: 6, name: 'rating', type: 'percentage' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all' },
                views: [
                  {
                    id: 'by_rating',
                    name: 'By rating',
                    sorts: [{ field: 'rating', direction: 'desc' }],
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-PERCENTAGE-001: Creates DECIMAL column for percentage storage', async () => {
          // percentage stores as NUMERIC/DECIMAL (PG) / NUMERIC affinity (SQLite)
          // — both normalize to 'real'; column is nullable.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'completion')
          expect(info.normalizedType).toBe('real')
          expect(info.nullable).toBe(true)

          // WHEN: inserting percentage value
          const validInsert = await executeQuery(
            'INSERT INTO data (id, completion, score) VALUES (1, 75.5, 1.0) RETURNING completion'
          )
          // THEN: value roundtrips (dialect-portable via Number()).
          expect(Number(validInsert.completion)).toBe(75.5)
        })

        await test.step('APP-TABLES-FIELD-TYPES-PERCENTAGE-002: Enforces range via CHECK constraint', async () => {
          // WHEN: inserting valid progress within range
          const validInsert = await executeQuery(
            'INSERT INTO data (id, progress, score) VALUES (2, 50.0, 2.0) RETURNING progress'
          )
          // THEN: value roundtrips (dialect-portable via Number()).
          expect(Number(validInsert.progress)).toBe(50)

          // WHEN/THEN: out-of-range rejected by CHECK (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, progress, score) VALUES (3, -0.1, 3.0)')
          ).rejects.toThrow(/check constraint/i)
          await expect(
            executeQuery('INSERT INTO data (id, progress, score) VALUES (4, 100.1, 4.0)')
          ).rejects.toThrow(/check constraint/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-PERCENTAGE-003: Enforces NOT NULL and UNIQUE constraints', async () => {
          // WHEN: querying NOT NULL constraint via cross-dialect helper
          const scoreNullable = await getColumnNullability(executeQuery, dialect, 'data', 'score')
          // THEN: column has NOT NULL constraint
          expect(scoreNullable).toBe(false)

          // WHEN/THEN: duplicate score rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, score) VALUES (5, 1.0)')
          ).rejects.toThrow(/duplicate key|unique constraint/i)

          // WHEN/THEN: NULL for required score rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, score) VALUES (6, NULL)')
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-PERCENTAGE-004: Applies DEFAULT value', async () => {
          // A column DEFAULT is declared on both dialects.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'discount')
          expect(info.hasDefault).toBe(true)

          // WHEN: inserting row without providing discount value
          const defaultInsert = await executeQuery(
            'INSERT INTO data (id, score) VALUES (7, 5.0) RETURNING discount'
          )
          // THEN: DEFAULT value is applied (dialect-portable via Number()).
          expect(Number(defaultInsert.discount)).toBe(10)

          // WHEN: inserting with explicit value
          const explicitInsert = await executeQuery(
            'INSERT INTO data (id, score, discount) VALUES (8, 6.0, 25.0) RETURNING discount'
          )
          // THEN: explicit value overrides default
          expect(Number(explicitInsert.discount)).toBe(25)
        })

        await test.step('APP-TABLES-FIELD-TYPES-PERCENTAGE-005: The field a view sorts on is indexed', async () => {
          // WHEN: checking for an index on the percentage field via the
          // cross-dialect catalog helper.
          const indexCount = await getIndexCountForColumn(executeQuery, dialect, 'data', 'rating')
          // THEN: at least one index covers the column the view reads
          expect(indexCount).toBeGreaterThan(0)
        })
      }
    )
  })
})
