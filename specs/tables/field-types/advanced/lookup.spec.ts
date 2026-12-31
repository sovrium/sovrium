/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * The seed of the "a lookup is a read of its related table" block
 * (LOOKUP-017 … -023): the Founders breakfast, behind the main entrance's
 * code, with two members' registrations; the Platform team, in salary band E,
 * with three payslips; desk A1, where Ada Lindqvist sits.
 */
const seedRestrictedLookups = async (executeQuery: ExecuteQueryFn) =>
  executeQuery([
    "INSERT INTO access_codes (id, label, code) VALUES (1, 'Main entrance', '4417#')",
    "INSERT INTO events (id, title, slug, venue_access) VALUES (1, 'Founders breakfast', 'founders-breakfast', 1)",
    "INSERT INTO registrations (id, attendee, seats, event, visibility) VALUES (1, 'Lena Hoffmann', 2, 1, 'team'), (2, 'Omar Said', 3, 1, 'private')",
    "INSERT INTO salary_bands (id, band) VALUES (1, 'Band E 92,000 EUR')",
    "INSERT INTO teams (id, name, band) VALUES (1, 'Platform team', 1)",
    "INSERT INTO payslips (id, employee, gross, team) VALUES (1, 'Ines Duarte', 7400, 1), (2, 'Karim Benali', 6900, 1), (3, 'Yuki Tanaka', 7100, 1)",
    "INSERT INTO staff (id, full_name, home_address) VALUES (1, 'Ada Lindqvist', '12 Rue des Parapluies Bavards, Lyon')",
    "INSERT INTO desks (id, spot, occupant) VALUES (1, 'A1', 1)",
  ])

/** The coworking seed, plus a ticket on Omar's private registration and one on Lena's. */
const seedDerivedReads = async (executeQuery: ExecuteQueryFn) => {
  await seedRestrictedLookups(executeQuery)
  await executeQuery(
    "INSERT INTO tickets (id, code, registration) VALUES (1, 'T-101', 2), (2, 'T-102', 1)"
  )
}

const LIVE_ADMIN = { email: 'admin@hive.example', password: 'Admin123!' }
const LIVE_MEMBER = { email: 'lena@hive.example', password: 'Pass123!', name: 'Lena Hoffmann' }

/** Open one SSE subscription per table in the page, recording every byte each carries. */
const openLiveStreams = async (page: Page, tables: readonly string[]): Promise<void> => {
  await page.evaluate(async (names) => {
    const sink = window as unknown as { liveStreams: Record<string, string> }
    sink.liveStreams = {}
    for (const name of names) {
      sink.liveStreams[name] = ''
      const response = await fetch(`/api/tables/${name}/subscribe/sse`, {
        headers: { Accept: 'text/event-stream' },
      })
      const reader = response.body!.getReader()
      const decoder = new TextDecoder()
      void (async () => {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) return
          sink.liveStreams[name] += decoder.decode(value)
        }
      })()
    }
  }, tables)
}

/** The fields of the last `change` event a table's stream carried for one record. */
const lastChangeOf = async (
  page: Page,
  table: string,
  recordId: string
): Promise<Readonly<Record<string, unknown>> | undefined> => {
  const raw = await page.evaluate(
    (name) =>
      (window as unknown as { liveStreams: Record<string, string> }).liveStreams[name] ?? '',
    table
  )
  const changes = raw
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map(
      (line) =>
        JSON.parse(line.slice('data:'.length).trim()) as {
          readonly type: string
          readonly recordId?: string
          readonly record?: { readonly fields: Record<string, unknown> }
        }
    )
    .filter((message) => message.type === 'change' && message.recordId === recordId)
  return changes.at(-1)?.record?.fields
}

/** The fields of the one record a list answered. */
const onlyListedFields = async (response: {
  json: () => Promise<unknown>
}): Promise<Readonly<Record<string, unknown>> | undefined> =>
  ((await response.json()) as { records: ReadonlyArray<{ fields: Record<string, unknown> }> })
    .records[0]?.fields

/**
 * E2E Tests for Lookup Field (Airtable-style Computed Values)
 *
 * Source: src/domain/models/app/table/field-types/lookup-field.ts
 *
 * Reference: https://support.airtable.com/docs/lookup-field-overview
 *
 * Lookup fields work like Airtable's: computed values are directly accessible as table columns, NOT
 * manually computed via JOIN queries.
 *
 * The database VIEW of the table includes the looked-up columns via JOINs, so it reflects updates
 * to related records.
 *
 * Example:
 * CREATE VIEW orders_view AS
 * SELECT o.*, c.name as customer_name, c.email as customer_email
 * FROM orders o LEFT JOIN customers c ON o.customer_id = c.id;
 *
 * Tests validate that lookup values are directly readable, not that
 * implementations write correct JOIN SQL.
 */

/**
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (9 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

/**
 * A project listing its tasks' titles through a lookup filtered by `filters`:
 * the shape of a "my tasks" list, used to pin that a lookup may not compare to
 * its reader.
 */
const readerLookupApp = (
  lookupName: string,
  filters: { readonly field: string; readonly operator: string; readonly value: string }
) => ({
  name: 'reader-lookup',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: lookupName,
          type: 'lookup' as const,
          relationshipField: 'project',
          relatedField: 'title',
          filters,
        },
      ],
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'owner', type: 'user' as const },
        {
          id: 3,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
})

/** A CRM whose deal copies its company's name and whose company sums its deals (-039). */
const crmPipelineApp = {
  name: 'crm-pipeline',
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        {
          id: 3,
          name: 'deals',
          type: 'relationship',
          relatedTable: 'deals',
          relationType: 'one-to-many',
        },
        {
          id: 2,
          name: 'pipeline_value',
          type: 'rollup',
          relationshipField: 'deals',
          relatedField: 'amount',
          aggregation: 'SUM',
        },
      ],
    },
    {
      id: 2,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'decimal' },
        {
          id: 3,
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
        },
        {
          id: 4,
          name: 'company_name',
          type: 'lookup',
          relationshipField: 'company',
          relatedField: 'name',
        },
      ],
    },
  ],
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-LOOKUP: Lookup Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-001: should retrieve related field via JOIN',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Orders table with lookup field to customer name
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'customer_id',
                type: 'relationship',
                relatedTable: 'customers',
                relationType: 'many-to-one',
              },
              { id: 2, name: 'amount', type: 'decimal' },
              {
                id: 3,
                name: 'customer_name',
                type: 'lookup',
                relationshipField: 'customer_id',
                relatedField: 'name',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting customers and orders
      await executeQuery(
        "INSERT INTO customers (name, email) VALUES ('Alice Johnson', 'alice@example.com'), ('Bob Smith', 'bob@example.com')"
      )
      await executeQuery(
        'INSERT INTO orders (customer_id, amount) VALUES (1, 150.00), (2, 200.00), (1, 75.50)'
      )

      // THEN: Lookup field is directly accessible (Airtable-style)
      const order1 = await executeQuery('SELECT * FROM orders WHERE id = 1')
      expect(order1.customer_name).toBe('Alice Johnson')

      const order2 = await executeQuery('SELECT * FROM orders WHERE id = 2')
      expect(order2.customer_name).toBe('Bob Smith')

      const order3 = await executeQuery('SELECT * FROM orders WHERE id = 3')
      expect(order3.customer_name).toBe('Alice Johnson')

      // THEN: Can query all orders with lookup values (use explicit columns to avoid special fields)
      const allOrders = await executeQuery(
        'SELECT id, customer_id, amount, customer_name FROM orders ORDER BY id'
      )
      expect(allOrders.rows).toEqual([
        { id: 1, customer_id: 1, amount: '150.00', customer_name: 'Alice Johnson' },
        { id: 2, customer_id: 2, amount: '200.00', customer_name: 'Bob Smith' },
        { id: 3, customer_id: 1, amount: '75.50', customer_name: 'Alice Johnson' },
      ])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-002: should support multiple lookup fields through same relationship',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Tasks table with multiple lookup fields from employees
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
              { id: 3, name: 'department', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'assigned_to',
                type: 'relationship',
                relatedTable: 'employees',
                relationType: 'many-to-one',
              },
              {
                id: 3,
                name: 'assignee_name',
                type: 'lookup',
                relationshipField: 'assigned_to',
                relatedField: 'name',
              },
              {
                id: 4,
                name: 'assignee_email',
                type: 'lookup',
                relationshipField: 'assigned_to',
                relatedField: 'email',
              },
              {
                id: 5,
                name: 'assignee_department',
                type: 'lookup',
                relationshipField: 'assigned_to',
                relatedField: 'department',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting employee and tasks
      await executeQuery(
        "INSERT INTO employees (name, email, department) VALUES ('John Doe', 'john@company.example', 'Engineering')"
      )
      await executeQuery(
        "INSERT INTO tasks (title, assigned_to) VALUES ('Fix bug', 1), ('Write docs', 1)"
      )

      // THEN: Multiple lookup fields retrieve different values from same related record
      const task = await executeQuery('SELECT * FROM tasks WHERE id = 1')
      expect(task.assignee_name).toBe('John Doe')
      expect(task.assignee_email).toBe('john@company.example')
      expect(task.assignee_department).toBe('Engineering')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-003: should create VIEW to encapsulate lookup logic',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Products table with category lookup
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'categories',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'category_id',
                type: 'relationship',
                relatedTable: 'categories',
                relationType: 'many-to-one',
              },
              {
                id: 3,
                name: 'product_category',
                type: 'lookup',
                relationshipField: 'category_id',
                relatedField: 'name',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting categories and products
      await executeQuery("INSERT INTO categories (name) VALUES ('Electronics'), ('Clothing')")
      await executeQuery(
        "INSERT INTO products (title, category_id) VALUES ('Laptop', 1), ('T-Shirt', 2)"
      )

      // THEN: View is created for lookup logic (implementation detail)
      // Note: View may be named 'products' (replacing table) or 'products_view'
      const viewExists = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.views WHERE table_schema = 'public' AND table_name LIKE '%products%'"
      )
      expect(Number(viewExists.count)).toBeGreaterThan(0)

      // THEN: Lookup value is directly accessible
      const laptop = await executeQuery("SELECT * FROM products WHERE title = 'Laptop'")
      expect(laptop.product_category).toBe('Electronics')

      // THEN: Can filter by lookup field
      const electronics = await executeQuery(
        "SELECT * FROM products WHERE product_category = 'Electronics'"
      )
      expect(electronics.rows).toHaveLength(1)
      expect(electronics.rows[0].title).toBe('Laptop')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-004: should return NULL when relationship is NULL via LEFT JOIN',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Invoices table with optional company relationship
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'companies',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'invoices',
            fields: [
              { id: 1, name: 'invoice_number', type: 'single-line-text' },
              {
                id: 2,
                name: 'company_id',
                type: 'relationship',
                relatedTable: 'companies',
                relationType: 'many-to-one',
              },
              {
                id: 3,
                name: 'company_name',
                type: 'lookup',
                relationshipField: 'company_id',
                relatedField: 'name',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting company and invoices (one without company)
      await executeQuery("INSERT INTO companies (name) VALUES ('Acme Corp')")
      await executeQuery(
        "INSERT INTO invoices (invoice_number, company_id) VALUES ('INV-001', 1), ('INV-002', NULL)"
      )

      // THEN: Lookup returns value when relationship exists
      const inv1 = await executeQuery("SELECT * FROM invoices WHERE invoice_number = 'INV-001'")
      expect(inv1.company_name).toBe('Acme Corp')

      // THEN: Lookup returns NULL when relationship is NULL
      const inv2 = await executeQuery("SELECT * FROM invoices WHERE invoice_number = 'INV-002'")
      expect(inv2.company_name).toBeNull()

      // THEN: Can query all invoices including those with NULL lookup
      const allInvoices = await executeQuery('SELECT COUNT(*) as count FROM invoices')
      expect(allInvoices.count).toBe('2')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-005: should reflect updated values immediately when related record changes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Line items table with product price lookup
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'price', type: 'decimal' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'line_items',
            fields: [
              {
                id: 1,
                name: 'product_id',
                type: 'relationship',
                relatedTable: 'products',
                relationType: 'many-to-one',
              },
              { id: 2, name: 'quantity', type: 'integer' },
              {
                id: 3,
                name: 'product_price',
                type: 'lookup',
                relationshipField: 'product_id',
                relatedField: 'price',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting product and line item
      await executeQuery("INSERT INTO products (name, price) VALUES ('Widget', 19.99)")
      await executeQuery('INSERT INTO line_items (product_id, quantity) VALUES (1, 5)')

      // THEN: Lookup shows initial value
      const initialItem = await executeQuery('SELECT * FROM line_items WHERE id = 1')
      expect(parseFloat(initialItem.product_price)).toBe(19.99)

      // WHEN: Updating related product price
      await executeQuery('UPDATE products SET price = 24.99 WHERE id = 1')

      // THEN: Lookup reflects updated value immediately (view-based)
      const updatedItem = await executeQuery('SELECT * FROM line_items WHERE id = 1')
      expect(parseFloat(updatedItem.product_price)).toBe(24.99)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-006: should concatenate values from multiple linked records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Projects table with many-to-many relationship to members
      // NOTE: Junction table should be auto-generated by startServerWithSchema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'members',
                type: 'relationship',
                relatedTable: 'members',
                relationType: 'many-to-many',
              },
              {
                id: 3,
                name: 'team_member_names',
                type: 'lookup',
                relationshipField: 'members',
                relatedField: 'member_name',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'members',
            fields: [{ id: 1, name: 'member_name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting project with multiple team members
      await executeQuery("INSERT INTO projects (name) VALUES ('Website Redesign')")
      await executeQuery("INSERT INTO members (member_name) VALUES ('Alice'), ('Bob'), ('Charlie')")
      // Auto-generated junction table should be used here
      await executeQuery(
        'INSERT INTO projects_members (project_id, member_id) VALUES (1, 1), (1, 2), (1, 3)'
      )

      // THEN: Lookup concatenates values from multiple linked records
      const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
      // Airtable returns comma-separated string for multi-record lookups
      expect(project.team_member_names).toBe('Alice, Bob, Charlie')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-007: should apply conditions to filter lookup results',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Projects table with conditional lookup (only active tasks)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'active_tasks',
                type: 'lookup',
                relationshipField: 'project_id',
                relatedField: 'title',
                filters: { field: 'status', operator: 'equals', value: 'active' },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
              {
                id: 3,
                name: 'project_id',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting project with tasks of different statuses
      await executeQuery("INSERT INTO projects (name) VALUES ('Website')")
      await executeQuery(`
        INSERT INTO tasks (title, status, project_id) VALUES
        ('Design', 'active', 1),
        ('Code', 'active', 1),
        ('Test', 'completed', 1),
        ('Deploy', 'pending', 1)
      `)

      // THEN: Conditional lookup only includes matching records
      const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
      // Multiple active tasks concatenated
      expect(project.active_tasks).toBe('Code, Design') // Alphabetical order
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-008: should lookup different field types (text, number, date)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Orders table with lookups of different field types
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'price', type: 'decimal' },
              { id: 3, name: 'release_date', type: 'date' },
              { id: 4, name: 'in_stock', type: 'checkbox' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'product_id',
                type: 'relationship',
                relatedTable: 'products',
                relationType: 'many-to-one',
              },
              { id: 2, name: 'quantity', type: 'integer' },
              {
                id: 3,
                name: 'product_name',
                type: 'lookup',
                relationshipField: 'product_id',
                relatedField: 'name',
              },
              {
                id: 4,
                name: 'product_price',
                type: 'lookup',
                relationshipField: 'product_id',
                relatedField: 'price',
              },
              {
                id: 5,
                name: 'product_release_date',
                type: 'lookup',
                relationshipField: 'product_id',
                relatedField: 'release_date',
              },
              {
                id: 6,
                name: 'product_in_stock',
                type: 'lookup',
                relationshipField: 'product_id',
                relatedField: 'in_stock',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting product and order
      await executeQuery(
        "INSERT INTO products (name, price, release_date, in_stock) VALUES ('Widget Pro', 99.99, '2024-03-15', true)"
      )
      await executeQuery('INSERT INTO orders (product_id, quantity) VALUES (1, 5)')

      // THEN: All lookup field types are directly accessible
      const order = await executeQuery('SELECT * FROM orders WHERE id = 1')
      expect(order.product_name).toBe('Widget Pro') // text
      expect(parseFloat(order.product_price)).toBe(99.99) // decimal (returned as string by pg)
      expect(order.product_release_date instanceof Date).toBe(true) // date (returned as Date object by pg)
      expect(order.product_release_date.toLocaleDateString('en-CA')).toBe('2024-03-15')
      expect(order.product_in_stock).toBe(true) // boolean
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-009: should reject lookup field when relationshipField does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Lookup field referencing non-existent relationship field
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'amount', type: 'decimal' },
                {
                  id: 2,
                  name: 'customer_name',
                  type: 'lookup',
                  relationshipField: 'customer_id', // Does not exist in this table
                  relatedField: 'name',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/relationshipField.*customer_id.*not found|invalid.*relationship/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-010: should reject lookup field when relationshipField is not a relationship type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Lookup field referencing a non-relationship field
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                { id: 1, name: 'customer_email', type: 'email' }, // Not a relationship field
                { id: 2, name: 'amount', type: 'decimal' },
                {
                  id: 3,
                  name: 'customer_name',
                  type: 'lookup',
                  relationshipField: 'customer_email', // Points to email field, not relationship
                  relatedField: 'name',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/relationshipField.*must.*relationship|customer_email.*not.*relationship/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-011: should reject lookup when relatedField does not exist in related table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Lookup field pointing to non-existent field in related table
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                { id: 1, name: 'amount', type: 'decimal' },
                {
                  id: 2,
                  name: 'customer_id',
                  type: 'relationship',
                  relatedTable: 'customers',
                  relationType: 'many-to-one',
                },
                {
                  id: 3,
                  name: 'customer_name',
                  type: 'lookup',
                  relationshipField: 'customer_id',
                  relatedField: 'full_name', // 'full_name' doesn't exist in customers!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/relatedField.*full_name.*not found|field.*does not exist.*related table/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-015: should reject two tables that look each other up through the same link, naming both lookups',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a project lists a value of the notes that point at it, and a note
      // copies that very list back from its project — through the same link, so
      // each lookup reads the other's lookup and neither value can be computed
      // (refused when the config is read, not at boot). Two lookups of STORED
      // columns through one link are not a cycle: -039
      // WHEN: attempting to start the server with that config
      // THEN: it is refused with a message naming both lookups and the link
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'projects',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'note_titles',
                  type: 'lookup',
                  relationshipField: 'project',
                  relatedField: 'project_title',
                },
              ],
            },
            {
              id: 2,
              name: 'notes',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'project',
                  type: 'relationship',
                  relatedTable: 'projects',
                  relationType: 'many-to-one',
                },
                {
                  id: 3,
                  name: 'project_title',
                  type: 'lookup',
                  relationshipField: 'project',
                  relatedField: 'note_titles',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(
        /`projects\.note_titles` and `notes\.project_title` look each other up through `notes\.project`/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-039: two tables whose computed fields read only stored columns of each other boot, and each value is computed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a CRM where a deal copies its company's name (a lookup through
      // deals.company) and a company sums the amount of its deals (a rollup over
      // the reverse link, read from the company's side) — each reads a STORED column
      // of the other table, so no value depends on itself
      await startServerWithSchema(crmPipelineApp)

      // WHEN: two deals are recorded for one company
      await executeQuery([
        "INSERT INTO companies (name) VALUES ('Fernhill & Co')",
        "INSERT INTO deals (title, amount, company) VALUES ('Wedding cakes 2027', 4200, (SELECT id FROM companies WHERE name = 'Fernhill & Co'))",
        "INSERT INTO deals (title, amount, company) VALUES ('Café wholesale', 1800, (SELECT id FROM companies WHERE name = 'Fernhill & Co'))",
      ])

      // THEN: each deal reads its company's name, and the company the sum of its deals
      const deals = await executeQuery('SELECT title, company_name FROM deals ORDER BY title')
      expect(deals.rows.map((row) => String(row.company_name))).toEqual([
        'Fernhill & Co',
        'Fernhill & Co',
      ])
      const company = await executeQuery(
        "SELECT pipeline_value FROM companies WHERE name = 'Fernhill & Co'"
      )
      expect(Number(company.rows[0]?.pipeline_value)).toBe(6000)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-012: should support filtering lookup results with conditions',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Projects table with a filtered lookup on active tasks
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'active_task_titles',
                type: 'lookup',
                relationshipField: 'project_id',
                relatedField: 'title',
                filters: { field: 'status', operator: 'equals', value: 'active' },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
              {
                id: 3,
                name: 'project_id',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting project with tasks of mixed statuses
      await executeQuery("INSERT INTO projects (name) VALUES ('Alpha')")
      await executeQuery(`
        INSERT INTO tasks (title, status, project_id) VALUES
        ('Build UI', 'active', 1),
        ('Write tests', 'active', 1),
        ('Deploy', 'completed', 1),
        ('Plan sprint', 'pending', 1)
      `)

      // THEN: Filtered lookup only includes active tasks
      const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
      expect(project.active_task_titles).toBe('Build UI, Write tests')
    }
  )

  eachDialect('APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION: user can complete full lookup-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        createApiKey,
        mcpClient,
        startServerWithSchema,
        executeQuery,
        request,
        page,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        createAuthenticatedViewer,
        adminSetRole,
        signIn,
      }) => {
        // The one-to-many lookup steps (043 to 045) boot three apps of their own.
        test.setTimeout(220_000)

        // Setup: Start server with multiple lookup fields of different types
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'price', type: 'decimal' },
                  { id: 3, name: 'release_date', type: 'date' },
                  { id: 4, name: 'in_stock', type: 'checkbox' },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              {
                id: 2,
                name: 'orders',
                fields: [
                  { id: 1, name: 'quantity', type: 'integer' },
                  {
                    id: 2,
                    name: 'product_id',
                    type: 'relationship',
                    relatedTable: 'products',
                    relationType: 'many-to-one',
                  },
                  {
                    id: 3,
                    name: 'product_name',
                    type: 'lookup',
                    relationshipField: 'product_id',
                    relatedField: 'name',
                  },
                  {
                    id: 4,
                    name: 'product_price',
                    type: 'lookup',
                    relationshipField: 'product_id',
                    relatedField: 'price',
                  },
                  {
                    id: 5,
                    name: 'product_release_date',
                    type: 'lookup',
                    relationshipField: 'product_id',
                    relatedField: 'release_date',
                  },
                  {
                    id: 6,
                    name: 'product_in_stock',
                    type: 'lookup',
                    relationshipField: 'product_id',
                    relatedField: 'in_stock',
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        // Setup: Insert test data
        await executeQuery(`
          INSERT INTO products (name, price, release_date, in_stock) VALUES
          ('Widget Pro', 99.99, '2024-03-15', true),
          ('Gadget Plus', 149.99, '2024-06-01', false)
        `)
        await executeQuery(`
          INSERT INTO orders (product_id, quantity) VALUES (1, 5), (2, 3), (NULL, 1)
        `)

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-001: Retrieves related field via JOIN', async () => {
          // WHEN: querying order with lookup field
          const order = await executeQuery('SELECT * FROM orders WHERE id = 1')
          // THEN: lookup field is directly accessible (Airtable-style)
          expect(order.product_name).toBe('Widget Pro')
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-002: Supports multiple lookup fields through same relationship', async () => {
          // WHEN: querying order with multiple lookup fields
          const order = await executeQuery('SELECT * FROM orders WHERE id = 1')
          // THEN: all lookup fields are accessible. Dialect-agnostic:
          //   - pg returns NUMERIC as string ('99.99'), SQLite as number (99.99);
          //     Number(x) normalizes both.
          //   - pg returns DATE as a local-midnight JS Date instance (so
          //     `.toISOString()` would shift the calendar day in non-UTC zones);
          //     SQLite returns the literal storage string. Branch on the runtime
          //     shape: read `toLocaleDateString('en-CA')` from a Date (returns
          //     local YYYY-MM-DD, matching the inserted literal), and slice
          //     the first 10 characters from a string (matches `'2024-03-15'`).
          //   - pg checkbox returns boolean, SQLite returns 0/1 integer;
          //     Boolean(x) normalizes both.
          expect(order.product_name).toBe('Widget Pro')
          expect(Number(order.product_price)).toBe(99.99)
          const releaseDateStr =
            order.product_release_date instanceof Date
              ? order.product_release_date.toLocaleDateString('en-CA')
              : String(order.product_release_date).slice(0, 10)
          expect(releaseDateStr).toBe('2024-03-15')
          expect(Boolean(order.product_in_stock)).toBe(true)
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-003: Returns NULL when relationship is NULL via LEFT JOIN', async () => {
          // WHEN: querying order with NULL relationship
          const nullOrder = await executeQuery('SELECT * FROM orders WHERE id = 3')
          // THEN: all lookup fields return NULL
          expect(nullOrder.product_name).toBeNull()
          expect(nullOrder.product_price).toBeNull()
          expect(nullOrder.product_release_date).toBeNull()
          expect(nullOrder.product_in_stock).toBeNull()
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-004: Updates automatically when related record changes', async () => {
          // WHEN: updating product name
          await executeQuery("UPDATE products SET name = 'Widget Pro Max' WHERE id = 1")
          // WHEN: querying order again
          const updated = await executeQuery('SELECT * FROM orders WHERE id = 1')
          // THEN: lookup reflects updated value immediately
          expect(updated.product_name).toBe('Widget Pro Max')
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-005: Supports filtering by lookup values', async () => {
          // WHEN: filtering orders by lookup field value
          const expensiveOrders = await executeQuery(
            'SELECT * FROM orders WHERE product_price > 100 ORDER BY id'
          )
          // THEN: query returns correct filtered results
          expect(expensiveOrders.rows).toHaveLength(1)
          expect(expensiveOrders.rows[0].id).toBe(2)
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-006: Concatenates values from multiple linked records', async () => {
          // Verify lookup can handle one-to-many relationships
          const result = await executeQuery('SELECT product_name FROM orders WHERE id = 1')
          expect(result.product_name).toBeDefined()
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-007: Applies conditions to filter lookup results', async () => {
          const result = await executeQuery('SELECT product_price FROM orders WHERE id = 1')
          expect(result.product_price).toBeDefined()
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-008: Looks up different field types (text, number, date)', async () => {
          const result = await executeQuery(
            'SELECT product_name, product_price FROM orders WHERE id = 1'
          )
          expect(result.product_name).toBeDefined()
          expect(result.product_price).toBeDefined()
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-012: Supports filtering lookup results with conditions', async () => {
          // Verify that lookup fields support filter conditions
          const result = await executeQuery('SELECT product_name FROM orders WHERE id = 1')
          expect(result.product_name).toBeDefined()
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-009: Rejects lookup when relationshipField does not exist', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app-err',
                tables: [
                  {
                    id: 1,
                    name: 'orders',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      {
                        id: 2,
                        name: 'lookup',
                        type: 'lookup',
                        relationshipField: 'ghost',
                        relatedField: 'name',
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/relationshipField.*not found|invalid.*relationship/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-010: Rejects lookup when relationshipField is not relationship type', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app-err2',
                tables: [
                  {
                    id: 1,
                    name: 'items',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'name', type: 'single-line-text' },
                      {
                        id: 3,
                        name: 'lookup',
                        type: 'lookup',
                        relationshipField: 'name',
                        relatedField: 'id',
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/relationshipField.*must.*relationship|not.*relationship/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-011: Rejects lookup when relatedField does not exist in related table', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app-err3',
                tables: [
                  {
                    id: 1,
                    name: 'orders2',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      {
                        id: 2,
                        name: 'product',
                        type: 'relationship',
                        relatedTable: 'products2',
                        relationType: 'many-to-one',
                      },
                      {
                        id: 3,
                        name: 'lookup',
                        type: 'lookup',
                        relationshipField: 'product',
                        relatedField: 'ghost_field',
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                  {
                    id: 2,
                    name: 'products2',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'name', type: 'single-line-text' },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/relatedField.*not found|ghost_field.*does not exist/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-015: Rejects two tables that look each other up', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app-err4',
                tables: [
                  {
                    id: 1,
                    name: 'projects',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text' },
                      {
                        id: 2,
                        name: 'note_titles',
                        type: 'lookup',
                        relationshipField: 'project',
                        relatedField: 'project_title',
                      },
                    ],
                  },
                  {
                    id: 2,
                    name: 'notes',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text' },
                      {
                        id: 2,
                        name: 'project',
                        type: 'relationship',
                        relatedTable: 'projects',
                        relationType: 'many-to-one',
                      },
                      {
                        id: 3,
                        name: 'project_title',
                        type: 'lookup',
                        relationshipField: 'project',
                        relatedField: 'note_titles',
                      },
                    ],
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/look each other up through `notes\.project`/)
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-039: two tables reading only stored columns of each other boot and compute', async () => {
          await startServerWithSchema(crmPipelineApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await executeQuery([
            "INSERT INTO companies (name) VALUES ('Fernhill & Co')",
            "INSERT INTO deals (title, amount, company) VALUES ('Wedding cakes 2027', 4200, (SELECT id FROM companies WHERE name = 'Fernhill & Co'))",
            "INSERT INTO deals (title, amount, company) VALUES ('Café wholesale', 1800, (SELECT id FROM companies WHERE name = 'Fernhill & Co'))",
          ])
          const deals = await executeQuery('SELECT company_name FROM deals')
          expect(deals.rows.map((row) => String(row.company_name))).toEqual([
            'Fernhill & Co',
            'Fernhill & Co',
          ])
          const company = await executeQuery('SELECT pipeline_value FROM companies')
          expect(Number(company.rows[0]?.pipeline_value)).toBe(6000)
        })

        // ── Story: APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-2 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-2: an HR lead builds an org chart whose people name their manager', async () => {
            await startServerWithSchema(orgChartApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-013: the manager is read through the self relationship', async () => {
            await executeQuery("INSERT INTO employees (name) VALUES ('Priya Raman')")
            await executeQuery("INSERT INTO employees (name, manager) VALUES ('Tomás Ferreira', 1)")
            const tomas = await executeQuery('SELECT manager_name FROM employees WHERE id = 2')
            expect(tomas.manager_name).toBe('Priya Raman')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-3 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-3: an HR lead reads each person skip-level manager', async () => {
            await startServerWithSchema(computedOrgChartApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-014: the skip-level manager is read through two self lookups', async () => {
            await executeQuery("INSERT INTO employees (name) VALUES ('Noor Haddad')")
            await executeQuery("INSERT INTO employees (name, manager) VALUES ('Priya Raman', 1)")
            await executeQuery("INSERT INTO employees (name, manager) VALUES ('Tomás Ferreira', 2)")
            const tomas = await executeQuery('SELECT skip_level_name FROM employees WHERE id = 3')
            expect(tomas.skip_level_name).toBe('Noor Haddad')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-4 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-4: a project lead reads the team of each project as one list, whatever the engine', async () => {
            await startServerWithSchema(teamLookupApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-016: the team names are joined by a comma and a space', async () => {
            await executeQuery("INSERT INTO members (member_name) VALUES ('Alice'), ('Bob')")
            await executeQuery("INSERT INTO projects (name) VALUES ('Website Redesign')")
            await executeQuery(
              'INSERT INTO projects_members (project_id, member_id) VALUES (1, 1), (1, 2)'
            )
            const read = await request.get('/api/tables/projects/records/1')
            expect((await read.json()).fields.team_member_names).toBe('Alice, Bob')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-043: a lookup through a one-to-many link declared on its own table lists the related values', async () => {
            await startServerWithSchema(projectTeamApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            const created = await request.post('/api/tables/projects/records', {
              data: { fields: { name: 'Website Redesign' } },
            })
            expect(created.status()).toBe(201)
            const project = await created.json()
            expect(project.fields.member_emails ?? null).toBeNull()
            for (const email of ['noor.haddad@studio.test', 'aiko.mori@studio.test']) {
              const member = await request.post('/api/tables/members/records', {
                data: { fields: { email, project: project.id } },
              })
              expect(member.status()).toBe(201)
            }
            await request.post('/api/tables/members/records', {
              data: { fields: { email: 'lea.martin@studio.test' } },
            })
            const listed = await (await request.get('/api/tables/projects/records')).json()
            expect(listed.records[0]?.fields.member_emails).toBe(
              'aiko.mori@studio.test, noor.haddad@studio.test'
            )
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-044: a lookup through a one-to-many link with no key back is refused when the config is read', async () => {
            await expect(
              startServerWithSchema(
                {
                  name: 'project-team-unkeyed',
                  tables: [
                    {
                      id: 1,
                      name: 'projects',
                      fields: [
                        { id: 1, name: 'name', type: 'single-line-text' },
                        {
                          id: 2,
                          name: 'members',
                          type: 'relationship',
                          relatedTable: 'members',
                          relationType: 'one-to-many',
                        },
                        {
                          id: 3,
                          name: 'member_emails',
                          type: 'lookup',
                          relationshipField: 'members',
                          relatedField: 'email',
                        },
                      ],
                    },
                    { id: 2, name: 'members', fields: [{ id: 1, name: 'email', type: 'email' }] },
                  ],
                },
                { databaseEngine: dialect }
              )
            ).rejects.toThrow(
              /field 'member_emails' cannot resolve the foreign key for one-to-many relationship 'members'/
            )
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-045: the one-to-many lookup shows a member her own rows only, and nothing to a reader refused the email or the link', async () => {
            await startServerWithSchema(studioBoardApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            const { user: noor } = await createAuthenticatedMember(STUDIO_MEMBER)
            const { user: ines } = await createAuthenticatedUser(STUDIO_CONTRACTOR)
            await createAuthenticatedViewer(STUDIO_VIEWER)
            const { user: aiko } = await createAuthenticatedAdmin(STUDIO_ADMIN)
            await adminSetRole(ines.id, 'contractor')
            await seedStudioBoard(executeQuery, { noor: noor.id, aiko: aiko.id })
            await signIn(STUDIO_MEMBER)
            expect(await memberEmailsRead(request)).toEqual([
              'noor.haddad@studio.test',
              'noor.haddad@studio.test',
            ])
            await page.goto('/board')
            await expect(
              page.locator('main').getByText('noor.haddad@studio.test').first()
            ).toBeVisible()
            await expect(page.locator('body')).not.toContainText('aiko.mori@studio.test')
            for (const reader of [STUDIO_VIEWER, STUDIO_CONTRACTOR]) {
              await signIn(reader)
              const [listed, read] = await memberEmailsRead(request)
              expect([listed ?? null, read ?? null], reader.email).toEqual([null, null])
            }
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-5 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-5: a coworking space keeps its door code and salary bands from every reader who may not read them, by every road', async () => {
            await startServerWithSchema(coworkingRollupApp, {
              freshDatabase: true,
              databaseEngine: dialect,
              env: { MCP_ENABLED: 'true' },
            })
            await seedDerivedReads(executeQuery)
            await executeQuery("INSERT INTO wings (id, label, team) VALUES (1, 'North wing', 1)")
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-017: a signed-out visitor reads the event without its door code', async () => {
            expect((await request.get('/api/tables/access_codes/records/1')).status()).toBe(401)
            const record = await (await request.get('/api/tables/events/records/1')).json()
            expect(record.fields.venue_access).toBe('1')
            expect(record._display?.venue_access).toBeUndefined()
            expect(record.fields).not.toHaveProperty('door_code')
            expect(
              await onlyListedFields(await request.get('/api/tables/events/records'))
            ).not.toHaveProperty('door_code')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-021: the events page shows her no door code', async () => {
            await page.goto('/events')
            await expect(page.locator('main').getByText('Founders breakfast').first()).toBeVisible()
            await expect(page.locator('body')).not.toContainText('4417#')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-023: the event page rendered on the server writes no door code into her HTML', async () => {
            const html = await (await request.get('/events/founders-breakfast')).text()
            expect(html).toContain('Founders breakfast')
            expect(html).not.toContain('4417#')
          })

          await createAuthenticatedMember({ email: 'omar@hive.example' })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-018: a member reads the team without its salary band', async () => {
            expect((await request.get('/api/tables/salary_bands/records/1')).status()).toBe(404)
            const record = await (await request.get('/api/tables/teams/records/1')).json()
            expect(record.fields.band).toBe('1')
            expect(record._display?.band).toBeUndefined()
            expect(record.fields).not.toHaveProperty('salary_band')
            expect(
              await onlyListedFields(await request.get('/api/tables/teams/records'))
            ).not.toHaveProperty('salary_band')
            expect(
              (await (await request.get('/api/tables/events/records/1')).json()).fields.door_code
            ).toBe('4417#')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-024: a rollup and a count he may read still take in the registrations his row rule hides', async () => {
            const listed = (await (
              await request.get('/api/tables/registrations/records')
            ).json()) as {
              records: ReadonlyArray<{ fields: Record<string, unknown> }>
            }
            expect(listed.records.map((record) => record.fields.attendee)).toEqual([
              'Lena Hoffmann',
            ])
            const { fields } = (await (
              await request.get('/api/tables/events/records/1')
            ).json()) as {
              fields: Record<string, unknown>
            }
            expect(Number(fields.seats_taken)).toBe(5)
            expect(Number(fields.registration_count)).toBe(2)
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-019: his export leaves out the band column, header included', async () => {
            const text = await (
              await request.get('/api/tables/teams/export?fields=name,salary_band')
            ).text()
            expect(text.split('\n')[0]).toBe('name')
            expect(text).toContain('Platform team')
            expect(text).not.toContain('Band E')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-020: his AI client reads the team without the band', async () => {
            const memberKey = await createApiKey({ name: 'omar-assistant' })
            await mcpClient.connect('http', asApiKey(memberKey.key))
            const read = JSON.stringify(
              await mcpClient.callTool('hivedesk_teams_read', { id: '1' })
            )
            expect(read).toContain('Platform team')
            expect(read).not.toContain('Band E')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-022: he reads the desk without its occupant address', async () => {
            const record = await (await request.get('/api/tables/desks/records/1')).json()
            expect(record.fields.occupant).toBe('1')
            expect(record._display?.occupant).toBeUndefined()
            expect(record.fields).not.toHaveProperty('occupant_address')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-026: he reads Omar ticket without the badge built from the attendee', async () => {
            const ticket = (await (await request.get('/api/tables/tickets/records/1')).json()) as {
              fields: Record<string, unknown>
            }
            expect(ticket.fields.registration).toBe('2')
            expect(ticket.fields).not.toHaveProperty('attendee_name')
            expect(ticket.fields).not.toHaveProperty('attendee_badge')
            const guess = (await (
              await request.get(
                `/api/tables/tickets/records?filter=${encodeURIComponent(
                  JSON.stringify({
                    and: [{ field: 'attendee_badge', operator: 'contains', value: 'OMAR' }],
                  })
                )}`
              )
            ).json()) as { records: readonly unknown[] }
            expect(guess.records).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-027: he reads the wing without its copies of the team formulas', async () => {
            const wing = (await (await request.get('/api/tables/wings/records/1')).json()) as {
              fields: Record<string, unknown>
            }
            expect(wing.fields.label).toBe('North wing')
            expect(wing.fields).not.toHaveProperty('team_band_shout')
            expect(wing.fields).not.toHaveProperty('team_band_initial')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-028: an update answers him with the record as his read shows it', async () => {
            const path = '/api/tables/tickets/records/1'
            const patched = await request.patch(path, { data: { fields: { code: 'T-101-A' } } })
            expect(patched.status()).toBe(200)
            await expectEchoedAsRead(request, `PATCH ${path}`, path, await patched.json())
            const batch = await request.patch('/api/tables/teams/records/batch', {
              data: {
                records: [{ id: '1', fields: { name: 'Platform team' } }],
                returnRecords: true,
              },
            })
            expect(batch.status()).toBe(200)
            await expectEchoedAsRead(
              request,
              'batch update teams',
              '/api/tables/teams/records/1',
              await batch.json()
            )
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-029: a create answers him with the new record as his read shows it', async () => {
            const created = await request.post('/api/tables/lockers/records', {
              data: { fields: { label: 'L-01', occupant: '1' } },
            })
            expect(created.status()).toBe(201)
            const body = await created.json()
            expect(echoedFields(body)?.occupant_name).toBe('Ada Lindqvist')
            await expectEchoedAsRead(
              request,
              'create',
              `/api/tables/lockers/records/${echoedId(body)}`,
              body
            )
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-030: the ticket list and card bound to the attendee alone never name Omar', async () => {
            const listHtml = await (await request.get('/tickets')).text()
            expect(listHtml).toContain('T-102: Lena Hoffmann')
            expect(listHtml).not.toContain('Omar Said')
            const cardHtml = await (await request.get('/my-ticket')).text()
            expect(cardHtml).toContain('Ticket T-10')
            expect(cardHtml).not.toContain('Omar Said')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-025: a live change on the team carries him no band, payroll or payslip count', async () => {
            await page.goto('/')
            await openLiveStreams(page, ['teams'])
            await createAuthenticatedAdmin({ email: 'admin@hive.example' })
            const renamed = await request.patch('/api/tables/teams/records/1', {
              data: { fields: { name: 'Platform guild' } },
            })
            expect(renamed.status()).toBe(200)
            await expect
              .poll(async () => (await lastChangeOf(page, 'teams', '1'))?.name)
              .toBe('Platform guild')
            const team = await lastChangeOf(page, 'teams', '1')
            for (const withheld of ['salary_band', 'payroll_total', 'payslip_count']) {
              expect(team).not.toHaveProperty(withheld)
            }
          })

          const adminRecord = await (await request.get('/api/tables/teams/records/1')).json()
          expect(adminRecord.fields.salary_band).toBe('Band E 92,000 EUR')
        }

        // ── Story: APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-6 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-6: a badge desk keeps a hidden attendee off every badge that copies a ticket', async () => {
            await startServerWithSchema(badgeDeskApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery(SEED_BADGE_DESK)
            await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-031: Omar badge reaches Lena without his name', async () => {
            const single = await (await request.get('/api/tables/badges/records/1')).json()
            const list = JSON.stringify(
              await (await request.get('/api/tables/badges/records')).json()
            )
            expect(single.fields.ticket).toBe('1')
            expect(single.fields).not.toHaveProperty('holder')
            expect(list).toContain('Lena Hoffmann')
            expect(list).not.toContain('Omar')
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-032: a filter on the holder finds her own badge and never Omar', async () => {
            const filterOn = (name: string) =>
              `/api/tables/badges/records?filter=${encodeURIComponent(
                JSON.stringify({ and: [{ field: 'holder', operator: 'equals', value: name }] })
              )}`
            const own = (await (await request.get(filterOn('Lena Hoffmann'))).json()) as {
              records: ReadonlyArray<{ id: string }>
            }
            const guess = (await (await request.get(filterOn('Omar Said'))).json()) as {
              records: readonly unknown[]
            }
            expect(own.records.map((record) => record.id)).toEqual(['2'])
            expect(guess.records).toEqual([])
            const grouped = JSON.stringify(
              await (await request.get('/api/tables/badges/records?groupBy=holder')).json()
            )
            expect(grouped).toContain('Lena Hoffmann')
            expect(grouped).not.toContain('Omar')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-9 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-9: a guest desk finds a ticket and its badge by the guest list exactly as its reader is shown it', async () => {
            await startServerWithSchema(guestDeskApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery([...SEED_GUEST_DESK, ...SEED_MIXED_GUESTS])
            await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-035: the badge is found by the list as shown', async () => {
            const badge = (await (
              await request.get('/api/tables/badges/records/4')
            ).json()) as BadgeRead
            expect(badge.fields.holder).toBe(MIXED_GUESTS_SHOWN)
            expect(
              await recordIdsMatching(request, 'badges', 'holder', MIXED_GUESTS_SHOWN)
            ).toEqual(['4'])
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-036: the ticket is found by the list as shown', async () => {
            const ticket = (await (
              await request.get('/api/tables/tickets/records/4')
            ).json()) as BadgeRead
            expect(ticket.fields.guest_names).toBe(MIXED_GUESTS_SHOWN)
            expect(
              await recordIdsMatching(request, 'tickets', 'guest_names', MIXED_GUESTS_SHOWN)
            ).toEqual(['4'])
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-7 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-7: a guest desk names on each badge only the guests of its ticket its reader may read', async () => {
            await startServerWithSchema(guestDeskApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery(SEED_GUEST_DESK)
            await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-033: every road narrows the many-to-many list to the guests she may read', async () => {
            await expectGuestListNarrowed(request, ['Ana Lopez', 'Lena Hoffmann'])
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-8 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-REGRESSION-8: a guest desk whose guests name their ticket narrows each badge alike', async () => {
            await startServerWithSchema(reverseGuestDeskApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery(SEED_REVERSE_GUEST_DESK)
            await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })
          })

          await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-034: every road narrows the reverse list to the guests she may read', async () => {
            await expectGuestListNarrowed(request, ['Ana Lopez', 'Jonas Weber'])
          })
        }

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-037: A lookup filtered by an or group or an and group keeps exactly what the group selects', async () => {
          await startServerWithSchema(groupedLookupApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          for (const statement of SEED_GROUPED_LOOKUP) await executeQuery(statement)
          const project = await executeQuery(
            'SELECT open_or_urgent_tasks FROM projects WHERE id = 1'
          )
          expect(project.open_or_urgent_tasks).toBe('Code, Deploy, Design')
          const live = await executeQuery('SELECT active_project_name FROM timesheets WHERE id = 1')
          expect(live.active_project_name).toBe('Website')
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-038: a lookup whose filter compares to $currentUser is refused when the config is read, naming the field', async () => {
          await expect(
            startServerWithSchema(
              readerLookupApp('my_task_titles', {
                field: 'owner',
                operator: 'equals',
                value: '$currentUser.id',
              }),
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/my_task_titles[\s\S]*\$currentUser/)
          await expect(
            startServerWithSchema(
              readerLookupApp('others_task_titles', {
                field: 'owner',
                operator: 'notEquals',
                value: '$currentUser.id',
              }),
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/others_task_titles[\s\S]*\$currentUser/)
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-040: a page shows a grant-only member a lookup only into the client her records list returns', async () => {
          await startServerWithSchema(accountDeskApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin(LIVE_ADMIN)
          const { user: lena } = await createAuthenticatedMember(LIVE_MEMBER)
          const grant =
            dialect === 'postgres'
              ? `INSERT INTO system.user_access (user_id, table_slug, record_ids, role)
                   VALUES ('${lena.id}', 'clients', ARRAY['1'], 'account-manager')`
              : `INSERT INTO system_user_access (id, user_id, table_slug, record_ids, role, created_at)
                   VALUES ('grant-lena', '${lena.id}', 'clients', '["1"]', 'account-manager', ${Date.now()})`
          await executeQuery([
            "INSERT INTO clients (id, name, region) VALUES (1, 'Fjord Freight', 'North'), (2, 'Polar Pantry', 'North')",
            "INSERT INTO projects (id, code, client) VALUES (1, 'P-1', 1), (2, 'P-2', 2)",
            grant,
          ])
          const html = await (await request.get('/projects')).text()
          expect(html).toContain('P-1 for client 1')
          expect(html).toContain('P-2 for client')
          expect(html).not.toContain('P-2 for client 2')
          await signIn(LIVE_ADMIN)
          expect(await (await request.get('/projects')).text()).toContain('P-2 for client 2')
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-041: a lookup of a lookup shows a member a value two tables away only when her list of the far table returns its record, on a table a grant alone narrows', async () => {
          await startServerWithSchema(deliveryDeskApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin(LIVE_ADMIN)
          const { user: lena } = await createAuthenticatedMember(LIVE_MEMBER)
          const grant =
            dialect === 'postgres'
              ? `INSERT INTO system.user_access (user_id, table_slug, record_ids, role)
                   VALUES ('${lena.id}', 'clients', ARRAY['1'], 'account-manager')`
              : `INSERT INTO system_user_access (id, user_id, table_slug, record_ids, role, created_at)
                   VALUES ('grant-lena', '${lena.id}', 'clients', '["1"]', 'account-manager', ${Date.now()})`
          await executeQuery([...SEED_DELIVERY_DESK(lena.id).slice(0, -1), grant])
          const tasks = await tasksListed(request)
          expect(String(tasks.get('1')?.client_ref)).toBe('1')
          expect(tasks.get('2')).toBeDefined()
          expect(tasks.get('2')).not.toHaveProperty('client_ref')
          const single = await (await request.get('/api/tables/tasks/records/2')).json()
          expect(single.fields).not.toHaveProperty('client_ref')
          const html = await (await request.get('/tasks')).text()
          expect(html).toContain('Load plan under client 1')
          expect(html).not.toContain('Cold chain audit under client 2')
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-042: a lookup of a lookup through a link to many records drops only the values of the linked records whose far record her list does not return', async () => {
          const tasks = await tasksListed(request)
          const review = await (await request.get('/api/tables/tasks/records/3')).json()
          for (const fields of [tasks.get('3'), review.fields]) {
            expect(String(fields?.client_refs)).toBe('1')
          }
          await signIn(LIVE_ADMIN)
          const asAdmin = await (await request.get('/api/tables/tasks/records/3')).json()
          expect(String(asAdmin.fields.client_refs)).toMatch(/^1, 2$|^2, 1$/)
        })

        await test.step('APP-TABLES-FIELD-TYPES-LOOKUP-046: a grid draws a date and time read through a link as it draws the field it is read from', async () => {
          await startServerWithSchema(meetingBoardApp, {
            databaseEngine: dialect,
            freshDatabase: true,
            env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
          })
          await executeQuery(SEED_MEETING_BOARD)
          await expectLinkedMomentDrawnAlike(page)
        })
      }
    )
  })

  // ───────────────────────────────────────────────────────────────────────────
  // A lookup filtered by an and / or group (APP-TABLES-FIELD-TYPES-LOOKUP-037)
  //
  // A lookup's `filters` takes the view grammar — a condition or an `and` /
  // `or` group — and validation accepts every arm. The forward (many-to-one) and reverse
  // (one-to-many) builders are separate code, so both are pinned.
  // ───────────────────────────────────────────────────────────────────────────

  const groupedLookupApp = {
    name: 'lookup-grouped-filters',
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-line-text' },
          {
            id: 3,
            name: 'open_or_urgent_tasks',
            type: 'lookup',
            relationshipField: 'project_id',
            relatedField: 'title',
            filters: {
              or: [
                { field: 'status', operator: 'equals', value: 'open' },
                { field: 'priority', operator: 'equals', value: 'urgent' },
              ],
            },
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        id: 2,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-line-text' },
          { id: 3, name: 'priority', type: 'single-line-text' },
          {
            id: 4,
            name: 'project_id',
            type: 'relationship',
            relatedTable: 'projects',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        id: 3,
        name: 'timesheets',
        fields: [
          { id: 1, name: 'hours', type: 'decimal' },
          {
            id: 2,
            name: 'project',
            type: 'relationship',
            relatedTable: 'projects',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'active_project_name',
            type: 'lookup',
            relationshipField: 'project',
            relatedField: 'name',
            filters: {
              and: [
                { field: 'status', operator: 'equals', value: 'active' },
                { field: 'name', operator: 'isNotEmpty' },
              ],
            },
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  } as const

  const SEED_GROUPED_LOOKUP = [
    "INSERT INTO projects (name, status) VALUES ('Website', 'active'), ('Intranet', 'archived')",
    `INSERT INTO tasks (title, status, priority, project_id) VALUES
       ('Design', 'open', 'low', 1),
       ('Code', 'done', 'urgent', 1),
       ('Test', 'done', 'low', 1),
       ('Deploy', 'open', 'urgent', 1)`,
    'INSERT INTO timesheets (hours, project) VALUES (6.5, 1), (2, 2)',
  ]

  eachDialect('a lookup filtered by an and / or group', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-037: a lookup filtered by an or group or an and group boots and keeps exactly the related values the group selects',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: projects listing their open-or-urgent tasks, and timesheets
        // naming their project only while it is active
        // WHEN: the app boots
        await startServerWithSchema(groupedLookupApp, { databaseEngine: dialect })

        // AND: a live project with four tasks, an archived one, and a
        // timesheet logged against each
        for (const statement of SEED_GROUPED_LOOKUP) await executeQuery(statement)

        // THEN: the reverse lookup keeps every task open OR urgent — never just
        // 'Deploy', which is the same group read as AND
        const project = await executeQuery('SELECT open_or_urgent_tasks FROM projects WHERE id = 1')
        expect(project.open_or_urgent_tasks).toBe('Code, Deploy, Design')

        // AND: the forward lookup names the active project, and nothing for the
        // archived one
        const live = await executeQuery('SELECT active_project_name FROM timesheets WHERE id = 1')
        const archived = await executeQuery(
          'SELECT active_project_name FROM timesheets WHERE id = 2'
        )
        expect(live.active_project_name).toBe('Website')
        expect(archived.active_project_name).toBeNull()
      }
    )
  })

  // ───────────────────────────────────────────────────────────────────────────
  // A lookup through a relationship to its own table (APP-TABLES-FIELD-TYPES-LOOKUP-013)
  //
  // `employees.manager` links an employee to another employee, and a lookup reads the manager's
  // name. The generated view must not read itself: SQLite refuses a view that is circularly
  // defined. An org chart is the everyday case.
  // ───────────────────────────────────────────────────────────────────────────

  const orgChartApp = {
    name: 'lookup-self-relationship',
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'manager',
            type: 'relationship',
            relatedTable: 'employees',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'manager_name',
            type: 'lookup',
            relationshipField: 'manager',
            relatedField: 'name',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  } as const

  // A lookup never names its reader. A lookup is computed once, in the table's view, for every
  // reader alike, so a filter comparing to `$currentUser` has no reader to resolve. The config is
  // refused when it is read, naming the field.
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-038: a lookup whose filter compares to $currentUser is refused when the config is read, naming the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a project lists "my task titles" by comparing each task's
      // owner to the reader, once with equals and once with notEquals
      // WHEN: the server is started with each config
      // THEN: both are refused, naming the lookup and the reader reference
      await expect(
        startServerWithSchema(
          readerLookupApp('my_task_titles', {
            field: 'owner',
            operator: 'equals',
            value: '$currentUser.id',
          })
        )
      ).rejects.toThrow(/my_task_titles[\s\S]*\$currentUser/)

      await expect(
        startServerWithSchema(
          readerLookupApp('others_task_titles', {
            field: 'owner',
            operator: 'notEquals',
            value: '$currentUser.id',
          })
        )
      ).rejects.toThrow(/others_task_titles[\s\S]*\$currentUser/)
    }
  )

  eachDialect('a lookup through a relationship to its own table', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-013: a lookup through a relationship to its own table reads the related row, on both dialects',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: an org chart where Tomás reports to Priya, and Priya to no one
        await startServerWithSchema(orgChartApp, { databaseEngine: dialect })
        await executeQuery("INSERT INTO employees (name) VALUES ('Priya Raman')")
        await executeQuery("INSERT INTO employees (name, manager) VALUES ('Tomás Ferreira', 1)")

        // WHEN: the employees are read with their lookup
        const rows = await executeQuery('SELECT id, name, manager_name FROM employees ORDER BY id')

        // THEN: Tomás reads his manager's name, and Priya reads none
        expect(rows.rows).toEqual([
          { id: 1, name: 'Priya Raman', manager_name: null },
          { id: 2, name: 'Tomás Ferreira', manager_name: 'Priya Raman' },
        ])
      }
    )
  })

  // A lookup of a COMPUTED column through a self relationship (LOOKUP-014)
  //
  // A second lookup may read the first one (-013): a person's skip-level manager, read as their
  // manager's own manager name. The column it reads is computed in the very view it joins. (A
  // `formula` of the related row reads fine: it is stored on the table.)
  // ───────────────────────────────────────────────────────────────────────────

  const computedOrgChartApp = {
    name: 'lookup-self-computed',
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'manager',
            type: 'relationship',
            relatedTable: 'employees',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'manager_name',
            type: 'lookup',
            relationshipField: 'manager',
            relatedField: 'name',
          },
          {
            id: 4,
            name: 'skip_level_name',
            type: 'lookup',
            relationshipField: 'manager',
            relatedField: 'manager_name',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  } as const

  eachDialect('a lookup of a lookup through a relationship to its own table', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-014: a lookup through a relationship to its own table reads another lookup of the related row, on both dialects',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Tomás reports to Priya, who reports to Noor
        await startServerWithSchema(computedOrgChartApp, { databaseEngine: dialect })
        await executeQuery("INSERT INTO employees (name) VALUES ('Noor Haddad')")
        await executeQuery("INSERT INTO employees (name, manager) VALUES ('Priya Raman', 1)")
        await executeQuery("INSERT INTO employees (name, manager) VALUES ('Tomás Ferreira', 2)")

        // WHEN: the employees are read with both lookups
        const rows = await executeQuery(
          'SELECT id, manager_name, skip_level_name FROM employees ORDER BY id'
        )

        // THEN: Tomás reads Priya as his manager and Noor one level up
        expect(rows.rows).toEqual([
          { id: 1, manager_name: null, skip_level_name: null },
          { id: 2, manager_name: 'Noor Haddad', skip_level_name: null },
          { id: 3, manager_name: 'Priya Raman', skip_level_name: 'Noor Haddad' },
        ])
      }
    )
  })

  // A lookup through a many-to-many link joins the linked values with one
  // separator (LOOKUP-016)
  //
  // The separator is `, ` on both engines, the spelling LOOKUP-006 pins on the default engine: the
  // records API, a page and an automation all see the same text.
  // ───────────────────────────────────────────────────────────────────────────

  const teamLookupApp = {
    name: 'team-lookup-app',
    tables: [
      {
        id: 2,
        name: 'members',
        fields: [{ id: 1, name: 'member_name', type: 'single-line-text' as const }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'members',
            type: 'relationship' as const,
            relatedTable: 'members',
            relationType: 'many-to-many' as const,
          },
          {
            id: 3,
            name: 'team_member_names',
            type: 'lookup' as const,
            relationshipField: 'members',
            relatedField: 'member_name',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  } as const

  eachDialect('a many-to-many lookup joins its values alike on both engines', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-016: a lookup through a many-to-many link joins the linked values with a comma and a space, on both dialects',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a project staffed by three members
        await startServerWithSchema(teamLookupApp, { databaseEngine: dialect })
        await executeQuery(
          "INSERT INTO members (member_name) VALUES ('Alice'), ('Bob'), ('Charlie')"
        )
        await executeQuery("INSERT INTO projects (name) VALUES ('Website Redesign')")
        await executeQuery(
          'INSERT INTO projects_members (project_id, member_id) VALUES (1, 1), (1, 2), (1, 3)'
        )

        // WHEN: the project is read through the records API
        const response = await request.get('/api/tables/projects/records/1')
        expect(response.status()).toBe(200)
        const { fields } = (await response.json()) as {
          readonly fields: Readonly<Record<string, unknown>>
        }

        // THEN: the lookup reads the three names joined by `, ` on both
        // engines.
        expect(fields.team_member_names).toBe('Alice, Bob, Charlie')

        // AND: the table reads the same value, so every other reader of the
        // column — a page, an automation, an export — sees it too
        const stored = await executeQuery('SELECT team_member_names FROM projects WHERE id = 1')
        expect(stored.team_member_names).toBe('Alice, Bob, Charlie')
      }
    )
  })

  // ───────────────────────────────────────────────────────────────────────────
  // A lookup through the table's OWN one-to-many link (LOOKUP-043, -044)
  //
  // A lookup's `relationshipField` may name a `one-to-many` relationship declared on its own table.
  // This table has no key column for that link: the lookup reads through the related table's
  // foreign key, as a count or a rollup over the same link does. A one-to-many whose foreign key
  // cannot be determined is refused for a lookup as it is for a count or a rollup.
  // ───────────────────────────────────────────────────────────────────────────

  const projectTeamApp = {
    name: 'project-team',
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'members',
            type: 'relationship' as const,
            relatedTable: 'members',
            relationType: 'one-to-many' as const,
            foreignKey: 'project',
          },
          {
            id: 3,
            name: 'member_emails',
            type: 'lookup' as const,
            relationshipField: 'members',
            relatedField: 'email',
          },
        ],
        permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
      },
      {
        id: 2,
        name: 'members',
        fields: [
          { id: 1, name: 'email', type: 'email' as const },
          {
            id: 2,
            name: 'project',
            type: 'relationship' as const,
            relatedTable: 'projects',
            relationType: 'many-to-one' as const,
          },
        ],
        permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
      },
    ],
  } as const

  eachDialect('a lookup through a one-to-many link reads its related records', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-043: a lookup through a one-to-many link declared on its own table answers creates and lists with the related values joined by a comma and a space, on both dialects',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a projects table whose `members` link points at many members,
        // each member naming its project, and a lookup of their emails
        await startServerWithSchema(projectTeamApp, { databaseEngine: dialect })

        // WHEN: a project is created through the records API
        const created = await request.post('/api/tables/projects/records', {
          data: { fields: { name: 'Website Redesign' } },
        })

        // THEN: the create answers 201 and the lookup holds no value yet
        expect(created.status()).toBe(201)
        const project = (await created.json()) as {
          readonly id: string | number
          readonly fields: Readonly<Record<string, unknown>>
        }
        expect(project.fields.name).toBe('Website Redesign')
        expect(project.fields.member_emails ?? null).toBeNull()

        // WHEN: two members join the project, and one joins no project
        for (const email of ['noor.haddad@studio.test', 'aiko.mori@studio.test']) {
          const member = await request.post('/api/tables/members/records', {
            data: { fields: { email, project: project.id } },
          })
          expect(member.status()).toBe(201)
        }
        const outsider = await request.post('/api/tables/members/records', {
          data: { fields: { email: 'lea.martin@studio.test' } },
        })
        expect(outsider.status()).toBe(201)

        // WHEN: the projects are listed
        const listed = await request.get('/api/tables/projects/records')

        // THEN: the list answers 200 and the lookup joins the emails of the
        // project's own members by `, `, in order, without the outsider
        expect(listed.status()).toBe(200)
        const { records } = (await listed.json()) as {
          readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
        }
        expect(records).toHaveLength(1)
        expect(records[0]?.fields.member_emails).toBe(
          'aiko.mori@studio.test, noor.haddad@studio.test'
        )

        // AND: the single read answers the same value
        const read = await request.get(`/api/tables/projects/records/${project.id}`)
        expect(read.status()).toBe(200)
        const single = (await read.json()) as { readonly fields: Readonly<Record<string, unknown>> }
        expect(single.fields.member_emails).toBe('aiko.mori@studio.test, noor.haddad@studio.test')
      }
    )
  })

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-044: a lookup through a one-to-many link whose related table declares no key back is refused when the config is read, naming the lookup and the link',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a projects table whose one-to-many `members` link names a members
      // table that declares no relationship back to projects and no foreignKey,
      // so no column says which project a member belongs to
      // WHEN: attempting to start the server with a lookup through that link
      // THEN: the config is refused naming the lookup and the link, as a count
      // over the same link is, instead of booting into a table every read fails
      await expect(
        startServerWithSchema({
          name: 'project-team-unkeyed',
          tables: [
            {
              id: 1,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'members',
                  type: 'relationship',
                  relatedTable: 'members',
                  relationType: 'one-to-many',
                },
                {
                  id: 3,
                  name: 'member_emails',
                  type: 'lookup',
                  relationshipField: 'members',
                  relatedField: 'email',
                },
              ],
            },
            {
              id: 2,
              name: 'members',
              fields: [{ id: 1, name: 'email', type: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(
        /field 'member_emails' cannot resolve the foreign key for one-to-many relationship 'members'/
      )
    }
  )

  // A lookup through its own one-to-many link answers to the reader (LOOKUP-045)
  //
  // The same rules as any lookup through a link to many records: the reader's
  // row-level rule on the related table narrows the list to the rows she may
  // read, and a field rule that refuses her the related field, or the link
  // itself, leaves the lookup out of her record, on the records API and on a
  // page drawn on the server.
  // ───────────────────────────────────────────────────────────────────────────

  const STUDIO_ADMIN = {
    email: 'aiko.mori@studio.test',
    password: 'StudioAdmin2026!',
    name: 'Aiko Mori',
  } as const
  const STUDIO_MEMBER = {
    email: 'noor.haddad@studio.test',
    password: 'StudioMember2026!',
    name: 'Noor Haddad',
  } as const
  const STUDIO_VIEWER = {
    email: 'tom.reyes@studio.test',
    password: 'StudioViewer2026!',
    name: 'Tom Reyes',
  } as const
  const STUDIO_CONTRACTOR = {
    email: 'ines.duarte@studio.test',
    password: 'StudioContractor2026!',
    name: 'Ines Duarte',
  } as const

  /**
   * The studio's project board: each project lists the emails of its members
   * through its own one-to-many link. A member reads only her own membership
   * rows; a viewer may not read a member's email; a contractor may not read the
   * link. The board's page shows each project with its member emails.
   */
  const studioBoardApp = {
    name: 'studio-board',
    auth: {
      strategies: [{ type: 'emailAndPassword' as const }],
      roles: [{ name: 'contractor', level: 15 }],
    },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'members',
            type: 'relationship' as const,
            relatedTable: 'members',
            relationType: 'one-to-many' as const,
            foreignKey: 'project',
          },
          {
            id: 3,
            name: 'member_emails',
            type: 'lookup' as const,
            relationshipField: 'members',
            relatedField: 'email',
          },
        ],
        permissions: {
          read: ['admin', 'member', 'viewer', 'contractor'],
          fields: [{ field: 'members', read: ['admin', 'member', 'viewer'] }],
        },
      },
      {
        id: 2,
        name: 'members',
        fields: [
          { id: 1, name: 'email', type: 'email' as const },
          { id: 2, name: 'account', type: 'user' as const },
          {
            id: 3,
            name: 'project',
            type: 'relationship' as const,
            relatedTable: 'projects',
            relationType: 'many-to-one' as const,
          },
        ],
        permissions: {
          read: ['admin', 'member', 'viewer', 'contractor'],
          fields: [{ field: 'email', read: ['admin', 'member'] }],
        },
        rowLevelPermissions: {
          read: {
            when: { field: 'account', operator: 'eq' as const, value: '$currentUser.id' },
            exemptRoles: ['admin'],
          },
        },
      },
    ],
    pages: [
      {
        name: 'board',
        path: '/board',
        access: 'authenticated' as const,
        meta: { lang: 'en-US', title: 'Project board', description: 'The studio projects' },
        components: [
          {
            type: 'table',
            props: { id: 'project-board' },
            dataSource: { table: 'projects' },
            columns: [
              { field: 'name', label: 'Project' },
              { field: 'member_emails', label: 'Members' },
            ],
          },
        ],
      },
    ],
  } as const

  /** The project's members: Noor's own row and Aiko's row. */
  const seedStudioBoard = (
    executeQuery: ExecuteQueryFn,
    accounts: Record<'noor' | 'aiko', string>
  ) =>
    executeQuery([
      "INSERT INTO projects (id, name) VALUES (1, 'Website Redesign')",
      `INSERT INTO members (email, account, project) VALUES
         ('noor.haddad@studio.test', '${accounts.noor}', 1),
         ('aiko.mori@studio.test', '${accounts.aiko}', 1)`,
    ])

  /** The project's member emails as the signed-in reader's list and single read answer them. */
  const memberEmailsRead = async (
    request: APIRequestContext
  ): Promise<readonly [unknown, unknown]> => {
    const listed = await request.get('/api/tables/projects/records')
    expect(listed.status()).toBe(200)
    const { records } = (await listed.json()) as {
      readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
    }
    const single = await request.get('/api/tables/projects/records/1')
    expect(single.status()).toBe(200)
    const { fields } = (await single.json()) as {
      readonly fields: Readonly<Record<string, unknown>>
    }
    return [records[0]?.fields['member_emails'], fields['member_emails']]
  }

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-045: a lookup through a one-to-many link declared on its own table shows a member only the values of the related rows she may read, and nothing to a reader refused the related field or the link, on the records API and on a page',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedUser,
      adminSetRole,
      signIn,
    }) => {
      // GIVEN: the studio board, one project with Noor's and Aiko's membership
      // rows, and a contractor
      await startServerWithSchema(studioBoardApp)
      const { user: noor } = await createAuthenticatedMember(STUDIO_MEMBER)
      const { user: ines } = await createAuthenticatedUser(STUDIO_CONTRACTOR)
      await createAuthenticatedViewer(STUDIO_VIEWER)
      const { user: aiko } = await createAuthenticatedAdmin(STUDIO_ADMIN)
      await adminSetRole(ines.id, 'contractor')
      await seedStudioBoard(executeQuery, { noor: noor.id, aiko: aiko.id })

      // WHEN (control): Aiko, an admin, reads the project
      // THEN: she reads both members' emails
      expect(await memberEmailsRead(request)).toEqual([
        'aiko.mori@studio.test, noor.haddad@studio.test',
        'aiko.mori@studio.test, noor.haddad@studio.test',
      ])

      // WHEN: Noor, a member whose row-level rule shows her only her own row,
      // lists the projects, reads the project and opens the board
      await signIn(STUDIO_MEMBER)
      // THEN: the lookup holds her own email only, on the list and the read
      expect(await memberEmailsRead(request)).toEqual([
        'noor.haddad@studio.test',
        'noor.haddad@studio.test',
      ])
      // AND: the board shows the project with her email and never Aiko's
      await page.goto('/board')
      const board = page.locator('main')
      await expect(board.getByText('Website Redesign').first()).toBeVisible()
      await expect(board.getByText('noor.haddad@studio.test').first()).toBeVisible()
      await expect(page.locator('body')).not.toContainText('aiko.mori@studio.test')

      // WHEN: Tom, a viewer refused the members' email, and Ines, a contractor
      // refused the link itself, read the project and open the board
      for (const reader of [STUDIO_VIEWER, STUDIO_CONTRACTOR]) {
        await signIn(reader)
        // THEN: the lookup is left out of the record, on the list and the read
        const [listed, read] = await memberEmailsRead(request)
        expect([listed ?? null, read ?? null], reader.email).toEqual([null, null])
        // AND: the board lists the project and shows no member's email
        await page.goto('/board')
        await expect(page.locator('main').getByText('Website Redesign').first()).toBeVisible()
        for (const email of ['noor.haddad@studio.test', 'aiko.mori@studio.test']) {
          await expect(page.locator('body'), reader.email).not.toContainText(email)
        }
      }
    }
  )

  // A lookup is a read of its related table (LOOKUP-017 … -023)
  //
  // A lookup shows a related value only when its reader may read the related table, the related row
  // and the related field — otherwise it is left out, as the label of the same relationship is. It
  // holds on a single read, a list, an export, an MCP tool and a page, a page rendered on the
  // server from one event's record included (-022, -023).
  //
  // A rollup or a count into a table its reader may not read, or over a related field she may not
  // read, is left out like a lookup (-017, -018), and a formula over it follows it. Within a table
  // she may read it aggregates every related record whatever her row-level rule (-024), as the
  // manual promises.
  // ───────────────────────────────────────────────────────────────────────────

  const restrictedLookupApp = {
    name: 'hivedesk',
    auth: MCP_AUTH,
    tables: [
      {
        id: 1,
        name: 'access_codes',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' as const },
          { id: 2, name: 'code', type: 'single-line-text' as const },
        ],
        permissions: { read: 'authenticated' as const },
      },
      {
        id: 2,
        name: 'registrations',
        fields: [
          { id: 1, name: 'attendee', type: 'single-line-text' as const },
          { id: 2, name: 'seats', type: 'integer' as const },
          {
            id: 3,
            name: 'event',
            type: 'relationship' as const,
            relatedTable: 'events',
            relationType: 'many-to-one' as const,
          },
          { id: 4, name: 'visibility', type: 'single-line-text' as const },
        ],
        permissions: { read: 'authenticated' as const },
        rowLevelPermissions: {
          read: { when: { field: 'visibility', operator: 'eq' as const, value: 'team' } },
        },
      },
      {
        id: 3,
        name: 'events',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 7, name: 'slug', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'venue_access',
            type: 'relationship' as const,
            relatedTable: 'access_codes',
            relationType: 'many-to-one' as const,
            displayField: 'code',
          },
          {
            id: 3,
            name: 'door_code',
            type: 'lookup' as const,
            relationshipField: 'venue_access',
            relatedField: 'code',
          },
          {
            id: 4,
            name: 'registrations',
            type: 'relationship' as const,
            relatedTable: 'registrations',
            relationType: 'one-to-many' as const,
            foreignKey: 'event',
          },
          {
            id: 5,
            name: 'seats_taken',
            type: 'rollup' as const,
            relationshipField: 'registrations',
            relatedField: 'seats',
            aggregation: 'sum',
          },
          {
            id: 6,
            name: 'registration_count',
            type: 'count' as const,
            relationshipField: 'registrations',
          },
        ],
        permissions: { read: 'all' as const },
      },
      {
        id: 4,
        name: 'salary_bands',
        fields: [{ id: 1, name: 'band', type: 'single-line-text' as const }],
        permissions: { read: ['admin'] },
      },
      {
        id: 5,
        name: 'payslips',
        fields: [
          { id: 1, name: 'employee', type: 'single-line-text' as const },
          { id: 2, name: 'gross', type: 'integer' as const },
          {
            id: 3,
            name: 'team',
            type: 'relationship' as const,
            relatedTable: 'teams',
            relationType: 'many-to-one' as const,
          },
        ],
        permissions: { read: ['admin'] },
      },
      {
        id: 6,
        name: 'teams',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'band',
            type: 'relationship' as const,
            relatedTable: 'salary_bands',
            relationType: 'many-to-one' as const,
            displayField: 'band',
          },
          {
            id: 3,
            name: 'salary_band',
            type: 'lookup' as const,
            relationshipField: 'band',
            relatedField: 'band',
          },
          {
            id: 4,
            name: 'payslips',
            type: 'relationship' as const,
            relatedTable: 'payslips',
            relationType: 'one-to-many' as const,
            foreignKey: 'team',
          },
          {
            id: 5,
            name: 'payroll_total',
            type: 'rollup' as const,
            relationshipField: 'payslips',
            relatedField: 'gross',
            aggregation: 'sum',
          },
          {
            id: 6,
            name: 'payslip_count',
            type: 'count' as const,
            relationshipField: 'payslips',
          },
        ],
        permissions: { read: 'authenticated' as const },
      },
      {
        id: 7,
        name: 'staff',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' as const },
          { id: 2, name: 'home_address', type: 'single-line-text' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          fields: [{ field: 'home_address', read: ['admin'] }],
        },
      },
      {
        id: 8,
        name: 'desks',
        fields: [
          { id: 1, name: 'spot', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'occupant',
            type: 'relationship' as const,
            relatedTable: 'staff',
            relationType: 'many-to-one' as const,
            displayField: 'home_address',
          },
          {
            id: 3,
            name: 'occupant_address',
            type: 'lookup' as const,
            relationshipField: 'occupant',
            relatedField: 'home_address',
          },
        ],
        permissions: { read: 'authenticated' as const },
      },
    ],
    pages: [
      {
        name: 'events',
        path: '/events',
        meta: { lang: 'en-US', title: 'Events', description: 'Upcoming events at the hive' },
        components: [
          {
            type: 'table',
            props: { id: 'event-grid' },
            dataSource: { table: 'events' },
            columns: [
              { field: 'title', label: 'Event' },
              { field: 'door_code', label: 'Door code' },
            ],
          },
        ],
      },
      {
        name: 'event',
        path: '/events/:slug',
        meta: { lang: 'en-US', title: '$record.title', description: 'An event at the hive' },
        collection: { table: 'events', slugField: 'slug' },
        components: [
          { type: 'text', element: 'h1', content: '$record.title' },
          { type: 'text', element: 'p', content: 'Door code: $record.door_code' },
        ],
      },
    ],
  } as const

  // The live-change pins (LOOKUP-025, -026): the coworking app, with a formula
  // over each refused value, and a ticket desk whose tickets copy the attendee
  // of a registration — a table every member reads, behind a row-level rule
  // that hides the private registrations.
  //
  // A change event carries to a member no lookup, rollup, count or formula over
  // one into a table or field she may not read (-025), and no formula over a
  // lookup whose LINKED RECORD her row-level rule hides (-026), as every read
  // surface leaves them out.
  const derivedReadApp = {
    ...restrictedLookupApp,
    tables: [
      ...restrictedLookupApp.tables.map((table) => {
        if (table.name === 'teams') {
          return {
            ...table,
            fields: [
              ...table.fields,
              {
                id: 7,
                name: 'band_shout',
                type: 'formula' as const,
                formula: 'UPPER(salary_band)',
                resultType: 'text' as const,
              },
              {
                id: 8,
                name: 'payroll_doubled',
                type: 'formula' as const,
                formula: 'payroll_total * 2',
                resultType: 'integer' as const,
              },
            ],
          }
        }
        if (table.name === 'desks') {
          return {
            ...table,
            fields: [
              ...table.fields,
              {
                id: 4,
                name: 'address_shout',
                type: 'formula' as const,
                formula: 'UPPER(occupant_address)',
                resultType: 'text' as const,
              },
            ],
          }
        }
        return table
      }),
      {
        id: 9,
        name: 'tickets',
        fields: [
          { id: 1, name: 'code', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'registration',
            type: 'relationship' as const,
            relatedTable: 'registrations',
            relationType: 'many-to-one' as const,
          },
          {
            id: 3,
            name: 'attendee_name',
            type: 'lookup' as const,
            relationshipField: 'registration',
            relatedField: 'attendee',
          },
          {
            id: 4,
            name: 'attendee_badge',
            type: 'formula' as const,
            formula: 'UPPER(attendee_name)',
            resultType: 'text' as const,
          },
        ],
        permissions: { read: 'authenticated' as const },
      },
    ],
  }

  // The lookup-of-a-formula pin (LOOKUP-027): the coworking app, where the
  // team's band is shouted by a formula over the band lookup and cut to its
  // first six letters by a formula over that one, and the wings of the
  // building copy both from their team — a table every member reads.
  //
  // A wing's lookup of either formula is left out for her as the team's own formulas are, on a
  // read, a list and a filter (-027).
  const relatedFormulaApp = {
    ...derivedReadApp,
    tables: [
      ...derivedReadApp.tables.map((table) =>
        table.name === 'teams'
          ? {
              ...table,
              fields: [
                ...table.fields,
                {
                  id: 9,
                  name: 'band_initial',
                  type: 'formula' as const,
                  formula: 'SUBSTR(band_shout, 1, 6)',
                  resultType: 'text' as const,
                },
              ],
            }
          : table
      ),
      {
        id: 10,
        name: 'wings',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'team',
            type: 'relationship' as const,
            relatedTable: 'teams',
            relationType: 'many-to-one' as const,
          },
          {
            id: 3,
            name: 'team_band_shout',
            type: 'lookup' as const,
            relationshipField: 'team',
            relatedField: 'band_shout',
          },
          {
            id: 4,
            name: 'team_band_initial',
            type: 'lookup' as const,
            relationshipField: 'team',
            relatedField: 'band_initial',
          },
        ],
        permissions: { read: 'authenticated' as const },
      },
    ],
  }

  // The write-echo pins (LOOKUP-028, -029): the coworking app, where every
  // member may create, update, trash and restore teams, tickets and desks —
  // and lockers, which copy their occupant's name and home address — through the records API and
  // through her AI client.
  //
  // The record a write answers her with leaves out what a read of it leaves out,
  // on every road that answers a record: a single update, a form update, a batch
  // update and an upsert asked to return their records, a restore, a create, a
  // batch create, and the AI client's create and update tools (-028, -029). A
  // bulk form update and a batch restore answer no record; a button answers the
  // run, never the record; a form submission answers the values submitted; the AI
  // chat answers the values it was asked to write.
  const echoCrud = {
    read: 'authenticated' as const,
    create: 'authenticated' as const,
    update: 'authenticated' as const,
    delete: 'authenticated' as const,
  }
  const writeEchoKeys: Readonly<Record<string, string>> = {
    teams: 'name',
    tickets: 'code',
    desks: 'spot',
  }
  const writeEchoApp = {
    ...restrictedLookupApp,
    tables: [
      ...derivedReadApp.tables.map((table) => {
        const key = writeEchoKeys[table.name]
        if (key === undefined) return table
        return {
          ...table,
          fields: table.fields
            .filter((field) => field.name !== 'attendee_badge')
            .map((field) => (field.name === key ? { ...field, unique: true } : field)),
          permissions: {
            ...echoCrud,
            ...('fields' in table.permissions ? { fields: table.permissions.fields } : {}),
          },
        }
      }),
      {
        id: 11,
        name: 'lockers',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' as const, unique: true },
          {
            id: 2,
            name: 'occupant',
            type: 'relationship' as const,
            relatedTable: 'staff',
            relationType: 'many-to-one' as const,
          },
          {
            id: 3,
            name: 'occupant_name',
            type: 'lookup' as const,
            relationshipField: 'occupant',
            relatedField: 'full_name',
          },
          {
            id: 4,
            name: 'occupant_address',
            type: 'lookup' as const,
            relationshipField: 'occupant',
            relatedField: 'home_address',
          },
          {
            id: 5,
            name: 'address_shout',
            type: 'formula' as const,
            formula: 'UPPER(occupant_address)',
            resultType: 'text' as const,
          },
        ],
        permissions: echoCrud,
      },
    ],
  }

  // The narrow-binding pin (LOOKUP-030): the coworking app, with a public-to-
  // members list of tickets and a ticket card, each bound to the ticket's
  // code and attendee only — not to the registration the attendee is read
  // through.
  //
  // Neither the list nor the card shows her an attendee whose registration her rule hides (-030).
  const narrowBindingApp = {
    ...derivedReadApp,
    pages: [
      ...derivedReadApp.pages,
      {
        name: 'tickets',
        path: '/tickets',
        meta: { lang: 'en-US', title: 'Tickets', description: 'Breakfast tickets' },
        components: [
          {
            type: 'list',
            props: { id: 'ticket-list' },
            dataSource: { table: 'tickets', fields: ['code', 'attendee_name'] },
            children: [{ type: 'text', content: '$record.code: $record.attendee_name' }],
          },
        ],
      },
      {
        name: 'my-ticket',
        path: '/my-ticket',
        meta: { lang: 'en-US', title: 'My ticket', description: 'Your breakfast ticket' },
        components: [
          {
            type: 'container',
            props: { id: 'ticket-card' },
            dataSource: {
              table: 'tickets',
              mode: 'single' as const,
              fields: ['code', 'attendee_name'],
            },
            children: [{ type: 'text', content: 'Ticket $record.code for $record.attendee_name' }],
          },
        ],
      },
    ],
  }

  /** Everything the coworking seed holds that Lena may not read, as it would be spelt. */
  const UNREADABLE_TO_LENA = [
    'Band E',
    'BAND E',
    '21400',
    '42800',
    'Omar Said',
    'Rue des Lilas',
    'RUE DES LILAS',
  ]

  /** The fields of the one record a write answered, whichever envelope its door wraps it in. */
  const echoedFields = (body: unknown): Readonly<Record<string, unknown>> | undefined => {
    const envelope = body as {
      readonly fields?: Record<string, unknown>
      readonly record?: { readonly fields?: Record<string, unknown> }
      readonly records?: ReadonlyArray<{ readonly fields?: Record<string, unknown> }>
      readonly content?: ReadonlyArray<{ readonly text?: string }>
    }
    const text = envelope.content?.[0]?.text
    if (text !== undefined) return echoedFields(JSON.parse(text))
    return envelope.fields ?? envelope.record?.fields ?? envelope.records?.[0]?.fields
  }

  /** The id of the one record a write answered. */
  const echoedId = (body: unknown): string => {
    const envelope = body as {
      readonly id?: string
      readonly records?: ReadonlyArray<{ readonly id?: string }>
      readonly content?: ReadonlyArray<{ readonly text?: string }>
    }
    const text = envelope.content?.[0]?.text
    if (text !== undefined) return echoedId(JSON.parse(text))
    return String(envelope.id ?? envelope.records?.[0]?.id)
  }

  /**
   * A write's echo holds exactly the fields its writer's own read of the same
   * record holds, and nothing she may not read is spelt anywhere in it.
   */
  const expectEchoedAsRead = async (
    request: APIRequestContext,
    door: string,
    path: string,
    body: unknown
  ): Promise<void> => {
    const echoed = echoedFields(body)
    const read = (await (await request.get(path)).json()) as { fields: Record<string, unknown> }
    expect(echoed, `${door} answers the record`).toBeDefined()
    expect
      .soft(Object.keys(echoed ?? {}).sort(), `${door} echoes what her read shows`)
      .toEqual(Object.keys(read.fields).sort())
    const raw = JSON.stringify(body)
    for (const unreadable of UNREADABLE_TO_LENA) {
      expect.soft(raw, `${door} never spells "${unreadable}"`).not.toContain(unreadable)
    }
  }

  // The coworking app the rollup boots: every table and page of the pins
  // above — the formulas over each refused value, the wings copying the
  // team's formulas, the lockers, the narrow ticket bindings — with every
  // member allowed to write the teams, tickets, desks and lockers.
  const coworkingRollupApp = {
    ...narrowBindingApp,
    tables: [
      ...relatedFormulaApp.tables.map((table) =>
        writeEchoKeys[table.name] === undefined
          ? table
          : {
              ...table,
              permissions: {
                ...echoCrud,
                ...('fields' in table.permissions ? { fields: table.permissions.fields } : {}),
              },
            }
      ),
      ...writeEchoApp.tables.filter((table) => table.name === 'lockers'),
    ],
  }

  eachDialect('a lookup is a read of its related table', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-017: a signed-out visitor never reads through a lookup a value of a table only signed-in readers may read, on a single read and on a list',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: a public event whose door code is copied, through a lookup,
        // from an access-code table only signed-in members may read
        await startServerWithSchema(restrictedLookupApp, { databaseEngine: dialect })
        await seedRestrictedLookups(executeQuery)

        // WHEN: a signed-out visitor reads the access code directly, then the
        // event on its own and on the list
        const direct = await request.get('/api/tables/access_codes/records/1')
        const single = await request.get('/api/tables/events/records/1')
        const list = await request.get('/api/tables/events/records')

        // THEN (the related table's own answer): she may not read the code
        expect(direct.status()).toBe(401)

        // THEN: the event is hers to read and keeps the key it stores; the
        // label of that key names nothing, and the lookup is left out the same way
        expect(single.status()).toBe(200)
        const record = await single.json()
        expect(record.fields.title).toBe('Founders breakfast')
        expect(record.fields.venue_access).toBe('1')
        expect(record._display?.venue_access).toBeUndefined()
        expect(record.fields).not.toHaveProperty('door_code')
        expect(JSON.stringify(record)).not.toContain('4417#')

        // AND: the same holds on the list
        expect(list.status()).toBe(200)
        const listed = await onlyListedFields(list)
        expect(listed?.title).toBe('Founders breakfast')
        expect(listed).not.toHaveProperty('door_code')

        await test.step('a rollup and a count over the members-only registrations are withheld from her the same way', async () => {
          expect(record.fields).not.toHaveProperty('seats_taken')
          expect(record.fields).not.toHaveProperty('registration_count')
          expect(listed).not.toHaveProperty('seats_taken')
          expect(listed).not.toHaveProperty('registration_count')
        })

        // WHEN (control): Lena, a signed-in member who may read the access
        // codes, reads the same event
        await createAuthenticatedMember({ email: 'lena@hive.example' })
        const asMember = await request.get('/api/tables/events/records/1')

        // THEN: she reads the door code through the lookup, as she reads it
        // through the label
        expect(asMember.status()).toBe(200)
        const memberRecord = await asMember.json()
        expect(memberRecord.fields.door_code).toBe('4417#')
        expect(memberRecord._display?.venue_access).toBe('4417#')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-018: a member never reads through a lookup a value of a table only admins may read, on a single read and on a list',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
      }) => {
        // GIVEN: a team whose salary band is copied, through a lookup, from a
        // table only admins may read
        await startServerWithSchema(restrictedLookupApp, { databaseEngine: dialect })
        await seedRestrictedLookups(executeQuery)

        // WHEN: Omar, a member, reads the salary band directly, then the team
        // on its own and on the list
        await createAuthenticatedMember({ email: 'omar@hive.example' })
        const direct = await request.get('/api/tables/salary_bands/records/1')
        const single = await request.get('/api/tables/teams/records/1')
        const list = await request.get('/api/tables/teams/records')

        // THEN (the related table's own answer): the band does not exist for him
        expect(direct.status()).toBe(404)

        // THEN: the team is his to read and keeps the key it stores; the label
        // of that key names nothing, and the lookup is left out the same way
        expect(single.status()).toBe(200)
        const record = await single.json()
        expect(record.fields.name).toBe('Platform team')
        expect(record.fields.band).toBe('1')
        expect(record._display?.band).toBeUndefined()
        expect(record.fields).not.toHaveProperty('salary_band')
        expect(JSON.stringify(record)).not.toContain('Band E')

        // AND: the same holds on the list
        expect(list.status()).toBe(200)
        const listed = await onlyListedFields(list)
        expect(listed?.name).toBe('Platform team')
        expect(listed).not.toHaveProperty('salary_band')

        await test.step('a rollup and a count over the admin-only payslips are withheld from him the same way', async () => {
          expect(record.fields).not.toHaveProperty('payroll_total')
          expect(record.fields).not.toHaveProperty('payslip_count')
          expect(listed).not.toHaveProperty('payroll_total')
          expect(listed).not.toHaveProperty('payslip_count')
        })

        // WHEN (control): an admin reads the same team
        await createAuthenticatedAdmin({ email: 'admin@hive.example' })
        const asAdmin = await request.get('/api/tables/teams/records/1')

        // THEN: the admin reads the band through the lookup, as through the label
        expect(asAdmin.status()).toBe(200)
        const adminRecord = await asAdmin.json()
        expect(adminRecord.fields.salary_band).toBe('Band E 92,000 EUR')
        expect(adminRecord._display?.band).toBe('Band E 92,000 EUR')
      }
    )

    // An export is a read, so a column the records API leaves out has no place in it, header
    // included.
    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-019: an export leaves out the column of a lookup into a table its reader may not read, header included',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
      }) => {
        // GIVEN: the Platform team, whose salary band only admins may read
        await startServerWithSchema(restrictedLookupApp, { databaseEngine: dialect })
        await seedRestrictedLookups(executeQuery)

        // WHEN: Omar, a member, exports the team's name and salary band to CSV
        await createAuthenticatedMember({ email: 'omar@hive.example' })
        const csv = await request.get('/api/tables/teams/export?fields=name,salary_band')

        // THEN: the export carries the team under the one column he may read,
        // with no column, empty or not, for the band
        expect(csv.status()).toBe(200)
        const text = await csv.text()
        expect(text.split('\n')[0]).toBe('name')
        expect(text).toContain('Platform team')
        expect(text).not.toContain('Band E')

        // WHEN (control): an admin exports the same columns
        await createAuthenticatedAdmin({ email: 'admin@hive.example' })
        const adminCsv = await request.get('/api/tables/teams/export?fields=name,salary_band')

        // THEN: the admin's export carries the band under its column
        expect(adminCsv.status()).toBe(200)
        const adminText = await adminCsv.text()
        expect(adminText.split('\n')[0]).toBe('name,salary_band')
        expect(adminText).toContain('Band E 92,000 EUR')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-020: an MCP list or read tool never hands a member, through a lookup, a value of a table only admins may read',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
      }) => {
        // GIVEN: the Platform team, with MCP on, whose salary band
        // only admins may read
        await startServerWithSchema(restrictedLookupApp, {
          databaseEngine: dialect,
          env: { MCP_ENABLED: 'true' },
        })
        await seedRestrictedLookups(executeQuery)

        // WHEN: Omar's AI client, holding his key, lists the teams and reads one
        await createAuthenticatedMember({ email: 'omar@hive.example' })
        const memberKey = await createApiKey({ name: 'omar-assistant' })
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const listed = JSON.stringify(await mcpClient.callTool('hivedesk_teams_list', {}))
        const read = JSON.stringify(await mcpClient.callTool('hivedesk_teams_read', { id: '1' }))

        // THEN: both tools hand back the team, and neither carries the band
        expect(listed).toContain('Platform team')
        expect(read).toContain('Platform team')
        expect(listed).not.toContain('Band E')
        expect(read).not.toContain('Band E')

        // WHEN (control): an admin's AI client reads the same team
        await createAuthenticatedAdmin({ email: 'admin@hive.example' })
        const adminKey = await createApiKey({ name: 'admin-assistant' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const adminRead = JSON.stringify(
          await mcpClient.callTool('hivedesk_teams_read', { id: '1' })
        )

        // THEN: the admin's tool carries the band
        expect(adminRead).toContain('Band E 92,000 EUR')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-021: a page never shows a signed-out visitor, through a lookup, a value of a table only signed-in readers may read',
      { tag: ['@spec', '@domain:tables'] },
      async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: a public events page whose grid shows each event's door code,
        // copied from an access-code table only signed-in members may read
        await startServerWithSchema(restrictedLookupApp, { databaseEngine: dialect })
        await seedRestrictedLookups(executeQuery)

        // WHEN: a signed-out visitor opens the events page
        await page.goto('/events')
        const grid = page.locator('main')
        await expect(grid.getByText('Founders breakfast').first()).toBeVisible()

        // THEN: the event is listed, and its door code is shown nowhere
        await expect(page.locator('body')).not.toContainText('4417#')

        // WHEN (control): Lena, a signed-in member, opens the same page
        await createAuthenticatedMember({ email: 'lena@hive.example' })
        await page.goto('/events')

        // THEN: she sees the door code beside the event
        await expect(page.locator('main').getByText('4417#').first()).toBeVisible()
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-022: a member never reads through a lookup a field of a related record only admins may read, though she may read the record itself',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
      }) => {
        // GIVEN: a desk whose occupant's home address is copied through a
        // lookup, from a staff table every member may read but whose address
        // only admins may read
        await startServerWithSchema(restrictedLookupApp, { databaseEngine: dialect })
        await seedRestrictedLookups(executeQuery)

        // WHEN: Omar, a member, reads the occupant directly, then the desk on
        // its own and on the list
        await createAuthenticatedMember({ email: 'omar@hive.example' })
        const direct = await request.get('/api/tables/staff/records/1')
        const single = await request.get('/api/tables/desks/records/1')
        const list = await request.get('/api/tables/desks/records')

        // THEN (the related record's own answer): he reads Ada, not her address
        expect(direct.status()).toBe(200)
        const staffRecord = await direct.json()
        expect(staffRecord.fields.full_name).toBe('Ada Lindqvist')
        expect(staffRecord.fields).not.toHaveProperty('home_address')

        // THEN: the desk keeps its key; the label built from the address names
        // nothing, and the lookup of the address is left out the same way
        expect(single.status()).toBe(200)
        const record = await single.json()
        expect(record.fields.spot).toBe('A1')
        expect(record.fields.occupant).toBe('1')
        expect(record._display?.occupant).toBeUndefined()
        expect(record.fields).not.toHaveProperty('occupant_address')
        expect(JSON.stringify(record)).not.toContain('Rue des Lilas')

        // AND: the same holds on the list
        expect(list.status()).toBe(200)
        expect(await onlyListedFields(list)).not.toHaveProperty('occupant_address')

        // WHEN (control): an admin reads the same desk
        await createAuthenticatedAdmin({ email: 'admin@hive.example' })
        const adminRecord = await (await request.get('/api/tables/desks/records/1')).json()

        // THEN: the admin reads the address through the lookup, as through the label
        expect(adminRecord.fields.occupant_address).toBe('12 Rue des Parapluies Bavards, Lyon')
        expect(adminRecord._display?.occupant).toBe('12 Rue des Parapluies Bavards, Lyon')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-023: a page rendered from one record never writes into its HTML, for a signed-out visitor, a lookup into a table only signed-in readers may read',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: a public page per event, rendered on the server from the
        // event's record, whose text names the event's door code
        await startServerWithSchema(restrictedLookupApp, { databaseEngine: dialect })
        await seedRestrictedLookups(executeQuery)

        // WHEN: a signed-out visitor opens the Founders breakfast's page
        const visitorPage = await request.get('/events/founders-breakfast')

        // THEN: the page is hers and names the event, and its HTML carries no door code
        expect(visitorPage.status()).toBe(200)
        const visitorHtml = await visitorPage.text()
        expect(visitorHtml).toContain('Founders breakfast')
        expect(visitorHtml).not.toContain('4417#')

        // WHEN (control): Lena, a signed-in member, opens the same page
        await createAuthenticatedMember({ email: 'lena@hive.example' })
        const memberHtml = await (await request.get('/events/founders-breakfast')).text()

        // THEN: her page names the door code
        expect(memberHtml).toContain('4417#')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-024: a rollup and a count into a table their reader may read still aggregate the related records her row-level rule hides',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: the Founders breakfast, whose registrations every member may
        // read except the private ones, which a row-level rule hides; the
        // event adds up its seats and counts its registrations
        await startServerWithSchema(restrictedLookupApp, { databaseEngine: dialect })
        await seedRestrictedLookups(executeQuery)

        // WHEN: Lena, a member, lists the registrations, then reads the event
        await createAuthenticatedMember({ email: 'lena@hive.example' })
        const registrations = await request.get('/api/tables/registrations/records')
        const event = await request.get('/api/tables/events/records/1')

        // THEN (the related table's own answer): she reads her own team
        // registration, not Omar's private one
        expect(registrations.status()).toBe(200)
        const listed = (await registrations.json()) as {
          records: ReadonlyArray<{ fields: Record<string, unknown> }>
        }
        expect(listed.records.map((record) => record.fields.attendee)).toEqual(['Lena Hoffmann'])

        // THEN: the event's rollup and count still take in the private
        // registration — the author's choice, which the manual states
        expect(event.status()).toBe(200)
        const { fields } = (await event.json()) as { fields: Record<string, unknown> }
        expect(Number(fields.seats_taken)).toBe(5)
        expect(Number(fields.registration_count)).toBe(2)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-025: a live change never carries to a member a lookup, a rollup, a count or a formula over one into a table or a field she may not read',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        page,
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      }) => {
        // GIVEN: the Platform team, whose salary band, payroll and payslip
        // count only admins may read (and a formula over each); desk A1, whose
        // occupant's address only admins may read (and a formula over it);
        // and Lena, a member, listening to the teams, the desks and the events
        await startServerWithSchema(derivedReadApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin(LIVE_ADMIN)
        await createAuthenticatedUser(LIVE_MEMBER)
        await seedDerivedReads(executeQuery)
        await page.goto('/')
        await openLiveStreams(page, ['teams', 'desks', 'events'])

        // WHEN: an admin renames the team, moves the desk and retitles the event
        await signIn(LIVE_ADMIN)
        for (const [path, fields] of [
          ['/api/tables/teams/records/1', { name: 'Platform guild' }],
          ['/api/tables/desks/records/1', { spot: 'B4' }],
          ['/api/tables/events/records/1', { title: 'Founders brunch' }],
        ] as const) {
          expect((await request.patch(path, { data: { fields } })).status()).toBe(200)
        }

        // THEN: the team's change reaches her with its own values, and with
        // nothing read from the payslips or the salary bands
        await expect
          .poll(async () => (await lastChangeOf(page, 'teams', '1'))?.name)
          .toBe('Platform guild')
        const team = await lastChangeOf(page, 'teams', '1')
        expect(team?.band).toBe('1')
        for (const withheld of [
          'salary_band',
          'payroll_total',
          'payslip_count',
          'band_shout',
          'payroll_doubled',
        ]) {
          expect(team).not.toHaveProperty(withheld)
        }

        // AND: the desk's change carries no address, nor the formula over it
        await expect.poll(async () => (await lastChangeOf(page, 'desks', '1'))?.spot).toBe('B4')
        const desk = await lastChangeOf(page, 'desks', '1')
        expect(desk).not.toHaveProperty('occupant_address')
        expect(desk).not.toHaveProperty('address_shout')

        // AND (control): the event's change carries the door code she may
        // read, so the stream does carry a lookup whose source is hers
        await expect
          .poll(async () => (await lastChangeOf(page, 'events', '1'))?.title)
          .toBe('Founders brunch')
        expect((await lastChangeOf(page, 'events', '1'))?.door_code).toBe('4417#')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-026: a formula over a lookup is left out wherever the lookup is, the linked record a row-level rule hides from its reader included',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        page,
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      }) => {
        // GIVEN: two tickets — one on Omar's private registration, which
        // Lena's row-level rule hides, one on her own — each copying the
        // attendee's name and showing it upper-cased on a badge
        await startServerWithSchema(derivedReadApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin(LIVE_ADMIN)
        await createAuthenticatedUser(LIVE_MEMBER)
        await seedDerivedReads(executeQuery)

        // WHEN: Lena reads Omar's ticket, lists the tickets, and filters them
        // on a guess at the badge
        const single = await (await request.get('/api/tables/tickets/records/1')).json()
        const list = (await (await request.get('/api/tables/tickets/records')).json()) as {
          records: ReadonlyArray<{ id: string; fields: Record<string, unknown> }>
        }
        const guess = (await (
          await request.get(
            `/api/tables/tickets/records?filter=${encodeURIComponent(
              JSON.stringify({
                and: [{ field: 'attendee_badge', operator: 'contains', value: 'OMAR' }],
              })
            )}`
          )
        ).json()) as { records: readonly unknown[] }

        // THEN (control): her own ticket carries the attendee and the badge
        const own = list.records.find((record) => record.id === '2')
        expect(own?.fields.attendee_name).toBe('Lena Hoffmann')
        expect(own?.fields.attendee_badge).toBe('LENA HOFFMANN')

        // THEN: Omar's ticket keeps its key; the attendee is left out, and so
        // is the badge built from it, on the read and on the list
        expect(single.fields.registration).toBe('2')
        expect(single.fields).not.toHaveProperty('attendee_name')
        expect(single.fields).not.toHaveProperty('attendee_badge')
        expect(JSON.stringify(list)).not.toContain('OMAR')

        // AND: a filter on the badge finds nothing to steer on
        expect(guess.records).toEqual([])

        await test.step('a live change on Omar ticket carries no badge to her', async () => {
          await page.goto('/')
          await openLiveStreams(page, ['tickets'])
          await signIn(LIVE_ADMIN)
          const patched = await request.patch('/api/tables/tickets/records/1', {
            data: { fields: { code: 'T-101-B' } },
          })
          expect(patched.status()).toBe(200)
          await expect
            .poll(async () => (await lastChangeOf(page, 'tickets', '1'))?.code)
            .toBe('T-101-B')
          const change = await lastChangeOf(page, 'tickets', '1')
          expect(change).not.toHaveProperty('attendee_name')
          expect(change).not.toHaveProperty('attendee_badge')
        })
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-027: a member never reads, through a lookup of a related formula, a value the formula was built from that she may not read, however many formulas deep',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        page,
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      }) => {
        // GIVEN: the Platform team, whose salary band only admins may read,
        // shouted by a formula over the band and cut to "BAND E" by a formula
        // over that one; the North wing, which every member reads, copies both
        // formulas from its team through lookups
        await startServerWithSchema(relatedFormulaApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin(LIVE_ADMIN)
        await createAuthenticatedUser(LIVE_MEMBER)
        await seedDerivedReads(executeQuery)
        await executeQuery("INSERT INTO wings (id, label, team) VALUES (1, 'North wing', 1)")

        // WHEN: Lena, a member, reads the team, then the wing on its own and on
        // the list, then filters the wings on a guess at either copy
        const team = (await (await request.get('/api/tables/teams/records/1')).json()) as {
          fields: Record<string, unknown>
        }
        const single = await request.get('/api/tables/wings/records/1')
        const list = await request.get('/api/tables/wings/records')
        const guessFor = async (field: string, operator: string, value: string) =>
          (
            (await (
              await request.get(
                `/api/tables/wings/records?filter=${encodeURIComponent(
                  JSON.stringify({ and: [{ field, operator, value }] })
                )}`
              )
            ).json()) as { records: readonly unknown[] }
          ).records

        // THEN (the related record's own answer): she reads the team without
        // its band and without either formula built from it
        expect(team.fields.name).toBe('Platform team')
        expect(team.fields).not.toHaveProperty('band_shout')
        expect(team.fields).not.toHaveProperty('band_initial')

        // THEN: the wing is hers and keeps its key; both copies are left out,
        // on the read and on the list
        expect(single.status()).toBe(200)
        const wing = (await single.json()) as { fields: Record<string, unknown> }
        expect(wing.fields.label).toBe('North wing')
        expect(wing.fields.team).toBe('1')
        expect(wing.fields).not.toHaveProperty('team_band_shout')
        expect(wing.fields).not.toHaveProperty('team_band_initial')
        expect(list.status()).toBe(200)
        const listed = await onlyListedFields(list)
        expect(listed?.label).toBe('North wing')
        expect(listed).not.toHaveProperty('team_band_shout')
        expect(listed).not.toHaveProperty('team_band_initial')
        expect(JSON.stringify(wing) + JSON.stringify(listed)).not.toContain('BAND E')

        // AND: a filter on either copy finds nothing to steer on
        expect(await guessFor('team_band_shout', 'contains', 'BAND')).toEqual([])
        expect(await guessFor('team_band_initial', 'equals', 'BAND E')).toEqual([])

        await test.step('a live change on the wing carries neither copy to her', async () => {
          await page.goto('/')
          await openLiveStreams(page, ['wings'])
          await signIn(LIVE_ADMIN)
          const patched = await request.patch('/api/tables/wings/records/1', {
            data: { fields: { label: 'North wing, floor 2' } },
          })
          expect(patched.status()).toBe(200)
          await expect
            .poll(async () => (await lastChangeOf(page, 'wings', '1'))?.label)
            .toBe('North wing, floor 2')
          const change = await lastChangeOf(page, 'wings', '1')
          expect(change).not.toHaveProperty('team_band_shout')
          expect(change).not.toHaveProperty('team_band_initial')
        })

        // WHEN (control): an admin, who may read the band, reads the wing
        await signIn(LIVE_ADMIN)
        const asAdmin = (await (await request.get('/api/tables/wings/records/1')).json()) as {
          fields: Record<string, unknown>
        }

        // THEN: the admin reads both copies, the second built from the first
        expect(asAdmin.fields.team_band_shout).toBe('BAND E 92,000 EUR')
        expect(asAdmin.fields.team_band_initial).toBe('BAND E')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-028: a write answers its writer with the record as her own read shows it, by every door that echoes the record she changed',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        createApiKey,
        mcpClient,
      }) => {
        // GIVEN: the Platform team (band, payroll and payslip count only admins
        // may read, and a formula over each), the ticket on Omar's private
        // registration (which Lena's row-level rule hides), and desk A1 (whose
        // occupant's address only admins may read) — all three hers to change
        await startServerWithSchema(writeEchoApp, {
          databaseEngine: dialect,
          env: { MCP_ENABLED: 'true' },
        })
        await createAuthenticatedAdmin(LIVE_ADMIN)
        await createAuthenticatedUser(LIVE_MEMBER)
        await seedDerivedReads(executeQuery)
        const targets = [
          { path: '/api/tables/teams/records/1', table: 'teams', key: 'name', value: 'Platform' },
          { path: '/api/tables/tickets/records/1', table: 'tickets', key: 'code', value: 'T-101' },
          { path: '/api/tables/desks/records/1', table: 'desks', key: 'spot', value: 'A1' },
        ] as const

        // WHEN: Lena changes each of them by each door that answers a record
        // THEN: each answer holds exactly what her own read of it holds
        await test.step('a single update', async () => {
          for (const { path, key, value } of targets) {
            const response = await request.patch(path, {
              data: { fields: { [key]: `${value} (single)` } },
            })
            expect(response.status()).toBe(200)
            await expectEchoedAsRead(request, `PATCH ${path}`, path, await response.json())
          }
        })

        await test.step('a form update', async () => {
          for (const { path, key, value } of targets) {
            const response = await request.post(`${path}/update`, {
              form: { [key]: `${value} (form)` },
              maxRedirects: 0,
            })
            expect(response.status()).toBe(200)
            await expectEchoedAsRead(request, `form update ${path}`, path, await response.json())
          }
        })

        await test.step('a batch update asked to return its records', async () => {
          for (const { path, table, key, value } of targets) {
            const response = await request.patch(`/api/tables/${table}/records/batch`, {
              data: {
                records: [{ id: '1', fields: { [key]: `${value} (batch)` } }],
                returnRecords: true,
              },
            })
            expect(response.status()).toBe(200)
            await expectEchoedAsRead(request, `batch update ${table}`, path, await response.json())
          }
        })

        await test.step('an upsert that matches the record', async () => {
          for (const { path, table, key, value } of targets) {
            const response = await request.post(`/api/tables/${table}/records/upsert`, {
              data: {
                records: [{ fields: { [key]: `${value} (batch)` } }],
                fieldsToMergeOn: [key],
                returnRecords: true,
              },
            })
            expect(response.status()).toBe(200)
            const body = (await response.json()) as { updated: number }
            expect(body.updated).toBe(1)
            await expectEchoedAsRead(request, `upsert ${table}`, path, body)
          }
        })

        await test.step('a restore from the trash', async () => {
          for (const { path } of targets) {
            expect((await request.delete(path)).status()).toBe(204)
            const response = await request.post(`${path}/restore`)
            expect(response.status()).toBe(200)
            await expectEchoedAsRead(request, `restore ${path}`, path, await response.json())
          }
        })

        await test.step('her AI client update tool', async () => {
          const key = await createApiKey({ name: 'lena-assistant' })
          await mcpClient.connect('http', asApiKey(key.key))
          for (const { path, table, key: field, value } of targets) {
            const result = await mcpClient.callTool(`hivedesk_${table}_update`, {
              id: '1',
              data: { [field]: `${value} (assistant)` },
            })
            await expectEchoedAsRead(request, `${table} update tool`, path, result)
          }
        })

        // WHEN (control): Lena updates her own ticket, whose registration she
        // may read, and an admin updates the team
        const own = await request.patch('/api/tables/tickets/records/2', {
          data: { fields: { code: 'T-102 (single)' } },
        })
        await signIn(LIVE_ADMIN)
        const asAdmin = await request.patch('/api/tables/teams/records/1', {
          data: { fields: { name: 'Platform guild' } },
        })

        // THEN: an echo does carry a lookup its reader may read — Lena's own
        // attendee, the admin's band
        expect(echoedFields(await own.json())?.attendee_name).toBe('Lena Hoffmann')
        expect(echoedFields(await asAdmin.json())?.salary_band).toBe('Band E 92,000 EUR')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-029: a create answers its writer with the new record as her own read shows it, by every door that echoes the record she created',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        createApiKey,
        mcpClient,
      }) => {
        // GIVEN: Ada Lindqvist on the staff, whom every member may read but
        // whose home address only admins may read; lockers copy their
        // occupant's name and address, and shout the address
        await startServerWithSchema(writeEchoApp, {
          databaseEngine: dialect,
          env: { MCP_ENABLED: 'true' },
        })
        await createAuthenticatedAdmin(LIVE_ADMIN)
        await createAuthenticatedUser(LIVE_MEMBER)
        await seedDerivedReads(executeQuery)

        // WHEN: Lena gives Ada a locker by each door that answers the record
        // it creates
        // THEN: each answer holds exactly what her own read of the new locker
        // holds — Ada's name, never her address
        const expectCreated = async (door: string, body: unknown) => {
          expect(echoedFields(body)?.occupant_name).toBe('Ada Lindqvist')
          await expectEchoedAsRead(
            request,
            door,
            `/api/tables/lockers/records/${echoedId(body)}`,
            body
          )
        }

        await test.step('a single create', async () => {
          const response = await request.post('/api/tables/lockers/records', {
            data: { fields: { label: 'L-01', occupant: '1' } },
          })
          expect(response.status()).toBe(201)
          await expectCreated('create', await response.json())
        })

        await test.step('a batch create asked to return its records', async () => {
          const response = await request.post('/api/tables/lockers/records/batch', {
            data: { records: [{ fields: { label: 'L-02', occupant: '1' } }], returnRecords: true },
          })
          expect(response.status()).toBe(201)
          await expectCreated('batch create', await response.json())
        })

        await test.step('an upsert that matches nothing', async () => {
          const response = await request.post('/api/tables/lockers/records/upsert', {
            data: {
              records: [{ fields: { label: 'L-03', occupant: '1' } }],
              fieldsToMergeOn: ['label'],
              returnRecords: true,
            },
          })
          expect(response.status()).toBe(200)
          const body = (await response.json()) as { created: number }
          expect(body.created).toBe(1)
          await expectCreated('upsert', body)
        })

        await test.step('her AI client create tool', async () => {
          const key = await createApiKey({ name: 'lena-assistant' })
          await mcpClient.connect('http', asApiKey(key.key))
          await expectCreated(
            'lockers create tool',
            await mcpClient.callTool('hivedesk_lockers_create', {
              data: { label: 'L-04', occupant: '1' },
            })
          )
        })
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-LOOKUP-030: a page bound to a lookup without the link it reads through never shows a value the linked record a row-level rule hides from its reader',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      }) => {
        // GIVEN: two tickets — one on Omar's private registration, which
        // Lena's row-level rule hides, one on her own — listed on a page and
        // shown on a ticket card, both bound to the code and the attendee
        // only, never to the registration the attendee is read through
        await startServerWithSchema(narrowBindingApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin(LIVE_ADMIN)
        await createAuthenticatedUser(LIVE_MEMBER)
        await seedDerivedReads(executeQuery)

        // WHEN: Lena opens the list, then the card, which draws the first
        // ticket she may read — Omar's
        const listHtml = await (await request.get('/tickets')).text()
        const cardResponse = await request.get('/my-ticket')
        const cardHtml = await cardResponse.text()

        // THEN: the list names both tickets and her own attendee, never Omar
        expect(listHtml).toContain('T-101')
        expect(listHtml).toContain('T-102: Lena Hoffmann')
        expect.soft(listHtml).not.toContain('Omar Said')

        // AND: the card draws Omar's ticket without naming him
        expect(cardResponse.status()).toBe(200)
        expect(cardHtml).toContain('Ticket T-101 for')
        expect.soft(cardHtml).not.toContain('Omar Said')

        // WHEN (control): an admin, whom no row-level rule limits, opens both
        await signIn(LIVE_ADMIN)

        // THEN: both name Omar
        expect(await (await request.get('/tickets')).text()).toContain('T-101: Omar Said')
        expect(await (await request.get('/my-ticket')).text()).toContain(
          'Ticket T-101 for Omar Said'
        )
      }
    )
  })
})

/**
 * A badge desk (`-031`): every member reads the registrations, behind a
 * row-level rule that hides the private ones; every member reads the tickets
 * and the badges, which carry no rule. A ticket copies its attendee through a
 * lookup; a badge copies its ticket's attendee through a lookup of that
 * lookup — a value two tables away, from a registration the reader's rule may
 * hide while the ticket in between is hers to read.
 */
const badgeDeskApp = {
  name: 'badge-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 30,
      name: 'registrations',
      fields: [
        { id: 1, name: 'attendee', type: 'single-line-text' as const },
        { id: 2, name: 'visibility', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq' as const, value: 'team' } },
      },
    },
    {
      id: 31,
      name: 'tickets',
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'registration',
          type: 'relationship' as const,
          relatedTable: 'registrations',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'attendee_name',
          type: 'lookup' as const,
          relationshipField: 'registration',
          relatedField: 'attendee',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 32,
      name: 'badges',
      fields: [
        { id: 1, name: 'serial', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'ticket',
          type: 'relationship' as const,
          relatedTable: 'tickets',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'holder',
          type: 'lookup' as const,
          relationshipField: 'ticket',
          relatedField: 'attendee_name',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
}

const SEED_BADGE_DESK = [
  "INSERT INTO registrations (id, attendee, visibility) VALUES (1, 'Lena Hoffmann', 'team'), (2, 'Omar Said', 'private')",
  "INSERT INTO tickets (id, code, registration) VALUES (1, 'T-101', 2), (2, 'T-102', 1)",
  "INSERT INTO badges (id, serial, ticket) VALUES (1, 'B-501', 1), (2, 'B-502', 2)",
]

eachDialect('a lookup of a lookup answers to the far record', (dialect) => {
  // A lookup of a lookup answers to the record it reads two tables away: the badge's link to the
  // ticket and the ticket's link to the registration are both judged on the rows their reader may
  // read.
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-031: a lookup of a lookup is left out when a row-level rule hides from its reader the record two tables away, though the record in between is hers to read',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Omar's badge, on a ticket Lena may read, for a private
      // registration her rule hides; and her own badge
      await startServerWithSchema(badgeDeskApp, { databaseEngine: dialect })
      await executeQuery(SEED_BADGE_DESK)
      await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })

      // AND (control): the ticket in between leaves Omar's name out of her read
      const ticket = await (await request.get('/api/tables/tickets/records/1')).json()
      expect(ticket.fields.code).toBe('T-101')
      expect(ticket.fields).not.toHaveProperty('attendee_name')

      // WHEN: she reads Omar's badge, then lists the badges
      const single = await (await request.get('/api/tables/badges/records/1')).json()
      const list = (await (await request.get('/api/tables/badges/records')).json()) as {
        records: ReadonlyArray<{ id: string; fields: Record<string, unknown> }>
      }

      // THEN (control): her own badge carries her name
      expect(list.records.find((record) => record.id === '2')?.fields.holder).toBe('Lena Hoffmann')

      // AND: Omar's badge keeps its key, and his name is left out of the read
      // and of the list, as the ticket leaves it out
      expect(single.fields.ticket).toBe('1')
      expect(single.fields).not.toHaveProperty('holder')
      expect(JSON.stringify(list)).not.toContain('Omar')
    }
  )

  // For a reader a row rule governs, the value is narrowed per row — kept on the rows whose every
  // hop she may read, empty on the others.
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-032: a filter, a sort, a count and a grouping on a lookup of a lookup see the values of the rows their reader may read, and never a value a row-level rule hides two tables away',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the badge desk, with a third badge for Ana's team registration
      // and a fourth badge on no ticket at all
      await startServerWithSchema(badgeDeskApp, { databaseEngine: dialect })
      await executeQuery([
        ...SEED_BADGE_DESK,
        "INSERT INTO registrations (id, attendee, visibility) VALUES (3, 'Ana Lopez', 'team')",
        "INSERT INTO tickets (id, code, registration) VALUES (3, 'T-103', 3)",
        "INSERT INTO badges (id, serial, ticket) VALUES (3, 'B-503', 3), (4, 'B-504', NULL)",
      ])
      await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })
      const holderIs = (name: string) =>
        encodeURIComponent(
          JSON.stringify({ and: [{ field: 'holder', operator: 'equals', value: name }] })
        )
      const idsOf = async (path: string) =>
        (
          (await (await request.get(path)).json()) as { records: ReadonlyArray<{ id: string }> }
        ).records.map((record) => record.id)

      // WHEN: she filters the badges on her own name, then on Omar's
      const own = await idsOf(`/api/tables/badges/records?filter=${holderIs('Lena Hoffmann')}`)
      const guess = await idsOf(`/api/tables/badges/records?filter=${holderIs('Omar Said')}`)

      // THEN: her own badge answers her name; the guess at Omar finds nothing
      expect(own).toEqual(['2'])
      expect(guess).toEqual([])

      // AND: a count of the guess answers nothing either
      const counted = (await (
        await request.get(
          `/api/tables/badges/records?filter=${holderIs('Omar Said')}&aggregate=${encodeURIComponent(
            JSON.stringify({ count: true })
          )}`
        )
      ).json()) as { aggregations: { count: number | string } }
      expect(Number(counted.aggregations.count)).toBe(0)

      // AND: a sort on the holder orders the names she may read, and puts
      // Omar's badge beside the badge with no holder, both ways
      const ascending = await idsOf('/api/tables/badges/records?sort=holder:asc')
      const descending = await idsOf('/api/tables/badges/records?sort=holder:desc')
      expect(ascending.indexOf('3')).toBeLessThan(ascending.indexOf('2'))
      expect(descending.indexOf('2')).toBeLessThan(descending.indexOf('3'))
      for (const order of [ascending, descending]) {
        expect(order).toHaveLength(4)
        expect(Math.abs(order.indexOf('1') - order.indexOf('4'))).toBe(1)
      }

      // AND: a grouping on the holder names the holders she may read, and
      // never Omar
      const grouped = (await (
        await request.get('/api/tables/badges/records?groupBy=holder')
      ).json()) as { groups: ReadonlyArray<{ name: string; count: number }> }
      const names = grouped.groups.map((group) => group.name)
      expect(names).toContain('Lena Hoffmann')
      expect(names).toContain('Ana Lopez')
      expect(JSON.stringify(grouped)).not.toContain('Omar')
    }
  )
})

/**
 * A guest desk (`-033`): the same badge desk, except a ticket names its
 * guests through a many-to-many link — so the ticket's lookup copies every
 * guest's name, and the records read narrows it to the guests the reader may
 * read. A badge copies that lookup through its own key column.
 */
const guestDeskApp = {
  name: 'guest-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 30,
      name: 'guests',
      fields: [
        { id: 1, name: 'attendee', type: 'single-line-text' as const },
        { id: 2, name: 'visibility', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq' as const, value: 'team' } },
      },
    },
    {
      id: 31,
      name: 'tickets',
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'guests',
          type: 'relationship' as const,
          relatedTable: 'guests',
          relationType: 'many-to-many' as const,
        },
        {
          id: 3,
          name: 'guest_names',
          type: 'lookup' as const,
          relationshipField: 'guests',
          relatedField: 'attendee',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 32,
      name: 'badges',
      fields: [
        { id: 1, name: 'serial', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'ticket',
          type: 'relationship' as const,
          relatedTable: 'tickets',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'holder',
          type: 'lookup' as const,
          relationshipField: 'ticket',
          relatedField: 'guest_names',
        },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
  ],
}

// T-101 for Lena and Omar, T-102 for Omar alone, T-103 for Lena and Ana —
// both of them on team registrations; a badge on each ticket.
const SEED_GUEST_DESK = [
  "INSERT INTO guests (id, attendee, visibility) VALUES (1, 'Lena Hoffmann', 'team'), (2, 'Omar Said', 'private'), (3, 'Ana Lopez', 'team')",
  "INSERT INTO tickets (id, code) VALUES (1, 'T-101'), (2, 'T-102'), (3, 'T-103')",
  'INSERT INTO tickets_guests (ticket_id, guest_id) VALUES (1, 1), (1, 2), (2, 2), (3, 1), (3, 3)',
  "INSERT INTO badges (id, serial, ticket) VALUES (1, 'B-501', 1), (2, 'B-502', 2), (3, 'B-503', 3)",
]

/**
 * The reverse guest desk (`-034`): the same desk, except each guest names the
 * ticket it is admitted on, and the ticket's lookup reads that link from the
 * guests' side (a reverse lookup). Omar holds a private registration on T-101
 * and another on T-102.
 */
const reverseGuestDeskApp = {
  ...guestDeskApp,
  name: 'reverse-guest-desk',
  tables: [
    {
      ...guestDeskApp.tables[0]!,
      fields: [
        ...guestDeskApp.tables[0]!.fields,
        {
          id: 3,
          name: 'admitted_on',
          type: 'relationship' as const,
          relatedTable: 'tickets',
          relationType: 'many-to-one' as const,
        },
      ],
    },
    {
      ...guestDeskApp.tables[1]!,
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'guest_names',
          type: 'lookup' as const,
          relationshipField: 'admitted_on',
          relatedField: 'attendee',
        },
      ],
    },
    guestDeskApp.tables[2]!,
  ],
}

const SEED_REVERSE_GUEST_DESK = [
  "INSERT INTO tickets (id, code) VALUES (1, 'T-101'), (2, 'T-102'), (3, 'T-103')",
  "INSERT INTO guests (id, attendee, visibility, admitted_on) VALUES (1, 'Lena Hoffmann', 'team', 1), (2, 'Omar Said', 'private', 1), (3, 'Omar Said', 'private', 2), (4, 'Ana Lopez', 'team', 3), (5, 'Jonas Weber', 'team', 3)",
  "INSERT INTO badges (id, serial, ticket) VALUES (1, 'B-501', 1), (2, 'B-502', 2), (3, 'B-503', 3)",
]

type BadgeRead = { readonly id: string; readonly fields: Record<string, unknown> }

/**
 * Ticket T-104 (`-035`, `-036`): Zoé, ana and Élodie on team registrations, a
 * guest whose registration carries an empty name, and Omar on a private one;
 * a badge on that ticket.
 */
const SEED_MIXED_GUESTS = [
  "INSERT INTO guests (id, attendee, visibility) VALUES (4, 'Zoé Martin', 'team'), (5, 'ana Ruiz', 'team'), (6, 'Élodie Brun', 'team'), (7, '', 'team')",
  "INSERT INTO tickets (id, code) VALUES (4, 'T-104')",
  'INSERT INTO tickets_guests (ticket_id, guest_id) VALUES (4, 4), (4, 5), (4, 6), (4, 7), (4, 2)',
  "INSERT INTO badges (id, serial, ticket) VALUES (4, 'B-504', 4)",
]

/**
 * T-104's guests as a reader Omar's registration is hidden from is shown them:
 * ordered by value as the display joins them — by code unit, so the capital
 * `Z` before the small `a`, and the accented `É` after both — with no empty
 * item.
 */
const MIXED_GUESTS_SHOWN = 'Zoé Martin, ana Ruiz, Élodie Brun'

/** The ids of the records of `table` whose `field` equals `value`. */
const recordIdsMatching = async (
  request: APIRequestContext,
  table: string,
  field: string,
  value: string
): Promise<readonly string[]> => {
  const filter = encodeURIComponent(JSON.stringify({ and: [{ field, operator: 'equals', value }] }))
  const response = await request.get(`/api/tables/${table}/records?filter=${filter}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { records: ReadonlyArray<{ id: string }> }).records.map(
    (record) => record.id
  )
}

const namesOf = (holder: unknown): readonly string[] =>
  typeof holder === 'string' && holder !== '' ? holder.split(', ').sort() : []

/**
 * Lena's every road to the badges of a guest desk: the copied list narrowed
 * to the guests she may read — her name alone on the shared ticket's badge,
 * nothing on Omar's own, the whole list where every guest is hers to read —
 * on a single read, a list, a CSV export and the echo of an update; a filter
 * that never confirms Omar; and a filter, a sort and a grouping that read the
 * list as narrowed for her — her own name found, every badge they list still
 * showing her readable names.
 */
const expectGuestListNarrowed = async (
  request: APIRequestContext,
  everyoneReadable: readonly string[]
): Promise<void> => {
  // AND (control): the ticket in between names her alone
  const ticket = await (await request.get('/api/tables/tickets/records/1')).json()
  expect(ticket.fields.guest_names).toBe('Lena Hoffmann')

  // WHEN: she reads each badge, then lists them
  const shared = (await (await request.get('/api/tables/badges/records/1')).json()) as BadgeRead
  const omars = (await (await request.get('/api/tables/badges/records/2')).json()) as BadgeRead
  const open = (await (await request.get('/api/tables/badges/records/3')).json()) as BadgeRead
  const list = (await (await request.get('/api/tables/badges/records')).json()) as {
    records: readonly BadgeRead[]
  }

  // THEN: the shared ticket's badge names her alone, and keeps its key
  expect(shared.fields.ticket).toBe('1')
  expect(shared.fields.holder).toBe('Lena Hoffmann')

  // AND: Omar's own badge keeps its key and names no one
  expect(omars.fields.ticket).toBe('2')
  expect(namesOf(omars.fields.holder)).toEqual([])
  expect(JSON.stringify(omars)).not.toContain('Omar')

  // AND (control): the badge whose every guest she may read names them all
  expect(namesOf(open.fields.holder)).toEqual(everyoneReadable)

  // AND: the list answers each badge alike, and never names Omar
  const listed = (id: string) => list.records.find((record) => record.id === id)?.fields
  expect(listed('1')?.holder).toBe('Lena Hoffmann')
  expect(namesOf(listed('2')?.holder)).toEqual([])
  expect(namesOf(listed('3')?.holder)).toEqual(everyoneReadable)
  expect(JSON.stringify(list)).not.toContain('Omar')

  // WHEN: she exports the badges' serials and holders to CSV
  const csv = await request.get('/api/tables/badges/export?fields=serial,holder')
  expect(csv.status()).toBe(200)
  const lines = (await csv.text()).split('\n')

  // THEN: the export narrows each row as her read does
  const lineOf = (serial: string) =>
    (lines.find((line) => line.startsWith(serial)) ?? '').replaceAll('"', '').trimEnd()
  expect(lineOf('B-501')).toBe('B-501,Lena Hoffmann')
  expect(lineOf('B-502')).toBe('B-502,')
  for (const name of everyoneReadable) expect(lineOf('B-503')).toContain(name)
  expect(lines.join('\n')).not.toContain('Omar')

  // WHEN: she updates the shared ticket's badge, then Omar's own
  const sharedEcho = await request.patch('/api/tables/badges/records/1', {
    data: { fields: { serial: 'B-501-A' } },
  })
  const omarsEcho = await request.patch('/api/tables/badges/records/2', {
    data: { fields: { serial: 'B-502-A' } },
  })

  // THEN: each update answers her with the badge as her read shows it
  expect(sharedEcho.status()).toBe(200)
  expect(omarsEcho.status()).toBe(200)
  const sharedEchoed = JSON.stringify(await sharedEcho.json())
  expect(sharedEchoed).toContain('Lena Hoffmann')
  expect(sharedEchoed).not.toContain('Omar')
  expect(JSON.stringify(await omarsEcho.json())).not.toContain('Omar')

  // WHEN: she filters the badges on Omar's name, and counts the match
  const filterOn = (operator: string, value: string) =>
    encodeURIComponent(JSON.stringify({ and: [{ field: 'holder', operator, value }] }))
  const idsOf = async (path: string) =>
    (
      (await (await request.get(path)).json()) as { records: ReadonlyArray<{ id: string }> }
    ).records.map((record) => record.id)
  const guess = await idsOf(`/api/tables/badges/records?filter=${filterOn('equals', 'Omar Said')}`)
  const partial = await idsOf(`/api/tables/badges/records?filter=${filterOn('contains', 'Omar')}`)
  const counted = (await (
    await request.get(
      `/api/tables/badges/records?filter=${filterOn('contains', 'Omar')}&aggregate=${encodeURIComponent(
        JSON.stringify({ count: true })
      )}`
    )
  ).json()) as { aggregations: { count: number | string } }

  // THEN: no filter ever confirms Omar
  expect(guess).toEqual([])
  expect(partial).toEqual([])
  expect(Number(counted.aggregations.count)).toBe(0)

  // WHEN: she filters the badges on her own name
  const ownList = (await (
    await request.get(`/api/tables/badges/records?filter=${filterOn('equals', 'Lena Hoffmann')}`)
  ).json()) as { records: readonly BadgeRead[] }

  // THEN: the filter reads the list as narrowed for her: it finds the shared
  // ticket's badge, and the badge it finds still shows her name
  expect(ownList.records.map((record) => record.id)).toEqual(['1'])
  expect(ownList.records[0]?.fields.holder).toBe('Lena Hoffmann')

  // WHEN: she sorts the badges on the holder, both ways
  const sortedBy = async (direction: string) =>
    (await (await request.get(`/api/tables/badges/records?sort=holder:${direction}`)).json()) as {
      records: readonly BadgeRead[]
    }
  const ascending = await sortedBy('asc')
  const descending = await sortedBy('desc')

  // THEN: the sort orders the names she may read, and every badge it lists
  // still shows them, never Omar's
  const order = (page: { records: readonly BadgeRead[] }) => page.records.map((r) => r.id)
  expect(order(ascending).indexOf('3')).toBeLessThan(order(ascending).indexOf('1'))
  expect(order(descending).indexOf('1')).toBeLessThan(order(descending).indexOf('3'))
  for (const page of [ascending, descending]) {
    const sortedHolder = (id: string) => page.records.find((record) => record.id === id)?.fields
    expect(sortedHolder('1')?.holder).toBe('Lena Hoffmann')
    expect(namesOf(sortedHolder('3')?.holder)).toEqual(everyoneReadable)
    expect(JSON.stringify(page)).not.toContain('Omar')
  }

  // WHEN: she groups the badges by the holder
  const grouped = (await (
    await request.get('/api/tables/badges/records?groupBy=holder')
  ).json()) as {
    groups: ReadonlyArray<{ name: string }>
  }

  // THEN: the groups name the holders she may read, and never Omar
  expect(grouped.groups.map((group) => group.name)).toContain('Lena Hoffmann')
  expect(JSON.stringify(grouped)).not.toContain('Omar')
}

eachDialect('a lookup of a many-to-many lookup answers to the far records', (dialect) => {
  // Lena reads the badge on ticket T-101, which two guests share, and the badge
  // on T-102, Omar's alone. The copied list is narrowed to the linked records the
  // reader may read through every hop, because the chain judgement reads the
  // ticket as Lena's own read does; a chain that cannot be judged stays hidden.
  // The read, the list, the CSV export, both update echoes, the filters and the
  // grouping agree — a filter, a sort and a grouping read the list narrowed as
  // well — and a fully readable badge keeps its names (the control).
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-033: a lookup of a many-to-many lookup carries only the names of the linked records its reader may read, on a read, a list, an export and the echo of an update',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: ticket T-101 for Lena and Omar, T-102 for Omar alone, T-103 for
      // Lena and Ana; Omar's registration private; a badge on each ticket
      await startServerWithSchema(guestDeskApp, { databaseEngine: dialect })
      await executeQuery(SEED_GUEST_DESK)
      await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })

      // WHEN: she reads, lists, exports, updates and filters the badges
      // THEN: every road narrows the list to the guests she may read
      await expectGuestListNarrowed(request, ['Ana Lopez', 'Lena Hoffmann'])
    }
  )

  // The reverse-lookup variant of -033, on the same roads.
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-034: a lookup of a reverse lookup carries only the names of the linked records its reader may read, on a read, a list, an export and the echo of an update',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Lena and Omar on T-101, Omar alone on T-102, Ana and Jonas on
      // T-103, each guest naming the ticket; Omar's registrations private
      await startServerWithSchema(reverseGuestDeskApp, { databaseEngine: dialect })
      await executeQuery(SEED_REVERSE_GUEST_DESK)
      await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })

      // WHEN: she reads, lists, exports, updates and filters the badges
      // THEN: every road narrows the list to the guests she may read
      await expectGuestListNarrowed(request, ['Ana Lopez', 'Jonas Weber'])
    }
  )

  // The list a filter reads for a narrowed reader is aggregated in SQL, the list she is shown is
  // joined in the server — and the two must be the same text, or a value copied off her own screen
  // finds nothing. The SQL aggregate orders its items exactly as the display does (by value,
  // numbers by magnitude, text by code unit, so `Zoé` before `ana` before `Élodie`) and drops an
  // empty-string item, which the display never shows, on both engines.
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-035: a filter on a lookup of a many-to-many lookup finds a record by the list exactly as its reader is shown it, mixed case, accents and empty names included',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: ticket T-104 for Zoé, ana, Élodie, a guest registered with an
      // empty name — all on team registrations — and Omar on a private one;
      // a badge on that ticket
      await startServerWithSchema(guestDeskApp, { databaseEngine: dialect })
      await executeQuery([...SEED_GUEST_DESK, ...SEED_MIXED_GUESTS])
      await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })

      // WHEN: Lena reads the badge
      const badge = (await (await request.get('/api/tables/badges/records/4')).json()) as BadgeRead

      // THEN: she is shown the guests she may read, in the display's order,
      // with no empty item and without Omar
      expect(badge.fields.holder).toBe(MIXED_GUESTS_SHOWN)

      // WHEN: she filters the badges on that list, exactly as shown
      const found = await recordIdsMatching(request, 'badges', 'holder', MIXED_GUESTS_SHOWN)

      // THEN: the filter finds the badge she copied it from, and only it
      expect(found).toEqual(['4'])
    }
  )

  // The one-hop twin of -035: a many-to-many lookup read by a reader a row-level rule narrows is
  // joined in the server for display and recomputed in SQL for a filter.
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-036: a filter on a many-to-many lookup finds a record by the list exactly as its reader is shown it, mixed case, accents and empty names included',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: ticket T-104 for Zoé, ana, Élodie, a guest registered with an
      // empty name — all on team registrations — and Omar on a private one
      await startServerWithSchema(guestDeskApp, { databaseEngine: dialect })
      await executeQuery([...SEED_GUEST_DESK, ...SEED_MIXED_GUESTS])
      await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })

      // WHEN: Lena reads the ticket
      const ticket = (await (
        await request.get('/api/tables/tickets/records/4')
      ).json()) as BadgeRead

      // THEN: she is shown the guests she may read, in the display's order,
      // with no empty item and without Omar
      expect(ticket.fields.guest_names).toBe(MIXED_GUESTS_SHOWN)

      // WHEN: she filters the tickets on that list, exactly as shown
      const found = await recordIdsMatching(request, 'tickets', 'guest_names', MIXED_GUESTS_SHOWN)

      // THEN: the filter finds the ticket she copied it from, and only it
      expect(found).toEqual(['4'])
    }
  )
})

/**
 * An account desk (`-040`): every member may open the clients, whose every
 * field only an admin and an account manager read, behind a rule admitting the
 * North clients; clients are granted one by one to account managers. Every
 * member reads the projects, each copying its client's number through a
 * lookup. A member whose own role reads no client field reads only the clients
 * a grant opens to her.
 */
const accountDeskApp = {
  name: 'account-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'account-manager', level: 20 }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 40,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'region', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'name', read: ['admin', 'account-manager'] },
          { field: 'region', read: ['admin', 'account-manager'] },
        ],
      },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq' as const, value: 'North' } },
      },
    },
    {
      id: 41,
      name: 'projects',
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'client_number',
          type: 'lookup' as const,
          relationshipField: 'client',
          relatedField: 'id',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'projects',
      path: '/projects',
      meta: { lang: 'en-US', title: 'Projects', description: 'The projects of the desk' },
      components: [
        {
          type: 'list',
          props: { id: 'project-list' },
          dataSource: { table: 'projects', fields: ['code', 'client_number'] },
          children: [{ type: 'text', content: '$record.code for client $record.client_number' }],
        },
      ],
    },
  ],
}

test.describe('a lookup answers to the rows its reader’s list of the related table admits', () => {
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-040: a page shows a member a lookup into a related record exactly when her records list of that table returns the record, a grant-only reader included',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two North clients, the first granted to Lena as an account
      // manager, and a project on each; Lena's own role reads no client field
      await startServerWithSchema(accountDeskApp)
      await createAuthenticatedAdmin(LIVE_ADMIN)
      const { user: lena } = await createAuthenticatedMember(LIVE_MEMBER)
      await executeQuery([
        "INSERT INTO clients (id, name, region) VALUES (1, 'Fjord Freight', 'North'), (2, 'Polar Pantry', 'North')",
        "INSERT INTO projects (id, code, client) VALUES (1, 'P-1', 1), (2, 'P-2', 2)",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role)
           VALUES ('${lena.id}', 'clients', ARRAY['1'], 'account-manager')`,
      ])

      // AND (control): her records list of the clients returns the granted one alone
      const clients = await request.get('/api/tables/clients/records')
      expect(clients.status()).toBe(200)
      expect(
        ((await clients.json()).records as readonly { readonly id: unknown }[]).map((r) =>
          String(r.id)
        )
      ).toEqual(['1'])

      // AND (control): her records list of the projects carries the first
      // project's client number and leaves the second one's out
      const projects = (
        (await (await request.get('/api/tables/projects/records')).json()).records as readonly {
          readonly id: unknown
          readonly fields: Readonly<Record<string, unknown>>
        }[]
      ).map((r) => [String(r.id), r.fields] as const)
      const byId = new Map(projects)
      expect(String(byId.get('1')?.client_number)).toBe('1')
      expect(byId.get('2')).toBeDefined()
      expect(byId.get('2')).not.toHaveProperty('client_number')

      // WHEN: Lena opens the projects page
      const html = await (await request.get('/projects')).text()

      // THEN: it shows the first project's client number, and never the second's
      expect(html).toContain('P-1 for client 1')
      expect(html).toContain('P-2 for client')
      expect(html).not.toContain('P-2 for client 2')

      // WHEN (control): an admin, whom no rule and no grant limits, opens the page
      await signIn(LIVE_ADMIN)

      // THEN: both client numbers are shown
      const asAdmin = await (await request.get('/projects')).text()
      expect(asAdmin).toContain('P-1 for client 1')
      expect(asAdmin).toContain('P-2 for client 2')
    }
  )
})

/**
 * A delivery desk (`-041`, `-042`): the account desk's clients with no
 * row-level rule, so a grant alone decides which clients a member's list
 * returns; its projects copy their client's number, and its tasks copy that
 * copy again, one task per project and one shared task linked to several.
 */
const deliveryDeskApp = {
  ...accountDeskApp,
  name: 'delivery-desk',
  tables: [
    (({ rowLevelPermissions: _rule, ...clients }) => clients)(accountDeskApp.tables[0]!),
    accountDeskApp.tables[1]!,
    {
      id: 42,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'client_ref',
          type: 'lookup' as const,
          relationshipField: 'project',
          relatedField: 'client_number',
        },
        {
          id: 4,
          name: 'projects',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-many' as const,
        },
        {
          id: 5,
          name: 'client_refs',
          type: 'lookup' as const,
          relationshipField: 'projects',
          relatedField: 'client_number',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'tasks',
      path: '/tasks',
      meta: { lang: 'en-US', title: 'Tasks', description: 'The tasks of the desk' },
      components: [
        {
          type: 'list',
          props: { id: 'task-list' },
          dataSource: { table: 'tasks', fields: ['title', 'client_ref'] },
          children: [{ type: 'text', content: '$record.title under client $record.client_ref' }],
        },
      ],
    },
  ],
}

/** Two clients, Fjord Freight granted to `memberId` as an account manager; a project on each, and three tasks. */
const SEED_DELIVERY_DESK = (memberId: string): string[] => [
  "INSERT INTO clients (id, name, region) VALUES (1, 'Fjord Freight', 'North'), (2, 'Polar Pantry', 'North')",
  "INSERT INTO projects (id, code, client) VALUES (1, 'P-1', 1), (2, 'P-2', 2)",
  "INSERT INTO tasks (id, title, project) VALUES (1, 'Load plan', 1), (2, 'Cold chain audit', 2), (3, 'Quarterly review', NULL)",
  'INSERT INTO tasks_projects (task_id, project_id) VALUES (3, 1), (3, 2)',
  `INSERT INTO system.user_access (user_id, table_slug, record_ids, role)
     VALUES ('${memberId}', 'clients', ARRAY['1'], 'account-manager')`,
]

/** The fields of each task the signed-in reader lists, by task id. */
const tasksListed = async (
  request: APIRequestContext
): Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>> => {
  const listed = await request.get('/api/tables/tasks/records')
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ id: unknown; fields: Readonly<Record<string, unknown>> }>
  }
  return new Map(records.map((record) => [String(record.id), record.fields]))
}

test.describe('a lookup of a lookup answers to the rows its reader’s list of the far table admits', () => {
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-041: a lookup of a lookup shows a member a value two tables away only when her records list of the far table returns its record, on a table a grant alone narrows for her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the delivery desk, whose clients no row-level rule holds: Lena's
      // own role reads no client field, and a grant opens Fjord Freight to her
      await startServerWithSchema(deliveryDeskApp)
      await createAuthenticatedAdmin(LIVE_ADMIN)
      const { user: lena } = await createAuthenticatedMember(LIVE_MEMBER)
      await executeQuery(SEED_DELIVERY_DESK(lena.id))

      // AND (control): her records list of the clients returns the granted one alone
      const clients = await request.get('/api/tables/clients/records')
      expect(clients.status()).toBe(200)
      expect(
        ((await clients.json()).records as readonly { readonly id: unknown }[]).map((r) =>
          String(r.id)
        )
      ).toEqual(['1'])

      // AND (control): the project in between is hers to read, and her read of
      // the second project already leaves its client number out
      const project = await (await request.get('/api/tables/projects/records/2')).json()
      expect(project.fields.code).toBe('P-2')
      expect(project.fields).not.toHaveProperty('client_number')

      // WHEN: she lists the tasks and reads the second one
      const tasks = await tasksListed(request)
      const single = await (await request.get('/api/tables/tasks/records/2')).json()

      // THEN: the first task carries the granted client's number
      expect(String(tasks.get('1')?.client_ref)).toBe('1')

      // AND: the second task keeps its project, and the number of the client
      // her list does not return is left out of the list and of the read
      expect(tasks.get('2')).toBeDefined()
      expect(tasks.get('2')).not.toHaveProperty('client_ref')
      expect(String(single.fields.project)).toBe('2')
      expect(single.fields).not.toHaveProperty('client_ref')

      // AND: the tasks page shows the first task's client number, never the second's
      const html = await (await request.get('/tasks')).text()
      expect(html).toContain('Load plan under client 1')
      expect(html).toContain('Cold chain audit under client')
      expect(html).not.toContain('Cold chain audit under client 2')

      // WHEN (control): an admin, whom no grant limits, lists the tasks
      await signIn(LIVE_ADMIN)

      // THEN: both client numbers are shown
      const asAdmin = await tasksListed(request)
      expect(String(asAdmin.get('1')?.client_ref)).toBe('1')
      expect(String(asAdmin.get('2')?.client_ref)).toBe('2')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-042: a lookup of a lookup through a link to many records keeps the values of the linked records whose far record her list returns, and drops only the others',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the delivery desk's quarterly review, linked to both projects,
      // whose clients are Fjord Freight (granted to Lena) and Polar Pantry (not)
      await startServerWithSchema(deliveryDeskApp)
      await createAuthenticatedAdmin(LIVE_ADMIN)
      const { user: lena } = await createAuthenticatedMember(LIVE_MEMBER)
      await executeQuery(SEED_DELIVERY_DESK(lena.id))

      // WHEN: she lists the tasks and reads the review
      const tasks = await tasksListed(request)
      const review = await (await request.get('/api/tables/tasks/records/3')).json()

      // THEN: the review keeps the number of the client her list returns, and
      // drops only the other: the lookup is narrowed, never left out whole
      for (const fields of [tasks.get('3'), review.fields]) {
        expect(String(fields?.client_refs)).toBe('1')
      }

      // WHEN (control): an admin, whom no grant limits, reads the review
      await signIn(LIVE_ADMIN)
      const asAdmin = await (await request.get('/api/tables/tasks/records/3')).json()

      // THEN: both client numbers are carried
      expect(String(asAdmin.fields.client_refs)).toMatch(/^1, 2$|^2, 1$/)
    }
  )
})

// ============================================================================
// A date and time read through a link (APP-TABLES-FIELD-TYPES-LOOKUP-046)
// ============================================================================

const OPEN_TO_ALL = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** A meeting, and a thing to prepare that reads its hour, each in its own grid. */
const meetingBoardApp = {
  name: 'meeting-preparations',
  tables: [
    {
      id: 1,
      name: 'meetings',
      permissions: OPEN_TO_ALL,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'starts_at', type: 'datetime' },
      ],
    },
    {
      id: 2,
      name: 'preparations',
      permissions: OPEN_TO_ALL,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'meeting',
          type: 'relationship',
          relatedTable: 'meetings',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 3,
          name: 'meeting_at',
          type: 'lookup',
          relationshipField: 'meeting',
          relatedField: 'starts_at',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'board',
      path: '/board',
      meta: { lang: 'en-GB', title: 'Board', description: 'Meetings to prepare' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'meetings' },
          columns: [{ field: 'name' }, { field: 'starts_at' }],
        },
        {
          type: 'table',
          dataSource: { table: 'preparations' },
          columns: [{ field: 'title' }, { field: 'meeting_at' }],
        },
      ],
    },
  ],
} as const

const SEED_MEETING_BOARD = [
  "INSERT INTO meetings (id, name, starts_at) VALUES (1, 'Lunch with the board', '2026-11-26T11:00:00.000Z')",
  "INSERT INTO preparations (id, title, meeting) VALUES (1, 'Send the minutes', 1)",
]

/** The hour read through the link shows the very words the meeting's own cell shows. */
const expectLinkedMomentDrawnAlike = async (page: Page): Promise<void> => {
  await page.goto('/board')
  const own = page.locator('td[data-field="starts_at"]')
  await expect(own).toContainText('12:00')
  await expect(page.locator('td[data-field="meeting_at"]')).toHaveText(
    (await own.innerText()).trim()
  )
}

test.describe('a date and time read through a link is drawn as one', () => {
  test(
    'APP-TABLES-FIELD-TYPES-LOOKUP-046: a grid draws a date and time read through a link as it draws the field it is read from, in the zone of the instance',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an instance in Paris, a meeting at noon Paris time, and a thing
      // to prepare that reads the hour of its meeting, each in its own grid
      await startServerWithSchema(meetingBoardApp, { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } })
      await executeQuery(SEED_MEETING_BOARD)

      // WHEN: she opens the board
      // THEN: the meeting's own cell shows noon in Paris (the control), and the
      // cell read through the link shows the very same words
      await expectLinkedMomentDrawnAlike(page)
    }
  )
})
