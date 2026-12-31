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
 * E2E Tests for Rating Field
 *
 * Source: src/domain/models/app/table/field-types/rating-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. rating
 * stores as INTEGER on both dialects → `getColumnInfo` normalizes to
 * `'integer'`. Nullability, default-presence, and index use the cross-dialect
 * helpers; CHECK-range / NOT-NULL rejection and DEFAULT-application are portable
 * (integers do not suffer the decimal-as-string return divergence).
 */

test.describe('US-TABLES-FIELD-TYPES-SPECIAL-RATING: Rating Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-RATING-001: should create PostgreSQL INTEGER column for rating storage when table configuration has rating field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with rating field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'rating', type: 'rating' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database schema
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='reviews' AND column_name='rating'"
      )

      // THEN: column should be INTEGER type
      expect(columnInfo.data_type).toBe('integer')
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        'INSERT INTO reviews (rating) VALUES (5) RETURNING rating'
      )
      expect(validInsert.rating).toBe(5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RATING-002: should enforce range constraint for rating values (typically 1-5)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'rating', type: 'rating', max: 5 },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const validInsert = await executeQuery(
        'INSERT INTO products (rating) VALUES (3) RETURNING rating'
      )
      // THEN: assertion
      expect(validInsert.rating).toBe(3)

      // THEN: assertion
      await expect(executeQuery('INSERT INTO products (rating) VALUES (0)')).rejects.toThrow(
        /violates check constraint/
      )

      // THEN: assertion
      await expect(executeQuery('INSERT INTO products (rating) VALUES (6)')).rejects.toThrow(
        /violates check constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RATING-003: should reject NULL value when rating field is required',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'feedback',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'rating', type: 'rating', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='feedback' AND column_name='rating'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // THEN: assertion
      await expect(executeQuery('INSERT INTO feedback (rating) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RATING-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'items',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'rating', type: 'rating', default: 3 },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const defaultInsert = await executeQuery(
        'INSERT INTO items (id) VALUES (DEFAULT) RETURNING rating'
      )
      // THEN: assertion
      expect(defaultInsert.rating).toBe(3)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RATING-005: should index a rating field a view sorts on, for fast queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a movies table whose "Top rated" view lists movies by rating, highest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'movies',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'rating', type: 'rating', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
            views: [
              {
                id: 'top_rated',
                name: 'Top rated',
                sorts: [{ field: 'rating', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      // WHEN: querying the database
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_movies_rating'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_movies_rating')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 5 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-RATING-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-RATING-REGRESSION: user can complete full rating-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // Setup: Start server with rating fields demonstrating all configurations
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'rating', type: 'rating' },
                  { id: 3, name: 'constrained_rating', type: 'rating', max: 5 },
                  { id: 4, name: 'required_rating', type: 'rating', required: true },
                  { id: 5, name: 'defaulted_rating', type: 'rating', default: 3 },
                  { id: 6, name: 'indexed_rating', type: 'rating' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all' },
                views: [
                  {
                    id: 'by_rating',
                    name: 'By rating',
                    sorts: [{ field: 'indexed_rating', direction: 'desc' }],
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-RATING-001: Creates INTEGER column for rating storage', async () => {
          // rating stores as INTEGER on both dialects — normalized to 'integer';
          // column is nullable.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'rating')
          expect(info.normalizedType).toBe('integer')
          expect(info.nullable).toBe(true)

          // WHEN: inserting a rating value
          const validInsert = await executeQuery(
            'INSERT INTO data (id, rating, required_rating) VALUES (1, 5, 1) RETURNING rating'
          )
          // THEN: value is stored correctly
          expect(Number(validInsert.rating)).toBe(5)
        })

        await test.step('APP-TABLES-FIELD-TYPES-RATING-002: Enforces range constraint for rating values', async () => {
          // WHEN: inserting valid rating within range
          const validInsert = await executeQuery(
            'INSERT INTO data (id, constrained_rating, required_rating) VALUES (2, 3, 2) RETURNING constrained_rating'
          )
          // THEN: value is stored correctly
          expect(Number(validInsert.constrained_rating)).toBe(3)

          // WHEN/THEN: out-of-range rejected by CHECK (broadened regex).
          await expect(
            executeQuery(
              'INSERT INTO data (id, constrained_rating, required_rating) VALUES (3, 0, 3)'
            )
          ).rejects.toThrow(/check constraint/i)
          await expect(
            executeQuery(
              'INSERT INTO data (id, constrained_rating, required_rating) VALUES (4, 6, 4)'
            )
          ).rejects.toThrow(/check constraint/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-RATING-003: Rejects NULL value when required', async () => {
          // WHEN: querying NOT NULL constraint via cross-dialect helper
          const requiredNullable = await getColumnNullability(
            executeQuery,
            dialect,
            'data',
            'required_rating'
          )
          // THEN: column has NOT NULL constraint
          expect(requiredNullable).toBe(false)

          // WHEN/THEN: NULL for required rating rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, required_rating) VALUES (5, NULL)')
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-RATING-004: Applies DEFAULT value', async () => {
          // A column DEFAULT is declared on both dialects.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'defaulted_rating')
          expect(info.hasDefault).toBe(true)

          // WHEN: inserting row without providing defaulted_rating value
          const defaultInsert = await executeQuery(
            'INSERT INTO data (id, required_rating) VALUES (6, 5) RETURNING defaulted_rating'
          )
          // THEN: DEFAULT value is applied
          expect(Number(defaultInsert.defaulted_rating)).toBe(3)
        })

        await test.step('APP-TABLES-FIELD-TYPES-RATING-005: The field a view sorts on is indexed', async () => {
          // WHEN: checking for an index on the rating field via the
          // cross-dialect catalog helper.
          const indexCount = await getIndexCountForColumn(
            executeQuery,
            dialect,
            'data',
            'indexed_rating'
          )
          // THEN: at least one index covers the column the view reads
          expect(indexCount).toBeGreaterThan(0)
        })
      }
    )
  })
})
