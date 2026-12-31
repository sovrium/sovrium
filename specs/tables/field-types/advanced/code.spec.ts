/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, getColumnInfo } from '@/specs/fixtures'

/**
 * E2E Tests for Code Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/advanced/code-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. Every
 * step asserts only that the `code` field maps to a TEXT storage class
 * (`getColumnInfo(...).normalizedType === 'text'`) plus a plain-text roundtrip
 * — both fully portable to SQLite (TEXT affinity). No PG-only step, so no
 * skip-on-sqlite is needed.
 */

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-CODE: Code Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-CODE-001: should create PostgreSQL TEXT column for code storage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with a code field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'scripts',
            fields: [{ id: 1, name: 'source', type: 'code', language: 'javascript' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying column type
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='scripts' AND column_name='source'"
      )
      // THEN: TEXT column is created
      expect(columnInfo.column_name).toBe('source')
      expect(columnInfo.data_type).toBe('text')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CODE-002: should require language property in schema',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a code field without the required language property
      // WHEN: starting the server
      // THEN: schema validation rejects the config with a descriptive error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'scripts',
              fields: [{ id: 1, name: 'source', type: 'code' }],
            },
          ],
        })
      ).rejects.toThrow(/language/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CODE-003: should support lineNumbers and tabSize options',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with code field using all optional display properties
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'configs',
            fields: [
              {
                id: 1,
                name: 'template',
                type: 'code',
                language: 'yaml',
                lineNumbers: true,
                tabSize: 4,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying column info
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='configs' AND column_name='template'"
      )
      // THEN: TEXT column is created (display props are UI-only, don't affect storage)
      expect(columnInfo.column_name).toBe('template')
      expect(columnInfo.data_type).toBe('text')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CODE-004: should support minLines and maxLines constraints',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with code field using minLines and maxLines
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'snippets',
            fields: [
              {
                id: 1,
                name: 'code',
                type: 'code',
                language: 'typescript',
                minLines: 3,
                maxLines: 50,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying column info
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='snippets' AND column_name='code'"
      )
      // THEN: TEXT column is created (line constraints are UI-only)
      expect(columnInfo.column_name).toBe('code')
      expect(columnInfo.data_type).toBe('text')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-CODE-005: should store and retrieve code content as plain text',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with a code field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'programs',
            fields: [{ id: 1, name: 'source', type: 'code', language: 'javascript' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting code content
      const sampleCode = 'function hello() {\n  console.log("Hello, world!");\n}'
      const insertResult = await executeQuery(
        `INSERT INTO programs (source) VALUES ('${sampleCode.replace(/'/g, "''")}') RETURNING source`
      )
      // THEN: code is stored and retrieved as plain text
      expect(insertResult.source).toBe(sampleCode)

      // WHEN: inserting multiline code with special characters
      const complexCode = 'const obj = { key: "value" };\n// Comment\nif (true) { return 42; }'
      const complexResult = await executeQuery(
        `INSERT INTO programs (source) VALUES ('${complexCode.replace(/'/g, "''")}') RETURNING source`
      )
      // THEN: complex code roundtrips correctly
      expect(complexResult.source).toBe(complexCode)
    }
  )

  eachDialect('APP-TABLES-FIELD-TYPES-CODE-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-CODE-REGRESSION: user can complete full code-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // Setup: Start server with code fields demonstrating all configurations
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'code_samples',
                fields: [
                  { id: 1, name: 'basic_code', type: 'code', language: 'javascript' },
                  {
                    id: 2,
                    name: 'styled_code',
                    type: 'code',
                    language: 'yaml',
                    lineNumbers: true,
                    tabSize: 4,
                  },
                  {
                    id: 3,
                    name: 'constrained_code',
                    type: 'code',
                    language: 'typescript',
                    minLines: 3,
                    maxLines: 50,
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-CODE-001: Creates TEXT storage column', async () => {
          // `code` stores plain text on both dialects (PG TEXT / SQLite TEXT
          // affinity) — `getColumnInfo` distinguishes 'text' reliably.
          const info = await getColumnInfo(executeQuery, dialect, 'code_samples', 'basic_code')
          expect(info.normalizedType).toBe('text')
        })

        await test.step('APP-TABLES-FIELD-TYPES-CODE-003: Supports lineNumbers and tabSize options', async () => {
          const info = await getColumnInfo(executeQuery, dialect, 'code_samples', 'styled_code')
          expect(info.normalizedType).toBe('text')
        })

        await test.step('APP-TABLES-FIELD-TYPES-CODE-004: Supports minLines/maxLines constraints', async () => {
          const info = await getColumnInfo(
            executeQuery,
            dialect,
            'code_samples',
            'constrained_code'
          )
          expect(info.normalizedType).toBe('text')
        })

        await test.step('APP-TABLES-FIELD-TYPES-CODE-005: Stores and retrieves code as plain text', async () => {
          const sampleCode = 'function hello() {\n  console.log("Hello!");\n}'
          const result = await executeQuery(
            `INSERT INTO code_samples (basic_code) VALUES ('${sampleCode.replace(/'/g, "''")}') RETURNING basic_code`
          )
          expect(result.basic_code).toBe(sampleCode)
        })

        // LAST: this step asserts the boot is REFUSED, which leaves the test
        // without a running server. Nothing above can run after it.
        await test.step('APP-TABLES-FIELD-TYPES-CODE-002: Requires the language property in schema', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'scripts',
                    fields: [{ id: 1, name: 'source', type: 'code' }],
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/language/)
        })
      }
    )
  })
})
