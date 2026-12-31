/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import { expectAtRest, expectInFlight, holdRequests, pressAgain } from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { expectTokenNotBound, isTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Data Table Interactions and Configuration
 *
 * Source: src/domain/models/app/pages/components/data-table.ts
 *
 * Four themes, one section each:
 * - inline editing (APP-PAGES-DATATABLE-011..APP-PAGES-DATATABLE-031)
 * - row selection and bulk actions (APP-PAGES-DATATABLE-015..APP-PAGES-DATATABLE-033)
 * - the full table configuration (APP-PAGES-DATATABLE-034..APP-PAGES-DATATABLE-047)
 * - a table nested in children (APP-PAGES-DATATABLE-048..APP-PAGES-DATATABLE-052)
 * - onRowClick path substitution (APP-PAGES-DATATABLE-053..APP-PAGES-DATATABLE-054)
 *
 * The grid shape space — what happens when an editable cell and a row action land on the same row,
 * across groupBy x onRowClick — is in the sibling cell-editing-and-row-action-coexistence.spec.ts.
 *
 * The create affordance and its permission gate (APP-PAGES-DATATABLE-055, -056, -067, -068, -069)
 * are in the sibling grid-record-creation.spec.ts: it is a WRITE affordance, not one of the themes
 * this file's story statement names.
 */

// ── A row action while its request is on its way ─────────────────────────────
//
// A row action's request takes time, so its button says so and a second press sends nothing. Only
// the pressed row's button may lock: the same action on another row stays usable. Each spec holds
// the pressed row's request.

/** An orders grid whose rows carry a Mark Shipped action. */
const shippingDeskApp = {
  name: 'shipping-desk',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'order_number', type: 'single-line-text' },
        { name: 'customer', type: 'single-line-text' },
        { name: 'status', type: 'single-select', options: ['pending', 'shipped'] },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'shipping',
      path: '/shipping',
      meta: { lang: 'en-GB', title: 'Shipping desk', description: 'Ship the open orders' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders', sort: [{ field: 'order_number', direction: 'asc' }] },
          columns: [
            { field: 'order_number', label: 'Order #' },
            { field: 'customer', label: 'Customer' },
            { field: 'status', label: 'Status' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Mark Shipped',
                  icon: 'truck',
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'orders',
                    data: { status: 'shipped' },
                    onSuccess: { toast: { message: 'Order shipped', variant: 'success' } },
                    onError: { toast: { message: 'Could not ship the order', variant: 'error' } },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const SHIPPING_ROWS = [
  "INSERT INTO orders (id, order_number, customer, status) VALUES (101, 'ORD-101', 'Atelier Dupont', 'pending')",
  "INSERT INTO orders (id, order_number, customer, status) VALUES (102, 'ORD-102', 'Boulangerie Martin', 'pending')",
]

/** The Mark Shipped button of the row for `orderNumber`, whatever it currently reads. */
const shipButtonOf = (page: Page, orderNumber: string) =>
  page
    .locator('tbody tr[data-row-id]', { hasText: orderNumber })
    .getByRole('button', { name: /Mark Shipped|Saving/ })

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: Interactions and Configuration', () => {
  // ── Inline editing: APP-PAGES-DATATABLE-011..APP-PAGES-DATATABLE-031 ──

  test(
    'APP-PAGES-DATATABLE-011: editable true enables inline editing for a column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with editable columns
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows for inline editing
      await executeQuery([
        "INSERT INTO orders (name, status) VALUES ('Order Alpha', 'pending')",
        "INSERT INTO orders (name, status) VALUES ('Order Beta', 'shipped')",
      ])

      // WHEN: clicking on an editable cell
      await page.goto('/orders')
      const nameCell = page
        .locator('td[data-field="name"], [role="cell"][data-field="name"]')
        .first()
      await expect(nameCell).toContainText('Order Alpha')
      await nameCell.dblclick()

      // THEN: an inline input should appear for editing
      const input = nameCell.locator('input, textarea, [contenteditable="true"]')
      await expect(input).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-012: editable false overrides table-level edit permission',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with id column explicitly non-editable
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'id', type: 'integer' },
              { name: 'name', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'id', editable: false },
                  { field: 'name', editable: true },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows
      await executeQuery([
        "INSERT INTO orders (id, name) VALUES (100, 'Order Alpha')",
        "INSERT INTO orders (id, name) VALUES (200, 'Order Beta')",
      ])

      // WHEN: attempting to click on the non-editable id cell
      await page.goto('/orders')
      const idCell = page.locator('td[data-field="id"], [role="cell"][data-field="id"]').first()
      await expect(idCell).toContainText('100')
      await idCell.dblclick()

      // THEN: no input should appear for the non-editable column
      const input = idCell.locator('input, textarea, [contenteditable="true"]')
      await expect(input).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-013: editable defaults follow table-level field permissions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a table with update permission restricted to admin only
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'orders',
            // `read: 'all'` is load-bearing. Table permissions are deny-by-default per operation,
            // so declaring only `update` would also withhold READ: the member's records fetch would
            // answer 404 (anti-enumeration), the grid would render "No records found", and the
            // criterion in the title — that a non-admin sees the row but gets no editor — would
            // never be reached.
            //
            // The assertion below is `toHaveCount(0)` on an editor input, and with no cell on the
            // page that passes trivially. A permission premise that silently removes the subject
            // turns a deny-assertion into a tautology, so the fixture has to grant everything
            // EXCEPT the capability under test.
            permissions: { read: 'all', update: ['admin'] },
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            // POSITIVE CONTROL for the criterion. Identical in every respect —
            // same field, same absence of an explicit `editable` on the column —
            // except that `update` is granted to everyone. Without it the test
            // passes whenever the default is "never editable", which would
            // satisfy the assertion while disproving the title: the default is
            // supposed to FOLLOW the permission, not ignore it in both
            // directions.
            name: 'orders_open',
            permissions: { read: 'all', update: 'all' },
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name' }],
              },
            ],
          },
          {
            name: 'orders-open',
            path: '/orders-open',
            meta: { lang: 'en-US', title: 'Orders open', description: 'Orders open' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders_open' },
                columns: [{ field: 'name' }],
              },
            ],
          },
        ],
      })

      // Insert test rows
      await executeQuery("INSERT INTO orders (name) VALUES ('Order Alpha')")
      await executeQuery("INSERT INTO orders_open (name) VALUES ('Order Beta')")

      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'memberpass123',
        name: 'Member User',
      })

      // WHEN: a non-admin user views the table and tries to edit
      await page.goto('/orders')
      const nameCell = page
        .locator('td[data-field="name"], [role="cell"][data-field="name"]')
        .first()
      await expect(nameCell).toContainText('Order Alpha')
      await nameCell.dblclick()

      // THEN: editing should not be enabled (no input appears)
      const input = nameCell.locator('input, textarea, [contenteditable="true"]')
      await expect(input).toHaveCount(0)

      // POSITIVE CONTROL: the SAME member, the SAME column shape, on a table
      // whose `update` is granted to everyone — an editor DOES open. This is
      // what makes the absence above mean "the permission was honoured" rather
      // than "inline editing never happens by default", which would satisfy the
      // assertion while contradicting the criterion.
      //
      // The default is derived from the table's permissions
      // (`ColumnSchema.editable`, "Allow inline editing (default: from table
      // permissions)").
      await page.goto('/orders-open')
      const openCell = page
        .locator('td[data-field="name"], [role="cell"][data-field="name"]')
        .first()
      await expect(openCell).toContainText('Order Beta')
      await openCell.dblclick()
      await expect(openCell.locator('input, textarea, [contenteditable="true"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-014: editing respects field type text input dropdown date picker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with different field types all marked editable
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-select', options: ['pending', 'shipped'] },
              { name: 'date', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                  { field: 'date', editable: true },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows with different field values
      await executeQuery([
        "INSERT INTO orders (name, status, date) VALUES ('Order Alpha', 'pending', '2025-01-15')",
        "INSERT INTO orders (name, status, date) VALUES ('Order Beta', 'shipped', '2025-02-20')",
      ])

      // WHEN: clicking on the select-type status cell
      await page.goto('/orders')
      const statusCell = page
        .locator('td[data-field="status"], [role="cell"][data-field="status"]')
        .first()
      await expect(statusCell).toContainText('pending')
      await statusCell.dblclick()

      // THEN: a dropdown/select should appear (not a text input)
      const select = statusCell.locator('select, [role="listbox"], [role="combobox"]')
      await expect(select).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-031: inline edit change persisted to database after confirmation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with editable columns and existing data
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                ],
              },
            ],
          },
        ],
      })

      // Insert test row
      await executeQuery("INSERT INTO orders (name, status) VALUES ('Order Alpha', 'pending')")

      // WHEN: double-clicking a cell, editing the value, and confirming
      await page.goto('/orders')
      const nameCell = page
        .locator('td[data-field="name"], [role="cell"][data-field="name"]')
        .first()
      await expect(nameCell).toContainText('Order Alpha')
      await nameCell.dblclick()

      const input = nameCell.locator('input, textarea, [contenteditable="true"]')
      await expect(input).toBeVisible()
      await input.clear()
      await input.fill('Order Alpha Updated')
      await input.press('Enter')

      // THEN: the updated value should be persisted in the database. Enter
      // commits over the API and keeps the page — the cell cursor survives —
      // so the write is AWAITED rather than assumed to have landed by the time
      // the keystroke returns.
      await expect(async () => {
        const result = await executeQuery('SELECT name FROM orders WHERE id = 1')
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0].name).toBe('Order Alpha Updated')
      }).toPass({ timeout: 10_000 })
    }
  )

  // ── Row selection and bulk actions: APP-PAGES-DATATABLE-015..APP-PAGES-DATATABLE-033 ──

  test(
    'APP-PAGES-DATATABLE-015: selection mode multiple shows checkbox column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with multiple selection mode and checkboxes
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                selection: { mode: 'multiple', showCheckboxes: true },
              },
            ],
          },
        ],
      })

      // Insert test rows for selection
      await executeQuery([
        "INSERT INTO orders (name) VALUES ('Order Alpha')",
        "INSERT INTO orders (name) VALUES ('Order Beta')",
        "INSERT INTO orders (name) VALUES ('Order Gamma')",
      ])

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: checkbox column should be visible in each row.
      // The table island SSR-renders the header skeleton (master-select
      // checkbox); row checkboxes only appear after the client mounts and the
      // rows fetch completes. Wait for hydration first, then use an
      // auto-retrying poll so the count check waits for the row checkboxes.
      await waitForIslandReady(page, '[data-island="table"]')
      const checkboxes = page.locator('input[type="checkbox"]')
      await expect(checkboxes.first()).toBeVisible()
      // Should have header checkbox + 3 row checkboxes
      await expect.poll(async () => await checkboxes.count()).toBeGreaterThanOrEqual(4)
    }
  )

  test(
    'APP-PAGES-DATATABLE-016: selection mode single allows one row selection at a time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with single selection mode
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                selection: { mode: 'single' },
              },
            ],
          },
        ],
      })

      // Insert test rows for selection
      await executeQuery([
        "INSERT INTO orders (name) VALUES ('Order Alpha')",
        "INSERT INTO orders (name) VALUES ('Order Beta')",
      ])

      // WHEN: clicking on a row
      await page.goto('/orders')
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(rows).toHaveCount(2)
      const firstRow = rows.first()
      await firstRow.click()

      // THEN: the row should be selected (highlighted/marked)
      await expect(firstRow).toHaveAttribute('aria-selected', 'true')
    }
  )

  test(
    'APP-PAGES-DATATABLE-017: bulkActions appear when rows are selected',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with bulk actions configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                selection: { mode: 'multiple', showCheckboxes: true },
                bulkActions: [
                  {
                    label: 'Delete Selected',
                    icon: 'trash',
                    action: { type: 'crud', operation: 'delete', table: 'orders' },
                  },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows for bulk action testing
      await executeQuery([
        "INSERT INTO orders (name) VALUES ('Order Alpha')",
        "INSERT INTO orders (name) VALUES ('Order Beta')",
        "INSERT INTO orders (name) VALUES ('Order Gamma')",
      ])

      // WHEN: navigating to the page (no rows selected yet)
      await page.goto('/orders')

      // THEN: bulk actions should NOT be visible before selection
      await expect(page.getByText('Delete Selected')).toBeHidden()

      // WHEN: selecting a row via checkbox
      const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
      await firstCheckbox.check()

      // THEN: bulk actions should become visible
      await expect(page.getByText('Delete Selected')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-018: confirm shows confirmation dialog with count substituted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with bulk action requiring confirmation
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                selection: { mode: 'multiple', showCheckboxes: true },
                bulkActions: [
                  {
                    label: 'Mark Shipped',
                    action: { type: 'crud', operation: 'update', table: 'orders' },
                    confirm: 'Mark {count} orders as shipped?',
                  },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows for confirmation test
      await executeQuery([
        "INSERT INTO orders (name) VALUES ('Order Alpha')",
        "INSERT INTO orders (name) VALUES ('Order Beta')",
      ])

      // WHEN: selecting rows and clicking the bulk action
      await page.goto('/orders')
      const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
      await firstCheckbox.check()
      await page.getByText('Mark Shipped').click()

      // THEN: confirmation dialog should show with {count} replaced by actual count
      await expect(page.locator('text=Mark 1 orders as shipped?')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-019: bulk actions reuse ActionSchema crud auth filter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with multiple bulk actions of different types
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                selection: { mode: 'multiple', showCheckboxes: true },
                bulkActions: [
                  {
                    label: 'Update',
                    action: { type: 'crud', operation: 'update', table: 'orders' },
                  },
                  {
                    label: 'Delete',
                    action: { type: 'crud', operation: 'delete', table: 'orders' },
                  },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows for bulk action testing
      await executeQuery([
        "INSERT INTO orders (name) VALUES ('Order Alpha')",
        "INSERT INTO orders (name) VALUES ('Order Beta')",
      ])

      // WHEN: selecting rows to reveal bulk actions
      await page.goto('/orders')
      const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
      await firstCheckbox.check()

      // THEN: both bulk action buttons should be visible with correct labels
      await expect(page.getByText('Update')).toBeVisible()
      await expect(page.getByText('Delete')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-032: executing bulk delete removes selected records from database',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with bulk delete action and existing records
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                selection: { mode: 'multiple', showCheckboxes: true },
                bulkActions: [
                  {
                    label: 'Delete Selected',
                    icon: 'trash',
                    action: { type: 'crud', operation: 'delete', table: 'orders' },
                    confirm: 'Delete {count} orders?',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO orders (name) VALUES ('Order Alpha')",
        "INSERT INTO orders (name) VALUES ('Order Beta')",
        "INSERT INTO orders (name) VALUES ('Order Gamma')",
      ])

      // WHEN: selecting rows, clicking delete, and confirming
      await page.goto('/orders')
      const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
      await firstCheckbox.check()
      await page.getByText('Delete Selected').click()
      await expect(page.locator('text=Delete 1 orders?')).toBeVisible()
      // Confirm the deletion
      await page.getByRole('button', { name: /confirm|yes|ok|delete/i }).click()

      // THEN: the selected record is soft-deleted in the database. The row
      // leaves the grid before the answer (an optimistic delete, DEC-1667), so
      // it is no write barrier: the database is read until the delete lands.
      await expect
        .poll(async () => {
          const rows = (await executeQuery('SELECT deleted_at FROM orders WHERE id = 1')).rows
          return rows[0]?.deleted_at ?? null
        })
        .not.toBeNull()
      await expect(page.locator('tbody')).not.toContainText('Order Alpha')
      const result = await executeQuery('SELECT deleted_at FROM orders WHERE id = 1')
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0].deleted_at).not.toBeNull()
    }
  )

  test(
    'APP-PAGES-DATATABLE-033: executing bulk update persists changes to database',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with bulk update action and existing records
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                selection: { mode: 'multiple', showCheckboxes: true },
                bulkActions: [
                  {
                    label: 'Mark Shipped',
                    action: {
                      type: 'crud',
                      operation: 'update',
                      table: 'orders',
                      data: { status: 'shipped' },
                    },
                    confirm: 'Mark {count} orders as shipped?',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO orders (name, status) VALUES ('Order Alpha', 'pending')",
        "INSERT INTO orders (name, status) VALUES ('Order Beta', 'pending')",
      ])

      // WHEN: selecting rows, clicking update, and confirming
      await page.goto('/orders')
      const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
      await firstCheckbox.check()
      await page.getByText('Mark Shipped').click()
      await expect(page.locator('text=Mark 1 orders as shipped?')).toBeVisible()
      // Confirm the update
      await page.getByRole('button', { name: /confirm|yes|ok|mark/i }).click()

      // THEN: the selected record is updated in the database. The grid shows
      // the new value before the answer (an optimistic edit, DEC-1667), so it
      // is no write barrier: the database is read until the update lands.
      await expect
        .poll(
          async () => (await executeQuery('SELECT status FROM orders WHERE id = 1')).rows[0]?.status
        )
        .toBe('shipped')
      await expect(page.locator('tbody')).toContainText('shipped')
      const result = await executeQuery('SELECT status FROM orders WHERE id = 1')
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0].status).toBe('shipped')
    }
  )

  // ── The full table configuration: APP-PAGES-DATATABLE-034..APP-PAGES-DATATABLE-047 ──

  // Schema-compliant base config used by most tests below.
  // Field names use snake_case (FieldNameSchema requires lowercase + underscores).
  const fullTableSchema = {
    name: 'data-table-test-app',
    tables: [
      {
        name: 'orders',
        fields: [
          { name: 'order_number', type: 'single-line-text' },
          { name: 'customer', type: 'single-line-text' },
          { name: 'amount', type: 'integer' },
          { name: 'quantity', type: 'integer' },
          {
            name: 'status',
            type: 'single-select',
            options: ['pending', 'shipped', 'delivered', 'cancelled'],
          },
          { name: 'created_at', type: 'datetime' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'orders-admin',
        path: '/admin/orders',
        components: [
          {
            type: 'table',
            dataSource: {
              table: 'orders',
              filter: [{ field: 'status', operator: 'neq', value: 'cancelled' }],
              sort: [{ field: 'created_at', direction: 'desc' }],
            },
            // Component-level pagination supports pageSize + position
            pagination: { pageSize: 25, position: 'bottom' },
            columns: [
              { field: 'order_number', label: 'Order #' },
              { field: 'customer', label: 'Customer' },
              { field: 'amount', label: 'Amount', format: 'currency' },
              {
                field: 'status',
                label: 'Status',
                cellStyle: [
                  { when: { eq: 'shipped' }, className: 'bg-green-50 text-green-700' },
                  { when: { eq: 'cancelled' }, className: 'bg-red-50 text-red-400' },
                ],
              },
              // Action column — discriminator is `type: 'actions'` (NOT `field: 'actions'`)
              {
                type: 'actions',
                label: 'Actions',
                actions: [
                  {
                    label: 'Mark Shipped',
                    icon: 'truck',
                    action: {
                      type: 'crud',
                      operation: 'update',
                      table: 'orders',
                      data: { status: 'shipped' },
                      onSuccess: { toast: { message: 'Order Shipped', variant: 'success' } },
                      onError: { toast: { message: 'Update Failed', variant: 'error' } },
                    },
                  },
                ],
              },
            ],
            selection: { mode: 'multiple', showCheckboxes: true },
            bulkActions: [
              {
                label: 'Mark Shipped',
                icon: 'truck',
                confirm: 'Mark {count} orders as shipped?',
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'orders',
                  data: { status: 'shipped' },
                  onSuccess: { toast: { message: 'Bulk Update Complete', variant: 'success' } },
                  onError: { toast: { message: 'Bulk Update Failed', variant: 'error' } },
                },
              },
              // Deliberately writes `created_at`, an engine-managed readonly
              // column, so the bulk-update route refuses the whole request with
              // 400 VALIDATION_ERROR (validateUpdateReadonlyFields). This is
              // what lets the `onError.toast` assertion below run against a REAL
              // refusal response rather than a fabricated network failure.
              {
                label: 'Backdate Selected',
                confirm: 'Backdate {count} orders?',
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'orders',
                  data: { created_at: '2020-01-01 00:00:00' },
                  onSuccess: { toast: { message: 'Backdate Complete', variant: 'success' } },
                  onError: { toast: { message: 'Backdate Refused', variant: 'error' } },
                },
              },
            ],
            emptyMessage: 'No orders found',
            striped: true,
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-DATATABLE-034: full data table renders with all configured features',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A server with a fully configured data table and seeded order data
      await startServerWithSchema(fullTableSchema)
      await executeQuery([
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-001', 'Alice Corp', 250, 5, 'pending', '2025-06-01 10:00:00')",
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-002', 'Bob LLC', 1200, 12, 'shipped', '2025-06-02 14:30:00')",
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-003', 'Carol Inc', 800, 8, 'delivered', '2025-06-03 09:15:00')",
      ])

      // WHEN: User navigates to the orders admin page
      await page.goto('/admin/orders')

      // THEN: the data table component is rendered with column headers and rows
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Order #' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Customer' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Amount' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()
      // All 3 non-cancelled orders should be rendered (filter excludes cancelled)
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(rows).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-035: dataSource.filter pre-filters rows server-side',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A data table with filter status != cancelled, and both cancelled/non-cancelled orders
      await startServerWithSchema(fullTableSchema)
      await executeQuery([
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-010', 'Active Order Co', 500, 2, 'pending', '2025-06-01 10:00:00')",
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-011', 'Shipped Order Co', 300, 1, 'shipped', '2025-06-02 11:00:00')",
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-012', 'Cancelled Order Co', 999, 50, 'cancelled', '2025-06-03 12:00:00')",
      ])

      // WHEN: User navigates to the orders admin page
      await page.goto('/admin/orders')

      // THEN: Only non-cancelled orders appear (2 rows, not 3)
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(rows).toHaveCount(2)
      await expect(page.getByText('Active Order Co')).toBeVisible()
      await expect(page.getByText('Shipped Order Co')).toBeVisible()
      // Cancelled order should NOT appear in the table
      await expect(page.getByText('Cancelled Order Co')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DATATABLE-036: dataSource.sort applies default sort order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A data table sorted by created_at desc, with orders inserted in ascending date order
      await startServerWithSchema(fullTableSchema)
      await executeQuery([
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-FIRST', 'Oldest Customer', 100, 1, 'pending', '2025-01-01 08:00:00')",
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-MIDDLE', 'Middle Customer', 200, 2, 'shipped', '2025-06-15 12:00:00')",
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-LAST', 'Newest Customer', 300, 3, 'delivered', '2025-12-31 23:59:00')",
      ])

      // WHEN: User navigates to the orders admin page
      await page.goto('/admin/orders')

      // THEN: The first row should be the newest order (desc sort on created_at)
      const firstRow = page.locator('tbody tr[data-row-id]').first()
      await expect(firstRow).toContainText('Newest Customer')
      // The last row should be the oldest order
      const lastRow = page.locator('tbody tr[data-row-id]').last()
      await expect(lastRow).toContainText('Oldest Customer')
    }
  )

  test(
    'APP-PAGES-DATATABLE-037: pagination controls initial page size',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A data table with pageSize 25 and 30 non-cancelled orders
      // Note: pagination lives at the component-level (DataTablePaginationSchema),
      // not under dataSource (PaginationSchema does not support position).
      await startServerWithSchema(fullTableSchema)
      const insertQueries = Array.from(
        { length: 30 },
        (_, i) =>
          `INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-${String(i + 1).padStart(3, '0')}', 'Customer ${i + 1}', ${(i + 1) * 100}, ${i + 1}, 'pending', '2025-06-${String((i % 28) + 1).padStart(2, '0')} 10:00:00')`
      )
      await executeQuery(insertQueries)

      // WHEN: User navigates to the orders admin page
      await page.goto('/admin/orders')

      // THEN: Only 25 rows are visible (first page), not all 30
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(rows).toHaveCount(25)
      // Pagination controls should be visible to navigate to next page
      await expect(page.getByRole('button', { name: /next/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-038: action column renders action buttons per row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A data table with an action column (Mark Shipped) and seeded data
      await startServerWithSchema(fullTableSchema)
      await executeQuery([
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-050', 'Action Test Co', 750, 3, 'pending', '2025-06-10 10:00:00')",
      ])

      // WHEN: User navigates to the orders admin page
      await page.goto('/admin/orders')

      // THEN: The first data row has the Mark Shipped action button
      const firstRow = page.locator('tbody tr[data-row-id]').first()
      await expect(firstRow.getByRole('button', { name: 'Mark Shipped' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-039: action.onSuccess.toast displays success notification',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A data table with Mark Shipped action that shows success toast on success
      await startServerWithSchema(fullTableSchema)
      await executeQuery([
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-060', 'Toast Test Co', 400, 2, 'pending', '2025-06-10 10:00:00')",
      ])

      // WHEN: User clicks the Mark Shipped action button on the first row
      await page.goto('/admin/orders')
      const firstRow = page.locator('tbody tr[data-row-id]').first()
      await firstRow.getByRole('button', { name: 'Mark Shipped' }).click()

      // THEN: A success toast notification appears with the configured message
      await expect(page.getByText('Order Shipped')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-047: bulkActions with confirmation and toasts work',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A data table with bulk action support and multiple selectable rows
      await startServerWithSchema(fullTableSchema)
      await executeQuery([
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-120', 'Bulk Co A', 100, 1, 'pending', '2025-06-01 10:00:00')",
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-121', 'Bulk Co B', 200, 2, 'pending', '2025-06-02 10:00:00')",
        "INSERT INTO orders (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-122', 'Bulk Co C', 300, 3, 'pending', '2025-06-03 10:00:00')",
      ])

      // WHEN: User selects 2 rows and triggers the bulk action
      await page.goto('/admin/orders')
      // Record what the bulk endpoint actually answered, so the toast
      // assertions below are pinned to real response statuses rather than
      // merely to "something went wrong somewhere".
      let lastBulkUpdateStatus = 0
      page.on('response', (response) => {
        if (response.url().includes('/records/bulk-update')) {
          lastBulkUpdateStatus = response.status()
        }
      })
      // The bulk-action button has the same label as the per-row action ("Mark Shipped"),
      // so we scope to the toolbar/bulk-actions area to avoid clicking a row action.
      const checkboxes = page.locator('tbody input[type="checkbox"]')
      await checkboxes.nth(0).check() // First data row
      await checkboxes.nth(1).check() // Second data row
      // Click the bulk Mark Shipped button (in the selection, in the grid's bottom bar)
      await page
        .locator('[data-slot="data-table-bulk-actions"]')
        .getByRole('button', { name: 'Mark Shipped' })
        .click()

      // THEN: Confirmation dialog appears with the count of selected orders
      await expect(page.getByText(/Mark 2 orders as shipped/)).toBeVisible()

      // Stamp the live document so the assertions below can prove the bulk
      // action completed WITHOUT a page navigation — a full-page load would
      // discard this marker along with any toast the island had rendered.
      await page.evaluate(() => {
        ;(window as unknown as Record<string, unknown>)['__bulkActionPageMarker'] = 'alive'
      })

      // WHEN: The user confirms
      await page.getByRole('button', { name: 'Confirm', exact: true }).click()

      // THEN: The configured onSuccess toast is rendered, carrying its variant.
      // Asserting the toast element (not merely its text) is what makes this
      // fail against an implementation that never calls `renderToast`.
      const toaster = page.locator('[data-sonner-toaster]')
      await expect(toaster.locator('[data-toast][data-variant="success"]')).toHaveText(
        'Bulk Update Complete'
      )
      // AND: it was driven by a real 200 from the bulk endpoint — not by a 302
      // to a redirect target, which a `_redirect` in the body would produce
      expect(lastBulkUpdateStatus).toBe(200)

      // AND: the page was never navigated — the table refreshed in place
      expect(
        await page.evaluate(
          () => (window as unknown as Record<string, unknown>)['__bulkActionPageMarker']
        )
      ).toBe('alive')

      // AND: the write landed on exactly the two selected rows, and the
      // refreshed table shows it without a reload. The table sorts
      // `created_at DESC`, so the first two checkboxes are the two NEWEST
      // orders — ORD-122 and ORD-121 — leaving ORD-120 untouched.
      const updated = await executeQuery('SELECT order_number, status FROM orders ORDER BY id')
      expect(updated.rows.map((row) => `${row.order_number}:${row.status}`)).toEqual([
        'ORD-120:pending',
        'ORD-121:shipped',
        'ORD-122:shipped',
      ])
      await expect(page.locator('tbody')).toContainText('shipped')

      // WHEN: The user runs a bulk action the route refuses — writing the engine-managed readonly
      // `created_at` column returns 400
      await page.getByRole('button', { name: 'Backdate Selected' }).click()
      await expect(page.getByText(/Backdate 2 orders/)).toBeVisible()
      await page.getByRole('button', { name: 'Confirm', exact: true }).click()

      // THEN: the configured onError toast is rendered against that real 4xx.
      // Read at the message node, not at the toast element: an error toast
      // never expires, so it carries a dismiss control whose label joins the
      // element's own `textContent`. The matcher stays EXACT — the message node
      // exists precisely so exactness survives the control.
      await expect(
        toaster.locator('[data-toast][data-variant="error"] [data-toast-message]')
      ).toHaveText('Backdate Refused')
      // AND: the refusal really was the route's readonly-column 400,
      // so the error toast is proven against a genuine response — not against a
      // network error or a route that never existed
      expect(lastBulkUpdateStatus).toBe(400)
      // AND: no success toast was emitted for the refused action
      await expect(toaster.getByText('Backdate Complete')).toHaveCount(0)

      // AND: the refusal was atomic — created_at is untouched on every row
      const backdated = await executeQuery(
        "SELECT COUNT(*) AS count FROM orders WHERE created_at < '2021-01-01 00:00:00'"
      )
      expect(Number(backdated.rows[0].count)).toBe(0)
    }
  )

  // ── A table nested in children: APP-PAGES-DATATABLE-048..APP-PAGES-DATATABLE-052 ──

  // Schema-compliant nested config. Field names use snake_case
  // (FieldNameSchema requires lowercase + underscores).
  const nestedSchema = {
    name: 'nested-data-table-test-app',
    tables: [
      {
        name: 'tasks',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'status', type: 'single-select', options: ['todo', 'in-progress', 'done'] },
          { name: 'priority', type: 'single-select', options: ['low', 'medium', 'high'] },
          { name: 'due_date', type: 'datetime' },
          { name: 'assignee', type: 'single-line-text' },
          { name: 'estimate', type: 'integer' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '100',
        name: 'project-dashboard',
        path: '/projects/:id',
        components: [
          {
            type: 'container',
            element: 'section',
            children: [
              // The search box, composed beside the nested grid: it publishes
              // its query on the `tasks` channel the grid subscribes to.
              {
                type: 'search-input',
                placeholder: 'Search tasks...',
                publishes: { bindTo: 'tasks', param: 'q' },
              },
              {
                type: 'table',
                dataSource: {
                  table: 'tasks',
                  filter: [{ field: 'status', operator: 'neq', value: 'done' }],
                  sort: [{ field: 'priority', direction: 'asc' }],
                  pagination: { pageSize: 10 },
                  bindTo: 'tasks',
                  sharedFilter: {},
                },
                columns: [
                  { field: 'title', label: 'Task' },
                  { field: 'status', label: 'Status' },
                  { field: 'priority', label: 'Priority' },
                  { field: 'due_date', label: 'Due Date', format: 'relative-date' },
                  // Action column — schema discriminator is `type: 'actions'`
                  {
                    type: 'actions',
                    label: 'Actions',
                    actions: [
                      {
                        label: 'Complete',
                        icon: 'check',
                        action: {
                          type: 'crud',
                          operation: 'update',
                          table: 'tasks',
                          data: { status: 'done' },
                          onSuccess: { toast: { message: 'Task Completed', variant: 'success' } },
                          onError: {
                            toast: { message: 'Error completing task', variant: 'error' },
                          },
                        },
                      },
                      {
                        label: 'Remove',
                        icon: 'x',
                        confirm: 'Remove this task?',
                        action: {
                          type: 'crud',
                          operation: 'delete',
                          table: 'tasks',
                          onSuccess: { toast: { message: 'Task Removed', variant: 'success' } },
                          onError: { toast: { message: 'Error removing task', variant: 'error' } },
                        },
                      },
                    ],
                  },
                ],
                selection: { mode: 'multiple', showCheckboxes: true },
                bulkActions: [
                  {
                    label: 'Complete All',
                    icon: 'check-circle',
                    confirm: 'Complete {count} tasks?',
                    action: {
                      type: 'crud',
                      operation: 'update',
                      table: 'tasks',
                      data: { status: 'done' },
                      onSuccess: { toast: { message: 'All tasks completed', variant: 'success' } },
                      onError: { toast: { message: 'Error completing tasks', variant: 'error' } },
                    },
                  },
                ],
                summary: [
                  // Use existing fields from the table for aggregation
                  { field: 'title', function: 'count', label: 'Total Tasks' },
                  { field: 'estimate', function: 'avg', label: 'Avg Estimate' },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-DATATABLE-048: data table renders correctly as child of container section',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A data table nested inside a section component, with seeded task data
      await startServerWithSchema(nestedSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Design mockups', 'todo', 'high', '2025-07-01 10:00:00', 'Alice', 8)",
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Write API docs', 'in-progress', 'medium', '2025-07-15 10:00:00', 'Bob', 4)",
      ])

      // WHEN: User navigates to the project dashboard
      // The page path uses :id parameter — pass any value
      await page.goto('/projects/1')

      // THEN: The data table is rendered inside the parent <section> container
      await expect(page.locator('section [data-component-type="data-table"]')).toBeVisible()
      // Column headers from the nested table are present
      await expect(page.getByRole('columnheader', { name: 'Task' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Priority' })).toBeVisible()
      // Rows display seeded task data
      await expect(page.getByText('Design mockups')).toBeVisible()
      await expect(page.getByText('Write API docs')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-049: all data table features work inside nested children context',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A nested data table subscribed to a search box beside it, with seeded data
      await startServerWithSchema(nestedSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Build login page', 'todo', 'high', '2025-07-01 10:00:00', 'Alice', 6)",
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Fix navbar bug', 'in-progress', 'low', '2025-07-10 10:00:00', 'Bob', 2)",
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Update tests', 'todo', 'medium', '2025-07-20 10:00:00', 'Carol', 3)",
      ])

      // WHEN: User navigates to the project page
      await page.goto('/projects/1')

      // THEN: The search input is visible and functional within the nested context
      await expect(page.getByPlaceholder('Search tasks...')).toBeVisible()
      // All 3 non-done tasks are visible
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(rows).toHaveCount(3)

      // WHEN: User types in the search box
      await page.getByPlaceholder('Search tasks...').fill('login')
      // Wait for the search box's 250 ms pause
      await page.waitForTimeout(400)

      // THEN: Only matching tasks are shown
      await expect(page.getByText('Build login page')).toBeVisible()
      await expect(page.getByText('Fix navbar bug')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DATATABLE-050: nested dataSource.filter/sort/pagination control server-side queries',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A nested data table filtering out 'done' tasks, sorted by priority desc
      await startServerWithSchema(nestedSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('High priority task', 'todo', 'high', '2025-07-01 10:00:00', 'Alice', 8)",
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Low priority task', 'in-progress', 'low', '2025-07-15 10:00:00', 'Bob', 2)",
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Completed task', 'done', 'high', '2025-06-01 10:00:00', 'Carol', 5)",
      ])

      // WHEN: User navigates to the project page
      await page.goto('/projects/1')

      // THEN: Only non-done tasks appear (2 of 3)
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(rows).toHaveCount(2)
      // Done task is excluded by the filter
      await expect(page.getByText('Completed task')).toBeHidden()
      // First row should be the high-priority task (sorted desc)
      const firstRow = page.locator('tbody tr[data-row-id]').first()
      await expect(firstRow).toContainText('High priority task')
    }
  )

  test(
    'APP-PAGES-DATATABLE-051: nested columns.actions with toast feedback works in children',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A nested data table with Complete and Remove action buttons
      await startServerWithSchema(nestedSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Actionable task', 'todo', 'medium', '2025-07-01 10:00:00', 'Alice', 4)",
      ])

      // WHEN: User navigates and clicks the Complete action
      await page.goto('/projects/1')
      const firstRow = page.locator('tbody tr[data-row-id]').first()
      await expect(firstRow.getByRole('button', { name: 'Complete' })).toBeVisible()
      await expect(firstRow.getByRole('button', { name: 'Remove' })).toBeVisible()
      await firstRow.getByRole('button', { name: 'Complete' }).click()

      // THEN: Success toast is displayed
      await expect(page.getByText('Task Completed')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-052: nested bulkActions with confirmation and toasts work',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A nested data table with bulk action support and multiple tasks
      await startServerWithSchema(nestedSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Bulk task A', 'todo', 'high', '2025-07-01 10:00:00', 'Alice', 3)",
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Bulk task B', 'todo', 'medium', '2025-07-05 10:00:00', 'Bob', 5)",
        "INSERT INTO tasks (title, status, priority, due_date, assignee, estimate) VALUES ('Bulk task C', 'in-progress', 'low', '2025-07-10 10:00:00', 'Carol', 2)",
      ])

      // WHEN: User selects 2 tasks and triggers the Complete All bulk action
      await page.goto('/projects/1')
      const checkboxes = page.locator('tbody input[type="checkbox"]')
      await checkboxes.nth(0).check()
      await checkboxes.nth(1).check()
      await page.getByRole('button', { name: 'Complete All' }).click()

      // THEN: Confirmation dialog shows with count of selected tasks
      await expect(page.getByText(/Complete 2 tasks/)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-053: onRowClick.path substitutes $record.id with the clicked row id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with onRowClick.path using $record.X substitution. NavigateActionSchema.path
      // documents this contract explicitly, and other components (crud-form success redirect,
      // sidebar-filter) honor it too.
      await startServerWithSchema({
        name: 'datatable-row-click-substitution',
        tables: [
          {
            name: 'clients',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'clients-list',
            path: '/clients',
            components: [
              {
                type: 'table',
                dataSource: { table: 'clients', mode: 'list' },
                columns: [{ field: 'name', label: 'Client' }],
                onRowClick: { type: 'navigate', path: '/clients/$record.id' },
              },
            ],
          },
          {
            name: 'client-detail',
            path: '/clients/:id',
            components: [{ type: 'text', element: 'h1', content: 'Detail' }],
          },
        ],
      })

      await executeQuery("INSERT INTO clients (name) VALUES ('Acme')")

      // WHEN: a row is clicked
      await page.goto('/clients')
      const row = page.locator('tbody tr[data-row-id]').first()
      const rowId = await row.getAttribute('data-row-id')
      await row.click()

      // THEN: URL contains the substituted id, NOT the literal `$record.id`
      await expect(page).toHaveURL(`/clients/${rowId}`)
      await expect(page).not.toHaveURL(/\$record\.id/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-054: onRowClick.path without $record tokens navigates verbatim',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table whose onRowClick.path is a static URL with no $record tokens (the negative
      // case: a substitution must not strip or rewrite a path that holds no token).
      await startServerWithSchema({
        name: 'datatable-row-click-static',
        tables: [
          {
            name: 'items',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [{ name: 'label', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'items-list',
            path: '/items',
            components: [
              {
                type: 'table',
                dataSource: { table: 'items', mode: 'list' },
                columns: [{ field: 'label', label: 'Label' }],
                onRowClick: { type: 'navigate', path: '/items/new' },
              },
            ],
          },
          {
            name: 'items-new',
            path: '/items/new',
            components: [{ type: 'text', element: 'h1', content: 'New' }],
          },
        ],
      })

      await executeQuery("INSERT INTO items (label) VALUES ('First')")

      // WHEN: a row is clicked
      await page.goto('/items')
      await page.locator('tbody tr[data-row-id]').first().click()

      // THEN: the URL is the static path verbatim
      await expect(page).toHaveURL('/items/new')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying all data table interactions and configuration scenarios work together
  // Generated from 24 @spec tests - see individual @spec tests for exhaustive criteria
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] + pages[] schema (24 distinct table/page pairs, one per @spec).
  // Each test.step navigates to its own page and inserts into its own table.
  // ============================================================================

  test(
    'APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION: user can complete the full data table interactions and configuration workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      request,
    }) => {
      await test.step('Setup: boot server with unioned tables+pages schema covering all 24 scenarios', async () => {
        // All tables grant public access by default so the regression runs
        // anonymously without per-step auth. Table 013 keeps `update: ['admin']`
        // so the member-denied edit test still exercises the permission check.
        const publicPerms = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            // DATATABLE-011
            {
              name: 'orders_011',
              permissions: publicPerms,
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
            },
            // DATATABLE-012
            {
              name: 'orders_012',
              permissions: publicPerms,
              fields: [
                { name: 'order_id', type: 'integer' },
                { name: 'name', type: 'single-line-text' },
              ],
            },
            // DATATABLE-013 - permissions: update admin-only (intentional, tested in step)
            {
              name: 'orders_013',
              permissions: { read: 'all', create: 'all', update: ['admin'], delete: 'all' },
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            // DATATABLE-014
            {
              name: 'orders_014',
              permissions: publicPerms,
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'status', type: 'single-select', options: ['pending', 'shipped'] },
                { name: 'date', type: 'date' },
              ],
            },
            // DATATABLE-031
            {
              name: 'orders_031',
              permissions: publicPerms,
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
            },
            // DATATABLE-015
            {
              name: 'orders_015',
              permissions: publicPerms,
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            // DATATABLE-016
            {
              name: 'orders_016',
              permissions: publicPerms,
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            // DATATABLE-017
            {
              name: 'orders_017',
              permissions: publicPerms,
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            // DATATABLE-018
            {
              name: 'orders_018',
              permissions: publicPerms,
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            // DATATABLE-019
            {
              name: 'orders_019',
              permissions: publicPerms,
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            // DATATABLE-032
            {
              name: 'orders_032',
              permissions: publicPerms,
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            // DATATABLE-033
            {
              name: 'orders_033',
              permissions: publicPerms,
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
            },
            // DATATABLE-034..039, 047 share the full-table shape
            ...(['034', '035', '036', '037', '038', '039', '047'] as const).map((id) => ({
              name: `orders_${id}`,
              permissions: publicPerms,
              fields: [
                { name: 'order_number', type: 'single-line-text' },
                { name: 'customer', type: 'single-line-text' },
                { name: 'amount', type: 'integer' },
                { name: 'quantity', type: 'integer' },
                {
                  name: 'status',
                  type: 'single-select',
                  options: ['pending', 'shipped', 'delivered', 'cancelled'],
                },
                { name: 'created_at', type: 'datetime' },
              ],
            })),
            // DATATABLE-048..052 share the nested-tasks shape
            ...(['048', '049', '050', '051', '052'] as const).map((id) => ({
              name: `tasks_${id}`,
              permissions: publicPerms,
              fields: [
                { name: 'title', type: 'single-line-text' },
                {
                  name: 'status',
                  type: 'single-select',
                  options: ['todo', 'in-progress', 'done'],
                },
                {
                  name: 'priority',
                  type: 'single-select',
                  options: ['low', 'medium', 'high'],
                },
                { name: 'due_date', type: 'datetime' },
                { name: 'assignee', type: 'single-line-text' },
                { name: 'estimate', type: 'integer' },
              ],
            })),
            // DATATABLE-053, 054: onRowClick path substitution.
            {
              name: 'clients_053',
              permissions: publicPerms,
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            {
              name: 'items_054',
              permissions: publicPerms,
              fields: [{ name: 'label', type: 'single-line-text' }],
            },
          ],
          pages: [
            // DATATABLE-011
            {
              name: 'datatable-011',
              path: '/datatable-011',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_011' },
                  columns: [
                    { field: 'name', editable: true },
                    { field: 'status', editable: true },
                  ],
                },
              ],
            },
            // DATATABLE-012
            {
              name: 'datatable-012',
              path: '/datatable-012',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_012' },
                  columns: [
                    { field: 'order_id', editable: false },
                    { field: 'name', editable: true },
                  ],
                },
              ],
            },
            // DATATABLE-013
            {
              name: 'datatable-013',
              path: '/datatable-013',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_013' },
                  columns: [{ field: 'name' }],
                },
              ],
            },
            // DATATABLE-014
            {
              name: 'datatable-014',
              path: '/datatable-014',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_014' },
                  columns: [
                    { field: 'name', editable: true },
                    { field: 'status', editable: true },
                    { field: 'date', editable: true },
                  ],
                },
              ],
            },
            // DATATABLE-031
            {
              name: 'datatable-031',
              path: '/datatable-031',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_031' },
                  columns: [
                    { field: 'name', editable: true },
                    { field: 'status', editable: true },
                  ],
                },
              ],
            },
            // DATATABLE-015
            {
              name: 'datatable-015',
              path: '/datatable-015',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_015' },
                  selection: { mode: 'multiple', showCheckboxes: true },
                },
              ],
            },
            // DATATABLE-016
            {
              name: 'datatable-016',
              path: '/datatable-016',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_016' },
                  selection: { mode: 'single' },
                },
              ],
            },
            // DATATABLE-017
            {
              name: 'datatable-017',
              path: '/datatable-017',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_017' },
                  selection: { mode: 'multiple', showCheckboxes: true },
                  bulkActions: [
                    {
                      label: 'Delete Selected',
                      icon: 'trash',
                      action: { type: 'crud', operation: 'delete', table: 'orders_017' },
                    },
                  ],
                },
              ],
            },
            // DATATABLE-018
            {
              name: 'datatable-018',
              path: '/datatable-018',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_018' },
                  selection: { mode: 'multiple', showCheckboxes: true },
                  bulkActions: [
                    {
                      label: 'Mark Shipped',
                      action: { type: 'crud', operation: 'update', table: 'orders_018' },
                      confirm: 'Mark {count} orders as shipped?',
                    },
                  ],
                },
              ],
            },
            // DATATABLE-019
            {
              name: 'datatable-019',
              path: '/datatable-019',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_019' },
                  selection: { mode: 'multiple', showCheckboxes: true },
                  bulkActions: [
                    {
                      label: 'Update',
                      action: { type: 'crud', operation: 'update', table: 'orders_019' },
                    },
                    {
                      label: 'Delete',
                      action: { type: 'crud', operation: 'delete', table: 'orders_019' },
                    },
                  ],
                },
              ],
            },
            // DATATABLE-032
            {
              name: 'datatable-032',
              path: '/datatable-032',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_032' },
                  selection: { mode: 'multiple', showCheckboxes: true },
                  bulkActions: [
                    {
                      label: 'Delete Selected',
                      icon: 'trash',
                      action: { type: 'crud', operation: 'delete', table: 'orders_032' },
                      confirm: 'Delete {count} orders?',
                    },
                  ],
                },
              ],
            },
            // DATATABLE-033
            {
              name: 'datatable-033',
              path: '/datatable-033',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_033' },
                  selection: { mode: 'multiple', showCheckboxes: true },
                  bulkActions: [
                    {
                      label: 'Mark Shipped',
                      action: {
                        type: 'crud',
                        operation: 'update',
                        table: 'orders_033',
                        data: { status: 'shipped' },
                      },
                      confirm: 'Mark {count} orders as shipped?',
                    },
                  ],
                },
              ],
            },
            // DATATABLE-034..039, 047 - each gets its own full-table-shaped page
            ...(['034', '035', '036', '037', '038', '039', '047'] as const).map((id) => ({
              name: `datatable-${id}`,
              path: `/datatable-${id}`,
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table' as const,
                  dataSource: {
                    table: `orders_${id}`,
                    filter: [{ field: 'status', operator: 'neq' as const, value: 'cancelled' }],
                    sort: [{ field: 'created_at', direction: 'desc' as const }],
                  },
                  pagination: {
                    pageSize: 25,
                    position: 'bottom' as const,
                  },
                  columns: [
                    { field: 'order_number', label: 'Order #' },
                    { field: 'customer', label: 'Customer' },
                    {
                      field: 'amount',
                      label: 'Amount',
                      format: 'currency' as const,
                    },
                    {
                      field: 'status',
                      label: 'Status',
                      cellStyle: [
                        { when: { eq: 'shipped' }, className: 'bg-green-50 text-green-700' },
                        { when: { eq: 'cancelled' }, className: 'bg-red-50 text-red-400' },
                      ],
                    },
                    {
                      type: 'actions' as const,
                      label: 'Actions',
                      actions: [
                        {
                          label: 'Mark Shipped',
                          icon: 'truck',
                          action: {
                            type: 'crud' as const,
                            operation: 'update' as const,
                            table: `orders_${id}`,
                            data: { status: 'shipped' },
                            onSuccess: {
                              toast: { message: 'Order Shipped', variant: 'success' as const },
                            },
                            onError: {
                              toast: { message: 'Update Failed', variant: 'error' as const },
                            },
                          },
                        },
                      ],
                    },
                  ],
                  selection: { mode: 'multiple' as const, showCheckboxes: true },
                  bulkActions: [
                    {
                      label: 'Mark Shipped',
                      icon: 'truck',
                      confirm: 'Mark {count} orders as shipped?',
                      action: {
                        type: 'crud' as const,
                        operation: 'update' as const,
                        table: `orders_${id}`,
                        data: { status: 'shipped' },
                        onSuccess: {
                          toast: {
                            message: 'Bulk Update Complete',
                            variant: 'success' as const,
                          },
                        },
                        onError: {
                          toast: { message: 'Bulk Update Failed', variant: 'error' as const },
                        },
                      },
                    },
                    // Writes the engine-managed readonly `created_at` column, so
                    // the route refuses with 400 — the onError toast's trigger.
                    {
                      label: 'Backdate Selected',
                      confirm: 'Backdate {count} orders?',
                      action: {
                        type: 'crud' as const,
                        operation: 'update' as const,
                        table: `orders_${id}`,
                        data: { created_at: '2020-01-01 00:00:00' },
                        onSuccess: {
                          toast: { message: 'Backdate Complete', variant: 'success' as const },
                        },
                        onError: {
                          toast: { message: 'Backdate Refused', variant: 'error' as const },
                        },
                      },
                    },
                  ],
                  emptyMessage: 'No orders found',
                  striped: true,
                },
              ],
            })),
            // DATATABLE-048..052 - each gets its own nested-tasks page
            ...(['048', '049', '050', '051', '052'] as const).map((id) => ({
              name: `datatable-${id}`,
              path: `/datatable-${id}`,
              meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks' },
              components: [
                {
                  type: 'container' as const,
                  element: 'section' as const,
                  children: [
                    {
                      type: 'search-input' as const,
                      placeholder: 'Search tasks...',
                      publishes: { bindTo: `tasks-${id}`, param: 'q' },
                    },
                    {
                      type: 'table' as const,
                      dataSource: {
                        table: `tasks_${id}`,
                        filter: [{ field: 'status', operator: 'neq' as const, value: 'done' }],
                        sort: [{ field: 'priority', direction: 'asc' as const }],
                        pagination: { pageSize: 10 },
                        bindTo: `tasks-${id}`,
                        sharedFilter: {},
                      },
                      columns: [
                        { field: 'title', label: 'Task' },
                        { field: 'status', label: 'Status' },
                        { field: 'priority', label: 'Priority' },
                        {
                          field: 'due_date',
                          label: 'Due Date',
                          format: 'relative-date' as const,
                        },
                        {
                          type: 'actions' as const,
                          label: 'Actions',
                          actions: [
                            {
                              label: 'Complete',
                              icon: 'check',
                              action: {
                                type: 'crud' as const,
                                operation: 'update' as const,
                                table: `tasks_${id}`,
                                data: { status: 'done' },
                                onSuccess: {
                                  toast: {
                                    message: 'Task Completed',
                                    variant: 'success' as const,
                                  },
                                },
                                onError: {
                                  toast: {
                                    message: 'Error completing task',
                                    variant: 'error' as const,
                                  },
                                },
                              },
                            },
                            {
                              label: 'Remove',
                              icon: 'x',
                              confirm: 'Remove this task?',
                              action: {
                                type: 'crud' as const,
                                operation: 'delete' as const,
                                table: `tasks_${id}`,
                                onSuccess: {
                                  toast: {
                                    message: 'Task Removed',
                                    variant: 'success' as const,
                                  },
                                },
                                onError: {
                                  toast: {
                                    message: 'Error removing task',
                                    variant: 'error' as const,
                                  },
                                },
                              },
                            },
                          ],
                        },
                      ],
                      selection: { mode: 'multiple' as const, showCheckboxes: true },
                      bulkActions: [
                        {
                          label: 'Complete All',
                          icon: 'check-circle',
                          confirm: 'Complete {count} tasks?',
                          action: {
                            type: 'crud' as const,
                            operation: 'update' as const,
                            table: `tasks_${id}`,
                            data: { status: 'done' },
                            onSuccess: {
                              toast: {
                                message: 'All tasks completed',
                                variant: 'success' as const,
                              },
                            },
                            onError: {
                              toast: {
                                message: 'Error completing tasks',
                                variant: 'error' as const,
                              },
                            },
                          },
                        },
                      ],
                      summary: [
                        { field: 'title', function: 'count' as const, label: 'Total Tasks' },
                        { field: 'estimate', function: 'avg' as const, label: 'Avg Estimate' },
                      ],
                    },
                  ],
                },
              ],
            })),
            // DATATABLE-053: list with $record.id substitution.
            {
              name: 'datatable-053',
              path: '/datatable-053',
              components: [
                {
                  type: 'table' as const,
                  dataSource: { table: 'clients_053', mode: 'list' as const },
                  columns: [{ field: 'name', label: 'Client' }],
                  onRowClick: { type: 'navigate' as const, path: '/datatable-053/$record.id' },
                },
              ],
            },
            {
              name: 'datatable-053-detail',
              path: '/datatable-053/:id',
              components: [{ type: 'text' as const, element: 'h1' as const, content: 'Detail' }],
            },
            // DATATABLE-054: list with static onRowClick path.
            {
              name: 'datatable-054',
              path: '/datatable-054',
              components: [
                {
                  type: 'table' as const,
                  dataSource: { table: 'items_054', mode: 'list' as const },
                  columns: [{ field: 'label', label: 'Label' }],
                  onRowClick: { type: 'navigate' as const, path: '/datatable-054/new' },
                },
              ],
            },
            {
              name: 'datatable-054-new',
              path: '/datatable-054/new',
              components: [{ type: 'text' as const, element: 'h1' as const, content: 'New' }],
            },
          ],
        })
      })

      await test.step('Sign in as admin so subsequent steps have full table access', async () => {
        await createAuthenticatedAdmin({
          email: 'regression-admin@example.com',
          password: 'adminPass123',
          name: 'Regression Admin',
        })
      })

      await test.step('APP-PAGES-DATATABLE-011: Editable true enables inline editing for a column', async () => {
        // Insert test rows for inline editing
        await executeQuery([
          "INSERT INTO orders_011 (name, status) VALUES ('Order Alpha', 'pending')",
          "INSERT INTO orders_011 (name, status) VALUES ('Order Beta', 'shipped')",
        ])

        // WHEN: clicking on an editable cell
        await page.goto('/datatable-011')
        const nameCell = page
          .locator('td[data-field="name"], [role="cell"][data-field="name"]')
          .first()
        await expect(nameCell).toContainText('Order Alpha')
        await nameCell.dblclick()

        // THEN: an inline input should appear for editing
        const input = nameCell.locator('input, textarea, [contenteditable="true"]')
        await expect(input).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-012: Editable false overrides table-level edit permission', async () => {
        // Insert test rows
        await executeQuery([
          "INSERT INTO orders_012 (order_id, name) VALUES (100, 'Order Alpha')",
          "INSERT INTO orders_012 (order_id, name) VALUES (200, 'Order Beta')",
        ])

        // WHEN: attempting to click on the non-editable id cell
        await page.goto('/datatable-012')
        const idCell = page
          .locator('td[data-field="order_id"], [role="cell"][data-field="order_id"]')
          .first()
        await expect(idCell).toContainText('100')
        await idCell.dblclick()

        // THEN: no input should appear for the non-editable column
        const input = idCell.locator('input, textarea, [contenteditable="true"]')
        await expect(input).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-013: Editable defaults follow table-level field permissions', async () => {
        // Insert test rows (admin still signed in from earlier step)
        await executeQuery("INSERT INTO orders_013 (name) VALUES ('Order Alpha')")

        // Switch from admin to a member account to exercise the deny-edit path
        await signOut()
        await createAuthenticatedMember({
          email: 'member013@example.com',
          password: 'memberpass123',
          name: 'Member User',
        })

        // WHEN: a non-admin user views the table and tries to edit
        await page.goto('/datatable-013')
        const nameCell = page
          .locator('td[data-field="name"], [role="cell"][data-field="name"]')
          .first()
        await expect(nameCell).toContainText('Order Alpha')
        await nameCell.dblclick()

        // THEN: editing should not be enabled (no input appears)
        const input = nameCell.locator('input, textarea, [contenteditable="true"]')
        await expect(input).toHaveCount(0)

        // Restore admin session so subsequent steps continue with full access
        await signOut()
        await createAuthenticatedAdmin({
          email: 'regression-admin-post-013@example.com',
          password: 'adminPass123',
          name: 'Regression Admin 2',
        })
      })

      await test.step('APP-PAGES-DATATABLE-014: Editing respects field type text input dropdown date picker', async () => {
        // Insert test rows with different field values
        await executeQuery([
          "INSERT INTO orders_014 (name, status, date) VALUES ('Order Alpha', 'pending', '2025-01-15')",
          "INSERT INTO orders_014 (name, status, date) VALUES ('Order Beta', 'shipped', '2025-02-20')",
        ])

        // WHEN: clicking on the select-type status cell
        await page.goto('/datatable-014')
        const statusCell = page
          .locator('td[data-field="status"], [role="cell"][data-field="status"]')
          .first()
        await expect(statusCell).toContainText('pending')
        await statusCell.dblclick()

        // THEN: a dropdown/select should appear (not a text input)
        const select = statusCell.locator('select, [role="listbox"], [role="combobox"]')
        await expect(select).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-031: Inline edit change persisted to database after confirmation', async () => {
        // Insert test row
        await executeQuery(
          "INSERT INTO orders_031 (name, status) VALUES ('Order Alpha', 'pending')"
        )

        // WHEN: double-clicking a cell, editing the value, and confirming
        await page.goto('/datatable-031')
        const nameCell = page
          .locator('td[data-field="name"], [role="cell"][data-field="name"]')
          .first()
        await expect(nameCell).toContainText('Order Alpha')
        await nameCell.dblclick()

        const input = nameCell.locator('input, textarea, [contenteditable="true"]')
        await expect(input).toBeVisible()
        await input.clear()
        await input.fill('Order Alpha Updated')
        await input.press('Enter')

        // THEN: the updated value should be persisted in the database. The
        // commit goes over the API without a page load, so the write is
        // awaited rather than assumed to have landed with the keystroke.
        await expect(async () => {
          const result = await executeQuery('SELECT name FROM orders_031 WHERE id = 1')
          expect(result.rows).toHaveLength(1)
          expect(result.rows[0].name).toBe('Order Alpha Updated')
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-015: Selection mode multiple shows checkbox column', async () => {
        // Insert test rows for selection
        await executeQuery([
          "INSERT INTO orders_015 (name) VALUES ('Order Alpha')",
          "INSERT INTO orders_015 (name) VALUES ('Order Beta')",
          "INSERT INTO orders_015 (name) VALUES ('Order Gamma')",
        ])

        // WHEN: navigating to the orders page
        await page.goto('/datatable-015')

        // THEN: checkbox column should be visible in each row.
        // The table island SSR-renders the header skeleton (including the
        // master-select checkbox); the row checkboxes only appear after the
        // client mounts and the rows fetch completes. Wait for island hydration
        // first, then use Playwright's auto-retrying matcher so the count check
        // polls until all 4 checkboxes (1 header + 3 rows) have rendered.
        await waitForIslandReady(page, '[data-island="table"]')
        const checkboxes = page.locator('input[type="checkbox"]')
        // Should have header checkbox + 3 row checkboxes
        await expect.poll(async () => await checkboxes.count()).toBeGreaterThanOrEqual(4)
      })

      await test.step('APP-PAGES-DATATABLE-016: Selection mode single allows one row selection at a time', async () => {
        // Insert test rows for selection
        await executeQuery([
          "INSERT INTO orders_016 (name) VALUES ('Order Alpha')",
          "INSERT INTO orders_016 (name) VALUES ('Order Beta')",
        ])

        // WHEN: clicking on a row
        await page.goto('/datatable-016')
        const rows = page.locator('tbody tr[data-row-id]')
        await expect(rows).toHaveCount(2)
        const firstRow = rows.first()
        await firstRow.click()

        // THEN: the row should be selected (highlighted/marked)
        await expect(firstRow).toHaveAttribute('aria-selected', 'true')
      })

      await test.step('APP-PAGES-DATATABLE-017: BulkActions appear when rows are selected', async () => {
        // Insert test rows for bulk action testing
        await executeQuery([
          "INSERT INTO orders_017 (name) VALUES ('Order Alpha')",
          "INSERT INTO orders_017 (name) VALUES ('Order Beta')",
          "INSERT INTO orders_017 (name) VALUES ('Order Gamma')",
        ])

        // WHEN: navigating to the page (no rows selected yet)
        await page.goto('/datatable-017')

        // THEN: bulk actions should NOT be visible before selection
        await expect(page.getByText('Delete Selected')).toBeHidden()

        // WHEN: selecting a row via checkbox
        const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
        await firstCheckbox.check()

        // THEN: bulk actions should become visible
        await expect(page.getByText('Delete Selected')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-018: Confirm shows confirmation dialog with count substituted', async () => {
        // Insert test rows for confirmation test
        await executeQuery([
          "INSERT INTO orders_018 (name) VALUES ('Order Alpha')",
          "INSERT INTO orders_018 (name) VALUES ('Order Beta')",
        ])

        // WHEN: selecting rows and clicking the bulk action
        await page.goto('/datatable-018')
        const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
        await firstCheckbox.check()
        await page.getByText('Mark Shipped').click()

        // THEN: confirmation dialog should show with {count} replaced by actual count
        await expect(page.locator('text=Mark 1 orders as shipped?')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-019: Bulk actions reuse ActionSchema crud auth filter', async () => {
        // Insert test rows for bulk action testing
        await executeQuery([
          "INSERT INTO orders_019 (name) VALUES ('Order Alpha')",
          "INSERT INTO orders_019 (name) VALUES ('Order Beta')",
        ])

        // WHEN: selecting rows to reveal bulk actions
        await page.goto('/datatable-019')
        const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
        await firstCheckbox.check()

        // THEN: both bulk action buttons should be visible with correct labels
        await expect(page.getByText('Update')).toBeVisible()
        await expect(page.getByText('Delete')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-032: Executing bulk delete removes selected records from database', async () => {
        await executeQuery([
          "INSERT INTO orders_032 (name) VALUES ('Order Alpha')",
          "INSERT INTO orders_032 (name) VALUES ('Order Beta')",
          "INSERT INTO orders_032 (name) VALUES ('Order Gamma')",
        ])

        // WHEN: selecting rows, clicking delete, and confirming
        await page.goto('/datatable-032')
        const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
        await firstCheckbox.check()
        await page.getByText('Delete Selected').click()
        await expect(page.locator('text=Delete 1 orders?')).toBeVisible()
        // Confirm the deletion
        await page.getByRole('button', { name: /confirm|yes|ok|delete/i }).click()

        // THEN: the selected record is soft-deleted. The row leaves the grid
        // before the answer (an optimistic delete), so the database is read
        // until the delete lands.
        await expect
          .poll(async () => {
            const rows = (await executeQuery('SELECT deleted_at FROM orders_032 WHERE id = 1')).rows
            return rows[0]?.deleted_at ?? null
          })
          .not.toBeNull()
        await expect(page.locator('tbody')).not.toContainText('Order Alpha')
        const result = await executeQuery('SELECT deleted_at FROM orders_032 WHERE id = 1')
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0].deleted_at).not.toBeNull()
      })

      await test.step('APP-PAGES-DATATABLE-033: Executing bulk update persists changes to database', async () => {
        await executeQuery([
          "INSERT INTO orders_033 (name, status) VALUES ('Order Alpha', 'pending')",
          "INSERT INTO orders_033 (name, status) VALUES ('Order Beta', 'pending')",
        ])

        // WHEN: selecting rows, clicking update, and confirming
        await page.goto('/datatable-033')
        const firstCheckbox = page.locator('tbody input[type="checkbox"]').first()
        await firstCheckbox.check()
        await page.getByText('Mark Shipped').click()
        await expect(page.locator('text=Mark 1 orders as shipped?')).toBeVisible()
        // Confirm the update
        await page.getByRole('button', { name: /confirm|yes|ok|mark/i }).click()

        // THEN: the selected record is updated. The grid shows the new value
        // before the answer (an optimistic edit), so the database is read
        // until the update lands.
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT status FROM orders_033 WHERE id = 1')).rows[0]?.status
          )
          .toBe('shipped')
        await expect(page.locator('tbody')).toContainText('shipped')
        const result = await executeQuery('SELECT status FROM orders_033 WHERE id = 1')
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0].status).toBe('shipped')
      })

      await test.step('APP-PAGES-DATATABLE-034: Full data table renders with all configured features', async () => {
        // GIVEN: A server with a fully configured data table and seeded order data
        await executeQuery([
          "INSERT INTO orders_034 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-001', 'Alice Corp', 250, 5, 'pending', '2025-06-01 10:00:00')",
          "INSERT INTO orders_034 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-002', 'Bob LLC', 1200, 12, 'shipped', '2025-06-02 14:30:00')",
          "INSERT INTO orders_034 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-003', 'Carol Inc', 800, 8, 'delivered', '2025-06-03 09:15:00')",
        ])

        // WHEN: User navigates to the orders admin page
        await page.goto('/datatable-034')

        // THEN: the data table component is rendered with column headers and rows
        await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Order #' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Customer' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Amount' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()
        // All 3 non-cancelled orders should be rendered (filter excludes cancelled)
        const rows = page.locator('tbody tr[data-row-id]')
        await expect(rows).toHaveCount(3)
      })

      await test.step('APP-PAGES-DATATABLE-035: DataSource.filter pre-filters rows server-side', async () => {
        // GIVEN: A data table with filter status != cancelled, and both cancelled/non-cancelled orders
        await executeQuery([
          "INSERT INTO orders_035 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-010', 'Active Order Co', 500, 2, 'pending', '2025-06-01 10:00:00')",
          "INSERT INTO orders_035 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-011', 'Shipped Order Co', 300, 1, 'shipped', '2025-06-02 11:00:00')",
          "INSERT INTO orders_035 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-012', 'Cancelled Order Co', 999, 50, 'cancelled', '2025-06-03 12:00:00')",
        ])

        // WHEN: User navigates to the orders admin page
        await page.goto('/datatable-035')

        // THEN: Only non-cancelled orders appear (2 rows, not 3)
        const rows = page.locator('tbody tr[data-row-id]')
        await expect(rows).toHaveCount(2)
        await expect(page.getByText('Active Order Co')).toBeVisible()
        await expect(page.getByText('Shipped Order Co')).toBeVisible()
        // Cancelled order should NOT appear in the table
        await expect(page.getByText('Cancelled Order Co')).toBeHidden()
      })

      await test.step('APP-PAGES-DATATABLE-036: DataSource.sort applies default sort order', async () => {
        // GIVEN: A data table sorted by created_at desc, with orders inserted in ascending date order
        await executeQuery([
          "INSERT INTO orders_036 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-FIRST', 'Oldest Customer', 100, 1, 'pending', '2025-01-01 08:00:00')",
          "INSERT INTO orders_036 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-MIDDLE', 'Middle Customer', 200, 2, 'shipped', '2025-06-15 12:00:00')",
          "INSERT INTO orders_036 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-LAST', 'Newest Customer', 300, 3, 'delivered', '2025-12-31 23:59:00')",
        ])

        // WHEN: User navigates to the orders admin page
        await page.goto('/datatable-036')

        // THEN: The first row should be the newest order (desc sort on created_at)
        const firstRow = page.locator('tbody tr[data-row-id]').first()
        await expect(firstRow).toContainText('Newest Customer')
        // The last row should be the oldest order
        const lastRow = page.locator('tbody tr[data-row-id]').last()
        await expect(lastRow).toContainText('Oldest Customer')
      })

      await test.step('APP-PAGES-DATATABLE-037: Pagination controls initial page size', async () => {
        // GIVEN: A data table with pageSize 25 and 30 non-cancelled orders
        const insertQueries = Array.from(
          { length: 30 },
          (_, i) =>
            `INSERT INTO orders_037 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-${String(i + 1).padStart(3, '0')}', 'Customer ${i + 1}', ${(i + 1) * 100}, ${i + 1}, 'pending', '2025-06-${String((i % 28) + 1).padStart(2, '0')} 10:00:00')`
        )
        await executeQuery(insertQueries)

        // WHEN: User navigates to the orders admin page
        await page.goto('/datatable-037')

        // THEN: Only 25 rows are visible (first page), not all 30
        const rows = page.locator('tbody tr[data-row-id]')
        await expect(rows).toHaveCount(25)
        // Pagination controls should be visible to navigate to next page
        await expect(page.getByRole('button', { name: /next/i })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-038: Action column renders action buttons per row', async () => {
        // GIVEN: A data table with an action column (Mark Shipped) and seeded data
        await executeQuery([
          "INSERT INTO orders_038 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-050', 'Action Test Co', 750, 3, 'pending', '2025-06-10 10:00:00')",
        ])

        // WHEN: User navigates to the orders admin page
        await page.goto('/datatable-038')

        // THEN: The first data row has the Mark Shipped action button
        const firstRow = page.locator('tbody tr[data-row-id]').first()
        await expect(firstRow.getByRole('button', { name: 'Mark Shipped' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-039: Action.onSuccess.toast displays success notification', async () => {
        // GIVEN: A data table with Mark Shipped action that shows success toast on success
        await executeQuery([
          "INSERT INTO orders_039 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-060', 'Toast Test Co', 400, 2, 'pending', '2025-06-10 10:00:00')",
        ])

        // WHEN: User clicks the Mark Shipped action button on the first row
        await page.goto('/datatable-039')
        const firstRow = page.locator('tbody tr[data-row-id]').first()
        await firstRow.getByRole('button', { name: 'Mark Shipped' }).click()

        // THEN: A success toast notification appears with the configured message
        await expect(page.getByText('Order Shipped')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-047: BulkActions with confirmation and toasts work', async () => {
        // GIVEN: A data table with bulk action support and multiple selectable rows
        await executeQuery([
          "INSERT INTO orders_047 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-120', 'Bulk Co A', 100, 1, 'pending', '2025-06-01 10:00:00')",
          "INSERT INTO orders_047 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-121', 'Bulk Co B', 200, 2, 'pending', '2025-06-02 10:00:00')",
          "INSERT INTO orders_047 (order_number, customer, amount, quantity, status, created_at) VALUES ('ORD-122', 'Bulk Co C', 300, 3, 'pending', '2025-06-03 10:00:00')",
        ])

        // WHEN: User selects 2 rows and triggers the bulk action
        await page.goto('/datatable-047')
        // The bulk-action button has the same label as the per-row action ("Mark Shipped"),
        // so we scope to the toolbar/bulk-actions area to avoid clicking a row action.
        const checkboxes = page.locator('tbody input[type="checkbox"]')
        await checkboxes.nth(0).check() // First data row
        await checkboxes.nth(1).check() // Second data row
        // Click the bulk Mark Shipped button (in the selection, in the grid's bottom bar)
        await page
          .locator('[data-slot="data-table-bulk-actions"]')
          .getByRole('button', { name: 'Mark Shipped' })
          .click()

        // THEN: Confirmation dialog appears with the count of selected orders
        await expect(page.getByText(/Mark 2 orders as shipped/)).toBeVisible()

        // WHEN: the user confirms
        await page.getByRole('button', { name: 'Confirm', exact: true }).click()

        // THEN: the configured onSuccess toast is rendered with its variant
        const toaster = page.locator('[data-sonner-toaster]')
        await expect(toaster.locator('[data-toast][data-variant="success"]')).toHaveText(
          'Bulk Update Complete'
        )

        // WHEN: the user runs the bulk action the route refuses (readonly column)
        await page.getByRole('button', { name: 'Backdate Selected' }).click()
        await expect(page.getByText(/Backdate 2 orders/)).toBeVisible()
        await page.getByRole('button', { name: 'Confirm', exact: true }).click()

        // THEN: the configured onError toast is rendered against that real 4xx.
        // Read at the message node — an error toast carries a dismiss control,
        // and that control's label is part of the toast element's own text.
        await expect(
          toaster.locator('[data-toast][data-variant="error"] [data-toast-message]')
        ).toHaveText('Backdate Refused')
      })

      await test.step('APP-PAGES-DATATABLE-048: Data table renders correctly as child of container section', async () => {
        // GIVEN: A data table nested inside a section component, with seeded task data
        await executeQuery([
          "INSERT INTO tasks_048 (title, status, priority, due_date, assignee, estimate) VALUES ('Design mockups', 'todo', 'high', '2025-07-01 10:00:00', 'Alice', 8)",
          "INSERT INTO tasks_048 (title, status, priority, due_date, assignee, estimate) VALUES ('Write API docs', 'in-progress', 'medium', '2025-07-15 10:00:00', 'Bob', 4)",
        ])

        // WHEN: User navigates to the project dashboard
        await page.goto('/datatable-048')

        // THEN: The data table is rendered inside the parent <section> container
        await expect(page.locator('section [data-component-type="data-table"]')).toBeVisible()
        // Column headers from the nested table are present
        await expect(page.getByRole('columnheader', { name: 'Task' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Priority' })).toBeVisible()
        // Rows display seeded task data
        await expect(page.getByText('Design mockups')).toBeVisible()
        await expect(page.getByText('Write API docs')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-049: All data table features work inside nested children context', async () => {
        // GIVEN: A nested data table subscribed to a search box beside it, with seeded data
        await executeQuery([
          "INSERT INTO tasks_049 (title, status, priority, due_date, assignee, estimate) VALUES ('Build login page', 'todo', 'high', '2025-07-01 10:00:00', 'Alice', 6)",
          "INSERT INTO tasks_049 (title, status, priority, due_date, assignee, estimate) VALUES ('Fix navbar bug', 'in-progress', 'low', '2025-07-10 10:00:00', 'Bob', 2)",
          "INSERT INTO tasks_049 (title, status, priority, due_date, assignee, estimate) VALUES ('Update tests', 'todo', 'medium', '2025-07-20 10:00:00', 'Carol', 3)",
        ])

        // WHEN: User navigates to the project page
        await page.goto('/datatable-049')

        // THEN: The search input is visible and functional within the nested context
        await expect(page.getByPlaceholder('Search tasks...')).toBeVisible()
        // All 3 non-done tasks are visible
        const rows = page.locator('tbody tr[data-row-id]')
        await expect(rows).toHaveCount(3)

        // WHEN: User types in the search box
        await page.getByPlaceholder('Search tasks...').fill('login')
        // Wait for the search box's 250 ms pause
        await page.waitForTimeout(400)

        // THEN: Only matching tasks are shown
        await expect(page.getByText('Build login page')).toBeVisible()
        await expect(page.getByText('Fix navbar bug')).toBeHidden()
      })

      await test.step('APP-PAGES-DATATABLE-050: Nested dataSource.filter/sort/pagination control server-side', async () => {
        // GIVEN: A nested data table filtering out 'done' tasks, sorted by priority desc
        await executeQuery([
          "INSERT INTO tasks_050 (title, status, priority, due_date, assignee, estimate) VALUES ('High priority task', 'todo', 'high', '2025-07-01 10:00:00', 'Alice', 8)",
          "INSERT INTO tasks_050 (title, status, priority, due_date, assignee, estimate) VALUES ('Low priority task', 'in-progress', 'low', '2025-07-15 10:00:00', 'Bob', 2)",
          "INSERT INTO tasks_050 (title, status, priority, due_date, assignee, estimate) VALUES ('Completed task', 'done', 'high', '2025-06-01 10:00:00', 'Carol', 5)",
        ])

        // WHEN: User navigates to the project page
        await page.goto('/datatable-050')

        // THEN: Only non-done tasks appear (2 of 3)
        const rows = page.locator('tbody tr[data-row-id]')
        await expect(rows).toHaveCount(2)
        // Done task is excluded by the filter
        await expect(page.getByText('Completed task')).toBeHidden()
        // First row should be the high-priority task (sorted desc)
        const firstRow = page.locator('tbody tr[data-row-id]').first()
        await expect(firstRow).toContainText('High priority task')
      })

      await test.step('APP-PAGES-DATATABLE-051: Nested columns.actions with toast feedback works in children', async () => {
        // GIVEN: A nested data table with Complete and Remove action buttons
        await executeQuery([
          "INSERT INTO tasks_051 (title, status, priority, due_date, assignee, estimate) VALUES ('Actionable task', 'todo', 'medium', '2025-07-01 10:00:00', 'Alice', 4)",
        ])

        // WHEN: User navigates and clicks the Complete action
        await page.goto('/datatable-051')
        const firstRow = page.locator('tbody tr[data-row-id]').first()
        await expect(firstRow.getByRole('button', { name: 'Complete' })).toBeVisible()
        await expect(firstRow.getByRole('button', { name: 'Remove' })).toBeVisible()
        await firstRow.getByRole('button', { name: 'Complete' }).click()

        // THEN: Success toast is displayed
        await expect(page.getByText('Task Completed')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-052: Nested bulkActions with confirmation and toasts work', async () => {
        // GIVEN: A nested data table with bulk action support and multiple tasks
        await executeQuery([
          "INSERT INTO tasks_052 (title, status, priority, due_date, assignee, estimate) VALUES ('Bulk task A', 'todo', 'high', '2025-07-01 10:00:00', 'Alice', 3)",
          "INSERT INTO tasks_052 (title, status, priority, due_date, assignee, estimate) VALUES ('Bulk task B', 'todo', 'medium', '2025-07-05 10:00:00', 'Bob', 5)",
          "INSERT INTO tasks_052 (title, status, priority, due_date, assignee, estimate) VALUES ('Bulk task C', 'in-progress', 'low', '2025-07-10 10:00:00', 'Carol', 2)",
        ])

        // WHEN: User selects 2 tasks and triggers the Complete All bulk action
        await page.goto('/datatable-052')
        const checkboxes = page.locator('tbody input[type="checkbox"]')
        await checkboxes.nth(0).check()
        await checkboxes.nth(1).check()
        await page.getByRole('button', { name: 'Complete All' }).click()

        // THEN: Confirmation dialog shows with count of selected tasks
        await expect(page.getByText(/Complete 2 tasks/)).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-053: onRowClick.path substitutes $record.id with the clicked row id', async () => {
        await executeQuery("INSERT INTO clients_053 (name) VALUES ('Acme 053')")

        await page.goto('/datatable-053')
        const row = page.locator('tbody tr[data-row-id]').first()
        const rowId = await row.getAttribute('data-row-id')
        await row.click()

        await expect(page).toHaveURL(`/datatable-053/${rowId}`)
        await expect(page).not.toHaveURL(/\$record\.id/)
      })

      await test.step('APP-PAGES-DATATABLE-054: onRowClick.path without $record tokens navigates verbatim', async () => {
        await executeQuery("INSERT INTO items_054 (label) VALUES ('First 054')")

        await page.goto('/datatable-054')
        await page.locator('tbody tr[data-row-id]').first().click()

        await expect(page).toHaveURL('/datatable-054/new')
      })

      {
        const { row } =
          await test.step('APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-2: an author gives one row action the danger weight and leaves the rest alone', async () => {
            await startServerWithSchema(rowActionVariantApp, { freshDatabase: true })
            await executeQuery([
              "INSERT INTO tickets (subject, state) VALUES ('Door sensor flapping', 'open')",
            ])
            await page.goto('/datatable-078')
            const row = page.locator('tbody tr[data-row-id]').first()

            return { row }
          })

        await test.step('APP-PAGES-DATATABLE-078: the destructive action paints the danger pairing', async () => {
          const deleteButton = row.getByRole('button', { name: 'Delete' })
          await expect.poll(async () => carriesDestructiveRole(deleteButton)).toBe(true)
          const archiveButton = row.getByRole('button', { name: 'Archive' })
          await expectTokenNotBound(archiveButton, 'background-color', DESTRUCTIVE_ROLE)
          await expectTokenNotBound(archiveButton, 'color', DESTRUCTIVE_ROLE)
        })

        await test.step('APP-PAGES-DATATABLE-079: omission still paints exactly what it painted before', async () => {
          const archiveClass = await row
            .getByRole('button', { name: 'Archive' })
            .evaluate((el) => el.className)
          const snoozeClass = await row
            .getByRole('button', { name: 'Snooze' })
            .evaluate((el) => el.className)
          const deleteClass = await row
            .getByRole('button', { name: 'Delete' })
            .evaluate((el) => el.className)
          expect(archiveClass).toBe(snoozeClass)
          expect(archiveClass).not.toBe(deleteClass)
        })
      }

      {
        const { grid, flapping } =
          await test.step('APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-3: an operator answers a destructive question the grid refreshed underneath', async () => {
            await startServerWithSchema(rowActionConfirmAcrossRefreshApp, { freshDatabase: true })
            await executeQuery([
              "INSERT INTO tickets_083 (subject, state) VALUES ('Door sensor flapping', 'open')",
              "INSERT INTO tickets_083 (subject, state) VALUES ('Badge reader offline', 'open')",
            ])
            await createAuthenticatedMember({ email: 'nora@help-desk.example' })
            await page.goto('/datatable-083')
            await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)

            const grid = page.getByRole('grid', { name: 'Tickets' })
            const flapping = grid.getByRole('row', { name: /Door sensor flapping/ })

            return { grid, flapping }
          })

        await test.step('APP-PAGES-DATATABLE-083: the open question outlives the re-read and still commits', async () => {
          await flapping.getByRole('button', { name: 'Delete' }).click()
          const gate = page.getByRole('alertdialog', { name: 'Delete this ticket?' })
          await expect(gate).toBeVisible()

          await archiveElsewhere083(page)
          await expect(ticketRow083(page, 'Badge reader offline')).toContainText('archived')

          await expect(gate).toBeVisible()
          await gate.getByRole('button', { name: 'Delete' }).click()
          await expect(grid.getByRole('gridcell', { name: 'Door sensor flapping' })).toHaveCount(0)
          await expect(grid.getByRole('gridcell', { name: 'Badge reader offline' })).toBeVisible()
        })
      }

      {
        const { bob, alice } =
          await test.step('APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-4: a bulk update writes what the records API would write, or nothing', async () => {
            await startServerWithSchema(ownTicketsBulkApp, { freshDatabase: true })
            const bob = await createAuthenticatedMember({ email: 'bob@help-desk.example' })
            const alice = await createAuthenticatedMember({ email: 'alice@help-desk.example' })
            await executeQuery(
              `INSERT INTO tickets (id, title, status, owner_id) VALUES
              (1, 'VPN drops every hour', 'open', '${alice.user.id}'),
              (2, 'Printer on floor 3 jams', 'open', '${alice.user.id}')`
            )

            return { bob, alice }
          })

        await test.step('APP-PAGES-DATATABLE-092: a bulk update is checked against the rows it will write, so it cannot hand the selected records to someone else', async () => {
          const closed = await request.post(
            '/api/tables/tickets/records/bulk-update',
            bulkUpdate(['1', '2'], { status: 'closed' })
          )
          expect(closed.status()).toBe(200)
          const handedOff = await request.post(
            '/api/tables/tickets/records/bulk-update',
            bulkUpdate(['1', '2'], { owner_id: bob.user.id })
          )
          expect(handedOff.status()).toBe(404)
          const owners = await executeQuery('SELECT owner_id FROM tickets ORDER BY id')
          expect(owners.rows).toEqual([{ owner_id: alice.user.id }, { owner_id: alice.user.id }])
        })

        await test.step('APP-PAGES-DATATABLE-093: a bulk update naming no field is refused rather than reported done, and null is how it clears a field', async () => {
          const marker = await request.post(
            '/api/tables/tickets/records/bulk-update',
            bulkUpdate(['1', '2'], { title__clear: '1' })
          )
          expect(marker.status()).toBe(400)
          const cleared = await request.post(
            '/api/tables/tickets/records/bulk-update',
            bulkUpdate(['1', '2'], { status: null })
          )
          expect(cleared.status()).toBe(200)
          const { rows } = await executeQuery('SELECT title, status FROM tickets ORDER BY id')
          expect(rows).toEqual([
            { title: 'VPN drops every hour', status: null },
            { title: 'Printer on floor 3 jams', status: null },
          ])
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-5: an editor makes a variant of a snippet whose usage advice quotes a record token as written — APP-PAGES-DATATABLE-095: an escaped token in a row action body is sent as written, the unescaped one filled', async () => {
          await startServerWithSchema(snippetLibraryApp, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO snippets (name, usage) VALUES ('Greeting', 'Opens every welcome page')",
          ])
          await page.goto('/snippets')
          await page
            .getByRole('grid', { name: 'Snippets' })
            .getByRole('row', { name: /Greeting/ })
            .getByRole('button', { name: 'Make a variant' })
            .click()
          await expect
            .poll(async () => {
              const { rows } = await executeQuery(
                "SELECT usage FROM snippets WHERE name = 'Greeting (variant)'"
              )
              return rows
            })
            .toEqual([{ usage: 'Write $record.name where the name should print' }])
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-6: a grid draws no configured column its reader may not read', async () => {
          await startServerWithSchema(hiddenColumnApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
          )
          await createAuthenticatedMember({ email: 'omar@pipeline.example' })
        })

        await test.step('APP-PAGES-DATATABLE-099: a configured column on a field its reader may not read is neither drawn nor named', async () => {
          expect(await (await page.request.get('/deals')).text()).not.toContain('margin_pct')
          await page.goto('/deals')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(page.getByRole('cell', { name: 'Alpha' })).toBeVisible()
          await expect(page.getByRole('columnheader', { name: 'Margin' })).toHaveCount(0)
        })
      }

      {
        const grid =
          await test.step('APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-7: a confirm names the row it was armed for', async () => {
            await startServerWithSchema(confirmNamesRowApp, { freshDatabase: true })
            await executeQuery([
              "INSERT INTO suppliers_101 (name, city) VALUES ('Moulin Bertrand', 'Dijon')",
              "INSERT INTO suppliers_101 (name, city) VALUES ('<b>Acme</b>', 'Lyon')",
            ])
            await page.goto('/suppliers-101')
            return page.getByRole('grid', { name: 'Suppliers' })
          })

        await test.step('APP-PAGES-DATATABLE-102: a string confirm fills $record.* in its prompt', async () => {
          await grid
            .getByRole('row', { name: /Moulin Bertrand/ })
            .getByRole('button', { name: 'Pause' })
            .click()
          await expect(
            page.getByRole('alertdialog', { name: 'Pause orders to Moulin Bertrand?' })
          ).toBeVisible()
          await page.getByRole('button', { name: 'Cancel' }).click()
        })

        await test.step('APP-PAGES-DATATABLE-101: an object confirm fills $record.* in its title and message', async () => {
          await grid
            .getByRole('row', { name: /Moulin Bertrand/ })
            .getByRole('button', { name: 'Remove' })
            .click()
          const gate = page.getByRole('alertdialog', { name: 'Remove Moulin Bertrand?' })
          await expect(gate).toContainText('Moulin Bertrand of Dijon leaves the supplier list.')
          await gate.getByRole('button', { name: 'Remove' }).click()
          await expect(grid.getByRole('gridcell', { name: 'Moulin Bertrand' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-DATATABLE-103: a record value holding markup is printed as text', async () => {
          await grid
            .getByRole('row')
            .filter({ hasText: 'Lyon' })
            .getByRole('button', { name: 'Remove' })
            .click()
          const gate = page.getByRole('alertdialog')
          await expect(gate).toContainText('<b>Acme</b> of Lyon leaves the supplier list.')
          await expect(gate.locator('b')).toHaveCount(0)
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-8: an admin snoozes one follow-up from its row', async () => {
          await startServerWithSchema(snoozeRowActionApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery([
            "INSERT INTO follow_ups (id, title) VALUES (11, 'Call Atelier Moreau back')",
            "INSERT INTO follow_ups (id, title) VALUES (12, 'Send the Dufour quote')",
          ])
          await page.goto('/follow-ups')
        })

        await test.step('APP-PAGES-DATATABLE-104: an automation row action starts a run carrying the clicked row', async () => {
          const grid = page.getByRole('grid', { name: 'Follow-ups' })
          await grid
            .getByRole('row', { name: /Send the Dufour quote/ })
            .getByRole('button', { name: 'Snooze' })
            .click()
          await expect
            .poll(async () => (await findAutomationRunsByName(executeQuery, 'snooze')).length)
            .toBe(1)
          const [run] = await findAutomationRunsByName(executeQuery, 'snooze')
          const triggerData = (
            typeof run!.triggerData === 'string' ? JSON.parse(run!.triggerData) : run!.triggerData
          ) as {
            readonly input?: { readonly id?: unknown }
            readonly body?: { readonly id?: unknown }
          }
          expect(String(triggerData.input?.id ?? triggerData.body?.id)).toBe('12')
        })
      }

      await test.step('APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-9 + APP-PAGES-DATATABLE-105: a confirm object names the buttons that answer it', async () => {
        await startServerWithSchema(checksBulkSchema, { freshDatabase: true })
        await executeQuery(CHECK_ROWS)
        await page.goto('/checks')
        await waitForIslandReady(page, '[data-island="table"]')
        const checkboxes = page.locator('tbody input[type="checkbox"]')
        await checkboxes.nth(0).check()
        await checkboxes.nth(1).check()
        await page.getByRole('button', { name: 'Delete checks' }).click()
        await expect(page.getByText('Delete 2 checks?')).toBeVisible()
        await page.getByRole('button', { name: 'Delete', exact: true }).click()
        await expect
          .poll(async () => {
            const rows = await executeQuery(
              'SELECT target FROM checks WHERE deleted_at IS NULL ORDER BY target'
            )
            return rows.rows.map((row) => row.target)
          })
          .toEqual(['www.example.com'])
      })

      {
        // APP-PAGES-DATATABLE-PENDING-REGRESSION: the in-flight state, on its own app
        await test.step('APP-PAGES-DATATABLE-PENDING-REGRESSION: boot the shipping desk with two pending orders', async () => {
          await startServerWithSchema(shippingDeskApp, { freshDatabase: true })
          await executeQuery(SHIPPING_ROWS)
        })

        await test.step('APP-PAGES-DATATABLE-106: one row locks, the other ships meanwhile', async () => {
          const first = await holdRequests(page, '**/api/tables/orders/records/101', {
            method: 'PATCH',
          })
          await page.goto('/shipping')
          await waitForIslandReady(page)
          const shipFirst = shipButtonOf(page, 'ORD-101')
          await shipFirst.click()
          await expectInFlight(shipFirst, 'Saving…')
          await pressAgain(page, shipFirst)
          await first.reached(1)
          await expectAtRest(shipButtonOf(page, 'ORD-102'), 'Mark Shipped')
          first.release()
          await expect
            .poll(async () => {
              const result = await executeQuery(
                "SELECT count(*)::int AS n FROM orders WHERE status = 'shipped'"
              )
              return (result.rows[0] as { readonly n: number }).n
            })
            .toBe(1)
          await expectAtRest(shipFirst, 'Mark Shipped')
          expect(first.count()).toBe(1)
        })

        await test.step('APP-PAGES-DATATABLE-107: a refused row action gives its button back focused', async () => {
          const refusal = await holdRequests(page, '**/api/tables/orders/records/102', {
            method: 'PATCH',
            answer: { status: 500, body: { message: 'The carrier is unavailable' } },
          })
          await page.goto('/shipping')
          await waitForIslandReady(page)
          const shipSecond = shipButtonOf(page, 'ORD-102')
          await shipSecond.click()
          refusal.release()
          await expectAtRest(shipSecond, 'Mark Shipped')
          await expect(shipSecond).toBeFocused()
          await expect(
            page.locator('[data-toast]', { hasText: 'Could not ship the order' })
          ).toBeVisible()
        })
      }

      await test.step('APP-PAGES-DATATABLE-OUTCOME-REGRESSION + APP-PAGES-DATATABLE-108: the row action lands on its own row', async () => {
        await startServerWithSchema(prepareCallApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        await executeQuery([
          "INSERT INTO follow_ups (id, title) VALUES (11, 'Call Atelier Moreau back')",
          "INSERT INTO follow_ups (id, title) VALUES (12, 'Send the Dufour quote')",
        ])
        await page.goto('/follow-ups')
        const grid = page.getByRole('grid', { name: 'Follow-ups' })
        await grid
          .getByRole('row', { name: /Send the Dufour quote/ })
          .getByRole('button', { name: 'Prepare the call' })
          .click()
        await expect(page).toHaveURL('/follow-ups/12')
      })

      await test.step('APP-PAGES-DATATABLE-CLOSE-REGRESSION: boot the accounts page with two overdue invoices', async () => {
        await startServerWithSchema(overdueRemindersApp, { freshDatabase: true })
        await executeQuery(OVERDUE_INVOICES)
      })

      await test.step('APP-PAGES-DATATABLE-110: a refused start leaves the dialog open and shows onError', async () => {
        const refusal = await holdRequests(page, SEND_REMINDER_START, {
          method: 'POST',
          answer: { status: 503, body: { message: 'The mail relay is unavailable' } },
        })
        const { dialog, grid } = await openOverdueDialog(page)
        await grid
          .getByRole('row', { name: /INV-2026-014/ })
          .getByRole('button', { name: 'Send reminder' })
          .click()
        await expect.poll(() => refusal.count()).toBe(1)
        refusal.release()
        await expect(
          page.locator('[data-toast]', { hasText: 'The reminder could not be sent' })
        ).toBeVisible()
        await expect(dialog).toBeVisible()
        await page.unroute(SEND_REMINDER_START)
      })

      await test.step('APP-PAGES-DATATABLE-109: an accepted start closes the dialog after its toast', async () => {
        const { dialog, grid } = await openOverdueDialog(page)
        await grid
          .getByRole('row', { name: /INV-2026-019/ })
          .getByRole('button', { name: 'Send reminder' })
          .click()
        await expect(page.locator('[data-toast]', { hasText: 'Reminder sent' })).toBeVisible()
        await expect(dialog).toBeHidden()
        await expect(page).toHaveURL('/accounts')
      })

      await test.step('APP-PAGES-DATATABLE-111: a reminder confirmed in its own dialog closes the dialog holding the table', async () => {
        await startServerWithSchema(confirmedRemindersApp, { freshDatabase: true })
        await executeQuery(OVERDUE_INVOICES)
        const { dialog } = await confirmDufourReminder(page)
        await expect(page.locator('[data-toast]', { hasText: 'Reminder sent' })).toBeVisible()
        await expect(dialog).toBeHidden()
      })

      await test.step('APP-PAGES-DATATABLE-112: a row action that writes its row opens that row’s receipt', async () => {
        await startServerWithSchema(markPaidApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        await executeQuery(UNPAID_INVOICES)
        await markSecondInvoicePaid(page)
        await expect(page).toHaveURL('/invoices/32/receipt')
      })

      await test.step('APP-PAGES-DATATABLE-113: the receipt shows the toast the row action raised', async () => {
        await expect(page.locator('[data-toast]', { hasText: 'Marked as paid' })).toBeVisible()
      })
    }
  )
})

/**
 * Row-action VISUAL WEIGHT — `columns[].actions[].variant`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-003, criteria -078 / -079
 *
 * A row action paints the quiet secondary recipe by default. `variant` lets an AUTHOR say which of
 * a grid's buttons ends in a row that is gone, or which one commits to nothing.
 *
 * `ActionTriggerButton` (`src/presentation/islands/data-table/row-actions/action-button.tsx`) draws
 * the buttons, and the key is `RowActionVariantSchema` (`…/data/table/columns.ts`). `-079` carries
 * a DISTINCTNESS control beside its byte-identity half, which would pass on a renderer that ignored
 * the key and painted every button alike.
 */
const rowActionVariantApp = {
  name: 'datatable-row-action-variant-app',
  tables: [
    {
      name: 'tickets',
      fields: [
        { name: 'subject', type: 'single-line-text' },
        { name: 'state', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      id: 'datatable-078',
      name: 'datatable-078',
      path: '/datatable-078',
      meta: {
        lang: 'en-US',
        title: 'Tickets',
        description: 'Row actions carrying an explicit visual weight',
      },
      components: [
        {
          type: 'table',
          dataSource: { table: 'tickets' },
          columns: [
            { field: 'subject', label: 'Subject' },
            { field: 'state', label: 'State' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                // No `variant` — the control for "nothing changed".
                {
                  label: 'Archive',
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'tickets',
                    data: { state: 'archived' },
                  },
                },
                // The same weight the omitted form resolves to, named out loud.
                {
                  label: 'Snooze',
                  variant: 'secondary',
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'tickets',
                    data: { state: 'snoozed' },
                  },
                },
                // The quiet one, for a non-committal affordance.
                {
                  label: 'Dismiss',
                  variant: 'ghost',
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'tickets',
                    data: { state: 'dismissed' },
                  },
                },
                // The row that is gone.
                {
                  label: 'Delete',
                  variant: 'destructive',
                  action: { type: 'crud', operation: 'delete', table: 'tickets' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

/**
 * The destructive colour role, `--color-*` theme variable first and the shadcn variable
 * as fallback (see `specs/fixtures/token-contract.ts`).
 */
const DESTRUCTIVE_ROLE = ['--color-destructive', '--destructive'] as const

/** The secondary action surface, under the same two names. */
const SECONDARY_SURFACE = ['--color-secondary', '--secondary'] as const

/**
 * Whether a control carries the destructive role, as its fill (a solid danger
 * button) or as its ink (a tinted one). Which of the two is the recipe's
 * choice; carrying the role at all is the behaviour.
 */
const carriesDestructiveRole = async (control: Locator): Promise<boolean> =>
  (await isTokenBound(control, 'background-color', DESTRUCTIVE_ROLE)) ||
  isTokenBound(control, 'color', DESTRUCTIVE_ROLE)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: Row Action Variants', () => {
  test(
    'APP-PAGES-DATATABLE-078: a destructive row action paints the danger pairing while its unvaried sibling does not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a grid whose action column carries one action per visual weight
      await startServerWithSchema(rowActionVariantApp)
      await executeQuery(["INSERT INTO tickets (subject, state) VALUES ('Printer jam', 'open')"])

      // WHEN: the grid is on screen with its row actions hydrated
      await page.goto('/datatable-078')
      const row = page.locator('tbody tr[data-row-id]').first()
      const deleteButton = row.getByRole('button', { name: 'Delete' })
      const archiveButton = row.getByRole('button', { name: 'Archive' })
      await expect(deleteButton).toBeVisible()
      await expect(archiveButton).toBeVisible()

      // THEN: the destructive action carries the destructive colour role, as
      // its fill or as its ink. A missing role resolves to no token, which
      // reads as unbound, so this cannot pass on emptiness.
      await expect.poll(async () => carriesDestructiveRole(deleteButton)).toBe(true)

      // AND: the sibling that named no variant carries no part of it. This is
      // the half that fails if a renderer reddens the whole column instead of
      // the one action that asked.
      await expectTokenNotBound(archiveButton, 'background-color', DESTRUCTIVE_ROLE)
      await expectTokenNotBound(archiveButton, 'color', DESTRUCTIVE_ROLE)
    }
  )

  test(
    'APP-PAGES-DATATABLE-079: an omitted variant is byte-identical to an explicit secondary, and a ghost action is quiet',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same grid — Archive names no variant, Snooze names the weight
      // the omitted form already resolves to, Dismiss names the quiet one
      await startServerWithSchema(rowActionVariantApp)
      await executeQuery([
        "INSERT INTO tickets (subject, state) VALUES ('Badge reader offline', 'open')",
      ])

      await page.goto('/datatable-078')
      const row = page.locator('tbody tr[data-row-id]').first()
      const archiveButton = row.getByRole('button', { name: 'Archive' })
      await expect(archiveButton).toBeVisible()

      // WHEN: the class strings of the three are compared
      // `evaluate` rather than `getAttribute` deliberately: this compares two
      // ELEMENTS with each other, which no web-first attribute assertion can
      // express, and `className` is the live value rather than the served text.
      const archiveClass = await archiveButton.evaluate((el) => el.className)
      const snoozeClass = await row
        .getByRole('button', { name: 'Snooze' })
        .evaluate((el) => el.className)
      const deleteClass = await row
        .getByRole('button', { name: 'Delete' })
        .evaluate((el) => el.className)

      // THEN: omission and `secondary` are the SAME string, not merely the same
      // colour. Byte-identity is the contract: the two reach the recipe by
      // different routes (a renderer default vs a decoded key) and a colour
      // comparison alone would let them drift in radius, motion or focus ring.
      expect(archiveClass).not.toBe('')
      expect(archiveClass).toBe(snoozeClass)

      // AND: the DISCRIMINATING control — `destructive` is a different string. Without it the
      // equality above passes on a renderer that ignores the key entirely and paints all four
      // buttons the one way.
      expect(archiveClass).not.toBe(deleteClass)

      // AND: `ghost` is quiet rather than merely different: it paints neither
      // the secondary surface nor the destructive role, and its class string
      // is its own. A ghost that paints a surface is a second secondary.
      const dismissButton = row.getByRole('button', { name: 'Dismiss' })
      const dismissClass = await dismissButton.evaluate((el) => el.className)
      expect(dismissClass).not.toBe(archiveClass)
      await expectTokenNotBound(dismissButton, 'background-color', SECONDARY_SURFACE)
      await expectTokenNotBound(dismissButton, 'background-color', DESTRUCTIVE_ROLE)
      await expectTokenNotBound(dismissButton, 'color', DESTRUCTIVE_ROLE)
    }
  )
})

/**
 * A row action's OPEN CONFIRM GATE across a grid re-read.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-003, criterion -083
 *
 * The confirm gate is a question the grid asked the operator and has not yet
 * been answered. Every other criterion in this file pins what the gate SAYS —
 * that it appears, that it substitutes `{count}`, that cancelling aborts. This
 * one pins how long it LASTS: a grid that re-reads itself must not take the
 * question away mid-answer.
 *
 * A refresh is ordinary: another row is archived, a late response lands, another desk writes. The
 * gate's open state must therefore live where a re-render of the rows cannot reach it, for a row
 * action's button (`src/presentation/islands/data-table/row-actions/action-button.tsx`) as for a
 * standalone one (`openFetchConfirmObjectGate`,
 * `src/presentation/islands/runtime/confirm-gate-runtime.ts`).
 *
 * The gate is a MODAL dialog: while it is open the page behind it is inert and `aria-hidden`, so
 * the operator cannot press another row's button to cause the re-read, and a role locator into the
 * grid resolves to nothing. The re-read therefore comes from outside the page — another desk
 * archives the other ticket, and the page's connection brings the change in — and the rows are read
 * by DOM (`tr[data-row-id]`) while the gate is open.
 *
 * NOTHING BELOW NAMES A MECHANISM. An overlay root that outlives the rows and a re-attach keyed to
 * the record id both satisfy this; the spec asserts only that the question is still on screen and
 * that answering it still does what it asked about.
 */
const rowActionConfirmAcrossRefreshApp = {
  name: 'datatable-row-action-confirm-refresh-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'tickets_083',
      fields: [
        { name: 'subject', type: 'single-line-text' },
        { name: 'state', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      id: 'datatable-083',
      name: 'datatable-083',
      path: '/datatable-083',
      meta: {
        lang: 'en-US',
        title: 'Tickets',
        description: 'A confirm-gated row action beside one that refreshes the grid',
      },
      components: [
        {
          type: 'table',
          props: { id: 'tickets-083-grid', 'aria-label': 'Tickets' },
          // The stimulus: the grid follows its table for its signed-in reader,
          // so a write another desk makes reaches the open gate from outside
          // rather than from the gesture that opened it.
          dataSource: { table: 'tickets_083' },
          columns: [
            { field: 'subject', label: 'Subject' },
            { field: 'state', label: 'State' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                // The question. `destructive` is incidental here — it is the
                // `confirm` that matters — but a gate is only ever worth having
                // on a gesture worth asking about.
                {
                  label: 'Delete',
                  variant: 'destructive',
                  confirm: {
                    title: 'Delete this ticket?',
                    message: 'The ticket and its history are removed. This cannot be undone.',
                    role: 'alertdialog',
                    confirmLabel: 'Delete',
                    cancelLabel: 'Cancel',
                  },
                  action: { type: 'crud', operation: 'delete', table: 'tickets_083' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

/**
 * A ticket's row found by DOM rather than by role — the only way to read it
 * while the modal gate hides the grid from the accessibility tree.
 */
const ticketRow083 = (page: Page, subject: string) =>
  page.locator('[data-island="table"] tbody tr[data-row-id]').filter({ hasText: subject })

/** Another desk archives the second ticket (`Badge reader offline`), behind the operator's back. */
const archiveElsewhere083 = async (page: Page): Promise<void> => {
  const archived = await page.request.patch('/api/tables/tickets_083/records/2', {
    data: { state: 'archived' },
  })
  expect(archived.ok()).toBe(true)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: Confirm Gate Across Refresh', () => {
  test(
    'APP-PAGES-DATATABLE-083: a confirm gate the operator has open outlives the grid re-reading itself, and still commits what it asked about',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two tickets in a grid that follows its table for its signed-in
      // operator, and whose action column offers a confirm-gated Delete
      await startServerWithSchema(rowActionConfirmAcrossRefreshApp)
      await executeQuery([
        "INSERT INTO tickets_083 (subject, state) VALUES ('Door sensor flapping', 'open')",
        "INSERT INTO tickets_083 (subject, state) VALUES ('Badge reader offline', 'open')",
      ])
      await createAuthenticatedMember({ email: 'nora@help-desk.example' })
      await page.goto('/datatable-083')
      await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)

      const grid = page.getByRole('grid', { name: 'Tickets' })
      const flapping = grid.getByRole('row', { name: /Door sensor flapping/ })
      await expect(flapping.getByRole('button', { name: 'Delete' })).toBeVisible()

      // WHEN: the operator arms Delete on the first ticket and does not answer yet
      await flapping.getByRole('button', { name: 'Delete' }).click()
      const gate = page.getByRole('alertdialog', { name: 'Delete this ticket?' })
      await expect(gate).toBeVisible()

      // AND: the grid re-reads itself underneath the open question. Another desk
      // archives the OTHER ticket and the page's connection brings the change
      // in — the cause is incidental: a write on the page arrives the same way.
      await archiveElsewhere083(page)

      // POSITIVE CONTROL, and it is load-bearing: the re-read must be observable
      // before the assertion below means anything. Without it the whole spec
      // passes on a grid that never refreshed at all — which is the shape of a
      // test that cannot fail. Read by DOM: the modal hides the grid from roles.
      await expect(ticketRow083(page, 'Badge reader offline')).toContainText('archived')

      // THEN: the question is still on screen. It belongs to the operator, not to the grid; a
      // re-read is the console catching up with the server and is no reason to withdraw a
      // destructive confirmation half-answered.
      await expect(gate).toBeVisible()

      // AND: answering it still does what it asked about. A gate that survives as markup but has
      // lost the row it was armed for would be just as wrong, so the commit is asserted rather than
      // assumed — both halves, because a Delete that took the wrong row would pass on the first.
      await gate.getByRole('button', { name: 'Delete' }).click()
      await expect(grid.getByRole('gridcell', { name: 'Door sensor flapping' })).toHaveCount(0)
      await expect(grid.getByRole('gridcell', { name: 'Badge reader offline' })).toBeVisible()
    }
  )
})

/** The form-encoded body a bulk action posts to `records/bulk-update`. */
const bulkUpdate = (ids: readonly string[], data: Readonly<Record<string, unknown>>) => ({
  form: { _ids: JSON.stringify(ids), _data: JSON.stringify(data) },
  maxRedirects: 0,
})

const ownTicketsBulkApp = {
  name: 'help-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      rowLevelPermissions: {
        read: {
          when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
        },
        write: {
          when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
        },
      },
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: Bulk Update Parity', () => {
  // ── The bulk-update endpoint answers to the records API's rules (APP-PAGES-DATATABLE-092..093)
  //
  // A bulk action posts `_ids` and `_data`, form-encoded, to `POST
  // /api/tables/:table/records/bulk-update` — the wire body the island sends (see
  // `bulk-action-execute.ts`). The endpoint answers a bulk update exactly as the records API
  // answers a PATCH of each row:
  //
  // - each row is checked as it will be written, under the same row-level rules;
  // - a key that names no field is refused, `title__clear` (the single-record form's clear
  //   marker) included. `_data` is JSON: a bulk clear is `null`.

  test(
    'APP-PAGES-DATATABLE-092: a bulk update is checked against the rows it will write, so it cannot hand the selected records to someone else',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two tickets Alice owns, which only their owner may read or edit
      await startServerWithSchema(ownTicketsBulkApp)
      const bob = await createAuthenticatedMember({ email: 'bob@help-desk.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@help-desk.example' })
      await executeQuery(
        `INSERT INTO tickets (id, title, status, owner_id) VALUES
          (1, 'VPN drops every hour', 'open', '${alice.user.id}'),
          (2, 'Printer on floor 3 jams', 'open', '${alice.user.id}')`
      )

      // WHEN (control): she closes both of her tickets in one bulk update
      const closed = await request.post(
        '/api/tables/tickets/records/bulk-update',
        bulkUpdate(['1', '2'], { status: 'closed' })
      )

      // THEN: the update goes through
      expect(closed.status()).toBe(200)

      // WHEN: she hands both of them to Bob in one bulk update
      const handedOff = await request.post(
        '/api/tables/tickets/records/bulk-update',
        bulkUpdate(['1', '2'], { owner_id: bob.user.id })
      )

      // THEN: it is refused, as a PATCH of either ticket is refused
      expect(handedOff.status()).toBe(404)
      const single = await request.patch('/api/tables/tickets/records/1', {
        data: { fields: { owner_id: bob.user.id } },
      })
      expect(single.status()).toBe(404)

      // AND: both tickets are still hers, closed
      const { rows } = await executeQuery('SELECT status, owner_id FROM tickets ORDER BY id')
      expect(rows).toEqual([
        { status: 'closed', owner_id: alice.user.id },
        { status: 'closed', owner_id: alice.user.id },
      ])
    }
  )

  test(
    'APP-PAGES-DATATABLE-093: a bulk update naming no field is refused rather than reported done, and null is how it clears a field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Alice's two tickets
      await startServerWithSchema(ownTicketsBulkApp)
      const alice = await createAuthenticatedMember({ email: 'alice@help-desk.example' })
      await executeQuery(
        `INSERT INTO tickets (id, title, status, owner_id) VALUES
          (1, 'VPN drops every hour', 'open', '${alice.user.id}'),
          (2, 'Printer on floor 3 jams', 'open', '${alice.user.id}')`
      )

      // WHEN: a bulk update carries the single-record form's clear marker
      const marker = await request.post(
        '/api/tables/tickets/records/bulk-update',
        bulkUpdate(['1', '2'], { title__clear: '1' })
      )

      // THEN: it is refused as the records API refuses a field it does not
      // know, in the create road's words, and nothing is written
      expect(marker.status()).toBe(400)
      expect(((await marker.json()) as { message: string }).message).toBe(
        "Field 'title__clear' is not declared on this table"
      )
      const untouched = await executeQuery('SELECT title FROM tickets ORDER BY id')
      expect(untouched.rows).toEqual([
        { title: 'VPN drops every hour' },
        { title: 'Printer on floor 3 jams' },
      ])

      // WHEN (control): the same clear is stated as JSON null
      const cleared = await request.post(
        '/api/tables/tickets/records/bulk-update',
        bulkUpdate(['1', '2'], { status: null })
      )

      // THEN: both tickets lose their status and keep their titles
      expect(cleared.status()).toBe(200)
      const { rows } = await executeQuery('SELECT title, status FROM tickets ORDER BY id')
      expect(rows).toEqual([
        { title: 'VPN drops every hour', status: null },
        { title: 'Printer on floor 3 jams', status: null },
      ])
    }
  )
})

/**
 * APP-PAGES-DATATABLE-095 — an escaped record token in a row action's request
 * body is sent as written (DEC-241).
 *
 * A backslash directly before a record token prints the token itself, without the backslash,
 * wherever a record fills the text: a row action's `url`, `filename` and `body` read their
 * `$record.` tokens by the same rule as every other text.
 *
 * The library below keeps page snippets, each with a line of usage advice. Its
 * "Make a variant" action writes a new snippet whose name is filled from the
 * clicked row and whose usage advice quotes the token an author writes. The
 * written row is read back from the table, so the assertion is on what the
 * action sent, not on how the grid draws it.
 */
const snippetLibraryApp = {
  name: 'datatable-row-action-escaped-token-app',
  tables: [
    {
      name: 'snippets',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'usage', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'snippets',
      path: '/snippets',
      meta: { lang: 'en-US', title: 'Snippets', description: 'Reusable page snippets' },
      components: [
        {
          type: 'table',
          props: { id: 'snippets-grid', 'aria-label': 'Snippets' },
          dataSource: { table: 'snippets' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'usage', label: 'Usage' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Make a variant',
                  action: {
                    type: 'fetch',
                    method: 'POST',
                    url: '/api/tables/snippets/records',
                    body: {
                      name: '$record.name (variant)',
                      usage: 'Write \\$record.name where the name should print',
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: Escaped Tokens In A Row Action', () => {
  test(
    'APP-PAGES-DATATABLE-095: an escaped record token in a row action body is sent as the token itself, while an unescaped token beside it is filled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a snippet library whose row action writes a variant of the
      // clicked snippet, its name filled from the row and its usage advice
      // quoting the escaped token `\$record.name`
      await startServerWithSchema(snippetLibraryApp)
      await executeQuery([
        "INSERT INTO snippets (name, usage) VALUES ('Greeting', 'Opens every welcome page')",
      ])
      await page.goto('/snippets')
      const grid = page.getByRole('grid', { name: 'Snippets' })
      const greeting = grid.getByRole('row', { name: /Greeting/ })

      // WHEN: the editor makes a variant of the Greeting snippet
      await greeting.getByRole('button', { name: 'Make a variant' }).click()

      // THEN: the variant is written (positive control: the action ran, and its
      // unescaped token was filled with the clicked row's name)
      await expect
        .poll(async () => {
          const { rows } = await executeQuery(
            "SELECT usage FROM snippets WHERE name = 'Greeting (variant)'"
          )
          return rows.length
        })
        .toBe(1)

      // AND: its usage advice carries the token itself — no backslash, no value.
      const { rows } = await executeQuery(
        "SELECT usage FROM snippets WHERE name = 'Greeting (variant)'"
      )
      expect(rows).toEqual([{ usage: 'Write $record.name where the name should print' }])
    }
  )

  // ── A configured column on a field its reader may not read ────────────────
  //
  // An author may list a column the table restricts. For a reader the records
  // API masks it from, the grid must neither draw the column nor name it in
  // the page — an empty column under a header names a field she may not know.
  // The deal name, configured beside it, is the control that the configured
  // columns are drawn.

  test(
    'APP-PAGES-DATATABLE-099: a configured column on a field its reader may not read is neither drawn nor named',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a deal grid configured with a name column and a margin column,
      // and Omar, a member, who may not read the margin
      await startServerWithSchema(hiddenColumnApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
      )
      await createAuthenticatedMember({ email: 'omar@pipeline.example' })

      // AND: the records API answers Omar the deal without its margin
      const api = await page.request.get('/api/tables/deals/records')
      expect(api.status()).toBe(200)
      expect(await api.text()).not.toContain('margin_pct')

      // WHEN: he opens the grid
      const html = await (await page.request.get('/deals')).text()
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the name column is drawn
      await expect(page.getByRole('columnheader', { name: 'Deal' })).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Alpha' })).toBeVisible()

      // AND: the margin column is neither drawn nor named in the page
      await expect(page.getByRole('columnheader', { name: 'Margin' })).toHaveCount(0)
      expect(html).not.toContain('margin_pct')
    }
  )
})

/**
 * A pipeline under field permissions (APP-PAGES-DATATABLE-099): every signed-in person reads,
 * creates and edits deals, but only an admin writes the cost centre, and only
 * an admin reads or writes the margin.
 */
const hiddenColumnApp = {
  name: 'deal-field-permissions',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-select', options: ['Prospect', 'Won'] },
        { name: 'cost_centre', type: 'single-line-text' },
        { name: 'margin_pct', type: 'integer' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [
          { field: 'margin_pct', read: ['admin'], write: ['admin'] },
          { field: 'cost_centre', write: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Deal pipeline' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'margin_pct', label: 'Margin' },
          ],
        },
      ],
    },
  ],
} as const

// ── A row action's confirm names the row it is about ────────────────────────
//
// A row action's confirm is armed for ONE record, and `$record.<field>` in its title, message or
// string prompt is the only way it can say which. The substitution is the platform's one
// `$record.*` substitutor, and its output is TEXT: a value holding markup is printed, never parsed
// — a confirm is the last thing an operator reads before a destructive write, so it shows the
// record's own characters.

const confirmNamesRowApp = {
  name: 'datatable-confirm-names-row-app',
  tables: [
    {
      name: 'suppliers_101',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'city', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'suppliers-101',
      name: 'suppliers-101',
      path: '/suppliers-101',
      meta: { lang: 'en-US', title: 'Suppliers', description: 'Suppliers we buy from' },
      components: [
        {
          type: 'table',
          props: { id: 'suppliers-101-grid', 'aria-label': 'Suppliers' },
          dataSource: { table: 'suppliers_101' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'city', label: 'City' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Remove',
                  variant: 'destructive',
                  confirm: {
                    title: 'Remove $record.name?',
                    message: '$record.name of $record.city leaves the supplier list.',
                    role: 'alertdialog',
                    confirmLabel: 'Remove',
                    cancelLabel: 'Keep',
                  },
                  action: { type: 'crud', operation: 'delete', table: 'suppliers_101' },
                },
                {
                  label: 'Pause',
                  confirm: 'Pause orders to $record.name?',
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'suppliers_101',
                    data: { city: 'paused' },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: Confirm Names The Row', () => {
  test(
    'APP-PAGES-DATATABLE-101: an object confirm fills $record.* in its title and message from the row it was armed for',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two suppliers in a grid whose Remove asks a question naming the row
      await startServerWithSchema(confirmNamesRowApp)
      await executeQuery([
        "INSERT INTO suppliers_101 (name, city) VALUES ('Moulin Bertrand', 'Dijon')",
        "INSERT INTO suppliers_101 (name, city) VALUES ('Fromagerie Alpine', 'Annecy')",
      ])
      await page.goto('/suppliers-101')
      const grid = page.getByRole('grid', { name: 'Suppliers' })

      // WHEN: the operator presses Remove on the SECOND row
      await grid
        .getByRole('row', { name: /Fromagerie Alpine/ })
        .getByRole('button', { name: 'Remove' })
        .click()

      // THEN: the question is named by that row's values, in title and message —
      // not the first row's, and not the tokens as written
      const gate = page.getByRole('alertdialog', { name: 'Remove Fromagerie Alpine?' })
      await expect(gate).toBeVisible()
      await expect(gate).toContainText('Fromagerie Alpine of Annecy leaves the supplier list.')
      await expect(gate).not.toContainText('$record')
      await expect(gate).not.toContainText('Moulin Bertrand')

      // AND: answering it still removes that row and only that row
      await gate.getByRole('button', { name: 'Remove' }).click()
      await expect(grid.getByRole('gridcell', { name: 'Fromagerie Alpine' })).toHaveCount(0)
      await expect(grid.getByRole('gridcell', { name: 'Moulin Bertrand' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-102: a string confirm fills $record.* in its prompt from the row it was armed for',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a supplier in a grid whose Pause asks a one-line question
      await startServerWithSchema(confirmNamesRowApp)
      await executeQuery([
        "INSERT INTO suppliers_101 (name, city) VALUES ('Moulin Bertrand', 'Dijon')",
      ])
      await page.goto('/suppliers-101')
      const grid = page.getByRole('grid', { name: 'Suppliers' })

      // WHEN: the operator presses Pause on the row
      await grid
        .getByRole('row', { name: /Moulin Bertrand/ })
        .getByRole('button', { name: 'Pause' })
        .click()

      // THEN: the prompt names the supplier, and is the dialog's accessible name
      const gate = page.getByRole('alertdialog', { name: 'Pause orders to Moulin Bertrand?' })
      await expect(gate).toBeVisible()
      await expect(gate).not.toContainText('$record')
    }
  )

  test(
    'APP-PAGES-DATATABLE-103: a record value holding markup is printed in the confirm as text, never drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a supplier whose name someone filled with markup — an image whose
      // failed load would run script, and a bold tag
      await startServerWithSchema(confirmNamesRowApp)
      await executeQuery([
        "INSERT INTO suppliers_101 (name, city) VALUES ('<img src=x onerror=\"window.__confirmXss=1\"><b>Acme</b>', 'Lyon')",
      ])
      await page.goto('/suppliers-101')
      const grid = page.getByRole('grid', { name: 'Suppliers' })

      // WHEN: the operator presses Remove on that row
      await grid
        .getByRole('row')
        .filter({ hasText: 'Lyon' })
        .getByRole('button', { name: 'Remove' })
        .click()

      // THEN (control): the question is open and was filled from the row — the
      // literal markup is its text, which also proves the substitution ran
      const gate = page.getByRole('alertdialog')
      await expect(gate).toBeVisible()
      await expect(gate).toContainText('<b>Acme</b> of Lyon leaves the supplier list.')

      // AND: none of it was drawn — no element came out of the value, and no
      // script ran
      await expect(gate.locator('img')).toHaveCount(0)
      await expect(gate.locator('b')).toHaveCount(0)
      expect(await page.evaluate(() => (window as { __confirmXss?: number }).__confirmXss)).toBe(
        undefined
      )
    }
  )
})

// ── A row action can start an automation ────────────────────────────────────
//
// An action column entry `{ type: automation, name, inputData: { id: '$record.id' } }` starts that
// automation from the row, as a page `button` with the same action does. The criterion names the
// effect (a run of that automation, carrying the clicked row), not the road the press takes.

const snoozeRowActionApp = {
  name: 'row-action-automation-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'follow_ups',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'done', type: 'checkbox' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'snooze',
      trigger: { type: 'manual' as const, requiredRole: 'admin' },
      actions: [
        {
          name: 'stamp',
          type: 'date' as const,
          operator: 'now' as const,
          props: { pattern: 'yyyy-MM-dd' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'follow-ups',
      path: '/follow-ups',
      access: ['admin'],
      meta: { lang: 'en-US', title: 'Follow-ups', description: 'Customer follow-ups' },
      components: [
        {
          type: 'table',
          props: { id: 'follow-ups-grid', 'aria-label': 'Follow-ups' },
          dataSource: { table: 'follow_ups' },
          columns: [
            { field: 'title', label: 'Title' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Snooze',
                  action: { type: 'automation', name: 'snooze', inputData: { id: '$record.id' } },
                },
                {
                  label: 'Done',
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'follow_ups',
                    data: { done: true },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: A Row Action Starts An Automation', () => {
  test(
    'APP-PAGES-DATATABLE-104: an automation row action starts a run of that automation carrying the clicked row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an admin on a follow-up grid whose rows can be snoozed by the
      // `snooze` automation, with two follow-ups on screen
      await startServerWithSchema(snoozeRowActionApp)
      await createAuthenticatedAdmin()
      await executeQuery([
        "INSERT INTO follow_ups (id, title) VALUES (11, 'Call Atelier Moreau back')",
        "INSERT INTO follow_ups (id, title) VALUES (12, 'Send the Dufour quote')",
      ])
      await page.goto('/follow-ups')
      const grid = page.getByRole('grid', { name: 'Follow-ups' })
      await expect(grid.getByRole('gridcell', { name: 'Send the Dufour quote' })).toBeVisible()
      expect(await findAutomationRunsByName(executeQuery, 'snooze')).toHaveLength(0)

      // WHEN: the admin presses Snooze on the Dufour row
      const press = page.waitForRequest(
        (req) => req.method() === 'POST' && req.url().includes('/api/automations/snooze/')
      )
      await grid
        .getByRole('row', { name: /Send the Dufour quote/ })
        .getByRole('button', { name: 'Snooze' })
        .click()

      // THEN: the press leaves the browser
      await press

      // AND: exactly one run of `snooze` exists, started with the Dufour row's
      // id (row 12), never the other row's
      await expect
        .poll(async () => (await findAutomationRunsByName(executeQuery, 'snooze')).length)
        .toBe(1)
      const [run] = await findAutomationRunsByName(executeQuery, 'snooze')
      const triggerData = (
        typeof run!.triggerData === 'string' ? JSON.parse(run!.triggerData) : run!.triggerData
      ) as { readonly input?: { readonly id?: unknown }; readonly body?: { readonly id?: unknown } }
      expect(String(triggerData.input?.id ?? triggerData.body?.id)).toBe('12')
    }
  )
})

// ============================================================================
// A bulk action's confirmation names its buttons (APP-PAGES-DATATABLE-105)
//
// The selection bar asks a bulk action's question and answers it with two buttons. A bulk action's
// `confirm` takes the same object as a row action's, with `confirmLabel` and `cancelLabel`, so the
// button that deletes forty checks can say Delete. The string form keeps "Confirm" and "Cancel".
// ============================================================================

/** A monitoring desk's uptime checks, two of them selectable for deletion. */
const checksBulkSchema = {
  name: 'bulk-confirm-labels',
  tables: [
    {
      id: 1,
      name: 'checks',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'target', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'checks',
      path: '/checks',
      meta: { lang: 'en-US', title: 'Checks', description: 'Uptime checks' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'checks', sort: [{ field: 'target', direction: 'asc' }] },
          columns: [{ field: 'target' }, { field: 'status' }],
          selection: { mode: 'multiple', showCheckboxes: true },
          bulkActions: [
            {
              label: 'Delete checks',
              action: { type: 'crud', operation: 'delete', table: 'checks' },
              confirm: {
                message: 'Delete {count} checks?',
                confirmLabel: 'Delete',
                cancelLabel: 'Keep',
              },
            },
            {
              label: 'Mark muted',
              action: {
                type: 'crud',
                operation: 'update',
                table: 'checks',
                data: { status: 'muted' },
              },
              confirm: 'Mute {count} checks?',
            },
          ],
        },
      ],
    },
  ],
} as const

const CHECK_ROWS = [
  "INSERT INTO checks (target, status) VALUES ('api.example.com', 'up'), ('shop.example.com', 'up'), ('www.example.com', 'up')",
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: Bulk Confirm Labels', () => {
  test(
    'APP-PAGES-DATATABLE-105: a bulk action whose confirm object names its buttons is answered by those buttons, while a string confirm keeps Confirm',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: three checks and two bulk actions — a delete whose confirm names
      // its buttons Delete and Keep, and a mute whose confirm is a plain string
      await startServerWithSchema(checksBulkSchema)
      await executeQuery(CHECK_ROWS)
      await page.goto('/checks')
      await waitForIslandReady(page, '[data-island="table"]')
      const checkboxes = page.locator('tbody input[type="checkbox"]')

      // WHEN: the operator selects two checks and asks to mute them
      await checkboxes.nth(0).check()
      await checkboxes.nth(1).check()
      await page.getByRole('button', { name: 'Mark muted' }).click()

      // THEN (control): the string confirm is answered by the default buttons,
      // so the bar's confirm affordance is on screen and found by this locator
      await expect(page.getByText('Mute 2 checks?')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()

      // WHEN: the operator asks to delete the same two checks
      await page.getByRole('button', { name: 'Delete checks' }).click()

      // THEN: the prompt counts the selection and its buttons are the ones the
      // author named, with no generic Confirm beside them
      await expect(page.getByText('Delete 2 checks?')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Keep', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0)

      // WHEN: the operator answers Delete
      await page.getByRole('button', { name: 'Delete', exact: true }).click()

      // THEN: the two selected checks are gone and the third is left
      await expect
        .poll(async () => {
          const rows = await executeQuery(
            'SELECT target FROM checks WHERE deleted_at IS NULL ORDER BY target'
          )
          return rows.rows.map((row) => row.target)
        })
        .toEqual(['www.example.com'])
    }
  )
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: a row action while its request is on its way', () => {
  test(
    'APP-PAGES-DATATABLE-106: a row action locks only its own row, reads Saving… beside a spinner, and a second press sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two pending orders, with the update of ORD-101 held open
      await startServerWithSchema(shippingDeskApp)
      await executeQuery(SHIPPING_ROWS)
      const first = await holdRequests(page, '**/api/tables/orders/records/101', {
        method: 'PATCH',
      })
      await page.goto('/shipping')
      await waitForIslandReady(page)
      const shipFirst = shipButtonOf(page, 'ORD-101')
      const shipSecond = shipButtonOf(page, 'ORD-102')

      // WHEN: the operator ships ORD-101, then presses its button again
      await shipFirst.click()

      // THEN: that button is in flight, and the second press sends nothing more
      await expectInFlight(shipFirst, 'Saving…')
      await pressAgain(page, shipFirst)
      await first.reached(1)

      // AND: ORD-102's button is untouched and ships its own order meanwhile
      await expectAtRest(shipSecond, 'Mark Shipped')
      const secondUpdate = page.waitForRequest(
        (request) =>
          request.url().includes('/api/tables/orders/records/102') && request.method() === 'PATCH'
      )
      await shipSecond.click()
      await secondUpdate

      // WHEN: ORD-101's update is answered
      first.release()

      // THEN: both orders are shipped, each written once
      await expect
        .poll(async () => {
          const result = await executeQuery(
            "SELECT count(*)::int AS n FROM orders WHERE status = 'shipped'"
          )
          return (result.rows[0] as { readonly n: number }).n
        })
        .toBe(2)
      await expectAtRest(shipFirst, 'Mark Shipped')
      expect(first.count()).toBe(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-107: a refused row action gives its button back with the focus on it, then shows onError',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two pending orders, the update of ORD-102 refused by the server
      await startServerWithSchema(shippingDeskApp)
      await executeQuery(SHIPPING_ROWS)
      const refusal = await holdRequests(page, '**/api/tables/orders/records/102', {
        method: 'PATCH',
        answer: { status: 500, body: { message: 'The carrier is unavailable' } },
      })
      await page.goto('/shipping')
      await waitForIslandReady(page)
      const shipSecond = shipButtonOf(page, 'ORD-102')

      // WHEN: the operator ships ORD-102 and the refusal comes back
      await shipSecond.click()
      await expectInFlight(shipSecond, 'Saving…')
      refusal.release()

      // THEN: the row's button is given back with the focus on it — not on the
      // page's main region — and the error toast shows
      await expectAtRest(shipSecond, 'Mark Shipped')
      await expect(shipSecond).toBeFocused()
      await expect(
        page.locator('[data-toast]', { hasText: 'Could not ship the order' })
      ).toBeVisible()
    }
  )
})

// ============================================================================
// A row action's automation moves on with its row (APP-PAGES-DATATABLE-108)
//
// Once the start of a row action's automation is accepted, the page follows `onSuccess.navigate`,
// with `$record.*` filled from the row that was pressed — the way its `inputData` is — never from
// another row.
// ============================================================================

/** The follow-up grid, whose "Prepare the call" row action opens that follow-up's page. */
const prepareCallApp = {
  name: 'row-action-navigate-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'follow_ups',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'prepare-call',
      trigger: { type: 'manual' as const, requiredRole: 'admin' },
      actions: [
        {
          name: 'stamp',
          type: 'date' as const,
          operator: 'now' as const,
          props: { pattern: 'yyyy-MM-dd' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'follow-ups',
      path: '/follow-ups',
      access: ['admin'],
      meta: { lang: 'en-US', title: 'Follow-ups', description: 'Customer follow-ups' },
      components: [
        {
          type: 'table',
          props: { id: 'follow-ups-grid', 'aria-label': 'Follow-ups' },
          dataSource: { table: 'follow_ups' },
          columns: [
            { field: 'title', label: 'Title' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Prepare the call',
                  action: {
                    type: 'automation',
                    name: 'prepare-call',
                    inputData: { id: '$record.id' },
                    onSuccess: {
                      toast: { message: 'Call sheet ready', variant: 'success' },
                      navigate: '/follow-ups/$record.id',
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'follow-up',
      path: '/follow-ups/:id',
      access: ['admin'],
      meta: { lang: 'en-US', title: 'Follow-up', description: 'One follow-up' },
      components: [{ type: 'text', element: 'h1', content: 'Call sheet' }],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: A Row Action Moves On With Its Row', () => {
  test(
    'APP-PAGES-DATATABLE-108: an automation row action follows onSuccess.navigate to the address of the row that was pressed once its start is accepted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an admin on the follow-up grid, two follow-ups on screen
      await startServerWithSchema(prepareCallApp)
      await createAuthenticatedAdmin()
      await executeQuery([
        "INSERT INTO follow_ups (id, title) VALUES (11, 'Call Atelier Moreau back')",
        "INSERT INTO follow_ups (id, title) VALUES (12, 'Send the Dufour quote')",
      ])
      await page.goto('/follow-ups')
      const grid = page.getByRole('grid', { name: 'Follow-ups' })
      await expect(grid.getByRole('gridcell', { name: 'Send the Dufour quote' })).toBeVisible()

      // WHEN: the admin prepares the call on the Dufour row
      await grid
        .getByRole('row', { name: /Send the Dufour quote/ })
        .getByRole('button', { name: 'Prepare the call' })
        .click()

      // THEN: the start is confirmed, then the admin lands on the Dufour
      // follow-up (row 12), never the other row's
      await expect(page.locator('[data-toast]', { hasText: 'Call sheet ready' })).toBeVisible()
      await expect(page).toHaveURL('/follow-ups/12')
      await expect(page.getByRole('heading', { name: 'Call sheet' })).toBeVisible()
    }
  )
})

// ============================================================================
// A row action closes the dialog its grid sits in (APP-PAGES-DATATABLE-109, -110)
//
// Once the start of a row action's automation is accepted, `onSuccess.close: true` closes the
// innermost overlay holding the table, after the toast. A refused start closes nothing: the dialog
// stays open and the `onError` toast says why.
// ============================================================================

/** An accounts page whose "Overdue invoices" dialog lists invoices a reminder can be sent for. */
const overdueRemindersApp = {
  name: 'overdue-reminders',
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'customer', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'send-reminder',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'stamp',
          type: 'date',
          operator: 'now',
          props: { pattern: 'yyyy-MM-dd' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'accounts',
      path: '/accounts',
      meta: { lang: 'en-GB', title: 'Accounts', description: 'Money owed to the studio' },
      components: [
        { type: 'text', element: 'h1', content: 'Accounts receivable' },
        {
          type: 'button',
          props: {
            id: 'open-overdue',
            label: 'Overdue invoices',
            interactions: { click: { modal: 'overdue-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'overdue-dialog', title: 'Overdue invoices' },
          children: [
            {
              type: 'table',
              props: { id: 'overdue-grid', 'aria-label': 'Invoices past their due date' },
              dataSource: { table: 'invoices', sort: [{ field: 'reference', direction: 'asc' }] },
              columns: [
                { field: 'reference', label: 'Invoice' },
                { field: 'customer', label: 'Customer' },
                {
                  type: 'actions',
                  label: 'Actions',
                  actions: [
                    {
                      label: 'Send reminder',
                      action: {
                        type: 'automation',
                        name: 'send-reminder',
                        inputData: { id: '$record.id' },
                        onSuccess: {
                          toast: { message: 'Reminder sent', variant: 'success' },
                          close: true,
                        },
                        onError: {
                          toast: { message: 'The reminder could not be sent', variant: 'error' },
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const OVERDUE_INVOICES = [
  "INSERT INTO invoices (id, reference, customer) VALUES (21, 'INV-2026-014', 'Atelier Moreau')",
  "INSERT INTO invoices (id, reference, customer) VALUES (22, 'INV-2026-019', 'Maison Dufour')",
]

/** Every start of `send-reminder`, whatever query string it carries. */
const SEND_REMINDER_START = /\/api\/automations\/send-reminder\/form-action(\?|$)/

/** Open the Overdue invoices dialog and wait until its grid shows the Dufour invoice. */
const openOverdueDialog = async (page: Page) => {
  await page.goto('/accounts')
  await waitForIslandReady(page, '[data-island="dialog"]')
  await page.locator('#open-overdue').click()
  const dialog = page.getByRole('dialog', { name: 'Overdue invoices' })
  await expect(dialog).toBeVisible()
  const grid = dialog.getByRole('grid', { name: 'Invoices past their due date' })
  await expect(grid.getByRole('gridcell', { name: 'INV-2026-019' })).toBeVisible()
  return { dialog, grid }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: A Row Action Closes The Overlay Around Its Grid', () => {
  test(
    'APP-PAGES-DATATABLE-109: an automation row action whose onSuccess sets close closes the dialog holding the table once its start is accepted, after its toast',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the accounts page, its Overdue invoices dialog open on two invoices
      await startServerWithSchema(overdueRemindersApp)
      await executeQuery(OVERDUE_INVOICES)
      const { dialog, grid } = await openOverdueDialog(page)

      // WHEN: the accountant sends a reminder for the Dufour invoice
      const started = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && SEND_REMINDER_START.test(response.url())
      )
      await grid
        .getByRole('row', { name: /INV-2026-019/ })
        .getByRole('button', { name: 'Send reminder' })
        .click()

      // THEN: the start is accepted
      expect((await started).ok()).toBe(true)

      // AND: the reminder is confirmed, and the dialog closes behind it
      await expect(page.locator('[data-toast]', { hasText: 'Reminder sent' })).toBeVisible()
      await expect(dialog).toBeHidden()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // AND: the accountant is still on the accounts page — the close did not reload it
      await expect(page).toHaveURL('/accounts')
      await expect(page.getByRole('heading', { name: 'Accounts receivable' })).toBeVisible()

      // AND: exactly one run of the reminder was started
      await expect
        .poll(async () => (await findAutomationRunsByName(executeQuery, 'send-reminder')).length)
        .toBe(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-110: a refused start of a row action that would close leaves the dialog holding the table open and shows onError',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the Overdue invoices dialog open, the mail relay about to refuse the start
      await startServerWithSchema(overdueRemindersApp)
      await executeQuery(OVERDUE_INVOICES)
      const refusal = await holdRequests(page, SEND_REMINDER_START, {
        method: 'POST',
        answer: { status: 503, body: { message: 'The mail relay is unavailable' } },
      })
      const { dialog, grid } = await openOverdueDialog(page)

      // WHEN: the accountant sends a reminder for the Moreau invoice and the refusal comes back
      await grid
        .getByRole('row', { name: /INV-2026-014/ })
        .getByRole('button', { name: 'Send reminder' })
        .click()
      await expect.poll(() => refusal.count()).toBe(1)
      refusal.release()

      // THEN: the refusal is shown
      await expect(
        page.locator('[data-toast]', { hasText: 'The reminder could not be sent' })
      ).toBeVisible()

      // AND: nothing closed — the dialog and its grid are still open, and no success was told
      await expect(dialog).toBeVisible()
      await expect(grid.getByRole('gridcell', { name: 'INV-2026-014' })).toBeVisible()
      await expect(page.locator('[data-toast]', { hasText: 'Reminder sent' })).toHaveCount(0)
    }
  )
})

// ============================================================================
// Whichever confirm gates it, a row action reaches its overlay; a row action
// that writes its row moves on; and the toast follows the reader
// (APP-PAGES-DATATABLE-111, -112, -113)
//
// A row action behind a confirm dialog with its own title and buttons closes the overlay around its
// table as any other does, though the dialog has removed the pressed button by the time the action
// answers. A `crud` row action follows `navigate` as well as its toast and `close`. And a toast
// beside a move to another page is drawn on the page the reader lands on.
// ============================================================================

/** The accounts page again, its reminder now asked for in a confirm dialog of its own. */
const confirmedRemindersApp = {
  name: 'confirmed-reminders',
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'customer', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'send-reminder',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'stamp',
          type: 'date' as const,
          operator: 'now' as const,
          props: { pattern: 'yyyy-MM-dd' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'accounts',
      path: '/accounts',
      meta: { lang: 'en-GB', title: 'Accounts', description: 'Money owed to the studio' },
      components: [
        { type: 'text', element: 'h1', content: 'Accounts receivable' },
        {
          type: 'button',
          props: {
            id: 'open-overdue',
            label: 'Overdue invoices',
            interactions: { click: { modal: 'overdue-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'overdue-dialog', title: 'Overdue invoices' },
          children: [
            {
              type: 'table',
              props: { id: 'overdue-grid', 'aria-label': 'Invoices past their due date' },
              dataSource: {
                table: 'invoices',
                sort: [{ field: 'reference', direction: 'asc' as const }],
              },
              columns: [
                { field: 'reference', label: 'Invoice' },
                { field: 'customer', label: 'Customer' },
                {
                  type: 'actions',
                  label: 'Actions',
                  actions: [
                    {
                      label: 'Send reminder',
                      confirm: {
                        title: 'Send a reminder to $record.customer?',
                        message:
                          'They receive invoice $record.reference again, with its payment link.',
                        confirmLabel: 'Send it',
                        cancelLabel: 'Not now',
                      },
                      action: {
                        type: 'automation' as const,
                        name: 'send-reminder',
                        inputData: { id: '$record.id' },
                        onSuccess: {
                          toast: { message: 'Reminder sent', variant: 'success' as const },
                          close: true,
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

/** A paid-invoices grid whose "Mark paid" row action writes the row, then opens its receipt. */
const markPaidApp = {
  name: 'mark-paid',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      access: ['admin'],
      meta: { lang: 'en-GB', title: 'Invoices', description: 'Invoices awaiting payment' },
      components: [
        {
          type: 'table',
          props: { id: 'invoices-grid', 'aria-label': 'Invoices' },
          dataSource: {
            table: 'invoices',
            sort: [{ field: 'reference', direction: 'asc' as const }],
          },
          columns: [
            { field: 'reference', label: 'Invoice' },
            { field: 'status', label: 'Status' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Mark paid',
                  action: {
                    type: 'crud' as const,
                    operation: 'update' as const,
                    table: 'invoices',
                    data: { status: 'paid' },
                    onSuccess: {
                      toast: { message: 'Marked as paid', variant: 'success' as const },
                      navigate: '/invoices/$record.id/receipt',
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'receipt',
      path: '/invoices/:id/receipt',
      access: ['admin'],
      meta: { lang: 'en-GB', title: 'Receipt', description: 'Payment receipt' },
      components: [{ type: 'text', element: 'h1', content: 'Payment receipt' }],
    },
  ],
}

const UNPAID_INVOICES = [
  "INSERT INTO invoices (id, reference, status) VALUES (31, 'INV-2026-021', 'due')",
  "INSERT INTO invoices (id, reference, status) VALUES (32, 'INV-2026-024', 'due')",
]

/** Open the confirmed-reminders dialog, confirm a reminder for the Dufour invoice. */
const confirmDufourReminder = async (page: Page) => {
  const { dialog, grid } = await openOverdueDialog(page)
  await grid
    .getByRole('row', { name: /INV-2026-019/ })
    .getByRole('button', { name: 'Send reminder' })
    .click()
  const confirm = page.getByRole('alertdialog', { name: 'Send a reminder to Maison Dufour?' })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Send it' }).click()
  return { dialog }
}

/** Mark the second invoice paid from its row. */
const markSecondInvoicePaid = async (page: Page) => {
  await page.goto('/invoices')
  const grid = page.getByRole('grid', { name: 'Invoices' })
  await expect(grid.getByRole('gridcell', { name: 'INV-2026-024' })).toBeVisible()
  await grid
    .getByRole('row', { name: /INV-2026-024/ })
    .getByRole('button', { name: 'Mark paid' })
    .click()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: Every Row Action Answers Through The Shared Outcome', () => {
  test(
    'APP-PAGES-DATATABLE-111: a row action behind a confirm dialog of its own whose onSuccess sets close closes the dialog holding the table once confirmed and accepted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the accounts page, its Overdue invoices dialog open on two invoices
      await startServerWithSchema(confirmedRemindersApp)
      await executeQuery(OVERDUE_INVOICES)

      // WHEN: the accountant asks to remind Maison Dufour, and confirms in the dialog that asks
      const started = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && SEND_REMINDER_START.test(response.url())
      )
      const { dialog } = await confirmDufourReminder(page)

      // THEN: the start is accepted and confirmed
      expect((await started).ok()).toBe(true)
      await expect(page.locator('[data-toast]', { hasText: 'Reminder sent' })).toBeVisible()

      // AND: the Overdue invoices dialog closes behind it, as with a one-line prompt
      await expect(dialog).toBeHidden()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page).toHaveURL('/accounts')
    }
  )

  test(
    'APP-PAGES-DATATABLE-112: a crud row action follows onSuccess.navigate to the address of the row it wrote once the write is accepted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an admin on the invoices grid, two invoices due
      await startServerWithSchema(markPaidApp)
      await createAuthenticatedAdmin()
      await executeQuery(UNPAID_INVOICES)

      // WHEN: she marks the second invoice paid from its row
      await markSecondInvoicePaid(page)

      // THEN: that row — and only that row — is written
      await expect
        .poll(async () => (await executeQuery('SELECT id, status FROM invoices ORDER BY id')).rows)
        .toEqual([
          { id: 31, status: 'due' },
          { id: 32, status: 'paid' },
        ])

      // AND: she lands on that invoice's receipt, never the other row's
      await expect(page).toHaveURL('/invoices/32/receipt')
      await expect(page.getByRole('heading', { name: 'Payment receipt' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-113: a row action whose toast sits beside a navigate shows the toast on the page it lands on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an admin on the follow-up grid
      await startServerWithSchema(prepareCallApp)
      await createAuthenticatedAdmin()
      await executeQuery([
        "INSERT INTO follow_ups (id, title) VALUES (11, 'Call Atelier Moreau back')",
        "INSERT INTO follow_ups (id, title) VALUES (12, 'Send the Dufour quote')",
      ])
      await page.goto('/follow-ups')

      // WHEN: she prepares the call on the Dufour row
      await page
        .getByRole('grid', { name: 'Follow-ups' })
        .getByRole('row', { name: /Send the Dufour quote/ })
        .getByRole('button', { name: 'Prepare the call' })
        .click()

      // THEN: the call sheet she lands on — a page that raises no toast of its
      // own — shows the confirmation as it loads
      await expect(page).toHaveURL('/follow-ups/12')
      await expect(page.getByRole('heading', { name: 'Call sheet' })).toBeVisible()
      await expect(page.locator('[data-toast]', { hasText: 'Call sheet ready' })).toBeVisible()
    }
  )
})
