/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures'

// Stays on the spawned server: it boots SQLite, and in-process the first engine a worker boots stays bound to its repositories.

/**
 * E2E Tests for Table Names Beyond SQL Identifiers
 *
 * Source: src/infrastructure/database/schema-migration/table-operations.ts
 * Story:  docs/user-stories/as-developer/migrations/schema-evolution.md
 *         (US-MIGRATIONS-SCHEMA-EVOLUTION-TABLE-NAMES)
 *
 * THE PROMISE
 * ------------------------------------------------------------------------------
 * A table name may contain capitals, spaces and hyphens (`Report Requests`,
 * `report-requests`). The database table is derived from it — lowercase, with
 * underscores — so both names above live in `report_requests`
 * (APP-TABLES-NAME-003).
 *
 * THE RULE
 * Every statement the engine generates names the DATABASE table, quoted, never the name as the
 * config writes it: a rename, a foreign key, a saved view, a lookup. The table-name pattern allows
 * letters, digits, underscores, spaces and hyphens, so a run of keywords and `--` are legal in a
 * name, and are only a name.
 *
 * These specs assert OUTCOMES — the app boots, rows stay where they belong, a
 * foreign key holds, a view filters — never the emitted DDL.
 */

type Engine = 'postgres' | 'sqlite'

/** Row counts come back as strings on Postgres and numbers on SQLite. */
const rowCount = async (executeQuery: ExecuteQueryFn, table: string): Promise<number> =>
  Number((await executeQuery(`SELECT COUNT(*) as count FROM ${table}`)).count)

/** Whether a physical table exists, on either engine. */
const tableExists = async (
  executeQuery: ExecuteQueryFn,
  engine: Engine,
  table: string
): Promise<boolean> => {
  const probe =
    engine === 'postgres'
      ? `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '${table}'`
      : `SELECT COUNT(*) as count FROM sqlite_master WHERE type = 'table' AND name = '${table}'`
  return Number((await executeQuery(probe)).count) > 0
}

const ordersFields = [
  { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
  { id: 2, name: 'amount', type: 'number' as const },
]

/**
 * A table whose LEGAL name is a run of SQL words ending in a comment. Stored as
 * `orders_drop_column_amount`, and only a name.
 */
const craftedTable = {
  id: 1,
  name: 'orders DROP COLUMN amount --',
  fields: [{ id: 1, name: 'label', type: 'single-line-text' as const }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A hyphenated parent and a hyphenated child linked by a relationship. */
const clientAccountsTable = {
  id: 1,
  name: 'client-accounts',
  fields: [{ id: 1, name: 'company', type: 'single-line-text' as const, required: true }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const reportRequestsTable = {
  id: 2,
  name: 'report-requests',
  fields: [
    { id: 1, name: 'topic', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'client',
      type: 'relationship' as const,
      relatedTable: 'client-accounts',
      relationType: 'many-to-one' as const,
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A hyphenated table carrying a saved view that filters on its status. */
const reportRequestsWithViewTable = {
  id: 1,
  name: 'report-requests',
  fields: [
    { id: 1, name: 'topic', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'status', type: 'single-line-text' as const },
  ],
  views: [
    {
      id: 'open_requests',
      name: 'Open requests',
      filters: { field: 'status', operator: 'equals' as const, value: 'open' },
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * Lookups, a rollup and a count onto tables whose names are not SQL identifiers:
 * a hyphenated one, a spaced one, and one whose legal name ends in `--` (a SQL
 * comment). Each computed field lives in a view whose body names the related
 * table, by its quoted database name.
 */
const computedOverNamedTables = [
  {
    id: 1,
    name: 'client-accounts',
    fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
  {
    id: 3,
    name: 'Open Tasks',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' as const },
      { id: 2, name: 'hours', type: 'integer' as const },
      {
        id: 3,
        name: 'plan',
        type: 'relationship' as const,
        relatedTable: 'plans overview',
        relationType: 'many-to-one' as const,
      },
    ],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
  {
    id: 4,
    name: 'Notes --',
    fields: [{ id: 1, name: 'label', type: 'single-line-text' as const }],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
  {
    id: 5,
    name: 'orders',
    fields: [
      { id: 1, name: 'reference', type: 'single-line-text' as const },
      {
        id: 2,
        name: 'account',
        type: 'relationship' as const,
        relatedTable: 'client-accounts',
        relationType: 'many-to-one' as const,
      },
      {
        id: 3,
        name: 'account_company',
        type: 'lookup' as const,
        relationshipField: 'account',
        relatedField: 'company',
      },
      {
        id: 4,
        name: 'task',
        type: 'relationship' as const,
        relatedTable: 'Open Tasks',
        relationType: 'many-to-one' as const,
      },
      {
        id: 5,
        name: 'task_title',
        type: 'lookup' as const,
        relationshipField: 'task',
        relatedField: 'title',
      },
      {
        id: 6,
        name: 'note',
        type: 'relationship' as const,
        relatedTable: 'Notes --',
        relationType: 'many-to-one' as const,
      },
      {
        id: 7,
        name: 'note_label',
        type: 'lookup' as const,
        relationshipField: 'note',
        relatedField: 'label',
      },
    ],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
  {
    id: 6,
    name: 'plans overview',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const },
      {
        id: 2,
        name: 'tasks',
        type: 'relationship' as const,
        relatedTable: 'Open Tasks',
        relationType: 'one-to-many' as const,
        foreignKey: 'plan',
      },
      {
        id: 3,
        name: 'total_hours',
        type: 'rollup' as const,
        relationshipField: 'tasks',
        relatedField: 'hours',
        aggregation: 'sum',
      },
      { id: 4, name: 'task_count', type: 'count' as const, relationshipField: 'tasks' },
    ],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
]

/** Rows through the derived names, then what each view computes over them. */
const readComputedOverNamedTables = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery([
    `INSERT INTO client_accounts (id, company) VALUES (1, 'Acme Logistics')`,
    `INSERT INTO plans_overview (id, name) VALUES (1, 'Autumn launch')`,
    `INSERT INTO open_tasks (id, title, hours, plan) VALUES (1, 'Write the brief', 4, 1), (2, 'Review the brief', 2, 1)`,
    `INSERT INTO notes (id, label) VALUES (1, 'Call before noon')`,
    `INSERT INTO orders (id, reference, account, task, note) VALUES (1, 'ORD-1042', 1, 1, 1)`,
  ])
  return executeQuery(`SELECT account_company, task_title, note_label FROM orders WHERE id = 1`)
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-TABLE-NAMES: Table Names Beyond SQL Identifiers', () => {
  test(
    'MIGRATION-TABLE-NAME-001: should rename a populated table to a hyphenated name under a stable id (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated `orders` table with an explicit, stable id
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: ordersFields,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        options
      )
      await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)

      // WHEN: the author renames it to `report-requests` under the same id and reboots
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              id: 1,
              name: 'report-requests',
              fields: ordersFields,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        options
      )

      // THEN: the rows moved with the rename into the derived database table
      const order = await executeQuery(`SELECT reference, amount FROM report_requests LIMIT 1`)
      expect(order.reference).toBe('ORD-1042')
      expect(Number(order.amount)).toBe(180)
      expect(await rowCount(executeQuery, 'report_requests')).toBe(1)

      // THEN: the old table is gone — it was renamed, not copied
      expect(await tableExists(executeQuery, 'postgres', 'orders')).toBe(false)
    }
  )

  test(
    'MIGRATION-TABLE-NAME-002: should rename a populated hyphenated table back to a plain name under a stable id (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated `open-orders` table (stored as `open_orders`) with a stable id
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              id: 1,
              name: 'open-orders',
              fields: ordersFields,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        options
      )
      await executeQuery(`INSERT INTO open_orders (reference, amount) VALUES ('ORD-1042', 180)`)

      // WHEN: the author renames it to `orders` under the same id and reboots
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: ordersFields,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        options
      )

      // THEN: the rows moved with the rename
      const order = await executeQuery(`SELECT reference, amount FROM orders LIMIT 1`)
      expect(order.reference).toBe('ORD-1042')
      expect(Number(order.amount)).toBe(180)

      // THEN: the old database table is gone
      expect(await tableExists(executeQuery, 'sqlite', 'open_orders')).toBe(false)
    }
  )

  test(
    'MIGRATION-TABLE-NAME-003: should rename a table whose old and new names both contain spaces (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated `Open Orders` table (stored as `open_orders`) with a stable id
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              id: 1,
              name: 'Open Orders',
              fields: ordersFields,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        options
      )
      await executeQuery(`INSERT INTO open_orders (reference, amount) VALUES ('ORD-1042', 180)`)

      // WHEN: the author renames it to `Report Requests` under the same id and reboots
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              id: 1,
              name: 'Report Requests',
              fields: ordersFields,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        options
      )

      // THEN: the rows are in the table derived from the new name
      const order = await executeQuery(`SELECT reference FROM report_requests LIMIT 1`)
      expect(order.reference).toBe('ORD-1042')
      expect(await tableExists(executeQuery, 'postgres', 'open_orders')).toBe(false)
    }
  )

  test(
    'MIGRATION-TABLE-NAME-004: should never let a legal table name turn a rename into a column drop on another table (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated `orders` table beside a table whose legal name is a
      // run of SQL words ending in a comment
      const options = { databaseEngine: 'postgres' as const }
      const orders = { id: 2, name: 'orders', fields: ordersFields }
      await startServerWithSchema({ name: 'ops-app', tables: [craftedTable, orders] }, options)
      await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)

      // WHEN: that second table is renamed to `notes` under its stable id
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              ...craftedTable,
              name: 'notes',
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            orders,
          ],
        },
        options
      )

      // THEN: `orders` keeps every value it held — no statement reached it
      const order = await executeQuery(`SELECT reference, amount FROM orders LIMIT 1`)
      expect(order.reference).toBe('ORD-1042')
      expect(Number(order.amount)).toBe(180)

      // THEN: the rename moved only the table that was renamed
      expect(await tableExists(executeQuery, 'postgres', 'notes')).toBe(true)
      expect(await tableExists(executeQuery, 'postgres', 'orders_drop_column_amount')).toBe(false)
    }
  )

  test(
    'MIGRATION-TABLE-NAME-005: should never let a legal table name turn a rename into a column drop on another table (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same two tables on the default engine
      const options = { databaseEngine: 'sqlite' as const }
      const orders = { id: 2, name: 'orders', fields: ordersFields }
      await startServerWithSchema({ name: 'ops-app', tables: [craftedTable, orders] }, options)
      await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)

      // WHEN: that second table is renamed to `notes` under its stable id
      await startServerWithSchema(
        {
          name: 'ops-app',
          tables: [
            {
              ...craftedTable,
              name: 'notes',
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            orders,
          ],
        },
        options
      )

      // THEN: `orders` keeps every value it held
      const order = await executeQuery(`SELECT reference, amount FROM orders LIMIT 1`)
      expect(order.reference).toBe('ORD-1042')
      expect(Number(order.amount)).toBe(180)

      // THEN: the rename moved only the table that was renamed
      expect(await tableExists(executeQuery, 'sqlite', 'notes')).toBe(true)
      expect(await tableExists(executeQuery, 'sqlite', 'orders_drop_column_amount')).toBe(false)
    }
  )

  test(
    'MIGRATION-TABLE-NAME-006: should link a hyphenated table to a hyphenated parent with an enforced foreign key (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `report-requests` belongs to `client-accounts` through a relationship
      const options = { databaseEngine: 'postgres' as const }

      // WHEN: the app boots for the first time
      await startServerWithSchema(
        { name: 'ops-app', tables: [clientAccountsTable, reportRequestsTable] },
        options
      )

      // THEN: a request resolves to its client through the derived tables
      await executeQuery([
        `INSERT INTO client_accounts (company) VALUES ('Acme Logistics')`,
        `INSERT INTO report_requests (topic, client) VALUES ('Q3 board pack', 1)`,
      ])
      const joined = await executeQuery(
        `SELECT report_requests.topic as topic, client_accounts.company as company FROM report_requests JOIN client_accounts ON report_requests.client = client_accounts.id LIMIT 1`
      )
      expect(joined.topic).toBe('Q3 board pack')
      expect(joined.company).toBe('Acme Logistics')

      // THEN: the foreign key is enforced — a request cannot point at a missing client
      await expect(async () => {
        await executeQuery(`INSERT INTO report_requests (topic, client) VALUES ('Orphan', 9999)`)
      }).rejects.toThrow(/violates foreign key/i)
    }
  )

  test(
    'MIGRATION-TABLE-NAME-007: should link a hyphenated table to a hyphenated parent (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same two linked tables on the default engine
      const options = { databaseEngine: 'sqlite' as const }

      // WHEN: the app boots for the first time
      await startServerWithSchema(
        { name: 'ops-app', tables: [clientAccountsTable, reportRequestsTable] },
        options
      )

      // THEN: both derived tables exist and a request resolves to its client
      await executeQuery([
        `INSERT INTO client_accounts (company) VALUES ('Acme Logistics')`,
        `INSERT INTO report_requests (topic, client) VALUES ('Q3 board pack', 1)`,
      ])
      const joined = await executeQuery(
        `SELECT report_requests.topic as topic, client_accounts.company as company FROM report_requests JOIN client_accounts ON report_requests.client = client_accounts.id LIMIT 1`
      )
      expect(joined.topic).toBe('Q3 board pack')
      expect(joined.company).toBe('Acme Logistics')
    }
  )

  test(
    'MIGRATION-TABLE-NAME-008: should build a saved view on a hyphenated table (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `report-requests` declares an `open_requests` view filtering on status
      const options = { databaseEngine: 'postgres' as const }

      // WHEN: the app boots for the first time
      await startServerWithSchema(
        { name: 'ops-app', tables: [reportRequestsWithViewTable] },
        options
      )

      // THEN: the view reads the derived table and keeps only the open requests
      await executeQuery([
        `INSERT INTO report_requests (topic, status) VALUES ('Q3 board pack', 'open')`,
        `INSERT INTO report_requests (topic, status) VALUES ('Q2 audit', 'closed')`,
      ])
      expect(await rowCount(executeQuery, 'open_requests')).toBe(1)
      const open = await executeQuery(`SELECT topic FROM open_requests LIMIT 1`)
      expect(open.topic).toBe('Q3 board pack')
    }
  )

  test(
    'MIGRATION-TABLE-NAME-009: should build a saved view on a hyphenated table (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same table and view on the default engine
      const options = { databaseEngine: 'sqlite' as const }

      // WHEN: the app boots for the first time
      await startServerWithSchema(
        { name: 'ops-app', tables: [reportRequestsWithViewTable] },
        options
      )

      // THEN: the view keeps only the open requests
      await executeQuery([
        `INSERT INTO report_requests (topic, status) VALUES ('Q3 board pack', 'open')`,
        `INSERT INTO report_requests (topic, status) VALUES ('Q2 audit', 'closed')`,
      ])
      expect(await rowCount(executeQuery, 'open_requests')).toBe(1)
      const open = await executeQuery(`SELECT topic FROM open_requests LIMIT 1`)
      expect(open.topic).toBe('Q3 board pack')
    }
  )

  test(
    'MIGRATION-TABLE-NAME-010: should compute lookups onto hyphenated, spaced and comment-ending tables (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `orders` looks up `client-accounts`, `Open Tasks` and `Notes --`
      const options = { databaseEngine: 'postgres' as const }

      // WHEN: the app boots for the first time
      await startServerWithSchema({ name: 'ops-app', tables: computedOverNamedTables }, options)

      // THEN: every lookup reads its linked row — none was cut short by the name
      const order = await readComputedOverNamedTables(executeQuery)
      expect(order.account_company).toBe('Acme Logistics')
      expect(order.task_title).toBe('Write the brief')
      expect(order.note_label).toBe('Call before noon')
    }
  )

  test(
    'MIGRATION-TABLE-NAME-011: should compute lookups onto hyphenated, spaced and comment-ending tables (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same tables on the default engine
      const options = { databaseEngine: 'sqlite' as const }

      // WHEN: the app boots for the first time
      await startServerWithSchema({ name: 'ops-app', tables: computedOverNamedTables }, options)

      // THEN: every lookup reads its linked row
      const order = await readComputedOverNamedTables(executeQuery)
      expect(order.account_company).toBe('Acme Logistics')
      expect(order.task_title).toBe('Write the brief')
      expect(order.note_label).toBe('Call before noon')
    }
  )

  test(
    'MIGRATION-TABLE-NAME-012: should compute a rollup and a count onto a spaced table, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        // GIVEN: `plans overview` sums and counts the `Open Tasks` of each plan
        // WHEN: the app boots and a plan gets two tasks
        await startServerWithSchema(
          { name: 'ops-app', tables: computedOverNamedTables },
          { databaseEngine }
        )
        await executeQuery([
          `INSERT INTO plans_overview (id, name) VALUES (1, 'Autumn launch')`,
          `INSERT INTO open_tasks (id, title, hours, plan) VALUES (1, 'Write the brief', 4, 1), (2, 'Review the brief', 2, 1)`,
        ])

        // THEN: the rollup and the count read both tasks
        const plan = await executeQuery(
          `SELECT total_hours, task_count FROM plans_overview WHERE id = 1`
        )
        expect(Number(plan.total_hours), databaseEngine).toBe(6)
        expect(Number(plan.task_count), databaseEngine).toBe(2)
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  //
  // Postgres steps run first, then SQLite steps, each engine on its own
  // database. Every step drops what the previous one left, because a boot
  // never drops a populated table the config stopped declaring.
  // ============================================================================

  test(
    'MIGRATION-SCHEMA-EVOLUTION-TABLE-NAMES-REGRESSION: developer names tables the way the business reads them and keeps evolving the app',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      const postgres = { databaseEngine: 'postgres' as const }
      const sqlite = { databaseEngine: 'sqlite' as const }

      await test.step('MIGRATION-TABLE-NAME-001: a populated table renamed to a hyphenated name keeps its rows (postgres)', async () => {
        await startServerWithSchema(
          {
            name: 'ops-app',
            tables: [
              {
                id: 1,
                name: 'orders',
                fields: ordersFields,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          postgres
        )
        await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)
        await startServerWithSchema(
          {
            name: 'ops-app',
            tables: [
              {
                id: 1,
                name: 'report-requests',
                fields: ordersFields,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          postgres
        )
        const order = await executeQuery(`SELECT reference, amount FROM report_requests LIMIT 1`)
        expect(order.reference).toBe('ORD-1042')
        expect(Number(order.amount)).toBe(180)
        expect(await tableExists(executeQuery, 'postgres', 'orders')).toBe(false)
      })

      await test.step('MIGRATION-TABLE-NAME-003: a table renamed between two names with spaces keeps its rows (postgres)', async () => {
        await executeQuery(`DROP TABLE IF EXISTS report_requests CASCADE`)
        await startServerWithSchema(
          {
            name: 'ops-app',
            tables: [
              {
                id: 1,
                name: 'Open Orders',
                fields: ordersFields,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          postgres
        )
        await executeQuery(`INSERT INTO open_orders (reference, amount) VALUES ('ORD-1042', 180)`)
        await startServerWithSchema(
          {
            name: 'ops-app',
            tables: [
              {
                id: 1,
                name: 'Report Requests',
                fields: ordersFields,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          postgres
        )
        const order = await executeQuery(`SELECT reference FROM report_requests LIMIT 1`)
        expect(order.reference).toBe('ORD-1042')
        expect(await tableExists(executeQuery, 'postgres', 'open_orders')).toBe(false)
      })

      await test.step('MIGRATION-TABLE-NAME-004: a legal table name cannot turn a rename into a column drop (postgres)', async () => {
        await executeQuery(`DROP TABLE IF EXISTS report_requests CASCADE`)
        const orders = { id: 2, name: 'orders', fields: ordersFields }
        await startServerWithSchema({ name: 'ops-app', tables: [craftedTable, orders] }, postgres)
        await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)
        await startServerWithSchema(
          {
            name: 'ops-app',
            tables: [
              {
                ...craftedTable,
                name: 'notes',
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              orders,
            ],
          },
          postgres
        )
        const order = await executeQuery(`SELECT reference, amount FROM orders LIMIT 1`)
        expect(Number(order.amount)).toBe(180)
        expect(await tableExists(executeQuery, 'postgres', 'notes')).toBe(true)
      })

      await test.step('MIGRATION-TABLE-NAME-006: a hyphenated child links to a hyphenated parent with an enforced foreign key (postgres)', async () => {
        await executeQuery([
          `DROP TABLE IF EXISTS notes CASCADE`,
          `DROP TABLE IF EXISTS orders CASCADE`,
        ])
        await startServerWithSchema(
          { name: 'ops-app', tables: [clientAccountsTable, reportRequestsTable] },
          postgres
        )
        await executeQuery([
          `INSERT INTO client_accounts (company) VALUES ('Acme Logistics')`,
          `INSERT INTO report_requests (topic, client) VALUES ('Q3 board pack', 1)`,
        ])
        const joined = await executeQuery(
          `SELECT client_accounts.company as company FROM report_requests JOIN client_accounts ON report_requests.client = client_accounts.id LIMIT 1`
        )
        expect(joined.company).toBe('Acme Logistics')
        await expect(async () => {
          await executeQuery(`INSERT INTO report_requests (topic, client) VALUES ('Orphan', 9999)`)
        }).rejects.toThrow(/violates foreign key/i)
      })

      await test.step('MIGRATION-TABLE-NAME-008: a saved view on a hyphenated table filters its rows (postgres)', async () => {
        await executeQuery([
          `DROP TABLE IF EXISTS report_requests CASCADE`,
          `DROP TABLE IF EXISTS client_accounts CASCADE`,
        ])
        await startServerWithSchema(
          { name: 'ops-app', tables: [reportRequestsWithViewTable] },
          postgres
        )
        await executeQuery([
          `INSERT INTO report_requests (topic, status) VALUES ('Q3 board pack', 'open')`,
          `INSERT INTO report_requests (topic, status) VALUES ('Q2 audit', 'closed')`,
        ])
        expect(await rowCount(executeQuery, 'open_requests')).toBe(1)
      })

      await test.step('MIGRATION-TABLE-NAME-010: lookups, a rollup and a count onto hyphenated, spaced and comment-ending tables compute (postgres)', async () => {
        await executeQuery([`DROP TABLE IF EXISTS report_requests CASCADE`])
        await startServerWithSchema({ name: 'ops-app', tables: computedOverNamedTables }, postgres)
        const order = await readComputedOverNamedTables(executeQuery)
        expect(order.account_company).toBe('Acme Logistics')
        expect(order.note_label).toBe('Call before noon')
        const plan = await executeQuery(
          `SELECT total_hours, task_count FROM plans_overview WHERE id = 1`
        )
        expect(Number(plan.total_hours)).toBe(6)
        expect(Number(plan.task_count)).toBe(2)
      })

      await test.step('MIGRATION-TABLE-NAME-002: a populated hyphenated table renamed to a plain name keeps its rows (sqlite)', async () => {
        await startServerWithSchema(
          {
            name: 'ops-app',
            tables: [
              {
                id: 1,
                name: 'open-orders',
                fields: ordersFields,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          sqlite
        )
        await executeQuery(`INSERT INTO open_orders (reference, amount) VALUES ('ORD-1042', 180)`)
        await startServerWithSchema(
          {
            name: 'ops-app',
            tables: [
              {
                id: 1,
                name: 'orders',
                fields: ordersFields,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          sqlite
        )
        const order = await executeQuery(`SELECT reference FROM orders LIMIT 1`)
        expect(order.reference).toBe('ORD-1042')
        expect(await tableExists(executeQuery, 'sqlite', 'open_orders')).toBe(false)
      })

      await test.step('MIGRATION-TABLE-NAME-005: a legal table name cannot turn a rename into a column drop (sqlite)', async () => {
        await executeQuery(`DROP TABLE IF EXISTS orders`)
        const orders = {
          id: 2,
          name: 'orders',
          fields: ordersFields,
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
        }
        await startServerWithSchema({ name: 'ops-app', tables: [craftedTable, orders] }, sqlite)
        await executeQuery(`INSERT INTO orders (reference, amount) VALUES ('ORD-1042', 180)`)
        await startServerWithSchema(
          {
            name: 'ops-app',
            tables: [
              {
                ...craftedTable,
                name: 'notes',
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              orders,
            ],
          },
          sqlite
        )
        const order = await executeQuery(`SELECT amount FROM orders LIMIT 1`)
        expect(Number(order.amount)).toBe(180)
      })

      await test.step('MIGRATION-TABLE-NAME-007: a hyphenated child links to a hyphenated parent (sqlite)', async () => {
        await executeQuery([`DROP TABLE IF EXISTS notes`, `DROP TABLE IF EXISTS orders`])
        await startServerWithSchema(
          { name: 'ops-app', tables: [clientAccountsTable, reportRequestsTable] },
          sqlite
        )
        await executeQuery([
          `INSERT INTO client_accounts (company) VALUES ('Acme Logistics')`,
          `INSERT INTO report_requests (topic, client) VALUES ('Q3 board pack', 1)`,
        ])
        const joined = await executeQuery(
          `SELECT client_accounts.company as company FROM report_requests JOIN client_accounts ON report_requests.client = client_accounts.id LIMIT 1`
        )
        expect(joined.company).toBe('Acme Logistics')
      })

      await test.step('MIGRATION-TABLE-NAME-009: a saved view on a hyphenated table filters its rows (sqlite)', async () => {
        await executeQuery([
          `DROP TABLE IF EXISTS report_requests`,
          `DROP TABLE IF EXISTS client_accounts`,
        ])
        await startServerWithSchema(
          { name: 'ops-app', tables: [reportRequestsWithViewTable] },
          sqlite
        )
        await executeQuery([
          `INSERT INTO report_requests (topic, status) VALUES ('Q3 board pack', 'open')`,
          `INSERT INTO report_requests (topic, status) VALUES ('Q2 audit', 'closed')`,
        ])
        expect(await rowCount(executeQuery, 'open_requests')).toBe(1)
      })

      await test.step('MIGRATION-TABLE-NAME-011: lookups onto hyphenated, spaced and comment-ending tables compute (sqlite)', async () => {
        await executeQuery([
          `DROP VIEW IF EXISTS open_requests`,
          `DROP TABLE IF EXISTS report_requests`,
        ])
        await startServerWithSchema({ name: 'ops-app', tables: computedOverNamedTables }, sqlite)
        const order = await readComputedOverNamedTables(executeQuery)
        expect(order.task_title).toBe('Write the brief')
        expect(order.note_label).toBe('Call before noon')
      })

      await test.step('MIGRATION-TABLE-NAME-012: a rollup and a count onto a spaced table compute (sqlite)', async () => {
        const plan = await executeQuery(
          `SELECT total_hours, task_count FROM plans_overview WHERE id = 1`
        )
        expect(Number(plan.total_hours)).toBe(6)
        expect(Number(plan.task_count)).toBe(2)
      })
    }
  )
})
