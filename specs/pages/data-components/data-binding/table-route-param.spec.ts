/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a table bound to the table the URL names, with its columns
 * derived from that table.
 *
 * Source: src/domain/models/app/pages/components/data-source.ts — `table`
 * Source: src/domain/models/app/pages/components/component-types/data/table/schema.ts — `columnsFrom`
 * Source: src/domain/models/app/pages/page-binding-validation.ts
 *
 * Two bindings that only work together. `dataSource.table: $param.table` says
 * WHICH table; `columnsFrom: table` says the columns come from whatever that
 * turns out to be — a page that learns its table at request time cannot
 * enumerate its own columns, and an operator's tables are not knowable when the
 * config is written.
 *
 * Together they make ONE page definition a records explorer over every table an app declares.
 *
 * WHY NOT A SYSTEM SOURCE. Re-binding this grid to a system source over
 * `/api/tables/:table/records` renders rows and silently drops the record-CRUD
 * the DB binding carries: the `_canCreate` gate and the record drawer both
 * resolve against a declared table, which a response shape is not. `-002` is
 * the test that tells the two apart.
 *
 * WHERE THE CRUD LIVES. A grid whose columns are DERIVED is read in place and
 * edited in the record drawer: every derived column is non-editable, so no
 * cell turns into an input and no add-row trails the grid. Creation is a
 * composed control that opens the drawer in create mode, and a row opens its
 * record there — both bound to the same `$param.table` the grid reads, so the
 * drawer follows the URL exactly as the columns do.
 *
 * The decode rules refuse every incoherent spelling of the two bindings
 * (`-005`, `-006`) before a request is ever served.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Explorer Admin' }
const MEMBER = { email: 'member@example.com', password: 'MemberPass123!', name: 'Explorer Member' }

/**
 * Two tables with DIFFERENT field sets, and ONE page over both. Single-word
 * field names on purpose: a derived header differs from the raw field name only
 * in capitalisation, so the assertions below pin the column WITHOUT pinning a
 * humanisation rule that belongs to the renderer.
 *
 * `salary` is readable by admin alone — the derivation must honour field-level
 * read permissions, or an explorer page becomes a way around them.
 */
const explorerApp = {
  name: 'records-explorer-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      // A singular `label` per table so the create drawer's title names the
      // table the URL resolved ("New contact" vs "New employee", the label lowered after "New"): `-002` reads
      // the title as proof the drawer followed the route, not a fixed table.
      label: 'Contact',
      fields: [
        { name: 'company', type: 'single-line-text' },
        { name: 'email', type: 'single-line-text' },
      ],
      // Declared so the record `-002` opens in the drawer is editable. The
      // permission-derived `editable` default (APP-PAGES-DATATABLE-013) reads a
      // DECLARED `permissions.update` and falls closed when a table declares
      // none, so without this the drawer would show the record read-only for
      // reasons that have nothing to do with the route binding under test.
      permissions: { update: ['admin'] },
    },
    {
      id: 2,
      name: 'employees',
      label: 'Employee',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'salary', type: 'single-line-text' },
      ],
      permissions: { fields: [{ field: 'salary', read: ['admin'] }] },
    },
  ],
  pages: [
    {
      id: 'records',
      name: 'records',
      path: '/records/:table',
      meta: { lang: 'en-US', title: 'Records', description: 'Rows of the named table' },
      components: [
        {
          type: 'button',
          content: 'New record',
          action: { action: 'openSheet', component: 'record-drawer' },
        },
        {
          type: 'table',
          props: { id: 'records-grid' },
          dataSource: { table: '$param.table' },
          columnsFrom: 'table',
          onRowClick: { action: 'openSheet', component: 'record-drawer' },
        },
        { type: 'sheet', id: 'record-drawer', dataSource: { table: '$param.table' } },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-ROUTE-PARAM: table route param', () => {
  test(
    'APP-PAGES-TABLE-ROUTE-PARAM-001: one page definition renders a different table, with that table columns, per URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: two tables with different fields behind one route-bound grid
      await startServerWithSchema(explorerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO contacts (company, email) VALUES ('Acme', 'ops@acme.test')",
        "INSERT INTO employees (name, salary) VALUES ('Alice', '75000')",
      ])

      // WHEN: the page is loaded for contacts
      await page.goto('/records/contacts')

      // THEN: it shows contacts' columns and its row — and none of employees'
      await expect(page.getByRole('columnheader', { name: /company/i })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: /email/i })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: /salary/i })).toHaveCount(0)
      await expect(page.locator('#records-grid')).toContainText('Acme')

      // WHEN: the SAME page definition is loaded for employees
      await page.goto('/records/employees')

      // THEN: the columns changed with the binding, not the page
      await expect(page.getByRole('columnheader', { name: /^name$/i })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: /salary/i })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: /company/i })).toHaveCount(0)
      await expect(page.locator('#records-grid')).toContainText('Alice')
    }
  )

  test(
    'APP-PAGES-TABLE-ROUTE-PARAM-002: the route-bound grid keeps the record-CRUD a system source would drop: a composed create control opens the record drawer in create mode for the table the URL names, and a row opens the record of that table in the drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a route-bound grid over a seeded table, a create control and a
      // record drawer bound to the same `$param.table`
      await startServerWithSchema(explorerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(["INSERT INTO contacts (company, email) VALUES ('Acme', 'ops@acme.test')"])
      await page.goto('/records/contacts')
      await expect(page.getByRole('table')).toBeVisible()

      // WHEN: the operator presses the composed create control
      await page.getByRole('button', { name: 'New record' }).click()

      // THEN: the drawer opens in create mode for contacts — the table the URL
      // names, resolved exactly as the grid's columns were
      const createDialog = page.getByRole('dialog', { name: /^New contact$/ })
      await expect(createDialog).toBeVisible()
      await expect(page).toHaveURL(/[?&]record=new/)

      // WHEN: a company is filled in and saved
      await createDialog.getByRole('textbox', { name: /company/i }).fill('Globex')
      await createDialog.getByRole('button', { name: /^save$/i }).click()

      // THEN: the new row lands in the grid it was created from
      await expect(page.locator('#records-grid')).toContainText('Globex')

      // WHEN: the seeded row is opened. `exact` because an accessible name is
      // matched as a SUBSTRING by default, and `Acme` is one of
      // `ops@acme.test` — the seeded row's other cell.
      await page.goto('/records/contacts')
      await page.getByRole('cell', { name: 'Acme', exact: true }).click()

      // THEN: the drawer shows THAT record of contacts, ready to edit
      const recordDialog = page.getByRole('dialog')
      await expect(recordDialog).toBeVisible()
      await expect(recordDialog.getByRole('textbox', { name: /company/i })).toHaveValue('Acme')

      // WHEN: the SAME create control is pressed on the employees URL
      await page.goto('/records/employees')
      await page.getByRole('button', { name: 'New record' }).click()

      // THEN: the drawer now creates an employee — it followed the URL
      await expect(page.getByRole('dialog', { name: /^New employee$/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABLE-ROUTE-PARAM-003: a segment naming no declared table 404s rather than rendering an empty grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the explorer, and a URL naming a table the app never declared
      await startServerWithSchema(explorerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is requested for it
      const response = await page.goto('/records/invoices')

      // THEN: 404 — "this table does not exist" and "this table is empty" must
      // not look the same to an operator staring at a grid with no rows.
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-TABLE-ROUTE-PARAM-004: a field the caller may not read yields no column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: employees.salary is readable by admin alone, and a member signs in
      await startServerWithSchema(explorerApp, { adminBootstrap: ADMIN })
      await signUp({ email: MEMBER.email, password: MEMBER.password, name: MEMBER.name })
      await signIn({ email: MEMBER.email, password: MEMBER.password })
      await executeQuery(["INSERT INTO employees (name, salary) VALUES ('Alice', '75000')"])

      // WHEN: the member opens the explorer on employees
      await page.goto('/records/employees')

      // THEN: the readable field has a column and the restricted one does not —
      // derivation must not become a way around field-level permissions.
      await expect(page.getByRole('columnheader', { name: /^name$/i })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: /salary/i })).toHaveCount(0)
      // And the value itself never reaches the HTML.
      await expect(page.locator('#records-grid')).not.toContainText('75000')
    }
  )

  test(
    'APP-PAGES-TABLE-ROUTE-PARAM-005: columnsFrom beside authored columns is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a grid declaring both answers to "what are the columns?"
      const boot = startServerWithSchema({
        name: 'columns-conflict-app',
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'company', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: 'records',
            name: 'records',
            path: '/records',
            meta: { lang: 'en-US', title: 'Records', description: 'Rows' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columnsFrom: 'table',
                columns: [{ field: 'company' }],
              },
            ],
          },
        ],
      })

      // THEN: the app refuses to start rather than picking a precedence
      await expect(boot).rejects.toThrow(/columnsFrom/)
      await expect(boot).rejects.toThrow(/keep one/)
    }
  )

  test(
    'APP-PAGES-TABLE-ROUTE-PARAM-006: columnsFrom over a system source is refused at boot, saying why',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a grid asking for derived columns from an endpoint, which
      // describes a response shape rather than a declared table
      const boot = startServerWithSchema({
        name: 'columns-from-system-app',
        pages: [
          {
            id: 'records',
            name: 'records',
            path: '/records',
            meta: { lang: 'en-US', title: 'Records', description: 'Rows' },
            components: [
              {
                type: 'table',
                dataSource: { system: { endpoint: '/api/admin/agents', rowsKey: 'agents' } },
                columnsFrom: 'table',
              },
            ],
          },
        ],
      })

      // THEN: refused offline, naming the missing binding rather than rendering
      // a grid with no columns at request time
      await expect(boot).rejects.toThrow(/dataSource\.table/)
    }
  )

  test(
    'APP-PAGES-TABLE-ROUTE-PARAM-REGRESSION: a records explorer reads any declared table per URL, honours field permissions, and refuses an incoherent column source',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      await startServerWithSchema(explorerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO contacts (company, email) VALUES ('Acme', 'ops@acme.test')",
        "INSERT INTO employees (name, salary) VALUES ('Alice', '75000')",
      ])

      await test.step('APP-PAGES-TABLE-ROUTE-PARAM-001: the same page renders a different table per URL', async () => {
        await page.goto('/records/contacts')
        await expect(page.getByRole('columnheader', { name: /company/i })).toBeVisible()
        await page.goto('/records/employees')
        await expect(page.getByRole('columnheader', { name: /^name$/i })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: /company/i })).toHaveCount(0)
      })

      await test.step('APP-PAGES-TABLE-ROUTE-PARAM-002: the composed create control opens the drawer in create mode for the resolved table', async () => {
        await page.goto('/records/contacts')
        await page.getByRole('button', { name: 'New record' }).click()
        await expect(page.getByRole('dialog', { name: /^New contact$/ })).toBeVisible()
        await page.goto('/records/employees')
        await page.getByRole('button', { name: 'New record' }).click()
        await expect(page.getByRole('dialog', { name: /^New employee$/ })).toBeVisible()
      })

      await test.step('APP-PAGES-TABLE-ROUTE-PARAM-003: an undeclared table 404s', async () => {
        const response = await page.goto('/records/invoices')
        expect(response?.status()).toBe(404)
      })

      await test.step('APP-PAGES-TABLE-ROUTE-PARAM-004: a restricted field yields no column for a member', async () => {
        await signUp({ email: MEMBER.email, password: MEMBER.password, name: MEMBER.name })
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        await page.goto('/records/employees')
        await expect(page.getByRole('columnheader', { name: /salary/i })).toHaveCount(0)
      })

      await test.step('APP-PAGES-TABLE-ROUTE-PARAM-005: both column sources at once is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'columns-conflict-regression-app',
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'company', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              id: 'records',
              name: 'records',
              path: '/records',
              meta: { lang: 'en-US', title: 'Records', description: 'Rows' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'contacts' },
                  columnsFrom: 'table',
                  columns: [{ field: 'company' }],
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/columnsFrom/)
      })

      await test.step('APP-PAGES-TABLE-ROUTE-PARAM-006: columnsFrom over a system source is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'columns-from-system-regression-app',
          pages: [
            {
              id: 'records',
              name: 'records',
              path: '/records',
              meta: { lang: 'en-US', title: 'Records', description: 'Rows' },
              components: [
                {
                  type: 'table',
                  dataSource: { system: { endpoint: '/api/admin/agents', rowsKey: 'agents' } },
                  columnsFrom: 'table',
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/dataSource\.table/)
      })
    }
  )
})
