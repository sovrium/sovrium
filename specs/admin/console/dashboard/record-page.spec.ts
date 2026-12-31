/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  bootAndSignInConsole,
  bootConsole,
  CONSOLE_VIEWER,
  signInConsoleViewer,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the console's read-only page per record.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/record-page.md
 *   → US-ADMIN-CONSOLE-DASHBOARD-RECORD-PAGE
 *
 * A record opens in a sheet over its table's grid, and has an address of its own,
 * `/_admin/records/<table>/<id>`, whose page shows the record and changes nothing: every
 * field the operator may read, as text, a visible way back to the table, and the record's
 * other actions behind one "More". It reads only what the console already reads.
 *
 * The platform capability is specified apart (APP-PAGES-DESCRIPTION-LIST-FIELD-012 …
 * -018) and the console declares the page (`dashboard-data-record.page.json`);
 * the mount hands the console the operator's table for `/records/:table/:id`
 * as for the records grid (DEC-1338).
 */

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/** A bakery's suppliers, each with a website, a city and a note. */
const suppliersApp = {
  name: 'admin-dashboard-record-page-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'suppliers',
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'city', type: 'single-line-text' },
        { name: 'website', type: 'url' },
        { name: 'notes', type: 'long-text' },
        { name: 'portal_password', type: 'single-line-text', writeOnly: true },
      ],
    },
  ],
} as const

const SEED_SUPPLIER =
  "INSERT INTO suppliers (name, city, website, notes) VALUES ('Moulin Bertrand', 'Chartres', 'https://moulin-bertrand.example', 'Stone-ground flour, delivered on Tuesdays.')"

/**
 * A bakery's purchase notes and its projects, each kept by the person who
 * wrote it: a row is readable only by its owner (`owner_id`), and an admin
 * reads them all. Tasks carry no row rule and point at a project.
 */
const ownedNotesApp = {
  name: 'admin-dashboard-record-page-owned-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'body', type: 'long-text' },
        { id: 3, name: 'owner_id', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'projects',
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'owner_id', type: 'single-line-text' },
      ],
    },
    {
      id: 3,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
    },
  ],
} as const

/**
 * A bakery's lease contracts with no row rule: their title and amount are read
 * by an admin alone, and the door code is write-only. A read-only operator
 * therefore reads no field of a contract, only whether its door code is set,
 * and the records API answers 404 for every contract she asks for.
 */
const adminOnlyContractsApp = {
  name: 'admin-dashboard-record-page-contracts-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'contracts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'single-line-text' },
        { id: 3, name: 'door_code', type: 'single-line-text', writeOnly: true },
      ],
      permissions: {
        fields: [
          { field: 'title', read: ['admin'] },
          { field: 'amount', read: ['admin'] },
        ],
      },
    },
  ],
} as const

/**
 * A bakery's catering jobs, each for a client and each broken into tasks and
 * billed by invoices. A client and a task are readable only by the person who
 * owns them; an invoice's fields are read by an admin alone, so a read-only
 * operator reads no invoice at all. A job copies its client's name (a lookup),
 * shouts it (a formula over the lookup), counts its tasks and its invoices,
 * sums its invoices (a rollup), and adds its two counts (a formula over a
 * count).
 */
const cateringJobsApp = {
  name: 'admin-dashboard-record-page-catering-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'owner_id', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'catering_jobs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 3,
          name: 'client_name',
          type: 'lookup',
          relationshipField: 'client',
          relatedField: 'name',
        },
        {
          id: 4,
          name: 'client_banner',
          type: 'formula',
          formula: 'UPPER(client_name)',
          resultType: 'text',
        },
        {
          id: 5,
          name: 'tasks',
          type: 'relationship',
          relatedTable: 'job_tasks',
          relationType: 'one-to-many',
          reciprocalField: 'job',
          displayField: 'title',
        },
        { id: 6, name: 'task_count', type: 'count', relationshipField: 'tasks' },
        {
          id: 7,
          name: 'invoices',
          type: 'relationship',
          relatedTable: 'invoices',
          relationType: 'one-to-many',
          reciprocalField: 'job',
          displayField: 'reference',
        },
        { id: 8, name: 'invoice_count', type: 'count', relationshipField: 'invoices' },
        {
          id: 9,
          name: 'invoice_total',
          type: 'rollup',
          relationshipField: 'invoices',
          relatedField: 'amount',
          aggregation: 'SUM',
        },
        {
          id: 10,
          name: 'open_items',
          type: 'formula',
          formula: 'task_count + invoice_count',
          resultType: 'integer',
        },
      ],
    },
    {
      id: 3,
      name: 'job_tasks',
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'owner_id', type: 'single-line-text' },
        {
          id: 3,
          name: 'job',
          type: 'relationship',
          relatedTable: 'catering_jobs',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
    },
    {
      id: 4,
      name: 'invoices',
      permissions: {
        fields: [
          { field: 'reference', read: ['admin'] },
          { field: 'amount', read: ['admin'] },
          { field: 'job', read: ['admin'] },
        ],
      },
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'integer' },
        {
          id: 3,
          name: 'job',
          type: 'relationship',
          relatedTable: 'catering_jobs',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
    },
  ],
} as const

/** One field of the record page's description list, found by its term. */
const recordField = (page: Page, term: string) =>
  page
    .getByRole('main')
    .locator('[data-slot="description-list-item"]')
    .filter({ has: page.locator('dt', { hasText: term }) })

/** Every app's tables, so the regression reads every criterion on one boot. */
const recordPageRegressionApp = {
  ...ownedNotesApp,
  name: 'admin-dashboard-record-page-regression-app',
  tables: [
    {
      ...suppliersApp.tables[0],
      id: 4,
      fields: suppliersApp.tables[0].fields.map((field, index) => ({ ...field, id: index + 1 })),
    },
    ...ownedNotesApp.tables,
    { ...adminOnlyContractsApp.tables[0], id: 5 },
    ...cateringJobsApp.tables.map((table) => ({ ...table, id: table.id + 5 })),
  ],
}

/** The read-only operator's user id, as SQL, for an `owner_id` column. */
const consoleViewerIdSql = (): string =>
  (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
    ? `(SELECT id FROM auth_user WHERE email = '${CONSOLE_VIEWER.email}')`
    : `(SELECT id FROM auth."user" WHERE email = '${CONSOLE_VIEWER.email}')`

test.describe('US-ADMIN-CONSOLE-DASHBOARD-RECORD-PAGE: read one record on a page of its own', () => {
  test(
    'ADMIN-DASHBOARD-RECORD-PAGE-001: a record opens on its own page that shows every field as text, offers no way to change it, and keeps a visible link back to its table, at 1280 and at 390 wide',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console of a bakery with one supplier
      await bootAndSignInConsole({ startServerWithSchema, signIn }, suppliersApp, ADMIN)
      await executeQuery(SEED_SUPPLIER)

      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(viewport)

        // WHEN: the operator opens the supplier's own address
        const response = await page.goto('/_admin/records/suppliers/1')

        // THEN: the page is the supplier, headed by its name
        expect(response?.status()).toBe(200)
        const main = page.getByRole('main')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Moulin Bertrand')

        // AND: every field reads as text, under its name made readable
        for (const term of ['Name', 'City', 'Website', 'Notes']) {
          await expect(main.locator('dt', { hasText: term }).first(), term).toBeVisible()
        }
        await expect(main.getByText('Chartres', { exact: true })).toBeVisible()
        await expect(main.getByText('Stone-ground flour, delivered on Tuesdays.')).toBeVisible()
        await expect(main.getByRole('link', { name: /moulin-bertrand\.example/ })).toBeVisible()

        // AND: nothing on it changes the record: no field to type in, no Save
        await expect(main.getByRole('textbox')).toHaveCount(0)
        await expect(main.getByRole('button', { name: /^Save/ })).toHaveCount(0)

        // AND: a visible link leads back to the table, without opening a menu
        const back = main.getByRole('link', { name: /suppliers/i }).first()
        await expect(back).toBeVisible()
        await expect(back).toHaveAttribute('href', '/_admin/records/suppliers')

        // AND: the record's other actions wait behind one "More"
        await expect(main.getByRole('button', { name: 'More', exact: true })).toHaveCount(1)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORD-PAGE-002: an address naming a record the table does not hold, or a table the app does not declare, answers the console’s Page not found, with its way back',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console of a bakery with one supplier
      await bootAndSignInConsole({ startServerWithSchema, signIn }, suppliersApp, ADMIN)
      await executeQuery(SEED_SUPPLIER)

      // WHEN: the operator follows an address naming a supplier that does not exist
      const response = await page.goto('/_admin/records/suppliers/999')

      // THEN: the answer is a 404 drawn inside the console, offering a way back
      expect(response?.status()).toBe(404)
      const notFound = page.getByRole('region', { name: 'Page not found' })
      await expect(notFound.getByRole('heading', { name: 'Page not found' })).toBeVisible()
      await expect(notFound.getByRole('link', { name: 'Back to Overview' })).toBeVisible()

      // AND: an address naming a table the app does not declare answers the same
      expect((await page.goto('/_admin/records/invoices/1'))?.status()).toBe(404)
      await expect(
        page.getByRole('region', { name: 'Page not found' }).getByRole('heading')
      ).toHaveText('Page not found')
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORD-PAGE-003: a write-only field reads « Set » or « Not set » on the record page, never its value',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console of a bakery whose supplier keeps its
      // portal password, write-only, and a second supplier with none stored
      await bootAndSignInConsole({ startServerWithSchema, signIn }, suppliersApp, ADMIN)
      await executeQuery(SEED_SUPPLIER)
      await executeQuery("UPDATE suppliers SET portal_password = 'flour-2026!' WHERE id = 1")
      await executeQuery("INSERT INTO suppliers (name, city) VALUES ('Laiterie du Val', 'Dreux')")

      // WHEN: the operator opens the supplier whose password is stored
      await page.goto('/_admin/records/suppliers/1')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Moulin Bertrand')
      const main = page.getByRole('main')

      // THEN: the password is named and reads « Set », and its value is nowhere
      const password = main
        .locator('[data-slot="description-list-item"]')
        .filter({ has: page.locator('dt', { hasText: /portal password/i }) })
      await expect(password.locator('dd')).toHaveText('Set')
      expect(await page.content()).not.toContain('flour-2026!')

      // WHEN: the operator opens the supplier with none stored
      await page.goto('/_admin/records/suppliers/2')

      // THEN: it reads « Not set »
      await expect(password.locator('dd')).toHaveText('Not set')
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORD-PAGE-004: a read-only operator opens on its page a record the table’s row rule lets her read, and a record it hides from her answers the console’s Page not found, as the records API answers 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: a bakery whose notes are each readable only by the person who
      // wrote them, and a read-only console operator who wrote one of them
      await bootConsole({ startServerWithSchema }, ownedNotesApp, ADMIN)
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await executeQuery(
        `INSERT INTO notes (title, body, owner_id) SELECT 'Flour order for March', 'Twelve sacks of T65.', ${consoleViewerIdSql()}`
      )
      await executeQuery(
        "INSERT INTO notes (title, body, owner_id) VALUES ('Price talks with Moulin Bertrand', 'Offer 4% under list.', 'someone-else')"
      )

      // WHEN: she opens the note she wrote
      const own = await page.goto('/_admin/records/notes/1')

      // THEN: it opens, headed by its title, as the records API reads it for her
      expect((await page.request.get('/api/tables/notes/records/1')).status()).toBe(200)
      expect(own?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Flour order for March')

      // WHEN: she opens the address of the note someone else wrote
      expect((await page.request.get('/api/tables/notes/records/2')).status()).toBe(404)
      const hidden = await page.goto('/_admin/records/notes/2')

      // THEN: the console answers 404, as for a record that does not exist
      expect(hidden?.status()).toBe(404)
      await expect(
        page.getByRole('region', { name: 'Page not found' }).getByRole('heading')
      ).toHaveText('Page not found')

      // AND: nothing the row holds is drawn
      const html = await page.content()
      expect(html).not.toContain('Price talks with Moulin Bertrand')
      expect(html).not.toContain('Offer 4% under list.')

      // AND: the hidden row and an id the table never held answer alike
      expect((await page.goto('/_admin/records/notes/999'))?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORD-PAGE-005: on a record’s page, a link to a record of another table names it only when the read-only operator may read that record; a linked record its row rule hides from her is not named',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: a bakery whose projects are each readable only by their owner,
      // two tasks with no row rule, and a read-only console operator who owns
      // the first task's project but not the second's
      await bootConsole({ startServerWithSchema }, ownedNotesApp, ADMIN)
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await executeQuery(
        `INSERT INTO projects (title, owner_id) SELECT 'Shop window refit', ${consoleViewerIdSql()}`
      )
      await executeQuery(
        "INSERT INTO projects (title, owner_id) VALUES ('Buyout of Moulin Bertrand', 'someone-else')"
      )
      await executeQuery(
        "INSERT INTO tasks (title, project) VALUES ('Order new shelving', 1), ('Draft the offer letter', 2)"
      )

      // WHEN: she opens the task whose project she owns
      await page.goto('/_admin/records/tasks/1')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Order new shelving')

      // THEN: the link names its project
      await expect(page.getByRole('main').getByText('Shop window refit')).toBeVisible()

      // WHEN: she opens the task whose project is hidden from her
      await page.goto('/_admin/records/tasks/2')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Draft the offer letter')

      // THEN: the hidden project is not named anywhere on the page
      expect((await page.request.get('/api/tables/projects/records/2')).status()).toBe(404)
      expect(await page.content()).not.toContain('Buyout of Moulin Bertrand')
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORD-PAGE-006: on a table with no row rule, a record the records API answers 404 for a read-only operator, because she may read none of its fields, answers the console’s Page not found on its page and draws nothing it holds',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: a bakery's lease contract whose title and amount only an admin
      // reads and whose door code is write-only, on a table with no row rule
      await bootAndSignInConsole({ startServerWithSchema, signIn }, adminOnlyContractsApp, ADMIN)
      await executeQuery(
        "INSERT INTO contracts (title, amount, door_code) VALUES ('Lease of the Rue Verte shop', '1450', 'k-77')"
      )

      // AND: the admin reads the contract on its page, so the page draws it for
      // a reader the records API serves
      expect((await page.goto('/_admin/records/contracts/1'))?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Lease of the Rue Verte shop'
      )

      // WHEN: a read-only operator, for whom the records API answers 404 for
      // that contract and lists none, opens the contract's page
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      expect((await page.request.get('/api/tables/contracts/records/1')).status()).toBe(404)
      expect((await page.request.get('/api/tables/contracts/records')).status()).toBe(404)
      const hidden = await page.goto('/_admin/records/contracts/1')

      // THEN: the console answers 404, as for a record that does not exist
      expect(hidden?.status()).toBe(404)
      await expect(
        page.getByRole('region', { name: 'Page not found' }).getByRole('heading')
      ).toHaveText('Page not found')

      // AND: nothing about the record is drawn: no field, not even whether its
      // door code is set
      await expect(page.locator('[data-slot="description-list-item"]')).toHaveCount(0)
      const html = await page.content()
      expect(html).not.toContain('Lease of the Rue Verte shop')
      expect(html).not.toContain('Door code')

      // AND: it answers as an id the table never held
      expect((await page.goto('/_admin/records/contracts/999'))?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORD-PAGE-007: on a record’s page, a value copied from a linked record, and a formula over it, are drawn only when the read-only operator may read that linked record, as the records API returns them to her',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: a bakery's catering jobs, each copying its client's name and
      // shouting it; a client is readable only by the person who owns it
      await bootAndSignInConsole({ startServerWithSchema, signIn }, cateringJobsApp, ADMIN)
      await executeQuery(
        "INSERT INTO clients (name, owner_id) VALUES ('Boulangerie Martin', 'to-assign'), ('Hotel du Parc', 'someone-else')"
      )
      await executeQuery(
        "INSERT INTO catering_jobs (title, client) VALUES ('Wedding cake tasting', 1), ('Breakfast trays for the spa', 2)"
      )

      // AND (control): the admin reads the hotel's job on its page, the copied
      // name and the formula over it drawn
      await page.goto('/_admin/records/catering_jobs/2')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Breakfast trays for the spa'
      )
      await expect(recordField(page, 'Client name').locator('dd')).toHaveText('Hotel du Parc')
      await expect(recordField(page, 'Client banner').locator('dd')).toHaveText('HOTEL DU PARC')

      // WHEN: a read-only operator, who owns the bakery but not the hotel,
      // opens the job of the client she owns
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await executeQuery(
        `UPDATE clients SET owner_id = ${consoleViewerIdSql()} WHERE name = 'Boulangerie Martin'`
      )
      const ownJob = (await (
        await page.request.get('/api/tables/catering_jobs/records/1')
      ).json()) as { readonly fields: Record<string, unknown> }
      expect(ownJob.fields['client_name']).toBe('Boulangerie Martin')
      await page.goto('/_admin/records/catering_jobs/1')

      // THEN: the copied name and the formula over it are drawn, as the
      // records API returns them to her
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wedding cake tasting')
      await expect(recordField(page, 'Client name').locator('dd')).toHaveText('Boulangerie Martin')
      await expect(recordField(page, 'Client banner').locator('dd')).toHaveText(
        'BOULANGERIE MARTIN'
      )

      // WHEN: she opens the job of the client she may not read, which the
      // records API returns her without the copied name or the formula over it
      const hotelJob = await page.request.get('/api/tables/catering_jobs/records/2')
      expect(hotelJob.status()).toBe(200)
      const hotelFields = ((await hotelJob.json()) as { readonly fields: Record<string, unknown> })
        .fields
      expect(hotelFields).not.toHaveProperty('client_name')
      expect(hotelFields).not.toHaveProperty('client_banner')
      const response = await page.goto('/_admin/records/catering_jobs/2')

      // THEN: the job opens, with neither value: the hotel's name is spelt
      // nowhere on the page, nor shouted
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Breakfast trays for the spa'
      )
      await expect(recordField(page, 'Client name')).toHaveCount(0)
      await expect(recordField(page, 'Client banner')).toHaveCount(0)
      const html = await page.content()
      expect(html).not.toContain('Hotel du Parc')
      expect(html).not.toContain('HOTEL DU PARC')
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORD-PAGE-008: on a record’s page, a count the read-only operator’s list of the related table narrows, and a formula over it, are not drawn, as the records API withholds them from her; a count and a rollup the API returns her read as it returns them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: a catering job with three tasks, one owned by the read-only
      // operator, and three invoices, whose fields only an admin reads
      await bootAndSignInConsole({ startServerWithSchema, signIn }, cateringJobsApp, ADMIN)
      await executeQuery("INSERT INTO catering_jobs (title) VALUES ('Wedding cake tasting')")
      await executeQuery(
        "INSERT INTO job_tasks (title, owner_id, job) VALUES ('Bake the sponge layers', 'to-assign', 1), ('Order the sugar flowers', 'someone-else', 1), ('Book the van', 'someone-else', 1)"
      )
      await executeQuery(
        "INSERT INTO invoices (reference, amount, job) VALUES ('INV-2026-041', 4170, 1), ('INV-2026-042', 860, 1), ('INV-2026-043', 515, 1)"
      )

      // AND (control): the admin reads every figure of the job on its page
      await page.goto('/_admin/records/catering_jobs/1')
      await expect(recordField(page, 'Invoice count').locator('dd')).toHaveText('3')
      await expect(recordField(page, 'Open items').locator('dd')).toHaveText('6')

      // WHEN: the read-only operator, for whom the records API returns the job
      // with its task count and without its invoice count, its invoice total
      // or the formula over the invoice count, opens the job's page
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await executeQuery(
        `UPDATE job_tasks SET owner_id = ${consoleViewerIdSql()} WHERE owner_id = 'to-assign'`
      )
      const job = (await (
        await page.request.get('/api/tables/catering_jobs/records/1')
      ).json()) as { readonly fields: Record<string, unknown> }
      expect(Number(job.fields['task_count'])).toBe(3)
      expect(job.fields).not.toHaveProperty('invoice_count')
      expect(job.fields).not.toHaveProperty('invoice_total')
      expect(job.fields).not.toHaveProperty('open_items')
      await page.goto('/_admin/records/catering_jobs/1')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wedding cake tasting')

      // THEN: the task count reads as the records API returns it
      await expect(recordField(page, 'Task count').locator('dd')).toHaveText('3')

      // AND: the invoice count, the formula over it and the invoice total are
      // not drawn
      await expect(recordField(page, 'Invoice count')).toHaveCount(0)
      await expect(recordField(page, 'Open items')).toHaveCount(0)
      await expect(recordField(page, 'Invoice total')).toHaveCount(0)
      expect(await page.content()).not.toContain('5545')
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORD-PAGE-REGRESSION: an operator reads a record on its own page and goes back to its table',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      await test.step('Setup: the console of a bakery with one supplier', async () => {
        await bootAndSignInConsole(
          { startServerWithSchema, signIn },
          recordPageRegressionApp,
          ADMIN
        )
        await executeQuery(SEED_SUPPLIER)
      })

      await test.step('ADMIN-DASHBOARD-RECORD-PAGE-003: a write-only field reads « Set » or « Not set », never its value', async () => {
        await executeQuery("UPDATE suppliers SET portal_password = 'flour-2026!' WHERE id = 1")
        await executeQuery("INSERT INTO suppliers (name, city) VALUES ('Laiterie du Val', 'Dreux')")
        const password = page
          .getByRole('main')
          .locator('[data-slot="description-list-item"]')
          .filter({ has: page.locator('dt', { hasText: /portal password/i }) })
        await page.goto('/_admin/records/suppliers/1')
        await expect(password.locator('dd')).toHaveText('Set')
        expect(await page.content()).not.toContain('flour-2026!')
        await page.goto('/_admin/records/suppliers/2')
        await expect(password.locator('dd')).toHaveText('Not set')
      })

      await test.step('ADMIN-DASHBOARD-RECORD-PAGE-001: the record page shows the supplier, read-only, with a way back', async () => {
        await page.goto('/_admin/records/suppliers/1')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Moulin Bertrand')
        await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0)
        await page
          .getByRole('main')
          .getByRole('link', { name: /suppliers/i })
          .first()
          .click()
        await expect(page).toHaveURL(/\/_admin\/records\/suppliers$/)
      })

      await test.step('ADMIN-DASHBOARD-RECORD-PAGE-002: an unknown record is a 404 inside the console', async () => {
        const response = await page.goto('/_admin/records/suppliers/999')
        expect(response?.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-RECORD-PAGE-004: a row the operator may not read answers 404, as on the records API', async () => {
        await signInConsoleViewer({ signUp, signIn, executeQuery })
        await executeQuery(
          `INSERT INTO notes (title, body, owner_id) SELECT 'Flour order for March', 'Twelve sacks of T65.', ${consoleViewerIdSql()}`
        )
        await executeQuery(
          "INSERT INTO notes (title, body, owner_id) VALUES ('Price talks with Moulin Bertrand', 'Offer 4% under list.', 'someone-else')"
        )
        expect((await page.goto('/_admin/records/notes/1'))?.status()).toBe(200)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Flour order for March')
        expect((await page.goto('/_admin/records/notes/2'))?.status()).toBe(404)
        expect(await page.content()).not.toContain('Price talks with Moulin Bertrand')
      })

      await test.step('ADMIN-DASHBOARD-RECORD-PAGE-006: a record the records API refuses her answers 404 on its page, with no row rule', async () => {
        await executeQuery(
          "INSERT INTO contracts (title, amount, door_code) VALUES ('Lease of the Rue Verte shop', '1450', 'k-77')"
        )
        expect((await page.request.get('/api/tables/contracts/records/1')).status()).toBe(404)
        expect((await page.goto('/_admin/records/contracts/1'))?.status()).toBe(404)
        const html = await page.content()
        expect(html).not.toContain('Lease of the Rue Verte shop')
        expect(html).not.toContain('Door code')
      })

      await test.step('ADMIN-DASHBOARD-RECORD-PAGE-005: a link names its record only when the operator may read it', async () => {
        await executeQuery(
          `INSERT INTO projects (title, owner_id) SELECT 'Shop window refit', ${consoleViewerIdSql()}`
        )
        await executeQuery(
          "INSERT INTO projects (title, owner_id) VALUES ('Buyout of Moulin Bertrand', 'someone-else')"
        )
        await executeQuery(
          "INSERT INTO tasks (title, project) VALUES ('Order new shelving', 1), ('Draft the offer letter', 2)"
        )
        await page.goto('/_admin/records/tasks/1')
        await expect(page.getByRole('main').getByText('Shop window refit')).toBeVisible()
        await page.goto('/_admin/records/tasks/2')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Draft the offer letter')
        expect(await page.content()).not.toContain('Buyout of Moulin Bertrand')
      })

      await test.step('ADMIN-DASHBOARD-RECORD-PAGE-007: a copied value and a formula over it are drawn only when she may read the linked record', async () => {
        await executeQuery(
          `INSERT INTO clients (name, owner_id) SELECT 'Boulangerie Martin', ${consoleViewerIdSql()}`
        )
        await executeQuery(
          "INSERT INTO clients (name, owner_id) VALUES ('Hotel du Parc', 'someone-else')"
        )
        await executeQuery(
          "INSERT INTO catering_jobs (title, client) VALUES ('Wedding cake tasting', 1), ('Breakfast trays for the spa', 2)"
        )
        await page.goto('/_admin/records/catering_jobs/1')
        await expect(recordField(page, 'Client name').locator('dd')).toHaveText(
          'Boulangerie Martin'
        )
        await expect(recordField(page, 'Client banner').locator('dd')).toHaveText(
          'BOULANGERIE MARTIN'
        )
        const hotelJob = await page.request.get('/api/tables/catering_jobs/records/2')
        expect(hotelJob.status()).toBe(200)
        expect(((await hotelJob.json()) as { fields: object }).fields).not.toHaveProperty(
          'client_name'
        )
        expect((await page.goto('/_admin/records/catering_jobs/2'))?.status()).toBe(200)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(
          'Breakfast trays for the spa'
        )
        await expect(recordField(page, 'Client name')).toHaveCount(0)
        await expect(recordField(page, 'Client banner')).toHaveCount(0)
        const html = await page.content()
        expect(html).not.toContain('Hotel du Parc')
        expect(html).not.toContain('HOTEL DU PARC')
      })

      await test.step('ADMIN-DASHBOARD-RECORD-PAGE-008: a count her list narrows, and a formula over it, are not drawn; a count the API returns reads as it does', async () => {
        await executeQuery("INSERT INTO catering_jobs (title) VALUES ('Christening buffet')")
        await executeQuery(
          `INSERT INTO job_tasks (title, owner_id, job) SELECT 'Bake the sponge layers', ${consoleViewerIdSql()}, 3`
        )
        await executeQuery(
          "INSERT INTO job_tasks (title, owner_id, job) VALUES ('Order the sugar flowers', 'someone-else', 3), ('Book the van', 'someone-else', 3)"
        )
        await executeQuery(
          "INSERT INTO invoices (reference, amount, job) VALUES ('INV-2026-041', 4170, 3), ('INV-2026-042', 860, 3), ('INV-2026-043', 515, 3)"
        )
        const job = (await (
          await page.request.get('/api/tables/catering_jobs/records/3')
        ).json()) as { readonly fields: Record<string, unknown> }
        expect(Number(job.fields['task_count'])).toBe(3)
        expect(job.fields).not.toHaveProperty('invoice_count')
        await page.goto('/_admin/records/catering_jobs/3')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Christening buffet')
        await expect(recordField(page, 'Task count').locator('dd')).toHaveText('3')
        await expect(recordField(page, 'Invoice count')).toHaveCount(0)
        await expect(recordField(page, 'Open items')).toHaveCount(0)
        await expect(recordField(page, 'Invoice total')).toHaveCount(0)
        expect(await page.content()).not.toContain('5545')
      })
    }
  )
})
