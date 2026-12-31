/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, getLatestRunByName } from '@/specs/fixtures'
import { ALERT_PASSWORD } from '@/specs/fixtures/automation-alerts'
import { runWeeklyDigest, waitForInbox } from '@/specs/fixtures/weekly-digest'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for Table Structure and Identity
 *
 * Source: src/domain/models/app/tables/index.ts
 */

test.describe('US-TABLES-TABLE-DEFINITION-001: Table Structure and Identity', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-TABLES-001: should create PostgreSQL table with columns when table configuration is applied',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: empty PostgreSQL database
      // WHEN: table configuration {id: 'tbl_products', name: 'products', fields: [{id: 1, name: 'title', type: 'single-line-text', required: true}]} is applied
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              {
                id: 1,
                name: 'title',
                type: 'single-line-text',
                required: true,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL table 'products' is created with columns: id (SERIAL PRIMARY KEY), title (VARCHAR(255) NOT NULL)
      const tableExists = await executeQuery(
        `SELECT EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'products')`
      )
      // THEN: assertion
      expect(tableExists.rows[0]).toMatchObject({ exists: true })

      const columns = await executeQuery(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'products' ORDER BY ordinal_position`
      )
      // THEN: assertion (includes automatic special fields: created_at, updated_at, deleted_at)
      expect(columns.rows).toEqual([
        { column_name: 'id', data_type: 'integer', is_nullable: 'NO' },
        { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
        { column_name: 'updated_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
        { column_name: 'deleted_at', data_type: 'timestamp with time zone', is_nullable: 'YES' },
        { column_name: 'title', data_type: 'character varying', is_nullable: 'NO' },
      ])

      const primaryKey = await executeQuery(
        `SELECT constraint_name, constraint_type FROM information_schema.table_constraints WHERE table_name = 'products' AND constraint_type = 'PRIMARY KEY'`
      )
      // THEN: assertion
      expect(primaryKey.rows[0]).toMatchObject({ constraint_type: 'PRIMARY KEY' })
    }
  )

  test(
    'APP-TABLES-002: should create PostgreSQL table with correct column types for different field types',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with 5 different field types (text, email, integer, decimal, boolean)
      // WHEN: table 'customers' is created with these fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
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
                name: 'email',
                type: 'email',
                required: true,
                unique: true,
              },
              {
                id: 3,
                name: 'age',
                type: 'integer',
              },
              {
                id: 4,
                name: 'balance',
                type: 'decimal',
                precision: 10,
              },
              {
                id: 5,
                name: 'is_active',
                type: 'checkbox',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL table has correct column types: VARCHAR(255) for text/email, INTEGER, NUMERIC, BOOLEAN
      const columns = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'customers' ORDER BY ordinal_position`
      )
      // THEN: assertion (includes automatic special fields: created_at, updated_at, deleted_at)
      expect(columns.rows).toEqual([
        { column_name: 'id', data_type: 'integer' },
        { column_name: 'created_at', data_type: 'timestamp with time zone' },
        { column_name: 'updated_at', data_type: 'timestamp with time zone' },
        { column_name: 'deleted_at', data_type: 'timestamp with time zone' },
        { column_name: 'name', data_type: 'character varying' },
        { column_name: 'email', data_type: 'character varying' },
        { column_name: 'age', data_type: 'integer' },
        { column_name: 'balance', data_type: 'numeric' },
        { column_name: 'is_active', data_type: 'boolean' },
      ])

      const uniqueConstraint = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='customers' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
      )
      // THEN: assertion
      expect(uniqueConstraint.rows[0]).toMatchObject({ count: '1' })
    }
  )

  test(
    'APP-TABLES-003: should create PRIMARY KEY constraint on custom primary key field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with explicit primary key field
      // WHEN: table 'orders' is created with custom primary key 'order_id'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'order_id',
                type: 'integer',
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['order_id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL table has PRIMARY KEY constraint on 'order_id' column
      const primaryKey = await executeQuery(
        `SELECT c.column_name, tc.constraint_type FROM information_schema.table_constraints tc JOIN information_schema.constraint_column_usage c ON tc.constraint_name = c.constraint_name WHERE tc.table_name = 'orders' AND tc.constraint_type = 'PRIMARY KEY'`
      )
      // THEN: assertion
      expect(primaryKey.rows[0]).toMatchObject({
        column_name: 'order_id',
        constraint_type: 'PRIMARY KEY',
      })

      const nullable = await executeQuery(
        `SELECT is_nullable FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'order_id'`
      )
      // THEN: assertion
      expect(nullable.rows[0]).toMatchObject({ is_nullable: 'NO' })
    }
  )

  test(
    'APP-TABLES-004: should enforce all constraints (UNIQUE, NOT NULL, CHECK)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with multiple constraints (UNIQUE, NOT NULL, CHECK)
      // WHEN: table 'products' is created with constrained fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'products',
            fields: [
              {
                id: 1,
                name: 'sku',
                type: 'single-line-text',
                required: true,
                unique: true,
              },
              {
                id: 2,
                name: 'title',
                type: 'single-line-text',
                required: true,
              },
              {
                id: 3,
                name: 'price',
                type: 'decimal',
                required: true,
                min: 0.01,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL enforces all constraints: UNIQUE on sku, NOT NULL on required fields, CHECK on price > 0
      const uniqueConstraint = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='products' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%sku%'`
      )
      // THEN: assertion
      expect(uniqueConstraint.rows[0]).toMatchObject({ count: '1' })

      const notNull = await executeQuery(
        `SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name='products' AND column_name IN ('sku', 'title', 'price') ORDER BY column_name`
      )
      // THEN: assertion
      expect(notNull.rows).toEqual([
        { column_name: 'price', is_nullable: 'NO' },
        { column_name: 'sku', is_nullable: 'NO' },
        { column_name: 'title', is_nullable: 'NO' },
      ])

      const checkConstraint = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.check_constraints WHERE constraint_name LIKE '%price%'`
      )
      // THEN: assertion
      expect(checkConstraint.rows[0]).toMatchObject({ count: '1' })
    }
  )

  test(
    'APP-TABLES-005: should return complete table metadata via introspection queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: existing table 'customers' in PostgreSQL with 3 columns
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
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
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: schema introspection queries are executed
      // THEN: queries return complete table metadata: columns, types, constraints, indexes
      const tableInfo = await executeQuery(
        `SELECT tablename, schemaname FROM pg_tables WHERE tablename = 'customers'`
      )
      // THEN: assertion
      expect(tableInfo.rows[0]).toMatchObject({
        tablename: 'customers',
        schemaname: 'public',
      })

      const columns = await executeQuery(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'customers' ORDER BY ordinal_position`
      )
      // THEN: assertion (includes automatic special fields: created_at, updated_at, deleted_at)
      expect(columns.rows).toEqual([
        { column_name: 'id', data_type: 'integer', is_nullable: 'NO' },
        { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
        { column_name: 'updated_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
        { column_name: 'deleted_at', data_type: 'timestamp with time zone', is_nullable: 'YES' },
        { column_name: 'email', data_type: 'character varying', is_nullable: 'NO' },
        { column_name: 'name', data_type: 'character varying', is_nullable: 'NO' },
      ])

      const indexes = await executeQuery(
        `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'customers' AND indexname = 'customers_email_key'`
      )
      // THEN: assertion
      expect(indexes.rows[0]).toMatchObject({ indexname: 'customers_email_key' })
    }
  )

  test(
    'APP-TABLES-006: should create PostgreSQL VARCHAR(255) column for single-line-text field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with single-line-text field
      // WHEN: field migration creates column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'items',
            fields: [
              {
                id: 1,
                name: 'title',
                type: 'single-line-text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL VARCHAR(255) column is created
      const column = await executeQuery(
        `SELECT column_name, data_type, character_maximum_length FROM information_schema.columns WHERE table_name='items' AND column_name='title'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({
        column_name: 'title',
        data_type: 'character varying',
        character_maximum_length: 255,
      })
    }
  )

  test(
    'APP-TABLES-007: should create PostgreSQL VARCHAR(255) column with UNIQUE and NOT NULL constraints for email field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with email field (required, unique)
      // WHEN: field migration creates column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 7,
            name: 'users',
            fields: [
              {
                id: 1,
                name: 'email',
                type: 'email',
                required: true,
                unique: true,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL VARCHAR(255) column with UNIQUE and NOT NULL constraints
      const column = await executeQuery(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='email'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({
        column_name: 'email',
        data_type: 'character varying',
        is_nullable: 'NO',
      })

      const uniqueConstraint = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
      )
      // THEN: assertion
      expect(uniqueConstraint.rows[0]).toMatchObject({ count: '1' })
    }
  )

  test(
    'APP-TABLES-008: should create PostgreSQL INTEGER column with CHECK constraint for range',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with integer field with min/max constraints
      // WHEN: field migration creates column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 8,
            name: 'products',
            fields: [
              {
                id: 1,
                name: 'quantity',
                type: 'integer',
                min: 0,
                max: 10_000,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL INTEGER column with CHECK constraint for range
      const column = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='products' AND column_name='quantity'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({
        column_name: 'quantity',
        data_type: 'integer',
      })

      const checkConstraint = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.check_constraints WHERE constraint_name LIKE '%quantity%'`
      )
      // THEN: assertion
      expect(checkConstraint.rows[0]).toMatchObject({ count: '1' })
    }
  )

  test(
    'APP-TABLES-ID-001: table ID is numeric and auto-incremented',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a table with numeric ID
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              {
                id: 1,
                name: 'title',
                type: 'single-line-text',
                required: true,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: accessing the table via its numeric ID
      const response = await page.request.get('/api/tables/1/records')

      // THEN: the table is accessible via numeric ID
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-ID-002: table ID is unique within the application',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: two tables with the same ID
      // WHEN: starting the server
      // THEN: it should reject with a validation error about duplicate IDs
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
            {
              id: 1,
              name: 'customers',
              fields: [{ id: 1, name: 'email', type: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*table.*id|table.*id.*must.*be.*unique/i)
    }
  )

  test(
    'APP-TABLES-ID-003: table ID is used in API routes (/api/tables/:tableId)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a table with a known ID
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 42,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: accessing the table via its ID in the API route
      const response = await page.request.get('/api/tables/42/records')

      // THEN: the table is accessible at /api/tables/:tableId/records
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-ID-004: duplicate table IDs return validation error',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a schema with duplicate table IDs
      // WHEN: starting the server
      // THEN: it should fail with a descriptive validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'invoices',
              fields: [{ id: 1, name: 'amount', type: 'decimal' }],
            },
            {
              id: 5,
              name: 'payments',
              fields: [{ id: 1, name: 'total', type: 'decimal' }],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*table.*id|table.*id.*must.*be.*unique/i)
    }
  )

  test(
    'APP-TABLES-ID-005: accepts numeric table IDs',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a table with a simple numeric ID
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 7,
            name: 'products',
            fields: [
              {
                id: 1,
                name: 'sku',
                type: 'single-line-text',
                required: true,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: accessing the table via its numeric ID
      const response = await page.request.get('/api/tables/7/records')

      // THEN: the table is accessible
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-ID-006: ensures uniqueness across multiple tables',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: multiple tables with unique IDs
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'products',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 4,
            name: 'customers',
            fields: [{ id: 1, name: 'email', type: 'email' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 5,
            name: 'orders',
            fields: [{ id: 1, name: 'order_number', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: accessing each table via its unique ID
      const [res1, res2, res3] = await Promise.all([
        page.request.get('/api/tables/3/records'),
        page.request.get('/api/tables/4/records'),
        page.request.get('/api/tables/5/records'),
      ])

      // THEN: all tables are individually accessible
      expect(res1.status()).toBe(200)
      expect(res2.status()).toBe(200)
      expect(res3.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-NAME-001: should meet schema requirements when validating input',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: user configures name
      // WHEN: validating input
      // THEN: value should meet schema requirements

      // Valid table names (user-friendly format - will be sanitized)
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: assertion - mixed case allowed (sanitized to lowercase)
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'Products',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: assertion - spaces allowed (sanitized to underscores)
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'Customer Orders',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            },
          ],
        })
      ).resolves.not.toThrow()

      // Invalid table names that sanitize to reserved keywords
      // THEN: assertion - 'select' is a reserved keyword
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'select',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            },
          ],
        })
      ).rejects.toThrow(/reserved|keyword/i)

      // THEN: assertion - 'table' is a reserved keyword
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'table',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            },
          ],
        })
      ).rejects.toThrow(/reserved|keyword/i)
    }
  )

  test(
    'APP-TABLES-NAME-002: should be used correctly when processing configuration',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: name is set
      // WHEN: processing configuration
      // THEN: value should be used correctly

      // Create table with valid name
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'customers',
            fields: [
              {
                id: 1,
                name: 'email',
                type: 'email',
                required: true,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // Verify PostgreSQL table was created with exact name from configuration
      const tableExists = await executeQuery(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'customers'`
      )
      // THEN: assertion
      expect(tableExists.rows[0]).toMatchObject({ tablename: 'customers' })

      // Verify name is used correctly in metadata queries
      const tableInfo = await executeQuery(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'customers'`
      )
      // THEN: assertion
      expect(tableInfo.rows[0]).toMatchObject({ table_name: 'customers' })
    }
  )

  test(
    'APP-TABLES-NAME-003: should use table name for PostgreSQL table name (sanitized)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN/WHEN: Table name with mixed case and spaces
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'My Projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL table exists with sanitized name
      const tables = await executeQuery(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name LIKE '%project%'`
      )
      expect(tables.rows.length).toBeGreaterThanOrEqual(1)
      // Sanitized name should be lowercase, underscored
      const tableName = tables.rows[0].table_name
      expect(tableName).toMatch(/^[a-z_]+$/)
    }
  )

  test(
    'APP-TABLES-NAME-004: should reject empty table name with validation error',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: Empty table name
      // THEN: Rejects with validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: '',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/AppValidationError|ParseError|empty|required/i)
    }
  )

  test(
    'APP-TABLES-NAME-005: should reject duplicate table names with validation error',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: Two tables with same name
      // THEN: Rejects with validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'duplicated',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
            {
              id: 2,
              name: 'duplicated',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/duplicate|already exists|unique/i)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Single-boot strategy: union all happy-path tables into ONE Setup step.
  // The 6 schema-validation-throw steps keep their own per-test
  // startServerWithSchema() call because the call IS the test (the schema is
  // intentionally invalid and never produces a running server). Each throw
  // step resets the public schema first so that the diff against prior Setup
  // state does not surface destructive-drop errors before the intended
  // validation error fires.
  // ============================================================================
  test(
    'APP-TABLES-TABLE-STRUCTURE-REGRESSION: developer can complete full table structure and identity workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      page,
      request,
      createAuthenticatedAdmin,
      mailpit,
    }) => {
      test.setTimeout(180_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      await test.step('Setup: boot server with unioned tables schema covering all happy-path steps', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            // TABLES-001: simple table with required text field
            {
              id: 100,
              name: 'ts_001_products',
              fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // TABLES-002: 5 column types (text, email, integer, decimal, boolean)
            {
              id: 200,
              name: 'ts_002_customers',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'email', type: 'email', required: true, unique: true },
                { id: 3, name: 'age', type: 'integer' },
                { id: 4, name: 'balance', type: 'decimal', precision: 10 },
                { id: 5, name: 'is_active', type: 'checkbox' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // TABLES-003: custom INTEGER primary key
            {
              id: 300,
              name: 'ts_003_orders',
              fields: [{ id: 1, name: 'order_id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['order_id'] },
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // TABLES-004: UNIQUE + NOT NULL + CHECK constraints
            {
              id: 400,
              name: 'ts_004_products',
              fields: [
                { id: 1, name: 'sku', type: 'single-line-text', required: true, unique: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                { id: 3, name: 'price', type: 'decimal', required: true, min: 0.01 },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // TABLES-005: introspection (table + columns + the unique email's index)
            {
              id: 500,
              name: 'ts_005_customers',
              fields: [
                { id: 1, name: 'email', type: 'email', required: true, unique: true },
                { id: 2, name: 'name', type: 'single-line-text', required: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // TABLES-006: single-line-text → VARCHAR(255)
            {
              id: 600,
              name: 'ts_006_items',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // TABLES-007: email with UNIQUE + NOT NULL
            {
              id: 700,
              name: 'ts_007_users',
              fields: [{ id: 1, name: 'email', type: 'email', required: true, unique: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // TABLES-008: integer with min/max → CHECK constraint
            {
              id: 800,
              name: 'ts_008_products',
              fields: [{ id: 1, name: 'quantity', type: 'integer', min: 0, max: 10_000 }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // ID-001: numeric id=1, API access
            {
              id: 1,
              name: 'ts_id_001_products',
              fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // ID-003: numeric id=42 (specific ID used in API routes)
            {
              id: 42,
              name: 'ts_id_003_orders',
              fields: [{ id: 1, name: 'order_number', type: 'single-line-text', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // ID-005: numeric id=7
            {
              id: 7,
              name: 'ts_id_005_products',
              fields: [{ id: 1, name: 'sku', type: 'single-line-text', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // ID-006: 3 tables with unique ids 3, 4, 5 (all accessible via API)
            {
              id: 3,
              name: 'ts_id_006a_products',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 4,
              name: 'ts_id_006b_customers',
              fields: [{ id: 1, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 5,
              name: 'ts_id_006c_orders',
              fields: [{ id: 1, name: 'order_number', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // NAME-001a: lowercase valid name
            {
              id: 1000,
              name: 'ts_name_001a_users',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // NAME-001b: mixed case (sanitized to lowercase)
            {
              id: 1100,
              name: 'TsName001bMixedCase',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // NAME-001c: spaces (sanitized to underscores)
            {
              id: 1200,
              name: 'Ts Name 001c Spaces',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // NAME-002: name used correctly in metadata
            {
              id: 1300,
              name: 'ts_name_002_customers',
              fields: [{ id: 1, name: 'email', type: 'email', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // NAME-003: mixed case + spaces sanitization
            {
              id: 1400,
              name: 'Ts Name 003 My Projects',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
      })

      await test.step('APP-TABLES-001: Create PostgreSQL table with columns when table configura...', async () => {
        // GIVEN: PostgreSQL database with Setup booted
        // WHEN: table configuration with single required text field was applied
        // THEN: PostgreSQL table 'ts_001_products' is created with columns
        const tableExists = await executeQuery(
          `SELECT EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'ts_001_products')`
        )
        expect(tableExists.rows[0]).toMatchObject({ exists: true })

        const columns = await executeQuery(
          `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'ts_001_products' ORDER BY ordinal_position`
        )
        // includes automatic special fields: created_at, updated_at, deleted_at
        expect(columns.rows).toEqual([
          { column_name: 'id', data_type: 'integer', is_nullable: 'NO' },
          { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
          { column_name: 'updated_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
          { column_name: 'deleted_at', data_type: 'timestamp with time zone', is_nullable: 'YES' },
          { column_name: 'title', data_type: 'character varying', is_nullable: 'NO' },
        ])

        const primaryKey = await executeQuery(
          `SELECT constraint_name, constraint_type FROM information_schema.table_constraints WHERE table_name = 'ts_001_products' AND constraint_type = 'PRIMARY KEY'`
        )
        expect(primaryKey.rows[0]).toMatchObject({ constraint_type: 'PRIMARY KEY' })
      })

      await test.step('APP-TABLES-002: Create PostgreSQL table with correct column types for dif...', async () => {
        // GIVEN: table configuration with 5 different field types (text, email, integer, decimal, boolean)
        // WHEN: table 'ts_002_customers' was created in Setup
        // THEN: PostgreSQL table has correct column types: VARCHAR(255) for text/email, INTEGER, NUMERIC, BOOLEAN
        const columns = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'ts_002_customers' ORDER BY ordinal_position`
        )
        // includes automatic special fields: created_at, updated_at, deleted_at
        expect(columns.rows).toEqual([
          { column_name: 'id', data_type: 'integer' },
          { column_name: 'created_at', data_type: 'timestamp with time zone' },
          { column_name: 'updated_at', data_type: 'timestamp with time zone' },
          { column_name: 'deleted_at', data_type: 'timestamp with time zone' },
          { column_name: 'name', data_type: 'character varying' },
          { column_name: 'email', data_type: 'character varying' },
          { column_name: 'age', data_type: 'integer' },
          { column_name: 'balance', data_type: 'numeric' },
          { column_name: 'is_active', data_type: 'boolean' },
        ])

        const uniqueConstraint = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='ts_002_customers' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
        )
        expect(uniqueConstraint.rows[0]).toMatchObject({ count: '1' })
      })

      await test.step('APP-TABLES-003: Create PRIMARY KEY constraint on custom primary key field', async () => {
        // GIVEN: table configuration with explicit primary key field
        // WHEN: table 'ts_003_orders' was created in Setup with custom primary key 'order_id'
        // THEN: PostgreSQL table has PRIMARY KEY constraint on 'order_id' column
        const primaryKey = await executeQuery(
          `SELECT c.column_name, tc.constraint_type FROM information_schema.table_constraints tc JOIN information_schema.constraint_column_usage c ON tc.constraint_name = c.constraint_name WHERE tc.table_name = 'ts_003_orders' AND tc.constraint_type = 'PRIMARY KEY'`
        )
        expect(primaryKey.rows[0]).toMatchObject({
          column_name: 'order_id',
          constraint_type: 'PRIMARY KEY',
        })

        const nullable = await executeQuery(
          `SELECT is_nullable FROM information_schema.columns WHERE table_name = 'ts_003_orders' AND column_name = 'order_id'`
        )
        expect(nullable.rows[0]).toMatchObject({ is_nullable: 'NO' })
      })

      await test.step('APP-TABLES-004: Enforce all constraints (UNIQUE, NOT NULL, CHECK)', async () => {
        // GIVEN: table configuration with multiple constraints (UNIQUE, NOT NULL, CHECK)
        // WHEN: table 'ts_004_products' was created in Setup with constrained fields
        // THEN: PostgreSQL enforces all constraints
        const uniqueConstraint = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='ts_004_products' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%sku%'`
        )
        expect(uniqueConstraint.rows[0]).toMatchObject({ count: '1' })

        const notNull = await executeQuery(
          `SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name='ts_004_products' AND column_name IN ('sku', 'title', 'price') ORDER BY column_name`
        )
        expect(notNull.rows).toEqual([
          { column_name: 'price', is_nullable: 'NO' },
          { column_name: 'sku', is_nullable: 'NO' },
          { column_name: 'title', is_nullable: 'NO' },
        ])

        // Scope the check-constraint lookup to ts_004_products via table_constraints
        const checkConstraint = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.check_constraints cc JOIN information_schema.table_constraints tc ON cc.constraint_name = tc.constraint_name WHERE tc.table_name = 'ts_004_products' AND tc.constraint_type = 'CHECK' AND cc.constraint_name LIKE '%price%'`
        )
        expect(Number(checkConstraint.rows[0].count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-005: Return complete table metadata via introspection queries', async () => {
        // GIVEN: existing table 'ts_005_customers' in PostgreSQL with 2 columns + index
        // WHEN: schema introspection queries are executed
        // THEN: queries return complete table metadata: columns, types, constraints, indexes
        const tableInfo = await executeQuery(
          `SELECT tablename, schemaname FROM pg_tables WHERE tablename = 'ts_005_customers'`
        )
        expect(tableInfo.rows[0]).toMatchObject({
          tablename: 'ts_005_customers',
          schemaname: 'public',
        })

        const columns = await executeQuery(
          `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'ts_005_customers' ORDER BY ordinal_position`
        )
        // includes automatic special fields: created_at, updated_at, deleted_at
        expect(columns.rows).toEqual([
          { column_name: 'id', data_type: 'integer', is_nullable: 'NO' },
          { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
          { column_name: 'updated_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
          { column_name: 'deleted_at', data_type: 'timestamp with time zone', is_nullable: 'YES' },
          { column_name: 'email', data_type: 'character varying', is_nullable: 'NO' },
          { column_name: 'name', data_type: 'character varying', is_nullable: 'NO' },
        ])

        const indexes = await executeQuery(
          `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'ts_005_customers' AND indexname = 'ts_005_customers_email_key'`
        )
        expect(indexes.rows[0]).toMatchObject({ indexname: 'ts_005_customers_email_key' })
      })

      await test.step('APP-TABLES-006: Create PostgreSQL VARCHAR(255) column for single-line-tex...', async () => {
        // GIVEN: table 'ts_006_items' with single-line-text field (booted in Setup)
        // WHEN: field migration creates column
        // THEN: PostgreSQL VARCHAR(255) column is created
        const column = await executeQuery(
          `SELECT column_name, data_type, character_maximum_length FROM information_schema.columns WHERE table_name='ts_006_items' AND column_name='title'`
        )
        expect(column.rows[0]).toMatchObject({
          column_name: 'title',
          data_type: 'character varying',
          character_maximum_length: 255,
        })
      })

      await test.step('APP-TABLES-007: Create PostgreSQL VARCHAR(255) column with UNIQUE and NOT...', async () => {
        // GIVEN: table 'ts_007_users' with email field (required, unique) booted in Setup
        // WHEN: field migration creates column
        // THEN: PostgreSQL VARCHAR(255) column with UNIQUE and NOT NULL constraints
        const column = await executeQuery(
          `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='ts_007_users' AND column_name='email'`
        )
        expect(column.rows[0]).toMatchObject({
          column_name: 'email',
          data_type: 'character varying',
          is_nullable: 'NO',
        })

        const uniqueConstraint = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='ts_007_users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
        )
        expect(uniqueConstraint.rows[0]).toMatchObject({ count: '1' })
      })

      await test.step('APP-TABLES-008: Create PostgreSQL INTEGER column with CHECK constraint fo...', async () => {
        // GIVEN: table 'ts_008_products' with integer field min/max constraints booted in Setup
        // WHEN: field migration creates column
        // THEN: PostgreSQL INTEGER column with CHECK constraint for range
        const column = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='ts_008_products' AND column_name='quantity'`
        )
        expect(column.rows[0]).toMatchObject({
          column_name: 'quantity',
          data_type: 'integer',
        })

        const checkConstraint = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.check_constraints cc JOIN information_schema.table_constraints tc ON cc.constraint_name = tc.constraint_name WHERE tc.table_name = 'ts_008_products' AND tc.constraint_type = 'CHECK' AND cc.constraint_name LIKE '%quantity%'`
        )
        expect(Number(checkConstraint.rows[0].count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-ID-001: Table ID is numeric and auto-incremented', async () => {
        // GIVEN: ts_id_001_products with numeric id=1 booted in Setup
        // WHEN: accessing the table via its numeric ID
        const response = await page.request.get('/api/tables/1/records')

        // THEN: the table is accessible via numeric ID
        expect(response.status()).toBe(200)
      })

      await test.step('APP-TABLES-ID-003: Table ID is used in API routes (/api/tables/:tableId)', async () => {
        // GIVEN: ts_id_003_orders with id=42 booted in Setup
        // WHEN: accessing the table via its ID in the API route
        const response = await page.request.get('/api/tables/42/records')

        // THEN: the table is accessible at /api/tables/:tableId/records
        expect(response.status()).toBe(200)
      })

      await test.step('APP-TABLES-ID-005: Accepts numeric table IDs', async () => {
        // GIVEN: ts_id_005_products with id=7 booted in Setup
        // WHEN: accessing the table via its numeric ID
        const response = await page.request.get('/api/tables/7/records')

        // THEN: the table is accessible
        expect(response.status()).toBe(200)
      })

      await test.step('APP-TABLES-ID-006: Ensures uniqueness across multiple tables', async () => {
        // GIVEN: ts_id_006a_products (id=3), ts_id_006b_customers (id=4), ts_id_006c_orders (id=5) booted in Setup
        // WHEN: accessing each table via its unique ID
        const [res1, res2, res3] = await Promise.all([
          page.request.get('/api/tables/3/records'),
          page.request.get('/api/tables/4/records'),
          page.request.get('/api/tables/5/records'),
        ])

        // THEN: all tables are individually accessible
        expect(res1.status()).toBe(200)
        expect(res2.status()).toBe(200)
        expect(res3.status()).toBe(200)
      })

      await test.step('APP-TABLES-NAME-001: Meet schema requirements when validating input (happy-path subset)', async () => {
        // GIVEN: Setup booted with names of varying case/spacing forms
        // WHEN: validating input via the unioned Setup schema
        // THEN: valid names were accepted (Setup succeeded) - verify sanitized tables exist

        // ts_name_001a_users: lowercase valid name
        const lower = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name = 'ts_name_001a_users'`
        )
        expect(lower.rows[0]).toMatchObject({ count: '1' })

        // 'TsName001bMixedCase' sanitizes to a lowercase variant
        const mixedCase = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema = 'public' AND lower(table_name) LIKE 'tsname001b%'`
        )
        expect(Number(mixedCase.rows[0].count)).toBeGreaterThanOrEqual(1)

        // 'Ts Name 001c Spaces' sanitizes to an underscored lowercase variant
        const spaced = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'ts_name_001c%'`
        )
        expect(Number(spaced.rows[0].count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-NAME-002: Be used correctly when processing configuration', async () => {
        // GIVEN: ts_name_002_customers booted in Setup
        // WHEN: processing configuration
        // THEN: PostgreSQL table was created with exact name from configuration
        const tableExists = await executeQuery(
          `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'ts_name_002_customers'`
        )
        expect(tableExists.rows[0]).toMatchObject({ tablename: 'ts_name_002_customers' })

        // Verify name is used correctly in metadata queries
        const tableInfo = await executeQuery(
          `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ts_name_002_customers'`
        )
        expect(tableInfo.rows[0]).toMatchObject({ table_name: 'ts_name_002_customers' })
      })

      await test.step('APP-TABLES-NAME-003: Use table name for PostgreSQL table name (sanitized)', async () => {
        // GIVEN/WHEN: 'Ts Name 003 My Projects' booted in Setup (mixed case + spaces)
        // THEN: PostgreSQL table exists with sanitized name (lowercase + underscored)
        const tables = await executeQuery(
          `SELECT table_name FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name LIKE '%project%'`
        )
        expect(tables.rows.length).toBeGreaterThanOrEqual(1)
        // Sanitized name should be lowercase + underscored characters
        const tableName = tables.rows[0].table_name as string
        expect(tableName).toMatch(/^[a-z0-9_]+$/)
      })

      // ---------------------------------------------------------------------
      // Validation-throw steps: each resets public schema first because the
      // SWS call IS the test and the invalid schema must not be diffed against
      // the prior Setup state (which would surface destructive-drop errors
      // before the intended validation error fires).
      // ---------------------------------------------------------------------

      await test.step('APP-TABLES-ID-002: Table ID is unique within the application', async () => {
        await resetPublicSchema()
        // GIVEN: two tables with the same ID
        // WHEN: starting the server
        // THEN: it should reject with a validation error about duplicate IDs
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              {
                id: 1,
                name: 'customers',
                fields: [{ id: 1, name: 'email', type: 'email' }],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*table.*id|table.*id.*must.*be.*unique/i)
      })

      await test.step('APP-TABLES-ID-004: Duplicate table IDs return validation error', async () => {
        await resetPublicSchema()
        // GIVEN: a schema with duplicate table IDs
        // WHEN: starting the server
        // THEN: it should fail with a descriptive validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 5,
                name: 'invoices',
                fields: [{ id: 1, name: 'amount', type: 'decimal' }],
              },
              {
                id: 5,
                name: 'payments',
                fields: [{ id: 1, name: 'total', type: 'decimal' }],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*table.*id|table.*id.*must.*be.*unique/i)
      })

      await test.step('APP-TABLES-NAME-001-RESERVED: Reject table names that sanitize to reserved keywords', async () => {
        await resetPublicSchema()
        // GIVEN: 'select' is a reserved keyword - rejected
        // WHEN: starting the server with the invalid schema
        // THEN: validation error fires
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 4,
                name: 'select',
                fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              },
            ],
          })
        ).rejects.toThrow(/reserved|keyword/i)

        await resetPublicSchema()
        // 'table' is a reserved keyword - rejected
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 5,
                name: 'table',
                fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              },
            ],
          })
        ).rejects.toThrow(/reserved|keyword/i)
      })

      await test.step('APP-TABLES-NAME-004: Reject empty table name with validation error', async () => {
        await resetPublicSchema()
        // GIVEN/WHEN: Empty table name
        // THEN: Rejects with validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: '',
                fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
            ],
          })
        ).rejects.toThrow(/AppValidationError|ParseError|empty|required/i)
      })

      await test.step('APP-TABLES-NAME-005: Reject duplicate table names with validation error', async () => {
        await resetPublicSchema()
        // GIVEN/WHEN: Two tables with same name
        // THEN: Rejects with validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'duplicated',
                fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              {
                id: 2,
                name: 'duplicated',
                fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
            ],
          })
        ).rejects.toThrow(/duplicate|already exists|unique/i)
      })

      // ── Story: APP-TABLES-TABLE-STRUCTURE-REGRESSION-2 ──
      {
        // One app per engine carrying all three table sets, renumbered so they sit
        // side by side: a second boot with a different table set would read as a
        // rename of the first under the same ids.
        const unionTables = [
          ...capitalisedTables,
          ...punctuatedTables.map((table) => ({ ...table, id: table.id + 2 })),
          ...punctuatedLookupTables.map((table) => ({ ...table, id: table.id + 4 })),
        ]
        for (const dialect of DIALECTS) {
          await test.step('APP-TABLES-TABLE-STRUCTURE-REGRESSION-2: developer names tables the way the business reads them and every record verb answers', async () => {
            await startServerWithSchema(
              { name: 'ops-app', tables: unionTables },
              { freshDatabase: true, databaseEngine: dialect }
            )
          })

          await test.step(`APP-TABLES-NAME-006: capitalised tables serve records and a lookup (${dialect})`, async () => {
            await expectFullRecordLifecycle(request, 1, 'company', `Clients (${dialect})`)
            const client = await expectStatus(
              await request.post('/api/tables/1/records', {
                data: { fields: { company: 'Acme' } },
              }),
              201,
              `Clients (${dialect}): create the linked client`
            )
            const order = await expectStatus(
              await request.post('/api/tables/2/records', {
                data: { fields: { reference: 'ORD-1042', client: client['id'] } },
              }),
              201,
              `Orders (${dialect}): create the linked order`
            )
            const read = await expectStatus(
              await request.get(`/api/tables/2/records/${order['id']}`),
              200,
              `Orders (${dialect}): read the lookup`
            )
            expect((read['fields'] as Record<string, unknown>)['client_company']).toBe('Acme')
          })

          await test.step(`APP-TABLES-NAME-007: hyphenated and spaced tables serve records (${dialect})`, async () => {
            await expectFullRecordLifecycle(request, 3, 'body', `client-notes (${dialect})`)
            await expectFullRecordLifecycle(request, 4, 'title', `Open Deals (${dialect})`)
          })

          await test.step(`APP-TABLES-NAME-008: a lookup from a hyphenated into a spaced table resolves (${dialect})`, async () => {
            const account = await expectStatus(
              await request.post('/api/tables/5/records', {
                data: { fields: { company: 'Acme' } },
              }),
              201,
              `Client Accounts (${dialect}): create`
            )
            const created = await expectStatus(
              await request.post('/api/tables/6/records', {
                data: { fields: { topic: 'Churn review', account: account['id'] } },
              }),
              201,
              `report-requests (${dialect}): create`
            )
            const read = await expectStatus(
              await request.get(`/api/tables/6/records/${created['id']}`),
              200,
              `report-requests (${dialect}): read`
            )
            expect((read['fields'] as Record<string, unknown>)['account_company']).toBe('Acme')
          })
        }
      }

      // ── Story: APP-TABLES-LABEL ──
      await test.step('APP-TABLES-LABEL-001: a table accepts a singular and a plural label, and refuses an empty one of either', async () => {
        await expect(
          startServerWithSchema({
            name: 'table-label-app',
            tables: [{ ...labelledTables[2]!, label: '' }],
          })
        ).rejects.toThrow(/label must not be empty/)
        await expect(
          startServerWithSchema({
            name: 'table-label-app',
            tables: [{ ...labelledTables[2]!, labelPlural: '' }],
          })
        ).rejects.toThrow(/labelPlural must not be empty/)
        await startServerWithSchema(labelApp, { freshDatabase: true })
      })

      await test.step('APP-TABLES-LABEL-002: the command palette offers to create a record in each table by its plural label', async () => {
        const palette = await openPalette(page)
        const quickActions = palette.getByRole('group', { name: 'Actions rapides' })
        await expect(
          quickActions.getByRole('option', {
            name: 'Créer un enregistrement dans Lignes de facture',
          })
        ).toBeVisible()
        await expect(
          quickActions.getByRole('option', {
            name: 'Créer un enregistrement dans Condition de paiement',
          })
        ).toBeVisible()
        await expect(
          quickActions.getByRole('option', { name: 'Créer un enregistrement dans clients' })
        ).toBeVisible()
        await expect(quickActions).not.toContainText('invoice_lines')
        await expect(quickActions).not.toContainText('$t:')
      })

      await test.step('APP-TABLES-LABEL-003: a generated edit form is named after the singular label of its table', async () => {
        await executeQuery(
          "INSERT INTO invoice_lines (description, quantity) VALUES ('Audit de sécurité', 2)"
        )
        await executeQuery('INSERT INTO payment_terms (days) VALUES (30)')
        await executeQuery("INSERT INTO clients (company) VALUES ('Atelier Morel')")
        await page.goto('/lignes/1/modifier')
        await expect(
          page.getByRole('form', { name: /^Modifier\s: Ligne de facture$/ })
        ).toBeVisible()
        await page.goto('/conditions/1/modifier')
        await expect(
          page.getByRole('form', { name: /^Modifier\s: Condition de paiement$/ })
        ).toBeVisible()
        await page.goto('/clients/1/modifier')
        await expect(page.getByRole('form', { name: /^Modifier\s: clients$/ })).toBeVisible()
      })

      // ── Story: APP-TABLES-LABEL on the other surfaces, each on a database of its own
      const surfaces = {
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
        mailpit,
      }

      await test.step('APP-TABLES-LABEL-004: the palette create dialog is titled by the singular label', async () => {
        await expectCreateDialogTitledBySingular(surfaces)
      })

      await test.step('APP-TABLES-LABEL-005: the tables overview carries each table label', async () => {
        await expectOverviewLabelsEachTable(surfaces)
      })

      await test.step('APP-TABLES-LABEL-006: the weekly summary names each table by its label', async () => {
        await expectDigestNamesTablesByLabel(surfaces)
      })

      await test.step('APP-TABLES-LABEL-007: a CSV export keeps the table name', async () => {
        await expectExportFileKeepsName(surfaces)
      })

      await test.step('APP-TABLES-LABEL-008: an automation error keeps the table name', async () => {
        await expectAutomationErrorKeepsName(surfaces)
      })
    }
  )
})

// ============================================================================
// Records through a table whose name is not a bare SQL identifier
// ============================================================================

/**
 * THE PROMISE
 * A table name may carry capitals, spaces and hyphens (APP-TABLES-NAME-001); the database table is
 * derived from it in lowercase with underscores (APP-TABLES-NAME-003). A table that boots under
 * such a name must also answer its records API — create, read, update, list, delete, and a lookup
 * across it — on both engines. A legal config name never answers 500.
 * The records runtime reads and writes the DERIVED database name, never the configured one:
 * `Clients` and `Orders` (006) are stored as `clients` and `orders`, `client-notes` and `Open
 * Deals` (007) as `client_notes` and `open_deals`, and `report-requests` looks up into `Client
 * Accounts` (008) through a view built on the derived names. The two engines are both run because
 * SQLite folds case and PostgreSQL does not.
 */

type Dialect = 'postgres' | 'sqlite'

const DIALECTS: readonly Dialect[] = ['sqlite', 'postgres']

const openToEveryone = {
  read: 'all',
  create: 'all',
  update: 'all',
  delete: 'all',
} as const

/** A capitalised parent and a capitalised child that looks its company up. */
const capitalisedTables = [
  {
    id: 1,
    name: 'Clients',
    permissions: openToEveryone,
    fields: [{ id: 1, name: 'company', type: 'single-line-text' as const, required: true }],
  },
  {
    id: 2,
    name: 'Orders',
    permissions: openToEveryone,
    fields: [
      { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
      {
        id: 2,
        name: 'client',
        type: 'relationship' as const,
        relatedTable: 'Clients',
        relationType: 'many-to-one' as const,
      },
      {
        id: 3,
        name: 'client_company',
        type: 'lookup' as const,
        relationshipField: 'client',
        relatedField: 'company',
      },
    ],
  },
]

/** Two stand-alone tables: one hyphenated, one with a space. */
const punctuatedTables = [
  {
    id: 1,
    name: 'client-notes',
    permissions: openToEveryone,
    fields: [{ id: 1, name: 'body', type: 'single-line-text' as const, required: true }],
  },
  {
    id: 2,
    name: 'Open Deals',
    permissions: openToEveryone,
    fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
  },
]

/** A spaced parent and a hyphenated child that looks its company up. */
const punctuatedLookupTables = [
  {
    id: 1,
    name: 'Client Accounts',
    permissions: openToEveryone,
    fields: [{ id: 1, name: 'company', type: 'single-line-text' as const, required: true }],
  },
  {
    id: 2,
    name: 'report-requests',
    permissions: openToEveryone,
    fields: [
      { id: 1, name: 'topic', type: 'single-line-text' as const, required: true },
      {
        id: 2,
        name: 'account',
        type: 'relationship' as const,
        relatedTable: 'Client Accounts',
        relationType: 'many-to-one' as const,
      },
      {
        id: 3,
        name: 'account_company',
        type: 'lookup' as const,
        relationshipField: 'account',
        relatedField: 'company',
      },
    ],
  },
]

type ApiRequest = Parameters<Parameters<typeof test>[2]>[0]['request']

/** Body of a response, with the status and body in the message when it is not the one expected. */
const expectStatus = async (
  response: Awaited<ReturnType<ApiRequest['get']>>,
  status: number,
  what: string
): Promise<Record<string, unknown>> => {
  const text = await response.text()
  expect(response.status(), `${what} answered ${response.status()}: ${text}`).toBe(status)
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>)
}

/**
 * Create, read, update, list and delete one record of the table at `tableId`,
 * whose single required text column is `column`.
 */
const expectFullRecordLifecycle = async (
  request: ApiRequest,
  tableId: number,
  column: string,
  label: string
): Promise<void> => {
  const base = `/api/tables/${tableId}/records`
  const created = await expectStatus(
    await request.post(base, { data: { fields: { [column]: 'Quarterly review' } } }),
    201,
    `${label}: create`
  )
  const id = created['id']
  expect((created['fields'] as Record<string, unknown>)[column]).toBe('Quarterly review')

  const read = await expectStatus(await request.get(`${base}/${id}`), 200, `${label}: read`)
  expect((read['fields'] as Record<string, unknown>)[column]).toBe('Quarterly review')

  await expectStatus(
    await request.patch(`${base}/${id}`, { data: { fields: { [column]: 'Annual review' } } }),
    200,
    `${label}: update`
  )

  const list = await expectStatus(await request.get(base), 200, `${label}: list`)
  const rows = list['records'] as ReadonlyArray<{ fields: Record<string, unknown> }>
  expect(rows.map((row) => row.fields[column])).toEqual(['Annual review'])

  await expectStatus(await request.delete(`${base}/${id}`), 204, `${label}: delete`)
}

test.describe('US-TABLES-TABLE-DEFINITION-001: Records Through Table Names Beyond SQL Identifiers', () => {
  test(
    'APP-TABLES-NAME-006: should serve records and a lookup through capitalised table names on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: `Clients` and `Orders`, open to everyone, where an order looks up
        // its client's company — stored as `clients` and `orders`
        await startServerWithSchema(
          { name: 'ops-app', tables: capitalisedTables },
          { databaseEngine: dialect }
        )

        // WHEN: a client and an order are created, read, updated, listed and deleted
        await expectFullRecordLifecycle(request, 1, 'company', `Clients (${dialect})`)
        await expectFullRecordLifecycle(request, 2, 'reference', `Orders (${dialect})`)

        // WHEN: an order is linked to a client
        const client = await expectStatus(
          await request.post('/api/tables/1/records', { data: { fields: { company: 'Acme' } } }),
          201,
          `Clients (${dialect}): create the linked client`
        )
        const order = await expectStatus(
          await request.post('/api/tables/2/records', {
            data: { fields: { reference: 'ORD-1042', client: client['id'] } },
          }),
          201,
          `Orders (${dialect}): create the linked order`
        )

        // THEN: reading the order resolves the lookup through the capitalised parent
        const read = await expectStatus(
          await request.get(`/api/tables/2/records/${order['id']}`),
          200,
          `Orders (${dialect}): read the lookup`
        )
        expect((read['fields'] as Record<string, unknown>)['client_company']).toBe('Acme')

        // THEN: the table is also addressable by its configured name
        const byName = await expectStatus(
          await request.get('/api/tables/Clients/records'),
          200,
          `Clients (${dialect}): list by name`
        )
        expect(
          (byName['records'] as ReadonlyArray<{ fields: Record<string, unknown> }>).map(
            (row) => row.fields['company']
          )
        ).toEqual(['Acme'])
      }
    }
  )

  test(
    'APP-TABLES-NAME-007: should serve records through a hyphenated and a spaced table name on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: `client-notes` and `Open Deals`, open to everyone — stored as
        // `client_notes` and `open_deals`
        await startServerWithSchema(
          { name: 'ops-app', tables: punctuatedTables },
          { databaseEngine: dialect }
        )

        // WHEN: a record of each is created, read, updated, listed and deleted
        // THEN: every verb answers its success status with the values written
        await expectFullRecordLifecycle(request, 1, 'body', `client-notes (${dialect})`)
        await expectFullRecordLifecycle(request, 2, 'title', `Open Deals (${dialect})`)
      }
    }
  )

  test(
    'APP-TABLES-NAME-008: should resolve a lookup from a hyphenated table into a spaced one on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: `report-requests` looks up the company of its `Client Accounts` parent
        await startServerWithSchema(
          { name: 'ops-app', tables: punctuatedLookupTables },
          { databaseEngine: dialect }
        )

        // WHEN: an account and a request linked to it are created
        const account = await expectStatus(
          await request.post('/api/tables/1/records', { data: { fields: { company: 'Acme' } } }),
          201,
          `Client Accounts (${dialect}): create`
        )
        const created = await expectStatus(
          await request.post('/api/tables/2/records', {
            data: { fields: { topic: 'Churn review', account: account['id'] } },
          }),
          201,
          `report-requests (${dialect}): create`
        )

        // THEN: the request reads back with the account's company, singly and in the list
        const read = await expectStatus(
          await request.get(`/api/tables/2/records/${created['id']}`),
          200,
          `report-requests (${dialect}): read`
        )
        expect((read['fields'] as Record<string, unknown>)['account_company']).toBe('Acme')
        const list = await expectStatus(
          await request.get('/api/tables/2/records'),
          200,
          `report-requests (${dialect}): list`
        )
        expect(
          (list['records'] as ReadonlyArray<{ fields: Record<string, unknown> }>).map(
            (row) => row.fields['account_company']
          )
        ).toEqual(['Acme'])
      }
    }
  )
})

/**
 * E2E Tests for a table's display names, `label` and `labelPlural`
 * (US-TABLES-TABLE-DEFINITION-001, "A table is named to people by its label").
 *
 * Source: src/domain/models/app/tables/table.ts
 *
 * `name` is the table's identifier (the SQL table, `/api/tables/{name}`, every
 * config reference), not a name for the people using the app. THE SPLIT these specs pin:
 *   - `labelPlural` names the COLLECTION — the palette's
 *     "Créer un enregistrement dans …" action (APP-TABLES-LABEL-002);
 *   - `label` names ONE record's table — the edit form's accessible name,
 *     "Modifier : …" in this French app (APP-TABLES-LABEL-003).
 *   Fallback: `labelPlural` → `label` → `name`; `label` → `name`.
 *
 * One French-only app carries the three fallback cases on three tables, so
 * every surface is measured against all of them at once:
 *   - `invoice_lines`  declares both, as `$t:` keys  → the opt-in case
 *   - `payment_terms`  declares `label` only (plain) → plural falls back to it
 *   - `clients`        declares neither              → the raw `name`, unchanged
 */

const frenchOnly = {
  default: 'fr',
  supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
  translations: {
    fr: {
      'tables.invoiceLines.one': 'Ligne de facture',
      'tables.invoiceLines.other': 'Lignes de facture',
    },
  },
}

const labelledTables = [
  {
    name: 'invoice_lines',
    label: '$t:tables.invoiceLines.one',
    labelPlural: '$t:tables.invoiceLines.other',
    fields: [
      { name: 'description', type: 'single-line-text' as const },
      { name: 'quantity', type: 'integer' as const },
    ],
  },
  {
    name: 'payment_terms',
    label: 'Condition de paiement',
    fields: [{ name: 'days', type: 'integer' as const }],
  },
  {
    name: 'clients',
    fields: [{ name: 'company', type: 'single-line-text' as const }],
  },
]

/** An edit page for one table, its form named only by the engine. */
const editPage = (table: string, path: string) => ({
  name: `edit-${table}`,
  path,
  meta: { lang: 'fr', title: 'Modifier', description: 'Modifier un enregistrement' },
  components: [
    {
      type: 'form' as const,
      dataSource: { table, mode: 'single' as const, param: 'id' },
      action: { type: 'crud' as const, operation: 'update' as const, table },
    },
  ],
})

const labelApp = {
  name: 'table-label-app',
  languages: frenchOnly,
  // No auth here: the tables say outright that a visitor reads and writes them.
  tables: labelledTables.map((table) => ({
    ...table,
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  })),
  pages: [
    {
      name: 'accueil',
      path: '/',
      meta: { lang: 'fr', title: 'Facturation', description: 'Suivi de la facturation' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Facturation' }],
    },
    editPage('invoice_lines', '/lignes/:id/modifier'),
    editPage('payment_terms', '/conditions/:id/modifier'),
    editPage('clients', '/clients/:id/modifier'),
  ],
}

/**
 * Open the built-in palette with the keystroke the platform binds to it.
 *
 * The app is French-only, so the palette speaks the page language: its name,
 * its "Actions rapides" group and its "Créer un enregistrement dans …" actions
 * are the platform's own French words, not English ones.
 */
const openPalette = async (page: Page) => {
  await page.goto('/')
  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
  await expect(palette).toBeVisible()
  return palette
}

test.describe('US-TABLES-TABLE-DEFINITION-001: Table Display Names (label, labelPlural)', () => {
  test.use({ serverMode: 'inprocess' })

  test(
    'APP-TABLES-LABEL-001: a table accepts a singular and a plural label, and refuses an empty one of either',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the app declares both labels, as `$t:` keys and as plain text
      // THEN: it boots — the positive control, so the refusals below cannot be
      // passing on an unrelated decode error
      await startServerWithSchema(labelApp)

      // WHEN: a table declares an empty `label`
      // THEN: the config is refused, and the error names `label`
      await expect(
        startServerWithSchema({
          name: 'table-label-app',
          tables: [{ ...labelledTables[2]!, label: '' }],
        })
      ).rejects.toThrow(/label must not be empty/)

      // WHEN: a table declares an empty `labelPlural`
      // THEN: the config is refused, and the error names `labelPlural`
      await expect(
        startServerWithSchema({
          name: 'table-label-app',
          tables: [{ ...labelledTables[2]!, labelPlural: '' }],
        })
      ).rejects.toThrow(/labelPlural must not be empty/)
    }
  )

  test(
    'APP-TABLES-LABEL-002: the command palette offers to create a record in each table by its plural label',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French app with one labelled, one singular-only and one
      // unlabelled table
      await startServerWithSchema(labelApp)

      // WHEN: a visitor opens the command palette
      const palette = await openPalette(page)
      const quickActions = palette.getByRole('group', { name: 'Actions rapides' })

      // THEN: the labelled table is offered by its resolved plural label
      await expect(
        quickActions.getByRole('option', { name: 'Créer un enregistrement dans Lignes de facture' })
      ).toBeVisible()

      // AND: a table with only `label` falls back to it rather than to its name
      await expect(
        quickActions.getByRole('option', {
          name: 'Créer un enregistrement dans Condition de paiement',
        })
      ).toBeVisible()

      // AND: a table with neither keeps its name, exactly as before
      await expect(
        quickActions.getByRole('option', { name: 'Créer un enregistrement dans clients' })
      ).toBeVisible()

      // AND: neither identifier nor raw translation key reaches the visitor
      await expect(quickActions).not.toContainText('invoice_lines')
      await expect(quickActions).not.toContainText('payment_terms')
      await expect(quickActions).not.toContainText('$t:')

      // AND: typing the label finds the action — the words a person sees are
      // the words a person searches
      await palette.getByRole('combobox').fill('lignes facture')
      await expect(
        quickActions.getByRole('option', { name: 'Créer un enregistrement dans Lignes de facture' })
      ).toBeVisible()
    }
  )

  test(
    'APP-TABLES-LABEL-003: a generated edit form is named after the singular label of its table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French app, with one record in each table
      await startServerWithSchema(labelApp)
      await executeQuery(
        "INSERT INTO invoice_lines (description, quantity) VALUES ('Audit de sécurité', 2)"
      )
      await executeQuery('INSERT INTO payment_terms (days) VALUES (30)')
      await executeQuery("INSERT INTO clients (company) VALUES ('Atelier Morel')")

      // WHEN: the edit page of the labelled table is opened
      await page.goto('/lignes/1/modifier')

      // THEN: its form is announced by the resolved singular label, not by the
      // plural one and not by the identifier
      await expect(page.getByRole('form', { name: /^Modifier\s: Ligne de facture$/ })).toBeVisible()
      await expect(page.getByRole('form', { name: /invoice_lines|Lignes de facture/ })).toHaveCount(
        0
      )

      // WHEN: the edit page of the singular-only table is opened
      await page.goto('/conditions/1/modifier')

      // THEN: it is named by that label
      await expect(
        page.getByRole('form', { name: /^Modifier\s: Condition de paiement$/ })
      ).toBeVisible()

      // WHEN: the edit page of the unlabelled table is opened
      await page.goto('/clients/1/modifier')

      // THEN: the name is kept verbatim, exactly as before
      await expect(page.getByRole('form', { name: /^Modifier\s: clients$/ })).toBeVisible()
    }
  )
})

/**
 * The other surfaces a table is named on (APP-TABLES-LABEL-004 … -008).
 *
 * The palette and the generated form are pinned above. A person meets the
 * table's name in three more places — the palette's create dialog (one
 * record's table: `label`), the console's tables overview and the weekly
 * summary email (the collection: `labelPlural`). And two places keep the
 * `name` because somebody scripts against them: an exported file's name and
 * the table an automation's error names.
 *
 * The overview and the email are read in the app's default language, French
 * here, so `$t:` keys resolve there.
 */
const labelSurfacesApp = {
  ...labelApp,
  name: 'table-label-surfaces',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'reprice-lines',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'repriceLines',
          type: 'record' as const,
          operator: 'batchUpdate' as const,
          props: { table: 'invoice_lines', items: '{{trigger.data.items}}' },
        },
      ],
    },
  ],
}

type LabelSurfaceFixtures = { readonly page: Page; readonly request: APIRequestContext } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery' | 'mailpit'
>

/** APP-TABLES-LABEL-004 */
const expectCreateDialogTitledBySingular = async ({
  page,
  startServerWithSchema,
}: LabelSurfaceFixtures) => {
  // GIVEN: the French app with one labelled, one singular-only and one unlabelled table
  await startServerWithSchema(labelApp, { freshDatabase: true })

  for (const { action, title } of [
    {
      action: 'Créer un enregistrement dans Lignes de facture',
      title: 'Nouvel enregistrement dans Ligne de facture',
    },
    {
      action: 'Créer un enregistrement dans Condition de paiement',
      title: 'Nouvel enregistrement dans Condition de paiement',
    },
    { action: 'Créer un enregistrement dans clients', title: 'Nouvel enregistrement dans clients' },
  ]) {
    // WHEN: a visitor picks the palette's action creating a record in the table
    const palette = await openPalette(page)
    await palette.getByRole('option', { name: action }).click()

    // THEN: the create dialog is titled by the table's singular label, else its name
    await expect(page.getByRole('dialog', { name: title })).toBeVisible()
  }

  // AND: no dialog was ever titled by the plural label or the identifier
  await expect(
    page.getByRole('dialog', { name: /Lignes de facture|invoice_lines|payment_terms/ })
  ).toHaveCount(0)
}

/** APP-TABLES-LABEL-005 */
const expectOverviewLabelsEachTable = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
}: LabelSurfaceFixtures) => {
  // GIVEN: the French app, read by an admin
  await startServerWithSchema(labelSurfacesApp, { freshDatabase: true })
  await createAuthenticatedAdmin({ email: 'camille.admin@facturation.example' })

  // WHEN: the admin reads the tables overview
  const response = await request.get('/api/admin/tables/overview')
  expect(response.status()).toBe(200)
  const { by_table } = (await response.json()) as {
    readonly by_table: ReadonlyArray<{ readonly name: string; readonly label: string }>
  }

  // THEN: each table carries the name a person reads beside its identifier —
  // its plural label, else its singular one, else its name made readable
  expect(Object.fromEntries(by_table.map((row) => [row.name, row.label]))).toEqual({
    clients: 'Clients',
    invoice_lines: 'Lignes de facture',
    payment_terms: 'Condition de paiement',
  })
}

/** APP-TABLES-LABEL-006 */
const expectDigestNamesTablesByLabel = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  mailpit,
}: LabelSurfaceFixtures) => {
  // GIVEN: the French app, and an admin who reads the weekly summary and no alert
  await startServerWithSchema(labelSurfacesApp, { freshDatabase: true })
  const admin = mailpit.email('admin')
  await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Camille Roux' })
  const alertsOff = await request.post('/api/auth/update-user', {
    data: { notifyAutomationAlerts: false },
  })
  expect(alertsOff.status()).toBe(200)

  // WHEN: the weekly summary runs and reaches her
  const { sent } = await runWeeklyDigest(request)
  expect(sent).toBe(true)
  const [email] = await waitForInbox(mailpit, admin)

  // THEN: both parts name each table by its plural label, else its singular one, else its name
  for (const body of [email!.Text, email!.HTML]) {
    expect(body).toContain('Lignes de facture: ')
    expect(body).toContain('Condition de paiement: ')
    expect(body).toContain('clients: ')
  }

  // AND: the plain-text part prints neither identifier nor raw translation key
  expect(email!.Text).not.toContain('invoice_lines')
  expect(email!.Text).not.toContain('payment_terms')
  expect(email!.Text).not.toContain('$t:')
}

/** APP-TABLES-LABEL-007 */
const expectExportFileKeepsName = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
}: LabelSurfaceFixtures) => {
  // GIVEN: the French app, an admin, and one invoice line
  await startServerWithSchema(labelSurfacesApp, { freshDatabase: true })
  await createAuthenticatedAdmin({ email: 'camille.admin@facturation.example' })
  const created = await request.post('/api/tables/invoice_lines/records', {
    data: { fields: { description: 'Audit de sécurité', quantity: 2 } },
  })
  expect(created.status()).toBe(201)

  // WHEN: the labelled table is exported as CSV
  const exported = await request.get('/api/tables/invoice_lines/export?format=csv')

  // THEN: the file is named after the table's identifier, never its label
  expect(exported.status()).toBe(200)
  const disposition = exported.headers()['content-disposition'] ?? ''
  expect(disposition).toMatch(/filename="invoice_lines-[^"]*\.csv"/)
  expect(disposition).not.toMatch(/Ligne/)
}

/** APP-TABLES-LABEL-008 */
const expectAutomationErrorKeepsName = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: LabelSurfaceFixtures) => {
  // GIVEN: the French app, an admin, and an automation repricing invoice lines
  await startServerWithSchema(labelSurfacesApp, { freshDatabase: true })
  await createAuthenticatedAdmin({ email: 'camille.admin@facturation.example' })

  // WHEN: it is asked to reprice a line no invoice holds
  await request.post('/api/automations/reprice-lines/webhook', {
    data: {
      items: [
        {
          filter: {
            conditions: [{ field: 'description', operator: 'equals', value: 'Formation sur site' }],
          },
          data: { quantity: 3 },
        },
      ],
    },
  })

  // THEN: the run fails, and its error names the table by its identifier
  const run = await getLatestRunByName(executeQuery, 'reprice-lines')
  expect(String(run.error)).toContain("'invoice_lines'")

  // AND: never by its label
  expect(String(run.error)).not.toContain('Ligne')
}

test.describe('US-TABLES-TABLE-DEFINITION-001: Table Display Names on the other surfaces', () => {
  test(
    'APP-TABLES-LABEL-004: the command palette create dialog is titled by the singular label of its table, else its name',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the French app with one labelled, one singular-only and one unlabelled table
      // WHEN: each table's create action is picked in the palette
      // THEN: each create dialog is titled by the singular label, else the name
      await expectCreateDialogTitledBySingular({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
        mailpit,
      })
    }
  )

  test(
    'APP-TABLES-LABEL-005: the tables overview gives each table the label a person reads, beside its name',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the French app, read by an admin
      // WHEN: the admin reads GET /api/admin/tables/overview
      // THEN: each row carries the plural label, else the singular one, else the name made readable
      await expectOverviewLabelsEachTable({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
        mailpit,
      })
    }
  )

  test(
    'APP-TABLES-LABEL-006: the weekly summary email names each table by its plural label, else its name',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the French app and an admin who receives the weekly summary
      // WHEN: the summary runs
      // THEN: its Data section names each table as a person reads it
      await expectDigestNamesTablesByLabel({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
        mailpit,
      })
    }
  )

  test(
    'APP-TABLES-LABEL-007: a CSV export of a labelled table is named after the table name, never its label',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the French app with one invoice line
      // WHEN: the invoice lines are exported as CSV
      // THEN: the file is named invoice_lines-…csv
      await expectExportFileKeepsName({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
        mailpit,
      })
    }
  )

  test(
    'APP-TABLES-LABEL-008: an automation error about a labelled table names the table by its name, never its label',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: an automation repricing invoice lines
      // WHEN: it is asked to reprice a line no invoice holds
      // THEN: the failed run names 'invoice_lines'
      await expectAutomationErrorKeepsName({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
        mailpit,
      })
    }
  )
})
