/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

const API_SCHEMA = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'tags', type: 'array' as const, itemType: 'text' as const },
      ],
    },
  ],
}

/**
 * E2E Tests for Array Field
 *
 * Source: src/domain/models/app/table/field-types/array-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (8 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-ARRAY: Array Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-ARRAY-001: should create PostgreSQL TEXT array column',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [{ id: 1, name: 'tags', type: 'array', itemType: 'text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='articles' AND column_name='tags'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('tags')
      // THEN: assertion
      expect(columnInfo.data_type).toBe('ARRAY')

      // WHEN: querying the database
      const emptyArray = await executeQuery(
        'INSERT INTO articles (tags) VALUES (ARRAY[]::TEXT[]) RETURNING tags'
      )
      // THEN: assertion
      expect(emptyArray.tags).toEqual([])

      const multipleItems = await executeQuery(
        "INSERT INTO articles (tags) VALUES (ARRAY['javascript', 'react', 'typescript']) RETURNING tags"
      )
      // THEN: assertion
      expect(multipleItems.tags).toEqual(['javascript', 'react', 'typescript'])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ARRAY-002: should generate a real TEXT[] column, shown by PostgreSQL = ANY, && and array_length working on it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'keywords', type: 'array', itemType: 'text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      await executeQuery(
        "INSERT INTO posts (id, keywords) VALUES (1, ARRAY['nodejs', 'express']), (2, ARRAY['nodejs', 'fastify']), (3, ARRAY['python', 'flask'])"
      )

      // WHEN: querying the database
      const containsValue = await executeQuery(
        "SELECT COUNT(*) as count FROM posts WHERE 'nodejs' = ANY(keywords)"
      )
      // THEN: assertion
      expect(containsValue.count).toBe('2')

      const arrayOverlap = await executeQuery(
        "SELECT COUNT(*) as count FROM posts WHERE keywords && ARRAY['nodejs', 'python']"
      )
      // THEN: assertion
      expect(arrayOverlap.count).toBe('3')

      const arrayLength = await executeQuery(
        'SELECT array_length(keywords, 1) as len FROM posts WHERE id = 1'
      )
      // THEN: assertion
      expect(Number(arrayLength.len)).toBe(2)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ARRAY-003: should enforce maximum array size via CHECK constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'datasets',
            fields: [
              {
                id: 1,
                name: 'numbers',
                type: 'array',
                itemType: 'integer',
                maxItems: 10,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const maxItems = await executeQuery(
        'INSERT INTO datasets (numbers) VALUES (ARRAY[1,2,3,4,5,6,7,8,9,10]) RETURNING array_length(numbers, 1) as len'
      )
      // THEN: assertion
      expect(Number(maxItems.len)).toBe(10)

      // THEN: assertion
      await expect(
        executeQuery('INSERT INTO datasets (numbers) VALUES (ARRAY[1,2,3,4,5,6,7,8,9,10,11])')
      ).rejects.toThrow(/violates check constraint/)

      const emptyAllowed = await executeQuery(
        'INSERT INTO datasets (numbers) VALUES (ARRAY[]::INTEGER[]) RETURNING numbers'
      )
      // THEN: assertion
      expect(emptyAllowed.numbers).toEqual([])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ARRAY-004: should build no index over an array field a view sorts on',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: documents read by a "Reports" view that sorts them by their
      // categories, a read the engine indexes for any b-tree-comparable field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'documents',
            fields: [
              {
                id: 1,
                name: 'categories',
                type: 'array',
                itemType: 'text',
              },
            ],
            views: [
              {
                id: 'reports',
                name: 'Reports',
                sorts: [{ field: 'categories', direction: 'asc' }],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: listing the indexes over the categories
      const indexes = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE tablename = 'documents' AND indexdef LIKE '%(categories)%'"
      )
      // THEN: there is none: the engine derives only btree indexes, which
      // cannot serve this kind of field
      expect(indexes.rows).toEqual([])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ARRAY-005: should generate a real TEXT[] column, shown by PostgreSQL array_append, array_remove and index access working on it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'recipes',
            fields: [{ id: 1, name: 'ingredients', type: 'array', itemType: 'text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      await executeQuery(
        "INSERT INTO recipes (ingredients) VALUES (ARRAY['flour', 'sugar', 'eggs'])"
      )

      // WHEN: querying the database
      const arrayAppend = await executeQuery(
        "UPDATE recipes SET ingredients = array_append(ingredients, 'butter') WHERE id = 1 RETURNING ingredients"
      )
      // THEN: assertion
      expect(arrayAppend.ingredients).toEqual(['flour', 'sugar', 'eggs', 'butter'])

      const arrayRemove = await executeQuery(
        "UPDATE recipes SET ingredients = array_remove(ingredients, 'sugar') WHERE id = 1 RETURNING ingredients"
      )
      // THEN: assertion
      expect(arrayRemove.ingredients).toEqual(['flour', 'eggs', 'butter'])

      const arrayAccess = await executeQuery(
        'SELECT ingredients[1] as first_ingredient FROM recipes WHERE id = 1'
      )
      // THEN: assertion
      expect(arrayAccess.first_ingredient).toBe('flour')
    }
  )

  eachDialect('APP-TABLES-FIELD-TYPES-ARRAY-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-ARRAY-REGRESSION: user can complete full array-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
        test.setTimeout(60_000)

        if (dialect === 'postgres') {
          // Setup: Start server with array fields demonstrating all configurations
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'tags', type: 'array', itemType: 'text' },
                  { id: 2, name: 'keywords', type: 'array', itemType: 'text' },
                  { id: 3, name: 'numbers', type: 'array', itemType: 'integer', maxItems: 10 },
                  { id: 4, name: 'categories', type: 'array', itemType: 'text' },
                  { id: 5, name: 'ingredients', type: 'array', itemType: 'text' },
                ],
                views: [
                  {
                    id: 'reports',
                    name: 'Reports',
                    sorts: [{ field: 'categories', direction: 'asc' }],
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          })

          await test.step('APP-TABLES-FIELD-TYPES-ARRAY-001: Creates PostgreSQL TEXT array column', async () => {
            // WHEN: querying column info for array field
            const columnInfo = await executeQuery(
              "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='data' AND column_name='tags'"
            )
            // THEN: ARRAY column is created
            expect(columnInfo.column_name).toBe('tags')
            expect(columnInfo.data_type).toBe('ARRAY')

            // WHEN: inserting empty array
            const emptyArray = await executeQuery(
              'INSERT INTO data (tags) VALUES (ARRAY[]::TEXT[]) RETURNING tags'
            )
            // THEN: empty array is stored correctly
            expect(emptyArray.tags).toEqual([])

            // WHEN: inserting array with multiple items
            const multipleItems = await executeQuery(
              "INSERT INTO data (tags) VALUES (ARRAY['javascript', 'react', 'typescript']) RETURNING tags"
            )
            // THEN: array with items is stored correctly
            expect(multipleItems.tags).toEqual(['javascript', 'react', 'typescript'])
          })

          await test.step('APP-TABLES-FIELD-TYPES-ARRAY-002: Generates a real TEXT[] column, shown by = ANY, && and array_length working on it', async () => {
            // WHEN: inserting rows with keyword arrays
            await executeQuery(
              "INSERT INTO data (keywords) VALUES (ARRAY['nodejs', 'express']), (ARRAY['nodejs', 'fastify']), (ARRAY['python', 'flask'])"
            )

            // WHEN: checking array containment with ANY
            const containsValue = await executeQuery(
              "SELECT COUNT(*) as count FROM data WHERE 'nodejs' = ANY(keywords)"
            )
            // THEN: two rows contain 'nodejs'
            expect(containsValue.count).toBe('2')

            // WHEN: checking array overlap with &&
            const arrayOverlap = await executeQuery(
              "SELECT COUNT(*) as count FROM data WHERE keywords && ARRAY['nodejs', 'python']"
            )
            // THEN: three rows have overlap
            expect(arrayOverlap.count).toBe('3')

            // WHEN: checking array length
            const arrayLength = await executeQuery(
              'SELECT array_length(keywords, 1) as len FROM data WHERE keywords IS NOT NULL LIMIT 1'
            )
            // THEN: array length is returned
            expect(Number(arrayLength.len)).toBe(2)
          })

          await test.step('APP-TABLES-FIELD-TYPES-ARRAY-003: Enforces maximum array size via CHECK constraint', async () => {
            // WHEN: inserting array at maximum allowed size
            const maxItems = await executeQuery(
              'INSERT INTO data (numbers) VALUES (ARRAY[1,2,3,4,5,6,7,8,9,10]) RETURNING array_length(numbers, 1) as len'
            )
            // THEN: array at max size is stored
            expect(Number(maxItems.len)).toBe(10)

            // WHEN: attempting to insert array exceeding max size
            // THEN: CHECK constraint rejects insertion
            await expect(
              executeQuery('INSERT INTO data (numbers) VALUES (ARRAY[1,2,3,4,5,6,7,8,9,10,11])')
            ).rejects.toThrow(/violates check constraint/)

            // WHEN: inserting empty array
            const emptyAllowed = await executeQuery(
              'INSERT INTO data (numbers) VALUES (ARRAY[]::INTEGER[]) RETURNING numbers'
            )
            // THEN: empty array is allowed
            expect(emptyAllowed.numbers).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-TYPES-ARRAY-004: An array field a view sorts on gets no index', async () => {
            const indexes = await executeQuery(
              "SELECT indexname FROM pg_indexes WHERE tablename = 'data' AND indexdef LIKE '%(categories)%'"
            )
            expect(indexes.rows).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-TYPES-ARRAY-005: Generates a real TEXT[] column, shown by array_append, array_remove and index access working on it', async () => {
            // WHEN: inserting initial array
            await executeQuery(
              "INSERT INTO data (ingredients) VALUES (ARRAY['flour', 'sugar', 'eggs'])"
            )

            // WHEN: appending element with array_append
            const arrayAppend = await executeQuery(
              "UPDATE data SET ingredients = array_append(ingredients, 'butter') WHERE ingredients IS NOT NULL RETURNING ingredients"
            )
            // THEN: element is appended
            expect(arrayAppend.ingredients).toEqual(['flour', 'sugar', 'eggs', 'butter'])

            // WHEN: removing element with array_remove
            const arrayRemove = await executeQuery(
              "UPDATE data SET ingredients = array_remove(ingredients, 'sugar') WHERE ingredients IS NOT NULL RETURNING ingredients"
            )
            // THEN: element is removed
            expect(arrayRemove.ingredients).toEqual(['flour', 'eggs', 'butter'])

            // WHEN: accessing element by index
            const arrayAccess = await executeQuery(
              'SELECT ingredients[1] as first_ingredient FROM data WHERE ingredients IS NOT NULL LIMIT 1'
            )
            // THEN: first element is returned
            expect(arrayAccess.first_ingredient).toBe('flour')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-ARRAY-ITEM-TYPE-REGRESSION ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-FIELD-TYPES-ARRAY-ITEM-TYPE-REGRESSION: an array field resolves its element type before reaching DDL — APP-TABLES-FIELD-TYPES-ARRAY-007: an unknown itemType is refused', async () => {
            const error = await startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'products',
                    fields: [
                      { id: 1, name: 'name', type: 'single-line-text', required: true },
                      { id: 2, name: 'tags', type: 'array', itemType: 'notatype' },
                    ],
                    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: 'postgres' }
            ).then(
              () => undefined,
              (caught: unknown) => caught
            )

            expect(error).toBeDefined()
            const message = error instanceof Error ? error.message : String(error)
            expect(message).toMatch(/itemType|element type/i)
            expect(message).not.toMatch(/SchemaInitializationError|does not exist/i)
          })

          await test.step('APP-TABLES-FIELD-TYPES-ARRAY-006: the documented alias boots and round-trips', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'products',
                    fields: [
                      { id: 1, name: 'name', type: 'single-line-text', required: true },
                      { id: 2, name: 'tags', type: 'array', itemType: 'string' },
                      // Control: the canonical spelling must keep working.
                      { id: 3, name: 'codes', type: 'array', itemType: 'text' },
                    ],
                    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                  },
                ],
              },
              { databaseEngine: 'postgres' }
            )

            const inserted = await executeQuery(
              "INSERT INTO products (name, tags, codes) VALUES ('Anvil', ARRAY['clearance'], ARRAY['A1']) RETURNING tags, codes"
            )
            expect(inserted.tags).toEqual(['clearance'])
            expect(inserted.codes).toEqual(['A1'])
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-ARRAY-API-REGRESSION ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-ARRAY-API-REGRESSION: an array field survives a create/read/update round trip through the API', async () => {
            await startServerWithSchema(API_SCHEMA, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
          })

          await test.step('APP-TABLES-FIELD-TYPES-ARRAY-008: create, read and update all return an array, never a JSON string', async () => {
            const created = await request.post('/api/tables/products/records', {
              data: { name: 'Anvil', tags: ['clearance'] },
            })
            expect(created.status()).toBe(201)
            const createdBody = await created.json()
            // Assert the TYPE as well as the value: a bare toEqual against the
            // string '["clearance"]' would read as a value mismatch.
            expect(Array.isArray(createdBody.fields.tags)).toBe(true)
            expect(createdBody.fields.tags).toEqual(['clearance'])
            const recordId = String(createdBody.id)

            // The create response could be echoing the request, so read it back.
            const list = await request.get('/api/tables/products/records')
            expect(list.status()).toBe(200)
            const stored = (await list.json()).records.find(
              (r: { id: unknown }) => String(r.id) === recordId
            )
            expect(Array.isArray(stored.fields.tags)).toBe(true)
            expect(stored.fields.tags).toEqual(['clearance'])

            const updated = await request.patch(`/api/tables/products/records/${recordId}`, {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { tags: ['clearance', 'seasonal'] } },
            })
            expect(updated.status()).toBe(200)
            expect((await updated.json()).fields.tags).toEqual(['clearance', 'seasonal'])

            // The arm a truthiness-based parse would drop.
            const emptied = await request.patch(`/api/tables/products/records/${recordId}`, {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { tags: [] } },
            })
            expect(emptied.status()).toBe(200)
            expect((await emptied.json()).fields.tags).toEqual([])
          })
        }
      }
    )
  })

  // ==========================================================================
  // `itemType` must name a real SQL element type
  //
  // The friendly spellings an author reasonably writes (`string`, which the schema's own example
  // carries) map onto real element types, and anything outside the closed set is refused when the
  // config is read, instead of reaching the DDL.
  // PostgreSQL only, on purpose: SQLite stores every `[]` type as `TEXT` and never examines the
  // type name, so a SQLite arm would pass while proving nothing.
  // 006 pins the alias half, 007 the rejection half.
  // ==========================================================================

  test(
    'APP-TABLES-FIELD-TYPES-ARRAY-006: should accept the documented itemType alias and emit a usable text array column',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A table declaring the array field exactly as this schema's own
      // example documents it — `itemType: 'string'`
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'tags', type: 'array', itemType: 'string' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { databaseEngine: 'postgres' }
      )

      // WHEN: A row is written and read back through the array column
      const inserted = await executeQuery(
        "INSERT INTO products (name, tags) VALUES ('Anvil', ARRAY['clearance', 'heavy']) RETURNING tags"
      )

      // THEN: The app booted, and the column behaves as a text array
      expect(inserted.tags).toEqual(['clearance', 'heavy'])

      const columnType = await executeQuery(
        "SELECT data_type FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'tags'"
      )
      expect(columnType.data_type).toBe('ARRAY')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ARRAY-007: should refuse an itemType that names no SQL element type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An array field whose itemType is not a type at all
      //
      // "It threw" alone proves nothing here, nor does the type name in the message: a startup DDL
      // failure carries both. The second expectation separates a CONFIG refusal from it.
      // WHEN: The app boots
      const error = await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'tags', type: 'array', itemType: 'notatype' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { databaseEngine: 'postgres' }
      ).then(
        () => undefined,
        (caught: unknown) => caught
      )

      // THEN: It was refused...
      expect(error).toBeDefined()
      const message = error instanceof Error ? error.message : String(error)
      expect(message).toMatch(/itemType|element type/i)

      // ...as a CONFIG error naming the option, not as the database choking on
      // DDL that should never have been generated.
      expect(message).not.toMatch(/SchemaInitializationError|does not exist/i)
    }
  )

  // ==========================================================================
  // An `array` field is an ARRAY through the API, on both engines
  //
  // Everything above drives the database with raw PostgreSQL SQL; this block goes through the
  // records API. On PostgreSQL an `array` column is a real `TEXT[]` and the driver hands back a JS
  // array. SQLite has no array type, so the column is `TEXT` holding the JSON document `'["a"]'`,
  // which the record transformer parses, as it does for `multi-select` and `json`.
  // Dialect-parameterized because the two arms guard opposite mistakes: an unparsed document on
  // SQLite, and a parse applied to an already-native array on PostgreSQL.
  // ==========================================================================
  eachDialect('An array field round-trips as an array through the API', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-ARRAY-008: should return an array — not a JSON string — from create, read and update',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A products table with an `array` column
        await startServerWithSchema(API_SCHEMA, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: A record is created with a ONE-element array. One element is the
        // deliberate choice: it is the length at which a JSON string and an
        // array are most easily confused downstream.
        const created = await request.post('/api/tables/products/records', {
          data: { name: 'Anvil', tags: ['clearance'] },
        })

        // THEN: the response carries a real array. `toEqual` is not enough on
        // its own here — assert the TYPE too, because a bare `toEqual` against a
        // string would fail for the right reason but read as a value mismatch.
        expect(created.status()).toBe(201)
        const createdBody = await created.json()
        expect(Array.isArray(createdBody.fields.tags)).toBe(true)
        expect(createdBody.fields.tags).toEqual(['clearance'])
        const recordId = String(createdBody.id)

        // AND: so does the list read — the create response could be echoing the
        // request rather than reporting what was stored.
        const list = await request.get('/api/tables/products/records')
        expect(list.status()).toBe(200)
        const stored = (await list.json()).records.find(
          (r: { id: unknown }) => String(r.id) === recordId
        )
        expect(Array.isArray(stored.fields.tags)).toBe(true)
        expect(stored.fields.tags).toEqual(['clearance'])

        // AND: so does an update, with more than one element.
        const updated = await request.patch(`/api/tables/products/records/${recordId}`, {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { tags: ['clearance', 'seasonal'] } },
        })
        expect(updated.status()).toBe(200)
        const updatedBody = await updated.json()
        expect(Array.isArray(updatedBody.fields.tags)).toBe(true)
        expect(updatedBody.fields.tags).toEqual(['clearance', 'seasonal'])

        // AND: an EMPTY array stays an empty array rather than becoming null or
        // the string '[]' — the arm a truthiness-based parse would drop.
        const emptied = await request.patch(`/api/tables/products/records/${recordId}`, {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { tags: [] } },
        })
        expect(emptied.status()).toBe(200)
        expect((await emptied.json()).fields.tags).toEqual([])
      }
    )
  })
})
