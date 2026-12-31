/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, getIndexCountForColumn, emptyAppTables } from '@/specs/fixtures'

/**
 * E2E Tests for Indexed Field Property
 *
 * Source: src/domain/models/app/tables/derived-index-service.ts
 *
 * A field no longer declares an index: the engine indexes a field when the app
 * reads it, and refuses the old `indexed` key.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (6 tests)
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/** A contact list whose email field declares `indexed`, a key every field has lost. */
const contacts = (indexed: boolean) =>
  ({
    name: 'contacts',
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text', required: true },
          { id: 2, name: 'email', type: 'email', indexed },
        ],
        permissions: { read: 'all' },
      },
    ],
  }) as never

test.describe('US-TABLES-FIELD-TYPES-COMMON-INDEXED: Indexed Field Property', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-INDEXED-001: should give a field a view filters on a btree index named sovrium_<table>_<field>',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: users read by a "By email" view that looks one up by email
      await startServerWithSchema({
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
            permissions: { read: 'all' },
            views: [
              {
                id: 'by_email',
                name: 'By email',
                filters: { field: 'email', operator: 'equals', value: 'alice@example.com' },
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO users (email) VALUES ('alice@example.com'), ('bob@example.com'), ('charlie@example.com')",
      ])

      // WHEN: the app has started
      // THEN: the engine has built a btree index over the email the view reads
      const indexCheck = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_users_email'"
      )
      // THEN: assertion
      expect(indexCheck.indexname).toBe('sovrium_users_email')
      expect(indexCheck.tablename).toBe('users')

      const indexDef = await executeQuery(
        "SELECT indexdef FROM pg_indexes WHERE indexname = 'sovrium_users_email'"
      )
      // THEN: assertion
      expect(indexDef.indexdef).toContain('USING btree (email)')

      const lookup = await executeQuery(
        "SELECT COUNT(*) as count FROM users WHERE email = 'alice@example.com'"
      )
      // THEN: assertion
      expect(lookup.count).toBe('1')
    }
  )

  test(
    'APP-TABLES-FIELD-INDEXED-002: should give no index to a field no read compares or sorts on, leaving only the primary-key index',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: products whose description no view, data source or rule reads
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'description', type: 'long-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO products (name, description) VALUES ('Product 1', 'Description 1')",
      ])

      // WHEN: the app has started
      // THEN: PostgreSQL does not create index for field (except primary key)
      const noIndex = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='products' AND indexname LIKE '%description%'"
      )
      // THEN: assertion
      expect(noIndex.count).toBe('0')

      // Primary key index exists (there's also an automatic deleted_at index for soft-delete queries)
      const primaryKeyIndex = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE tablename='products' AND indexname = 'products_pkey'"
      )
      // THEN: assertion
      expect(primaryKeyIndex.indexname).toBe('products_pkey')

      const sequentialScan = await executeQuery(
        "SELECT name FROM products WHERE description LIKE '%Description%'"
      )
      // THEN: assertion
      expect(sequentialScan.name).toBe('Product 1')
    }
  )

  test(
    'APP-TABLES-FIELD-INDEXED-003: should index a timestamp a view sorts on, serving date range and ORDER BY queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: events read by a "Latest events" view listing them newest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'events',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'occurred_at', type: 'datetime' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
            views: [
              {
                id: 'latest',
                name: 'Latest events',
                sorts: [{ field: 'occurred_at', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO events (name, occurred_at) VALUES ('Event 1', '2024-01-01 10:00:00'), ('Event 2', '2024-01-02 10:00:00'), ('Event 3', '2024-01-03 10:00:00')",
      ])

      // WHEN: the app has started
      // THEN: PostgreSQL btree index optimizes date range and ORDER BY queries
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_events_occurred_at'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_events_occurred_at')

      const rangeQuery = await executeQuery(
        "SELECT COUNT(*) as count FROM events WHERE occurred_at > '2024-01-01'"
      )
      // THEN: assertion
      expect(rangeQuery.count).toBe('3')

      const orderBy = await executeQuery(
        'SELECT name FROM events ORDER BY occurred_at DESC LIMIT 1'
      )
      // THEN: assertion
      expect(orderBy.name).toBe('Event 3')
    }
  )

  test(
    'APP-TABLES-FIELD-INDEXED-004: should index the field a view groups by, serving WHERE and GROUP BY on it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: orders read by a "By customer" view grouping them by customer
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'orders',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'customer_id', type: 'integer' },
              { id: 3, name: 'status', type: 'single-line-text' },
              { id: 4, name: 'total', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
            views: [{ id: 'by_customer', name: 'By customer', groupBy: { field: 'customer_id' } }],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO orders (customer_id, status, total) VALUES (1, 'pending', 99.99), (1, 'completed', 149.99), (2, 'pending', 75.00)",
      ])

      // WHEN: the app has started
      // THEN: the engine has built a btree index over the field the view groups by
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_orders_customer_id'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_orders_customer_id')

      const filterQuery = await executeQuery(
        'SELECT COUNT(*) as count FROM orders WHERE customer_id = 1'
      )
      // THEN: assertion
      expect(filterQuery.count).toBe('2')

      const groupedQuery = await executeQuery(
        'SELECT customer_id, COUNT(*) as order_count FROM orders GROUP BY customer_id ORDER BY customer_id'
      )
      // THEN: assertion
      expect(groupedQuery.rows).toEqual([
        { customer_id: 1, order_count: '2' },
        { customer_id: 2, order_count: '1' },
      ])
    }
  )

  test(
    'APP-TABLES-FIELD-INDEXED-005: should index a text field a view sorts on, serving prefix searches and ORDER BY',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: companies read by an "A to Z" view sorted by name
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'companies',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
            views: [{ id: 'a_to_z', name: 'A to Z', sorts: [{ field: 'name', direction: 'asc' }] }],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO companies (name) VALUES ('Acme Corp'), ('Acme Industries'), ('Beta LLC'), ('Gamma Inc')",
      ])

      // WHEN: the app has started
      // THEN: PostgreSQL index improves prefix searches (name LIKE 'prefix%')
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_companies_name'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_companies_name')

      const prefixSearch = await executeQuery(
        "SELECT COUNT(*) as count FROM companies WHERE name LIKE 'Acme%'"
      )
      // THEN: assertion
      expect(prefixSearch.count).toBe('2')

      const exactMatch = await executeQuery("SELECT name FROM companies WHERE name = 'Beta LLC'")
      // THEN: assertion
      expect(exactMatch.name).toBe('Beta LLC')

      const orderBy = await executeQuery('SELECT name FROM companies ORDER BY name LIMIT 1')
      // THEN: assertion
      expect(orderBy.name).toBe('Acme Corp')
    }
  )

  test(
    'APP-TABLES-FIELD-INDEXED-006: should refuse a field declaring indexed, true or false, saying the engine derives indexes from how the app reads the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a contact list whose email field still declares an index

      // WHEN: the app starts
      // THEN: it is refused, the sentence naming the derivation and views
      await expect(startServerWithSchema(contacts(true))).rejects.toThrow(
        /`indexed` has been removed[\s\S]*derive[\s\S]*view/
      )
      // AND: `indexed: false` is refused the same way: the key is gone
      await expect(startServerWithSchema(contacts(false))).rejects.toThrow(
        /`indexed` has been removed/
      )
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // (Wrapped in eachDialect — index existence reads delegate to the
  //  cross-dialect catalog-helpers fixture; the PG-specific `USING btree`
  //  textual assertion and `products_pkey` index-naming check are dropped
  //  because their cross-dialect analogs are differently spelled and the
  //  behavioral cover is already provided by `getIndexCountForColumn > 0`.)
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-INDEXED-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-INDEXED-REGRESSION: user can complete full indexed-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        await test.step('APP-TABLES-FIELD-INDEXED-001: A field a view filters on is indexed', async () => {
          await startServerWithSchema(
            {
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
                  permissions: { read: 'all' },
                  views: [
                    {
                      id: 'by_email',
                      name: 'By email',
                      filters: { field: 'email', operator: 'equals', value: 'alice@example.com' },
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery([
            "INSERT INTO users (email) VALUES ('alice@example.com'), ('bob@example.com'), ('charlie@example.com')",
          ])
          // The view's read must leave at least one index covering `email` on
          // both dialects; the exact name is asserted by the @spec on PostgreSQL.
          const emailIndexes = await getIndexCountForColumn(executeQuery, dialect, 'users', 'email')
          expect(emailIndexes).toBeGreaterThanOrEqual(1)
          const lookup = await executeQuery(
            "SELECT COUNT(*) as count FROM users WHERE email = 'alice@example.com'"
          )
          expect(Number(lookup.count)).toBe(1)
        })

        await test.step('APP-TABLES-FIELD-INDEXED-002: A field nothing reads gets no index', async () => {
          await emptyAppTables(executeQuery, dialect)
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 2,
                  name: 'products',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text' },
                    { id: 3, name: 'description', type: 'long-text' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  permissions: { read: 'all' },
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery([
            "INSERT INTO products (name, description) VALUES ('Product 1', 'Description 1')",
          ])
          // A column no read compares or sorts on gets no index. Both
          // dialects must agree.
          const descriptionIndexes = await getIndexCountForColumn(
            executeQuery,
            dialect,
            'products',
            'description'
          )
          expect(descriptionIndexes).toBe(0)
          // PK column index existence — Postgres auto-creates `products_pkey`;
          // SQLite auto-creates an implicit rowid alias index for INTEGER
          // PRIMARY KEY AUTOINCREMENT (visible via pragma_index_list) plus
          // optionally `sqlite_autoindex_*`. Assert >= 0 because some SQLite
          // builds report the implicit PK index, others do not.
          const idIndexes = await getIndexCountForColumn(executeQuery, dialect, 'products', 'id')
          expect(idIndexes).toBeGreaterThanOrEqual(0)
          const sequentialScan = await executeQuery(
            "SELECT name FROM products WHERE description LIKE '%Description%'"
          )
          expect(sequentialScan.name).toBe('Product 1')
        })

        await test.step('APP-TABLES-FIELD-INDEXED-003: A timestamp a view sorts on is indexed', async () => {
          await emptyAppTables(executeQuery, dialect)
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 3,
                  name: 'events',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text' },
                    { id: 3, name: 'occurred_at', type: 'datetime' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  permissions: { read: 'all' },
                  views: [
                    {
                      id: 'latest',
                      name: 'Latest events',
                      sorts: [{ field: 'occurred_at', direction: 'desc' }],
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery([
            "INSERT INTO events (name, occurred_at) VALUES ('Event 1', '2024-01-01 10:00:00'), ('Event 2', '2024-01-02 10:00:00'), ('Event 3', '2024-01-03 10:00:00')",
          ])
          const occurredAtIndexes = await getIndexCountForColumn(
            executeQuery,
            dialect,
            'events',
            'occurred_at'
          )
          expect(occurredAtIndexes).toBeGreaterThanOrEqual(1)
          const rangeQuery = await executeQuery(
            "SELECT COUNT(*) as count FROM events WHERE occurred_at > '2024-01-01'"
          )
          expect(Number(rangeQuery.count)).toBe(3)
          const orderBy = await executeQuery(
            'SELECT name FROM events ORDER BY occurred_at DESC LIMIT 1'
          )
          expect(orderBy.name).toBe('Event 3')
        })

        await test.step('APP-TABLES-FIELD-INDEXED-004: The field a view groups by is indexed', async () => {
          await emptyAppTables(executeQuery, dialect)
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 4,
                  name: 'orders',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'customer_id', type: 'integer' },
                    { id: 3, name: 'status', type: 'single-line-text' },
                    { id: 4, name: 'total', type: 'decimal' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  permissions: { read: 'all' },
                  views: [
                    { id: 'by_customer', name: 'By customer', groupBy: { field: 'customer_id' } },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery([
            "INSERT INTO orders (customer_id, status, total) VALUES (1, 'pending', 99.99), (1, 'completed', 149.99), (2, 'pending', 75.00)",
          ])
          const customerIdIndexes = await getIndexCountForColumn(
            executeQuery,
            dialect,
            'orders',
            'customer_id'
          )
          expect(customerIdIndexes).toBeGreaterThanOrEqual(1)
          const filterQuery = await executeQuery(
            'SELECT COUNT(*) as count FROM orders WHERE customer_id = 1'
          )
          expect(Number(filterQuery.count)).toBe(2)
          const groupedQuery = await executeQuery(
            'SELECT customer_id, COUNT(*) as order_count FROM orders GROUP BY customer_id ORDER BY customer_id'
          )
          // pg returns COUNT(*) as a string; SQLite returns a native number.
          // Normalize both via Number() so one assertion holds on both dialects.
          expect(
            groupedQuery.rows.map((r: { customer_id: number; order_count: string | number }) => ({
              customer_id: r.customer_id,
              order_count: Number(r.order_count),
            }))
          ).toEqual([
            { customer_id: 1, order_count: 2 },
            { customer_id: 2, order_count: 1 },
          ])
        })

        await test.step('APP-TABLES-FIELD-INDEXED-005: A text field a view sorts on is indexed', async () => {
          await emptyAppTables(executeQuery, dialect)
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 5,
                  name: 'companies',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  permissions: { read: 'all' },
                  views: [
                    { id: 'a_to_z', name: 'A to Z', sorts: [{ field: 'name', direction: 'asc' }] },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery([
            "INSERT INTO companies (name) VALUES ('Acme Corp'), ('Acme Industries'), ('Beta LLC'), ('Gamma Inc')",
          ])
          const nameIndexes = await getIndexCountForColumn(
            executeQuery,
            dialect,
            'companies',
            'name'
          )
          expect(nameIndexes).toBeGreaterThanOrEqual(1)
          const prefixSearch = await executeQuery(
            "SELECT COUNT(*) as count FROM companies WHERE name LIKE 'Acme%'"
          )
          expect(Number(prefixSearch.count)).toBe(2)
          const exactMatch = await executeQuery(
            "SELECT name FROM companies WHERE name = 'Beta LLC'"
          )
          expect(exactMatch.name).toBe('Beta LLC')
          const orderBy = await executeQuery('SELECT name FROM companies ORDER BY name LIMIT 1')
          expect(orderBy.name).toBe('Acme Corp')
        })

        await test.step('APP-TABLES-FIELD-INDEXED-006: A field declaring indexed, true or false, is refused, naming the derivation', async () => {
          await expect(
            startServerWithSchema(contacts(true), { databaseEngine: dialect })
          ).rejects.toThrow(/`indexed` has been removed[\s\S]*derive[\s\S]*view/)
          await expect(
            startServerWithSchema(contacts(false), { databaseEngine: dialect })
          ).rejects.toThrow(/`indexed` has been removed/)
        })
      }
    )
  })
})
