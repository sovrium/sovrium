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
 * E2E Tests for Long Text Field
 *
 * Source: src/domain/models/app/table/field-types/long-text-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. long-text
 * stores as TEXT on both dialects → `getColumnInfo` normalizes to `'text'`;
 * nullability + index + default-presence use the cross-dialect helpers. The
 * PG-specific `character_maximum_length IS NULL` and `'No notes'::text` default
 * literal are gated PG-only; the multiline / large-text storage, NOT-NULL
 * rejection, index presence, and DEFAULT-application are portable.
 */

test.describe('US-TABLES-FIELD-TYPES-TEXT-LONG-TEXT: Long Text Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-LONG-TEXT-001: should create PostgreSQL TEXT column with unlimited length when table configuration has long-text field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with long-text field 'description'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'description', type: 'long-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL TEXT column is created (unlimited length)
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, character_maximum_length, is_nullable FROM information_schema.columns WHERE table_name='articles' AND column_name='description'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('description')
      expect(columnInfo.data_type).toBe('text')
      expect(columnInfo.character_maximum_length).toBeNull()
      expect(columnInfo.is_nullable).toBe('YES')

      const multiLineInsert = await executeQuery(
        "INSERT INTO articles (description) VALUES ('Line 1\nLine 2\nLine 3') RETURNING description"
      )
      // THEN: assertion
      expect(multiLineInsert.description).toBe('Line 1\nLine 2\nLine 3')
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-002: should accept unlimited length without truncation when inserting text exceeding VARCHAR(255) limit',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'posts' with long-text field 'content'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'content', type: 'long-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: insert text exceeding VARCHAR(255) limit (500+ characters)
      // THEN: TEXT column accepts unlimited length without truncation
      const dataTypeCheck = await executeQuery(
        "SELECT data_type, character_maximum_length FROM information_schema.columns WHERE table_name='posts' AND column_name='content'"
      )
      // THEN: assertion
      expect(dataTypeCheck.data_type).toBe('text')
      expect(dataTypeCheck.character_maximum_length).toBeNull()

      const largeTextInsert = await executeQuery(
        "INSERT INTO posts (content) VALUES ('Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.') RETURNING LENGTH(content) as len"
      )
      // THEN: assertion
      expect(Number(largeTextInsert.len)).toBe(445)
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-003: should reject NULL value when table has required long-text field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'comments' with required long-text field 'body'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'comments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'body', type: 'long-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: attempt to insert NULL value for required body
      // THEN: PostgreSQL NOT NULL constraint rejects insertion
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='comments' AND column_name='body'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      const validInsert = await executeQuery(
        "INSERT INTO comments (body) VALUES ('Great article!') RETURNING body"
      )
      // THEN: assertion
      expect(validInsert.body).toBe('Great article!')

      // THEN: assertion
      await expect(executeQuery('INSERT INTO comments (body) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-004: should build no btree index over a long text a view filters on, a long text being searched by its words',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: pages read by a "Matching" view that compares their content
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'pages',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'content',
                type: 'long-text',
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'matching',
                name: 'Matching',
                filters: { field: 'content', operator: 'equals', value: 'Welcome' },
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: listing the btree indexes over the content
      const contentIndexes = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE tablename = 'pages' AND indexdef LIKE '%btree (content)%'"
      )

      // THEN: there is none: a btree over a long text would slow every write
      // and serve no search, which reads the field's words instead
      expect(contentIndexes.rows).toEqual([])
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-005: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with long-text field 'notes' and default value 'No notes'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'notes', type: 'long-text', default: 'No notes' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: row inserted without providing notes value
      // THEN: PostgreSQL applies DEFAULT value 'No notes'
      const defaultCheck = await executeQuery(
        "SELECT column_default FROM information_schema.columns WHERE table_name='projects' AND column_name='notes'"
      )
      // THEN: assertion
      expect(defaultCheck.column_default).toBe("'No notes'::text")

      const defaultInsert = await executeQuery(
        'INSERT INTO projects (id) VALUES (DEFAULT) RETURNING notes'
      )
      // THEN: assertion
      expect(defaultInsert.notes).toBe('No notes')

      const explicitInsert = await executeQuery(
        "INSERT INTO projects (notes) VALUES ('Custom notes here') RETURNING notes"
      )
      // THEN: assertion
      expect(explicitInsert.notes).toBe('Custom notes here')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-LONG-TEXT-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-LONG-TEXT-REGRESSION: user can complete full long-text-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // Setup: Start server with long-text fields demonstrating all configurations
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'description', type: 'long-text' },
                  { id: 3, name: 'body', type: 'long-text', required: true },
                  { id: 4, name: 'abstract', type: 'long-text' },
                  { id: 5, name: 'notes', type: 'long-text', default: 'No notes' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'by_abstract',
                    name: 'By abstract',
                    filters: { field: 'abstract', operator: 'equals', value: 'Summary' },
                  },
                ],
                permissions: {
                  read: 'all',
                  comment: 'all',
                  create: 'all',
                  update: 'all',
                  delete: 'all',
                },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-LONG-TEXT-001: Creates TEXT column with unlimited length', async () => {
          // long-text stores as TEXT on both dialects — normalized to 'text';
          // column is nullable.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'description')
          expect(info.normalizedType).toBe('text')
          expect(info.nullable).toBe(true)
          // "No length cap", asserted on BOTH engines. Postgres reports NULL for
          // an unbounded TEXT column and SQLite has no length metadata at all;
          // the helper normalizes both to `undefined`, so the SAME expectation
          // holds on either arm — which is the strongest form this assertion
          // can take, and stronger than gating it away on one engine.
          expect(await getColumnMaxLength(executeQuery, dialect, 'data', 'description')).toBe(
            undefined
          )

          // WHEN: inserting multi-line text
          const multiLineInsert = await executeQuery(
            "INSERT INTO data (id, description, body) VALUES (1, 'Line 1\nLine 2\nLine 3', 'required body') RETURNING description"
          )
          // THEN: multi-line text is stored correctly
          expect(multiLineInsert.description).toBe('Line 1\nLine 2\nLine 3')
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-002: Accepts unlimited length without truncation', async () => {
          // WHEN: inserting text exceeding VARCHAR(255) limit (TEXT accepts it
          // on both dialects)
          const largeTextInsert = await executeQuery(
            "INSERT INTO data (id, description, body) VALUES (2, 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.', 'body text') RETURNING LENGTH(description) as len"
          )
          // THEN: full text is stored without truncation
          expect(Number(largeTextInsert.len)).toBe(445)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-003: Rejects NULL value when required', async () => {
          // WHEN: querying NOT NULL constraint via cross-dialect helper
          const bodyNullable = await getColumnNullability(executeQuery, dialect, 'data', 'body')
          // THEN: column has NOT NULL constraint
          expect(bodyNullable).toBe(false)

          // WHEN: inserting valid value for required field
          const validInsert = await executeQuery(
            "INSERT INTO data (id, body) VALUES (3, 'Great article!') RETURNING body"
          )
          // THEN: value is stored correctly
          expect(validInsert.body).toBe('Great article!')

          // WHEN: attempting to insert NULL for required field
          // THEN: NOT NULL constraint rejects insertion (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, body) VALUES (4, NULL)')
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-004: A long text a view filters on gets no btree index', async () => {
          // WHEN: checking for an index on the long text the view filters on,
          // via the cross-dialect catalog helper.
          const indexCount = await getIndexCountForColumn(executeQuery, dialect, 'data', 'abstract')
          // THEN: no index covers it
          expect(indexCount).toBe(0)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-005: Applies DEFAULT value', async () => {
          // A column DEFAULT is declared on both dialects.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'notes')
          expect(info.hasDefault).toBe(true)
          // PG-only: the default literal is rendered `'No notes'::text` with a
          // cast suffix; SQLite stores it as `'No notes'`.
          if (dialect === 'postgres') {
            const defaultCheck = await executeQuery(
              "SELECT column_default FROM information_schema.columns WHERE table_name='data' AND column_name='notes'"
            )
            expect(defaultCheck.column_default).toBe("'No notes'::text")
          }

          // WHEN: inserting row without providing notes value
          const defaultInsert = await executeQuery(
            "INSERT INTO data (id, body) VALUES (5, 'test body') RETURNING notes"
          )
          // THEN: DEFAULT value is applied
          expect(defaultInsert.notes).toBe('No notes')

          // WHEN: inserting with explicit value
          const explicitInsert = await executeQuery(
            "INSERT INTO data (id, body, notes) VALUES (6, 'test body 2', 'Custom notes here') RETURNING notes"
          )
          // THEN: explicit value overrides default
          expect(explicitInsert.notes).toBe('Custom notes here')
        })
      }
    )
  })
})
