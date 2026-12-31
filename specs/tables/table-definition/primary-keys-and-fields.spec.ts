/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for Primary Keys and Fields
 *
 * Source: src/domain/models/app/tables/index.ts
 */

test.describe('US-TABLES-TABLE-DEFINITION-004: Primary Keys and Fields', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-TABLES-PRIMARYKEY-001: should generate sequential INTEGER values automatically with auto-increment primary key',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with auto-increment primary key (SERIAL)
      // WHEN: table is created with id field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              {
                id: 1,
                name: 'name',
                type: 'single-line-text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            // Auto-generated SERIAL primary key is default behavior
          },
        ],
      })

      // Insert test data
      await executeQuery(`INSERT INTO users (name) VALUES ('Alice'), ('Bob'), ('Charlie')`)

      // THEN: PostgreSQL generates sequential INTEGER values automatically

      // Primary key constraint exists
      const constraint = await executeQuery(
        `SELECT constraint_name FROM information_schema.table_constraints WHERE table_name='users' AND constraint_type='PRIMARY KEY'`
      )
      // THEN: assertion
      expect(constraint.rows[0]).toMatchObject({ constraint_name: 'users_pkey' })

      // id column is SERIAL (integer with sequence)
      const column = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='users' AND column_name='id'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({ column_name: 'id', data_type: 'integer' })

      // Auto-increment generates sequential IDs
      const ids = await executeQuery(`SELECT id FROM users ORDER BY id`)
      // THEN: assertion
      expect(ids.rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }])

      // Duplicate ID rejected (UNIQUE constraint)
      // THEN: assertion
      await expect(
        executeQuery(`INSERT INTO users (id, name) VALUES (1, 'Duplicate')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  test(
    'APP-TABLES-PRIMARYKEY-002: should generate UUID values using gen_random_uuid() with UUID primary key',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with UUID primary key
      // WHEN: table is created with uuid field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'sessions',
            primaryKey: {
              type: 'uuid', // UUID primary key instead of default SERIAL
            },
            fields: [
              {
                id: 1,
                name: 'user_id',
                type: 'integer',
              },
              {
                id: 2,
                name: 'created_at',
                type: 'created-at',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(`INSERT INTO sessions (user_id) VALUES (1), (2), (3)`)

      // THEN: PostgreSQL generates UUID values using gen_random_uuid()

      // Primary key constraint exists
      const constraint = await executeQuery(
        `SELECT constraint_name FROM information_schema.table_constraints WHERE table_name='sessions' AND constraint_type='PRIMARY KEY'`
      )
      // THEN: assertion
      expect(constraint.rows[0]).toMatchObject({ constraint_name: 'sessions_pkey' })

      // id column is UUID type
      const column = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='sessions' AND column_name='id'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({ column_name: 'id', data_type: 'uuid' })

      // UUID values are generated automatically
      const count = await executeQuery(
        `SELECT COUNT(*) as count FROM sessions WHERE id IS NOT NULL`
      )
      // THEN: assertion
      expect(count.rows[0]).toMatchObject({ count: '3' })

      // UUID values are unique
      const uniqueCount = await executeQuery(
        `SELECT COUNT(DISTINCT id) as unique_count FROM sessions`
      )
      // THEN: assertion
      expect(uniqueCount.rows[0]).toMatchObject({ unique_count: '3' })
    }
  )

  test(
    'APP-TABLES-PRIMARYKEY-003: should create PRIMARY KEY constraint on both columns with composite primary key',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with composite primary key (tenant_id, user_id)
      // WHEN: table is created with multiple primary key fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tenant_users',
            primaryKey: {
              type: 'composite',
              fields: ['tenant_id', 'user_id'], // Composite primary key
            },
            fields: [
              {
                id: 1,
                name: 'tenant_id',
                type: 'integer',
                required: true,
              },
              {
                id: 2,
                name: 'user_id',
                type: 'integer',
                required: true,
              },
              {
                id: 3,
                name: 'name',
                type: 'single-line-text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO tenant_users (tenant_id, user_id, name) VALUES (1, 1, 'Alice'), (1, 2, 'Bob'), (2, 1, 'Charlie')`
      )

      // THEN: PostgreSQL creates PRIMARY KEY constraint on both columns

      // Composite primary key constraint exists
      const constraint = await executeQuery(
        `SELECT constraint_name FROM information_schema.table_constraints WHERE table_name='tenant_users' AND constraint_type='PRIMARY KEY'`
      )
      // THEN: assertion
      expect(constraint.rows[0]).toMatchObject({ constraint_name: 'tenant_users_pkey' })

      // Primary key includes both columns
      const keyCount = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.key_column_usage WHERE table_name='tenant_users' AND constraint_name='tenant_users_pkey'`
      )
      // THEN: assertion
      expect(keyCount.rows[0]).toMatchObject({ count: '2' })

      // Same user_id allowed in different tenants
      const sameUser = await executeQuery(
        `SELECT COUNT(*) as count FROM tenant_users WHERE user_id = 1`
      )
      // THEN: assertion
      expect(sameUser.rows[0]).toMatchObject({ count: '2' })

      // Duplicate composite key rejected
      // THEN: assertion
      await expect(
        executeQuery(
          `INSERT INTO tenant_users (tenant_id, user_id, name) VALUES (1, 1, 'Duplicate')`
        )
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  test(
    'APP-TABLES-PRIMARYKEY-004: should reject NULL values in primary key column',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: primary key column with NOT NULL constraint
      // WHEN: attempting to insert NULL value
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'products',
            fields: [
              {
                id: 1,
                name: 'name',
                type: 'single-line-text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            // Auto-generated SERIAL primary key (default)
          },
        ],
      })

      await executeQuery(`INSERT INTO products (name) VALUES ('Product 1')`)

      // THEN: PostgreSQL rejects NULL values in primary key column

      // Primary key column is NOT NULL
      const nullable = await executeQuery(
        `SELECT is_nullable FROM information_schema.columns WHERE table_name='products' AND column_name='id'`
      )
      // THEN: assertion
      expect(nullable.rows[0]).toMatchObject({ is_nullable: 'NO' })

      // NULL value in primary key rejected
      // THEN: assertion
      await expect(
        executeQuery(`INSERT INTO products (id, name) VALUES (NULL, 'Product 2')`)
      ).rejects.toThrow(
        /null value in column "id" of relation "products" violates not-null constraint/
      )

      // Valid auto-generated ID succeeds
      const result = await executeQuery(
        `INSERT INTO products (name) VALUES ('Product 2') RETURNING id`
      )
      // THEN: assertion
      expect(result.rows[0]).toMatchObject({ id: 2 })
    }
  )

  test(
    'APP-TABLES-PRIMARYKEY-005: should automatically create index for primary key constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: primary key creates automatic UNIQUE index
      // WHEN: table is created
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'customer_id',
                type: 'integer',
              },
              {
                id: 2,
                name: 'total',
                type: 'decimal',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            // Auto-generated SERIAL primary key (default)
          },
        ],
      })

      await executeQuery(`INSERT INTO orders (customer_id, total) VALUES (1, 99.99)`)

      // THEN: PostgreSQL automatically creates index for primary key constraint

      // Primary key index automatically created
      const index = await executeQuery(
        `SELECT indexname FROM pg_indexes WHERE tablename='orders' AND indexname='orders_pkey'`
      )
      // THEN: assertion
      expect(index.rows[0]).toMatchObject({ indexname: 'orders_pkey' })

      // Index is unique
      const indexDef = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE indexname='orders_pkey'`
      )
      // THEN: assertion
      expect(indexDef.rows[0]).toMatchObject({
        indexdef: 'CREATE UNIQUE INDEX orders_pkey ON public.orders USING btree (id)',
      })

      // Primary key lookup uses index (fast)
      const lookup = await executeQuery(`SELECT customer_id FROM orders WHERE id = 1`)
      // THEN: assertion
      expect(lookup.rows[0]).toMatchObject({ customer_id: 1 })
    }
  )

  test(
    'APP-TABLES-PRIMARYKEY-006: should allow UPDATE but new value must remain unique',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: existing record with primary key
      // WHEN: attempting to update primary key value
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'items',
            primaryKey: {
              type: 'composite',
              fields: ['id'], // Explicit INTEGER primary key (not auto-increment)
            },
            fields: [
              {
                id: 1,
                name: 'id',
                type: 'integer',
                required: true,
              },
              {
                id: 2,
                name: 'name',
                type: 'single-line-text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO items (id, name) VALUES (1, 'Item 1'), (2, 'Item 2'), (3, 'Item 3')`
      )

      // THEN: PostgreSQL allows UPDATE but new value must remain unique

      // Primary key can be updated to unique value
      const update = await executeQuery(`UPDATE items SET id = 10 WHERE id = 1 RETURNING id, name`)
      // THEN: assertion
      expect(update.rows[0]).toMatchObject({ id: 10, name: 'Item 1' })

      // Updated primary key is persisted
      const select = await executeQuery(`SELECT id FROM items WHERE name = 'Item 1'`)
      // THEN: assertion
      expect(select.rows[0]).toMatchObject({ id: 10 })

      // Primary key cannot be updated to duplicate value
      // THEN: assertion
      await expect(executeQuery(`UPDATE items SET id = 2 WHERE id = 10`)).rejects.toThrow(
        /duplicate key value violates unique constraint/
      )

      // Original ID no longer exists after update
      const oldId = await executeQuery(`SELECT COUNT(*) as count FROM items WHERE id = 1`)
      // THEN: assertion
      expect(oldId.rows[0]).toMatchObject({ count: '0' })
    }
  )

  test(
    'APP-TABLES-PRIMARYKEY-007: should use BIGINT for larger auto-increment range with BIGSERIAL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with BIGSERIAL primary key for large datasets
      // WHEN: table is created with bigint id
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 7,
            name: 'logs',
            primaryKey: {
              type: 'bigserial', // BIGSERIAL instead of default SERIAL
            },
            fields: [
              {
                id: 1,
                name: 'message',
                type: 'long-text',
              },
              {
                id: 2,
                name: 'created_at',
                type: 'created-at',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(`INSERT INTO logs (message) VALUES ('Log 1'), ('Log 2')`)

      // THEN: PostgreSQL uses BIGINT (8 bytes) for larger auto-increment range

      // id column is BIGINT type
      const column = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='logs' AND column_name='id'`
      )
      // THEN: assertion
      expect(column.rows[0]).toMatchObject({ column_name: 'id', data_type: 'bigint' })

      // BIGSERIAL generates sequential values
      const ids = await executeQuery(`SELECT id FROM logs ORDER BY id`)
      // THEN: assertion
      expect(ids.rows).toEqual([{ id: '1' }, { id: '2' }])

      // Primary key constraint exists
      const constraint = await executeQuery(
        `SELECT constraint_name FROM information_schema.table_constraints WHERE table_name='logs' AND constraint_type='PRIMARY KEY'`
      )
      // THEN: assertion
      expect(constraint.rows[0]).toMatchObject({ constraint_name: 'logs_pkey' })

      // BIGINT supports range up to 2^63-1 (vs INTEGER 2^31-1)
      const byteSize = await executeQuery(
        `SELECT pg_column_size(id) as byte_size FROM logs LIMIT 1`
      )
      // THEN: assertion
      expect(byteSize.rows[0]).toMatchObject({ byte_size: 8 })
    }
  )

  test(
    'APP-TABLES-PRIMARYKEY-008: should create PRIMARY KEY constraint on all specified columns with 3-column composite key',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: composite primary key with more than 2 fields
      // WHEN: table is created with 3-column primary key
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 8,
            name: 'events_log',
            primaryKey: {
              type: 'composite',
              fields: ['tenant_id', 'user_id', 'timestamp'], // 3-column composite primary key
            },
            fields: [
              {
                id: 1,
                name: 'tenant_id',
                type: 'integer',
                required: true,
              },
              {
                id: 2,
                name: 'user_id',
                type: 'integer',
                required: true,
              },
              {
                id: 3,
                name: 'timestamp',
                type: 'integer', // Use integer to represent timestamp (test is about composite PK, not timestamp functionality)
                required: true,
              },
              {
                id: 4,
                name: 'action',
                type: 'single-line-text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO events_log (tenant_id, user_id, timestamp, action) VALUES (1, 1, 1000, 'login'), (1, 1, 1100, 'logout')`
      )

      // THEN: PostgreSQL creates PRIMARY KEY constraint on all specified columns

      // Composite primary key includes all 3 columns
      const keyCount = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.key_column_usage WHERE table_name='events_log' AND constraint_name='events_log_pkey'`
      )
      // THEN: assertion
      expect(keyCount.rows[0]).toMatchObject({ count: '3' })

      // Same tenant and user allowed at different timestamps
      const sameUserTenant = await executeQuery(
        `SELECT COUNT(*) as count FROM events_log WHERE tenant_id = 1 AND user_id = 1`
      )
      // THEN: assertion
      expect(sameUserTenant.rows[0]).toMatchObject({ count: '2' })

      // Duplicate composite key rejected (same timestamp 1000 as first row)
      // THEN: assertion
      await expect(
        executeQuery(
          `INSERT INTO events_log (tenant_id, user_id, timestamp, action) VALUES (1, 1, 1000, 'duplicate')`
        )
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      // Different timestamp allows same tenant and user
      const newRow = await executeQuery(
        `INSERT INTO events_log (tenant_id, user_id, timestamp, action) VALUES (1, 1, 1200, 'update') RETURNING action`
      )
      // THEN: assertion
      expect(newRow.rows[0]).toMatchObject({ action: 'update' })
    }
  )

  // ============================================================================
  // Phase: Error Configuration Validation Tests (009-010)
  // ============================================================================

  test(
    'APP-TABLES-PRIMARYKEY-009: should reject composite primary key referencing non-existent field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Composite primary key referencing non-existent field
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              primaryKey: {
                type: 'composite',
                fields: ['tenant_id', 'user_id'], // Neither field exists!
              },
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
              ],
            },
          ],
        })
      ).rejects.toThrow(/field.*tenant_id.*not found|primary key.*references.*non-existent.*field/i)
    }
  )

  test(
    'APP-TABLES-PRIMARYKEY-010: should reject composite primary key with duplicate field references',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Composite primary key with same field listed twice
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              primaryKey: {
                type: 'composite',
                fields: ['tenant_id', 'tenant_id'], // Duplicate field!
              },
              fields: [
                { id: 1, name: 'tenant_id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*field|primary key.*field.*unique/i)
    }
  )

  // ==========================================================================
  // A COMPOSITE PRIMARY KEY LEAVES THE TABLE WITH NO `id` COLUMN
  //
  // Declaring `primaryKey: { type: 'composite', … }` over a field not called
  // `id` means the table has no `id` column at all — every other composite-key
  // spec above proves that is a supported shape. But the records list applies
  // an unconditional default sort, ` ORDER BY "id" ASC`
  // (`DEFAULT_ORDER_BY_CLAUSE` in `aggregation-helpers.ts`), whenever the caller
  // passes no `?sort=`. On such a table that clause has no column to name, so the read orders by
  // something else.
  //
  // Wrapped in `eachDialect` because the two dialects DISAGREE about a missing sort column:
  // PostgreSQL raises SQLSTATE 42703 (`undefined_column`), while SQLite reinterprets the
  // unresolvable double-quoted `"id"` as a STRING LITERAL, making the clause a constant — so it
  // sorts by nothing, returns 200, and looks correct. A SQLite-only spec could not fail.
  //
  // The list is asserted through the HTTP route rather than `executeQuery`,
  // because the clause is added by the route's read path; a raw SELECT would
  // never emit it and the spec could not fail.
  // ==========================================================================
  eachDialect('APP-TABLES-PRIMARYKEY-011', (dialect) => {
    test(
      'APP-TABLES-PRIMARYKEY-011: should list records of a composite-key table that has no id column, with no explicit sort',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a table keyed on `campaign_no`, so no `id` column exists
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'campaigns',
                fields: [
                  { id: 1, name: 'campaign_no', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['campaign_no'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await executeQuery("INSERT INTO campaigns (campaign_no, title) VALUES (2, 'Summer')")
        await executeQuery("INSERT INTO campaigns (campaign_no, title) VALUES (1, 'Spring')")

        // WHEN: the records are listed with NO `?sort=`, so the default clause applies
        const res = await request.get('/api/tables/campaigns/records')

        // THEN: the read succeeds and returns both rows.
        expect(res.status()).toBe(200)
        const body = (await res.json()) as {
          records: readonly { fields: Record<string, unknown> }[]
        }
        expect(body.records).toHaveLength(2)
        expect(body.records.map((r) => r.fields['title']).sort()).toEqual(['Spring', 'Summer'])
      }
    )
  })

  test(
    'APP-TABLES-PRIMARYKEY-016: should give a record created without an id, in a table SQLite creates or rebuilds, a UUID in the 8-4-4-4-12 form PostgreSQL gives, for a UUID key and a text key, through the records API and through SQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a SQLite app keyed by UUID for its contacts and its deals (the
      // deals carry a count, so their rows are written through the table's
      // view), and by text for its workspaces, none of them given an id
      await startServerWithSchema(
        {
          name: 'studio-crm',
          tables: [
            {
              id: 1,
              name: 'contacts',
              primaryKey: { type: 'uuid' },
              fields: [{ id: 1, name: 'full_name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all' },
            },
            {
              id: 2,
              name: 'deals',
              primaryKey: { type: 'uuid' },
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'notes',
                  type: 'relationship',
                  relatedTable: 'deal_notes',
                  relationType: 'one-to-many',
                },
                { id: 3, name: 'note_count', type: 'count', relationshipField: 'notes' },
              ],
              permissions: { read: 'all', create: 'all' },
            },
            {
              id: 3,
              name: 'deal_notes',
              fields: [
                { id: 1, name: 'body', type: 'long-text' },
                {
                  id: 2,
                  name: 'deal',
                  type: 'relationship',
                  relatedTable: 'deals',
                  relationType: 'many-to-one',
                },
              ],
              permissions: { read: 'all', create: 'all' },
            },
            {
              id: 4,
              name: 'workspaces',
              primaryKey: { type: 'text' },
              fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all' },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

      // WHEN: a contact, a deal and a workspace are created through the
      // records API without an id
      const contact = await request.post('/api/tables/contacts/records', {
        data: { fields: { full_name: 'Noor Haddad' } },
      })
      const deal = await request.post('/api/tables/deals/records', {
        data: { fields: { title: 'Brand refresh 2027' } },
      })
      const workspace = await request.post('/api/tables/workspaces/records', {
        data: { fields: { label: 'Lyon studio' } },
      })

      // THEN: each is created with an id in the 8-4-4-4-12 form
      expect(contact.status()).toBe(201)
      expect(deal.status()).toBe(201)
      expect(workspace.status()).toBe(201)
      const contactId = ((await contact.json()) as { readonly id: string }).id
      expect(contactId).toMatch(uuidV4)
      expect(((await deal.json()) as { readonly id: string }).id).toMatch(uuidV4)
      expect(((await workspace.json()) as { readonly id: string }).id).toMatch(uuidV4)

      // AND: the contact is read back on that id
      const read = await request.get(`/api/tables/contacts/records/${contactId}`)
      expect(read.status()).toBe(200)

      // WHEN: rows are inserted through SQL without an id
      await executeQuery([
        "INSERT INTO contacts (full_name) VALUES ('Aiko Mori')",
        "INSERT INTO deals (title) VALUES ('Website audit')",
        "INSERT INTO workspaces (label) VALUES ('Annecy studio')",
      ])

      // THEN: the table's own default gives them the same form
      for (const [table, column, value] of [
        ['contacts', 'full_name', 'Aiko Mori'],
        ['deals', 'title', 'Website audit'],
        ['workspaces', 'label', 'Annecy studio'],
      ] as const) {
        const row = await executeQuery(`SELECT id FROM ${table} WHERE ${column} = '${value}'`)
        expect(String(row.rows[0]?.id), `${table}: an id from the SQLite default`).toMatch(uuidV4)
      }
    }
  )

  test(
    'APP-TABLES-FIELDS-001: should be accepted when validating input with at least 1 items',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: user provides fields with at least 1 items
      // WHEN: validating input
      // THEN: array should be accepted

      // Valid: Single field
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                {
                  id: 1,
                  name: 'email',
                  type: 'email',
                  required: true,
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()

      // Verify table was created with the field
      const columns = await executeQuery(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'email'`
      )
      // THEN: assertion
      expect(columns.rows[0]).toMatchObject({ column_name: 'email' })

      // Valid: Multiple fields
      // THEN: assertion
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                {
                  id: 1,
                  name: 'title',
                  type: 'single-line-text',
                  required: true,
                },
                {
                  id: 2,
                  name: 'price',
                  type: 'decimal',
                  precision: 10,
                },
                {
                  id: 3,
                  name: 'is_active',
                  type: 'checkbox',
                  default: true,
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()

      // Verify all fields were created
      const productColumns = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name = 'products' AND column_name IN ('id', 'title', 'price', 'is_active')`
      )
      // THEN: assertion
      expect(productColumns.rows[0]).toMatchObject({ count: '4' }) // 3 fields + auto id
    }
  )

  test(
    'APP-TABLES-FIELDS-002: should enforce minimum items when validating input with fewer than 1 items',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: user provides fields with fewer than 1 items
      // WHEN: validating input
      // THEN: error should enforce minimum items

      // Invalid: Empty fields array
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [{ id: 3, name: 'invalid_table', fields: [] }],
        })
      ).rejects.toThrow(
        // The non-empty check carries no Sovrium `message`, so the constraint line is Effect's own,
        // and pinning it would be pinning the vendor. The criterion is that an empty `fields` array
        // is REFUSED and the report says WHERE.
        /Sovrium refused this configuration[\s\S]*\btables\b[\s\S]*\bfields\b/
      )

      // Invalid: Missing fields property
      // THEN: assertion
      await expect(
        startServerWithSchema({
          name: 'test-app',
          // @ts-expect-error — testing invalid schema: fields: undefined
          tables: [{ id: 4, name: 'invalid_table', fields: undefined }],
        })
      ).rejects.toThrow()
    }
  )

  // ============================================================================
  // Phase: Error Configuration Validation Tests (003-014)
  // ============================================================================

  test(
    'APP-TABLES-FIELDS-003: should reject duplicate field IDs within same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table with duplicate field IDs
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email' }, // Duplicate ID!
                { id: 1, name: 'name', type: 'single-line-text' }, // Duplicate ID!
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*field.*id|field.*id.*must.*be.*unique/i)
    }
  )

  test(
    'APP-TABLES-FIELDS-004: should reject duplicate field names within same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table with duplicate field names
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email' }, // Duplicate name!
                { id: 2, name: 'email', type: 'single-line-text' }, // Duplicate name!
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*field.*name|field.*name.*must.*be.*unique/i)
    }
  )

  test(
    'APP-TABLES-FIELDS-005: should reject field name starting with number',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Field name starting with a number
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: '1invalid_field', type: 'single-line-text' }, // Starts with number!
              ],
            },
          ],
        })
      ).rejects.toThrow(/invalid.*field.*name|name.*must.*start.*letter|pattern/i)
    }
  )

  test(
    'APP-TABLES-FIELDS-006: should reject field name with special characters',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Field name with special characters
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'user-email!', type: 'email' }, // Special characters!
              ],
            },
          ],
        })
      ).rejects.toThrow(/invalid.*field.*name|name.*must.*match|pattern/i)
    }
  )

  test(
    'APP-TABLES-FIELDS-007: should reject field name exceeding maximum length',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Field name exceeding 63 characters (PostgreSQL identifier limit)
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      const longFieldName = 'f'.repeat(64) // 64 chars exceeds PostgreSQL limit
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 1, name: longFieldName, type: 'single-line-text' }],
            },
          ],
        })
      ).rejects.toThrow(
        // UNLIKE the cases above, this text IS Sovrium's: `columnIdentifierSchema`
        // attaches `message: 'Maximum length is 63 characters'`
        // (src/domain/kernel/sql/database-identifier.ts). It is the sentence an
        // operator reads, so pinning it verbatim is the contract, not fragility
        // — and it states the PostgreSQL limit the criterion is actually about.
        /Maximum length is 63 characters[\s\S]*\bfields\b[\s\S]*\bname\b/
      )
    }
  )

  test(
    'APP-TABLES-FIELDS-008: should reject empty field name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Empty field name
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: '', type: 'single-line-text' }, // Empty name!
              ],
            },
          ],
        })
      ).rejects.toThrow(
        // Also Sovrium's own text: `columnIdentifierSchema` attaches
        // `message: 'This field is required'` to the min-length check. Pinned
        // verbatim for the same reason as FIELDS-007.
        /This field is required[\s\S]*\bfields\b[\s\S]*\bname\b/
      )
    }
  )

  test(
    'APP-TABLES-FIELDS-009: should reject invalid field type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Field with invalid type
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                // Testing invalid field type (runtime validation)
                { id: 1, name: 'data', type: 'nonexistent-type' },
              ],
            },
          ],
        })
      ).rejects.toThrow(/unknown.*field.*type|invalid.*type/i)
    }
  )

  test(
    'APP-TABLES-FIELDS-010: should reject integer field with min greater than max',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Integer field with min > max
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
                {
                  id: 1,
                  name: 'quantity',
                  type: 'integer',
                  min: 500, // min > max!
                  max: 100,
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/min.*greater.*max|invalid.*range|min.*cannot.*exceed/i)
    }
  )

  test(
    'APP-TABLES-FIELDS-011: should reject decimal field with min greater than max',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Decimal field with min > max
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
                {
                  id: 1,
                  name: 'price',
                  type: 'decimal',
                  precision: 10,
                  min: 999.99, // min > max!
                  max: 0.01,
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/min.*greater.*max|invalid.*range|min.*cannot.*exceed/i)
    }
  )

  test(
    'APP-TABLES-FIELDS-012: should reject single-select field with empty options',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Single-select field with no options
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
                {
                  id: 1,
                  name: 'status',
                  type: 'single-select',
                  options: [], // Empty options!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
    }
  )

  test(
    'APP-TABLES-FIELDS-013: should reject multi-select field with empty options',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Multi-select field with no options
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
                {
                  id: 1,
                  name: 'tags',
                  type: 'multi-select',
                  options: [], // Empty options!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
    }
  )

  test(
    'APP-TABLES-FIELDS-014: should reject decimal field with negative precision',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Decimal field with negative precision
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
                {
                  id: 1,
                  name: 'price',
                  type: 'decimal',
                  precision: -5, // Negative precision!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(
        // No `message` is attached to the bound, so its wording is vendor text. What the criterion
        // means is that a negative `precision` is refused and the report points at that property.
        /Sovrium refused this configuration[\s\S]*\bprecision\b/
      )
    }
  )

  test(
    'APP-TABLES-FIELDS-015: should reject relationship field without relatedTable',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Relationship field missing relatedTable
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'posts',
              fields: [
                // Testing missing relatedTable (runtime validation)
                {
                  id: 1,
                  name: 'author_id',
                  type: 'relationship',
                  // relatedTable missing!
                  relationType: 'many-to-one',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(
        // Effect reports an absent required key as the bare words "Missing key", with the property
        // named only by the path line that follows, and that wording is its own. Assert the refusal
        // and that the report names `relatedTable`, which is the fact the author needs.
        /Sovrium refused this configuration[\s\S]*\brelatedTable\b/
      )
    }
  )

  test(
    'APP-TABLES-FIELDS-016: should accept relationship field without relationType (defaults to many-to-one)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // NOTE: This test behavior aligns with APP-TABLES-FIELD-TYPES-RELATIONSHIP-017
      // which demonstrates that relationType defaults to 'many-to-one' when missing
      // GIVEN: Relationship field missing relationType
      // WHEN: Attempting to start server with schema
      // THEN: Should succeed with default relationType of 'many-to-one'
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
            {
              id: 2,
              name: 'posts',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                // Testing missing relationType (should default to many-to-one)
                {
                  id: 2,
                  name: 'author_id',
                  type: 'relationship',
                  relatedTable: 'users',
                  // relationType omitted - should default to 'many-to-one'
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-TABLES-FIELDS-017: should boot and store records in fields whose names are SQL keywords, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
      // GIVEN: a sensor log whose second field is named `values` (a reading's
      // measured values) or `window` (its sampling window) — legal field names
      // that are also SQL keywords. Each is booted alone, on each engine, so a
      // failure names the word and the engine it belongs to.
      const sensorLogApp = (keyword: 'values' | 'window') => ({
        name: 'sensor-log',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
        tables: [
          {
            id: 1,
            name: 'readings',
            fields: [
              { id: 1, name: 'sensor', type: 'single-line-text' as const, required: true },
              { id: 2, name: keyword, type: 'single-line-text' as const },
            ],
          },
        ],
      })
      const sample = { values: '21.5;21.7;22.0', window: '15 min' } as const

      const outcomes: Record<string, string> = {}
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        for (const keyword of ['values', 'window'] as const) {
          // WHEN: the app boots on this engine and an admin stores a reading
          const outcome = `${databaseEngine}:${keyword}`
          try {
            await startServerWithSchema(sensorLogApp(keyword), { databaseEngine })
          } catch {
            outcomes[outcome] = 'did not boot'
            continue
          }
          await createAuthenticatedAdmin({
            email: `ines.${outcome.replace(':', '.')}@sensors.example`,
          })
          const created = await request.post('/api/tables/readings/records', {
            data: { fields: { sensor: 'Boiler room', [keyword]: sample[keyword] } },
          })
          // The second boot on an engine reuses its database, so the reading is
          // found by the value it stores rather than by the table's row count
          const stored = await executeQuery(
            `SELECT COUNT(*) as count FROM readings WHERE "${keyword}" = '${sample[keyword]}'`
          )
          outcomes[outcome] =
            created.status() === 201 && Number(stored.count) === 1
              ? 'stored'
              : `create answered ${created.status()}: ${(await created.text()).slice(0, 200)}`
        }
      }

      // THEN: the app boots and the reading is stored, for both words on both engines
      expect(outcomes).toEqual({
        'sqlite:values': 'stored',
        'sqlite:window': 'stored',
        'postgres:values': 'stored',
        'postgres:window': 'stored',
      })
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Generated from 26 @spec tests.
  // Single-boot strategy: union all happy-path tables/fields into ONE Setup
  // step. The 16 schema-validation-throw steps keep their own per-test
  // startServerWithSchema() call because the call IS the test (the schema is
  // intentionally invalid and never produces a running server).
  // ============================================================================
  test(
    'APP-TABLES-PK-FIELDS-REGRESSION: developer can complete full primary key and fields workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // PERFORMANCE: This @regression test is process-spawn-bound and CANNOT
      // be consolidated further from within this spec file. The happy path is
      // already a single unioned boot. The 16 invalid-schema rejection steps
      // each need their OWN distinct invalid schema — schema decoding rejects
      // atomically on the first error, so two invalid tables cannot share one
      // spawn. `startCliServer` (specs/fixtures/server.ts) retries a boot only on a TRANSIENT
      // startup signature, so each rejection step spawns the CLI exactly once (~16 cold-start
      // spawns plus the happy-path boot). The 240s timeout leaves room for those spawns under
      // 6-worker contention.
      test.setTimeout(240_000)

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
            // PK-001: auto-increment SERIAL primary key
            {
              id: 1,
              name: 'pk_001_users',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // PK-002: UUID primary key
            {
              id: 2,
              name: 'pk_002_sessions',
              primaryKey: { type: 'uuid' },
              fields: [
                { id: 1, name: 'user_id', type: 'integer' },
                { id: 2, name: 'created_at', type: 'created-at' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // PK-003: composite primary key (tenant_id, user_id)
            {
              id: 3,
              name: 'pk_003_tenant_users',
              primaryKey: { type: 'composite', fields: ['tenant_id', 'user_id'] },
              fields: [
                { id: 1, name: 'tenant_id', type: 'integer', required: true },
                { id: 2, name: 'user_id', type: 'integer', required: true },
                { id: 3, name: 'name', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // PK-004: NOT NULL on primary key (default SERIAL)
            {
              id: 4,
              name: 'pk_004_products',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // PK-005: automatic UNIQUE index for primary key
            {
              id: 5,
              name: 'pk_005_orders',
              fields: [
                { id: 1, name: 'customer_id', type: 'integer' },
                { id: 2, name: 'total', type: 'decimal' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // PK-006: explicit INTEGER primary key (composite[id])
            {
              id: 6,
              name: 'pk_006_items',
              primaryKey: { type: 'composite', fields: ['id'] },
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // PK-007: BIGSERIAL primary key
            {
              id: 7,
              name: 'pk_007_logs',
              primaryKey: { type: 'bigserial' },
              fields: [
                { id: 1, name: 'message', type: 'long-text' },
                { id: 2, name: 'created_at', type: 'created-at' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // PK-008: 3-column composite primary key
            {
              id: 8,
              name: 'pk_008_audit_log',
              primaryKey: {
                type: 'composite',
                fields: ['tenant_id', 'user_id', 'timestamp'],
              },
              fields: [
                { id: 1, name: 'tenant_id', type: 'integer', required: true },
                { id: 2, name: 'user_id', type: 'integer', required: true },
                { id: 3, name: 'timestamp', type: 'integer', required: true },
                { id: 4, name: 'action', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // PK-011: composite key on a field NOT called `id`, so the table
            // has no `id` column for the records list's default sort to name.
            {
              id: 20,
              name: 'pk_011_campaigns',
              primaryKey: { type: 'composite', fields: ['campaign_no'] },
              fields: [
                { id: 1, name: 'campaign_no', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // FIELDS-001a: single required email field
            {
              id: 9,
              name: 'pk_fields_001a_users',
              fields: [{ id: 1, name: 'email', type: 'email', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // FIELDS-001b: multiple fields (text, decimal, checkbox)
            {
              id: 10,
              name: 'pk_fields_001b_products',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'price', type: 'decimal', precision: 10 },
                { id: 3, name: 'is_active', type: 'checkbox', default: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // FIELDS-016: relationship field defaulting to many-to-one
            {
              id: 11,
              name: 'pk_fields_016_users',
              primaryKey: { type: 'composite', fields: ['id'] },
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 12,
              name: 'pk_fields_016_posts',
              primaryKey: { type: 'composite', fields: ['id'] },
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'author_id',
                  type: 'relationship',
                  relatedTable: 'pk_fields_016_users',
                  // relationType omitted - defaults to 'many-to-one'
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // FIELDS-017: field names that are SQL keywords
            {
              id: 13,
              name: 'pk_fields_017_readings',
              fields: [
                { id: 1, name: 'sensor', type: 'single-line-text', required: true },
                { id: 2, name: 'values', type: 'single-line-text' },
                { id: 3, name: 'window', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
      })

      await test.step('APP-TABLES-PRIMARYKEY-001: Generate sequential INTEGER values automatically with aut...', async () => {
        // GIVEN: table configuration with auto-increment primary key (SERIAL)
        // WHEN: inserting records into the SERIAL-keyed table
        await executeQuery(`INSERT INTO pk_001_users (name) VALUES ('Alice'), ('Bob'), ('Charlie')`)

        // THEN: PostgreSQL generates sequential INTEGER values automatically

        // Primary key constraint exists
        const constraint = await executeQuery(
          `SELECT constraint_name FROM information_schema.table_constraints WHERE table_name='pk_001_users' AND constraint_type='PRIMARY KEY'`
        )
        expect(constraint.rows[0]).toMatchObject({ constraint_name: 'pk_001_users_pkey' })

        // id column is SERIAL (integer with sequence)
        const column = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='pk_001_users' AND column_name='id'`
        )
        expect(column.rows[0]).toMatchObject({ column_name: 'id', data_type: 'integer' })

        // Auto-increment generates sequential IDs
        const ids = await executeQuery(`SELECT id FROM pk_001_users ORDER BY id`)
        expect(ids.rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }])

        // Duplicate ID rejected (UNIQUE constraint)
        await expect(
          executeQuery(`INSERT INTO pk_001_users (id, name) VALUES (1, 'Duplicate')`)
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-PRIMARYKEY-002: Generate UUID values using gen_random_uuid() with UUID pr...', async () => {
        // GIVEN: table configuration with UUID primary key
        // WHEN: inserting records into the UUID-keyed table
        await executeQuery(`INSERT INTO pk_002_sessions (user_id) VALUES (1), (2), (3)`)

        // THEN: PostgreSQL generates UUID values using gen_random_uuid()

        // Primary key constraint exists
        const constraint = await executeQuery(
          `SELECT constraint_name FROM information_schema.table_constraints WHERE table_name='pk_002_sessions' AND constraint_type='PRIMARY KEY'`
        )
        expect(constraint.rows[0]).toMatchObject({ constraint_name: 'pk_002_sessions_pkey' })

        // id column is UUID type
        const column = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='pk_002_sessions' AND column_name='id'`
        )
        expect(column.rows[0]).toMatchObject({ column_name: 'id', data_type: 'uuid' })

        // UUID values are generated automatically
        const count = await executeQuery(
          `SELECT COUNT(*) as count FROM pk_002_sessions WHERE id IS NOT NULL`
        )
        expect(count.rows[0]).toMatchObject({ count: '3' })

        // UUID values are unique
        const uniqueCount = await executeQuery(
          `SELECT COUNT(DISTINCT id) as unique_count FROM pk_002_sessions`
        )
        expect(uniqueCount.rows[0]).toMatchObject({ unique_count: '3' })
      })

      await test.step('APP-TABLES-PRIMARYKEY-003: Create PRIMARY KEY constraint on both columns with compos...', async () => {
        // GIVEN: table configuration with composite primary key (tenant_id, user_id)
        // WHEN: inserting records into the composite-keyed table
        await executeQuery(
          `INSERT INTO pk_003_tenant_users (tenant_id, user_id, name) VALUES (1, 1, 'Alice'), (1, 2, 'Bob'), (2, 1, 'Charlie')`
        )

        // THEN: PostgreSQL creates PRIMARY KEY constraint on both columns

        // Composite primary key constraint exists
        const constraint = await executeQuery(
          `SELECT constraint_name FROM information_schema.table_constraints WHERE table_name='pk_003_tenant_users' AND constraint_type='PRIMARY KEY'`
        )
        expect(constraint.rows[0]).toMatchObject({ constraint_name: 'pk_003_tenant_users_pkey' })

        // Primary key includes both columns
        const keyCount = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.key_column_usage WHERE table_name='pk_003_tenant_users' AND constraint_name='pk_003_tenant_users_pkey'`
        )
        expect(keyCount.rows[0]).toMatchObject({ count: '2' })

        // Same user_id allowed in different tenants
        const sameUser = await executeQuery(
          `SELECT COUNT(*) as count FROM pk_003_tenant_users WHERE user_id = 1`
        )
        expect(sameUser.rows[0]).toMatchObject({ count: '2' })

        // Duplicate composite key rejected
        await expect(
          executeQuery(
            `INSERT INTO pk_003_tenant_users (tenant_id, user_id, name) VALUES (1, 1, 'Duplicate')`
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-PRIMARYKEY-004: Reject NULL values in primary key column', async () => {
        // GIVEN: primary key column with NOT NULL constraint
        // WHEN: attempting to insert NULL value
        await executeQuery(`INSERT INTO pk_004_products (name) VALUES ('Product 1')`)

        // THEN: PostgreSQL rejects NULL values in primary key column

        // Primary key column is NOT NULL
        const nullable = await executeQuery(
          `SELECT is_nullable FROM information_schema.columns WHERE table_name='pk_004_products' AND column_name='id'`
        )
        expect(nullable.rows[0]).toMatchObject({ is_nullable: 'NO' })

        // NULL value in primary key rejected
        await expect(
          executeQuery(`INSERT INTO pk_004_products (id, name) VALUES (NULL, 'Product 2')`)
        ).rejects.toThrow(
          /null value in column "id" of relation "pk_004_products" violates not-null constraint/
        )

        // Valid auto-generated ID succeeds
        const result = await executeQuery(
          `INSERT INTO pk_004_products (name) VALUES ('Product 2') RETURNING id`
        )
        expect(result.rows[0]).toMatchObject({ id: 2 })
      })

      await test.step('APP-TABLES-PRIMARYKEY-005: Automatically create index for primary key constraint', async () => {
        // GIVEN: primary key creates automatic UNIQUE index
        // WHEN: inserting record into a SERIAL-keyed table
        await executeQuery(`INSERT INTO pk_005_orders (customer_id, total) VALUES (1, 99.99)`)

        // THEN: PostgreSQL automatically creates index for primary key constraint

        // Primary key index automatically created
        const index = await executeQuery(
          `SELECT indexname FROM pg_indexes WHERE tablename='pk_005_orders' AND indexname='pk_005_orders_pkey'`
        )
        expect(index.rows[0]).toMatchObject({ indexname: 'pk_005_orders_pkey' })

        // Index is unique
        const indexDef = await executeQuery(
          `SELECT indexdef FROM pg_indexes WHERE indexname='pk_005_orders_pkey'`
        )
        expect(indexDef.rows[0]).toMatchObject({
          indexdef:
            'CREATE UNIQUE INDEX pk_005_orders_pkey ON public.pk_005_orders USING btree (id)',
        })

        // Primary key lookup uses index (fast)
        const lookup = await executeQuery(`SELECT customer_id FROM pk_005_orders WHERE id = 1`)
        expect(lookup.rows[0]).toMatchObject({ customer_id: 1 })
      })

      await test.step('APP-TABLES-PRIMARYKEY-006: Allow UPDATE but new value must remain unique', async () => {
        // GIVEN: existing record with primary key (explicit INTEGER, not auto-increment)
        // WHEN: attempting to update primary key value
        await executeQuery(
          `INSERT INTO pk_006_items (id, name) VALUES (1, 'Item 1'), (2, 'Item 2'), (3, 'Item 3')`
        )

        // THEN: PostgreSQL allows UPDATE but new value must remain unique

        // Primary key can be updated to unique value
        const update = await executeQuery(
          `UPDATE pk_006_items SET id = 10 WHERE id = 1 RETURNING id, name`
        )
        expect(update.rows[0]).toMatchObject({ id: 10, name: 'Item 1' })

        // Updated primary key is persisted
        const select = await executeQuery(`SELECT id FROM pk_006_items WHERE name = 'Item 1'`)
        expect(select.rows[0]).toMatchObject({ id: 10 })

        // Primary key cannot be updated to duplicate value
        await expect(executeQuery(`UPDATE pk_006_items SET id = 2 WHERE id = 10`)).rejects.toThrow(
          /duplicate key value violates unique constraint/
        )

        // Original ID no longer exists after update
        const oldId = await executeQuery(`SELECT COUNT(*) as count FROM pk_006_items WHERE id = 1`)
        expect(oldId.rows[0]).toMatchObject({ count: '0' })
      })

      await test.step('APP-TABLES-PRIMARYKEY-007: Use BIGINT for larger auto-increment range with BIGSERIAL', async () => {
        // GIVEN: table with BIGSERIAL primary key for large datasets
        // WHEN: inserting records into the BIGSERIAL-keyed table
        await executeQuery(`INSERT INTO pk_007_logs (message) VALUES ('Log 1'), ('Log 2')`)

        // THEN: PostgreSQL uses BIGINT (8 bytes) for larger auto-increment range

        // id column is BIGINT type
        const column = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='pk_007_logs' AND column_name='id'`
        )
        expect(column.rows[0]).toMatchObject({ column_name: 'id', data_type: 'bigint' })

        // BIGSERIAL generates sequential values
        const ids = await executeQuery(`SELECT id FROM pk_007_logs ORDER BY id`)
        expect(ids.rows).toEqual([{ id: '1' }, { id: '2' }])

        // Primary key constraint exists
        const constraint = await executeQuery(
          `SELECT constraint_name FROM information_schema.table_constraints WHERE table_name='pk_007_logs' AND constraint_type='PRIMARY KEY'`
        )
        expect(constraint.rows[0]).toMatchObject({ constraint_name: 'pk_007_logs_pkey' })

        // BIGINT supports range up to 2^63-1 (vs INTEGER 2^31-1)
        const byteSize = await executeQuery(
          `SELECT pg_column_size(id) as byte_size FROM pk_007_logs LIMIT 1`
        )
        expect(byteSize.rows[0]).toMatchObject({ byte_size: 8 })
      })

      await test.step('APP-TABLES-PRIMARYKEY-008: Create PRIMARY KEY constraint on all specified columns wi...', async () => {
        // GIVEN: composite primary key with more than 2 fields
        // WHEN: inserting records into the 3-column-keyed table
        await executeQuery(
          `INSERT INTO pk_008_audit_log (tenant_id, user_id, timestamp, action) VALUES (1, 1, 1000, 'login'), (1, 1, 1100, 'logout')`
        )

        // THEN: PostgreSQL creates PRIMARY KEY constraint on all specified columns

        // Composite primary key includes all 3 columns
        const keyCount = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.key_column_usage WHERE table_name='pk_008_audit_log' AND constraint_name='pk_008_audit_log_pkey'`
        )
        expect(keyCount.rows[0]).toMatchObject({ count: '3' })

        // Same tenant and user allowed at different timestamps
        const sameUserTenant = await executeQuery(
          `SELECT COUNT(*) as count FROM pk_008_audit_log WHERE tenant_id = 1 AND user_id = 1`
        )
        expect(sameUserTenant.rows[0]).toMatchObject({ count: '2' })

        // Duplicate composite key rejected (same timestamp 1000 as first row)
        await expect(
          executeQuery(
            `INSERT INTO pk_008_audit_log (tenant_id, user_id, timestamp, action) VALUES (1, 1, 1000, 'duplicate')`
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint/)

        // Different timestamp allows same tenant and user
        const newRow = await executeQuery(
          `INSERT INTO pk_008_audit_log (tenant_id, user_id, timestamp, action) VALUES (1, 1, 1200, 'update') RETURNING action`
        )
        expect(newRow.rows[0]).toMatchObject({ action: 'update' })
      })

      await test.step('APP-TABLES-PRIMARYKEY-011: List a composite-key table that has no id column, with no explicit sort', async () => {
        // GIVEN: `pk_011_campaigns` from the unioned Setup — keyed on
        // `campaign_no`, so it has no `id` column at all.
        await executeQuery(
          `INSERT INTO pk_011_campaigns (campaign_no, title) VALUES (2, 'Summer'), (1, 'Spring')`
        )

        // WHEN: listed with NO `?sort=`, so the default ` ORDER BY "id" ASC`
        // clause applies. THEN it succeeds — this regression runs on Postgres
        // (its `resetPublicSchema` is raw PG DDL), which is the dialect that
        // raises 42703 on the missing column rather than silently reading it as
        // a string literal the way SQLite does.
        const res = await request.get('/api/tables/pk_011_campaigns/records')
        expect(res.status()).toBe(200)
        const body = (await res.json()) as {
          records: readonly { fields: Record<string, unknown> }[]
        }
        expect(body.records).toHaveLength(2)
      })

      await test.step('APP-TABLES-FIELDS-001: Be accepted when validating input with at least 1 items', async () => {
        // GIVEN: user provides fields with at least 1 items (Setup already booted)
        // WHEN: validating input via the unioned Setup schema
        // THEN: arrays were accepted (Setup succeeded) and DB columns exist

        // Valid: Single field (pk_fields_001a_users.email)
        const columns = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name = 'pk_fields_001a_users' AND column_name = 'email'`
        )
        expect(columns.rows[0]).toMatchObject({ column_name: 'email' })

        // Valid: Multiple fields (pk_fields_001b_products.title, price, is_active + auto id)
        const productColumns = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name = 'pk_fields_001b_products' AND column_name IN ('id', 'title', 'price', 'is_active')`
        )
        expect(productColumns.rows[0]).toMatchObject({ count: '4' })
      })

      await test.step('APP-TABLES-FIELDS-016: Accept relationship field without relationType (defaults...', async () => {
        // NOTE: This test behavior aligns with APP-TABLES-FIELD-TYPES-RELATIONSHIP-017
        // which demonstrates that relationType defaults to 'many-to-one' when missing
        // GIVEN: Relationship field missing relationType (Setup already booted)
        // WHEN: Setup completed boot with pk_fields_016_posts.author_id -> pk_fields_016_users
        // THEN: Schema accepted (Setup succeeded) and the FK column exists with correct type
        const fkColumn = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='pk_fields_016_posts' AND column_name='author_id'`
        )
        expect(fkColumn.rows[0]).toMatchObject({ column_name: 'author_id' })

        // many-to-one default produces an FK constraint from posts.author_id to users.id
        const fkConstraint = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='pk_fields_016_posts' AND constraint_type='FOREIGN KEY'`
        )
        expect(Number(fkConstraint.rows[0].count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-FIELDS-017: Boot and store records in fields whose names are SQL keywords', async () => {
        // GIVEN: Setup booted a table whose fields are named `values` and `window`
        // WHEN: a reading is stored in both columns
        await executeQuery(
          `INSERT INTO pk_fields_017_readings (sensor, "values", "window") VALUES ('Boiler room', '21.5;21.7', '15 min')`
        )
        // THEN: it reads back from both columns
        const stored = await executeQuery(
          `SELECT "values" AS readings, "window" AS sampling FROM pk_fields_017_readings WHERE sensor = 'Boiler room'`
        )
        expect(stored.rows[0]).toMatchObject({ readings: '21.5;21.7', sampling: '15 min' })
      })

      // ---------------------------------------------------------------------
      // Validation-throw steps: each resets public schema first because the
      // SWS call IS the test and the invalid schema must not be diffed against
      // the prior Setup state (which would surface destructive-drop errors
      // before the intended validation error fires).
      // ---------------------------------------------------------------------

      await test.step('APP-TABLES-PRIMARYKEY-009: Reject composite primary key referencing non-existent field', async () => {
        await resetPublicSchema()
        // GIVEN: Composite primary key referencing non-existent field
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error (the SWS call IS the test)
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                primaryKey: {
                  type: 'composite',
                  fields: ['tenant_id', 'user_id'], // Neither field exists!
                },
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                ],
              },
            ],
          })
        ).rejects.toThrow(
          /field.*tenant_id.*not found|primary key.*references.*non-existent.*field/i
        )
      })

      await test.step('APP-TABLES-PRIMARYKEY-010: Reject composite primary key with duplicate field references', async () => {
        await resetPublicSchema()
        // GIVEN: Composite primary key with same field listed twice
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error (the SWS call IS the test)
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                primaryKey: {
                  type: 'composite',
                  fields: ['tenant_id', 'tenant_id'], // Duplicate field!
                },
                fields: [
                  { id: 1, name: 'tenant_id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*field|primary key.*field.*unique/i)
      })

      await test.step('APP-TABLES-FIELDS-002: Enforce minimum items when validating input with fewer th...', async () => {
        await resetPublicSchema()
        // GIVEN: user provides fields with fewer than 1 items
        // WHEN: validating input
        // THEN: error should enforce minimum items

        // Invalid: Empty fields array
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [{ id: 3, name: 'invalid_table', fields: [] }],
          })
        ).rejects.toThrow(
          // The non-empty check carries no Sovrium `message`, so the constraint line is Effect's
          // own, and pinning it would be pinning the vendor. The criterion is that an empty
          // `fields` array is REFUSED and the report says WHERE.
          /Sovrium refused this configuration[\s\S]*\btables\b[\s\S]*\bfields\b/
        )

        // Invalid: Missing fields property
        // THEN: assertion
        await expect(
          startServerWithSchema({
            name: 'test-app',
            // @ts-expect-error — testing invalid schema: fields: undefined
            tables: [{ id: 4, name: 'invalid_table', fields: undefined }],
          })
        ).rejects.toThrow()
      })

      await test.step('APP-TABLES-FIELDS-003: Reject duplicate field IDs within same table', async () => {
        await resetPublicSchema()
        // GIVEN: Table with duplicate field IDs
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 1, name: 'email', type: 'email' }, // Duplicate ID!
                  { id: 1, name: 'name', type: 'single-line-text' }, // Duplicate ID!
                ],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*field.*id|field.*id.*must.*be.*unique/i)
      })

      await test.step('APP-TABLES-FIELDS-004: Reject duplicate field names within same table', async () => {
        await resetPublicSchema()
        // GIVEN: Table with duplicate field names
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 1, name: 'email', type: 'email' }, // Duplicate name!
                  { id: 2, name: 'email', type: 'single-line-text' }, // Duplicate name!
                ],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*field.*name|field.*name.*must.*be.*unique/i)
      })

      await test.step('APP-TABLES-FIELDS-005: Reject field name starting with number', async () => {
        await resetPublicSchema()
        // GIVEN: Field name starting with a number
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 1, name: '1invalid_field', type: 'single-line-text' }, // Starts with number!
                ],
              },
            ],
          })
        ).rejects.toThrow(/invalid.*field.*name|name.*must.*start.*letter|pattern/i)
      })

      await test.step('APP-TABLES-FIELDS-006: Reject field name with special characters', async () => {
        await resetPublicSchema()
        // GIVEN: Field name with special characters
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 1, name: 'user-email!', type: 'email' }, // Special characters!
                ],
              },
            ],
          })
        ).rejects.toThrow(/invalid.*field.*name|name.*must.*match|pattern/i)
      })

      await test.step('APP-TABLES-FIELDS-007: Reject field name exceeding maximum length', async () => {
        await resetPublicSchema()
        // GIVEN: Field name exceeding 63 characters (PostgreSQL identifier limit)
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        const longFieldName = 'f'.repeat(64) // 64 chars exceeds PostgreSQL limit
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [{ id: 1, name: longFieldName, type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(
          // UNLIKE the cases above, this text IS Sovrium's: `columnIdentifierSchema`
          // attaches `message: 'Maximum length is 63 characters'`
          // (src/domain/kernel/sql/database-identifier.ts). It is the sentence an
          // operator reads, so pinning it verbatim is the contract, not fragility
          // — and it states the PostgreSQL limit the criterion is actually about.
          /Maximum length is 63 characters[\s\S]*\bfields\b[\s\S]*\bname\b/
        )
      })

      await test.step('APP-TABLES-FIELDS-008: Reject empty field name', async () => {
        await resetPublicSchema()
        // GIVEN: Empty field name
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 1, name: '', type: 'single-line-text' }, // Empty name!
                ],
              },
            ],
          })
        ).rejects.toThrow(
          // Also Sovrium's own text: `columnIdentifierSchema` attaches
          // `message: 'This field is required'` to the min-length check. Pinned
          // verbatim for the same reason as FIELDS-007.
          /This field is required[\s\S]*\bfields\b[\s\S]*\bname\b/
        )
      })

      await test.step('APP-TABLES-FIELDS-009: Reject invalid field type', async () => {
        await resetPublicSchema()
        // GIVEN: Field with invalid type
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  // Testing invalid field type (runtime validation)
                  { id: 1, name: 'data', type: 'nonexistent-type' },
                ],
              },
            ],
          })
        ).rejects.toThrow(/unknown.*field.*type|invalid.*type/i)
      })

      await test.step('APP-TABLES-FIELDS-010: Reject integer field with min greater than max', async () => {
        await resetPublicSchema()
        // GIVEN: Integer field with min > max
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
                  {
                    id: 1,
                    name: 'quantity',
                    type: 'integer',
                    min: 500, // min > max!
                    max: 100,
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/min.*greater.*max|invalid.*range|min.*cannot.*exceed/i)
      })

      await test.step('APP-TABLES-FIELDS-011: Reject decimal field with min greater than max', async () => {
        await resetPublicSchema()
        // GIVEN: Decimal field with min > max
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
                  {
                    id: 1,
                    name: 'price',
                    type: 'decimal',
                    precision: 10,
                    min: 999.99, // min > max!
                    max: 0.01,
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/min.*greater.*max|invalid.*range|min.*cannot.*exceed/i)
      })

      await test.step('APP-TABLES-FIELDS-012: Reject single-select field with empty options', async () => {
        await resetPublicSchema()
        // GIVEN: Single-select field with no options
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
                  {
                    id: 1,
                    name: 'status',
                    type: 'single-select',
                    options: [], // Empty options!
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
      })

      await test.step('APP-TABLES-FIELDS-013: Reject multi-select field with empty options', async () => {
        await resetPublicSchema()
        // GIVEN: Multi-select field with no options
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
                  {
                    id: 1,
                    name: 'tags',
                    type: 'multi-select',
                    options: [], // Empty options!
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
      })

      await test.step('APP-TABLES-FIELDS-014: Reject decimal field with negative precision', async () => {
        await resetPublicSchema()
        // GIVEN: Decimal field with negative precision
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
                  {
                    id: 1,
                    name: 'price',
                    type: 'decimal',
                    precision: -5, // Negative precision!
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(
          // No `message` is attached to the bound, so its wording is vendor text. What the
          // criterion means is that a negative `precision` is refused and the report points at that
          // property.
          /Sovrium refused this configuration[\s\S]*\bprecision\b/
        )
      })

      await test.step('APP-TABLES-FIELDS-015: Reject relationship field without relatedTable', async () => {
        await resetPublicSchema()
        // GIVEN: Relationship field missing relatedTable
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'posts',
                fields: [
                  // Testing missing relatedTable (runtime validation)
                  {
                    id: 1,
                    name: 'author_id',
                    type: 'relationship',
                    // relatedTable missing!
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(
          // Effect reports an absent required key as the bare words "Missing key", with the
          // property named only by the path line that follows, and that wording is its own. Assert
          // the refusal and that the report names `relatedTable`, which is the fact the author
          // needs.
          /Sovrium refused this configuration[\s\S]*\brelatedTable\b/
        )
      })

      // Last, because it boots SQLite: the steps above reset the PostgreSQL schema.
      await test.step('APP-TABLES-PRIMARYKEY-016: a record created without an id in a table SQLite creates gets a v4 UUID in the 8-4-4-4-12 form, for a uuid key, a view-backed uuid key and a text key', async () => {
        await startServerWithSchema(
          {
            name: 'studio-crm',
            tables: [
              {
                id: 1,
                name: 'contacts',
                primaryKey: { type: 'uuid' },
                fields: [{ id: 1, name: 'full_name', type: 'single-line-text' }],
                permissions: { read: 'all', create: 'all' },
              },
              {
                id: 2,
                name: 'deals',
                primaryKey: { type: 'uuid' },
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'notes',
                    type: 'relationship',
                    relatedTable: 'deal_notes',
                    relationType: 'one-to-many',
                  },
                  { id: 3, name: 'note_count', type: 'count', relationshipField: 'notes' },
                ],
                permissions: { read: 'all', create: 'all' },
              },
              {
                id: 3,
                name: 'deal_notes',
                fields: [
                  { id: 1, name: 'body', type: 'long-text' },
                  {
                    id: 2,
                    name: 'deal',
                    type: 'relationship',
                    relatedTable: 'deals',
                    relationType: 'many-to-one',
                  },
                ],
                permissions: { read: 'all', create: 'all' },
              },
              {
                id: 4,
                name: 'workspaces',
                primaryKey: { type: 'text' },
                fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
                permissions: { read: 'all', create: 'all' },
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        for (const [table, fields] of [
          ['contacts', { full_name: 'Noor Haddad' }],
          ['deals', { title: 'Brand refresh 2027' }],
          ['workspaces', { label: 'Lyon studio' }],
        ] as const) {
          const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
          expect(created.status()).toBe(201)
          expect(((await created.json()) as { readonly id: string }).id).toMatch(uuidV4)
        }
        await executeQuery([
          "INSERT INTO contacts (full_name) VALUES ('Aiko Mori')",
          "INSERT INTO deals (title) VALUES ('Website audit')",
          "INSERT INTO workspaces (label) VALUES ('Annecy studio')",
        ])
        for (const [table, column, value] of [
          ['contacts', 'full_name', 'Aiko Mori'],
          ['deals', 'title', 'Website audit'],
          ['workspaces', 'label', 'Annecy studio'],
        ] as const) {
          const row = await executeQuery(`SELECT id FROM ${table} WHERE ${column} = '${value}'`)
          expect(String(row.rows[0]?.id), `${table}: an id from the SQLite default`).toMatch(uuidV4)
        }
      })
    }
  )
})
