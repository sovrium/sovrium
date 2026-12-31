/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-REGEX: Formula Regex Functions', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-085: should match regex pattern',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field checking if text matches email regex pattern
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 86,
            name: 'patterns',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'is_email',
                type: 'formula',
                formula: "text ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$'",
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting valid email and non-email text
      await executeQuery("INSERT INTO patterns (text) VALUES ('test@example.com'), ('not-email')")
      // THEN: formula correctly validates email format
      expect((await executeQuery('SELECT is_email FROM patterns WHERE id = 1')).is_email).toBe(true)
      expect((await executeQuery('SELECT is_email FROM patterns WHERE id = 2')).is_email).toBe(
        false
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-086: should extract regex match',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting digits using SUBSTRING with regex
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 87,
            name: 'extracts',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'extracted',
                type: 'formula',
                formula: "SUBSTRING(text FROM '\\d+')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting text with and without numbers
      await executeQuery("INSERT INTO extracts (text) VALUES ('order-12345'), ('no-numbers')")
      // THEN: formula extracts digits or returns NULL if not found
      expect((await executeQuery('SELECT extracted FROM extracts WHERE id = 1')).extracted).toBe(
        '12345'
      )
      expect(
        (await executeQuery('SELECT extracted FROM extracts WHERE id = 2')).extracted
      ).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-087: should replace with regex',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field replacing all digits with 'X' using REGEXP_REPLACE
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 88,
            name: 'replacements',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'replaced',
                type: 'formula',
                formula: "REGEXP_REPLACE(text, '\\d+', 'X', 'g')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting text containing multiple digit sequences
      await executeQuery("INSERT INTO replacements (text) VALUES ('abc123def456')")
      // THEN: formula replaces all digit sequences with 'X'
      expect((await executeQuery('SELECT replaced FROM replacements WHERE id = 1')).replaced).toBe(
        'abcXdefX'
      )
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 3 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-REGEX-REGRESSION: user can complete full formula-regex workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Setup: Start server with regex formula fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 86,
            name: 'patterns',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'is_email',
                type: 'formula',
                formula: "text ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$'",
                resultType: 'boolean',
              },
              {
                id: 3,
                name: 'extracted',
                type: 'formula',
                formula: "SUBSTRING(text FROM '\\d+')",
                resultType: 'text',
              },
              {
                id: 4,
                name: 'replaced',
                type: 'formula',
                formula: "REGEXP_REPLACE(text, '\\d+', 'X', 'g')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-085: Match regex pattern', async () => {
        await executeQuery("INSERT INTO patterns (text) VALUES ('test@example.com'), ('not-email')")
        expect((await executeQuery('SELECT is_email FROM patterns WHERE id = 1')).is_email).toBe(
          true
        )
        expect((await executeQuery('SELECT is_email FROM patterns WHERE id = 2')).is_email).toBe(
          false
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-086: Extract regex match', async () => {
        await executeQuery("INSERT INTO patterns (text) VALUES ('order-12345')")
        expect((await executeQuery('SELECT extracted FROM patterns WHERE id = 3')).extracted).toBe(
          '12345'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-087: Replace with regex', async () => {
        await executeQuery("INSERT INTO patterns (text) VALUES ('abc123def456')")
        expect((await executeQuery('SELECT replaced FROM patterns WHERE id = 4')).replaced).toBe(
          'abcXdefX'
        )
      })
    }
  )
})
