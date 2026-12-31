/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Table Advanced Features
 *
 */

// ── PostgreSQL objects: the `postgres` block and refreshed materialized views ──
//
// Refusals are asserted on their full sentence, as the decision
// record words them, and each negative sits beside a control that passes.

/** The sentence a validate or a start prints for a `postgres` block on SQLite. */
const NEEDS_POSTGRES =
  'This app declares a postgres block, which needs a PostgreSQL database: set DATABASE_URL to one, or remove the block.'

/**
 * A PostgreSQL address for `sovrium validate`, which reads `DATABASE_URL` to
 * learn the engine and connects to nothing. Port 9 is closed, so a validate
 * that did try to connect would fail instead of passing by accident.
 */
const POSTGRES_URL_NEVER_DIALLED = 'postgresql://sovrium:sovrium@127.0.0.1:9/never_dialled'

/** The refusal of an extension that reaches what an app's data has no business reaching. */
const refusedExtension = (name: string, reach: string): string =>
  `The PostgreSQL extension "${name}" is refused: it gives SQL access to ${reach}, which an app's configuration may not grant.`

/** A small CRM whose usernames are compared without regard to case. */
const membersApp = (postgres?: Record<string, unknown>) =>
  ({
    name: 'members-crm',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'members',
        fields: [
          { id: 1, name: 'display_name', type: 'single-line-text', required: true },
          { id: 2, name: 'username', type: 'single-line-text', required: true },
          { id: 3, name: 'active', type: 'checkbox' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    ...(postgres === undefined ? {} : { postgres }),
  }) as const

/** Validate one config file with the given environment, and clean it up. */
const validateConfig = async (
  app: unknown,
  env: Record<string, string>
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath], {
      clearEnv: true,
      env,
    })
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Whether a table exists in the app schema, read from the catalog. */
const tableExists = async (
  executeQuery: (query: string) => Promise<{ rows: Array<Record<string, unknown>> }>,
  table: string
): Promise<boolean> => {
  const result = await executeQuery(`SELECT to_regclass('public.${table}') IS NOT NULL AS present`)
  return result.rows[0]?.['present'] === true
}

/**
 * A shop whose orders view `revenue_by_customer` aggregates over the
 * customers table declared AFTER it, so the view can only be created once
 * both tables exist. Written as a query, the view declares no permissions:
 * it is served only to a caller who reads every table of the app in full,
 * here an admin or a member, never a viewer, whom the customers read refuses.
 */
const shopApp = (refresh?: Record<string, unknown>, query?: string) =>
  ({
    name: 'shop',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 1, name: 'customer_id', type: 'integer', required: true },
          { id: 2, name: 'amount', type: 'decimal', required: true },
        ],
        permissions: { read: 'authenticated' },
        views: [
          {
            id: 'revenue_by_customer',
            name: 'Revenue by customer',
            query:
              query ??
              'SELECT c.id AS customer_id, c.name AS customer, SUM(o.amount) AS revenue FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.id, c.name',
            materialized: true,
            ...(refresh === undefined ? {} : { refresh }),
          },
        ],
      },
      {
        id: 2,
        name: 'customers',
        fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
        permissions: { read: ['admin', 'member'] },
      },
    ],
  }) as const

/** The opening every refusal of the shop's view query starts with. */
const SHOP_VIEW_QUERY = 'The query of the view "revenue_by_customer" of table "orders"'

/**
 * Four view queries that each hold a second statement (a harmless stand-in
 * that creates a table) behind a construct on which a reader of the text and
 * PostgreSQL could disagree: a carriage return ending a `--` comment, an array
 * whose brackets hold a quote, a dollar sign after a non-ASCII letter, and a
 * string continued on the next line.
 */
const HIDDEN_SECOND_STATEMENTS = [
  {
    query: 'SELECT 1 AS a --\r; CREATE TABLE stray_cr (n int)',
    stray: 'stray_cr',
    refusal: `${SHOP_VIEW_QUERY} holds a carriage return at position 17 that no line feed follows: end each line with a line feed, or with a carriage return and a line feed, instead.`,
  },
  {
    query: "SELECT ARRAY['a]'] AS x; CREATE TABLE stray_bracket (n int); SELECT '1' AS y --'",
    stray: 'stray_bracket',
    refusal: `${SHOP_VIEW_QUERY} holds a second statement after the semicolon at position 24: a view's query is one SELECT, which may end with semicolons and comments, so remove what follows the first statement instead.`,
  },
  {
    query: 'SELECT 1 AS é$a$; CREATE TABLE stray_dollar (n int); SELECT 1 AS é$a$',
    stray: 'stray_dollar',
    refusal: `${SHOP_VIEW_QUERY} holds the character "é" at position 13 outside quoted text: on PostgreSQL write a name holding it between double quotes instead.`,
  },
  {
    query: "SELECT E'a'\n'\\'' AS z; CREATE TABLE stray_continued (n int); --'",
    stray: 'stray_continued',
    refusal: `${SHOP_VIEW_QUERY} continues a string on the next line at position 13: write the string on one line instead.`,
  },
] as const

/**
 * The shop's revenue query as an operator on Windows writes it: a CTE, a
 * window, FILTER, a cast, an array holding a bracket and a semicolon in
 * quotes, a dollar-quoted string, a JSON operator, lines ending with a
 * carriage return and a line feed, and a comment after the final semicolon.
 */
const ORDINARY_VIEW_QUERY = [
  'WITH ranked AS (',
  '  SELECT o.customer_id, o.amount, rank() OVER (PARTITION BY o.customer_id ORDER BY o.amount DESC) AS place',
  '  FROM orders o',
  ')',
  'SELECT c.id AS customer_id, c.name AS customer, SUM(r.amount)::numeric(12,2) AS revenue,',
  '  count(*) FILTER (WHERE r.place = 1) AS top_orders,',
  "  ARRAY[']', 'a;b'] AS marks, $$it's; fine$$ AS note,",
  "  jsonb_build_object('name', c.name)->>'name' AS label",
  'FROM ranked r JOIN customers c ON c.id = r.customer_id',
  'GROUP BY c.id, c.name; -- revenue per customer',
].join('\r\n')

/** An invoices table with one check constraint and one unique rule holding under a condition. */
const billingApp = (check: string, where: string) =>
  ({
    name: 'billing',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text', required: true },
          { id: 2, name: 'amount', type: 'decimal', required: true },
          { id: 3, name: 'paid', type: 'checkbox' },
        ],
        constraints: [{ name: 'chk_positive_amount', check }],
        unique: [{ fields: ['number'], where, name: 'idx_open_number' }],
      },
    ],
  }) as const

/**
 * A sales report: an orders table with a plain view written as a query, and,
 * when given, a `postgres` block (which needs PostgreSQL even when empty).
 */
const reportApp = (query: string, postgres?: Record<string, unknown>) =>
  ({
    name: 'sales-report',
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [{ id: 1, name: 'amount', type: 'decimal', required: true }],
        views: [{ id: 'large_orders', name: 'Large orders', query }],
      },
    ],
    ...(postgres === undefined ? {} : { postgres }),
  }) as const

/** The opening every refusal of the sales report's view query starts with. */
const REPORT_VIEW_QUERY = 'The query of the view "large_orders" of table "orders"'

/**
 * Invoices whose number is unique among the records its unique rule's `where`
 * condition admits.
 */
const invoiceIndexApp = (where: string) =>
  ({
    name: 'invoice-numbers',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text', required: true },
          { id: 2, name: 'paid', type: 'checkbox' },
        ],
        unique: [{ fields: ['number'], where, name: 'idx_open_number' }],
      },
    ],
  }) as const

/** An invoice total stored in a PostgreSQL domain whose check is `check`. */
const invoicingApp = (check: string) =>
  ({
    name: 'invoicing',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
      },
    ],
    postgres: {
      types: [{ name: 'positive_amount', kind: 'domain', base: 'numeric(12,2)', check }],
      columns: { 'invoices.total': 'positive_amount' },
    },
  }) as const

/** Run `sovrium refresh` against the database and install the running server uses. */
const refreshViews = async (
  app: unknown,
  server: { readonly databaseUrl: string | undefined; readonly dataDir: string | undefined },
  args: readonly string[]
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { stdout, stderr, exitCode } = await captureCliCommand('refresh', [configPath, ...args], {
      env: { DATABASE_URL: server.databaseUrl!, SOVRIUM_DATA_DIR: server.dataDir! },
    })
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** A helpdesk whose ticket priority is stored in a declared enum with the same values as its options. */
const helpdeskEnumApp = (values: readonly string[]) =>
  ({
    name: 'helpdesk',
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'priority', type: 'single-select', options: values },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    postgres: {
      types: [{ name: 'ticket_priority', kind: 'enum', values }],
      columns: { 'tickets.priority': 'ticket_priority' },
    },
  }) as const

/** The members CRM plus a tickets table, with a citext extension, an enum type and the given column types. */
const helpdeskColumnsApp = (postgres: Record<string, unknown>, options: readonly string[]) => ({
  name: 'helpdesk',
  tables: [
    ...membersApp().tables,
    {
      id: 2,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'priority', type: 'single-select', options },
      ],
    },
  ],
  postgres: {
    extensions: [{ name: 'citext' }],
    types: [{ name: 'ticket_priority', kind: 'enum', values: ['low', 'normal', 'urgent'] }],
    ...postgres,
  },
})

/** An event log with one table, and an optional postgres block. */
const eventLogApp = (postgres?: Record<string, unknown>) =>
  ({
    name: 'event-log',
    tables: [
      {
        id: 1,
        name: 'events',
        fields: [{ id: 1, name: 'kind', type: 'single-line-text', required: true }],
      },
    ],
    ...(postgres === undefined ? {} : { postgres }),
  }) as const

/** The table access method a table of the public schema is stored in. */
const accessMethodQuery = (table: string) =>
  `SELECT a.amname AS method FROM pg_class c JOIN pg_am a ON a.oid = c.relam
    WHERE c.relname = '${table}' AND c.relnamespace = 'public'::regnamespace`

/** The stand-in for a second table access method, created once per database. */
const STAND_IN_ACCESS_METHOD = `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_am WHERE amname = 'sovrium_heap_copy') THEN
    CREATE ACCESS METHOD sovrium_heap_copy TYPE TABLE HANDLER heap_tableam_handler;
  END IF;
END $$`

/** The event log with a second field on its events table, which a start migrates. */
const eventLogWithSource = () =>
  ({
    name: 'event-log',
    tables: [
      {
        id: 1,
        name: 'events',
        fields: [
          { id: 1, name: 'kind', type: 'single-line-text', required: true },
          { id: 2, name: 'source', type: 'single-line-text' },
        ],
      },
    ],
  }) as const

/** A ledger whose orders view `order_totals` stores the result of the given query. */
const ledgerApp = (amountName: string, query: string) =>
  ({
    name: 'ledger',
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [{ id: 1, name: amountName, type: 'decimal', required: true }],
        views: [{ id: 'order_totals', name: 'Order totals', query, materialized: true }],
      },
    ],
  }) as const

test.describe('US-TABLES-TABLE-ADVANCED: Advanced Table Configuration', () => {
  test(
    'APP-TABLES-ADVANCED-001: table-level constraints enforce business rules',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A table with a CHECK constraint ensuring positive amounts
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'amount', type: 'decimal', required: true },
              { id: 2, name: 'customer_id', type: 'integer', required: true },
            ],
            constraints: [{ name: 'chk_amount_positive', check: 'amount > 0' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting a record with a positive amount
      await executeQuery('INSERT INTO orders (amount, customer_id) VALUES (50.00, 1)')
      const valid = await executeQuery('SELECT amount FROM orders WHERE id = 1')

      // THEN: The record is stored successfully
      expect(parseFloat(valid.amount)).toBe(50.0)

      // WHEN: Inserting a record with a negative amount
      // THEN: The database rejects the insert with a constraint violation
      await expect(
        executeQuery('INSERT INTO orders (amount, customer_id) VALUES (-10.00, 2)')
      ).rejects.toThrow(/violates check constraint/)
    }
  )

  test(
    'APP-TABLES-ADVANCED-002: foreign keys reference fields in other tables',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Two tables where orders.customer_id references customers.id
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              { id: 1, name: 'amount', type: 'decimal', required: true },
              { id: 2, name: 'customer_id', type: 'integer', required: true },
            ],
            foreignKeys: [
              {
                name: 'fk_orders_customer',
                fields: ['customer_id'],
                referencedTable: 'customers',
                referencedFields: ['id'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Creating a customer and an order referencing that customer
      await executeQuery("INSERT INTO customers (name) VALUES ('Acme Corp')")
      await executeQuery('INSERT INTO orders (amount, customer_id) VALUES (200.00, 1)')
      const order = await executeQuery('SELECT customer_id FROM orders WHERE id = 1')

      // THEN: The foreign key relationship is established
      expect(order.customer_id).toBe(1)

      // WHEN: Inserting an order referencing a non-existent customer
      // THEN: The foreign key constraint rejects the insert
      await expect(
        executeQuery('INSERT INTO orders (amount, customer_id) VALUES (100.00, 999)')
      ).rejects.toThrow(/foreign key/)
    }
  )

  test(
    'APP-TABLES-ADVANCED-003: a view filtering on one field and sorting by another gives the table one index spanning both fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: orders whose "Active, newest first" view keeps the active orders
      // sorted by date, and which declare no index
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'status', type: 'single-line-text', required: true },
              { id: 2, name: 'created_at', type: 'date', required: true },
              { id: 3, name: 'amount', type: 'decimal', required: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            views: [
              {
                id: 'active_newest_first',
                name: 'Active, newest first',
                filters: { field: 'status', operator: 'equals', value: 'active' },
                sorts: [{ field: 'created_at', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      const index = await executeQuery(
        "SELECT indexdef FROM pg_indexes WHERE tablename = 'orders' AND indexname LIKE 'sovrium\\_%'"
      )
      // THEN: the table holds one index over the status then the date
      expect(index.rows).toEqual([
        {
          indexdef:
            'CREATE INDEX sovrium_orders_status_created_at ON public.orders USING btree (status, created_at)',
        },
      ])

      // WHEN: Inserting records and querying with index-covered columns
      await executeQuery(
        "INSERT INTO orders (status, created_at, amount) VALUES ('active', '2026-01-15', 100.00)"
      )
      await executeQuery(
        "INSERT INTO orders (status, created_at, amount) VALUES ('active', '2026-02-20', 250.00)"
      )
      await executeQuery(
        "INSERT INTO orders (status, created_at, amount) VALUES ('completed', '2026-01-10', 75.00)"
      )

      // AND: a query filtering on both indexed columns returns the right orders
      const result = await executeQuery(
        "SELECT COUNT(*)::integer AS count FROM orders WHERE status = 'active' AND created_at >= '2026-01-01'"
      )
      expect(result.count).toBe(2)
    }
  )

  test(
    'APP-TABLES-ADVANCED-004: a rules lock refuses changing the fields of a locked record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table whose lock rule freezes an order once its status is 'completed'
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'single-select',
                options: ['active', 'completed', 'cancelled'],
              },
              { id: 2, name: 'amount', type: 'decimal', required: true },
            ],
            rules: [
              {
                name: 'order-frozen-once-completed',
                kind: 'lock',
                when: { field: 'status', operator: 'eq', value: 'completed' },
                message: 'A completed order can no longer be changed.',
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: An active order is created, re-priced, then completed
      const createResp = await request.post('/api/tables/orders/records', {
        data: { fields: { status: 'active', amount: 100 } },
      })
      expect(createResp.status()).toBe(201)
      const { id } = (await createResp.json()) as { id: string | number }

      // THEN (control): an active order takes the new amount
      const repriced = await request.patch(`/api/tables/orders/records/${id}`, {
        data: { fields: { amount: 150 } },
      })
      expect(repriced.status()).toBe(200)
      const completed = await request.patch(`/api/tables/orders/records/${id}`, {
        data: { fields: { status: 'completed' } },
      })
      expect(completed.status()).toBe(200)

      // WHEN: The completed order is re-priced
      const updateResp = await request.patch(`/api/tables/orders/records/${id}`, {
        data: { fields: { amount: 200 } },
      })

      // THEN: The update is refused with the rule's message, naming the field and the rule
      expect(updateResp.status()).toBe(400)
      expect(await updateResp.json()).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: 'A completed order can no longer be changed.',
        field: 'amount',
        rule: 'order-frozen-once-completed',
      })

      // AND: The order keeps the amount it was completed with
      const { rows } = await executeQuery('SELECT amount FROM orders WHERE id = $1', [id])
      expect(Number(rows[0]?.amount)).toBe(150)
    }
  )

  test(
    'APP-TABLES-ADVANCED-006: permission overrides allow role-specific access',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: A table where only admins can delete (overriding default permissions)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'amount', type: 'decimal', required: true }],
            permissions: {
              read: 'all',
              create: 'authenticated',
              override: {
                admin: { delete: 'all' },
              },
            },
          },
        ],
      })

      // WHEN: A member creates a record
      await createAuthenticatedMember({ email: 'member@test.example', password: 'Pass1234!' })
      const createResp = await request.post('/api/tables/orders/records', {
        data: { fields: { amount: 100 } },
      })
      expect(createResp.status()).toBe(201)

      // WHEN: The member tries to delete
      const memberDeleteResp = await request.delete('/api/tables/orders/records/1')

      // THEN: The member cannot delete (no delete permission).
      // 404 (not 403) per pre-launch security S1 anti-enumeration: unauthorized
      // mutations return 404 to avoid signaling write-permission boundaries.
      // S1: anti-enumeration
      expect(memberDeleteResp.status()).toBe(404)

      // WHEN: An admin deletes the same record
      await createAuthenticatedAdmin({ email: 'admin@test.example', password: 'Pass1234!' })
      const adminDeleteResp = await request.delete('/api/tables/orders/records/1')

      // THEN: The admin can delete (override grants delete permission).
      // A successful soft-delete returns 204 No Content (matches the
      // established DELETE endpoint pattern in API-TABLES-RECORDS-DELETE-*).
      expect(adminDeleteResp.status()).toBe(204)
    }
  )

  test(
    'APP-TABLES-ADVANCED-007: view permissions restrict access per view',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table with a named view that requires authentication to read
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'single-select',
                options: ['active', 'completed'],
              },
              { id: 2, name: 'amount', type: 'decimal', required: true },
            ],
            permissions: { read: 'all' },
            views: [
              {
                id: 'active-orders',
                name: 'active-orders',
                permissions: { read: 'authenticated' },
              },
            ],
          },
        ],
      })

      // WHEN: An unauthenticated user tries to access the view
      const unauthResp = await request.get('/api/tables/orders/views/active-orders')

      // THEN: Access is denied
      expect(unauthResp.status()).toBe(401)

      // WHEN: An authenticated user accesses the view
      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })
      const authResp = await request.get('/api/tables/orders/views/active-orders')

      // THEN: The view data is returned
      expect(authResp.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-ADVANCED-008: a single-select field declaring `conditions` is refused, with a message naming the table `rules` lock that replaces it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An orders table whose status field still locks a completed order
      // with the removed single-select `conditions`

      // WHEN: The app is started
      // THEN: It is refused, the message saying `conditions` has been removed
      // and showing the table `rules` lock that replaces it
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                {
                  id: 1,
                  name: 'status',
                  type: 'single-select',
                  options: ['active', 'completed'],
                  conditions: [{ when: 'completed', then: { readOnly: true } }],
                },
                { id: 2, name: 'amount', type: 'decimal' },
              ],
            },
          ],
        } as never)
      ).rejects.toThrow(/`conditions` has been removed[\s\S]*rules: \[\{[\s\S]*kind: lock/)
    }
  )

  test(
    'APP-TABLES-ADVANCED-009: an app declaring a `postgres` block is refused by `sovrium validate` when `DATABASE_URL` names no PostgreSQL database',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a members CRM declaring citext in its postgres block, and the
      // same CRM without the block
      const withBlock = membersApp({
        extensions: [{ name: 'citext' }],
        columns: { 'members.username': 'citext' },
      })
      const withoutBlock = membersApp()

      // WHEN: both are validated with no DATABASE_URL (the SQLite default),
      // and the one with the block again with a PostgreSQL DATABASE_URL
      const control = await validateConfig(withoutBlock, {})
      const onSqlite = await validateConfig(withBlock, {})
      const onPostgres = await validateConfig(withBlock, {
        DATABASE_URL: POSTGRES_URL_NEVER_DIALLED,
      })

      // THEN: the plain CRM validates on SQLite (control)
      expect(control.exitCode).toBe(0)
      // THEN: the block is refused on SQLite with the sentence naming what it needs
      expect(onSqlite.exitCode).not.toBe(0)
      expect(onSqlite.output).toContain(NEEDS_POSTGRES)
      // THEN: the same file validates once the environment names PostgreSQL
      expect(onPostgres.exitCode).toBe(0)
      expect(onPostgres.output).not.toContain(NEEDS_POSTGRES)
    }
  )

  test(
    'APP-TABLES-ADVANCED-010: a start on SQLite refuses an app declaring a `postgres` block with the same sentence, before any table is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the members CRM without the block boots on SQLite (control)
      const control = await startServerWithSchema(membersApp(), {
        databaseEngine: 'sqlite',
        mode: 'spawn',
      })
      expect(control.databaseUrl).toMatch(/^file:/)

      // WHEN: the CRM declaring a postgres block is started on SQLite
      const refusal = await startServerWithSchema(
        membersApp({ extensions: [{ name: 'citext' }] }),
        { databaseEngine: 'sqlite', mode: 'spawn', freshDatabase: true }
      ).then(
        () => 'started',
        (error: unknown) => String(error)
      )

      // THEN: the start is refused with validate's sentence, before any table
      // is migrated: no migration error and no bug-report address
      expect(refusal).toContain(NEEDS_POSTGRES)
      expect(refusal).not.toMatch(/SchemaInitializationError|CREATE TABLE|report this/i)
    }
  )

  test(
    'APP-TABLES-ADVANCED-011: declared extensions are installed at boot, at the default version, at a pinned version, and in a named schema',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a members CRM declaring citext (default version), pg_trgm pinned
      // to 1.5, hstore in its own `extensions` schema, and fuzzystrmatch
      await startServerWithSchema(
        membersApp({
          extensions: [
            { name: 'citext' },
            { name: 'pg_trgm', version: '1.5' },
            { name: 'hstore', schema: 'extensions' },
            { name: 'fuzzystrmatch' },
          ],
        })
      )

      // WHEN: the installed extensions are read from the catalog
      const installed = await executeQuery(
        `SELECT e.extname AS name, e.extversion AS version, n.nspname AS schema
           FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
          WHERE e.extname IN ('citext', 'fuzzystrmatch', 'pg_trgm', 'hstore')
          ORDER BY e.extname`
      )
      const citextDefault = await executeQuery(
        `SELECT default_version FROM pg_available_extensions WHERE name = 'citext'`
      )

      // THEN: all four are installed where and at the version the config says
      expect(installed.rows).toEqual([
        { name: 'citext', version: citextDefault.rows[0]?.['default_version'], schema: 'public' },
        { name: 'fuzzystrmatch', version: expect.any(String), schema: 'public' },
        { name: 'hstore', version: expect.any(String), schema: 'extensions' },
        { name: 'pg_trgm', version: '1.5', schema: 'public' },
      ])
      // THEN: the app's own table was migrated beside them
      expect(await tableExists(executeQuery, 'members')).toBe(true)
    }
  )

  test(
    'APP-TABLES-ADVANCED-012: an extension the server does not provide, or a version it does not offer, is refused at boot by name, before any table is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a members CRM declaring PostGIS, which this PostgreSQL server
      // does not provide (it is on the list an app may declare)
      // WHEN: it is started
      // THEN: the boot is refused, naming the extension and what to do
      await expect(
        startServerWithSchema(membersApp({ extensions: [{ name: 'postgis' }] }))
      ).rejects.toThrow(
        'The PostgreSQL server does not provide the extension "postgis" that this app declares: install it on the server, or remove it from postgres.extensions.'
      )
      // THEN: nothing was migrated
      expect(await tableExists(executeQuery, 'members')).toBe(false)

      // GIVEN: the same CRM pinning citext to a version the server does not offer
      // WHEN: it is started
      // THEN: the boot is refused, listing the versions the server offers
      await expect(
        startServerWithSchema(membersApp({ extensions: [{ name: 'citext', version: '9.9' }] }))
      ).rejects.toThrow(
        'The PostgreSQL server provides the extension "citext" at versions 1.4, 1.5, 1.6, not at "9.9" that this app declares.'
      )
      expect(await tableExists(executeQuery, 'members')).toBe(false)
      const citext = await executeQuery(`SELECT 1 FROM pg_extension WHERE extname = 'citext'`)
      expect(citext.rowCount).toBe(0)

      // GIVEN: the same CRM declaring citext at a version the server offers (control)
      // WHEN: it is started
      // THEN: it boots and migrates its table
      await startServerWithSchema(membersApp({ extensions: [{ name: 'citext', version: '1.6' }] }))
      expect(await tableExists(executeQuery, 'members')).toBe(true)
    }
  )

  test(
    'APP-TABLES-ADVANCED-013: `sovrium validate` refuses an extension reaching the file system, the network, other databases, an unsandboxed language, the server scheduler or the statements of other sessions, and any other extension off the list',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a PostgreSQL environment, and one members CRM per extension
      const env = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
      const refusals: ReadonlyArray<readonly [string, string]> = [
        ['dblink', 'other databases'],
        ['postgres_fdw', 'other databases'],
        ['file_fdw', "the server's file system"],
        ['adminpack', "the server's file system"],
        ['http', 'the network'],
        ['plpython3u', 'programs in a language the database does not sandbox'],
        ['plperlu', 'programs in a language the database does not sandbox'],
        ['pg_cron', 'jobs the server runs on its own schedule'],
        ['pg_stat_statements', 'the statements other sessions run'],
      ]

      // WHEN: the CRM declaring citext, an extension on the list, is validated
      const control = await validateConfig(membersApp({ extensions: [{ name: 'citext' }] }), env)
      // THEN: it validates (control)
      expect(control.exitCode).toBe(0)

      for (const [name, reach] of refusals) {
        // WHEN: the CRM declaring a reaching extension is validated
        const result = await validateConfig(membersApp({ extensions: [{ name }] }), env)
        // THEN: it is refused, saying what the extension reaches
        expect(result.exitCode, name).not.toBe(0)
        expect(result.output, name).toContain(refusedExtension(name, reach))
      }

      // WHEN: the CRM declaring an extension that is off the list is validated
      const offList = await validateConfig(membersApp({ extensions: [{ name: 'xml2' }] }), env)
      // THEN: it is refused by name
      expect(offList.exitCode).not.toBe(0)
      expect(offList.output).toContain(
        'The PostgreSQL extension "xml2" is not on the list of extensions an app may declare.'
      )
    }
  )

  test(
    'APP-TABLES-ADVANCED-014: a field whose column is a type the database provides is written and read back as text, filtered with the type equality, and a value the type refuses is answered 400',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a members CRM whose username is citext, whose external reference
      // is a uuid, whose embedding is a vector(3) and whose availability is a
      // tstzrange, each declared on a text field
      await startServerWithSchema({
        name: 'members-crm',
        tables: [
          {
            id: 1,
            name: 'members',
            fields: [
              { id: 1, name: 'display_name', type: 'single-line-text', required: true },
              { id: 2, name: 'username', type: 'single-line-text', required: true },
              { id: 3, name: 'external_ref', type: 'single-line-text' },
              { id: 4, name: 'embedding', type: 'long-text' },
              { id: 5, name: 'availability', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        postgres: {
          extensions: [{ name: 'citext' }, { name: 'vector' }],
          columns: {
            'members.username': 'citext',
            'members.external_ref': 'uuid',
            'members.embedding': 'vector(3)',
            'members.availability': 'tstzrange',
          },
        },
      } as const)

      // THEN: each column is stored in the declared type
      const columns = await executeQuery(
        `SELECT column_name AS name, udt_name AS type FROM information_schema.columns
          WHERE table_name = 'members' AND column_name IN ('username', 'external_ref', 'embedding', 'availability')
          ORDER BY column_name`
      )
      expect(columns.rows).toEqual([
        { name: 'availability', type: 'tstzrange' },
        { name: 'embedding', type: 'vector' },
        { name: 'external_ref', type: 'uuid' },
        { name: 'username', type: 'citext' },
      ])

      // WHEN: two members are created through the records API
      const ada = await request.post('/api/tables/members/records', {
        data: {
          fields: {
            display_name: 'Ada Lovelace',
            username: 'AdaL',
            external_ref: '3f2b8c1e-7a4d-4e9b-9c2a-1d5e6f7a8b9c',
            embedding: '[1,2,3]',
            availability: '["2026-11-13 09:00:00+00","2026-11-13 10:00:00+00")',
          },
        },
      })
      const grace = await request.post('/api/tables/members/records', {
        data: { fields: { display_name: 'Grace Hopper', username: 'GraceH' } },
      })
      expect(ada.status()).toBe(201)
      expect(grace.status()).toBe(201)

      // THEN: Ada's values read back as their PostgreSQL text form
      const adaId = (await ada.json()).id
      const read = await request.get(`/api/tables/members/records/${adaId}`)
      expect(read.status()).toBe(200)
      expect((await read.json()).fields).toMatchObject({
        username: 'AdaL',
        external_ref: '3f2b8c1e-7a4d-4e9b-9c2a-1d5e6f7a8b9c',
        embedding: '[1,2,3]',
        availability: '["2026-11-13 09:00:00+00","2026-11-13 10:00:00+00")',
      })

      // WHEN: members are filtered on username equal to "adal" (another case)
      const byUsername = await request.get(
        `/api/tables/members/records?filter=${encodeURIComponent(
          JSON.stringify({ and: [{ field: 'username', operator: 'equals', value: 'adal' }] })
        )}`
      )
      // THEN: citext equality finds Ada and only Ada
      expect(byUsername.status()).toBe(200)
      expect(
        (await byUsername.json()).records.map(
          (record: { fields: { display_name: string } }) => record.fields.display_name
        )
      ).toEqual(['Ada Lovelace'])

      // WHEN: the same comparison is made on the plain text display name (control)
      const byDisplayName = await request.get(
        `/api/tables/members/records?filter=${encodeURIComponent(
          JSON.stringify({
            and: [{ field: 'display_name', operator: 'equals', value: 'ada lovelace' }],
          })
        )}`
      )
      // THEN: a plain text column still compares with its case
      expect((await byDisplayName.json()).records).toEqual([])

      // WHEN: a member is created with an external reference that is not a uuid
      const malformed = await request.post('/api/tables/members/records', {
        data: {
          fields: { display_name: 'Alan Turing', username: 'AlanT', external_ref: 'not-a-uuid' },
        },
      })
      // THEN: it is answered 400 and nothing is stored
      expect(malformed.status()).toBe(400)
      const count = await executeQuery(`SELECT COUNT(*)::int AS n FROM members`)
      expect(count.rows[0]?.['n']).toBe(2)
    }
  )

  test(
    'APP-TABLES-ADVANCED-015: a single-select field stored in a declared enum keeps its values through the records API, and a value appended to the enum later is added to the type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a helpdesk whose ticket priority is a declared enum with the
      // field's own options
      await startServerWithSchema(helpdeskEnumApp(['low', 'normal', 'urgent']))

      // THEN: the column is of the enum type, whose labels are the options in order
      const column = await executeQuery(
        `SELECT udt_name FROM information_schema.columns WHERE table_name = 'tickets' AND column_name = 'priority'`
      )
      expect(column.rows[0]?.['udt_name']).toBe('ticket_priority')
      const labelsOf = async () =>
        (
          await executeQuery(
            `SELECT e.enumlabel AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typname = 'ticket_priority' ORDER BY e.enumsortorder`
          )
        ).rows.map((row) => row['label'])
      expect(await labelsOf()).toEqual(['low', 'normal', 'urgent'])

      // WHEN: an urgent ticket is created through the records API
      const created = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Checkout page returns 500', priority: 'urgent' } },
      })
      // THEN: it is stored and read back with its priority
      expect(created.status()).toBe(201)
      const createdId = (await created.json()).id
      const read = await request.get(`/api/tables/tickets/records/${createdId}`)
      expect((await read.json()).fields.priority).toBe('urgent')

      // WHEN: the app is restarted with "critical" appended to the enum and the options
      await startServerWithSchema(helpdeskEnumApp(['low', 'normal', 'urgent', 'critical']))

      // THEN: the value is appended to the type and the existing ticket is kept
      expect(await labelsOf()).toEqual(['low', 'normal', 'urgent', 'critical'])
      const kept = await executeQuery(`SELECT priority::text AS priority FROM tickets`)
      expect(kept.rows).toEqual([{ priority: 'urgent' }])
      const critical = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Payments are down', priority: 'critical' } },
      })
      expect(critical.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-ADVANCED-016: a decimal field stored in a declared domain is checked by the database, and a value breaking the check is answered 400 and not stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: an invoicing app whose invoice total is a positive_amount domain
      await startServerWithSchema({
        name: 'invoicing',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text', required: true },
              { id: 2, name: 'total', type: 'decimal', required: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        postgres: {
          types: [
            { name: 'positive_amount', kind: 'domain', base: 'numeric(12,2)', check: 'VALUE > 0' },
          ],
          columns: { 'invoices.total': 'positive_amount' },
        },
      } as const)

      // THEN: the column's type is the domain
      const column = await executeQuery(
        `SELECT domain_name FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'total'`
      )
      expect(column.rows[0]?.['domain_name']).toBe('positive_amount')

      // WHEN: an invoice of 120.50 is created
      const valid = await request.post('/api/tables/invoices/records', {
        data: { fields: { reference: 'INV-2026-0042', total: 120.5 } },
      })
      // THEN: it is stored and read back as a number
      expect(valid.status()).toBe(201)
      const validId = (await valid.json()).id
      const read = await request.get(`/api/tables/invoices/records/${validId}`)
      expect((await read.json()).fields.total).toBe(120.5)

      // WHEN: an invoice of -5 is created
      const negative = await request.post('/api/tables/invoices/records', {
        data: { fields: { reference: 'INV-2026-0043', total: -5 } },
      })
      // THEN: the database's check refuses it: 400, and nothing is stored
      expect(negative.status()).toBe(400)
      const count = await executeQuery(`SELECT COUNT(*)::int AS n FROM invoices`)
      expect(count.rows[0]?.['n']).toBe(1)
    }
  )

  test(
    'APP-TABLES-ADVANCED-017: `sovrium validate` refuses a column type naming an unknown table, an unknown field, a field kind that keeps its own column, or an enum whose values differ from the options',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a PostgreSQL environment and a helpdesk with members and tickets
      const env = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
      const sameOptions = ['low', 'normal', 'urgent']

      // WHEN: the helpdesk with valid column types is validated (control)
      const control = await validateConfig(
        helpdeskColumnsApp(
          { columns: { 'members.username': 'citext', 'tickets.priority': 'ticket_priority' } },
          sameOptions
        ),
        env
      )
      // THEN: it validates
      expect(control.exitCode).toBe(0)

      // WHEN: a column type names a table the app does not declare
      const unknownTable = await validateConfig(
        helpdeskColumnsApp({ columns: { 'contactz.username': 'citext' } }, sameOptions),
        env
      )
      // THEN: it is refused, naming the table
      expect(unknownTable.exitCode).not.toBe(0)
      expect(unknownTable.output).toContain(
        'postgres.columns names the table "contactz", which this app does not declare.'
      )

      // WHEN: a column type names a field the table does not have
      const unknownField = await validateConfig(
        helpdeskColumnsApp({ columns: { 'members.user_name': 'citext' } }, sameOptions),
        env
      )
      // THEN: it is refused, naming the field
      expect(unknownField.exitCode).not.toBe(0)
      expect(unknownField.output).toContain(
        'postgres.columns names "members.user_name", but the table "members" has no field "user_name".'
      )

      // WHEN: a column type is set on a checkbox field
      const checkbox = await validateConfig(
        helpdeskColumnsApp({ columns: { 'members.active': 'citext' } }, sameOptions),
        env
      )
      // THEN: it is refused, saying the field keeps its own column type
      expect(checkbox.exitCode).not.toBe(0)
      expect(checkbox.output).toContain(
        'postgres.columns cannot change the column of "members.active": a checkbox field keeps its own column type.'
      )

      // WHEN: the enum's values differ from the single-select's options
      const mismatch = await validateConfig(
        helpdeskColumnsApp({ columns: { 'tickets.priority': 'ticket_priority' } }, [
          'low',
          'normal',
          'high',
        ]),
        env
      )
      // THEN: it is refused, listing both
      expect(mismatch.exitCode).not.toBe(0)
      expect(mismatch.output).toContain(
        'The enum type "ticket_priority" lists low, normal, urgent, but the field "tickets.priority" offers low, normal, high: an enum column needs the same values as the field\'s options.'
      )
    }
  )

  test(
    'APP-TABLES-ADVANCED-018: a start refuses a column type the database does not know, naming the field and the type, before any table is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a members CRM whose username column type is misspelled
      // WHEN: it is started
      // THEN: the boot is refused, naming the type, the field and the table
      await expect(
        startServerWithSchema(membersApp({ columns: { 'members.username': 'citxt' } }))
      ).rejects.toThrow(
        'The PostgreSQL database has no type "citxt", which this app declares for the field "username" of the table "members".'
      )
      // THEN: nothing was migrated
      expect(await tableExists(executeQuery, 'members')).toBe(false)

      // GIVEN: the same CRM with the type spelled right and its extension declared (control)
      // WHEN: it is started
      // THEN: it boots with the column in that type
      await startServerWithSchema(
        membersApp({ extensions: [{ name: 'citext' }], columns: { 'members.username': 'citext' } })
      )
      const column = await executeQuery(
        `SELECT udt_name FROM information_schema.columns WHERE table_name = 'members' AND column_name = 'username'`
      )
      expect(column.rows[0]?.['udt_name']).toBe('citext')
    }
  )

  test(
    'APP-TABLES-ADVANCED-019: `postgres.accessMethods` is refused at start, naming DATABASE_TABLE_ACCESS_METHOD, before any table is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an event log still placing its events table through the postgres block
      // WHEN: it is started
      // THEN: the start is refused, naming the operator's variable
      await expect(
        startServerWithSchema(eventLogApp({ accessMethods: { events: 'orioledb' } }))
      ).rejects.toThrow(
        '`accessMethods` has been removed from the `postgres` block: set `DATABASE_TABLE_ACCESS_METHOD` on the server'
      )
      // THEN: nothing was migrated
      expect(await tableExists(executeQuery, 'events')).toBe(false)
    }
  )

  test(
    'APP-TABLES-ADVANCED-020: a table placed in another access method before the upgrade stays in it through a start that migrates its table, with its rows',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the event log, whose events table an earlier release moved to a
      // second access method, holding one event. The E2E server offers only
      // `heap`, so the stand-in is created by hand, as OrioleDB would be.
      await startServerWithSchema(eventLogApp())
      await executeQuery(STAND_IN_ACCESS_METHOD)
      await executeQuery(`INSERT INTO events (kind) VALUES ('invoice.sent')`)
      await executeQuery(`ALTER TABLE events SET ACCESS METHOD sovrium_heap_copy`)

      // WHEN: the app adds a field to events and starts, with no variable set
      await startServerWithSchema(eventLogWithSource())

      // THEN: events was migrated and stays in the method it had, with its event
      const source = await executeQuery(
        `SELECT 1 FROM information_schema.columns WHERE table_name = 'events' AND column_name = 'source'`
      )
      expect(source.rowCount).toBe(1)
      const method = await executeQuery(accessMethodQuery('events'))
      expect(method.rows[0]?.['method']).toBe('sovrium_heap_copy')
      const kept = await executeQuery(`SELECT kind FROM events`)
      expect(kept.rows).toEqual([{ kind: 'invoice.sent' }])
    }
  )

  test(
    'APP-TABLES-ADVANCED-021: removing an extension and the column type that used it converts the column back with its values and drops the extension the engine installed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a members CRM whose username is citext, with one member
      await startServerWithSchema(
        membersApp({ extensions: [{ name: 'citext' }], columns: { 'members.username': 'citext' } })
      )
      const created = await request.post('/api/tables/members/records', {
        data: { fields: { display_name: 'Ada Lovelace', username: 'AdaL' } },
      })
      expect(created.status()).toBe(201)
      const columnTypes = async () =>
        Object.fromEntries(
          (
            await executeQuery(
              `SELECT column_name AS name, udt_name AS type FROM information_schema.columns
                WHERE table_name = 'members' AND column_name IN ('display_name', 'username')`
            )
          ).rows.map((row) => [row['name'], row['type']])
        )
      expect((await columnTypes())['username']).toBe('citext')

      // WHEN: the app stops declaring the block
      await startServerWithSchema(membersApp())

      // THEN: username has the same column type as the plain text field beside it
      const types = await columnTypes()
      expect(types['username']).toBe(types['display_name'])
      // THEN: the member's username is kept as written
      const kept = await executeQuery(`SELECT username FROM members`)
      expect(kept.rows).toEqual([{ username: 'AdaL' }])
      // THEN: the extension the engine installed is dropped
      const citext = await executeQuery(`SELECT 1 FROM pg_extension WHERE extname = 'citext'`)
      expect(citext.rowCount).toBe(0)
    }
  )

  test(
    'APP-TABLES-ADVANCED-022: removing an extension that a table made outside the app still uses is refused at boot, naming both, and the extension stays installed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a members CRM that installed citext, and a table made by hand
      // outside the app that uses it
      await startServerWithSchema(membersApp({ extensions: [{ name: 'citext' }] }))
      await executeQuery(`CREATE TABLE legacy_logins (login citext NOT NULL)`)

      // WHEN: the app stops declaring citext
      // THEN: the boot is refused, naming the extension and what still uses it
      const refusal = await startServerWithSchema(membersApp()).then(
        () => 'started',
        (error: unknown) => String(error)
      )
      expect(refusal).toContain('The extension "citext" is no longer declared, but ')
      expect(refusal).toContain('legacy_logins')
      expect(refusal).toContain('still uses it: remove that first, or keep the extension.')
      // THEN: the extension and the hand-made table are untouched
      const citext = await executeQuery(`SELECT 1 FROM pg_extension WHERE extname = 'citext'`)
      expect(citext.rowCount).toBe(1)
      expect(await tableExists(executeQuery, 'legacy_logins')).toBe(true)

      // WHEN: the hand-made table is dropped and the app restarted (control)
      await executeQuery(`DROP TABLE legacy_logins`)
      await startServerWithSchema(membersApp())
      // THEN: the extension is dropped
      const dropped = await executeQuery(`SELECT 1 FROM pg_extension WHERE extname = 'citext'`)
      expect(dropped.rowCount).toBe(0)
    }
  )

  test(
    'APP-TABLES-ADVANCED-023: an extension installed by hand before the app declared it is adopted, updated only to a pinned version, and never dropped',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a database where an operator installed citext 1.5 by hand
      await executeQuery(`CREATE EXTENSION citext VERSION '1.5'`)
      const citextVersion = async () =>
        (await executeQuery(`SELECT extversion FROM pg_extension WHERE extname = 'citext'`))
          .rows[0]?.['extversion']

      // WHEN: the members CRM declaring citext without a version is started
      await startServerWithSchema(membersApp({ extensions: [{ name: 'citext' }] }))
      // THEN: it boots and keeps the installed version
      expect(await tableExists(executeQuery, 'members')).toBe(true)
      expect(await citextVersion()).toBe('1.5')

      // WHEN: the CRM pins citext to 1.6
      await startServerWithSchema(membersApp({ extensions: [{ name: 'citext', version: '1.6' }] }))
      // THEN: the extension is updated to it
      expect(await citextVersion()).toBe('1.6')

      // WHEN: the CRM stops declaring citext
      await startServerWithSchema(membersApp())
      // THEN: the extension it did not install is left in place
      expect(await citextVersion()).toBe('1.6')
    }
  )

  test(
    'APP-TABLES-ADVANCED-024: a materialized view over two tables is created after both and recomputed by `sovrium refresh` for the database, and no road of the app serves it, not even to a member who reads both tables',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedMember }) => {
      // GIVEN: the shop, whose revenue view reads customers declared after orders
      const server = await startServerWithSchema(shopApp())
      const matview = await executeQuery(
        `SELECT 1 FROM pg_matviews WHERE matviewname = 'revenue_by_customer'`
      )
      expect(matview.rowCount).toBe(1)

      // GIVEN: two customers and three orders written after the view was created
      await executeQuery(`INSERT INTO customers (name) VALUES ('Lumen Studio'), ('Harbor Bakery')`)
      await executeQuery(
        `INSERT INTO orders (customer_id, amount) VALUES (1, 120.00), (1, 80.00), (2, 45.50)`
      )

      // WHEN: the operator refreshes the view from the shell
      const refreshed = await refreshViews(shopApp(), server, ['--view', 'revenue_by_customer'])
      expect(refreshed.exitCode).toBe(0)

      // THEN: the database view holds the recomputed revenue, for the operator's SQL clients
      const stored = await executeQuery(
        `SELECT customer, revenue::float8 AS revenue FROM revenue_by_customer ORDER BY customer`
      )
      expect(stored.rows).toEqual([
        { customer: 'Harbor Bakery', revenue: 45.5 },
        { customer: 'Lumen Studio', revenue: 200 },
      ])

      // WHEN: a visitor who is not signed in asks for the view's records
      const revenueRoute = '/api/tables/orders/views/revenue_by_customer/records'
      const missingRoute = '/api/tables/orders/views/no_such_view/records'
      const anonymous = await request.get(revenueRoute)
      // THEN: she gets the 401 of any view a visitor may not read, and no row
      expect(anonymous.status()).toBe(401)
      expect(await anonymous.text()).not.toContain('Lumen Studio')

      // WHEN: a member, whom both tables' read admits in full, reads the orders (control)
      await createAuthenticatedMember({ email: 'member@shop.test', password: 'Pass1234!' })
      const orders = await request.get('/api/tables/orders/records')
      // THEN: the table answers her
      expect(orders.status()).toBe(200)

      // WHEN: she asks for the materialized view's records, and for a view that does not exist
      const served = await request.get(revenueRoute)
      const missing = await request.get(missingRoute)
      // THEN: the materialized view is answered exactly as the missing one, with no row
      expect(missing.status()).toBe(404)
      expect(served.status()).toBe(404)
      expect(await served.json()).toEqual(await missing.json())
      expect(await served.text()).not.toContain('Lumen Studio')
    }
  )

  test(
    'APP-TABLES-ADVANCED-025: a materialized view with a refresh schedule shows new rows without anyone refreshing it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the shop whose revenue view is recomputed every second
      await startServerWithSchema(shopApp({ schedule: '* * * * * *' }))
      const rowsInView = async () =>
        Number(
          (await executeQuery(`SELECT COUNT(*)::int AS n FROM revenue_by_customer`)).rows[0]?.['n']
        )
      expect(await rowsInView()).toBe(0)

      // WHEN: a customer places an order, and nobody refreshes anything
      await executeQuery(`INSERT INTO customers (name) VALUES ('Lumen Studio')`)
      await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 120.00)`)

      // THEN: the schedule recomputes the view within a few seconds
      await expect.poll(rowsInView, { timeout: 10_000 }).toBe(1)
    }
  )

  test(
    'APP-TABLES-ADVANCED-026: a materialized view naming its key gets a unique index on it and keeps its rows when a recompute would break the key, and the removed `concurrently` and `refreshOnMigration` are refused, naming what replaces each',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the shop whose revenue view still says `concurrently`, and
      // one whose view still says `refreshOnMigration`
      // WHEN: each is validated against PostgreSQL
      const concurrently = await validateConfig(
        shopApp({ concurrently: true, key: ['customer_id'] }),
        { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
      )
      const onMigration = await validateConfig(
        {
          ...shopApp(),
          tables: shopApp().tables.map((table) =>
            table.name === 'orders'
              ? {
                  ...table,
                  views: table.views?.map((view) => ({ ...view, refreshOnMigration: true })),
                }
              : table
          ),
        },
        { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
      )
      // THEN: both are refused, naming what replaces the key
      expect(concurrently.exitCode).not.toBe(0)
      expect(concurrently.output).toContain(
        "`concurrently` has been removed from a view's `refresh`: a materialized view that names its `refresh.key` is now always recomputed without blocking its readers."
      )
      expect(onMigration.exitCode).not.toBe(0)
      expect(onMigration.output).toContain(
        '`refreshOnMigration` has been removed from a view: every migration that changes a materialized view or a table it reads now recreates it with fresh rows.'
      )

      // GIVEN: a per-order view keyed by customer, where each customer has
      // placed one order so far
      const perOrderQuery = 'SELECT o.customer_id, o.amount FROM orders o'
      const keyed = shopApp({ key: ['customer_id'] }, perOrderQuery)
      const server = await startServerWithSchema(keyed)

      // THEN: the key is a unique index on the view
      const index = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'revenue_by_customer'`
      )
      expect(index.rows.map((row) => String(row['indexdef']))).toEqual([
        expect.stringMatching(/^CREATE UNIQUE INDEX .* \(customer_id\)$/),
      ])

      await executeQuery(`INSERT INTO customers (name) VALUES ('Lumen Studio'), ('Harbor Bakery')`)
      await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 120.00), (2, 45.50)`)
      const first = await refreshViews(keyed, server, ['--view', 'revenue_by_customer'])
      expect(first.exitCode).toBe(0)
      const rowsInView = async () =>
        Number(
          (await executeQuery(`SELECT COUNT(*)::int AS n FROM revenue_by_customer`)).rows[0]?.['n']
        )
      expect(await rowsInView()).toBe(2)

      // WHEN: a customer places a second order, so the recompute gives two
      // rows one key, and the operator refreshes
      await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 80.00)`)
      const second = await refreshViews(keyed, server, ['--view', 'revenue_by_customer'])

      // THEN: the refresh fails naming the view, and the previous rows are kept
      expect(second.exitCode).not.toBe(0)
      expect(second.output).toContain('revenue_by_customer')
      expect(await rowsInView()).toBe(2)
    }
  )

  test(
    'APP-TABLES-ADVANCED-027: renaming a column a view query reads is refused at boot, naming the view and the column, unless the query changes in the same change',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a ledger whose totals view sums the amount of every order
      await startServerWithSchema(ledgerApp('amount', 'SELECT SUM(amount) AS total FROM orders'))
      const orderColumns = async () =>
        (
          await executeQuery(
            `SELECT column_name AS name FROM information_schema.columns
              WHERE table_name = 'orders' AND column_name IN ('amount', 'net_amount')`
          )
        ).rows.map((row) => row['name'])

      // WHEN: the field is renamed to net_amount while the query still reads amount
      // THEN: the boot is refused, naming the view, the column and the table
      await expect(
        startServerWithSchema(ledgerApp('net_amount', 'SELECT SUM(amount) AS total FROM orders'))
      ).rejects.toThrow(
        'The view "order_totals" reads the column "amount" of the table "orders", which this change removes or renames: change the view\'s query in the same change.'
      )
      // THEN: nothing changed: the column keeps its name
      expect(await orderColumns()).toEqual(['amount'])

      // WHEN: the field is renamed and the query reads the new name, in one change (control)
      await startServerWithSchema(
        ledgerApp('net_amount', 'SELECT SUM(net_amount) AS total FROM orders')
      )
      // THEN: the column is renamed and the view is still there
      expect(await orderColumns()).toEqual(['net_amount'])
      const matview = await executeQuery(
        `SELECT definition FROM pg_matviews WHERE matviewname = 'order_totals'`
      )
      expect(String(matview.rows[0]?.['definition'])).toContain('net_amount')
    }
  )

  test(
    'APP-TABLES-ADVANCED-028: a view query holding a second statement stops the start, naming the view and the position of the semicolon, and the second statement never runs, while a query ending with one semicolon is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the shop, whose revenue query is followed by a second statement
      // (a harmless stand-in that creates a table)
      const revenueQuery =
        'SELECT c.id AS customer_id, c.name AS customer, SUM(o.amount) AS revenue FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.id, c.name'
      const twoStatements = `${revenueQuery}; CREATE TABLE stray_marker (n int)`

      // WHEN: the shop starts
      // THEN: the boot is refused, naming the view and the semicolon's position
      await expect(startServerWithSchema(shopApp(undefined, twoStatements))).rejects.toThrow(
        `${SHOP_VIEW_QUERY} holds a second statement after the semicolon at position 150: a view's query is one SELECT, which may end with semicolons and comments, so remove what follows the first statement instead.`
      )
      // THEN: the second statement never ran, and nothing was migrated
      expect(await tableExists(executeQuery, 'stray_marker')).toBe(false)
      expect(await tableExists(executeQuery, 'orders')).toBe(false)

      // WHEN: the same shop starts with its query ending with one semicolon (control)
      await startServerWithSchema(shopApp(undefined, `${revenueQuery};`), {
        freshDatabase: true,
      })
      // THEN: the view is created
      const created = await executeQuery(
        `SELECT 1 FROM pg_matviews WHERE matviewname = 'revenue_by_customer'`
      )
      expect(created.rowCount).toBe(1)
    }
  )

  test(
    'APP-TABLES-ADVANCED-029: on PostgreSQL, a view query whose second statement follows a carriage return, an array holding a quote, a dollar sign after a non-ASCII letter or a string continued on the next line stops the start, naming the view and what to write instead, and the second statement never runs, while an ordinary query written on Windows with a comment after its final semicolon is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      for (const shape of HIDDEN_SECOND_STATEMENTS) {
        // GIVEN: the shop, whose view query hides a second statement
        // WHEN: the shop starts
        // THEN: the boot is refused with the sentence naming the view and the construct
        await expect(startServerWithSchema(shopApp(undefined, shape.query))).rejects.toThrow(
          shape.refusal
        )
        // THEN: the second statement never ran, and nothing was migrated
        expect(await tableExists(executeQuery, shape.stray)).toBe(false)
        expect(await tableExists(executeQuery, 'orders')).toBe(false)
      }

      // WHEN: the shop starts with its ordinary query (control)
      await startServerWithSchema(shopApp(undefined, ORDINARY_VIEW_QUERY), {
        freshDatabase: true,
      })
      // THEN: the materialized view is created with every column the query names
      const columns = await executeQuery(
        `SELECT attname FROM pg_attribute WHERE attrelid = 'revenue_by_customer'::regclass AND attnum > 0 ORDER BY attnum`
      )
      expect(columns.rows.map((row) => row['attname'])).toEqual([
        'customer_id',
        'customer',
        'revenue',
        'top_orders',
        'marks',
        'note',
        'label',
      ])
    }
  )

  test(
    'APP-TABLES-ADVANCED-030: `sovrium validate` refuses the same four view queries for a PostgreSQL database with the sentence the start gives, refuses a carriage return no line feed follows for SQLite too, and accepts the ordinary query',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      const onPostgres = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }

      // GIVEN: the shop with its ordinary query (control)
      // WHEN: it is validated for a PostgreSQL database
      const control = await validateConfig(shopApp(undefined, ORDINARY_VIEW_QUERY), onPostgres)
      // THEN: it validates
      expect(control.exitCode).toBe(0)

      for (const shape of HIDDEN_SECOND_STATEMENTS) {
        // GIVEN: the shop, whose view query hides a second statement
        // WHEN: it is validated for a PostgreSQL database (nothing is dialled)
        const result = await validateConfig(shopApp(undefined, shape.query), onPostgres)
        // THEN: it is refused with the sentence the start gives
        expect(result.exitCode).not.toBe(0)
        expect(result.output).toContain(shape.refusal)
      }

      // WHEN: the carriage-return query is validated with no DATABASE_URL (SQLite)
      const onSqlite = await validateConfig(
        shopApp(undefined, HIDDEN_SECOND_STATEMENTS[0].query),
        {}
      )
      // THEN: it is refused there too, with the same sentence
      expect(onSqlite.exitCode).not.toBe(0)
      expect(onSqlite.output).toContain(HIDDEN_SECOND_STATEMENTS[0].refusal)
    }
  )

  test(
    "APP-TABLES-ADVANCED-031: a check constraint calling a function outside the formula language is refused by `sovrium validate` and by the start, naming the constraint, and so is the condition of a unique rule calling one, naming the rule's condition",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      const onPostgres = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
      const ordinaryCheck = 'amount > 0 AND (paid = false OR number IS NOT NULL)'
      const ordinaryWhere = 'paid = false'
      const callingCheck = "query_to_xml('SELECT 1', true, false, '') IS NOT NULL"
      const callingWhere = "md5(number) <> ''"
      const checkRefusal =
        'The check of the constraint "chk_positive_amount" of table "invoices" calls query_to_xml, which is not a formula function: write the check with the formula\'s operators and functions instead.'
      const whereRefusal =
        'The where condition of the unique rule over number of table "invoices" calls md5, which is not a formula function: write the condition with the formula\'s operators and functions instead.'

      // GIVEN: invoices whose check and unique rule condition use the formula's operators (control)
      // WHEN: they are validated for a PostgreSQL database
      const control = await validateConfig(billingApp(ordinaryCheck, ordinaryWhere), onPostgres)
      // THEN: they validate, with no warning
      expect(control.exitCode).toBe(0)
      expect(control.output).not.toContain('Warning:')

      // WHEN: the check calls a function that runs a query given as text
      const refused = await validateConfig(billingApp(callingCheck, ordinaryWhere), onPostgres)
      // THEN: validate refuses it, naming the constraint and the function
      expect(refused.exitCode).not.toBe(0)
      expect(refused.output).toContain(checkRefusal)

      // WHEN: the unique rule's condition calls a function outside the formula language
      const refusedWhere = await validateConfig(billingApp(ordinaryCheck, callingWhere), onPostgres)
      // THEN: validate refuses it, naming the rule's condition and the function
      expect(refusedWhere.exitCode).not.toBe(0)
      expect(refusedWhere.output).toContain(whereRefusal)

      // WHEN: the invoices with the calling check start
      // THEN: the start is refused with the same sentence, before any table is created
      await expect(startServerWithSchema(billingApp(callingCheck, ordinaryWhere))).rejects.toThrow(
        checkRefusal
      )
      expect(await tableExists(executeQuery, 'invoices')).toBe(false)
    }
  )

  test(
    "APP-TABLES-ADVANCED-032: a domain check calling a function outside the formula language is refused by `sovrium validate` and by the start, naming the domain, while a check comparing VALUE with the formula's operators creates the domain",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      const onPostgres = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
      const refusal =
        'postgres.types: the check of the domain "positive_amount" calls md5, which is not a formula function.'

      // GIVEN: an invoice total whose domain check compares VALUE (control)
      // WHEN: it is validated for a PostgreSQL database
      const control = await validateConfig(invoicingApp('VALUE > 0'), onPostgres)
      // THEN: it validates
      expect(control.exitCode).toBe(0)

      // WHEN: the domain check calls a function outside the formula language
      const refused = await validateConfig(invoicingApp("md5(VALUE::text) <> ''"), onPostgres)
      // THEN: validate refuses it, naming the domain and the function
      expect(refused.exitCode).not.toBe(0)
      expect(refused.output).toContain(refusal)

      // WHEN: the same invoicing app starts
      // THEN: the start is refused with the same sentence, and no domain or table exists
      await expect(startServerWithSchema(invoicingApp("md5(VALUE::text) <> ''"))).rejects.toThrow(
        refusal
      )
      const domain = await executeQuery(
        `SELECT 1 FROM pg_type WHERE typname = 'positive_amount' AND typtype = 'd'`
      )
      expect(domain.rows).toHaveLength(0)
      expect(await tableExists(executeQuery, 'invoices')).toBe(false)

      // WHEN: the control starts on a fresh database
      await startServerWithSchema(invoicingApp('VALUE > 0'), { freshDatabase: true })
      // THEN: the domain exists and types the column
      const created = await executeQuery(
        `SELECT domain_name FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'total'`
      )
      expect(created.rows[0]?.['domain_name']).toBe('positive_amount')
    }
  )

  test(
    "APP-TABLES-ADVANCED-033: `sovrium validate` with no DATABASE_URL reads a view query with PostgreSQL's rules when the app declares a postgres block, and warns, naming the view, when only a PostgreSQL start would refuse the query of an app without one",
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      const noDatabaseUrl = {}
      const accented = 'SELECT amount AS montant_é FROM orders'
      const postgresReading = `${REPORT_VIEW_QUERY} holds the character "é" at position 26 outside quoted text: on PostgreSQL write a name holding it between double quotes instead.`

      // GIVEN: the sales report with an ASCII query and no postgres block (control)
      // WHEN: it is validated with no DATABASE_URL
      const control = await validateConfig(
        reportApp('SELECT amount FROM orders WHERE amount > 100'),
        noDatabaseUrl
      )
      // THEN: it validates, with no warning
      expect(control.exitCode).toBe(0)
      expect(control.output).not.toContain('Warning:')

      // WHEN: the query names a column with an accented letter, outside double quotes
      const warned = await validateConfig(reportApp(accented), noDatabaseUrl)
      // THEN: it validates for SQLite, and warns with the sentence a PostgreSQL start gives
      expect(warned.exitCode).toBe(0)
      expect(warned.output).toContain(
        `Warning: a start on PostgreSQL refuses this, though SQLite accepts it: ${postgresReading}`
      )

      // WHEN: the same query sits in an app declaring a postgres block
      const withBlock = await validateConfig(reportApp(accented, {}), noDatabaseUrl)
      // THEN: validate refuses, giving both the block's engine sentence and PostgreSQL's reading
      expect(withBlock.exitCode).not.toBe(0)
      expect(withBlock.output).toContain(NEEDS_POSTGRES)
      expect(withBlock.output).toContain(postgresReading)
      expect(withBlock.output).not.toContain('Warning: a start on PostgreSQL')
    }
  )

  test(
    'APP-TABLES-ADVANCED-034: on SQLite, a view query holding a parameter is refused by `sovrium validate` and by the start with a sentence naming the view and the parameter',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      const noDatabaseUrl = {}
      const shapes = [
        {
          query: 'SELECT amount FROM orders WHERE amount > ?',
          refusal: `${REPORT_VIEW_QUERY} holds the parameter "?" at position 42: a piece of configuration SQL takes no parameters, so write the value itself instead.`,
        },
        {
          query: 'SELECT amount FROM orders WHERE amount > :min_amount',
          refusal: `${REPORT_VIEW_QUERY} holds the parameter ":min_amount" at position 42: a piece of configuration SQL takes no parameters, so write the value itself instead.`,
        },
      ] as const

      // GIVEN: the sales report whose view compares with a written value (control)
      // WHEN: it is validated with no DATABASE_URL (SQLite)
      const control = await validateConfig(
        reportApp('SELECT amount FROM orders WHERE amount > 100'),
        noDatabaseUrl
      )
      // THEN: it validates
      expect(control.exitCode).toBe(0)

      for (const shape of shapes) {
        // GIVEN: the sales report whose view compares with a parameter
        // WHEN: it is validated for SQLite
        const refused = await validateConfig(reportApp(shape.query), noDatabaseUrl)
        // THEN: validate refuses it, naming the view, the parameter and its position
        expect(refused.exitCode).not.toBe(0)
        expect(refused.output).toContain(shape.refusal)

        // WHEN: the same report starts on SQLite
        // THEN: the start is refused with the same sentence
        await expect(
          startServerWithSchema(reportApp(shape.query), {
            databaseEngine: 'sqlite',
            mode: 'spawn',
            freshDatabase: true,
          })
        ).rejects.toThrow(shape.refusal)
      }
    }
  )

  test(
    'APP-TABLES-ADVANCED-035: a unique rule whose condition calls a function outside the formula language is refused at `sovrium start` and at `sovrium build` with the sentence `sovrium validate` gives, naming the condition, and nothing is started or built',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      const app = invoiceIndexApp("hex(number) <> ''")
      const refusal =
        'The where condition of the unique rule over number of table "invoices" calls hex, which is not a formula function: write the condition with the formula\'s operators and functions instead.'

      // GIVEN: invoices whose unique rule's condition calls hex, which SQLite runs
      // WHEN: the config is validated on SQLite
      const validated = await validateConfig(app, {})
      // THEN: it is refused with the sentence (the control: validate already refuses it)
      expect(validated.exitCode).not.toBe(0)
      expect(validated.output).toContain(refusal)

      const projectDir = await mkdtemp(join(tmpdir(), 'sovrium-unique-where-'))
      try {
        const configPath = join(projectDir, 'app.yaml')
        await writeFile(configPath, JSON.stringify(app), 'utf-8')

        // WHEN: the app starts on SQLite
        const started = await captureCliCommand('start', [configPath], {
          clearEnv: true,
          env: { DATABASE_URL: '', PORT: '0', SOVRIUM_DATA_DIR: join(projectDir, '.sovrium') },
          timeout: 60_000,
        })
        // THEN: the start is refused with the same sentence, and no server is left serving
        expect(started.exitCode).not.toBe(0)
        expect(`${started.stdout}\n${started.stderr}`).toContain(refusal)

        // WHEN: the app is built
        const built = await captureCliCommand('build', [configPath], {
          clearEnv: true,
          env: {},
          timeout: 90_000,
        })
        // THEN: the build is refused with the same sentence, and writes no site
        expect(built.exitCode).not.toBe(0)
        expect(`${built.stdout}\n${built.stderr}`).toContain(refusal)
        expect(existsSync(join(projectDir, 'dist'))).toBe(false)
      } finally {
        await rm(projectDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-TABLES-ADVANCED-036: a database migrated before the upgrade, holding a check constraint the new rules refuse, is left as it was by the start that refuses it: its rows, its constraint and its migration history',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      const ordinaryCheck = 'amount > 0 AND (paid = false OR number IS NOT NULL)'
      const releasedCheck = "md5(number) <> ''"
      const refusal =
        'The check of the constraint "chk_positive_amount" of table "invoices" calls md5, which is not a formula function: write the check with the formula\'s operators and functions instead.'

      // GIVEN: the invoices as an earlier release left them: migrated, with two
      // invoices written, and the check the configuration declared then
      await startServerWithSchema(billingApp(ordinaryCheck, 'paid = false'))
      await executeQuery(
        `INSERT INTO invoices (number, amount, paid) VALUES ('INV-2026-001', 120.5, false), ('INV-2026-002', 80, true)`
      )
      await executeQuery(
        `ALTER TABLE invoices DROP CONSTRAINT chk_positive_amount, ADD CONSTRAINT chk_positive_amount CHECK (md5(number) <> '')`
      )
      const historyBefore = await executeQuery(
        `SELECT count(*)::int AS n FROM system.migration_history`
      )

      // WHEN: the upgraded engine starts the configuration that declares that check
      // THEN: the start is refused, naming the constraint and what to write instead
      await expect(
        startServerWithSchema(billingApp(releasedCheck, 'paid = false'))
      ).rejects.toThrow(refusal)

      // THEN: the invoices, their constraint and the migration history are unchanged
      const invoices = await executeQuery(`SELECT number FROM invoices ORDER BY number`)
      expect(invoices.rows.map((row) => row['number'])).toEqual(['INV-2026-001', 'INV-2026-002'])
      const constraint = await executeQuery(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'chk_positive_amount'`
      )
      expect(String(constraint.rows[0]?.['def'])).toContain('md5')
      const historyAfter = await executeQuery(
        `SELECT count(*)::int AS n FROM system.migration_history`
      )
      expect(historyAfter.rows[0]?.['n']).toBe(historyBefore.rows[0]?.['n'])
    }
  )

  test(
    'APP-TABLES-ADVANCED-037: a materialized view that names its key is recomputed in place, without blocking its readers, while a view without a key is rebuilt',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // The storage file a relation's rows live in. A recompute that blocks
      // readers builds the rows in a new file and swaps it in; one that does
      // not block them writes the differences into the rows the readers read.
      const storageOf = async () =>
        String(
          (
            await executeQuery(
              `SELECT relfilenode FROM pg_class WHERE relname = 'revenue_by_customer' AND relkind = 'm'`
            )
          ).rows[0]?.['relfilenode']
        )

      // GIVEN: a per-order view that names customer_id as its key, and says
      // nothing else about how it is recomputed
      const perOrderQuery = 'SELECT o.customer_id, o.amount FROM orders o'
      const keyed = shopApp({ key: ['customer_id'] }, perOrderQuery)
      const server = await startServerWithSchema(keyed)
      await executeQuery(`INSERT INTO customers (name) VALUES ('Lumen Studio'), ('Harbor Bakery')`)
      await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 120.00), (2, 45.50)`)
      const before = await storageOf()

      // WHEN: the operator recomputes it
      const refreshed = await refreshViews(keyed, server, ['--view', 'revenue_by_customer'])

      // THEN: the view holds both orders, written into the rows its readers were reading
      expect(refreshed.exitCode).toBe(0)
      const rows = await executeQuery(
        `SELECT customer_id, amount::float8 AS amount FROM revenue_by_customer ORDER BY customer_id`
      )
      expect(rows.rows).toEqual([
        { customer_id: 1, amount: 120 },
        { customer_id: 2, amount: 45.5 },
      ])
      expect(await storageOf()).toBe(before)

      // GIVEN: the shop's revenue view, which names no key (control)
      const unkeyed = shopApp()
      const plain = await startServerWithSchema(unkeyed, { freshDatabase: true })
      await executeQuery(`INSERT INTO customers (name) VALUES ('Lumen Studio')`)
      await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 120.00)`)
      const plainBefore = await storageOf()

      // WHEN: the operator recomputes it
      const rebuilt = await refreshViews(unkeyed, plain, ['--view', 'revenue_by_customer'])

      // THEN: it is rebuilt, its rows swapped in from a new file
      expect(rebuilt.exitCode).toBe(0)
      expect(await storageOf()).not.toBe(plainBefore)
    }
  )

  test(
    'APP-TABLES-ADVANCED-038: DATABASE_TABLE_ACCESS_METHOD places every table the engine creates in that method, and a table created before keeps the method it has',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a database whose server offers a second table access method.
      // The E2E server offers only `heap`, so the stand-in is created by hand,
      // as a server operator installing OrioleDB would provide `orioledb`.
      await executeQuery(
        `CREATE ACCESS METHOD sovrium_heap_copy TYPE TABLE HANDLER heap_tableam_handler`
      )
      const accessMethodOf = async (table: string) =>
        (
          await executeQuery(
            `SELECT a.amname AS method FROM pg_class c JOIN pg_am a ON a.oid = c.relam
              WHERE c.relname = '${table}' AND c.relnamespace = 'public'::regnamespace`
          )
        ).rows[0]?.['method']

      // GIVEN: the event log started once without the variable, which creates
      // audit_entries in the server's default, with one entry written
      await startServerWithSchema(
        {
          name: 'event-log',
          tables: [
            {
              id: 2,
              name: 'audit_entries',
              fields: [{ id: 1, name: 'summary', type: 'long-text', required: true }],
            },
          ],
        },
        { mode: 'spawn' }
      )
      await executeQuery(
        `INSERT INTO audit_entries (summary) VALUES ('Invoice INV-2026-0042 sent')`
      )

      // WHEN: the operator sets DATABASE_TABLE_ACCESS_METHOD to the stand-in,
      // and the app, now declaring an events table too, is started
      await startServerWithSchema(
        {
          name: 'event-log',
          tables: [
            {
              id: 1,
              name: 'events',
              fields: [{ id: 1, name: 'kind', type: 'single-line-text', required: true }],
            },
            {
              id: 2,
              name: 'audit_entries',
              fields: [{ id: 1, name: 'summary', type: 'long-text', required: true }],
            },
          ],
        },
        { mode: 'spawn', env: { DATABASE_TABLE_ACCESS_METHOD: 'sovrium_heap_copy' } }
      )

      // THEN: the new events table is created in the stand-in
      expect(await accessMethodOf('events')).toBe('sovrium_heap_copy')
      // THEN: audit_entries, created before, keeps the default and its entry
      expect(await accessMethodOf('audit_entries')).toBe('heap')
      const kept = await executeQuery(`SELECT summary FROM audit_entries`)
      expect(kept.rows).toEqual([{ summary: 'Invoice INV-2026-0042 sent' }])
    }
  )

  test(
    'APP-TABLES-ADVANCED-039: a DATABASE_TABLE_ACCESS_METHOD the server does not provide is refused at boot, naming the variable and the method, before any table is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an event log, and an operator setting OrioleDB on a server
      // that does not provide it

      // WHEN: it is started
      // THEN: the boot is refused, naming the variable and the method
      await expect(
        startServerWithSchema(eventLogApp(), {
          mode: 'spawn',
          env: { DATABASE_TABLE_ACCESS_METHOD: 'orioledb' },
        })
      ).rejects.toThrow(
        'DATABASE_TABLE_ACCESS_METHOD names the table access method "orioledb", which this PostgreSQL server does not provide.'
      )
      // THEN: nothing was migrated
      expect(await tableExists(executeQuery, 'events')).toBe(false)

      // WHEN: the same event log is started without the variable (control)
      await startServerWithSchema(eventLogApp(), { mode: 'spawn' })
      // THEN: it boots and creates the table
      expect(await tableExists(executeQuery, 'events')).toBe(true)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-ADVANCED-REGRESSION: developer can configure advanced table features end-to-end',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedUser,
    }) => {
      await test.step('APP-TABLES-ADVANCED-009: an app declaring a `postgres` block is refused by `sovrium validate` when `DATABASE_URL` names no PostgreSQL database', async () => {
        // GIVEN: a members CRM declaring citext in its postgres block, and the
        // same CRM without the block
        const withBlock = membersApp({
          extensions: [{ name: 'citext' }],
          columns: { 'members.username': 'citext' },
        })
        const withoutBlock = membersApp()

        // WHEN: both are validated with no DATABASE_URL (the SQLite default),
        // and the one with the block again with a PostgreSQL DATABASE_URL
        const control = await validateConfig(withoutBlock, {})
        const onSqlite = await validateConfig(withBlock, {})
        const onPostgres = await validateConfig(withBlock, {
          DATABASE_URL: POSTGRES_URL_NEVER_DIALLED,
        })

        // THEN: the plain CRM validates on SQLite (control)
        expect(control.exitCode).toBe(0)
        // THEN: the block is refused on SQLite with the sentence naming what it needs
        expect(onSqlite.exitCode).not.toBe(0)
        expect(onSqlite.output).toContain(NEEDS_POSTGRES)
        // THEN: the same file validates once the environment names PostgreSQL
        expect(onPostgres.exitCode).toBe(0)
        expect(onPostgres.output).not.toContain(NEEDS_POSTGRES)
      })

      await test.step('APP-TABLES-ADVANCED-010: a start on SQLite refuses an app declaring a `postgres` block with the same sentence, before any table is created', async () => {
        // GIVEN: the members CRM without the block boots on SQLite (control)
        const control = await startServerWithSchema(membersApp(), {
          databaseEngine: 'sqlite',
          mode: 'spawn',
        })
        expect(control.databaseUrl).toMatch(/^file:/)

        // WHEN: the CRM declaring a postgres block is started on SQLite
        const refusal = await startServerWithSchema(
          membersApp({ extensions: [{ name: 'citext' }] }),
          { databaseEngine: 'sqlite', mode: 'spawn', freshDatabase: true }
        ).then(
          () => 'started',
          (error: unknown) => String(error)
        )

        // THEN: the start is refused with validate's sentence, before any table
        // is migrated: no migration error and no bug-report address
        expect(refusal).toContain(NEEDS_POSTGRES)
        expect(refusal).not.toMatch(/SchemaInitializationError|CREATE TABLE|report this/i)
      })

      await test.step('APP-TABLES-ADVANCED-013: `sovrium validate` refuses an extension reaching the file system, the network, other databases, an unsandboxed language, the server scheduler or the statements of other sessions, and any other extension off the list', async () => {
        // GIVEN: a PostgreSQL environment, and one members CRM per extension
        const env = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
        const refusals: ReadonlyArray<readonly [string, string]> = [
          ['dblink', 'other databases'],
          ['postgres_fdw', 'other databases'],
          ['file_fdw', "the server's file system"],
          ['adminpack', "the server's file system"],
          ['http', 'the network'],
          ['plpython3u', 'programs in a language the database does not sandbox'],
          ['plperlu', 'programs in a language the database does not sandbox'],
          ['pg_cron', 'jobs the server runs on its own schedule'],
          ['pg_stat_statements', 'the statements other sessions run'],
        ]

        // WHEN: the CRM declaring citext, an extension on the list, is validated
        const control = await validateConfig(membersApp({ extensions: [{ name: 'citext' }] }), env)
        // THEN: it validates (control)
        expect(control.exitCode).toBe(0)

        for (const [name, reach] of refusals) {
          // WHEN: the CRM declaring a reaching extension is validated
          const result = await validateConfig(membersApp({ extensions: [{ name }] }), env)
          // THEN: it is refused, saying what the extension reaches
          expect(result.exitCode, name).not.toBe(0)
          expect(result.output, name).toContain(refusedExtension(name, reach))
        }

        // WHEN: the CRM declaring an extension that is off the list is validated
        const offList = await validateConfig(membersApp({ extensions: [{ name: 'xml2' }] }), env)
        // THEN: it is refused by name
        expect(offList.exitCode).not.toBe(0)
        expect(offList.output).toContain(
          'The PostgreSQL extension "xml2" is not on the list of extensions an app may declare.'
        )
      })

      await test.step('APP-TABLES-ADVANCED-017: `sovrium validate` refuses a column type naming an unknown table, an unknown field, a field kind that keeps its own column, or an enum whose values differ from the options', async () => {
        // GIVEN: a PostgreSQL environment and a helpdesk with members and tickets
        const env = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
        const sameOptions = ['low', 'normal', 'urgent']

        // WHEN: the helpdesk with valid column types is validated (control)
        const control = await validateConfig(
          helpdeskColumnsApp(
            { columns: { 'members.username': 'citext', 'tickets.priority': 'ticket_priority' } },
            sameOptions
          ),
          env
        )
        // THEN: it validates
        expect(control.exitCode).toBe(0)

        // WHEN: a column type names a table the app does not declare
        const unknownTable = await validateConfig(
          helpdeskColumnsApp({ columns: { 'contactz.username': 'citext' } }, sameOptions),
          env
        )
        // THEN: it is refused, naming the table
        expect(unknownTable.exitCode).not.toBe(0)
        expect(unknownTable.output).toContain(
          'postgres.columns names the table "contactz", which this app does not declare.'
        )

        // WHEN: a column type names a field the table does not have
        const unknownField = await validateConfig(
          helpdeskColumnsApp({ columns: { 'members.user_name': 'citext' } }, sameOptions),
          env
        )
        // THEN: it is refused, naming the field
        expect(unknownField.exitCode).not.toBe(0)
        expect(unknownField.output).toContain(
          'postgres.columns names "members.user_name", but the table "members" has no field "user_name".'
        )

        // WHEN: a column type is set on a checkbox field
        const checkbox = await validateConfig(
          helpdeskColumnsApp({ columns: { 'members.active': 'citext' } }, sameOptions),
          env
        )
        // THEN: it is refused, saying the field keeps its own column type
        expect(checkbox.exitCode).not.toBe(0)
        expect(checkbox.output).toContain(
          'postgres.columns cannot change the column of "members.active": a checkbox field keeps its own column type.'
        )

        // WHEN: the enum's values differ from the single-select's options
        const mismatch = await validateConfig(
          helpdeskColumnsApp({ columns: { 'tickets.priority': 'ticket_priority' } }, [
            'low',
            'normal',
            'high',
          ]),
          env
        )
        // THEN: it is refused, listing both
        expect(mismatch.exitCode).not.toBe(0)
        expect(mismatch.output).toContain(
          'The enum type "ticket_priority" lists low, normal, urgent, but the field "tickets.priority" offers low, normal, high: an enum column needs the same values as the field\'s options.'
        )
      })

      // GIVEN: A comprehensive schema with constraints, foreign keys, permissions, and views
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                {
                  id: 1,
                  name: 'status',
                  type: 'single-select',
                  options: ['active', 'completed', 'cancelled'],
                },
                { id: 2, name: 'amount', type: 'decimal', required: true },
                { id: 3, name: 'customer_id', type: 'integer', required: true },
                { id: 4, name: 'priority', type: 'single-line-text' },
                { id: 5, name: 'notes', type: 'long-text' },
              ],
              rules: [
                {
                  name: 'order-frozen-once-completed',
                  kind: 'lock',
                  when: { field: 'status', operator: 'eq', value: 'completed' },
                  message: 'A completed order can no longer be changed.',
                },
              ],
              constraints: [{ name: 'chk_amount_positive', check: 'amount > 0' }],
              foreignKeys: [
                {
                  name: 'fk_orders_customer',
                  fields: ['customer_id'],
                  referencedTable: 'customers',
                  referencedFields: ['id'],
                },
              ],
              permissions: {
                read: 'all',
                create: 'authenticated',
                update: 'authenticated',
                override: { admin: { delete: 'all' } },
              },
              views: [
                {
                  id: 'active-orders',
                  name: 'active-orders',
                  permissions: { read: 'authenticated' },
                },
                {
                  id: 'active-by-customer',
                  name: 'Active, by customer',
                  filters: { field: 'status', operator: 'equals', value: 'active' },
                  sorts: [{ field: 'customer_id', direction: 'asc' }],
                },
              ],
            },
          ],
        },
        { databaseEngine: 'postgres', freshDatabase: true }
      )

      await test.step('APP-TABLES-ADVANCED-001: Table-level constraints enforce business rules', async () => {
        await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })
        await executeQuery("INSERT INTO customers (name) VALUES ('Acme Corp')")
        await executeQuery(
          "INSERT INTO orders (status, amount, customer_id, priority) VALUES ('active', 50, 1, 'high')"
        )
        const valid = await executeQuery('SELECT amount FROM orders WHERE id = 1')
        expect(parseFloat(valid.amount)).toBe(50)
        await expect(
          executeQuery(
            "INSERT INTO orders (status, amount, customer_id, priority) VALUES ('active', -10, 1, 'low')"
          )
        ).rejects.toThrow(/violates check constraint/)
      })

      await test.step('APP-TABLES-ADVANCED-002: Foreign keys reference fields in other tables', async () => {
        await expect(
          executeQuery(
            "INSERT INTO orders (status, amount, customer_id, priority) VALUES ('active', 100, 999, 'low')"
          )
        ).rejects.toThrow(/foreign key/)
      })

      await test.step('APP-TABLES-ADVANCED-003: A view filtering and sorting gives one index spanning both fields', async () => {
        const index = await executeQuery(
          "SELECT indexdef FROM pg_indexes WHERE tablename = 'orders' AND indexname LIKE 'sovrium\\_%'"
        )
        expect(index.rows).toEqual([
          {
            indexdef:
              'CREATE INDEX sovrium_orders_status_customer_id ON public.orders USING btree (status, customer_id)',
          },
        ])
        const result = await executeQuery(
          "SELECT COUNT(*)::integer AS count FROM orders WHERE status = 'active' AND customer_id = 1"
        )
        expect(result.count).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-ADVANCED-004: A rules lock refuses changing the fields of a locked record', async () => {
        const createResp = await request.post('/api/tables/orders/records', {
          data: { fields: { status: 'active', amount: 100, customer_id: 1, priority: 'medium' } },
        })
        expect(createResp.status()).toBe(201)
        const { id } = (await createResp.json()) as { id: string | number }
        const completed = await request.patch(`/api/tables/orders/records/${id}`, {
          data: { fields: { status: 'completed' } },
        })
        expect(completed.status()).toBe(200)
        const refused = await request.patch(`/api/tables/orders/records/${id}`, {
          data: { fields: { amount: 200 } },
        })
        expect(refused.status()).toBe(400)
        expect(await refused.json()).toMatchObject({
          code: 'VALIDATION_ERROR',
          message: 'A completed order can no longer be changed.',
          rule: 'order-frozen-once-completed',
        })
        const { rows } = await executeQuery('SELECT amount FROM orders WHERE id = $1', [id])
        expect(Number(rows[0]?.amount)).toBe(100)
      })

      await test.step('APP-TABLES-ADVANCED-006: Permission overrides allow role-specific access', async () => {
        await createAuthenticatedMember({ email: 'member@test.example', password: 'Pass1234!' })
        const memberDel = await request.delete('/api/tables/orders/records/1')
        // 404 (not 403) per pre-launch security S1 anti-enumeration: unauthorized
        // mutations return 404 to avoid signaling write-permission boundaries.
        // S1: anti-enumeration
        expect(memberDel.status()).toBe(404)

        await createAuthenticatedAdmin({ email: 'admin@test.example', password: 'Pass1234!' })
        const adminDel = await request.delete('/api/tables/orders/records/1')
        // 204: successful soft-delete (matches API-TABLES-RECORDS-DELETE-* pattern).
        expect(adminDel.status()).toBe(204)
      })

      await test.step('APP-TABLES-ADVANCED-007: View permissions restrict access per view', async () => {
        const authResp = await request.get('/api/tables/orders/views/active-orders')
        expect(authResp.status()).toBe(200)
      })

      await test.step('APP-TABLES-ADVANCED-008: A single-select `conditions` lock is refused, naming `rules`', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'orders',
                fields: [
                  {
                    id: 1,
                    name: 'status',
                    type: 'single-select',
                    options: ['active', 'completed'],
                    conditions: [{ when: 'completed', then: { readOnly: true } }],
                  },
                ],
              },
            ],
          } as never)
        ).rejects.toThrow(/`conditions` has been removed[\s\S]*rules: \[\{/)
      })

      await test.step('APP-TABLES-ADVANCED-011: declared extensions are installed at boot, at the default version, at a pinned version, and in a named schema', async () => {
        // GIVEN: a members CRM declaring citext (default version), pg_trgm pinned
        // to 1.5, hstore in its own `extensions` schema, and fuzzystrmatch
        await startServerWithSchema(
          membersApp({
            extensions: [
              { name: 'citext' },
              { name: 'pg_trgm', version: '1.5' },
              { name: 'hstore', schema: 'extensions' },
              { name: 'fuzzystrmatch' },
            ],
          }),
          { freshDatabase: true }
        )

        // WHEN: the installed extensions are read from the catalog
        const installed = await executeQuery(
          `SELECT e.extname AS name, e.extversion AS version, n.nspname AS schema
             FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
            WHERE e.extname IN ('citext', 'fuzzystrmatch', 'pg_trgm', 'hstore')
            ORDER BY e.extname`
        )
        const citextDefault = await executeQuery(
          `SELECT default_version FROM pg_available_extensions WHERE name = 'citext'`
        )

        // THEN: all four are installed where and at the version the config says
        expect(installed.rows).toEqual([
          { name: 'citext', version: citextDefault.rows[0]?.['default_version'], schema: 'public' },
          { name: 'fuzzystrmatch', version: expect.any(String), schema: 'public' },
          { name: 'hstore', version: expect.any(String), schema: 'extensions' },
          { name: 'pg_trgm', version: '1.5', schema: 'public' },
        ])
        // THEN: the app's own table was migrated beside them
        expect(await tableExists(executeQuery, 'members')).toBe(true)
      })

      await test.step('APP-TABLES-ADVANCED-012: an extension the server does not provide, or a version it does not offer, is refused at boot by name, before any table is created', async () => {
        // GIVEN: a members CRM declaring PostGIS, which this PostgreSQL server
        // does not provide (it is on the list an app may declare)
        // WHEN: it is started
        // THEN: the boot is refused, naming the extension and what to do
        await expect(
          startServerWithSchema(membersApp({ extensions: [{ name: 'postgis' }] }), {
            freshDatabase: true,
          })
        ).rejects.toThrow(
          'The PostgreSQL server does not provide the extension "postgis" that this app declares: install it on the server, or remove it from postgres.extensions.'
        )
        // THEN: nothing was migrated
        expect(await tableExists(executeQuery, 'members')).toBe(false)

        // GIVEN: the same CRM pinning citext to a version the server does not offer
        // WHEN: it is started
        // THEN: the boot is refused, listing the versions the server offers
        await expect(
          startServerWithSchema(membersApp({ extensions: [{ name: 'citext', version: '9.9' }] }))
        ).rejects.toThrow(
          'The PostgreSQL server provides the extension "citext" at versions 1.4, 1.5, 1.6, not at "9.9" that this app declares.'
        )
        expect(await tableExists(executeQuery, 'members')).toBe(false)
        const citext = await executeQuery(`SELECT 1 FROM pg_extension WHERE extname = 'citext'`)
        expect(citext.rowCount).toBe(0)

        // GIVEN: the same CRM declaring citext at a version the server offers (control)
        // WHEN: it is started
        // THEN: it boots and migrates its table
        await startServerWithSchema(
          membersApp({ extensions: [{ name: 'citext', version: '1.6' }] })
        )
        expect(await tableExists(executeQuery, 'members')).toBe(true)
      })

      await test.step('APP-TABLES-ADVANCED-014: a field whose column is a type the database provides is written and read back as text, filtered with the type equality, and a value the type refuses is answered 400', async () => {
        // GIVEN: a members CRM whose username is citext, whose external reference
        // is a uuid, whose embedding is a vector(3) and whose availability is a
        // tstzrange, each declared on a text field
        await startServerWithSchema(
          {
            name: 'members-crm',
            tables: [
              {
                id: 1,
                name: 'members',
                fields: [
                  { id: 1, name: 'display_name', type: 'single-line-text', required: true },
                  { id: 2, name: 'username', type: 'single-line-text', required: true },
                  { id: 3, name: 'external_ref', type: 'single-line-text' },
                  { id: 4, name: 'embedding', type: 'long-text' },
                  { id: 5, name: 'availability', type: 'long-text' },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            postgres: {
              extensions: [{ name: 'citext' }, { name: 'vector' }],
              columns: {
                'members.username': 'citext',
                'members.external_ref': 'uuid',
                'members.embedding': 'vector(3)',
                'members.availability': 'tstzrange',
              },
            },
          } as const,
          { freshDatabase: true }
        )

        // THEN: each column is stored in the declared type
        const columns = await executeQuery(
          `SELECT column_name AS name, udt_name AS type FROM information_schema.columns
            WHERE table_name = 'members' AND column_name IN ('username', 'external_ref', 'embedding', 'availability')
            ORDER BY column_name`
        )
        expect(columns.rows).toEqual([
          { name: 'availability', type: 'tstzrange' },
          { name: 'embedding', type: 'vector' },
          { name: 'external_ref', type: 'uuid' },
          { name: 'username', type: 'citext' },
        ])

        // WHEN: two members are created through the records API
        const ada = await request.post('/api/tables/members/records', {
          data: {
            fields: {
              display_name: 'Ada Lovelace',
              username: 'AdaL',
              external_ref: '3f2b8c1e-7a4d-4e9b-9c2a-1d5e6f7a8b9c',
              embedding: '[1,2,3]',
              availability: '["2026-11-13 09:00:00+00","2026-11-13 10:00:00+00")',
            },
          },
        })
        const grace = await request.post('/api/tables/members/records', {
          data: { fields: { display_name: 'Grace Hopper', username: 'GraceH' } },
        })
        expect(ada.status()).toBe(201)
        expect(grace.status()).toBe(201)

        // THEN: Ada's values read back as their PostgreSQL text form
        const adaId = (await ada.json()).id
        const read = await request.get(`/api/tables/members/records/${adaId}`)
        expect(read.status()).toBe(200)
        expect((await read.json()).fields).toMatchObject({
          username: 'AdaL',
          external_ref: '3f2b8c1e-7a4d-4e9b-9c2a-1d5e6f7a8b9c',
          embedding: '[1,2,3]',
          availability: '["2026-11-13 09:00:00+00","2026-11-13 10:00:00+00")',
        })

        // WHEN: members are filtered on username equal to "adal" (another case)
        const byUsername = await request.get(
          `/api/tables/members/records?filter=${encodeURIComponent(
            JSON.stringify({ and: [{ field: 'username', operator: 'equals', value: 'adal' }] })
          )}`
        )
        // THEN: citext equality finds Ada and only Ada
        expect(byUsername.status()).toBe(200)
        expect(
          (await byUsername.json()).records.map(
            (record: { fields: { display_name: string } }) => record.fields.display_name
          )
        ).toEqual(['Ada Lovelace'])

        // WHEN: the same comparison is made on the plain text display name (control)
        const byDisplayName = await request.get(
          `/api/tables/members/records?filter=${encodeURIComponent(
            JSON.stringify({
              and: [{ field: 'display_name', operator: 'equals', value: 'ada lovelace' }],
            })
          )}`
        )
        // THEN: a plain text column still compares with its case
        expect((await byDisplayName.json()).records).toEqual([])

        // WHEN: a member is created with an external reference that is not a uuid
        const malformed = await request.post('/api/tables/members/records', {
          data: {
            fields: { display_name: 'Alan Turing', username: 'AlanT', external_ref: 'not-a-uuid' },
          },
        })
        // THEN: it is answered 400 and nothing is stored
        expect(malformed.status()).toBe(400)
        const count = await executeQuery(`SELECT COUNT(*)::int AS n FROM members`)
        expect(count.rows[0]?.['n']).toBe(2)
      })

      await test.step('APP-TABLES-ADVANCED-015: a single-select field stored in a declared enum keeps its values through the records API, and a value appended to the enum later is added to the type', async () => {
        // GIVEN: a helpdesk whose ticket priority is a declared enum with the
        // field's own options
        await startServerWithSchema(helpdeskEnumApp(['low', 'normal', 'urgent']), {
          freshDatabase: true,
        })

        // THEN: the column is of the enum type, whose labels are the options in order
        const column = await executeQuery(
          `SELECT udt_name FROM information_schema.columns WHERE table_name = 'tickets' AND column_name = 'priority'`
        )
        expect(column.rows[0]?.['udt_name']).toBe('ticket_priority')
        const labelsOf = async () =>
          (
            await executeQuery(
              `SELECT e.enumlabel AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
                WHERE t.typname = 'ticket_priority' ORDER BY e.enumsortorder`
            )
          ).rows.map((row) => row['label'])
        expect(await labelsOf()).toEqual(['low', 'normal', 'urgent'])

        // WHEN: an urgent ticket is created through the records API
        const created = await request.post('/api/tables/tickets/records', {
          data: { fields: { title: 'Checkout page returns 500', priority: 'urgent' } },
        })
        // THEN: it is stored and read back with its priority
        expect(created.status()).toBe(201)
        const createdId = (await created.json()).id
        const read = await request.get(`/api/tables/tickets/records/${createdId}`)
        expect((await read.json()).fields.priority).toBe('urgent')

        // WHEN: the app is restarted with "critical" appended to the enum and the options
        await startServerWithSchema(helpdeskEnumApp(['low', 'normal', 'urgent', 'critical']))

        // THEN: the value is appended to the type and the existing ticket is kept
        expect(await labelsOf()).toEqual(['low', 'normal', 'urgent', 'critical'])
        const kept = await executeQuery(`SELECT priority::text AS priority FROM tickets`)
        expect(kept.rows).toEqual([{ priority: 'urgent' }])
        const critical = await request.post('/api/tables/tickets/records', {
          data: { fields: { title: 'Payments are down', priority: 'critical' } },
        })
        expect(critical.status()).toBe(201)
      })

      await test.step('APP-TABLES-ADVANCED-016: a decimal field stored in a declared domain is checked by the database, and a value breaking the check is answered 400 and not stored', async () => {
        // GIVEN: an invoicing app whose invoice total is a positive_amount domain
        await startServerWithSchema(
          {
            name: 'invoicing',
            tables: [
              {
                id: 1,
                name: 'invoices',
                fields: [
                  { id: 1, name: 'reference', type: 'single-line-text', required: true },
                  { id: 2, name: 'total', type: 'decimal', required: true },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            postgres: {
              types: [
                {
                  name: 'positive_amount',
                  kind: 'domain',
                  base: 'numeric(12,2)',
                  check: 'VALUE > 0',
                },
              ],
              columns: { 'invoices.total': 'positive_amount' },
            },
          } as const,
          { freshDatabase: true }
        )

        // THEN: the column's type is the domain
        const column = await executeQuery(
          `SELECT domain_name FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'total'`
        )
        expect(column.rows[0]?.['domain_name']).toBe('positive_amount')

        // WHEN: an invoice of 120.50 is created
        const valid = await request.post('/api/tables/invoices/records', {
          data: { fields: { reference: 'INV-2026-0042', total: 120.5 } },
        })
        // THEN: it is stored and read back as a number
        expect(valid.status()).toBe(201)
        const validId = (await valid.json()).id
        const read = await request.get(`/api/tables/invoices/records/${validId}`)
        expect((await read.json()).fields.total).toBe(120.5)

        // WHEN: an invoice of -5 is created
        const negative = await request.post('/api/tables/invoices/records', {
          data: { fields: { reference: 'INV-2026-0043', total: -5 } },
        })
        // THEN: the database's check refuses it: 400, and nothing is stored
        expect(negative.status()).toBe(400)
        const count = await executeQuery(`SELECT COUNT(*)::int AS n FROM invoices`)
        expect(count.rows[0]?.['n']).toBe(1)
      })

      await test.step('APP-TABLES-ADVANCED-018: a start refuses a column type the database does not know, naming the field and the type, before any table is created', async () => {
        // GIVEN: a members CRM whose username column type is misspelled
        // WHEN: it is started
        // THEN: the boot is refused, naming the type, the field and the table
        await expect(
          startServerWithSchema(membersApp({ columns: { 'members.username': 'citxt' } }), {
            freshDatabase: true,
          })
        ).rejects.toThrow(
          'The PostgreSQL database has no type "citxt", which this app declares for the field "username" of the table "members".'
        )
        // THEN: nothing was migrated
        expect(await tableExists(executeQuery, 'members')).toBe(false)

        // GIVEN: the same CRM with the type spelled right and its extension declared (control)
        // WHEN: it is started
        // THEN: it boots with the column in that type
        await startServerWithSchema(
          membersApp({
            extensions: [{ name: 'citext' }],
            columns: { 'members.username': 'citext' },
          })
        )
        const column = await executeQuery(
          `SELECT udt_name FROM information_schema.columns WHERE table_name = 'members' AND column_name = 'username'`
        )
        expect(column.rows[0]?.['udt_name']).toBe('citext')
      })

      await test.step('APP-TABLES-ADVANCED-019: `postgres.accessMethods` is refused at start, naming DATABASE_TABLE_ACCESS_METHOD, before any table is created', async () => {
        // GIVEN: an event log still placing its events table through the postgres block
        // WHEN: it is started
        // THEN: the start is refused, naming the operator's variable
        await expect(
          startServerWithSchema(eventLogApp({ accessMethods: { events: 'orioledb' } }), {
            freshDatabase: true,
          })
        ).rejects.toThrow(
          '`accessMethods` has been removed from the `postgres` block: set `DATABASE_TABLE_ACCESS_METHOD` on the server'
        )
        // THEN: nothing was migrated
        expect(await tableExists(executeQuery, 'events')).toBe(false)
      })

      await test.step('APP-TABLES-ADVANCED-020: a table placed in another access method before the upgrade stays in it through a start that migrates its table, with its rows', async () => {
        // GIVEN: the event log, whose events table an earlier release moved to a
        // second access method, holding one event. The E2E server offers only
        // `heap`, so the stand-in is created by hand, as OrioleDB would be.
        await startServerWithSchema(eventLogApp(), { freshDatabase: true })
        await executeQuery(STAND_IN_ACCESS_METHOD)
        await executeQuery(`INSERT INTO events (kind) VALUES ('invoice.sent')`)
        await executeQuery(`ALTER TABLE events SET ACCESS METHOD sovrium_heap_copy`)

        // WHEN: the app adds a field to events and starts, with no variable set
        await startServerWithSchema(eventLogWithSource())

        // THEN: events was migrated and stays in the method it had, with its event
        const source = await executeQuery(
          `SELECT 1 FROM information_schema.columns WHERE table_name = 'events' AND column_name = 'source'`
        )
        expect(source.rowCount).toBe(1)
        const method = await executeQuery(accessMethodQuery('events'))
        expect(method.rows[0]?.['method']).toBe('sovrium_heap_copy')
        const kept = await executeQuery(`SELECT kind FROM events`)
        expect(kept.rows).toEqual([{ kind: 'invoice.sent' }])
      })

      await test.step('APP-TABLES-ADVANCED-038: DATABASE_TABLE_ACCESS_METHOD places every table the engine creates in that method, and a table created before keeps the method it has', async () => {
        const auditEntries = {
          id: 2,
          name: 'audit_entries',
          fields: [{ id: 1, name: 'summary', type: 'long-text', required: true }],
        }
        // GIVEN: the event log started once without the variable, which creates
        // audit_entries in the server's default, with one entry written
        await startServerWithSchema(
          { name: 'event-log', tables: [auditEntries] },
          { mode: 'spawn', freshDatabase: true }
        )
        // GIVEN: a server offering a second table access method (a stand-in
        // for one an operator installs, such as OrioleDB)
        await executeQuery(
          `CREATE ACCESS METHOD sovrium_heap_copy TYPE TABLE HANDLER heap_tableam_handler`
        )
        const accessMethodOf = async (table: string) =>
          (
            await executeQuery(
              `SELECT a.amname AS method FROM pg_class c JOIN pg_am a ON a.oid = c.relam
                WHERE c.relname = '${table}' AND c.relnamespace = 'public'::regnamespace`
            )
          ).rows[0]?.['method']
        await executeQuery(
          `INSERT INTO audit_entries (summary) VALUES ('Invoice INV-2026-0042 sent')`
        )

        // WHEN: the operator sets DATABASE_TABLE_ACCESS_METHOD to the stand-in,
        // and the app, now declaring an events table too, is started
        await startServerWithSchema(
          {
            name: 'event-log',
            tables: [
              {
                id: 1,
                name: 'events',
                fields: [{ id: 1, name: 'kind', type: 'single-line-text', required: true }],
              },
              auditEntries,
            ],
          },
          { mode: 'spawn', env: { DATABASE_TABLE_ACCESS_METHOD: 'sovrium_heap_copy' } }
        )

        // THEN: the new events table is created in the stand-in
        expect(await accessMethodOf('events')).toBe('sovrium_heap_copy')
        // THEN: audit_entries, created before, keeps the default and its entry
        expect(await accessMethodOf('audit_entries')).toBe('heap')
        const kept = await executeQuery(`SELECT summary FROM audit_entries`)
        expect(kept.rows).toEqual([{ summary: 'Invoice INV-2026-0042 sent' }])
      })

      await test.step('APP-TABLES-ADVANCED-039: a DATABASE_TABLE_ACCESS_METHOD the server does not provide is refused at boot, naming the variable and the method, before any table is created', async () => {
        // GIVEN: an event log, and an operator setting OrioleDB on a server
        // that does not provide it
        // WHEN: it is started
        // THEN: the boot is refused, naming the variable and the method
        await expect(
          startServerWithSchema(eventLogApp(), {
            mode: 'spawn',
            freshDatabase: true,
            env: { DATABASE_TABLE_ACCESS_METHOD: 'orioledb' },
          })
        ).rejects.toThrow(
          'DATABASE_TABLE_ACCESS_METHOD names the table access method "orioledb", which this PostgreSQL server does not provide.'
        )
        // THEN: nothing was migrated
        expect(await tableExists(executeQuery, 'events')).toBe(false)

        // WHEN: the same event log is started without the variable (control)
        await startServerWithSchema(eventLogApp(), { mode: 'spawn' })
        // THEN: it boots and creates the table
        expect(await tableExists(executeQuery, 'events')).toBe(true)
      })

      await test.step('APP-TABLES-ADVANCED-021: removing an extension and the column type that used it converts the column back with its values and drops the extension the engine installed', async () => {
        // GIVEN: a members CRM whose username is citext, with one member
        await startServerWithSchema(
          membersApp({
            extensions: [{ name: 'citext' }],
            columns: { 'members.username': 'citext' },
          }),
          { freshDatabase: true }
        )
        const created = await request.post('/api/tables/members/records', {
          data: { fields: { display_name: 'Ada Lovelace', username: 'AdaL' } },
        })
        expect(created.status()).toBe(201)
        const columnTypes = async () =>
          Object.fromEntries(
            (
              await executeQuery(
                `SELECT column_name AS name, udt_name AS type FROM information_schema.columns
                  WHERE table_name = 'members' AND column_name IN ('display_name', 'username')`
              )
            ).rows.map((row) => [row['name'], row['type']])
          )
        expect((await columnTypes())['username']).toBe('citext')

        // WHEN: the app stops declaring the block
        await startServerWithSchema(membersApp())

        // THEN: username has the same column type as the plain text field beside it
        const types = await columnTypes()
        expect(types['username']).toBe(types['display_name'])
        // THEN: the member's username is kept as written
        const kept = await executeQuery(`SELECT username FROM members`)
        expect(kept.rows).toEqual([{ username: 'AdaL' }])
        // THEN: the extension the engine installed is dropped
        const citext = await executeQuery(`SELECT 1 FROM pg_extension WHERE extname = 'citext'`)
        expect(citext.rowCount).toBe(0)
      })

      await test.step('APP-TABLES-ADVANCED-022: removing an extension that a table made outside the app still uses is refused at boot, naming both, and the extension stays installed', async () => {
        // GIVEN: a members CRM that installed citext, and a table made by hand
        // outside the app that uses it
        await startServerWithSchema(membersApp({ extensions: [{ name: 'citext' }] }), {
          freshDatabase: true,
        })
        await executeQuery(`CREATE TABLE legacy_logins (login citext NOT NULL)`)

        // WHEN: the app stops declaring citext
        // THEN: the boot is refused, naming the extension and what still uses it
        const refusal = await startServerWithSchema(membersApp()).then(
          () => 'started',
          (error: unknown) => String(error)
        )
        expect(refusal).toContain('The extension "citext" is no longer declared, but ')
        expect(refusal).toContain('legacy_logins')
        expect(refusal).toContain('still uses it: remove that first, or keep the extension.')
        // THEN: the extension and the hand-made table are untouched
        const citext = await executeQuery(`SELECT 1 FROM pg_extension WHERE extname = 'citext'`)
        expect(citext.rowCount).toBe(1)
        expect(await tableExists(executeQuery, 'legacy_logins')).toBe(true)

        // WHEN: the hand-made table is dropped and the app restarted (control)
        await executeQuery(`DROP TABLE legacy_logins`)
        await startServerWithSchema(membersApp())
        // THEN: the extension is dropped
        const dropped = await executeQuery(`SELECT 1 FROM pg_extension WHERE extname = 'citext'`)
        expect(dropped.rowCount).toBe(0)
      })

      await test.step('APP-TABLES-ADVANCED-023: an extension installed by hand before the app declared it is adopted, updated only to a pinned version, and never dropped', async () => {
        // GIVEN: a database where an operator installed citext 1.5 by hand
        await startServerWithSchema(membersApp(), { freshDatabase: true })
        await executeQuery(`CREATE EXTENSION citext VERSION '1.5'`)
        const citextVersion = async () =>
          (await executeQuery(`SELECT extversion FROM pg_extension WHERE extname = 'citext'`))
            .rows[0]?.['extversion']

        // WHEN: the members CRM declaring citext without a version is started
        await startServerWithSchema(membersApp({ extensions: [{ name: 'citext' }] }))
        // THEN: it boots and keeps the installed version
        expect(await tableExists(executeQuery, 'members')).toBe(true)
        expect(await citextVersion()).toBe('1.5')

        // WHEN: the CRM pins citext to 1.6
        await startServerWithSchema(
          membersApp({ extensions: [{ name: 'citext', version: '1.6' }] })
        )
        // THEN: the extension is updated to it
        expect(await citextVersion()).toBe('1.6')

        // WHEN: the CRM stops declaring citext
        await startServerWithSchema(membersApp())
        // THEN: the extension it did not install is left in place
        expect(await citextVersion()).toBe('1.6')
      })

      await test.step('APP-TABLES-ADVANCED-024: a materialized view over two tables is created after both and recomputed by `sovrium refresh` for the database, and no road of the app serves it, not even to a member who reads both tables', async () => {
        // GIVEN: the shop, whose revenue view reads customers declared after orders
        const server = await startServerWithSchema(shopApp(), { freshDatabase: true })
        const matview = await executeQuery(
          `SELECT 1 FROM pg_matviews WHERE matviewname = 'revenue_by_customer'`
        )
        expect(matview.rowCount).toBe(1)

        // GIVEN: two customers and three orders written after the view was created
        await executeQuery(
          `INSERT INTO customers (name) VALUES ('Lumen Studio'), ('Harbor Bakery')`
        )
        await executeQuery(
          `INSERT INTO orders (customer_id, amount) VALUES (1, 120.00), (1, 80.00), (2, 45.50)`
        )

        // WHEN: the operator refreshes the view from the shell
        const refreshed = await refreshViews(shopApp(), server, ['--view', 'revenue_by_customer'])
        expect(refreshed.exitCode).toBe(0)

        // THEN: the database view holds the recomputed revenue, for the operator's SQL clients
        const stored = await executeQuery(
          `SELECT customer, revenue::float8 AS revenue FROM revenue_by_customer ORDER BY customer`
        )
        expect(stored.rows).toEqual([
          { customer: 'Harbor Bakery', revenue: 45.5 },
          { customer: 'Lumen Studio', revenue: 200 },
        ])

        // WHEN: a visitor who is not signed in asks for the view's records
        const revenueRoute = '/api/tables/orders/views/revenue_by_customer/records'
        const missingRoute = '/api/tables/orders/views/no_such_view/records'
        const anonymous = await request.get(revenueRoute)
        // THEN: she gets the 401 of any view a visitor may not read, and no row
        expect(anonymous.status()).toBe(401)
        expect(await anonymous.text()).not.toContain('Lumen Studio')

        // WHEN: a member, whom both tables' read admits in full, reads the orders (control)
        await createAuthenticatedMember({ email: 'member@shop.test', password: 'Pass1234!' })
        const orders = await request.get('/api/tables/orders/records')
        // THEN: the table answers her
        expect(orders.status()).toBe(200)

        // WHEN: she asks for the materialized view's records, and for a view that does not exist
        const served = await request.get(revenueRoute)
        const missing = await request.get(missingRoute)
        // THEN: the materialized view is answered exactly as the missing one, with no row
        expect(missing.status()).toBe(404)
        expect(served.status()).toBe(404)
        expect(await served.json()).toEqual(await missing.json())
        expect(await served.text()).not.toContain('Lumen Studio')
      })

      await test.step('APP-TABLES-ADVANCED-025: a materialized view with a refresh schedule shows new rows without anyone refreshing it', async () => {
        // GIVEN: the shop whose revenue view is recomputed every second
        await startServerWithSchema(shopApp({ schedule: '* * * * * *' }), { freshDatabase: true })
        const rowsInView = async () =>
          Number(
            (await executeQuery(`SELECT COUNT(*)::int AS n FROM revenue_by_customer`)).rows[0]?.[
              'n'
            ]
          )
        expect(await rowsInView()).toBe(0)

        // WHEN: a customer places an order, and nobody refreshes anything
        await executeQuery(`INSERT INTO customers (name) VALUES ('Lumen Studio')`)
        await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 120.00)`)

        // THEN: the schedule recomputes the view within a few seconds
        await expect.poll(rowsInView, { timeout: 10_000 }).toBe(1)
      })

      await test.step('APP-TABLES-ADVANCED-026: a materialized view naming its key gets a unique index on it and keeps its rows when a recompute would break the key, and the removed `concurrently` and `refreshOnMigration` are refused, naming what replaces each', async () => {
        // GIVEN: the shop whose revenue view still says `concurrently`, and
        // one whose view still says `refreshOnMigration`
        // WHEN: each is validated against PostgreSQL
        const concurrently = await validateConfig(
          shopApp({ concurrently: true, key: ['customer_id'] }),
          { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
        )
        const onMigration = await validateConfig(
          {
            ...shopApp(),
            tables: shopApp().tables.map((table) =>
              table.name === 'orders'
                ? {
                    ...table,
                    views: table.views?.map((view) => ({ ...view, refreshOnMigration: true })),
                  }
                : table
            ),
          },
          { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
        )
        // THEN: both are refused, naming what replaces the key
        expect(concurrently.exitCode).not.toBe(0)
        expect(concurrently.output).toContain(
          "`concurrently` has been removed from a view's `refresh`: a materialized view that names its `refresh.key` is now always recomputed without blocking its readers."
        )
        expect(onMigration.exitCode).not.toBe(0)
        expect(onMigration.output).toContain(
          '`refreshOnMigration` has been removed from a view: every migration that changes a materialized view or a table it reads now recreates it with fresh rows.'
        )

        // GIVEN: a per-order view keyed by customer, where each customer has
        // placed one order so far
        const perOrderQuery = 'SELECT o.customer_id, o.amount FROM orders o'
        const keyed = shopApp({ key: ['customer_id'] }, perOrderQuery)
        const server = await startServerWithSchema(keyed, { freshDatabase: true })

        // THEN: the key is a unique index on the view
        const index = await executeQuery(
          `SELECT indexdef FROM pg_indexes WHERE tablename = 'revenue_by_customer'`
        )
        expect(index.rows.map((row) => String(row['indexdef']))).toEqual([
          expect.stringMatching(/^CREATE UNIQUE INDEX .* \(customer_id\)$/),
        ])

        await executeQuery(
          `INSERT INTO customers (name) VALUES ('Lumen Studio'), ('Harbor Bakery')`
        )
        await executeQuery(
          `INSERT INTO orders (customer_id, amount) VALUES (1, 120.00), (2, 45.50)`
        )
        const first = await refreshViews(keyed, server, ['--view', 'revenue_by_customer'])
        expect(first.exitCode).toBe(0)
        const rowsInView = async () =>
          Number(
            (await executeQuery(`SELECT COUNT(*)::int AS n FROM revenue_by_customer`)).rows[0]?.[
              'n'
            ]
          )
        expect(await rowsInView()).toBe(2)

        // WHEN: a customer places a second order, so the recompute gives two
        // rows one key, and the operator refreshes
        await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 80.00)`)
        const second = await refreshViews(keyed, server, ['--view', 'revenue_by_customer'])

        // THEN: the refresh fails naming the view, and the previous rows are kept
        expect(second.exitCode).not.toBe(0)
        expect(second.output).toContain('revenue_by_customer')
        expect(await rowsInView()).toBe(2)
      })

      await test.step('APP-TABLES-ADVANCED-037: a materialized view that names its key is recomputed in place, without blocking its readers, while a view without a key is rebuilt', async () => {
        const storageOf = async () =>
          String(
            (
              await executeQuery(
                `SELECT relfilenode FROM pg_class WHERE relname = 'revenue_by_customer' AND relkind = 'm'`
              )
            ).rows[0]?.['relfilenode']
          )

        // GIVEN: a per-order view that names customer_id as its key, and nothing else
        const perOrderQuery = 'SELECT o.customer_id, o.amount FROM orders o'
        const keyed = shopApp({ key: ['customer_id'] }, perOrderQuery)
        const server = await startServerWithSchema(keyed, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO customers (name) VALUES ('Lumen Studio'), ('Harbor Bakery')`
        )
        await executeQuery(
          `INSERT INTO orders (customer_id, amount) VALUES (1, 120.00), (2, 45.50)`
        )
        const before = await storageOf()

        // WHEN: the operator recomputes it
        const refreshed = await refreshViews(keyed, server, ['--view', 'revenue_by_customer'])

        // THEN: the view holds both orders, written into the rows its readers were reading
        expect(refreshed.exitCode).toBe(0)
        const rows = await executeQuery(
          `SELECT customer_id, amount::float8 AS amount FROM revenue_by_customer ORDER BY customer_id`
        )
        expect(rows.rows).toEqual([
          { customer_id: 1, amount: 120 },
          { customer_id: 2, amount: 45.5 },
        ])
        expect(await storageOf()).toBe(before)

        // GIVEN: the shop's revenue view, which names no key (control)
        const unkeyed = shopApp()
        const plain = await startServerWithSchema(unkeyed, { freshDatabase: true })
        await executeQuery(`INSERT INTO customers (name) VALUES ('Lumen Studio')`)
        await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES (1, 120.00)`)
        const plainBefore = await storageOf()

        // WHEN: the operator recomputes it
        const rebuilt = await refreshViews(unkeyed, plain, ['--view', 'revenue_by_customer'])

        // THEN: it is rebuilt, its rows swapped in from a new file
        expect(rebuilt.exitCode).toBe(0)
        expect(await storageOf()).not.toBe(plainBefore)
      })

      await test.step('APP-TABLES-ADVANCED-027: renaming a column a view query reads is refused at boot, naming the view and the column, unless the query changes in the same change', async () => {
        // GIVEN: a ledger whose totals view sums the amount of every order
        await startServerWithSchema(
          ledgerApp('amount', 'SELECT SUM(amount) AS total FROM orders'),
          { freshDatabase: true }
        )
        const orderColumns = async () =>
          (
            await executeQuery(
              `SELECT column_name AS name FROM information_schema.columns
                WHERE table_name = 'orders' AND column_name IN ('amount', 'net_amount')`
            )
          ).rows.map((row) => row['name'])

        // WHEN: the field is renamed to net_amount while the query still reads amount
        // THEN: the boot is refused, naming the view, the column and the table
        await expect(
          startServerWithSchema(ledgerApp('net_amount', 'SELECT SUM(amount) AS total FROM orders'))
        ).rejects.toThrow(
          'The view "order_totals" reads the column "amount" of the table "orders", which this change removes or renames: change the view\'s query in the same change.'
        )
        // THEN: nothing changed: the column keeps its name
        expect(await orderColumns()).toEqual(['amount'])

        // WHEN: the field is renamed and the query reads the new name, in one change (control)
        await startServerWithSchema(
          ledgerApp('net_amount', 'SELECT SUM(net_amount) AS total FROM orders')
        )
        // THEN: the column is renamed and the view is still there
        expect(await orderColumns()).toEqual(['net_amount'])
        const matview = await executeQuery(
          `SELECT definition FROM pg_matviews WHERE matviewname = 'order_totals'`
        )
        expect(String(matview.rows[0]?.['definition'])).toContain('net_amount')
      })

      await test.step('APP-TABLES-ADVANCED-028: a view query holding a second statement stops the start, naming the view and the position of the semicolon, and the second statement never runs, while a query ending with one semicolon is created', async () => {
        // GIVEN: the shop, whose revenue query is followed by a second statement
        // (a harmless stand-in that creates a table)
        const revenueQuery =
          'SELECT c.id AS customer_id, c.name AS customer, SUM(o.amount) AS revenue FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.id, c.name'
        const twoStatements = `${revenueQuery}; CREATE TABLE stray_marker (n int)`

        // WHEN: the shop starts
        // THEN: the boot is refused, naming the view and the semicolon's position
        await expect(
          startServerWithSchema(shopApp(undefined, twoStatements), { freshDatabase: true })
        ).rejects.toThrow(
          `${SHOP_VIEW_QUERY} holds a second statement after the semicolon at position 150: a view's query is one SELECT, which may end with semicolons and comments, so remove what follows the first statement instead.`
        )
        // THEN: the second statement never ran, and nothing was migrated
        expect(await tableExists(executeQuery, 'stray_marker')).toBe(false)
        expect(await tableExists(executeQuery, 'orders')).toBe(false)

        // WHEN: the same shop starts with its query ending with one semicolon (control)
        await startServerWithSchema(shopApp(undefined, `${revenueQuery};`), {
          freshDatabase: true,
        })
        // THEN: the view is created
        const created = await executeQuery(
          `SELECT 1 FROM pg_matviews WHERE matviewname = 'revenue_by_customer'`
        )
        expect(created.rowCount).toBe(1)
      })

      await test.step('APP-TABLES-ADVANCED-029: on PostgreSQL, a view query whose second statement follows a carriage return, an array holding a quote, a dollar sign after a non-ASCII letter or a string continued on the next line stops the start, naming the view and what to write instead, and the second statement never runs, while an ordinary query written on Windows with a comment after its final semicolon is created', async () => {
        for (const shape of HIDDEN_SECOND_STATEMENTS) {
          // GIVEN: the shop, whose view query hides a second statement
          // WHEN: the shop starts
          // THEN: the boot is refused with the sentence naming the view and the construct
          await expect(
            startServerWithSchema(shopApp(undefined, shape.query), { freshDatabase: true })
          ).rejects.toThrow(shape.refusal)
          // THEN: the second statement never ran, and nothing was migrated
          expect(await tableExists(executeQuery, shape.stray)).toBe(false)
          expect(await tableExists(executeQuery, 'orders')).toBe(false)
        }

        // WHEN: the shop starts with its ordinary query (control)
        await startServerWithSchema(shopApp(undefined, ORDINARY_VIEW_QUERY), {
          freshDatabase: true,
        })
        // THEN: the materialized view is created with every column the query names
        const columns = await executeQuery(
          `SELECT attname FROM pg_attribute WHERE attrelid = 'revenue_by_customer'::regclass AND attnum > 0 ORDER BY attnum`
        )
        expect(columns.rows.map((row) => row['attname'])).toEqual([
          'customer_id',
          'customer',
          'revenue',
          'top_orders',
          'marks',
          'note',
          'label',
        ])
      })

      await test.step('APP-TABLES-ADVANCED-030: `sovrium validate` refuses the same four view queries for a PostgreSQL database with the sentence the start gives, refuses a carriage return no line feed follows for SQLite too, and accepts the ordinary query', async () => {
        const onPostgres = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }

        // GIVEN: the shop with its ordinary query (control)
        // WHEN: it is validated for a PostgreSQL database
        const control = await validateConfig(shopApp(undefined, ORDINARY_VIEW_QUERY), onPostgres)
        // THEN: it validates
        expect(control.exitCode).toBe(0)

        for (const shape of HIDDEN_SECOND_STATEMENTS) {
          // GIVEN: the shop, whose view query hides a second statement
          // WHEN: it is validated for a PostgreSQL database (nothing is dialled)
          const result = await validateConfig(shopApp(undefined, shape.query), onPostgres)
          // THEN: it is refused with the sentence the start gives
          expect(result.exitCode).not.toBe(0)
          expect(result.output).toContain(shape.refusal)
        }

        // WHEN: the carriage-return query is validated with no DATABASE_URL (SQLite)
        const onSqlite = await validateConfig(
          shopApp(undefined, HIDDEN_SECOND_STATEMENTS[0].query),
          {}
        )
        // THEN: it is refused there too, with the same sentence
        expect(onSqlite.exitCode).not.toBe(0)
        expect(onSqlite.output).toContain(HIDDEN_SECOND_STATEMENTS[0].refusal)
      })

      await test.step("APP-TABLES-ADVANCED-033: `sovrium validate` with no DATABASE_URL reads a view query with PostgreSQL's rules when the app declares a postgres block, and warns, naming the view, when only a PostgreSQL start would refuse the query of an app without one", async () => {
        const noDatabaseUrl = {}
        const accented = 'SELECT amount AS montant_é FROM orders'
        const postgresReading = `${REPORT_VIEW_QUERY} holds the character "é" at position 26 outside quoted text: on PostgreSQL write a name holding it between double quotes instead.`

        // GIVEN: the sales report with an ASCII query and no postgres block (control)
        // WHEN: it is validated with no DATABASE_URL
        const control = await validateConfig(
          reportApp('SELECT amount FROM orders WHERE amount > 100'),
          noDatabaseUrl
        )
        // THEN: it validates, with no warning
        expect(control.exitCode).toBe(0)
        expect(control.output).not.toContain('Warning:')

        // WHEN: the query names a column with an accented letter, outside double quotes
        const warned = await validateConfig(reportApp(accented), noDatabaseUrl)
        // THEN: it validates for SQLite, and warns with the sentence a PostgreSQL start gives
        expect(warned.exitCode).toBe(0)
        expect(warned.output).toContain(
          `Warning: a start on PostgreSQL refuses this, though SQLite accepts it: ${postgresReading}`
        )

        // WHEN: the same query sits in an app declaring a postgres block
        const withBlock = await validateConfig(reportApp(accented, {}), noDatabaseUrl)
        // THEN: validate refuses, giving both the block's engine sentence and PostgreSQL's reading
        expect(withBlock.exitCode).not.toBe(0)
        expect(withBlock.output).toContain(NEEDS_POSTGRES)
        expect(withBlock.output).toContain(postgresReading)
        expect(withBlock.output).not.toContain('Warning: a start on PostgreSQL')
      })

      await test.step('APP-TABLES-ADVANCED-034: on SQLite, a view query holding a parameter is refused by `sovrium validate` and by the start with a sentence naming the view and the parameter', async () => {
        const noDatabaseUrl = {}
        const shapes = [
          {
            query: 'SELECT amount FROM orders WHERE amount > ?',
            refusal: `${REPORT_VIEW_QUERY} holds the parameter "?" at position 42: a piece of configuration SQL takes no parameters, so write the value itself instead.`,
          },
          {
            query: 'SELECT amount FROM orders WHERE amount > :min_amount',
            refusal: `${REPORT_VIEW_QUERY} holds the parameter ":min_amount" at position 42: a piece of configuration SQL takes no parameters, so write the value itself instead.`,
          },
        ] as const

        // GIVEN: the sales report whose view compares with a written value (control)
        // WHEN: it is validated with no DATABASE_URL (SQLite)
        const control = await validateConfig(
          reportApp('SELECT amount FROM orders WHERE amount > 100'),
          noDatabaseUrl
        )
        // THEN: it validates
        expect(control.exitCode).toBe(0)

        for (const shape of shapes) {
          // GIVEN: the sales report whose view compares with a parameter
          // WHEN: it is validated for SQLite
          const refused = await validateConfig(reportApp(shape.query), noDatabaseUrl)
          // THEN: validate refuses it, naming the view, the parameter and its position
          expect(refused.exitCode).not.toBe(0)
          expect(refused.output).toContain(shape.refusal)

          // WHEN: the same report starts on SQLite
          // THEN: the start is refused with the same sentence
          await expect(
            startServerWithSchema(reportApp(shape.query), {
              databaseEngine: 'sqlite',
              mode: 'spawn',
              freshDatabase: true,
            })
          ).rejects.toThrow(shape.refusal)
        }
      })

      await test.step("APP-TABLES-ADVANCED-031: a check constraint calling a function outside the formula language is refused by `sovrium validate` and by the start, naming the constraint, and so is the condition of a unique rule calling one, naming the rule's condition", async () => {
        const onPostgres = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
        const ordinaryCheck = 'amount > 0 AND (paid = false OR number IS NOT NULL)'
        const ordinaryWhere = 'paid = false'
        const callingCheck = "query_to_xml('SELECT 1', true, false, '') IS NOT NULL"
        const callingWhere = "md5(number) <> ''"
        const checkRefusal =
          'The check of the constraint "chk_positive_amount" of table "invoices" calls query_to_xml, which is not a formula function: write the check with the formula\'s operators and functions instead.'
        const whereRefusal =
          'The where condition of the unique rule over number of table "invoices" calls md5, which is not a formula function: write the condition with the formula\'s operators and functions instead.'

        // GIVEN: invoices whose check and unique rule condition use the formula's operators (control)
        // WHEN: they are validated for a PostgreSQL database
        const control = await validateConfig(billingApp(ordinaryCheck, ordinaryWhere), onPostgres)
        // THEN: they validate, with no warning
        expect(control.exitCode).toBe(0)
        expect(control.output).not.toContain('Warning:')

        // WHEN: the check calls a function that runs a query given as text
        const refused = await validateConfig(billingApp(callingCheck, ordinaryWhere), onPostgres)
        // THEN: validate refuses it, naming the constraint and the function
        expect(refused.exitCode).not.toBe(0)
        expect(refused.output).toContain(checkRefusal)

        // WHEN: the unique rule's condition calls a function outside the formula language
        const refusedWhere = await validateConfig(
          billingApp(ordinaryCheck, callingWhere),
          onPostgres
        )
        // THEN: validate refuses it, naming the rule's condition and the function
        expect(refusedWhere.exitCode).not.toBe(0)
        expect(refusedWhere.output).toContain(whereRefusal)

        // WHEN: the invoices with the calling check start
        // THEN: the start is refused with the same sentence, before any table is created
        await expect(
          startServerWithSchema(billingApp(callingCheck, ordinaryWhere), { freshDatabase: true })
        ).rejects.toThrow(checkRefusal)
        expect(await tableExists(executeQuery, 'invoices')).toBe(false)
      })

      await test.step('APP-TABLES-ADVANCED-035: a unique rule whose condition calls a function outside the formula language is refused at `sovrium start` and at `sovrium build` with the sentence `sovrium validate` gives, naming the condition, and nothing is started or built', async () => {
        const app = invoiceIndexApp("hex(number) <> ''")
        const refusal =
          'The where condition of the unique rule over number of table "invoices" calls hex, which is not a formula function: write the condition with the formula\'s operators and functions instead.'

        // GIVEN: invoices whose unique rule's condition calls hex, which SQLite runs
        // WHEN: the config is validated on SQLite
        const validated = await validateConfig(app, {})
        // THEN: it is refused with the sentence (the control: validate already refuses it)
        expect(validated.exitCode).not.toBe(0)
        expect(validated.output).toContain(refusal)

        const projectDir = await mkdtemp(join(tmpdir(), 'sovrium-unique-where-'))
        try {
          const configPath = join(projectDir, 'app.yaml')
          await writeFile(configPath, JSON.stringify(app), 'utf-8')

          // WHEN: the app starts on SQLite
          const started = await captureCliCommand('start', [configPath], {
            clearEnv: true,
            env: { DATABASE_URL: '', PORT: '0', SOVRIUM_DATA_DIR: join(projectDir, '.sovrium') },
            timeout: 60_000,
          })
          // THEN: the start is refused with the same sentence, and no server is left serving
          expect(started.exitCode).not.toBe(0)
          expect(`${started.stdout}\n${started.stderr}`).toContain(refusal)

          // WHEN: the app is built
          const built = await captureCliCommand('build', [configPath], {
            clearEnv: true,
            env: {},
            timeout: 90_000,
          })
          // THEN: the build is refused with the same sentence, and writes no site
          expect(built.exitCode).not.toBe(0)
          expect(`${built.stdout}\n${built.stderr}`).toContain(refusal)
          expect(existsSync(join(projectDir, 'dist'))).toBe(false)
        } finally {
          await rm(projectDir, { recursive: true, force: true })
        }
      })

      await test.step("APP-TABLES-ADVANCED-032: a domain check calling a function outside the formula language is refused by `sovrium validate` and by the start, naming the domain, while a check comparing VALUE with the formula's operators creates the domain", async () => {
        const onPostgres = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
        const refusal =
          'postgres.types: the check of the domain "positive_amount" calls md5, which is not a formula function.'

        // GIVEN: an invoice total whose domain check compares VALUE (control)
        // WHEN: it is validated for a PostgreSQL database
        const control = await validateConfig(invoicingApp('VALUE > 0'), onPostgres)
        // THEN: it validates
        expect(control.exitCode).toBe(0)

        // WHEN: the domain check calls a function outside the formula language
        const refused = await validateConfig(invoicingApp("md5(VALUE::text) <> ''"), onPostgres)
        // THEN: validate refuses it, naming the domain and the function
        expect(refused.exitCode).not.toBe(0)
        expect(refused.output).toContain(refusal)

        // WHEN: the same invoicing app starts on a fresh database
        // THEN: the start is refused with the same sentence, and no domain or table exists
        await expect(
          startServerWithSchema(invoicingApp("md5(VALUE::text) <> ''"), { freshDatabase: true })
        ).rejects.toThrow(refusal)
        const domain = await executeQuery(
          `SELECT 1 FROM pg_type WHERE typname = 'positive_amount' AND typtype = 'd'`
        )
        expect(domain.rows).toHaveLength(0)
        expect(await tableExists(executeQuery, 'invoices')).toBe(false)

        // WHEN: the control starts on a fresh database
        await startServerWithSchema(invoicingApp('VALUE > 0'), { freshDatabase: true })
        // THEN: the domain exists and types the column
        const created = await executeQuery(
          `SELECT domain_name FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'total'`
        )
        expect(created.rows[0]?.['domain_name']).toBe('positive_amount')
      })

      await test.step('APP-TABLES-ADVANCED-036: a database migrated before the upgrade, holding a check constraint the new rules refuse, is left as it was by the start that refuses it: its rows, its constraint and its migration history', async () => {
        const ordinaryCheck = 'amount > 0 AND (paid = false OR number IS NOT NULL)'
        const releasedCheck = "md5(number) <> ''"
        const refusal =
          'The check of the constraint "chk_positive_amount" of table "invoices" calls md5, which is not a formula function: write the check with the formula\'s operators and functions instead.'

        // GIVEN: the invoices as an earlier release left them: migrated, with two
        // invoices written, and the check the configuration declared then
        await startServerWithSchema(billingApp(ordinaryCheck, 'paid = false'), {
          freshDatabase: true,
        })
        await executeQuery(
          `INSERT INTO invoices (number, amount, paid) VALUES ('INV-2026-001', 120.5, false), ('INV-2026-002', 80, true)`
        )
        await executeQuery(
          `ALTER TABLE invoices DROP CONSTRAINT chk_positive_amount, ADD CONSTRAINT chk_positive_amount CHECK (md5(number) <> '')`
        )
        const historyBefore = await executeQuery(
          `SELECT count(*)::int AS n FROM system.migration_history`
        )

        // WHEN: the upgraded engine starts the configuration that declares that check
        // THEN: the start is refused, naming the constraint and what to write instead
        await expect(
          startServerWithSchema(billingApp(releasedCheck, 'paid = false'))
        ).rejects.toThrow(refusal)

        // THEN: the invoices, their constraint and the migration history are unchanged
        const invoices = await executeQuery(`SELECT number FROM invoices ORDER BY number`)
        expect(invoices.rows.map((row) => row['number'])).toEqual(['INV-2026-001', 'INV-2026-002'])
        const constraint = await executeQuery(
          `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'chk_positive_amount'`
        )
        expect(String(constraint.rows[0]?.['def'])).toContain('md5')
        const historyAfter = await executeQuery(
          `SELECT count(*)::int AS n FROM system.migration_history`
        )
        expect(historyAfter.rows[0]?.['n']).toBe(historyBefore.rows[0]?.['n'])
      })
    }
  )
})
