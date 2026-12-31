/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-METADATA: Formula Record Functions', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-082: should return record ID',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field returning the record ID
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 83,
            name: 'records',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'record_id', type: 'formula', formula: 'id', resultType: 'integer' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting multiple records
      await executeQuery("INSERT INTO records (name) VALUES ('first'), ('second')")
      // THEN: formula returns the auto-incrementing record ID
      expect((await executeQuery('SELECT record_id FROM records WHERE id = 1')).record_id).toBe(1)
      expect((await executeQuery('SELECT record_id FROM records WHERE id = 2')).record_id).toBe(2)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-083: should return created timestamp',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting date from created_at timestamp
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 84,
            name: 'records',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'created_at', type: 'created-at' },
              {
                id: 3,
                name: 'created_date',
                type: 'formula',
                formula: 'created_at::DATE',
                resultType: 'date',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting a record
      await executeQuery("INSERT INTO records (name) VALUES ('test')")
      // THEN: formula returns the creation date
      const result = await executeQuery('SELECT created_date::text FROM records WHERE id = 1')
      expect(result.created_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-084: should return last modified timestamp',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting date from updated_at timestamp
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 85,
            name: 'records',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'updated_at', type: 'updated-at' },
              {
                id: 3,
                name: 'updated_date',
                type: 'formula',
                formula: 'updated_at::DATE',
                resultType: 'date',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting a record
      await executeQuery("INSERT INTO records (name) VALUES ('test')")
      // THEN: formula returns the last modified date
      const result = await executeQuery('SELECT updated_date::text FROM records WHERE id = 1')
      expect(result.updated_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 3 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-METADATA-REGRESSION: user can complete full formula-metadata workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Setup: Start server with record metadata formula fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 83,
            name: 'records',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'record_id', type: 'formula', formula: 'id', resultType: 'integer' },
              { id: 3, name: 'created_at', type: 'created-at' },
              {
                id: 4,
                name: 'created_date',
                type: 'formula',
                formula: 'created_at::DATE',
                resultType: 'date',
              },
              { id: 5, name: 'updated_at', type: 'updated-at' },
              {
                id: 6,
                name: 'updated_date',
                type: 'formula',
                formula: 'updated_at::DATE',
                resultType: 'date',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-082: Return record ID', async () => {
        await executeQuery("INSERT INTO records (name) VALUES ('first'), ('second')")
        expect((await executeQuery('SELECT record_id FROM records WHERE id = 1')).record_id).toBe(1)
        expect((await executeQuery('SELECT record_id FROM records WHERE id = 2')).record_id).toBe(2)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-083: Return created timestamp', async () => {
        const result = await executeQuery('SELECT created_date::text FROM records WHERE id = 1')
        expect(result.created_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-084: Return last modified timestamp', async () => {
        const result = await executeQuery('SELECT updated_date::text FROM records WHERE id = 1')
        expect(result.updated_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      })
    }
  )
})
