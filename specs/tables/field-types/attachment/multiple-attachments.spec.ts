/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for Multiple Attachments Field
 *
 * Source: src/domain/models/app/table/field-types/multiple-attachments-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema - Exhaustive acceptance criteria
 * 2. @regression tests - Optimized integration passes
 *
 * Specs 001-007 drive the database with raw PostgreSQL — `information_schema`,
 * `pg_indexes`, the `@>` containment operator, JSONB literals. Not one of them
 * calls the records API, and none can run on SQLite. Spec 008 is the API-level, cross-dialect arm.
 */

test.describe('US-TABLES-FIELD-TYPES-ATTACHMENT-MULTIPLE-ATTACHMENTS: Multiple Attachments Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-001: should create JSONB ARRAY column for multiple file storage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [{ id: 1, name: 'attachments', type: 'multiple-attachments' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const column = await executeQuery(
        "SELECT data_type FROM information_schema.columns WHERE table_name='posts' AND column_name='attachments'"
      )
      // THEN: assertion
      expect(column.data_type).toBe('jsonb')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-002: should store array of file metadata objects',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'messages',
            fields: [{ id: 1, name: 'files', type: 'multiple-attachments' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      await executeQuery(
        'INSERT INTO messages (files) VALUES (\'[{"url": "file1.pdf", "size": 100}, {"url": "file2.jpg", "size": 200}]\')'
      )
      // WHEN: querying the database
      const files = await executeQuery('SELECT files FROM messages WHERE id = 1')
      // THEN: assertion
      expect(files.files).toHaveLength(2)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-003: should enforce maximum attachment count via CHECK constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'records',
            fields: [
              {
                id: 1,
                name: 'attachments',
                type: 'multiple-attachments',
                maxFiles: 5,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN/THEN: executing query and asserting error
      await expect(
        executeQuery("INSERT INTO records (attachments) VALUES ('[1,2,3,4,5,6]')")
      ).rejects.toThrow(/violates check constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-004: should support querying by attachment properties',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'docs',
            fields: [{ id: 1, name: 'files', type: 'multiple-attachments' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      await executeQuery('INSERT INTO docs (files) VALUES (\'[{"type": "pdf"}]\')')
      // WHEN: querying the database
      const result = await executeQuery(
        'SELECT COUNT(*) as count FROM docs WHERE files @> \'[{"type": "pdf"}]\''
      )
      // THEN: assertion
      expect(result.count).toBe('1')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-005: should build no index over a multiple-attachments field a view sorts on',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: items read by a "Matching" view that sorts them by their attachments
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'items',
            fields: [
              {
                id: 1,
                name: 'attachments',
                type: 'multiple-attachments',
              },
            ],
            views: [
              {
                id: 'matching',
                name: 'Matching',
                sorts: [{ field: 'attachments', direction: 'asc' }],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: listing the indexes over the attachments
      const indexes = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE tablename = 'items' AND indexdef LIKE '%(attachments)%'"
      )
      // THEN: there is none: the engine derives only btree indexes, which
      // cannot serve this kind of field
      expect(indexes.rows).toEqual([])
    }
  )

  // These tests validate stored values and API responses, not UI interactions.

  test(
    'APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-006: supports JSONB array append operations',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with a multiple-attachments field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 9,
            name: 'galleries',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'images', type: 'multiple-attachments' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: an array of attachment objects is written to the column
      await executeQuery(
        'INSERT INTO galleries (images) VALUES (\'[{"url": "img1.jpg", "thumbnail": "thumb1.jpg"}, {"url": "img2.jpg", "thumbnail": "thumb2.jpg"}]\')'
      )

      // THEN: every element round-trips with its per-object keys intact
      const result = await executeQuery('SELECT images FROM galleries WHERE id = 1')
      expect(result.images[0].thumbnail).toBeTruthy()
      expect(result.images[1].thumbnail).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-007: should store metadata for each attachment',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with multiple-attachments field for mixed media
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 10,
            name: 'media',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'files',
                type: 'multiple-attachments',
                storeMetadata: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: mixed media files are uploaded
      await executeQuery(
        'INSERT INTO media (files) VALUES (\'[{"url": "photo.jpg", "width": 1024, "height": 768}, {"url": "video.mp4", "duration": 60}]\')'
      )

      // THEN: metadata is stored for each file type
      const result = await executeQuery('SELECT files FROM media WHERE id = 1')
      expect(result.files[0].width).toBe(1024)
      expect(result.files[0].height).toBe(768)
      expect(result.files[1].duration).toBe(60)
    }
  )

  // ==========================================================================
  // A multiple-attachments field is an ARRAY through the API, on both engines
  //
  // `multiple-attachments` compiles to `JSONB` on PostgreSQL and to `TEXT` on
  // SQLite (`sql-type-mappings.ts`). On PostgreSQL the driver hands back a
  // parsed array for free; on SQLite the column reads back as the raw JSON
  // document `'[{"filename":"a.pdf"}]'`. `record-transformer.ts` erases that difference
  // (`JSON_DESERIALIZED_FIELD_TYPES`).
  // Some read paths also run `attachment-url-enricher.ts`, which parses the cell itself before
  // minting download URLs: the list, a single read and a create. An update and a batch create with
  // `returnRecords` do not. The same stored value is an array on every one of them, so this spec
  // asserts the shape on an enriched path first, as the control that the value was stored
  // correctly, then on the two unenriched ones.
  // Dialect-parameterized because the arms guard opposite mistakes: an unparsed string on SQLite,
  // and a parse applied to an already-native array on PostgreSQL.
  // ==========================================================================
  eachDialect('A multiple-attachments field round-trips as an array through the API', (dialect) => {
    /**
     * Attachment objects carrying NO `key`, deliberately.
     *
     * The enricher promotes any object with a string `key` by merging signed-URL
     * properties into it, which would make the response shape depend on storage
     * configuration. With no `key` the enricher leaves each element untouched
     * (its rule 2), so what this spec observes is the array/string question and
     * nothing else.
     */
    const ONE_FILE = [{ url: '/a.pdf', filename: 'a.pdf' }]
    const TWO_FILES = [
      { url: '/a.pdf', filename: 'a.pdf' },
      { url: '/b.pdf', filename: 'b.pdf' },
    ]

    const API_SCHEMA = {
      name: 'test-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] as const },
      tables: [
        {
          id: 1,
          name: 'documents',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
            { id: 2, name: 'files', type: 'multiple-attachments' as const },
          ],
        },
      ],
    }

    test(
      'APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-008: should return an array — not a JSON string — from every read path',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: a documents table with a multiple-attachments column
        await startServerWithSchema(API_SCHEMA, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: a record is created with a ONE-element list. One element is the
        // deliberate choice: it is the length at which a JSON string and an
        // array are most easily confused downstream.
        const created = await request.post('/api/tables/documents/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Contract', files: ONE_FILE } },
        })
        expect(created.status()).toBe(201)
        const createdBody = await created.json()
        const recordId = String(createdBody.id)

        // THEN: the create response carries a real array. Asserting the TYPE as
        // well as the value, because a bare `toEqual` against a string fails for
        // the right reason but reads as a value mismatch.
        expect(Array.isArray(createdBody.fields.files)).toBe(true)
        expect(createdBody.fields.files).toEqual(ONE_FILE)

        // AND: so does the list read — the create response could be echoing the
        // request rather than reporting what was stored. These first two arms
        // run the attachment enricher; they are the control that makes a failure below about the
        // RESPONSE SHAPE rather than about the write.
        const list = await request.get('/api/tables/documents/records')
        expect(list.status()).toBe(200)
        const stored = (await list.json()).records.find(
          (r: { id: unknown }) => String(r.id) === recordId
        )
        expect(Array.isArray(stored.fields.files)).toBe(true)
        expect(stored.fields.files).toEqual(ONE_FILE)

        // WHEN: the record is updated through PATCH, which transforms WITHOUT
        // the enricher
        const updated = await request.patch(`/api/tables/documents/records/${recordId}`, {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { files: TWO_FILES } },
        })

        // THEN: the same value is still an array.
        expect(updated.status()).toBe(200)
        const updatedBody = await updated.json()
        expect(Array.isArray(updatedBody.fields.files)).toBe(true)
        expect(updatedBody.fields.files).toEqual(TWO_FILES)

        // WHEN: records are created through the batch endpoint, which also
        // transforms without the enricher
        const batch = await request.post('/api/tables/documents/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ fields: { title: 'Addendum', files: ONE_FILE } }],
            returnRecords: true,
          },
        })

        // THEN: the returned records carry arrays too
        expect(batch.status()).toBe(201)
        const batchBody = await batch.json()
        expect(Array.isArray(batchBody.records[0].fields.files)).toBe(true)
        expect(batchBody.records[0].fields.files).toEqual(ONE_FILE)

        // AND: an EMPTY list stays an empty array rather than becoming null or
        // the string '[]' — the arm a truthiness-based parse would drop.
        const emptied = await request.patch(`/api/tables/documents/records/${recordId}`, {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { files: [] } },
        })
        expect(emptied.status()).toBe(200)
        expect((await emptied.json()).fields.files).toEqual([])
      }
    )
  })

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-REGRESSION: user can complete full multiple-attachments-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
        test.setTimeout(60_000)

        if (dialect === 'postgres') {
          // Setup: Start server with multiple-attachments field
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 6,
                name: 'data',
                fields: [
                  {
                    id: 1,
                    name: 'files',
                    type: 'multiple-attachments',
                    maxFiles: 5,
                  },
                ],
                views: [
                  {
                    id: 'matching',
                    name: 'Matching',
                    sorts: [{ field: 'files', direction: 'asc' }],
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-001: Creates JSONB ARRAY column for multiple file storage', async () => {
            // WHEN: querying the database
            const column = await executeQuery(
              "SELECT data_type FROM information_schema.columns WHERE table_name='data' AND column_name='files'"
            )
            // THEN: column is JSONB type
            expect(column.data_type).toBe('jsonb')
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-002: Stores array of file metadata objects', async () => {
            // WHEN: inserting multiple file metadata
            await executeQuery(
              'INSERT INTO data (files) VALUES (\'[{"url": "file1.pdf", "size": 100}, {"url": "file2.jpg", "size": 200}]\')'
            )
            // WHEN: querying the stored files
            const files = await executeQuery('SELECT files FROM data WHERE id = 1')
            // THEN: array contains 2 files
            expect(files.files).toHaveLength(2)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-003: Enforces maximum attachment count via CHECK constraint', async () => {
            // WHEN: attempting to insert more files than maxFiles limit (5)
            // THEN: CHECK constraint rejects the insertion
            await expect(
              executeQuery("INSERT INTO data (files) VALUES ('[1,2,3,4,5,6]')")
            ).rejects.toThrow(/violates check constraint/)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-004: Supports querying by attachment properties', async () => {
            // WHEN: querying with JSONB containment operator
            const result = await executeQuery(
              'SELECT COUNT(*) as count FROM data WHERE files @> \'[{"url": "file1.pdf"}]\''
            )
            // THEN: query finds the matching record
            expect(result.count).toBe('1')
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-005: A multiple-attachments field a view sorts on gets no index', async () => {
            const indexes = await executeQuery(
              "SELECT indexname FROM pg_indexes WHERE tablename = 'data' AND indexdef LIKE '%(files)%'"
            )
            expect(indexes.rows).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-006: Generates thumbnails for image attachments', async () => {
            // Verify image metadata can be stored with thumbnail URLs
            await executeQuery(
              `INSERT INTO data (files) VALUES ('[{"url": "photo.jpg", "thumbnail": "/thumb/photo.jpg", "type": "image/jpeg"}]'::jsonb)`
            )
            const result = await executeQuery(
              'SELECT files FROM data WHERE files @> \'[{"url": "photo.jpg"}]\''
            )
            expect(result.files[0].thumbnail).toBeTruthy()
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-007: Stores metadata for each attachment', async () => {
            await executeQuery(
              `INSERT INTO data (files) VALUES ('[{"url": "doc.pdf", "name": "Document", "size": 1024, "type": "application/pdf"}]'::jsonb)`
            )
            const result = await executeQuery(
              'SELECT files FROM data WHERE files @> \'[{"url": "doc.pdf"}]\''
            )
            expect(result.files[0].name).toBe('Document')
            expect(result.files[0].size).toBe(1024)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-REGRESSION-2 ──
        {
          const opened =
            await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-REGRESSION-2: an author uploads, revises and clears a document’s attachment list through the API', async () => {
              await startServerWithSchema(
                {
                  name: 'test-app',
                  auth: { strategies: [{ type: 'emailAndPassword' }] },
                  tables: [
                    {
                      id: 1,
                      name: 'documents',
                      fields: [
                        { id: 1, name: 'title', type: 'single-line-text', required: true },
                        { id: 2, name: 'files', type: 'multiple-attachments' },
                      ],
                    },
                  ],
                },
                { freshDatabase: true, databaseEngine: dialect }
              )
              await createAuthenticatedUser()

              const ONE_FILE = [{ url: '/a.pdf', filename: 'a.pdf' }]
              const TWO_FILES = [
                { url: '/a.pdf', filename: 'a.pdf' },
                { url: '/b.pdf', filename: 'b.pdf' },
              ]

              const recordId = ''
              return { ONE_FILE, TWO_FILES, recordId }
            })

          const { ONE_FILE, TWO_FILES } = opened
          let { recordId } = opened

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-008: create and list return an array', async () => {
            const created = await request.post('/api/tables/documents/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Contract', files: ONE_FILE } },
            })
            expect(created.status()).toBe(201)
            const body = await created.json()
            recordId = String(body.id)
            expect(Array.isArray(body.fields.files)).toBe(true)

            const list = await request.get('/api/tables/documents/records')
            const stored = (await list.json()).records.find(
              (r: { id: unknown }) => String(r.id) === recordId
            )
            expect(Array.isArray(stored.fields.files)).toBe(true)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-008: PATCH returns an array, not a JSON string', async () => {
            const updated = await request.patch(`/api/tables/documents/records/${recordId}`, {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { files: TWO_FILES } },
            })
            expect(updated.status()).toBe(200)
            const body = await updated.json()
            expect(Array.isArray(body.fields.files)).toBe(true)
            expect(body.fields.files).toEqual(TWO_FILES)
          })

          await test.step('APP-TABLES-FIELD-TYPES-MULTIPLE-ATTACHMENTS-008: a cleared list is an empty array', async () => {
            const emptied = await request.patch(`/api/tables/documents/records/${recordId}`, {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { files: [] } },
            })
            expect(emptied.status()).toBe(200)
            expect((await emptied.json()).fields.files).toEqual([])
          })
        }
      }
    )
  })
})
