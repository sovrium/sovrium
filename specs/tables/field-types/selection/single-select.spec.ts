/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, getColumnInfo, getIndexCountForColumn } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for Single Select Field
 *
 * Source: src/domain/models/app/table/field-types/single-select-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`.
 * single-select stores its chosen option as VARCHAR (PG) / TEXT affinity
 * (SQLite) → `getColumnInfo` normalizes both to `'text'`; nullability +
 * default-presence + index use the cross-dialect helpers. The option-set CHECK
 * rejection, DEFAULT-application, and the schema-validation negative boots
 * (empty / duplicate options) are portable.
 */

test.describe('US-TABLES-FIELD-TYPES-SELECTION-SINGLE-SELECT: Single Select Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-001: should create PostgreSQL VARCHAR column for single select storage',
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
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['todo', 'in_progress', 'done'],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='status'"
      )
      // THEN: assertion
      expect(columnInfo.data_type).toMatch(/character varying|text/)
      // THEN: assertion
      expect(columnInfo.is_nullable).toBe('YES')

      // WHEN: executing query
      const validInsert = await executeQuery(
        "INSERT INTO tasks (status) VALUES ('todo') RETURNING status"
      )
      // THEN: assertion
      expect(validInsert.status).toBe('todo')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-002: should enforce CHECK constraint to allow only predefined options',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'category',
                type: 'single-select',
                options: ['electronics', 'clothing', 'food'],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const validInsert = await executeQuery(
        "INSERT INTO products (category) VALUES ('electronics') RETURNING category"
      )
      // THEN: assertion
      expect(validInsert.category).toBe('electronics')

      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO products (category) VALUES ('invalid')")
      ).rejects.toThrow(/violates check constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-003: should reject NULL value when single-select field is required',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high'],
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
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='orders' AND column_name='priority'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // WHEN: executing query
      await expect(executeQuery('INSERT INTO orders (priority) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'tickets',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['open', 'closed'],
                default: 'open',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const defaultInsert = await executeQuery(
        'INSERT INTO tickets (id) VALUES (DEFAULT) RETURNING status'
      )
      // THEN: assertion
      expect(defaultInsert.status).toBe('open')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-005: should index a single-select field a view filters on, for fast queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: issues read by a "Bugs" view keeping the issues of type bug
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'issues',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'type',
                type: 'single-select',
                options: ['bug', 'feature', 'task'],
                required: true,
              },
            ],
            views: [
              {
                id: 'bugs',
                name: 'Bugs',
                filters: { field: 'type', operator: 'equals', value: 'bug' },
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_issues_type'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_issues_type')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-006: should reject single-select with empty options array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Single-select field with empty options array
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
                  name: 'category',
                  type: 'single-select',
                  options: [], // Empty options!
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-007: should reject single-select with duplicate option values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Single-select field with duplicate option values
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
                { id: 1, name: 'id', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'status',
                  type: 'single-select',
                  options: ['draft', 'published', 'draft'], // Duplicate 'draft'!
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
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-008: should accept { value, label } object options and enforce the CHECK on the option VALUE',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a single-select column declared with the { value, label } object
      // form (label may be a $t: key), mixed with a bare-string option — no
      // config migration is required for the two forms to coexist.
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
                name: 'priority',
                type: 'single-select',
                options: [
                  { value: 'low', label: '$t:priorityLow' },
                  { value: 'high', label: '$t:priorityHigh' },
                  'urgent',
                ],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: a row is inserted using an option VALUE (never the display label)
      const stored = await executeQuery(
        "INSERT INTO tasks (id, priority) VALUES (1, 'low') RETURNING priority"
      )
      // THEN: the value is stored verbatim
      expect(stored.priority).toBe('low')

      // AND: a bare-string option remains equally valid alongside object options
      const bare = await executeQuery(
        "INSERT INTO tasks (id, priority) VALUES (2, 'urgent') RETURNING priority"
      )
      expect(bare.priority).toBe('urgent')

      // AND: the CHECK constraint is built on the option VALUE — the display label
      // is NOT a valid stored value, and an unknown value is rejected.
      await expect(
        executeQuery("INSERT INTO tasks (id, priority) VALUES (3, 'High')")
      ).rejects.toThrow(/violates check constraint/i)
      await expect(
        executeQuery("INSERT INTO tasks (id, priority) VALUES (4, 'nonexistent')")
      ).rejects.toThrow(/violates check constraint/i)
    }
  )

  // ==========================================================================
  // Records API: an undeclared option is refused BEFORE the database (-009..-011)
  // ==========================================================================

  /**
   * A task tracker whose `priority` column offers three choices, one of them in
   * the `{ value, label }` form. On SQLite, as an undeclared value is refused before the write and
   * never reaches the column CHECK.
   */
  const recordsApiSchema: AppEncoded = {
    name: 'single-select-write-path',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'priority',
            type: 'single-select',
            options: ['low', 'medium', { value: 'high', label: 'High priority' }],
          },
        ],
      },
    ],
  }

  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-009: should reject a record create with 422 naming the field when the single-select value is not a declared option',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a SQLite-backed app whose `priority` column declares three options
      //
      // The membership rule sits beside the multi-select one, with the same 422 `FieldFormatError`
      // contract.
      await startServerWithSchema(recordsApiSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedUser()

      // WHEN: a task is created with a priority that is not one of the options
      const response = await request.post('/api/tables/tasks/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Renew the support contract', priority: 'test' } },
      })

      // THEN: the write is refused with the field-scoped 422 envelope that
      // lists the allowed option values
      expect(response.status()).toBe(422)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('priority')
      expect(body.message).toContain('priority')
      expect(body.message).toContain('low')
      expect(body.message).toContain('high')
      expect(body.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'priority' })])
      )

      // AND: a display label is not an option value either
      const byLabel = await request.post('/api/tables/tasks/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Call the bank', priority: 'High priority' } },
      })
      expect(byLabel.status()).toBe(422)
      expect((await byLabel.json()).field).toBe('priority')

      // AND: nothing was persisted
      const list = await request.get('/api/tables/tasks/records')
      expect(list.status()).toBe(200)
      expect((await list.json()).records).toHaveLength(0)

      // AND: a declared value, in either option form, is still accepted
      const valid = await request.post('/api/tables/tasks/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Call the bank', priority: 'high' } },
      })
      expect(valid.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-010: should reject a record update with 422 naming the field when the single-select value is not a declared option',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: one task stored with a declared priority
      //
      // An update does not traverse `validateRecordCreation`; its value rules are composed once in
      // `checkRecordUpdateValues`, which reaches every update door (PATCH, the native form POST,
      // the MCP update tool). The rule runs there.
      await startServerWithSchema(recordsApiSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedUser()
      const created = await request.post('/api/tables/tasks/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Renew the support contract', priority: 'medium' } },
      })
      expect(created.status()).toBe(201)
      const recordId = String((await created.json()).id)

      // WHEN: the task is updated to a priority that is not one of the options
      const response = await request.patch(`/api/tables/tasks/records/${recordId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { priority: 'urgent' } },
      })

      // THEN: the update is refused with the same field-scoped 422 as a create
      expect(response.status()).toBe(422)
      const body = await response.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('priority')
      expect(body.message).toContain('priority')

      // AND: the stored value is untouched
      const list = await request.get('/api/tables/tasks/records')
      const stored = (await list.json()).records.find(
        (r: { id: unknown }) => String(r.id) === recordId
      )
      expect(stored.fields.priority).toBe('medium')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-011: should reject a batch create with 422 naming the field when one row carries an undeclared single-select value, and persist none of the rows',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the same task tracker, empty
      //
      // The batch route runs its own per-row rules in `batch-permission-helpers.ts`, beside
      // `validateMultiSelectOptions`.
      await startServerWithSchema(recordsApiSchema, { databaseEngine: 'sqlite' })
      await createAuthenticatedUser()

      // WHEN: a batch create mixes a valid row with one whose priority is undeclared
      const response = await request.post('/api/tables/tasks/records/batch', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          records: [
            { fields: { title: 'Send the invoice', priority: 'low' } },
            { fields: { title: 'Chase the signature', priority: 'asap' } },
          ],
        },
      })

      // THEN: the whole batch is refused with the field-scoped 422
      expect(response.status()).toBe(422)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.field).toBe('priority')

      // AND: not even the valid row was persisted
      const list = await request.get('/api/tables/tasks/records')
      expect((await list.json()).records).toHaveLength(0)
    }
  )

  eachDialect('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-SINGLE-SELECT-REGRESSION: user can complete full single-select-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
        // Setup: Start server with single-select field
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
                    name: 'select_field',
                    type: 'single-select',
                    options: ['option1', 'option2', 'option3'],
                    required: true,
                    default: 'option1',
                  },
                  {
                    id: 3,
                    name: 'priority',
                    type: 'single-select',
                    options: [
                      { value: 'low', label: '$t:priorityLow' },
                      { value: 'high', label: '$t:priorityHigh' },
                      'urgent',
                    ],
                  },
                ],
                views: [
                  {
                    id: 'first_option',
                    name: 'First option',
                    filters: { field: 'select_field', operator: 'equals', value: 'option1' },
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-001: Creates VARCHAR/TEXT column for storage', async () => {
          // single-select stores its option as VARCHAR (PG) / TEXT affinity
          // (SQLite) — both normalize to 'text'; column is NOT NULL (required).
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'select_field')
          expect(info.normalizedType).toBe('text')
          expect(info.nullable).toBe(false)
        })

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-002: Enforces CHECK constraint for predefined options', async () => {
          // WHEN: inserting valid option value
          await executeQuery("INSERT INTO data (id, select_field) VALUES (1, 'option2')")
          const stored = await executeQuery('SELECT select_field FROM data WHERE id = 1')
          // THEN: value is stored correctly
          expect(stored.select_field).toBe('option2')

          // WHEN/THEN: invalid option rejected by CHECK (broadened regex).
          await expect(
            executeQuery("INSERT INTO data (id, select_field) VALUES (2, 'invalid_option')")
          ).rejects.toThrow(/check constraint/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-005: The field a view filters on is indexed', async () => {
          // WHEN: checking for an index on select_field via the cross-dialect
          // catalog helper.
          const indexCount = await getIndexCountForColumn(
            executeQuery,
            dialect,
            'data',
            'select_field'
          )
          // THEN: at least one index covers the column the view reads
          expect(indexCount).toBeGreaterThan(0)
        })

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-006: Rejects empty options array', async () => {
          // WHEN: attempting to start server with empty options array
          // THEN: schema validation error is thrown (engine-independent — the
          // rejection happens during schema parse before DB init).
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
                        name: 'bad_select',
                        type: 'single-select',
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

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-003: Rejects NULL when required', async () => {
          // The rejected boots in step 006 do NOT replace the running server
          // (they throw during schema parse), so the original `data` table is
          // still live. Assert the NOT NULL rejection (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, select_field) VALUES (3, NULL)')
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-004: Applies DEFAULT value', async () => {
          const defaultRecord = await executeQuery(
            'INSERT INTO data (id) VALUES (4) RETURNING select_field'
          )
          expect(defaultRecord.select_field).toBe('option1')
        })

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-007: Rejects duplicate option values', async () => {
          // Schema-validation negative boot (engine-independent).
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
                        name: 'dup_select',
                        type: 'single-select',
                        options: ['a', 'b', 'a'],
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

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-008: { value, label } object options enforce the CHECK on the option VALUE', async () => {
          // The `priority` column mixes object-form and bare-string options; the
          // CHECK must admit option VALUES (`low` / `urgent`) and reject a
          // display label, proving the constraint is built on VALUE.
          const objectStored = await executeQuery(
            "INSERT INTO data (id, select_field, priority) VALUES (5, 'option1', 'low') RETURNING priority"
          )
          expect(objectStored.priority).toBe('low')
          const bareStored = await executeQuery(
            "INSERT INTO data (id, select_field, priority) VALUES (6, 'option1', 'urgent') RETURNING priority"
          )
          expect(bareStored.priority).toBe('urgent')
          await expect(
            executeQuery(
              "INSERT INTO data (id, select_field, priority) VALUES (7, 'option1', 'High')"
            )
          ).rejects.toThrow(/check constraint/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-009: records API create refuses an undeclared option with 422 naming the field', async () => {
          // Reboot: the records-API checks need auth and the `tasks` table.
          await startServerWithSchema(recordsApiSchema, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedUser()

          const response = await request.post('/api/tables/tasks/records', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { title: 'Renew the support contract', priority: 'test' } },
          })
          expect(response.status()).toBe(422)
          const body = await response.json()
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.field).toBe('priority')
          expect(body.message).toContain('low')

          const byLabel = await request.post('/api/tables/tasks/records', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { title: 'Call the bank', priority: 'High priority' } },
          })
          expect(byLabel.status()).toBe(422)

          const list = await request.get('/api/tables/tasks/records')
          expect((await list.json()).records).toHaveLength(0)

          const valid = await request.post('/api/tables/tasks/records', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { title: 'Call the bank', priority: 'high' } },
          })
          expect(valid.status()).toBe(201)
        })

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-011: batch create refuses a row with an undeclared option and persists none of the rows', async () => {
          const response = await request.post('/api/tables/tasks/records/batch', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              records: [
                { fields: { title: 'Send the invoice', priority: 'low' } },
                { fields: { title: 'Chase the signature', priority: 'asap' } },
              ],
            },
          })
          expect(response.status()).toBe(422)
          expect((await response.json()).field).toBe('priority')

          const list = await request.get('/api/tables/tasks/records')
          expect((await list.json()).records).toHaveLength(1)
        })

        await test.step('APP-TABLES-FIELD-TYPES-SINGLE-SELECT-010: records API update refuses an undeclared option with 422 and keeps the stored value', async () => {
          const list = await request.get('/api/tables/tasks/records')
          const [record] = (await list.json()).records
          const recordId = String(record.id)

          const response = await request.patch(`/api/tables/tasks/records/${recordId}`, {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { priority: 'urgent' } },
          })
          expect(response.status()).toBe(422)
          expect((await response.json()).field).toBe('priority')

          const after = await request.get('/api/tables/tasks/records')
          const stored = (await after.json()).records.find(
            (r: { id: unknown }) => String(r.id) === recordId
          )
          expect(stored.fields.priority).toBe('high')
        })
      }
    )
  })
})
