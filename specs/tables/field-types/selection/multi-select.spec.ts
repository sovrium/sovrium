/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Multi Select Field
 *
 * Source: src/domain/models/app/table/field-types/multi-select-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * ## Option-membership enforcement is a WRITE-PATH rule, not only a CHECK
 *
 * Specs 001-009 exercise the column through raw SQL and therefore only ever see
 * the PostgreSQL `CHECK (col <@ ARRAY[...]::text[])` that
 * `generateMultiSelectConstraints` emits. That constraint is DROPPED on SQLite
 * (`sql-check-constraints.ts` returns `[]` early — SQLite prohibits subqueries
 * inside CHECK, and no subquery-free idiom expresses "every element of a JSON
 * array is in a fixed allowlist"). There the application layer enforces the rule on every write.
 *
 * Specs 010-013 below therefore drive the RECORDS API rather than raw SQL, which is the seam where
 * both dialects can be held to the same contract.
 */

/** The titles a filter on the topic, and the view on it, list. */
const expectKeptTopicsRead = async (request: APIRequestContext): Promise<void> => {
  const titlesAt = async (path: string): Promise<readonly string[]> => {
    const response = await request.get(`/api/tables/filed_articles/${path}`)
    expect(response.status(), path).toBe(200)
    const { records } = (await response.json()) as {
      readonly records: ReadonlyArray<{ readonly fields: { readonly title: string } }>
    }
    return records.map((record) => record.fields.title).toSorted()
  }
  const filtered = (operator: string) =>
    titlesAt(
      `records?filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'topic', operator, value: 'tech' }] }))}`
    )
  expect(await filtered('equals')).toEqual(['Chip shortage ends', 'New compiler'])
  expect(await filtered('notEquals')).toEqual(['Local elections'])
  expect(await titlesAt('records?view=on_tech')).toEqual(['Chip shortage ends', 'New compiler'])
}

test.describe('US-TABLES-FIELD-TYPES-SELECTION-MULTI-SELECT: Multi Select Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-001: should create PostgreSQL TEXT ARRAY column for multi select storage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'tags',
                type: 'multi-select',
                options: ['new', 'sale', 'featured', 'limited'],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='products' AND column_name='tags'"
      )
      // THEN: assertion
      expect(columnInfo.data_type).toMatch(/ARRAY|array/)
      // THEN: assertion
      expect(columnInfo.is_nullable).toBe('YES')

      // WHEN: executing query
      const validInsert = await executeQuery(
        "INSERT INTO products (tags) VALUES (ARRAY['new', 'sale']) RETURNING tags"
      )
      // THEN: assertion
      expect(validInsert.tags).toContain('new')
      // THEN: assertion
      expect(validInsert.tags).toContain('sale')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-002: should allow storing multiple values from predefined options',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'categories',
                type: 'multi-select',
                options: ['tech', 'business', 'health', 'sports'],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // GIVEN: table configuration
      await executeQuery([
        "INSERT INTO articles (categories) VALUES (ARRAY['tech', 'business']), (ARRAY['health']), (ARRAY['tech', 'sports', 'business'])",
      ])

      // WHEN: executing query
      const results = await executeQuery('SELECT categories FROM articles ORDER BY id')
      // THEN: assertion
      expect(results.rows).toHaveLength(3)
      // THEN: assertion
      expect(results.rows[0].categories).toHaveLength(2)
      // THEN: assertion
      expect(results.rows[2].categories).toHaveLength(3)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-003: should reject NULL value when multi-select field is required',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'skills',
                type: 'multi-select',
                options: ['python', 'javascript', 'rust'],
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='projects' AND column_name='skills'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // WHEN: executing query
      await expect(executeQuery('INSERT INTO projects (skills) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'roles',
                type: 'multi-select',
                options: ['user', 'admin', 'moderator'],
                default: ['user'],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const defaultInsert = await executeQuery(
        'INSERT INTO users (id) VALUES (DEFAULT) RETURNING roles'
      )
      // THEN: assertion
      expect(defaultInsert.roles).toContain('user')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-005: should build no index over a multi-select field a view sorts on, a btree serving no tag lookup',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'tags',
                type: 'multi-select',
                options: ['tag1', 'tag2', 'tag3'],
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            views: [
              {
                id: 'tagged',
                name: 'Tagged tag1',
                sorts: [{ field: 'tags', direction: 'asc' }],
              },
            ],
          },
        ],
      })

      // WHEN: listing the indexes over the tags
      const tagIndexes = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE tablename = 'posts' AND indexdef LIKE '%(tags)%'"
      )
      // THEN: there is none
      expect(tagIndexes.rows).toEqual([])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-006: should reject multi-select with empty options array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Multi-select field with empty options array
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'tags',
                  type: 'multi-select',
                  options: [], // Empty options!
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/options.*empty|at least one option.*required/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-007: should reject multi-select with duplicate option values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Multi-select field with duplicate option values
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'categories',
                  type: 'multi-select',
                  options: ['tech', 'health', 'tech'], // Duplicate 'tech'!
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*option|options.*unique/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-008: should reject multi-select when maxSelections exceeds options length',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Multi-select field with maxSelections > options.length
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'items',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'tags',
                  type: 'multi-select',
                  options: ['tag1', 'tag2'], // Only 2 options
                  maxSelections: 5, // Can't select 5 when only 2 exist!
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/maxSelections.*exceeds.*options|maxSelections.*too large/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-009: should accept { value, label } object options and enforce the member CHECK on the option VALUE',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a multi-select column declared with the { value, label } object
      // form (label may be a $t: key), mixed with a bare-string option.
      //
      // The member CHECK `tags <@ ARRAY[...]::text[]` is built on the option VALUE, as the
      // single-select one is.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'tags',
                type: 'multi-select',
                options: [
                  { value: 'tech', label: '$t:tagTech' },
                  { value: 'news', label: '$t:tagNews' },
                  'tutorial',
                ],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: a row is inserted with selected option VALUES (mixing object-backed
      // and bare-string members)
      const stored = await executeQuery(
        "INSERT INTO articles (id, tags) VALUES (1, ARRAY['tech', 'tutorial']) RETURNING tags"
      )
      // THEN: the values are stored (the member CHECK admits the option values)
      expect(stored.tags).toContain('tech')
      expect(stored.tags).toContain('tutorial')

      // AND: the member CHECK is built on the option VALUE — a display label is
      // NOT a valid member, and an unknown value is rejected (PG enforces the
      // array-containment CHECK; SQLite delegates to application-layer validation).
      await expect(
        executeQuery("INSERT INTO articles (id, tags) VALUES (2, ARRAY['News'])")
      ).rejects.toThrow(/violates check constraint/i)
      await expect(
        executeQuery("INSERT INTO articles (id, tags) VALUES (3, ARRAY['nonexistent'])")
      ).rejects.toThrow(/violates check constraint/i)
    }
  )

  // ==========================================================================
  // Write-path option enforcement (010-013)
  //
  // Shared table shape for the four records-API specs below: one `multi-select`
  // column declaring three options and capping selections at two.
  // ==========================================================================

  const writePathSchema: AppEncoded = {
    name: 'multi-select-write-path',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'articles',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'tags',
            type: 'multi-select',
            options: ['tech', 'news', 'tutorial'],
            maxSelections: 2,
          },
        ],
      },
    ],
  }

  /** Articles filed under one topic, a single-select or, once `several`, a multi-select. */
  const topicsApp = (several: boolean): AppEncoded => ({
    name: 'newsroom',
    tables: [
      {
        id: 31,
        name: 'filed_articles',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          several
            ? { id: 2, name: 'topic', type: 'multi-select', options: ['tech', 'news'] }
            : { id: 2, name: 'topic', type: 'single-select', options: ['tech', 'news'] },
        ],
        permissions: { read: 'all' },
        ...(several
          ? {
              views: [
                {
                  id: 'on_tech',
                  name: 'On tech',
                  fields: ['title', 'topic'],
                  filters: { field: 'topic', operator: 'equals', value: 'tech' },
                  permissions: { public: true },
                },
              ],
            }
          : {}),
      },
    ],
  })

  const FILED_ARTICLES = `INSERT INTO filed_articles (title, topic) VALUES
     ('Chip shortage ends', 'tech'), ('Local elections', 'news'), ('Unfiled piece', NULL)`

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-023: on SQLite, a single-select that becomes a multi-select keeps each record’s choice, read by filters and views as its one value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: articles each filed under one topic, or none
      await startServerWithSchema(topicsApp(false), { databaseEngine: 'sqlite' })
      await executeQuery(FILED_ARTICLES)

      // WHEN: the field becomes a multi-select, and an article is filed the new way
      await startServerWithSchema(topicsApp(true), { databaseEngine: 'sqlite' })
      await executeQuery(
        `INSERT INTO filed_articles (title, topic) VALUES ('New compiler', '["news","tech"]')`
      )

      // THEN: a filter and a view on the topic list the article filed before
      // the change beside the one filed after it, and the unfiled one in none
      await expectKeptTopicsRead(request)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-010: should reject a SQLite record create with 422 when a multi-select value is not a declared option',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a SQLite-backed app whose `tags` column declares three options.
      //
      // SQLite carries NO member CHECK (a subquery-free one for JSON array membership does not
      // exist), so the shared write-path rule refuses the value, beside the `email`/`url` one, on
      // both engines. 422 is the status this codebase assigns to API-layer value pre-validation
      // (`FieldFormatError` -> `VALIDATION_ERROR_ENVELOPES` in
      // presentation/api/middleware/validation.ts, whose own comment scopes the "constraint
      // violation -> 400" row to DATABASE failures, a different seam). It is the status
      // `email`/`url` violations return.
      await startServerWithSchema(writePathSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedUser()

      // WHEN: a record is created selecting a value absent from `options`
      const response = await request.post('/api/tables/articles/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Quarterly report', tags: ['nonexistent'] } },
      })

      // THEN: the write is refused with the field-scoped 422 envelope
      expect(response.status()).toBe(422)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('tags')
      expect(body.message).toContain('tags')
      expect(body.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'tags' })])
      )

      // AND: no row was persisted — the absence of the row is the point, not
      // merely the presence of an error
      const list = await request.get('/api/tables/articles/records')
      expect(list.status()).toBe(200)
      expect((await list.json()).records).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-011: should reject a SQLite record update with 422 when a multi-select value is not a declared option',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a SQLite-backed app holding one article tagged with declared
      // option values.
      //
      // `PATCH` does not traverse the create path's validation chain: it runs the same rule through
      // its own (`validateUpdateFieldFormats`).
      await startServerWithSchema(writePathSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedUser()

      const created = await request.post('/api/tables/articles/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Quarterly report', tags: ['tech'] } },
      })
      expect(created.status()).toBe(201)
      // Capture the id rather than hardcoding it: a rejected INSERT advances the
      // Postgres identity sequence but not the SQLite rowid counter, so the same
      // workflow yields different ids per engine.
      const recordId = String((await created.json()).id)

      // WHEN: the record is updated to select a value absent from `options`
      const response = await request.patch(`/api/tables/articles/records/${recordId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { tags: ['bogus'] } },
      })

      // THEN: the update is refused with the same field-scoped 422 envelope the
      // create path returns — one resource, one contract, regardless of verb
      expect(response.status()).toBe(422)
      const body = await response.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('tags')
      expect(body.message).toContain('tags')

      // AND: the stored value is untouched — the refusal rolled nothing forward.
      // Re-read through the LIST endpoint rather than get-by-id, so this spec depends on one read
      // path only.
      const list = await request.get('/api/tables/articles/records')
      expect(list.status()).toBe(200)
      const stored = (await list.json()).records.find(
        (r: { id: unknown }) => String(r.id) === recordId
      )
      expect(stored.fields.tags).toEqual(['tech'])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-012: should accept with 201 a SQLite record create whose multi-select values are all declared options',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a SQLite-backed app whose `tags` column declares three options.
      //
      // This is the guard against an over-broad membership rule. One that rejected legitimate
      // selections — by comparing against option LABELS, by mishandling the object option form, by
      // treating a JSON-encoded SQLite value as opaque text, or by refusing an absent/empty column
      // on a partial write — would pass 010/011 and fail here.
      await startServerWithSchema(writePathSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedUser()

      // WHEN: a record is created selecting two declared option values
      const response = await request.post('/api/tables/articles/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Release notes', tags: ['tech', 'news'] } },
      })

      // THEN: the write succeeds and both values round-trip as an array
      expect(response.status()).toBe(201)
      expect((await response.json()).fields.tags).toEqual(['tech', 'news'])

      // AND: a record omitting the optional multi-select column entirely is
      // still accepted — the rule inspects only columns the payload SUPPLIES
      const omitted = await request.post('/api/tables/articles/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Untagged draft' } },
      })
      expect(omitted.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTI-SELECT-013: should reject a record create with 400 when a multi-select selects more values than maxSelections allows',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an app whose `tags` column declares three options and caps
      // selections at two.
      //
      // The emitted Postgres CHECK tests membership (`<@`) and never cardinality, so the write path
      // itself holds the cap, on every engine. 400 (not 422) matches the closest precedent:
      // `maxFiles` on a `multiple-attachments` column is the same rule — a cardinality cap on an
      // array-valued field — and it rejects through `FieldValidationError` ("Too many files for
      // field 'x'. max files allowed: N") in application/use-cases/tables/field-rules.ts, which the
      // envelope map renders as 400. Membership (010/011) is a value-shape rule and follows the 422
      // `email`/`url` precedent instead; cardinality is a declared constraint and follows the 400
      // one.
      await startServerWithSchema(writePathSchema)
      await createAuthenticatedUser()

      // WHEN: a record is created selecting three values against a cap of two
      const response = await request.post('/api/tables/articles/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Overtagged post', tags: ['tech', 'news', 'tutorial'] } },
      })

      // THEN: the write is refused with the field-scoped 400 envelope
      expect(response.status()).toBe(400)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('tags')
      expect(body.message).toContain('tags')

      // AND: no row was persisted
      const list = await request.get('/api/tables/articles/records')
      expect((await list.json()).records).toHaveLength(0)

      // AND: a selection AT the cap is still accepted — the boundary is
      // inclusive, so the guard cannot be satisfied by refusing everything
      const atCap = await request.post('/api/tables/articles/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Two tags', tags: ['tech', 'news'] } },
      })
      expect(atCap.status()).toBe(201)
    }
  )

  eachDialect('APP-TABLES-FIELD-TYPES-MULTI-SELECT-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-MULTI-SELECT-REGRESSION: user can complete full multi-select-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
        test.setTimeout(60_000)

        if (dialect === 'postgres') {
          // Setup: Start server with multi-select fields demonstrating all configurations
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  {
                    id: 1,
                    name: 'tags',
                    type: 'multi-select',
                    options: ['new', 'sale', 'featured', 'limited'],
                  },
                  {
                    id: 2,
                    name: 'categories',
                    type: 'multi-select',
                    options: ['tech', 'business', 'health', 'sports'],
                  },
                  {
                    id: 3,
                    name: 'skills',
                    type: 'multi-select',
                    options: ['python', 'javascript', 'rust'],
                    required: true,
                  },
                  {
                    id: 4,
                    name: 'roles',
                    type: 'multi-select',
                    options: ['user', 'admin', 'moderator'],
                    default: ['user'],
                  },
                  {
                    id: 5,
                    name: 'indexed_tags',
                    type: 'multi-select',
                    options: ['tag1', 'tag2', 'tag3'],
                    required: true,
                  },
                  {
                    // APP-TABLES-FIELD-TYPES-MULTI-SELECT-009: object-form options
                    // (label may be a $t: key) mixed with a bare string. The member
                    // CHECK must be built on the option VALUE, not the display label.
                    id: 6,
                    name: 'object_tags',
                    type: 'multi-select',
                    options: [
                      { value: 'tech', label: '$t:tagTech' },
                      { value: 'news', label: '$t:tagNews' },
                      'tutorial',
                    ],
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-001: Creates PostgreSQL TEXT ARRAY column', async () => {
            // WHEN: querying column info for multi-select field
            const columnInfo = await executeQuery(
              "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='tags'"
            )
            // THEN: TEXT ARRAY column is created and is nullable
            expect(columnInfo.data_type).toMatch(/ARRAY|array/)
            expect(columnInfo.is_nullable).toBe('YES')

            // WHEN: inserting multiple values
            const validInsert = await executeQuery(
              "INSERT INTO data (tags, skills, indexed_tags) VALUES (ARRAY['new', 'sale'], ARRAY['python'], ARRAY['tag1']) RETURNING tags"
            )
            // THEN: array values are stored correctly
            expect(validInsert.tags).toContain('new')
            expect(validInsert.tags).toContain('sale')
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-002: Stores multiple values from predefined options', async () => {
            // WHEN: inserting rows with varying numbers of selected options
            await executeQuery([
              "INSERT INTO data (categories, skills, indexed_tags) VALUES (ARRAY['tech', 'business'], ARRAY['python'], ARRAY['tag1']), (ARRAY['health'], ARRAY['javascript'], ARRAY['tag2']), (ARRAY['tech', 'sports', 'business'], ARRAY['rust'], ARRAY['tag3'])",
            ])
            // WHEN: querying the inserted rows
            const results = await executeQuery(
              'SELECT categories FROM data WHERE categories IS NOT NULL ORDER BY id'
            )
            // THEN: multiple values are stored per row
            expect(results.rows).toHaveLength(3)
            expect(results.rows[0].categories).toHaveLength(2)
            expect(results.rows[2].categories).toHaveLength(3)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-003: Rejects NULL when required', async () => {
            // WHEN: checking NOT NULL constraint on required field
            const notNullCheck = await executeQuery(
              "SELECT is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='skills'"
            )
            // THEN: column has NOT NULL constraint
            expect(notNullCheck.is_nullable).toBe('NO')

            // WHEN: attempting to insert NULL into required field
            // THEN: constraint violation error is thrown
            await expect(
              executeQuery(
                "INSERT INTO data (tags, skills, indexed_tags) VALUES (ARRAY['new'], NULL, ARRAY['tag1'])"
              )
            ).rejects.toThrow(/violates not-null constraint/)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-004: Applies DEFAULT value', async () => {
            // WHEN: inserting row without providing optional field with default
            const defaultInsert = await executeQuery(
              "INSERT INTO data (skills, indexed_tags) VALUES (ARRAY['python'], ARRAY['tag1']) RETURNING roles"
            )
            // THEN: default value is applied
            expect(defaultInsert.roles).toContain('user')
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-005: A multi-select field gets no index', async () => {
            // WHEN: listing the indexes over the multi-select field
            const tagIndexes = await executeQuery(
              "SELECT indexname FROM pg_indexes WHERE tablename = 'data' AND indexdef LIKE '%(indexed_tags)%'"
            )
            // THEN: there is none
            expect(tagIndexes.rows).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-006: Rejects empty options array', async () => {
            // WHEN: attempting to create multi-select with empty options
            // THEN: validation error is thrown
            await expect(
              startServerWithSchema({
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'products',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      {
                        id: 2,
                        name: 'tags',
                        type: 'multi-select',
                        options: [],
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              })
            ).rejects.toThrow(/options.*empty|at least one option.*required/i)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-007: Rejects duplicate option values', async () => {
            // WHEN: attempting to create multi-select with duplicate options
            // THEN: validation error is thrown
            await expect(
              startServerWithSchema({
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'articles',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      {
                        id: 2,
                        name: 'categories',
                        type: 'multi-select',
                        options: ['tech', 'health', 'tech'],
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              })
            ).rejects.toThrow(/duplicate.*option|options.*unique/i)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-008: Rejects maxSelections exceeding options length', async () => {
            // WHEN: attempting to create multi-select with maxSelections > options.length
            // THEN: validation error is thrown
            await expect(
              startServerWithSchema({
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'items',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      {
                        id: 2,
                        name: 'tags',
                        type: 'multi-select',
                        options: ['tag1', 'tag2'],
                        maxSelections: 5,
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              })
            ).rejects.toThrow(/maxSelections.*exceeds.*options|maxSelections.*too large/i)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-009: { value, label } object options enforce the member CHECK on the option VALUE', async () => {
            // The `object_tags` column mixes object-form and bare-string options; the
            // member CHECK must admit the option VALUES (`tech` / `tutorial`) and
            // reject a display label (`News`), proving the CHECK is built on VALUE.
            const stored = await executeQuery(
              "INSERT INTO data (skills, indexed_tags, object_tags) VALUES (ARRAY['python'], ARRAY['tag1'], ARRAY['tech', 'tutorial']) RETURNING object_tags"
            )
            expect(stored.object_tags).toContain('tech')
            expect(stored.object_tags).toContain('tutorial')
            await expect(
              executeQuery(
                "INSERT INTO data (skills, indexed_tags, object_tags) VALUES (ARRAY['python'], ARRAY['tag1'], ARRAY['News'])"
              )
            ).rejects.toThrow(/violates check constraint/i)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-MULTI-SELECT-REGRESSION-2 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-REGRESSION-2: multi-select option and maxSelections rules are enforced identically on every write path and engine', async () => {
            // GIVEN: the same table on whichever engine this pass runs against
            await startServerWithSchema(
              {
                name: 'multi-select-write-path-regression',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'articles',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text', required: true },
                      {
                        id: 2,
                        name: 'tags',
                        type: 'multi-select',
                        options: ['tech', 'news', 'tutorial'],
                        maxSelections: 2,
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedUser()
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-010: create rejects an undeclared option with 422 and persists nothing', async () => {
            const response = await request.post('/api/tables/articles/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Quarterly report', tags: ['nonexistent'] } },
            })
            expect(response.status()).toBe(422)
            const body = await response.json()
            expect(body.code).toBe('VALIDATION_ERROR')
            expect(body.field).toBe('tags')

            const list = await request.get('/api/tables/articles/records')
            expect((await list.json()).records).toHaveLength(0)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-012: create accepts declared options, and an omitted optional column', async () => {
            const response = await request.post('/api/tables/articles/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Release notes', tags: ['tech'] } },
            })
            expect(response.status()).toBe(201)
            expect((await response.json()).fields.tags).toEqual(['tech'])

            const omitted = await request.post('/api/tables/articles/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Untagged draft' } },
            })
            expect(omitted.status()).toBe(201)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-011: update rejects an undeclared option with 422 and leaves the stored value intact', async () => {
            const list = await request.get('/api/tables/articles/records')
            const target = (await list.json()).records.find(
              (r: { fields: { title: string } }) => r.fields.title === 'Release notes'
            )
            const recordId = String(target.id)

            const response = await request.patch(`/api/tables/articles/records/${recordId}`, {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { tags: ['bogus'] } },
            })
            expect(response.status()).toBe(422)
            expect((await response.json()).field).toBe('tags')

            const after = await request.get('/api/tables/articles/records')
            const stored = (await after.json()).records.find(
              (r: { id: unknown }) => String(r.id) === recordId
            )
            expect(stored.fields.tags).toEqual(['tech'])
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-013: create rejects a selection above maxSelections with 400 but accepts one at the cap', async () => {
            const response = await request.post('/api/tables/articles/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Overtagged post', tags: ['tech', 'news', 'tutorial'] } },
            })
            expect(response.status()).toBe(400)
            const body = await response.json()
            expect(body.code).toBe('VALIDATION_ERROR')
            expect(body.field).toBe('tags')

            const atCap = await request.post('/api/tables/articles/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Two tags', tags: ['tech', 'news'] } },
            })
            expect(atCap.status()).toBe(201)
          })

          if (dialect === 'sqlite') {
            await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-023: a single-select that becomes a multi-select keeps each choice, read as its one value', async () => {
              await startServerWithSchema(topicsApp(false), {
                databaseEngine: 'sqlite',
                freshDatabase: true,
              })
              await executeQuery(FILED_ARTICLES)
              // Re-boot: the field changes type at boot
              await startServerWithSchema(topicsApp(true), { databaseEngine: 'sqlite' })
              await executeQuery(
                `INSERT INTO filed_articles (title, topic) VALUES ('New compiler', '["news","tech"]')`
              )
              await expectKeptTopicsRead(request)
            })
          }
        }
      }
    )
  })
})
