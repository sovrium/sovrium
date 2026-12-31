/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, getColumnInfo } from '@/specs/fixtures'

/**
 * E2E Tests for Progress Field
 *
 * Source: src/domain/models/app/table/field-types/progress-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (2 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. progress
 * stores as INTEGER on both dialects → `getColumnInfo` normalizes to
 * `'integer'`. Nullability uses the cross-dialect helper; the 0-100 CHECK
 * rejection and integer-value roundtrips are portable.
 */

test.describe('US-TABLES-FIELD-TYPES-SPECIAL-PROGRESS: Progress Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-PROGRESS-001: should create PostgreSQL INTEGER column for progress percentage storage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'progress', type: 'progress' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='progress'"
      )
      // THEN: assertion
      expect(columnInfo.data_type).toBe('integer')
      // THEN: assertion
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        'INSERT INTO tasks (progress) VALUES (75) RETURNING progress'
      )
      // THEN: assertion
      expect(validInsert.progress).toBe(75)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-PROGRESS-002: should enforce 0-100 range constraint for progress values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'completion', type: 'progress' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const validInsert = await executeQuery(
        'INSERT INTO projects (completion) VALUES (50) RETURNING completion'
      )
      // THEN: assertion
      expect(validInsert.completion).toBe(50)

      // THEN: assertion
      await expect(executeQuery('INSERT INTO projects (completion) VALUES (-1)')).rejects.toThrow(
        /violates check constraint/
      )

      // THEN: assertion
      await expect(executeQuery('INSERT INTO projects (completion) VALUES (101)')).rejects.toThrow(
        /violates check constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-PROGRESS-003: should support NOT NULL constraint with default 0',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with required progress field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'completion', type: 'progress', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: checking column constraints
      // THEN: Column is NOT NULL with default 0
      const columns = await executeQuery(
        `SELECT is_nullable, column_default FROM information_schema.columns
         WHERE table_name = 'tasks' AND column_name = 'completion'`
      )
      expect(columns.is_nullable).toBe('NO')
      expect(columns.column_default).toContain('0')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-PROGRESS-004: should support DEFAULT value for progress field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with progress field defaulting to 50
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'completion',
                type: 'progress',
                default: 50,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: Insert record without setting progress
      await executeQuery(`INSERT INTO tasks DEFAULT VALUES`)

      // THEN: Progress defaults to 50
      const result = await executeQuery(`SELECT completion FROM tasks`)
      expect(result.completion).toBe(50)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-PROGRESS-005: should return progress as percentage in API responses',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedMember }) => {
      // GIVEN: table with progress field and a record at 75%
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'member',
        },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'completion', type: 'progress' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'authenticated' },
          },
        ],
      })
      await executeQuery(`INSERT INTO tasks (title, completion) VALUES ('Task 1', 75)`)

      // WHEN: Authenticated user queries records
      await createAuthenticatedMember({ email: 'user@example.com' })
      const response = await request.get('/api/tables/1/records')

      // THEN: Progress returned as number 0-100
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records[0].fields.completion).toBe(75)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 2 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-PROGRESS-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-PROGRESS-REGRESSION: user can complete full progress-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // Setup: Start server with progress fields demonstrating all configurations
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'progress', type: 'progress' },
                  { id: 3, name: 'completion', type: 'progress' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-PROGRESS-001: Creates INTEGER column for progress percentage storage', async () => {
          // progress stores as INTEGER on both dialects — normalized to
          // 'integer'; column is nullable.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'progress')
          expect(info.normalizedType).toBe('integer')
          expect(info.nullable).toBe(true)

          // WHEN: inserting progress value
          const validInsert = await executeQuery(
            'INSERT INTO data (id, progress) VALUES (1, 75) RETURNING progress'
          )
          // THEN: value is stored correctly
          expect(Number(validInsert.progress)).toBe(75)
        })

        await test.step('APP-TABLES-FIELD-TYPES-PROGRESS-002: Enforces 0-100 range constraint', async () => {
          // WHEN: inserting valid completion within range
          const validInsert = await executeQuery(
            'INSERT INTO data (id, completion) VALUES (2, 50) RETURNING completion'
          )
          // THEN: value is stored correctly
          expect(Number(validInsert.completion)).toBe(50)

          // WHEN/THEN: out-of-range rejected by CHECK (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, completion) VALUES (3, -1)')
          ).rejects.toThrow(/check constraint/i)
          await expect(
            executeQuery('INSERT INTO data (id, completion) VALUES (4, 101)')
          ).rejects.toThrow(/check constraint/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-PROGRESS-003: Supports nullability metadata', async () => {
          // progress column is nullable in this schema (not required) — the
          // cross-dialect helper reports nullability on both engines.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'progress')
          expect(info.nullable).toBe(true)
        })

        await test.step('APP-TABLES-FIELD-TYPES-PROGRESS-004: Supports explicit value for progress field', async () => {
          // Insert with explicit value
          const result = await executeQuery(
            'INSERT INTO data (id, progress) VALUES (5, 25) RETURNING progress'
          )
          expect(Number(result.progress)).toBe(25)
        })

        await test.step('APP-TABLES-FIELD-TYPES-PROGRESS-005: Stores progress as integer percentage', async () => {
          // Verify stored value is retrievable as integer percentage
          const result = await executeQuery('SELECT progress FROM data WHERE progress = 75')
          expect(Number(result.progress)).toBe(75)
        })
      }
    )
  })
})
