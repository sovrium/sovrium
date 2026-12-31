/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

// Stays on the spawned server: it boots SQLite, and in-process the first engine a worker boots stays bound to its repositories.

/**
 * E2E Tests for Index and View Migrations
 *
 * Source: src/domain/models/app/table/index.ts (Effect Schema)
 *
 * Covers field and table unique constraints, derived indexes, views and materialized
 * views.
 */

// Each step works against a fresh public schema. The consolidated regression
// reuses one test database, so we drop user tables/views between steps to
// avoid cross-step schema collisions (the per-step schemas are intentionally
// incompatible). Auth/system schemas are untouched.
const resetPublicSchema = async (executeQuery: (queries: string[]) => Promise<unknown>) => {
  await executeQuery([
    `DROP SCHEMA IF EXISTS public CASCADE`,
    `CREATE SCHEMA public`,
    `GRANT ALL ON SCHEMA public TO public`,
    `TRUNCATE system.schema_checksum`,
  ])
}

/** The orders table and its materialized order statistics, with optional extra fields. */
const ordersApp = (
  extraFields: ReadonlyArray<{
    readonly id: number
    readonly name: string
    readonly type: 'single-line-text'
  }> = []
) =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 2, name: 'customer_id', type: 'integer' },
          { id: 3, name: 'amount', type: 'decimal' },
          ...extraFields,
        ],
        views: [
          {
            id: 'order_stats',
            name: 'Order Stats',
            query:
              'SELECT customer_id, COUNT(*) as order_count, SUM(amount) as total_amount FROM orders GROUP BY customer_id',
            materialized: true,
          },
        ],
        permissions: { read: 'all' },
      },
    ],
  }) as const

/**
 * A value with every object's keys in order, as the engine sorts a stored
 * config before hashing it: a snapshot written here must hash as the engine
 * would hash it, or the start refuses it as tampered.
 */
const sortKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .toSorted()
            .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])])
        )
      : value

/** The names of the indexes the engine derived on `table` (only those are named `sovrium_…`). */
const derivedIndexNames = async (
  executeQuery: ExecuteQueryFn,
  table: string
): Promise<readonly string[]> =>
  (
    await executeQuery(
      `SELECT indexname FROM pg_indexes WHERE tablename = $1 AND indexname LIKE 'sovrium\\_%' ORDER BY indexname`,
      [table]
    )
  ).rows.map((row) => String(row.indexname))

/** A product catalogue, with a "By SKU" view once `readsSku`. */
const productCatalogue = (readsSku: boolean) =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'products',
        fields: [
          { id: 2, name: 'name', type: 'single-line-text', required: true },
          { id: 3, name: 'sku', type: 'single-line-text' },
          { id: 4, name: 'price', type: 'decimal' },
        ],
        permissions: { read: 'all' },
        ...(readsSku
          ? {
              views: [
                {
                  id: 'by_sku',
                  name: 'By SKU',
                  filters: { field: 'sku', operator: 'equals', value: 'SKU-001' },
                },
              ],
            }
          : {}),
      },
    ],
  }) as const

/** An address book, with a "The Does" view (last name, sorted by first name) once `readsNames`. */
const addressBook = (readsNames: boolean) =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 2,
        name: 'contacts',
        fields: [
          { id: 2, name: 'first_name', type: 'single-line-text' },
          { id: 3, name: 'last_name', type: 'single-line-text' },
          { id: 4, name: 'email', type: 'email' },
        ],
        permissions: { read: 'all' },
        ...(readsNames
          ? {
              views: [
                {
                  id: 'the_does',
                  name: 'The Does',
                  filters: { field: 'last_name', operator: 'equals', value: 'Doe' },
                  sorts: [{ field: 'first_name', direction: 'asc' as const }],
                },
              ],
            }
          : {}),
      },
    ],
  }) as const

/** A user directory, with a "Find by email" view once `readsEmail`. */
const userDirectory = (readsEmail: boolean) =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 3,
        name: 'users',
        fields: [
          { id: 2, name: 'name', type: 'single-line-text', required: true },
          { id: 3, name: 'email', type: 'email' },
        ],
        permissions: { read: 'all' },
        ...(readsEmail
          ? {
              views: [
                {
                  id: 'find_by_email',
                  name: 'Find by email',
                  filters: { field: 'email', operator: 'equals', value: 'alice@example.com' },
                },
              ],
            }
          : {}),
      },
    ],
  }) as const

/** Orders read by customer in "Customer 1", newest first once `sortsByDate`. */
const ordersByCustomer = (sortsByDate: boolean) =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 4,
        name: 'orders',
        fields: [
          { id: 2, name: 'customer_id', type: 'integer' },
          { id: 3, name: 'created_at', type: 'datetime' },
        ],
        permissions: { read: 'all' },
        views: [
          {
            id: 'customer_1',
            name: 'Customer 1',
            filters: { field: 'customer_id', operator: 'equals', value: 1 },
            ...(sortsByDate
              ? { sorts: [{ field: 'created_at', direction: 'desc' as const }] }
              : {}),
          },
        ],
      },
    ],
  }) as const

/** Accounts looked up by username in "Find by username", the username unique once `unique`. */
const accountsByUsername = (unique: boolean) =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 5,
        name: 'accounts',
        fields: [
          {
            id: 2,
            name: 'username',
            type: 'single-line-text',
            required: true,
            ...(unique ? { unique: true } : {}),
          },
        ],
        permissions: { read: 'all' },
        views: [
          {
            id: 'find_by_username',
            name: 'Find by username',
            filters: { field: 'username', operator: 'equals', value: 'alice' },
          },
        ],
      },
    ],
  }) as const

/** An event log, with a "Sign-ins" view on the event type once `readsType`. */
const eventLog = (readsType: boolean) =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 6,
        name: 'events',
        fields: [
          { id: 2, name: 'event_type', type: 'single-line-text' },
          { id: 3, name: 'created_at', type: 'datetime' },
        ],
        permissions: { read: 'all' },
        ...(readsType
          ? {
              views: [
                {
                  id: 'sign_ins',
                  name: 'Sign-ins',
                  filters: { field: 'event_type', operator: 'equals', value: 'sign_in' },
                },
              ],
            }
          : {}),
      },
    ],
  }) as const

/** Whether the index named `name` is valid and ready, as PostgreSQL's catalogue says. */
const indexIsValid = async (executeQuery: ExecuteQueryFn, name: string): Promise<boolean> =>
  (
    await executeQuery(
      `SELECT i.indisvalid AND i.indisready AS ok FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = $1`,
      [name]
    )
  ).rows[0]?.ok === true

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-INDEXES-VIEWS: Index and View Migrations', () => {
  test(
    'MIGRATION-MODIFY-FIELD-UNIQUE-001: should alter table add constraint unique_users_username unique (username)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' with field 'username' (TEXT) containing unique values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'username', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO users (name, username) VALUES ('Alice', 'alice123'), ('Bob', 'bob456')`,
      ])

      // WHEN: unique constraint added to schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'username', type: 'single-line-text', unique: true },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ADD CONSTRAINT unique_users_username UNIQUE (username)

      // Unique constraint exists
      const constraintCheck = await executeQuery(
        `SELECT indexname AS constraint_name FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
      )
      expect(constraintCheck.constraint_name).toBe('users_username_key')

      // Duplicate username rejected
      await expect(async () => {
        await executeQuery(`INSERT INTO users (name, username) VALUES ('Charlie', 'alice123')`)
      }).rejects.toThrow(/duplicate key|unique constraint/i)

      // Unique username accepted
      const newUser = await executeQuery(
        `INSERT INTO users (name, username) VALUES ('Charlie', 'charlie789') RETURNING username`
      )
      expect(newUser.username).toBe('charlie789')
    }
  )

  test(
    'MIGRATION-MODIFY-FIELD-UNIQUE-002: should migration fails with unique violation error, transaction rolled back',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with field 'sku' containing duplicate values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 5, name: 'name', type: 'single-line-text', required: true },
              { id: 6, name: 'sku', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO products (name, sku) VALUES ('Widget A', 'SKU-001'), ('Widget B', 'SKU-001')`, // Duplicate SKUs
      ])

      // WHEN: unique constraint added to 'sku'
      // THEN: Migration fails with unique violation error, transaction rolled back
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 5, name: 'name', type: 'single-line-text', required: true },
                { id: 6, name: 'sku', type: 'single-line-text', unique: true },
              ],
            },
          ],
        })
      }).rejects.toThrow(/duplicate key|unique constraint|already exists/i)

      // Original data unchanged (migration rolled back)
      const duplicates = await executeQuery(
        `SELECT COUNT(*) as count FROM products WHERE sku = 'SKU-001'`
      )
      expect(duplicates.count).toBe('2')

      // No unique constraint added
      const constraintCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='products' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%sku%'`
      )
      expect(constraintCheck.count).toBe('0')
    }
  )

  test(
    'MIGRATION-MODIFY-FIELD-UNIQUE-003: should alter table drop constraint unique_orders_order_number',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' with field 'order_number' having UNIQUE constraint
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              {
                id: 8,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
                unique: true,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery([`INSERT INTO orders (order_number) VALUES ('ORD-001'), ('ORD-002')`])

      // WHEN: unique constraint removed from schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              {
                id: 8,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              }, // No unique
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE DROP CONSTRAINT unique_orders_order_number

      // Unique constraint removed
      const constraintCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='orders' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%order_number%'`
      )
      expect(constraintCheck.count).toBe('0')

      // Duplicate values now allowed
      await executeQuery(`INSERT INTO orders (order_number) VALUES ('ORD-001')`)
      const duplicates = await executeQuery(
        `SELECT COUNT(*) as count FROM orders WHERE order_number = 'ORD-001'`
      )
      expect(duplicates.count).toBe('2')
    }
  )

  test(
    'MIGRATION-MODIFY-INDEX-001: should build an index over a field on the next start once a view reads it',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a product catalogue nothing reads by SKU, holding two products
      await startServerWithSchema(productCatalogue(false))
      await executeQuery([
        `INSERT INTO products (name, sku, price) VALUES ('Widget', 'SKU-001', 19.99), ('Gadget', 'SKU-002', 29.99)`,
      ])
      expect(await derivedIndexNames(executeQuery, 'products')).toEqual([])

      // WHEN: a "By SKU" view is added, and the app restarts
      await startServerWithSchema(productCatalogue(true))

      // THEN: the SKU has its derived b-tree index
      const index = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'sovrium_products_sku'`
      )
      expect(index.rows).toEqual([
        {
          indexdef: 'CREATE INDEX sovrium_products_sku ON public.products USING btree (sku)',
        },
      ])
      // AND: the products are all still there, found by SKU
      const found = await executeQuery(`SELECT name FROM products WHERE sku = 'SKU-001'`)
      expect(found.rows).toEqual([{ name: 'Widget' }])
    }
  )

  test(
    'MIGRATION-MODIFY-INDEX-002: should build one composite index on the next start once a view filters on one field and sorts by another',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an address book nothing reads, holding John Doe
      await startServerWithSchema(addressBook(false))
      await executeQuery([
        `INSERT INTO contacts (first_name, last_name, email) VALUES ('John', 'Doe', 'john@example.com')`,
      ])

      // WHEN: a "The Does" view keeping one family, sorted by first name, is
      // added, and the app restarts
      await startServerWithSchema(addressBook(true))

      // THEN: one index leads with the last name, then the first name
      expect(await derivedIndexNames(executeQuery, 'contacts')).toEqual([
        'sovrium_contacts_last_name_first_name',
      ])
      const index = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'sovrium_contacts_last_name_first_name'`
      )
      expect(index.rows).toEqual([
        {
          indexdef:
            'CREATE INDEX sovrium_contacts_last_name_first_name ON public.contacts USING btree (last_name, first_name)',
        },
      ])
    }
  )

  test(
    'MIGRATION-MODIFY-INDEX-003: should drop the index derived from a view on the next start once the view that read the field is removed',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a user directory whose "Find by email" view gave the email its index
      await startServerWithSchema(userDirectory(true))
      await executeQuery([`INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com')`])
      expect(await derivedIndexNames(executeQuery, 'users')).toEqual(['sovrium_users_email'])

      // WHEN: the view is removed, and the app restarts
      await startServerWithSchema(userDirectory(false))

      // THEN: the index nothing reads any more is dropped
      expect(await derivedIndexNames(executeQuery, 'users')).toEqual([])
      // AND: the user is still there
      const users = await executeQuery(`SELECT name FROM users`)
      expect(users.rows).toEqual([{ name: 'Alice' }])
    }
  )

  test(
    'MIGRATION-MODIFY-INDEX-004: should replace the one-field derived index with the composite one on the next start once the view also sorts',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: orders whose "Customer 1" view gave the customer its index
      await startServerWithSchema(ordersByCustomer(false))
      await executeQuery([`INSERT INTO orders (customer_id) VALUES (1), (2)`])
      expect(await derivedIndexNames(executeQuery, 'orders')).toEqual([
        'sovrium_orders_customer_id',
      ])

      // WHEN: the view now lists that customer's orders newest first, and the app restarts
      await startServerWithSchema(ordersByCustomer(true))

      // THEN: the one-field index is dropped and the composite one built in its place
      expect(await derivedIndexNames(executeQuery, 'orders')).toEqual([
        'sovrium_orders_customer_id_created_at',
      ])
      const index = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'sovrium_orders_customer_id_created_at'`
      )
      expect(index.rows).toEqual([
        {
          indexdef:
            'CREATE INDEX sovrium_orders_customer_id_created_at ON public.orders USING btree (customer_id, created_at)',
        },
      ])
    }
  )

  test(
    'MIGRATION-MODIFY-INDEX-005: should drop the derived index of a field once it is declared unique, its unique index serving the same reads',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: accounts looked up by username, which gave the username its derived index
      await startServerWithSchema(accountsByUsername(false))
      await executeQuery([`INSERT INTO accounts (username) VALUES ('alice'), ('bob')`])
      expect(await derivedIndexNames(executeQuery, 'accounts')).toEqual([
        'sovrium_accounts_username',
      ])

      // WHEN: the username is declared unique, and the app restarts
      await startServerWithSchema(accountsByUsername(true))

      // THEN: the username's unique index serves the look-up, and the derived one is dropped
      expect(await derivedIndexNames(executeQuery, 'accounts')).toEqual([])
      const unique = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'accounts_username_key'`
      )
      expect(String(unique.rows[0]?.indexdef)).toMatch(
        /^CREATE UNIQUE INDEX accounts_username_key ON public\.accounts USING btree \(username\)/
      )
      // AND: a duplicate username is refused
      await expect(async () => {
        await executeQuery(`INSERT INTO accounts (username) VALUES ('alice')`)
      }).rejects.toThrow(/duplicate key|unique constraint/i)
    }
  )

  test(
    'MIGRATION-MODIFY-INDEX-006: should build the index of a field a view starts reading on a table already holding records, leaving the index valid and the table writable',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an event log holding a hundred events, nothing reading the type
      await startServerWithSchema(eventLog(false))
      await executeQuery([
        `INSERT INTO events (event_type) SELECT 'event_' || generate_series(1, 100)`,
      ])

      // WHEN: a "Sign-ins" view on the event type is added, and the app restarts
      await startServerWithSchema(eventLog(true))

      // THEN: the event type has its derived index, valid and ready, which a
      // build that did not finish (as a concurrent build can leave) would not be
      expect(await derivedIndexNames(executeQuery, 'events')).toEqual(['sovrium_events_event_type'])
      expect(await indexIsValid(executeQuery, 'sovrium_events_event_type')).toBe(true)
      // AND: the table takes a new event, and holds every event
      await executeQuery([`INSERT INTO events (event_type) VALUES ('sign_in')`])
      const eventCount = await executeQuery(`SELECT COUNT(*)::int AS count FROM events`)
      expect(eventCount.rows).toEqual([{ count: 101 }])
    }
  )

  test(
    'MIGRATION-MODIFY-INDEX-007: should keep every index an earlier version made from indexed or indexes on the first start of a config without them',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a member list started once, then left as an earlier version
      // leaves it: its stored config marks the status indexed and declares the
      // index idx_members_joined, and both indexes are on the database
      const members = {
        name: 'test-app',
        tables: [
          {
            id: 7,
            name: 'members',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'joined_on', type: 'date' },
            ],
            permissions: { read: 'all' },
          },
        ],
      } as const
      await startServerWithSchema(members)
      await executeQuery([
        `INSERT INTO members (full_name, status, joined_on) VALUES ('Ada', 'active', '2026-01-05'), ('Grace', 'paused', '2026-02-11')`,
        `CREATE INDEX idx_members_status ON members (status)`,
        `CREATE INDEX idx_members_joined ON members (joined_on)`,
      ])
      const stored = await executeQuery(
        `SELECT schema FROM system.schema_checksum WHERE id = 'singleton'`
      )
      const snapshot = stored.rows[0]?.schema as {
        readonly tables: readonly { readonly fields: readonly { readonly name: string }[] }[]
      }
      const earlierTables = snapshot.tables.map((table) => ({
        ...table,
        fields: table.fields.map((field) =>
          field.name === 'status' ? { ...field, indexed: true } : field
        ),
        indexes: [{ name: 'idx_members_joined', fields: ['joined_on'] }],
      }))
      await executeQuery(
        `UPDATE system.schema_checksum SET schema = $1::jsonb, checksum = $2 WHERE id = 'singleton'`,
        [
          JSON.stringify({ ...snapshot, tables: earlierTables }),
          createHash('sha256')
            .update(JSON.stringify(sortKeys(earlierTables), undefined, 2))
            .digest('hex'),
        ]
      )

      // WHEN: the new version starts on that database with the same config,
      // which no longer says indexed or indexes
      await startServerWithSchema(members)

      // THEN: both indexes are still there
      const kept = await executeQuery(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'members' AND indexname IN ('idx_members_status', 'idx_members_joined') ORDER BY indexname`
      )
      expect(kept.rows).toEqual([
        { indexname: 'idx_members_joined' },
        { indexname: 'idx_members_status' },
      ])
      // AND: every member is still there
      const count = await executeQuery(`SELECT count(*)::int AS count FROM members`)
      expect(count.rows).toEqual([{ count: 2 }])
    }
  )

  test(
    'MIGRATION-MODIFY-UNIQUE-001: should alter table add constraint unique creates constraint',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' with email field (not unique)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com')`,
        `INSERT INTO users (name, email) VALUES ('Bob', 'bob@example.com')`,
      ])

      // WHEN: unique constraint added to email field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email', unique: true },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ADD CONSTRAINT UNIQUE creates constraint

      // Unique constraint exists
      const constraintCheck = await executeQuery(
        `SELECT indexname AS constraint_name FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
      )
      expect(constraintCheck.constraint_name).toBe('users_email_key')

      // Duplicate email rejected
      await expect(async () => {
        await executeQuery(
          `INSERT INTO users (name, email) VALUES ('Charlie', 'alice@example.com')`
        )
      }).rejects.toThrow(/duplicate key|unique constraint/i)

      // Unique email accepted
      const newUser = await executeQuery(
        `INSERT INTO users (name, email) VALUES ('Charlie', 'charlie@example.com') RETURNING email`
      )
      expect(newUser.email).toBe('charlie@example.com')
    }
  )

  test(
    'MIGRATION-MODIFY-UNIQUE-002: should alter table drop constraint removes constraint',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'accounts' with existing unique constraint on username
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'accounts',
            fields: [
              { id: 2, name: 'username', type: 'single-line-text', required: true, unique: true },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO accounts (username) VALUES ('alice')`,
        `INSERT INTO accounts (username) VALUES ('bob')`,
      ])

      // WHEN: unique constraint removed from username field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'accounts',
            fields: [
              { id: 2, name: 'username', type: 'single-line-text', required: true }, // No unique
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE DROP CONSTRAINT removes constraint

      // Unique constraint removed
      const constraintCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='accounts' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%username%'`
      )
      expect(constraintCheck.count).toBe('0')

      // Duplicate username now allowed
      await executeQuery(`INSERT INTO accounts (username) VALUES ('alice')`)
      const duplicates = await executeQuery(
        `SELECT COUNT(*) as count FROM accounts WHERE username = 'alice'`
      )
      expect(duplicates.count).toBe('2')
    }
  )

  test(
    'MIGRATION-MODIFY-UNIQUE-003: should create unique index on (col1, col2) enforcing multi-column uniqueness',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'tenant_users' with no unique indexes
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tenant_users',
            fields: [
              { id: 2, name: 'tenant_id', type: 'integer', required: true },
              { id: 3, name: 'email', type: 'email', required: true },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO tenant_users (tenant_id, email) VALUES (1, 'alice@example.com')`,
        `INSERT INTO tenant_users (tenant_id, email) VALUES (2, 'alice@example.com')`,
      ])

      // WHEN: a unique rule over (tenant_id, email) is added
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tenant_users',
            fields: [
              { id: 2, name: 'tenant_id', type: 'integer', required: true },
              { id: 3, name: 'email', type: 'email', required: true },
            ],
            unique: [{ fields: ['tenant_id', 'email'], name: 'idx_tenant_users_tenant_email' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ADD CONSTRAINT UNIQUE (col1, col2) enforces multi-column uniqueness

      // Same email in different tenants allowed
      const differentTenant = await executeQuery(
        `INSERT INTO tenant_users (tenant_id, email) VALUES (3, 'alice@example.com') RETURNING email`
      )
      expect(differentTenant.email).toBe('alice@example.com')

      // Same email in same tenant rejected
      await expect(async () => {
        await executeQuery(
          `INSERT INTO tenant_users (tenant_id, email) VALUES (1, 'alice@example.com')`
        )
      }).rejects.toThrow(/duplicate key|unique constraint/i)
    }
  )

  test(
    'MIGRATION-MODIFY-UNIQUE-004: should migration fails with data validation error and rolls back',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with duplicate data in 'sku' field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'sku', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO products (name, sku) VALUES ('Widget A', 'SKU-001')`,
        `INSERT INTO products (name, sku) VALUES ('Widget B', 'SKU-001')`, // Duplicates
      ])

      // WHEN: attempting to add unique constraint on field with duplicates
      // THEN: Migration fails with data validation error and rolls back
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'sku', type: 'single-line-text', unique: true },
              ],
            },
          ],
        })
      }).rejects.toThrow(/duplicate key|unique constraint|already exists/i)

      // Original data unchanged (migration rolled back)
      const duplicates = await executeQuery(
        `SELECT COUNT(*) as count FROM products WHERE sku = 'SKU-001'`
      )
      expect(duplicates.count).toBe('2')

      // No unique constraint added
      const constraintCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='products' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%sku%'`
      )
      expect(constraintCheck.count).toBe('0')
    }
  )

  test(
    'MIGRATION-MODIFY-UNIQUE-005: should drop old constraint and add new composite index',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' with existing unique constraint on order_number
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'orders',
            fields: [
              {
                id: 2,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
                unique: true,
              },
              { id: 3, name: 'tenant_id', type: 'integer', required: true },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO orders (order_number, tenant_id) VALUES ('ORD-001', 1)`,
        `INSERT INTO orders (order_number, tenant_id) VALUES ('ORD-002', 1)`,
      ])

      // WHEN: constraint fields modified from (order_number) to (order_number, tenant_id)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'orders',
            fields: [
              {
                id: 2,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              },
              { id: 3, name: 'tenant_id', type: 'integer', required: true },
            ],
            unique: [{ fields: ['order_number', 'tenant_id'], name: 'idx_orders_number_tenant' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: DROP old constraint and ADD new composite constraint

      // Old single-column constraint removed
      const oldConstraint = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='orders' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%order_number%' AND indexname NOT LIKE '%tenant%'`
      )
      expect(oldConstraint.count).toBe('0')

      // Same order_number in different tenants now allowed
      await executeQuery(`INSERT INTO orders (order_number, tenant_id) VALUES ('ORD-001', 2)`)
      const sameOrderDifferentTenant = await executeQuery(
        `SELECT COUNT(*) as count FROM orders WHERE order_number = 'ORD-001'`
      )
      expect(sameOrderDifferentTenant.count).toBe('2')

      // Same order_number in same tenant still rejected
      await expect(async () => {
        await executeQuery(`INSERT INTO orders (order_number, tenant_id) VALUES ('ORD-001', 1)`)
      }).rejects.toThrow(/duplicate key|unique constraint/i)
    }
  )

  test(
    'MIGRATION-VIEW-001: should create view for read-only access',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' exists, no views defined
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email' },
              { id: 4, name: 'active', type: 'checkbox', default: true },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // Insert data after table creation
      await executeQuery([
        `INSERT INTO users (name, email, active) VALUES ('Alice', 'alice@example.com', true), ('Bob', 'bob@example.com', true), ('Charlie', 'charlie@example.com', false)`,
      ])

      // WHEN: view 'active_users' added to schema (SELECT * FROM users WHERE active = true)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email' },
              { id: 4, name: 'active', type: 'checkbox', default: true },
            ],
            views: [
              {
                id: 'active_users',
                name: 'Active Users',
                query: 'SELECT * FROM users WHERE active = true',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: CREATE VIEW for read-only access

      // View exists and returns only active users
      const activeUsers = await executeQuery(`SELECT COUNT(*) as count FROM active_users`)
      expect(activeUsers.count).toBe('2')

      // View contains correct data
      const names = await executeQuery(`SELECT name FROM active_users ORDER BY name`)
      expect(names.rows).toEqual([{ name: 'Alice' }, { name: 'Bob' }])

      // View is read-only (INSERT should fail)
      let insertFailed = false
      try {
        await executeQuery(
          `INSERT INTO active_users (name, email, active) VALUES ('Dave', 'dave@example.com', true)`
        )
      } catch (error) {
        insertFailed = true
        const errorMessage = error instanceof Error ? error.message : String(error)
        expect(errorMessage).toMatch(/cannot insert|not updatable/i)
      }
      expect(insertFailed).toBe(true)
    }
  )

  test(
    'MIGRATION-VIEW-002: should drop view when removed',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: view 'active_users' exists
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'active', type: 'checkbox', default: true },
            ],
            views: [
              {
                id: 'active_users',
                name: 'Active Users',
                query: 'SELECT * FROM users WHERE active = true',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // Insert data and create view after server started
      await executeQuery([
        `INSERT INTO users (name, active) VALUES ('Alice', true), ('Bob', false)`,
      ])

      // WHEN: view removed from schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'active', type: 'checkbox', default: true },
            ],
            permissions: { read: 'all' },
          },
        ],
        // No views - 'active_users' should be dropped
      })

      // THEN: DROP VIEW when removed

      // View no longer exists
      const viewExists = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'active_users'`
      )
      expect(viewExists.count).toBe('0')

      // Query against view fails
      await expect(async () => {
        await executeQuery(`SELECT * FROM active_users`)
      }).rejects.toThrow(/does not exist|relation.*not found/i)

      // Base table still exists
      const users = await executeQuery(`SELECT COUNT(*) as count FROM users`)
      expect(users.count).toBe('2')
    }
  )

  test(
    'MIGRATION-VIEW-003: should alter view via drop and create',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: view 'user_summary' exists with query A
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email' },
              { id: 4, name: 'role', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'user_summary',
                name: 'User Summary',
                query: 'SELECT id, name FROM users', // Query A: only id, name
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // Insert data after table creation
      await executeQuery([
        `INSERT INTO users (name, email, role) VALUES ('Alice', 'alice@example.com', 'admin'), ('Bob', 'bob@example.com', 'user')`,
      ])

      // WHEN: view query modified to query B
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email' },
              { id: 4, name: 'role', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'user_summary',
                name: 'User Summary',
                query: 'SELECT id, name, email, role FROM users', // Query B: all fields
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: ALTER VIEW via DROP and CREATE

      // View now includes all columns
      const viewColumns = await executeQuery(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'user_summary' ORDER BY ordinal_position`
      )
      expect(viewColumns.rows.map((c: { column_name: string }) => c.column_name)).toEqual([
        'id',
        'name',
        'email',
        'role',
      ])

      // View returns correct data
      const admin = await executeQuery(`SELECT name, role FROM user_summary WHERE role = 'admin'`)
      expect(admin.name).toBe('Alice')
      expect(admin.role).toBe('admin')
    }
  )

  test(
    'MIGRATION-VIEW-004: should create materialized view',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' exists, no materialized views
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 2, name: 'customer_id', type: 'integer' },
              { id: 3, name: 'amount', type: 'decimal' },
              { id: 4, name: 'created_at', type: 'datetime' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // Insert data after table creation
      await executeQuery([
        `INSERT INTO orders (customer_id, amount) VALUES (1, 100.00), (1, 150.00), (2, 200.00), (2, 50.00)`,
      ])

      // WHEN: materialized view 'order_stats' added (aggregation query)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 2, name: 'customer_id', type: 'integer' },
              { id: 3, name: 'amount', type: 'decimal' },
              { id: 4, name: 'created_at', type: 'datetime' },
            ],
            views: [
              {
                id: 'order_stats',
                name: 'Order Stats',
                query:
                  'SELECT customer_id, COUNT(*) as order_count, SUM(amount) as total_amount FROM orders GROUP BY customer_id',
                materialized: true,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: CREATE MATERIALIZED VIEW

      // Materialized view exists
      const matViewExists = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_matviews WHERE matviewname = 'order_stats'`
      )
      expect(matViewExists.count).toBe('1')

      // Materialized view contains aggregated data
      const stats = await executeQuery(`SELECT * FROM order_stats WHERE customer_id = 1`)
      expect(parseInt(stats.order_count)).toBe(2)
      expect(parseFloat(stats.total_amount)).toBe(250.0)
    }
  )

  test(
    'MIGRATION-VIEW-005: a materialized view is recomputed by a start that migrates a table it reads, and keeps its rows through a start that migrates nothing',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: materialized view 'order_stats' holding two orders, and a third
      // order written since, which it does not show yet
      await startServerWithSchema(ordersApp())
      await executeQuery([
        `INSERT INTO orders (customer_id, amount) VALUES (1, 100.00), (1, 150.00)`,
      ])
      await executeQuery(`REFRESH MATERIALIZED VIEW order_stats`)
      await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 200.00)`)
      const staleStats = await executeQuery(
        `SELECT order_count FROM order_stats WHERE customer_id = 1`
      )
      expect(staleStats.order_count).toBe('2')

      // WHEN: the app restarts with the same configuration, which migrates nothing
      await startServerWithSchema(ordersApp())

      // THEN: the view keeps the rows it held
      const keptStats = await executeQuery(
        `SELECT order_count FROM order_stats WHERE customer_id = 1`
      )
      expect(keptStats.order_count).toBe('2')

      // WHEN: the app starts with a field added to the orders the view reads
      await startServerWithSchema(ordersApp([{ id: 4, name: 'note', type: 'single-line-text' }]))

      // THEN: the migration recomputed the view, which now counts the third order
      const freshStats = await executeQuery(
        `SELECT order_count, total_amount FROM order_stats WHERE customer_id = 1`
      )
      expect(freshStats.order_count).toBe('3')
      expect(parseFloat(freshStats.total_amount)).toBe(450.0)
    }
  )

  test(
    'MIGRATION-VIEW-006: should drop view cascade',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: view 'user_orders' exists in schema (which creates 'active_orders' as dependent view)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 2, name: 'name', type: 'single-line-text', required: true }],
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              { id: 2, name: 'user_id', type: 'integer' },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'user_orders',
                name: 'User Orders',
                query: 'SELECT u.name, o.status FROM users u JOIN orders o ON u.id = o.user_id',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // Insert data and create dependent view manually (simulates cascading dependency)
      await executeQuery([
        `INSERT INTO users (name) VALUES ('Alice')`,
        `INSERT INTO orders (user_id, status) VALUES (1, 'active'), (1, 'completed')`,
        `CREATE VIEW active_orders AS SELECT * FROM user_orders WHERE status = 'active'`,
      ])

      // WHEN: view 'user_orders' removed from schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 2, name: 'name', type: 'single-line-text', required: true }],
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              { id: 2, name: 'user_id', type: 'integer' },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        // No views - both should be dropped (cascade)
      })

      // THEN: DROP VIEW CASCADE

      // Both views removed (CASCADE drops dependent view too)
      const userOrdersExists = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'user_orders'`
      )
      expect(userOrdersExists.count).toBe('0')

      const activeOrdersExists = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'active_orders'`
      )
      expect(activeOrdersExists.count).toBe('0')

      // Base tables still exist
      const users = await executeQuery(`SELECT COUNT(*) as count FROM users`)
      expect(users.count).toBe('1')
    }
  )

  // ============================================================================
  // REGRESSION TESTS (@regression)
  //
  // SUITE-PERF: the workflow is split into 3 parallel
  // @regression tests (MIGRATION-SCHEMA-EVOLUTION-INDEXES-VIEWS-REGRESSION-1/-2/-3)
  // so the parts run on separate workers: one test of 20 phases would hold a single
  // Playwright worker for minutes. Do NOT re-merge these into one test via
  // regression-test-generator.
  //
  // Verifies components work together efficiently — covers: field/table unique
  // constraints, indexes, views. Multi-server strategy: each step restarts the
  // server with its own schema because the scenarios require conflicting
  // configurations.
  // ============================================================================

  test(
    'MIGRATION-SCHEMA-EVOLUTION-INDEXES-VIEWS-REGRESSION-1: developer can migrate field unique constraints and indexes',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: ~7 sequential `startServerWithSchema` restarts (~4.5s each on a
      // small CI runner) plus assertions/queries. 120_000 ms gives ample headroom
      // for a ~7-phase parallel @regression test.
      test.setTimeout(120_000)

      await test.step('MIGRATION-MODIFY-FIELD-UNIQUE-001: add UNIQUE constraint on field', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'username', type: 'single-line-text' },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name, username) VALUES ('Alice', 'alice123'), ('Bob', 'bob456')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'username', type: 'single-line-text', unique: true },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        const constraintCheck = await executeQuery(
          `SELECT indexname AS constraint_name FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
        )
        expect(constraintCheck.constraint_name).toBe('users_username_key')
        await expect(async () => {
          await executeQuery(`INSERT INTO users (name, username) VALUES ('Charlie', 'alice123')`)
        }).rejects.toThrow(/duplicate key|unique constraint/i)
        const newUser = await executeQuery(
          `INSERT INTO users (name, username) VALUES ('Charlie', 'charlie789') RETURNING username`
        )
        expect(newUser.username).toBe('charlie789')
      })

      await test.step('MIGRATION-MODIFY-FIELD-UNIQUE-002: migration fails on unique violation, rolls back', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 5, name: 'name', type: 'single-line-text', required: true },
                { id: 6, name: 'sku', type: 'single-line-text' },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (name, sku) VALUES ('Widget A', 'SKU-001'), ('Widget B', 'SKU-001')`,
        ])
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 2,
                name: 'products',
                fields: [
                  { id: 5, name: 'name', type: 'single-line-text', required: true },
                  { id: 6, name: 'sku', type: 'single-line-text', unique: true },
                ],
              },
            ],
          })
        }).rejects.toThrow(/duplicate key|unique constraint|already exists/i)
        const duplicates = await executeQuery(
          `SELECT COUNT(*) as count FROM products WHERE sku = 'SKU-001'`
        )
        expect(duplicates.count).toBe('2')
        const constraintCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='products' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%sku%'`
        )
        expect(constraintCheck.count).toBe('0')
      })

      await test.step('MIGRATION-MODIFY-FIELD-UNIQUE-003: drop UNIQUE constraint from field', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [
                {
                  id: 8,
                  name: 'order_number',
                  type: 'single-line-text',
                  required: true,
                  unique: true,
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO orders (order_number) VALUES ('ORD-001'), ('ORD-002')`])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [{ id: 8, name: 'order_number', type: 'single-line-text', required: true }],
              permissions: { read: 'all' },
            },
          ],
        })
        const constraintCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='orders' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%order_number%'`
        )
        expect(constraintCheck.count).toBe('0')
        await executeQuery(`INSERT INTO orders (order_number) VALUES ('ORD-001')`)
        const duplicates = await executeQuery(
          `SELECT COUNT(*) as count FROM orders WHERE order_number = 'ORD-001'`
        )
        expect(duplicates.count).toBe('2')
      })

      await test.step('MIGRATION-MODIFY-INDEX-001: a field a view starts reading gets its index on the next start', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(productCatalogue(false))
        await executeQuery([
          `INSERT INTO products (name, sku, price) VALUES ('Widget', 'SKU-001', 19.99), ('Gadget', 'SKU-002', 29.99)`,
        ])
        await startServerWithSchema(productCatalogue(true))
        expect(await derivedIndexNames(executeQuery, 'products')).toEqual(['sovrium_products_sku'])
        const found = await executeQuery(`SELECT name FROM products WHERE sku = 'SKU-001'`)
        expect(found.rows).toEqual([{ name: 'Widget' }])
      })

      await test.step('MIGRATION-MODIFY-INDEX-002: a view filtering and sorting gets one composite index on the next start', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(addressBook(false))
        await executeQuery([
          `INSERT INTO contacts (first_name, last_name, email) VALUES ('John', 'Doe', 'john@example.com')`,
        ])
        await startServerWithSchema(addressBook(true))
        expect(await derivedIndexNames(executeQuery, 'contacts')).toEqual([
          'sovrium_contacts_last_name_first_name',
        ])
      })

      await test.step('MIGRATION-MODIFY-INDEX-003: removing the view drops its derived index', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(userDirectory(true))
        await executeQuery([
          `INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com')`,
        ])
        expect(await derivedIndexNames(executeQuery, 'users')).toEqual(['sovrium_users_email'])
        await startServerWithSchema(userDirectory(false))
        expect(await derivedIndexNames(executeQuery, 'users')).toEqual([])
      })

      await test.step('MIGRATION-MODIFY-INDEX-004: a view gaining a sort turns the one-field index into the composite one', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(ordersByCustomer(false))
        await executeQuery([`INSERT INTO orders (customer_id) VALUES (1), (2)`])
        expect(await derivedIndexNames(executeQuery, 'orders')).toEqual([
          'sovrium_orders_customer_id',
        ])
        await startServerWithSchema(ordersByCustomer(true))
        expect(await derivedIndexNames(executeQuery, 'orders')).toEqual([
          'sovrium_orders_customer_id_created_at',
        ])
      })
    }
  )

  test(
    'MIGRATION-SCHEMA-EVOLUTION-INDEXES-VIEWS-REGRESSION-2: developer can migrate composite indexes and table unique constraints',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: ~7 sequential `startServerWithSchema` restarts (~4.5s each on a
      // small CI runner) plus assertions/queries. 120_000 ms gives ample headroom
      // for a ~7-phase parallel @regression test.
      test.setTimeout(120_000)

      await test.step('MIGRATION-MODIFY-INDEX-007: the first start without indexed or indexes keeps their indexes', async () => {
        await resetPublicSchema(executeQuery)
        const members = {
          name: 'test-app',
          tables: [
            {
              id: 7,
              name: 'members',
              fields: [
                { id: 1, name: 'full_name', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text' },
                { id: 3, name: 'joined_on', type: 'date' },
              ],
              permissions: { read: 'all' },
            },
          ],
        } as const
        await startServerWithSchema(members)
        await executeQuery([
          `INSERT INTO members (full_name, status, joined_on) VALUES ('Ada', 'active', '2026-01-05'), ('Grace', 'paused', '2026-02-11')`,
          `CREATE INDEX idx_members_status ON members (status)`,
          `CREATE INDEX idx_members_joined ON members (joined_on)`,
        ])
        const stored = await executeQuery(
          `SELECT schema FROM system.schema_checksum WHERE id = 'singleton'`
        )
        const snapshot = stored.rows[0]?.schema as {
          readonly tables: readonly { readonly fields: readonly { readonly name: string }[] }[]
        }
        const earlierTables = snapshot.tables.map((table) => ({
          ...table,
          fields: table.fields.map((field) =>
            field.name === 'status' ? { ...field, indexed: true } : field
          ),
          indexes: [{ name: 'idx_members_joined', fields: ['joined_on'] }],
        }))
        await executeQuery(
          `UPDATE system.schema_checksum SET schema = $1::jsonb, checksum = $2 WHERE id = 'singleton'`,
          [
            JSON.stringify({ ...snapshot, tables: earlierTables }),
            createHash('sha256')
              .update(JSON.stringify(sortKeys(earlierTables), undefined, 2))
              .digest('hex'),
          ]
        )
        await startServerWithSchema(members)
        const kept = await executeQuery(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'members' AND indexname IN ('idx_members_status', 'idx_members_joined') ORDER BY indexname`
        )
        expect(kept.rows).toEqual([
          { indexname: 'idx_members_joined' },
          { indexname: 'idx_members_status' },
        ])
        const count = await executeQuery(`SELECT count(*)::int AS count FROM members`)
        expect(count.rows).toEqual([{ count: 2 }])
      })

      await test.step('MIGRATION-MODIFY-INDEX-005: a field declared unique is served by its unique index, its derived one dropped', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(accountsByUsername(false))
        await executeQuery([`INSERT INTO accounts (username) VALUES ('alice'), ('bob')`])
        expect(await derivedIndexNames(executeQuery, 'accounts')).toEqual([
          'sovrium_accounts_username',
        ])
        await startServerWithSchema(accountsByUsername(true))
        expect(await derivedIndexNames(executeQuery, 'accounts')).toEqual([])
        await expect(async () => {
          await executeQuery(`INSERT INTO accounts (username) VALUES ('alice')`)
        }).rejects.toThrow(/duplicate key|unique constraint/i)
      })

      await test.step('MIGRATION-MODIFY-INDEX-006: the index of a field a view starts reading is built valid, the table writable', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(eventLog(false))
        await executeQuery([
          `INSERT INTO events (event_type) SELECT 'event_' || generate_series(1, 100)`,
        ])
        await startServerWithSchema(eventLog(true))
        expect(await indexIsValid(executeQuery, 'sovrium_events_event_type')).toBe(true)
        await executeQuery([`INSERT INTO events (event_type) VALUES ('sign_in')`])
        const eventCount = await executeQuery(`SELECT COUNT(*)::int AS count FROM events`)
        expect(eventCount.rows).toEqual([{ count: 101 }])
      })

      await test.step('MIGRATION-MODIFY-UNIQUE-001: ADD CONSTRAINT UNIQUE creates constraint', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'email', type: 'email' },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com')`,
          `INSERT INTO users (name, email) VALUES ('Bob', 'bob@example.com')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'email', type: 'email', unique: true },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        const constraintCheck = await executeQuery(
          `SELECT indexname AS constraint_name FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
        )
        expect(constraintCheck.constraint_name).toBe('users_email_key')
        await expect(async () => {
          await executeQuery(
            `INSERT INTO users (name, email) VALUES ('Charlie', 'alice@example.com')`
          )
        }).rejects.toThrow(/duplicate key|unique constraint/i)
        const newUser = await executeQuery(
          `INSERT INTO users (name, email) VALUES ('Charlie', 'charlie@example.com') RETURNING email`
        )
        expect(newUser.email).toBe('charlie@example.com')
      })

      await test.step('MIGRATION-MODIFY-UNIQUE-002: DROP CONSTRAINT removes table-level uniqueness', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'accounts',
              fields: [
                { id: 2, name: 'username', type: 'single-line-text', required: true, unique: true },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO accounts (username) VALUES ('alice')`,
          `INSERT INTO accounts (username) VALUES ('bob')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'accounts',
              fields: [{ id: 2, name: 'username', type: 'single-line-text', required: true }],
              permissions: { read: 'all' },
            },
          ],
        })
        const constraintCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='accounts' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%username%'`
        )
        expect(constraintCheck.count).toBe('0')
        await executeQuery(`INSERT INTO accounts (username) VALUES ('alice')`)
        const duplicates = await executeQuery(
          `SELECT COUNT(*) as count FROM accounts WHERE username = 'alice'`
        )
        expect(duplicates.count).toBe('2')
      })

      await test.step('MIGRATION-MODIFY-UNIQUE-003: create multi-column unique index', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'tenant_users',
              fields: [
                { id: 2, name: 'tenant_id', type: 'integer', required: true },
                { id: 3, name: 'email', type: 'email', required: true },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO tenant_users (tenant_id, email) VALUES (1, 'alice@example.com')`,
          `INSERT INTO tenant_users (tenant_id, email) VALUES (2, 'alice@example.com')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'tenant_users',
              fields: [
                { id: 2, name: 'tenant_id', type: 'integer', required: true },
                { id: 3, name: 'email', type: 'email', required: true },
              ],
              unique: [{ fields: ['tenant_id', 'email'], name: 'idx_tenant_users_tenant_email' }],
              permissions: { read: 'all' },
            },
          ],
        })
        const differentTenant = await executeQuery(
          `INSERT INTO tenant_users (tenant_id, email) VALUES (3, 'alice@example.com') RETURNING email`
        )
        expect(differentTenant.email).toBe('alice@example.com')
        await expect(async () => {
          await executeQuery(
            `INSERT INTO tenant_users (tenant_id, email) VALUES (1, 'alice@example.com')`
          )
        }).rejects.toThrow(/duplicate key|unique constraint/i)
      })

      await test.step('MIGRATION-MODIFY-UNIQUE-004: migration fails on data validation error, rolls back', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'sku', type: 'single-line-text' },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (name, sku) VALUES ('Widget A', 'SKU-001')`,
          `INSERT INTO products (name, sku) VALUES ('Widget B', 'SKU-001')`,
        ])
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 4,
                name: 'products',
                fields: [
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                  { id: 3, name: 'sku', type: 'single-line-text', unique: true },
                ],
              },
            ],
          })
        }).rejects.toThrow(/duplicate key|unique constraint|already exists/i)
        const duplicates = await executeQuery(
          `SELECT COUNT(*) as count FROM products WHERE sku = 'SKU-001'`
        )
        expect(duplicates.count).toBe('2')
        const constraintCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='products' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%sku%'`
        )
        expect(constraintCheck.count).toBe('0')
      })

      await test.step('MIGRATION-MODIFY-UNIQUE-005: drop old constraint, add new composite constraint', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'orders',
              fields: [
                {
                  id: 2,
                  name: 'order_number',
                  type: 'single-line-text',
                  required: true,
                  unique: true,
                },
                { id: 3, name: 'tenant_id', type: 'integer', required: true },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO orders (order_number, tenant_id) VALUES ('ORD-001', 1)`,
          `INSERT INTO orders (order_number, tenant_id) VALUES ('ORD-002', 1)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                { id: 3, name: 'tenant_id', type: 'integer', required: true },
              ],
              unique: [{ fields: ['order_number', 'tenant_id'], name: 'idx_orders_number_tenant' }],
              permissions: { read: 'all' },
            },
          ],
        })
        const oldConstraint = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='orders' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%order_number%' AND indexname NOT LIKE '%tenant%'`
        )
        expect(oldConstraint.count).toBe('0')
        await executeQuery(`INSERT INTO orders (order_number, tenant_id) VALUES ('ORD-001', 2)`)
        const sameOrderDifferentTenant = await executeQuery(
          `SELECT COUNT(*) as count FROM orders WHERE order_number = 'ORD-001'`
        )
        expect(sameOrderDifferentTenant.count).toBe('2')
        await expect(async () => {
          await executeQuery(`INSERT INTO orders (order_number, tenant_id) VALUES ('ORD-001', 1)`)
        }).rejects.toThrow(/duplicate key|unique constraint/i)
      })
    }
  )

  test(
    'MIGRATION-VIEW-SQLITE-001: a view declared materialized boots on the SQLite default engine and is queryable',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: The SQLite engine — the ZERO-CONFIG DEFAULT, what every operator
      // who never sets `DATABASE_URL` runs. `materialized: true` is a plain
      // AppSchema flag with no dialect precondition anywhere in the config
      // surface, so nothing warns the author that it is Postgres-only.
      //
      // SQLite has no materialized views, so the engine must create a plain view
      // there rather than emit Postgres-only DDL, which would stop the whole app
      // from starting.
      //
      // FALSIFIABILITY — this is a `*-SQLITE-*` single-dialect probe, so the
      // POSITIVE CONTROL is inline rather than a Postgres sibling: the same table,
      // same query, same engine is booted FIRST with `materialized` omitted. It
      // passing pins any failure to the one flag that differs.
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 2, name: 'customer_id', type: 'integer' },
                { id: 3, name: 'amount', type: 'decimal' },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await executeQuery([
        `INSERT INTO orders (customer_id, amount) VALUES (1, 100.00), (1, 150.00), (2, 200.00)`,
      ])

      // AND: A plain (non-materialized) view over that table boots and reads —
      // the positive control described above.
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 2, name: 'customer_id', type: 'integer' },
                { id: 3, name: 'amount', type: 'decimal' },
              ],
              views: [
                {
                  id: 'plain_order_stats',
                  name: 'Plain Order Stats',
                  query:
                    'SELECT customer_id, COUNT(*) as order_count, SUM(amount) as total_amount FROM orders GROUP BY customer_id',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      const plainStats = await executeQuery(
        `SELECT order_count FROM plain_order_stats WHERE customer_id = 1`
      )
      expect(Number(plainStats.order_count)).toBe(2)

      // WHEN: The identical view is declared `materialized: true` — the single
      // changed input.
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 2, name: 'customer_id', type: 'integer' },
                { id: 3, name: 'amount', type: 'decimal' },
              ],
              views: [
                {
                  id: 'mat_order_stats',
                  name: 'Materialized Order Stats',
                  query:
                    'SELECT customer_id, COUNT(*) as order_count, SUM(amount) as total_amount FROM orders GROUP BY customer_id',
                  materialized: true,
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )

      // THEN: The server boots (reaching this line at all is half the assertion — an
      // aborted schema init rejects the call above), AND the view actually holds the
      // aggregate. The read is what fails an engine that skips the view: a declared
      // view is never lost in silence. On an engine with no MATERIALIZED VIEW,
      // honouring the declaration means creating a plain view — the data must be
      // there.
      const matStats = await executeQuery(
        `SELECT order_count, total_amount FROM mat_order_stats WHERE customer_id = 1`
      )
      expect(Number(matStats.order_count)).toBe(2)
      expect(Number(matStats.total_amount)).toBe(250)
    }
  )

  test(
    'MIGRATION-SCHEMA-EVOLUTION-INDEXES-VIEWS-REGRESSION-3: developer can migrate views and materialized views',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: ~6 sequential `startServerWithSchema` restarts (~4.5s each on a
      // small CI runner) plus assertions/queries. 120_000 ms gives ample headroom
      // for a ~6-phase parallel @regression test.
      test.setTimeout(120_000)

      await test.step('MIGRATION-VIEW-001: create view for read-only access', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'email', type: 'email' },
                { id: 4, name: 'active', type: 'checkbox', default: true },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name, email, active) VALUES ('Alice', 'alice@example.com', true), ('Bob', 'bob@example.com', true), ('Charlie', 'charlie@example.com', false)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'email', type: 'email' },
                { id: 4, name: 'active', type: 'checkbox', default: true },
              ],
              views: [
                {
                  id: 'active_users',
                  name: 'Active Users',
                  query: 'SELECT * FROM users WHERE active = true',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        const activeUsers = await executeQuery(`SELECT COUNT(*) as count FROM active_users`)
        expect(activeUsers.count).toBe('2')
        const names = await executeQuery(`SELECT name FROM active_users ORDER BY name`)
        expect(names.rows).toEqual([{ name: 'Alice' }, { name: 'Bob' }])
        let insertFailed = false
        try {
          await executeQuery(
            `INSERT INTO active_users (name, email, active) VALUES ('Dave', 'dave@example.com', true)`
          )
        } catch (error) {
          insertFailed = true
          const errorMessage = error instanceof Error ? error.message : String(error)
          expect(errorMessage).toMatch(/cannot insert|not updatable/i)
        }
        expect(insertFailed).toBe(true)
      })

      await test.step('MIGRATION-VIEW-002: drop view when removed', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'active', type: 'checkbox', default: true },
              ],
              views: [
                {
                  id: 'active_users',
                  name: 'Active Users',
                  query: 'SELECT * FROM users WHERE active = true',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name, active) VALUES ('Alice', true), ('Bob', false)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'active', type: 'checkbox', default: true },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        const viewExists = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'active_users'`
        )
        expect(viewExists.count).toBe('0')
        await expect(async () => {
          await executeQuery(`SELECT * FROM active_users`)
        }).rejects.toThrow(/does not exist|relation.*not found/i)
        const users = await executeQuery(`SELECT COUNT(*) as count FROM users`)
        expect(users.count).toBe('2')
      })

      await test.step('MIGRATION-VIEW-003: alter view via drop and create', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'email', type: 'email' },
                { id: 4, name: 'role', type: 'single-line-text' },
              ],
              views: [
                { id: 'user_summary', name: 'User Summary', query: 'SELECT id, name FROM users' },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name, email, role) VALUES ('Alice', 'alice@example.com', 'admin'), ('Bob', 'bob@example.com', 'user')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'email', type: 'email' },
                { id: 4, name: 'role', type: 'single-line-text' },
              ],
              views: [
                {
                  id: 'user_summary',
                  name: 'User Summary',
                  query: 'SELECT id, name, email, role FROM users',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        const viewColumns = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name = 'user_summary' ORDER BY ordinal_position`
        )
        expect(viewColumns.rows.map((c: { column_name: string }) => c.column_name)).toEqual([
          'id',
          'name',
          'email',
          'role',
        ])
        const admin = await executeQuery(`SELECT name, role FROM user_summary WHERE role = 'admin'`)
        expect(admin.name).toBe('Alice')
        expect(admin.role).toBe('admin')
      })

      await test.step('MIGRATION-VIEW-004: create materialized view', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 2, name: 'customer_id', type: 'integer' },
                { id: 3, name: 'amount', type: 'decimal' },
                { id: 4, name: 'created_at', type: 'datetime' },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO orders (customer_id, amount) VALUES (1, 100.00), (1, 150.00), (2, 200.00), (2, 50.00)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 2, name: 'customer_id', type: 'integer' },
                { id: 3, name: 'amount', type: 'decimal' },
                { id: 4, name: 'created_at', type: 'datetime' },
              ],
              views: [
                {
                  id: 'order_stats',
                  name: 'Order Stats',
                  query:
                    'SELECT customer_id, COUNT(*) as order_count, SUM(amount) as total_amount FROM orders GROUP BY customer_id',
                  materialized: true,
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        const matViewExists = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_matviews WHERE matviewname = 'order_stats'`
        )
        expect(matViewExists.count).toBe('1')
        const stats = await executeQuery(`SELECT * FROM order_stats WHERE customer_id = 1`)
        expect(parseInt(stats.order_count)).toBe(2)
        expect(parseFloat(stats.total_amount)).toBe(250.0)
      })

      await test.step('MIGRATION-VIEW-005: a migration recomputes a materialized view, a restart that migrates nothing keeps its rows', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(ordersApp())
        await executeQuery([
          `INSERT INTO orders (customer_id, amount) VALUES (1, 100.00), (1, 150.00)`,
        ])
        await executeQuery(`REFRESH MATERIALIZED VIEW order_stats`)
        await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 200.00)`)
        const staleStats = await executeQuery(
          `SELECT order_count FROM order_stats WHERE customer_id = 1`
        )
        expect(staleStats.order_count).toBe('2')
        // A restart with the same configuration migrates nothing and keeps the rows.
        await startServerWithSchema(ordersApp())
        const keptStats = await executeQuery(
          `SELECT order_count FROM order_stats WHERE customer_id = 1`
        )
        expect(keptStats.order_count).toBe('2')
        await startServerWithSchema(ordersApp([{ id: 4, name: 'note', type: 'single-line-text' }]))
        const freshStats = await executeQuery(
          `SELECT order_count, total_amount FROM order_stats WHERE customer_id = 1`
        )
        expect(freshStats.order_count).toBe('3')
        expect(parseFloat(freshStats.total_amount)).toBe(450.0)
      })

      await test.step('MIGRATION-VIEW-006: drop view cascade', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'name', type: 'single-line-text', required: true }],
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                { id: 2, name: 'user_id', type: 'integer' },
                { id: 3, name: 'status', type: 'single-line-text' },
              ],
              views: [
                {
                  id: 'user_orders',
                  name: 'User Orders',
                  query: 'SELECT u.name, o.status FROM users u JOIN orders o ON u.id = o.user_id',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name) VALUES ('Alice')`,
          `INSERT INTO orders (user_id, status) VALUES (1, 'active'), (1, 'completed')`,
          `CREATE VIEW active_orders AS SELECT * FROM user_orders WHERE status = 'active'`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'name', type: 'single-line-text', required: true }],
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                { id: 2, name: 'user_id', type: 'integer' },
                { id: 3, name: 'status', type: 'single-line-text' },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        const userOrdersExists = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'user_orders'`
        )
        expect(userOrdersExists.count).toBe('0')
        const activeOrdersExists = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.views WHERE table_name = 'active_orders'`
        )
        expect(activeOrdersExists.count).toBe('0')
        const users = await executeQuery(`SELECT COUNT(*) as count FROM users`)
        expect(users.count).toBe('1')
      })

      await test.step('MIGRATION-VIEW-SQLITE-001: a materialized view boots and is queryable on SQLite', async () => {
        // Own boot for the SQLite lane, and last: `resetPublicSchema` is a
        // Postgres `DROP SCHEMA public` with no SQLite equivalent, so no
        // Postgres step may follow. SQLite has no materialized views, so the
        // engine must degrade `materialized: true` to a plain view rather
        // than emitting Postgres-only DDL.
        //
        // POSITIVE CONTROL, inline: the same table and query are booted FIRST with
        // `materialized` omitted. It passing pins any failure to the one flag.
        const ordersTable = {
          id: 1,
          name: 'orders',
          fields: [
            { id: 2, name: 'customer_id', type: 'integer' as const },
            { id: 3, name: 'amount', type: 'decimal' as const },
          ],
          permissions: { read: 'all' } as const,
        }
        const statsQuery =
          'SELECT customer_id, COUNT(*) as order_count, SUM(amount) as total_amount FROM orders GROUP BY customer_id'
        const sqlite = { databaseEngine: 'sqlite' as const }

        await startServerWithSchema({ name: 'sqlite-views', tables: [ordersTable] }, sqlite)
        await executeQuery([
          `INSERT INTO orders (customer_id, amount) VALUES (1, 100.00), (1, 150.00), (2, 200.00)`,
        ])

        await startServerWithSchema(
          {
            name: 'sqlite-views',
            tables: [
              {
                ...ordersTable,
                views: [{ id: 'plain_order_stats', name: 'Plain Order Stats', query: statsQuery }],
                permissions: { read: 'all' },
              },
            ],
          },
          sqlite
        )
        const plainStats = await executeQuery(
          `SELECT order_count FROM plain_order_stats WHERE customer_id = 1`
        )
        expect(Number(plainStats.order_count)).toBe(2)

        await startServerWithSchema(
          {
            name: 'sqlite-views',
            tables: [
              {
                ...ordersTable,
                views: [
                  {
                    id: 'mat_order_stats',
                    name: 'Materialized Order Stats',
                    query: statsQuery,
                    materialized: true,
                  },
                ],
                permissions: { read: 'all' },
              },
            ],
          },
          sqlite
        )
        const matStats = await executeQuery(
          `SELECT order_count, total_amount FROM mat_order_stats WHERE customer_id = 1`
        )
        expect(Number(matStats.order_count)).toBe(2)
        expect(Number(matStats.total_amount)).toBe(250)
      })
    }
  )
})

// ============================================================================
// A view whose id is a SQL keyword (MIGRATION-VIEW-007)
//
// DEC-255: every identifier the view, trigger and index statements generate is
// quoted as the migration path quotes a table name (DEC-227), so a keyword is
// only a name.
// ============================================================================

/** An order book; its two views get the ids the test hands it. */
const orderBookApp = (allId: string, openId: string) => ({
  name: 'order-book',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 2, name: 'reference', type: 'single-line-text' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
      ],
      views: [
        { id: allId, name: 'Every order' },
        {
          id: openId,
          name: 'Open orders',
          filters: { and: [{ field: 'status', operator: 'equals' as const, value: 'open' }] },
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-INDEXES-VIEWS: view ids that are SQL keywords', () => {
  test(
    'MIGRATION-VIEW-007: a view whose id is a SQL keyword boots and reads its rows, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        // GIVEN (control): an order book whose views carry plain ids boots,
        // and holds three orders, two of them open
        await startServerWithSchema(orderBookApp('every_order', 'open_orders'), {
          databaseEngine,
        })
        await executeQuery([
          `INSERT INTO orders (reference, status) VALUES ('ORD-1001', 'open'), ('ORD-1002', 'shipped'), ('ORD-1003', 'open')`,
        ])
        const everyOrder = await executeQuery(`SELECT COUNT(*) AS count FROM every_order`)
        expect(Number(everyOrder.count), databaseEngine).toBe(3)

        // WHEN: the same views are renamed `all` and `order`, both SQL keywords
        await startServerWithSchema(orderBookApp('all', 'order'), { databaseEngine })

        // THEN: the app boots, and `all` reads every order
        const all = await executeQuery(`SELECT COUNT(*) AS count FROM "all"`)
        expect(Number(all.count), databaseEngine).toBe(3)

        // AND: `order` reads the open ones only
        const open = await executeQuery(`SELECT reference FROM "order" ORDER BY reference`)
        expect(open.rows, databaseEngine).toEqual([
          { reference: 'ORD-1001' },
          { reference: 'ORD-1003' },
        ])
      }
    }
  )

  // A sibling of MIGRATION-SCHEMA-EVOLUTION-INDEXES-VIEWS-REGRESSION-3.
  test(
    'MIGRATION-SCHEMA-EVOLUTION-INDEXES-VIEWS-REGRESSION-4: an order book names its views all and order and boots on either engine',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await test.step('MIGRATION-VIEW-007: keyword view ids boot and read on both engines', async () => {
        for (const databaseEngine of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(orderBookApp('all', 'order'), { databaseEngine })
          await executeQuery([
            `INSERT INTO orders (reference, status) VALUES ('ORD-2001', 'open'), ('ORD-2002', 'shipped')`,
          ])
          const open = await executeQuery(`SELECT COUNT(*) AS count FROM "order"`)
          expect(Number(open.count), databaseEngine).toBe(1)
        }
      })
    }
  )
})
