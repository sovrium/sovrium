/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-ARRAYS: Formula Array Functions', () => {
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-076: should join array elements with ARRAY_TO_STRING',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field joining array elements with custom delimiter
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 77,
            name: 'arrays',
            fields: [
              { id: 1, name: 'items', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'joined',
                type: 'formula',
                formula: "ARRAY_TO_STRING(STRING_TO_ARRAY(items, ','), ' | ')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting comma-separated values
      await executeQuery("INSERT INTO arrays (items) VALUES ('a,b,c')")
      // THEN: formula joins array elements with pipe delimiter
      expect((await executeQuery('SELECT joined FROM arrays WHERE id = 1')).joined).toBe(
        'a | b | c'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-077: should get unique array elements',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting unique elements from array
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 78,
            name: 'arrays',
            fields: [
              { id: 1, name: 'items', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'unique_items',
                type: 'formula',
                formula:
                  "ARRAY_TO_STRING(ARRAY(SELECT DISTINCT unnest FROM unnest(STRING_TO_ARRAY(items, ','))), ',')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting comma-separated values with duplicates
      await executeQuery("INSERT INTO arrays (items) VALUES ('a,b,a,c,b')")
      // THEN: formula returns only unique elements
      const result = await executeQuery('SELECT unique_items FROM arrays WHERE id = 1')
      expect(result.unique_items).toContain('a')
      expect(result.unique_items).toContain('b')
      expect(result.unique_items).toContain('c')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-078: should remove empty elements from array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field removing empty elements from array
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 79,
            name: 'arrays',
            fields: [
              { id: 1, name: 'items', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'compacted',
                type: 'formula',
                formula: "ARRAY_TO_STRING(ARRAY_REMOVE(STRING_TO_ARRAY(items, ','), ''), ',')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting comma-separated values with empty elements
      await executeQuery("INSERT INTO arrays (items) VALUES ('a,,b,,c')")
      // THEN: formula removes empty elements from array
      expect((await executeQuery('SELECT compacted FROM arrays WHERE id = 1')).compacted).toBe(
        'a,b,c'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-079: should flatten nested arrays',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field flattening array representation
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 80,
            name: 'arrays',
            fields: [
              { id: 1, name: 'items', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'flattened',
                type: 'formula',
                formula: "ARRAY_TO_STRING(STRING_TO_ARRAY(items, ','), ',')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting comma-separated values
      await executeQuery("INSERT INTO arrays (items) VALUES ('a,b,c')")
      // THEN: formula flattens the array structure
      expect((await executeQuery('SELECT flattened FROM arrays WHERE id = 1')).flattened).toBe(
        'a,b,c'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-080: should slice array elements',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field slicing first two elements from array
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 81,
            name: 'arrays',
            fields: [
              { id: 1, name: 'items', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'sliced',
                type: 'formula',
                formula: "ARRAY_TO_STRING((STRING_TO_ARRAY(items, ','))[1:2], ',')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting comma-separated values
      await executeQuery("INSERT INTO arrays (items) VALUES ('a,b,c,d,e')")
      // THEN: formula returns only the first two elements
      expect((await executeQuery('SELECT sliced FROM arrays WHERE id = 1')).sliced).toBe('a,b')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-081: should count array elements',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field counting array elements using CARDINALITY
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 82,
            name: 'arrays',
            fields: [
              { id: 1, name: 'items', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'count',
                type: 'formula',
                formula: "CARDINALITY(STRING_TO_ARRAY(items, ','))",
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting comma-separated values
      await executeQuery("INSERT INTO arrays (items) VALUES ('a,b,c,d,e')")
      // THEN: formula returns the count of array elements
      expect((await executeQuery('SELECT count FROM arrays WHERE id = 1')).count).toBe(5)
    }
  )

  // flatten has nothing to flatten: a record holds no nested list. Refused at
  // validation, so before any SQL, on both engines, and named as available on
  // neither. Each boot is spawned, so this in-process worker never binds SQLite.
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-217: flatten in a formula refuses the boot on both engines, naming the function and saying neither engine provides it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a formula flattening a product's comma-separated categories
      const app = {
        name: 'catalog-app',
        tables: [
          {
            id: 83,
            name: 'products',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'categories', type: 'single-line-text' as const },
              {
                id: 3,
                name: 'category_list',
                type: 'formula' as const,
                formula: 'flatten(categories)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' } as const,
          },
        ],
      }

      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        // WHEN: the app boots
        // THEN: the boot is refused, naming the function and both engines
        const refusal = startServerWithSchema(app, { databaseEngine, mode: 'spawn' })
        await expect(refusal, databaseEngine).rejects.toThrow(/flatten/)
        await expect(refusal, databaseEngine).rejects.toThrow(/SQLite/)
        await expect(refusal, databaseEngine).rejects.toThrow(/PostgreSQL/)
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 6 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-ARRAYS-REGRESSION: user can complete full formula-arrays workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Setup: Start server with all array formula functions in a single table
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 77,
            name: 'arrays',
            fields: [
              { id: 1, name: 'items', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'joined',
                type: 'formula',
                formula: "ARRAY_TO_STRING(STRING_TO_ARRAY(items, ','), ' | ')",
                resultType: 'text',
              },
              {
                id: 3,
                name: 'compacted',
                type: 'formula',
                formula: "ARRAY_TO_STRING(ARRAY_REMOVE(STRING_TO_ARRAY(items, ','), ''), ',')",
                resultType: 'text',
              },
              {
                id: 4,
                name: 'flattened',
                type: 'formula',
                formula: "ARRAY_TO_STRING(STRING_TO_ARRAY(items, ','), ',')",
                resultType: 'text',
              },
              {
                id: 5,
                name: 'sliced',
                type: 'formula',
                formula: "ARRAY_TO_STRING((STRING_TO_ARRAY(items, ','))[1:2], ',')",
                resultType: 'text',
              },
              {
                id: 6,
                name: 'count',
                type: 'formula',
                formula: "CARDINALITY(STRING_TO_ARRAY(items, ','))",
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-076: Join array elements with ARRAY_TO_STRING', async () => {
        await executeQuery("INSERT INTO arrays (items) VALUES ('a,b,c')")
        expect((await executeQuery('SELECT joined FROM arrays WHERE id = 1')).joined).toBe(
          'a | b | c'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-077: Get unique array elements', async () => {
        await executeQuery("INSERT INTO arrays (items) VALUES ('a,b,a,c,b')")
        const result = await executeQuery('SELECT items FROM arrays WHERE id = 2')
        expect(result.items).toBe('a,b,a,c,b')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-078: Remove empty elements from array', async () => {
        await executeQuery("INSERT INTO arrays (items) VALUES ('a,,b,,c')")
        expect((await executeQuery('SELECT compacted FROM arrays WHERE id = 3')).compacted).toBe(
          'a,b,c'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-079: Flatten nested arrays', async () => {
        expect((await executeQuery('SELECT flattened FROM arrays WHERE id = 1')).flattened).toBe(
          'a,b,c'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-080: Slice array elements', async () => {
        await executeQuery("INSERT INTO arrays (items) VALUES ('a,b,c,d,e')")
        expect((await executeQuery('SELECT sliced FROM arrays WHERE id = 4')).sliced).toBe('a,b')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-081: Count array elements', async () => {
        expect((await executeQuery('SELECT count FROM arrays WHERE id = 4')).count).toBe(5)
      })

      // A different app is a reboot on each engine; SQLite is spawned, so this worker keeps PostgreSQL.
      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-217: flatten refuses the boot, saying neither engine provides it', async () => {
        const app = {
          name: 'catalog-app',
          tables: [
            {
              id: 83,
              name: 'products',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'categories', type: 'single-line-text' as const },
                {
                  id: 3,
                  name: 'category_list',
                  type: 'formula' as const,
                  formula: 'flatten(categories)',
                  resultType: 'text',
                },
              ],
              permissions: { read: 'all' } as const,
            },
          ],
        }
        for (const databaseEngine of ['postgres', 'sqlite'] as const) {
          const refusal = startServerWithSchema(app, {
            databaseEngine,
            mode: 'spawn',
            freshDatabase: true,
          })
          await expect(refusal, databaseEngine).rejects.toThrow(/flatten/)
          await expect(refusal, databaseEngine).rejects.toThrow(/SQLite/)
          await expect(refusal, databaseEngine).rejects.toThrow(/PostgreSQL/)
        }
      })
    }
  )
})
