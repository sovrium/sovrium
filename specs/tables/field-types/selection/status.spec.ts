/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, getColumnInfo, getIndexCountForColumn } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for Status Field
 *
 * Source: src/domain/models/app/table/field-types/status-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. status
 * stores its chosen value as VARCHAR (PG) / TEXT affinity (SQLite) →
 * `getColumnInfo` normalizes both to `'text'`; nullability + default-presence +
 * index use the cross-dialect helpers. The option-set CHECK rejection,
 * DEFAULT-application, and schema-validation negative boots (empty / duplicate
 * options / invalid hex color) are portable.
 */

test.describe('US-TABLES-FIELD-TYPES-SELECTION-STATUS: Status Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-STATUS-001: should create PostgreSQL VARCHAR column with CHECK constraint for status values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              {
                id: 1,
                name: 'workflow_status',
                type: 'status',
                options: [
                  { value: 'Draft', color: '#6B7280' },
                  { value: 'In Review', color: '#F59E0B' },
                  { value: 'Approved', color: '#10B981' },
                  { value: 'Published', color: '#3B82F6' },
                ],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='documents' AND column_name='workflow_status'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('workflow_status')
      // THEN: assertion
      expect(columnInfo.data_type).toBe('character varying')

      // WHEN: executing query
      const checkCount = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.check_constraints WHERE constraint_name LIKE '%workflow_status%'"
      )
      // THEN: assertion
      expect(checkCount.count).toBe('1')

      // WHEN: executing query
      const validInsert = await executeQuery(
        "INSERT INTO documents (workflow_status) VALUES ('Draft') RETURNING workflow_status"
      )
      // THEN: assertion
      expect(validInsert.workflow_status).toBe('Draft')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-STATUS-002: should reject value not in status options via CHECK constraint',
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
              {
                id: 1,
                name: 'project_status',
                type: 'status',
                options: [
                  { value: 'Planning' },
                  { value: 'Active' },
                  { value: 'On Hold' },
                  { value: 'Completed' },
                  { value: 'Cancelled' },
                ],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const planningStatus = await executeQuery(
        "INSERT INTO projects (project_status) VALUES ('Planning') RETURNING project_status"
      )
      // THEN: assertion
      expect(planningStatus.project_status).toBe('Planning')

      // WHEN: executing query
      const activeStatus = await executeQuery(
        "INSERT INTO projects (project_status) VALUES ('Active') RETURNING project_status"
      )
      // THEN: assertion
      expect(activeStatus.project_status).toBe('Active')

      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO projects (project_status) VALUES ('Invalid Status')")
      ).rejects.toThrow(/violates check constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-STATUS-003: should enforce NOT NULL and UNIQUE constraints when required/unique',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [
              {
                id: 1,
                name: 'task_status',
                type: 'status',
                options: [
                  { value: 'Todo' },
                  { value: 'In Progress' },
                  { value: 'Blocked' },
                  { value: 'Done' },
                ],
                required: true,
                unique: true,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      // WHEN: executing query
      await executeQuery("INSERT INTO tasks (task_status) VALUES ('Todo')")

      // WHEN: executing query
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='task_status'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // WHEN: executing query
      const uniqueCount = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='tasks' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%task_status%'"
      )
      // THEN: assertion
      expect(uniqueCount.count).toBe('1')

      // WHEN: executing query
      await expect(executeQuery("INSERT INTO tasks (task_status) VALUES ('Todo')")).rejects.toThrow(
        /duplicate key value violates unique constraint/
      )

      // WHEN: executing query
      await expect(executeQuery('INSERT INTO tasks (task_status) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-STATUS-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'order_status',
                type: 'status',
                options: [
                  { value: 'Pending' },
                  { value: 'Processing' },
                  { value: 'Shipped' },
                  { value: 'Delivered' },
                  { value: 'Cancelled' },
                ],
                default: 'Pending',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const defaultCheck = await executeQuery(
        "SELECT column_default FROM information_schema.columns WHERE table_name='orders' AND column_name='order_status'"
      )
      // THEN: assertion
      expect(defaultCheck.column_default).toBe("'Pending'::character varying")

      // WHEN: executing query
      const defaultInsert = await executeQuery(
        'INSERT INTO orders (id) VALUES (DEFAULT) RETURNING order_status'
      )
      // THEN: assertion
      expect(defaultInsert.order_status).toBe('Pending')

      // WHEN: executing query
      const explicitInsert = await executeQuery(
        "INSERT INTO orders (order_status) VALUES ('Shipped') RETURNING order_status"
      )
      // THEN: assertion
      expect(explicitInsert.order_status).toBe('Shipped')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-STATUS-005: should index a status field a view filters on, for fast status filtering',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: requests read by an "Under review" view keeping the ones in that status
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'requests',
            fields: [
              {
                id: 1,
                name: 'approval_status',
                type: 'status',
                options: [
                  { value: 'Submitted' },
                  { value: 'Under Review' },
                  { value: 'Approved' },
                  { value: 'Rejected' },
                ],
                required: true,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            views: [
              {
                id: 'under_review',
                name: 'Under review',
                filters: { field: 'approval_status', operator: 'equals', value: 'Under Review' },
              },
            ],
          },
        ],
      })

      // WHEN: executing query
      const indexInfo = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_requests_approval_status'"
      )
      // THEN: assertion
      expect(indexInfo.indexname).toBe('sovrium_requests_approval_status')
      // THEN: assertion
      expect(indexInfo.tablename).toBe('requests')

      // WHEN: executing query
      const indexDef = await executeQuery(
        "SELECT indexdef FROM pg_indexes WHERE indexname = 'sovrium_requests_approval_status'"
      )
      // THEN: assertion
      expect(indexDef.indexdef).toBe(
        'CREATE INDEX sovrium_requests_approval_status ON public.requests USING btree (approval_status)'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-STATUS-006: should reject status field with empty options array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Status field with empty options array
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [
                {
                  id: 1,
                  name: 'workflow_status',
                  type: 'status',
                  options: [], // Empty options!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/options.*empty|at least one option required/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-STATUS-007: should reject status field with duplicate option values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Status field with duplicate option values
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                {
                  id: 1,
                  name: 'task_status',
                  type: 'status',
                  options: [
                    { value: 'Draft' },
                    { value: 'Published' },
                    { value: 'Draft' }, // Duplicate 'Draft'!
                  ],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*option|options.*unique/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-STATUS-008: should reject status field with invalid hex color format',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Status field with invalid color format
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [
                {
                  id: 1,
                  name: 'workflow_status',
                  type: 'status',
                  options: [
                    { value: 'Draft', color: 'blue' }, // Invalid! Should be hex code like #3B82F6
                  ],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/invalid.*color.*format|color.*hex code/i)
    }
  )

  // ==========================================================================
  // Records API: an undeclared status is refused BEFORE the database (-009..-010)
  // ==========================================================================

  /**
   * A small task list whose `status` column carries three coloured states.
   * On SQLite, as an undeclared status is refused before the write and never reaches the column
   * CHECK.
   */
  const recordsApiSchema: AppEncoded = {
    name: 'status-write-path',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'status',
            type: 'status',
            options: [
              { value: 'To do', color: '#94A3B8' },
              { value: 'In progress', color: '#3B82F6' },
              { value: 'Done', color: '#22C55E' },
            ],
          },
        ],
      },
    ],
  }

  test(
    'APP-TABLES-FIELD-TYPES-STATUS-009: should reject a record create with 422 naming the field when the status value is not a declared option',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a SQLite-backed app whose `status` column declares three states
      //
      // A `status` column is a single-select for this rule: one membership check, run before the
      // write, answering 422.
      await startServerWithSchema(recordsApiSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedUser()

      // WHEN: a task is created with a status that is not one of the options
      const response = await request.post('/api/tables/tasks/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Prepare the quarterly review', status: 'test' } },
      })

      // THEN: the write is refused with the field-scoped 422 envelope that
      // lists the allowed states
      expect(response.status()).toBe(422)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('status')
      expect(body.message).toContain('status')
      expect(body.message).toContain('In progress')
      expect(body.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'status' })])
      )

      // AND: nothing was persisted
      const list = await request.get('/api/tables/tasks/records')
      expect(list.status()).toBe(200)
      expect((await list.json()).records).toHaveLength(0)

      // AND: a declared state — one containing a space — is still accepted
      const valid = await request.post('/api/tables/tasks/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Prepare the quarterly review', status: 'In progress' } },
      })
      expect(valid.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-STATUS-010: should reject a record update with 422 naming the field when the status value is not a declared option',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: one task stored in a declared state
      await startServerWithSchema(recordsApiSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedUser()
      const created = await request.post('/api/tables/tasks/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Prepare the quarterly review', status: 'To do' } },
      })
      expect(created.status()).toBe(201)
      const recordId = String((await created.json()).id)

      // WHEN: the task is moved to a state that does not exist
      const response = await request.patch(`/api/tables/tasks/records/${recordId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { status: 'Blocked' } },
      })

      // THEN: the update is refused with the same field-scoped 422 as a create
      expect(response.status()).toBe(422)
      const body = await response.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('status')

      // AND: the stored state is untouched
      const list = await request.get('/api/tables/tasks/records')
      const stored = (await list.json()).records.find(
        (r: { id: unknown }) => String(r.id) === recordId
      )
      expect(stored.fields.status).toBe('To do')
    }
  )

  eachDialect('APP-TABLES-FIELD-TYPES-STATUS-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-STATUS-REGRESSION: user can complete full status-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
        // Setup: Start server with status field
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 6,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'status',
                    type: 'status',
                    options: [{ value: 'Draft' }, { value: 'Published' }, { value: 'Archived' }],
                    required: true,
                    default: 'Draft',
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                views: [
                  {
                    id: 'drafts',
                    name: 'Drafts',
                    filters: { field: 'status', operator: 'equals', value: 'Draft' },
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-004: Applies DEFAULT value when row inserted without providing value', async () => {
          // A column DEFAULT is declared on both dialects.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'status')
          expect(info.normalizedType).toBe('text')
          expect(info.nullable).toBe(false)
          expect(info.hasDefault).toBe(true)

          // WHEN: inserting record without providing status value
          const defaultRecord = await executeQuery(
            'INSERT INTO data (id) VALUES (1) RETURNING status'
          )
          // THEN: default value is applied
          expect(defaultRecord.status).toBe('Draft')
        })

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-001: Creates VARCHAR/TEXT column with CHECK constraint', async () => {
          // WHEN: inserting valid status value
          await executeQuery("INSERT INTO data (id, status) VALUES (2, 'Published')")
          // THEN: value is stored correctly
          const publishedRecord = await executeQuery('SELECT status FROM data WHERE id = 2')
          expect(publishedRecord.status).toBe('Published')
        })

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-002: Rejects value not in status options via CHECK constraint', async () => {
          // WHEN/THEN: invalid status rejected by CHECK (broadened regex).
          await expect(
            executeQuery("INSERT INTO data (id, status) VALUES (3, 'InvalidStatus')")
          ).rejects.toThrow(/check constraint/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-006: Rejects status field with empty options array', async () => {
          // Schema-validation negative boot (engine-independent — rejects at
          // parse, leaves the running server intact).
          await expect(
            startServerWithSchema(
              {
                name: 'test-app-error',
                tables: [
                  {
                    id: 99,
                    name: 'invalid',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      {
                        id: 2,
                        name: 'bad_status',
                        type: 'status',
                        options: [], // Empty options!
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-003: Enforces NOT NULL constraint', async () => {
          // Status is required — NULL rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, status) VALUES (4, NULL)')
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-005: The status a view filters on is indexed', async () => {
          // WHEN: checking for an index on status via the cross-dialect helper.
          const indexCount = await getIndexCountForColumn(executeQuery, dialect, 'data', 'status')
          // THEN: at least one index covers the column the view reads
          expect(indexCount).toBeGreaterThan(0)
        })

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-007: Rejects duplicate option values', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app-dup',
                tables: [
                  {
                    id: 99,
                    name: 'invalid',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      {
                        id: 2,
                        name: 'bad_status',
                        type: 'status',
                        options: [{ value: 'A' }, { value: 'B' }, { value: 'A' }],
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/duplicate|unique/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-008: Rejects invalid hex color format', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app-color',
                tables: [
                  {
                    id: 99,
                    name: 'invalid',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      {
                        id: 2,
                        name: 'bad_status',
                        type: 'status',
                        options: [{ value: 'A', color: 'not-a-hex' }],
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/color|hex|format|invalid/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-009: records API create refuses an undeclared status with 422 naming the field', async () => {
          // Reboot: the records-API checks need auth and the `tasks` table.
          await startServerWithSchema(recordsApiSchema, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedUser()

          const response = await request.post('/api/tables/tasks/records', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { title: 'Prepare the quarterly review', status: 'test' } },
          })
          expect(response.status()).toBe(422)
          const body = await response.json()
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.field).toBe('status')
          expect(body.message).toContain('In progress')

          const list = await request.get('/api/tables/tasks/records')
          expect((await list.json()).records).toHaveLength(0)

          const valid = await request.post('/api/tables/tasks/records', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { title: 'Prepare the quarterly review', status: 'To do' } },
          })
          expect(valid.status()).toBe(201)
        })

        await test.step('APP-TABLES-FIELD-TYPES-STATUS-010: records API update refuses an undeclared status with 422 and keeps the stored state', async () => {
          const list = await request.get('/api/tables/tasks/records')
          const [record] = (await list.json()).records
          const recordId = String(record.id)

          const response = await request.patch(`/api/tables/tasks/records/${recordId}`, {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { status: 'Blocked' } },
          })
          expect(response.status()).toBe(422)
          expect((await response.json()).field).toBe('status')

          const after = await request.get('/api/tables/tasks/records')
          const stored = (await after.json()).records.find(
            (r: { id: unknown }) => String(r.id) === recordId
          )
          expect(stored.fields.status).toBe('To do')
        })
      }
    )
  })
})
