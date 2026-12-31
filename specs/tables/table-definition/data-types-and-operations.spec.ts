/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Data Types and Operations
 *
 * Source: src/domain/models/app/tables/index.ts
 */

test.describe('US-TABLES-TABLE-DEFINITION-006: Data Types and Operations', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-TABLES-009: should create PostgreSQL NUMERIC column for decimal field with precision as scale',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with decimal field (precision 10 = 10 decimal places)
      // WHEN: field migration creates column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 9,
            name: 'transactions',
            fields: [
              {
                id: 1,
                name: 'amount',
                type: 'decimal',
                precision: 10,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL NUMERIC(28,10) column is created.
      // `precision` is the number of decimal places (the SQL scale=10); the
      // generator adds an 18-digit integer allowance for the total precision
      // (18 + 10 = 28).
      const column = await executeQuery(
        `SELECT column_name, data_type, numeric_precision, numeric_scale FROM information_schema.columns WHERE table_name='transactions' AND column_name='amount'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({
        column_name: 'amount',
        data_type: 'numeric',
        numeric_precision: 28,
        numeric_scale: 10,
      })
    }
  )

  test(
    'APP-TABLES-010: should create PostgreSQL BOOLEAN column with DEFAULT false for checkbox field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with checkbox field
      // WHEN: field migration creates column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 10,
            name: 'settings',
            fields: [
              {
                id: 1,
                name: 'is_active',
                type: 'checkbox',
                default: false,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL BOOLEAN column is created with DEFAULT false
      const column = await executeQuery(
        `SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='settings' AND column_name='is_active'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({
        column_name: 'is_active',
        data_type: 'boolean',
        column_default: 'false',
      })
    }
  )

  test(
    'APP-TABLES-020: should create PostgreSQL TIMESTAMP column with DEFAULT NOW()',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with created_at field (auto-timestamp)
      // WHEN: field migration creates column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 22,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'created_at',
                type: 'created-at',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: a zone-AWARE timestamp column with DEFAULT CURRENT_TIMESTAMP.
      // `created_at` records an instant, and a zone-naive `timestamp` cannot
      // represent one — it is a wall-clock reading meaningless without
      // out-of-band knowledge of the zone. The explicit, intrinsic and backfill paths all produce
      // `timestamptz`.
      const column = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='orders' AND column_name='created_at'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({
        column_name: 'created_at',
        data_type: 'timestamp with time zone',
      })

      const defaultValue = await executeQuery(
        `SELECT column_default FROM information_schema.columns WHERE table_name='orders' AND column_name='created_at'`
      )
      // THEN: assertion
      expect(defaultValue.rows[0]).toMatchObject({ column_default: 'CURRENT_TIMESTAMP' })
    }
  )

  test(
    'APP-TABLES-021: should create VARCHAR column with CHECK constraint for enum values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with single-select field with options ['active', 'inactive']
      // WHEN: table is created with select field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 23,
            name: 'items',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'single-select',
                options: ['active', 'inactive'],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: VARCHAR column with CHECK constraint for enum values is created
      const column = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='items' AND column_name='status'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({
        column_name: 'status',
        data_type: 'character varying',
      })

      const checkConstraint = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_schema = 'public' AND table_name = 'items' AND constraint_type = 'CHECK' AND constraint_name LIKE '%status%' AND constraint_name NOT LIKE '%not_null'`
      )
      // THEN: assertion
      expect(checkConstraint.rows[0]).toMatchObject({ count: '1' })
    }
  )

  test(
    'APP-TABLES-015: should alter table and add new column with correct type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: existing table 'customers' with 2 columns
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 15,
            name: 'customers',
            fields: [
              {
                id: 1,
                name: 'name',
                type: 'single-line-text',
                required: true,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: migration adds new column 'phone'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 16,
            name: 'customers',
            fields: [
              {
                id: 1,
                name: 'name',
                type: 'single-line-text',
                required: true,
              },
              {
                id: 2,
                name: 'phone',
                type: 'phone-number',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: table is altered, new column exists with correct type
      const column = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'phone'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({
        column_name: 'phone',
        data_type: 'character varying',
      })

      const columnCount = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name = 'customers'`
      )
      // THEN: assertion (id + created_at + updated_at + deleted_at + name + phone = 6)
      expect(columnCount.rows[0]).toMatchObject({ count: '6' })
    }
  )

  test(
    'APP-TABLES-016: should drop column and reduce table to remaining columns',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: existing table 'temp_data' with columns id, data, status
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 17,
            name: 'temp_data',
            fields: [
              {
                id: 1,
                name: 'data',
                type: 'long-text',
              },
              {
                id: 2,
                name: 'status',
                type: 'single-line-text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: migration drops column 'status'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 18,
            name: 'temp_data',
            allowDestructive: true, // Allow column drop
            fields: [
              {
                id: 1,
                name: 'data',
                type: 'long-text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: column is removed, table has 5 remaining columns (id + created_at + updated_at + deleted_at + data)
      const statusColumn = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name = 'temp_data' AND column_name = 'status'`
      )
      // THEN: assertion
      expect(statusColumn.rows[0]).toMatchObject({ count: '0' })

      const remainingColumns = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name = 'temp_data'`
      )
      // THEN: assertion (id + created_at + updated_at + deleted_at + data = 5)
      expect(remainingColumns.rows[0]).toMatchObject({ count: '5' })
    }
  )

  test(
    'APP-TABLES-022: should remove table completely via DROP TABLE',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: existing table 'obsolete_data' in database
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 24,
            name: 'obsolete_data',
            fields: [
              {
                id: 1,
                name: 'data',
                type: 'long-text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      const existsBefore = await executeQuery(
        `SELECT EXISTS (SELECT FROM pg_tables WHERE tablename = 'obsolete_data')`
      )
      expect(existsBefore.rows[0]).toMatchObject({ exists: true })

      // WHEN: migration removes table from schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 999,
            name: 'placeholder',
            fields: [{ id: 1, name: 'id', type: 'integer' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: table is removed completely, pg_tables no longer shows it
      const existsAfter = await executeQuery(
        `SELECT EXISTS (SELECT FROM pg_tables WHERE tablename = 'obsolete_data')`
      )
      // THEN: assertion
      expect(existsAfter.rows[0]).toMatchObject({ exists: false })
    }
  )

  test(
    'APP-TABLES-017: should insert data and return row with generated ID',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'customers' with email and name fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 19,
            name: 'customers',
            fields: [
              {
                id: 1,
                name: 'email',
                type: 'email',
                required: true,
                unique: true,
              },
              {
                id: 2,
                name: 'name',
                type: 'single-line-text',
                required: true,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: valid data is inserted
      // THEN: PostgreSQL returns inserted row with generated ID
      const insertion = await executeQuery(
        `INSERT INTO customers (email, name) VALUES ('john@example.com', 'John Doe') RETURNING id, email, name`
      )
      // THEN: assertion
      expect(insertion.rows[0]).toMatchObject({
        email: 'john@example.com',
        name: 'John Doe',
      })

      const rowCount = await executeQuery(`SELECT COUNT(*) as count FROM customers`)
      // THEN: assertion
      expect(rowCount.rows[0]).toMatchObject({ count: '1' })
    }
  )

  test(
    'APP-TABLES-018: should update row and return new value via SELECT',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'customers' with existing row (id=1, name='John Doe')
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 20,
            name: 'customers',
            fields: [
              {
                id: 1,
                name: 'email',
                type: 'email',
              },
              {
                id: 2,
                name: 'name',
                type: 'single-line-text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery(
        `INSERT INTO customers (email, name) VALUES ('john@example.com', 'John Doe')`
      )

      // WHEN: UPDATE statement changes name to 'John Smith'
      // THEN: PostgreSQL updates row, SELECT returns new value
      const update = await executeQuery(
        `UPDATE customers SET name = 'John Smith' WHERE email = 'john@example.com' RETURNING name`
      )
      // THEN: assertion
      expect(update.rows[0]).toMatchObject({ name: 'John Smith' })

      const select = await executeQuery(
        `SELECT name FROM customers WHERE email = 'john@example.com'`
      )
      // THEN: assertion
      expect(select.rows[0]).toMatchObject({ name: 'John Smith' })
    }
  )

  test(
    'APP-TABLES-019: should delete row and decrease row count',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'customers' with 3 rows
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 21,
            name: 'customers',
            fields: [
              {
                id: 1,
                name: 'email',
                type: 'email',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery(
        `INSERT INTO customers (email) VALUES ('john@example.com'), ('jane@example.com'), ('bob@example.com')`
      )

      // WHEN: DELETE statement removes 1 row
      // THEN: PostgreSQL removes row, row count decreases to 2
      const initialCount = await executeQuery(`SELECT COUNT(*) as count FROM customers`)
      expect(initialCount.rows[0]).toMatchObject({ count: '3' })

      const deletion = await executeQuery(
        `DELETE FROM customers WHERE email = 'john@example.com' RETURNING email`
      )
      // THEN: assertion
      expect(deletion.rows[0]).toMatchObject({ email: 'john@example.com' })

      const finalCount = await executeQuery(`SELECT COUNT(*) as count FROM customers`)
      // THEN: assertion
      expect(finalCount.rows[0]).toMatchObject({ count: '2' })
    }
  )

  test(
    'APP-TABLES-024: should require auth config when using user reference fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: table configuration with user field but NO auth configuration
      // WHEN: attempting to start server with this schema
      // THEN: should fail with error requiring auth configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          // No auth config
          tables: [
            {
              id: 27,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'assigned_to', type: 'user' }, // User field requires auth
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-TABLES-025: should require auth config when using created-by field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: table configuration with created-by field but NO auth configuration
      // WHEN: attempting to start server with this schema
      // THEN: should fail with error requiring auth configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          // No auth config
          tables: [
            {
              id: 28,
              name: 'documents',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'created_by', type: 'created-by' }, // Created-by field requires auth
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-TABLES-026: should require auth config when using updated-by field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: table configuration with updated-by field but NO auth configuration
      // WHEN: attempting to start server with this schema
      // THEN: should fail with error requiring auth configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          // No auth config
          tables: [
            {
              id: 29,
              name: 'records',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'data', type: 'single-line-text' },
                { id: 3, name: 'updated_by', type: 'updated-by' }, // Updated-by field requires auth
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-TABLES-027: should accept user fields when auth config is present',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: table configuration with user fields AND auth configuration
      // WHEN: server starts with this schema
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] }, // Auth config present
        tables: [
          {
            id: 30,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'assigned_to', type: 'user' },
              { id: 4, name: 'created_by', type: 'created-by' },
              { id: 5, name: 'updated_by', type: 'updated-by' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // THEN: table should be created with correct column types (includes automatic special fields)
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='tasks' ORDER BY ordinal_position"
      )
      expect(columnInfo.rows).toEqual([
        { column_name: 'created_at', data_type: 'timestamp with time zone' },
        { column_name: 'updated_at', data_type: 'timestamp with time zone' },
        { column_name: 'deleted_at', data_type: 'timestamp with time zone' },
        { column_name: 'id', data_type: 'integer' },
        { column_name: 'title', data_type: 'character varying' },
        { column_name: 'assigned_to', data_type: 'text' },
        { column_name: 'created_by', data_type: 'text' },
        { column_name: 'updated_by', data_type: 'text' },
      ])

      // THEN: should be able to create users and use user fields
      const user = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      await executeQuery(
        `INSERT INTO tasks (title, assigned_to, created_by, updated_by) VALUES ('Test Task', '${user.user.id}', '${user.user.id}', '${user.user.id}')`
      )

      // WHEN: querying with JOIN
      const result = await executeQuery(
        'SELECT t.title, u.name as assigned_name FROM tasks t JOIN auth.user u ON t.assigned_to = u.id WHERE t.id = 1'
      )
      // THEN: should return user info
      expect(result.title).toBe('Test Task')
      expect(result.assigned_name).toBe('Alice')
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Generated from 14 @spec tests.
  // Multi-server strategy: each step restarts the server with its own schema
  // because the scenarios require conflicting configurations. The consolidated
  // regression reuses one test database across steps, so we drop user tables
  // (and any leftover auth session) between steps to avoid cross-step collisions.
  // ============================================================================
  test(
    'APP-TABLES-DATA-OPS-REGRESSION: developer can complete full data types, schema modification, and CRUD workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(120_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      await test.step('APP-TABLES-009: Create PostgreSQL NUMERIC column for decimal field with precision as scale', async () => {
        await resetPublicSchema()
        // GIVEN: table configuration with decimal field (precision 10 = 10 decimal places)
        // WHEN: field migration creates column
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 9,
              name: 'transactions',
              fields: [
                {
                  id: 1,
                  name: 'amount',
                  type: 'decimal',
                  precision: 10,
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        // THEN: PostgreSQL NUMERIC(28,10) column is created.
        // `precision` is the number of decimal places (the SQL scale=10); the
        // generator adds an 18-digit integer allowance (18 + 10 = 28).
        const column = await executeQuery(
          `SELECT column_name, data_type, numeric_precision, numeric_scale FROM information_schema.columns WHERE table_name='transactions' AND column_name='amount'`
        )
        // THEN: assertion
        expect(column.rows[0]).toMatchObject({
          column_name: 'amount',
          data_type: 'numeric',
          numeric_precision: 28,
          numeric_scale: 10,
        })
      })

      await test.step('APP-TABLES-010: Create PostgreSQL BOOLEAN column with DEFAULT false for c...', async () => {
        await resetPublicSchema()
        // GIVEN: table configuration with checkbox field
        // WHEN: field migration creates column
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 10,
              name: 'settings',
              fields: [
                {
                  id: 1,
                  name: 'is_active',
                  type: 'checkbox',
                  default: false,
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        // THEN: PostgreSQL BOOLEAN column is created with DEFAULT false
        const column = await executeQuery(
          `SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='settings' AND column_name='is_active'`
        )
        // THEN: assertion
        expect(column.rows[0]).toMatchObject({
          column_name: 'is_active',
          data_type: 'boolean',
          column_default: 'false',
        })
      })

      await test.step('APP-TABLES-020: Create PostgreSQL TIMESTAMP column with DEFAULT NOW()', async () => {
        await resetPublicSchema()
        // GIVEN: table configuration with created_at field (auto-timestamp)
        // WHEN: field migration creates column
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 22,
              name: 'orders',
              fields: [
                {
                  id: 1,
                  name: 'created_at',
                  type: 'created-at',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        // THEN: a zone-AWARE timestamp column with DEFAULT CURRENT_TIMESTAMP
        const column = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='orders' AND column_name='created_at'`
        )
        // THEN: assertion
        expect(column.rows[0]).toMatchObject({
          column_name: 'created_at',
          data_type: 'timestamp with time zone',
        })

        const defaultValue = await executeQuery(
          `SELECT column_default FROM information_schema.columns WHERE table_name='orders' AND column_name='created_at'`
        )
        // THEN: assertion
        expect(defaultValue.rows[0]).toMatchObject({ column_default: 'CURRENT_TIMESTAMP' })
      })

      await test.step('APP-TABLES-021: Create VARCHAR column with CHECK constraint for enum values', async () => {
        await resetPublicSchema()
        // GIVEN: table configuration with single-select field with options ['active', 'inactive']
        // WHEN: table is created with select field
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 23,
              name: 'items',
              fields: [
                {
                  id: 1,
                  name: 'status',
                  type: 'single-select',
                  options: ['active', 'inactive'],
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        // THEN: VARCHAR column with CHECK constraint for enum values is created
        const column = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='items' AND column_name='status'`
        )
        // THEN: assertion
        expect(column.rows[0]).toMatchObject({
          column_name: 'status',
          data_type: 'character varying',
        })

        const checkConstraint = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_schema = 'public' AND table_name = 'items' AND constraint_type = 'CHECK' AND constraint_name LIKE '%status%' AND constraint_name NOT LIKE '%not_null'`
        )
        // THEN: assertion
        expect(checkConstraint.rows[0]).toMatchObject({ count: '1' })
      })

      await test.step('APP-TABLES-015: Alter table and add new column with correct type', async () => {
        await resetPublicSchema()
        // GIVEN: existing table 'customers' with 2 columns
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 15,
              name: 'customers',
              fields: [
                {
                  id: 1,
                  name: 'name',
                  type: 'single-line-text',
                  required: true,
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        // WHEN: migration adds new column 'phone'
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 16,
              name: 'customers',
              fields: [
                {
                  id: 1,
                  name: 'name',
                  type: 'single-line-text',
                  required: true,
                },
                {
                  id: 2,
                  name: 'phone',
                  type: 'phone-number',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        // THEN: table is altered, new column exists with correct type
        const column = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'phone'`
        )
        // THEN: assertion
        expect(column.rows[0]).toMatchObject({
          column_name: 'phone',
          data_type: 'character varying',
        })

        const columnCount = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name = 'customers'`
        )
        // THEN: assertion (id + created_at + updated_at + deleted_at + name + phone = 6)
        expect(columnCount.rows[0]).toMatchObject({ count: '6' })
      })

      await test.step('APP-TABLES-016: Drop column and reduce table to remaining columns', async () => {
        await resetPublicSchema()
        // GIVEN: existing table 'temp_data' with columns id, data, status
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 17,
              name: 'temp_data',
              fields: [
                {
                  id: 1,
                  name: 'data',
                  type: 'long-text',
                },
                {
                  id: 2,
                  name: 'status',
                  type: 'single-line-text',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        // WHEN: migration drops column 'status'
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 18,
              name: 'temp_data',
              allowDestructive: true, // Allow column drop
              fields: [
                {
                  id: 1,
                  name: 'data',
                  type: 'long-text',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        // THEN: column is removed, table has 5 remaining columns (id + created_at + updated_at + deleted_at + data)
        const statusColumn = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name = 'temp_data' AND column_name = 'status'`
        )
        // THEN: assertion
        expect(statusColumn.rows[0]).toMatchObject({ count: '0' })

        const remainingColumns = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name = 'temp_data'`
        )
        // THEN: assertion (id + created_at + updated_at + deleted_at + data = 5)
        expect(remainingColumns.rows[0]).toMatchObject({ count: '5' })
      })

      await test.step('APP-TABLES-022: Remove table completely via DROP TABLE', async () => {
        await resetPublicSchema()
        // GIVEN: existing table 'obsolete_data' in database
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 24,
              name: 'obsolete_data',
              fields: [
                {
                  id: 1,
                  name: 'data',
                  type: 'long-text',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        const existsBefore = await executeQuery(
          `SELECT EXISTS (SELECT FROM pg_tables WHERE tablename = 'obsolete_data')`
        )
        expect(existsBefore.rows[0]).toMatchObject({ exists: true })

        // WHEN: migration removes table from schema
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 999,
              name: 'placeholder',
              fields: [{ id: 1, name: 'id', type: 'integer' }],
              permissions: { read: 'all' },
            },
          ],
        })

        // THEN: table is removed completely, pg_tables no longer shows it
        const existsAfter = await executeQuery(
          `SELECT EXISTS (SELECT FROM pg_tables WHERE tablename = 'obsolete_data')`
        )
        // THEN: assertion
        expect(existsAfter.rows[0]).toMatchObject({ exists: false })
      })

      await test.step('APP-TABLES-017: Insert data and return row with generated ID', async () => {
        await resetPublicSchema()
        // GIVEN: table 'customers' with email and name fields
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 19,
              name: 'customers',
              fields: [
                {
                  id: 1,
                  name: 'email',
                  type: 'email',
                  required: true,
                  unique: true,
                },
                {
                  id: 2,
                  name: 'name',
                  type: 'single-line-text',
                  required: true,
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        // WHEN: valid data is inserted
        // THEN: PostgreSQL returns inserted row with generated ID
        const insertion = await executeQuery(
          `INSERT INTO customers (email, name) VALUES ('john@example.com', 'John Doe') RETURNING id, email, name`
        )
        // THEN: assertion
        expect(insertion.rows[0]).toMatchObject({
          email: 'john@example.com',
          name: 'John Doe',
        })

        const rowCount = await executeQuery(`SELECT COUNT(*) as count FROM customers`)
        // THEN: assertion
        expect(rowCount.rows[0]).toMatchObject({ count: '1' })
      })

      await test.step('APP-TABLES-018: Update row and return new value via SELECT', async () => {
        await resetPublicSchema()
        // GIVEN: table 'customers' with existing row (id=1, name='John Doe')
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 20,
              name: 'customers',
              fields: [
                {
                  id: 1,
                  name: 'email',
                  type: 'email',
                },
                {
                  id: 2,
                  name: 'name',
                  type: 'single-line-text',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery(
          `INSERT INTO customers (email, name) VALUES ('john@example.com', 'John Doe')`
        )

        // WHEN: UPDATE statement changes name to 'John Smith'
        // THEN: PostgreSQL updates row, SELECT returns new value
        const update = await executeQuery(
          `UPDATE customers SET name = 'John Smith' WHERE email = 'john@example.com' RETURNING name`
        )
        // THEN: assertion
        expect(update.rows[0]).toMatchObject({ name: 'John Smith' })

        const select = await executeQuery(
          `SELECT name FROM customers WHERE email = 'john@example.com'`
        )
        // THEN: assertion
        expect(select.rows[0]).toMatchObject({ name: 'John Smith' })
      })

      await test.step('APP-TABLES-019: Delete row and decrease row count', async () => {
        await resetPublicSchema()
        // GIVEN: table 'customers' with 3 rows
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 21,
              name: 'customers',
              fields: [
                {
                  id: 1,
                  name: 'email',
                  type: 'email',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery(
          `INSERT INTO customers (email) VALUES ('john@example.com'), ('jane@example.com'), ('bob@example.com')`
        )

        // WHEN: DELETE statement removes 1 row
        // THEN: PostgreSQL removes row, row count decreases to 2
        const initialCount = await executeQuery(`SELECT COUNT(*) as count FROM customers`)
        expect(initialCount.rows[0]).toMatchObject({ count: '3' })

        const deletion = await executeQuery(
          `DELETE FROM customers WHERE email = 'john@example.com' RETURNING email`
        )
        // THEN: assertion
        expect(deletion.rows[0]).toMatchObject({ email: 'john@example.com' })

        const finalCount = await executeQuery(`SELECT COUNT(*) as count FROM customers`)
        // THEN: assertion
        expect(finalCount.rows[0]).toMatchObject({ count: '2' })
      })

      await test.step('APP-TABLES-024: Require auth config when using user reference fields', async () => {
        await resetPublicSchema()
        // GIVEN: table configuration with user field but NO auth configuration
        // WHEN: attempting to start server with this schema
        // THEN: should fail with error requiring auth configuration
        await expect(
          startServerWithSchema({
            name: 'test-app',
            // No auth config
            tables: [
              {
                id: 27,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'assigned_to', type: 'user' }, // User field requires auth
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
            ],
          })
        ).rejects.toThrow()
      })

      await test.step('APP-TABLES-025: Require auth config when using created-by field', async () => {
        await resetPublicSchema()
        // GIVEN: table configuration with created-by field but NO auth configuration
        // WHEN: attempting to start server with this schema
        // THEN: should fail with error requiring auth configuration
        await expect(
          startServerWithSchema({
            name: 'test-app',
            // No auth config
            tables: [
              {
                id: 28,
                name: 'documents',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'created_by', type: 'created-by' }, // Created-by field requires auth
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
            ],
          })
        ).rejects.toThrow()
      })

      await test.step('APP-TABLES-026: Require auth config when using updated-by field', async () => {
        await resetPublicSchema()
        // GIVEN: table configuration with updated-by field but NO auth configuration
        // WHEN: attempting to start server with this schema
        // THEN: should fail with error requiring auth configuration
        await expect(
          startServerWithSchema({
            name: 'test-app',
            // No auth config
            tables: [
              {
                id: 29,
                name: 'records',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'data', type: 'single-line-text' },
                  { id: 3, name: 'updated_by', type: 'updated-by' }, // Updated-by field requires auth
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
            ],
          })
        ).rejects.toThrow()
      })

      await test.step('APP-TABLES-027: Accept user fields when auth config is present', async () => {
        await resetPublicSchema()
        // GIVEN: table configuration with user fields AND auth configuration
        // WHEN: server starts with this schema
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] }, // Auth config present
          tables: [
            {
              id: 30,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'assigned_to', type: 'user' },
                { id: 4, name: 'created_by', type: 'created-by' },
                { id: 5, name: 'updated_by', type: 'updated-by' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })

        // THEN: should be able to create users and use user fields
        const user = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
        await executeQuery(
          `INSERT INTO tasks (title, assigned_to, created_by, updated_by) VALUES ('Test Task', '${user.user.id}', '${user.user.id}', '${user.user.id}')`
        )

        // WHEN: querying with JOIN
        const result = await executeQuery(
          'SELECT t.title, u.name as assigned_name FROM tasks t JOIN auth.user u ON t.assigned_to = u.id WHERE t.id = 1'
        )
        // THEN: should return user info
        expect(result.title).toBe('Test Task')
        expect(result.assigned_name).toBe('Alice')
      })
    }
  )
})
