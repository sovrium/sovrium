/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Quick-Edit Drawer
 *
 * Source: docs/user-stories/as-developer/pages/data-components/record-detail-view.md
 * User Story: US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-003
 *
 * APP-PAGES-RECORD-DETAIL-027 guards HOW the quick-edit save travels. The drawer
 * island injects its server-rendered body only when a row click opens it, so the
 * `crud-form` marker inside it has to be mounted at that moment; otherwise its
 * `<form>` has no submit handler and the browser submits it natively — to the
 * `/records/<id>/update` action URL the drawer patches in place for exactly that
 * fallback. -011 cannot tell the two paths apart (a native POST also updates the
 * row), so -027 asserts the request itself: one `fetch` PATCH to the record's
 * endpoint and no document request.
 */

/**
 * Record, from the moment it is called, every document request the page makes
 * and every `method` request it sends to `apiPath`. A form that saves through
 * its action produces a `fetch`/`xhr` request to `apiPath` and NO document
 * request; a native browser submit produces a document request instead.
 */
function trackSubmissions(page: Page, method: string, apiPath: string) {
  const apiRequests: string[] = []
  const documentRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.resourceType() === 'document') {
      documentRequests.push(`${request.method()} ${url.pathname}${url.search}`)
      return
    }
    if (request.method() === method && url.pathname === apiPath) {
      apiRequests.push(`${request.resourceType()} ${request.method()} ${url.pathname}`)
    }
  })
  return { apiRequests, documentRequests }
}

/** Parse a control's value as JSON, or return it raw when it is not JSON. */
function parseJsonOrRaw(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

/**
 * Let every contacts-record PATCH through to the real server, recording the
 * body it carried and the status it got back.
 */
function captureContactPatches(
  page: Page
): readonly { readonly body: Record<string, unknown>; readonly status: number }[] {
  const patches: { readonly body: Record<string, unknown>; readonly status: number }[] = []
  void page.route(/\/api\/tables\/contacts\/records\//, async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.fallback()
      return
    }
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
    const response = await route.fetch()
    patches.push({ body, status: response.status() })
    await route.fulfill({ response })
  })
  return patches
}

/** The code of a sheet, which a page asks for by itself. */
const SHEET_CODE = /\/drawer-island[^/]*\.js/

/** How long the reader's click may stay unanswered by the grid before the sheet's code is let in. */
const CLICK_MAY_WAIT_MS = 3000

/**
 * Open `/contacts` with the sheet's code held back, click the row of `name`
 * once, then let the code arrive.
 *
 * The click is started, not awaited. A page may take it at once and open the
 * sheet when its code is there, or show no live row until then: both are right,
 * and in the second the click cannot land before the code does. So the code is
 * let in when the click has landed, or once it has waited `CLICK_MAY_WAIT_MS`.
 * That bound is a time because a row that is not live yet and one that never
 * will be look the same; a page that takes the click never spends it.
 */
async function clickRowBeforeSheetCodeArrives(page: Page, name: string): Promise<void> {
  const arrival = Promise.withResolvers<void>()
  const asked: string[] = []
  await page.route(SHEET_CODE, async (route) => {
    asked.push(route.request().url())
    await arrival.promise
    await route.continue()
  })
  // `commit`: the page may ask for the code while it loads, and `load` would wait for it
  await page.goto('/contacts', { waitUntil: 'commit' })
  const click = page
    .getByRole('row', { name: new RegExp(name) })
    .getByRole('cell', { name, exact: true })
    .click()
  await Promise.race([click, page.waitForTimeout(CLICK_MAY_WAIT_MS)])
  // Control: the code was asked for and is still held, so the click was made without it
  await expect
    .poll(() => asked.length, { message: "the page must have asked for the sheet's code" })
    .toBeGreaterThan(0)
  arrival.resolve()
  await click
}

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-003: Quick-Edit Drawer', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-009: clicking a table row opens a drawer with record detail',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A table with onRowClick: { action: 'openSheet', component: 'record-detail' }
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
              {
                name: 'status',
                type: 'single-select',
                options: ['active', 'inactive'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: {
                  table: 'contacts',
                  sort: [{ field: 'name', direction: 'asc' }],
                  pagination: { pageSize: 25 },
                },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'email', label: 'Email' },
                  { field: 'status', label: 'Status' },
                ],
                onRowClick: {
                  action: 'openSheet',
                  component: 'record-detail',
                  props: { width: 600 },
                },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  {
                    type: 'form',
                    dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, email, status) VALUES ('Alice Johnson', 'alice@example.com', 'active')",
        "INSERT INTO contacts (name, email, status) VALUES ('Bob Smith', 'bob@example.com', 'inactive')",
      ])

      // WHEN: A user clicks a row in the table, on its name (the email cell is a
      // mailto: link, and a link owns its own click)
      await page.goto('/contacts')
      await page
        .getByRole('row', { name: /Alice Johnson/ })
        .getByRole('cell', { name: 'Alice Johnson' })
        .click()

      // THEN: A drawer slides in from the right with the record detail
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.getByLabel('Name')).toHaveValue('Alice Johnson')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-010: drawer fetches clicked record via single mode dataSource',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A record detail drawer with dataSource in single mode
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
              { name: 'phone', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'email', label: 'Email' },
                ],
                onRowClick: {
                  action: 'openSheet',
                  component: 'record-detail',
                },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  {
                    type: 'form',
                    dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, email, phone) VALUES ('Carol Davis', 'carol@example.com', '555-0101')",
        "INSERT INTO contacts (name, email, phone) VALUES ('Dan Evans', 'dan@example.com', '555-0202')",
      ])

      // WHEN: The drawer renders after clicking the second row
      await page.goto('/contacts')
      await page
        .getByRole('row', { name: /Dan Evans/ })
        .getByRole('cell', { name: 'Dan Evans' })
        .click()

      // THEN: It fetches the clicked record using the row's ID
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.getByLabel('Name')).toHaveValue('Dan Evans')
      await expect(page.getByLabel('Email')).toHaveValue('dan@example.com')
      await expect(page.getByLabel('Phone')).toHaveValue('555-0202')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-011: saving in drawer closes it and refreshes the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A record detail drawer with a table-bound form (a `form` carrying a `dataSource`)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'email', label: 'Email' },
                ],
                onRowClick: {
                  action: 'openSheet',
                  component: 'record-detail',
                },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  {
                    type: 'form',
                    dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                  },
                ],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Eve Brown', 'eve@example.com')",
      ])

      // WHEN: The user saves changes in the drawer form
      await page.goto('/contacts')
      await page
        .getByRole('row', { name: /Eve Brown/ })
        .getByRole('cell', { name: 'Eve Brown' })
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.getByLabel('Name').clear()
      await page.getByLabel('Name').fill('Eve B. Brown')
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: The drawer closes and the table refreshes to reflect the update
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(page.getByRole('row', { name: /Eve B\. Brown/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-012: pressing Escape or clicking backdrop closes drawer without saving',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A record detail drawer that is open
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'email', label: 'Email' },
                ],
                onRowClick: {
                  action: 'openSheet',
                  component: 'record-detail',
                },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  {
                    type: 'form',
                    dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Frank Castle', 'frank@example.com')",
      ])

      await page.goto('/contacts')
      await page
        .getByRole('row', { name: /Frank Castle/ })
        .getByRole('cell', { name: 'Frank Castle' })
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()

      // WHEN: The user presses Escape
      await page.keyboard.press('Escape')

      // THEN: The drawer closes without saving
      await expect(page.getByRole('dialog')).toBeHidden()

      // Verify original data unchanged
      const result = await executeQuery('SELECT name FROM contacts WHERE id = 1')
      expect(result.rows[0].name).toBe('Frank Castle')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-027: saving in a row-click drawer sends one fetch PATCH to the clicked record, never a native browser submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a contacts table whose row click opens a quick-edit drawer
      // holding a table-bound form, and two contacts
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts', sort: [{ field: 'name', direction: 'asc' }] },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'email', label: 'Email' },
                ],
                onRowClick: {
                  action: 'openSheet',
                  component: 'record-detail',
                },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  {
                    type: 'form',
                    dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                  },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })
      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Grace Hopper', 'grace@example.com')",
        "INSERT INTO contacts (name, email) VALUES ('Linus Pauling', 'linus@example.com')",
      ])
      const {
        rows: [linus],
      } = await executeQuery("SELECT id FROM contacts WHERE email = 'linus@example.com'")
      const recordPath = `/api/tables/contacts/records/${String(linus.id)}`

      // WHEN: the user clicks Linus's row, on its name (the email cell is a
      // mailto: link, and a link owns its own click)
      await page.goto('/contacts')
      const submissions = trackSubmissions(page, 'PATCH', recordPath)
      await page
        .getByRole('row', { name: /Linus Pauling/ })
        .getByRole('cell', { name: 'Linus Pauling' })
        .click()

      // THEN: the drawer opens pre-filled from the CLICKED record
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer.getByLabel('Name')).toHaveValue('Linus Pauling')
      await expect(drawer.getByLabel('Email')).toHaveValue('linus@example.com')

      // WHEN: the user edits the name and saves
      await drawer.getByLabel('Name').fill('Linus C. Pauling')
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the form's update action sends exactly one fetch PATCH to that
      // record's endpoint, and the browser issues NO document request (a
      // native submit shows up there as a POST to `<recordPath>/update`)
      await expect
        .poll(() => ({ ...submissions }), {
          message: `the drawer form must save through its update action (PATCH ${recordPath}), not a native browser submit`,
          timeout: 5000,
        })
        .toEqual({ apiRequests: [`fetch PATCH ${recordPath}`], documentRequests: [] })
      // AND: the page never left /contacts
      expect(new URL(page.url()).pathname).toBe('/contacts')
      // AND: the clicked record — and only it — was updated
      await expect
        .poll(
          async () => (await executeQuery('SELECT name, email FROM contacts ORDER BY email')).rows
        )
        .toEqual([
          { name: 'Grace Hopper', email: 'grace@example.com' },
          { name: 'Linus C. Pauling', email: 'linus@example.com' },
        ])
      // AND: the table row reflects the edit
      await expect(page.getByRole('row', { name: /Linus C\. Pauling/ })).toBeVisible()
    }
  )

  // A row click dispatches `{ id, record }` and names no table. The clicked id is bound only to the
  // update form of the same table: both tables number their rows from 1, so a contact's id also
  // names an unrelated note.
  test(
    'APP-PAGES-RECORD-DETAIL-028: a row-click drawer binds the clicked record only to the update form of the same table, never to a form editing another table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a contacts table whose row click opens a drawer holding TWO
      // update forms — one for contacts, one for notes — and a contact and a
      // note that share the same id
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
          },
          { name: 'notes', fields: [{ name: 'title', type: 'single-line-text' }] },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts', sort: [{ field: 'name', direction: 'asc' }] },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'email', label: 'Email' },
                ],
                onRowClick: { action: 'openSheet', component: 'record-detail' },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  { type: 'form', dataSource: { table: 'contacts', mode: 'single', param: 'id' } },
                  { type: 'form', dataSource: { table: 'notes', mode: 'single', param: 'id' } },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })
      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Ada Lovelace', 'ada@example.com')",
        "INSERT INTO notes (title) VALUES ('Kickoff agenda')",
      ])
      const {
        rows: [ada],
      } = await executeQuery("SELECT id FROM contacts WHERE email = 'ada@example.com'")
      const {
        rows: [note],
      } = await executeQuery("SELECT id FROM notes WHERE title = 'Kickoff agenda'")
      // (the collision is the point: the contact's id also names this note)
      expect(String(note.id)).toBe(String(ada.id))
      const notesPatches = trackSubmissions(
        page,
        'PATCH',
        `/api/tables/notes/records/${String(note.id)}`
      )

      // WHEN: the user opens Ada's row
      await page.goto('/contacts')
      await page
        .getByRole('row', { name: /Ada Lovelace/ })
        .getByRole('cell')
        .first()
        .click()
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the contacts form is bound to Ada (the binding did run)
      const contactForm = drawer.getByRole('form', { name: 'Edit contacts' })
      await expect(contactForm.getByLabel('Name')).toHaveValue('Ada Lovelace')

      // WHEN: the user types a title into the notes form and saves it
      const notesForm = drawer.getByRole('form', { name: 'Edit notes' })
      await notesForm.getByLabel('Title').fill('Follow-up call')
      await notesForm.getByRole('button', { name: 'Save' }).click()

      // THEN: nothing is written to the note that merely shares Ada's id —
      // the contact's id was never the notes form's record. An ABSENT request
      // has no event to await; the wrongly-bound save fires within
      // milliseconds of the click, so one second is a generous window.
      await page.waitForTimeout(1000)
      expect(notesPatches.apiRequests).toEqual([])
      const {
        rows: [stored],
      } = await executeQuery(`SELECT title FROM notes WHERE id = ${String(note.id)}`)
      expect(stored.title).toBe('Kickoff agenda')
    }
  )

  // A `json` field holds an object and edits in a text control. The drawer binding writes it there
  // as JSON text, as the island's own initial-value logic does.
  test(
    'APP-PAGES-RECORD-DETAIL-029: a row-click drawer shows an object-valued json field as JSON text, never as [object Object]',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a contacts table with a json `preferences` field, a row-click
      // drawer holding the contacts form, and a contact with stored preferences
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'preferences', type: 'json' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [{ field: 'name', label: 'Name' }],
                onRowClick: { action: 'openSheet', component: 'record-detail' },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  { type: 'form', dataSource: { table: 'contacts', mode: 'single', param: 'id' } },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })
      const created = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Ada Lovelace', preferences: { newsletter: 'weekly', seats: 5 } },
      })
      expect(created.ok()).toBe(true)

      // WHEN: the user opens Ada's row
      await page.goto('/contacts')
      await page.getByRole('row', { name: /Ada Lovelace/ }).click()
      const drawer = page.getByRole('dialog')
      await expect(drawer.getByLabel('Name')).toHaveValue('Ada Lovelace')

      // THEN: the preferences control holds the object as JSON text
      const preferences = drawer.getByLabel('Preferences')
      await expect(preferences).not.toHaveValue('[object Object]')
      await expect
        .poll(async () => parseJsonOrRaw(await preferences.inputValue()))
        .toEqual({ newsletter: 'weekly', seats: 5 })
    }
  )

  // The server refuses a stale write with 409 when the client declares the version it read
  // (`updatedAt` on the wire). A drawer save declares it, as the inline grid does.
  test(
    'APP-PAGES-RECORD-DETAIL-030: a drawer save over a record changed since the drawer opened is refused with 409 and surfaced, not silently applied',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a contacts table with a row-click quick-edit drawer
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [{ field: 'name', label: 'Name' }],
                onRowClick: { action: 'openSheet', component: 'record-detail' },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  { type: 'form', dataSource: { table: 'contacts', mode: 'single', param: 'id' } },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Linus Pauling', 'linus@example.com')"
      )
      const patches = captureContactPatches(page)

      // AND: the drawer is open on Linus
      await page.goto('/contacts')
      await page.getByRole('row', { name: /Linus Pauling/ }).click()
      const drawer = page.getByRole('dialog')
      await expect(drawer.getByLabel('Name')).toHaveValue('Linus Pauling')

      // AND: someone else saves the same record after the drawer opened.
      // `updated_at` is pinned so the staleness does not depend on timing.
      await executeQuery(
        "UPDATE contacts SET name = 'Linus Carl Pauling', updated_at = '2099-01-01T00:00:00Z' WHERE email = 'linus@example.com'"
      )

      // WHEN: this user saves an edit made against the copy they opened
      await drawer.getByLabel('Name').fill('Linus C. Pauling')
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the save declared the version it was made against, and the
      // server refused it as stale
      await expect.poll(() => patches.length, { timeout: 10_000 }).toBe(1)
      expect(patches[0]!.body).toHaveProperty('updatedAt')
      expect(patches[0]!.status).toBe(409)

      // AND: the other writer's value survives
      const {
        rows: [stored],
      } = await executeQuery("SELECT name FROM contacts WHERE email = 'linus@example.com'")
      expect(stored.name).toBe('Linus Carl Pauling')

      // AND: the user is told, in the drawer, rather than left believing it saved
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('alert').filter({ hasText: /modified/i })).toBeVisible()
    }
  )

  // The drawer's form arrives as server-rendered markup, and its island takes it over a moment
  // later — as long as the form's code takes to load. Typing started in that window continues into
  // the loaded form. The form's code is held back here so the window is as wide as the test needs,
  // not as wide as the machine's load happens to make it.
  test(
    'APP-PAGES-RECORD-DETAIL-031: typing started before the drawer form finishes loading continues into the loaded form and is saved in full',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a contacts table with a row-click quick-edit drawer
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [{ field: 'name', label: 'Name' }],
                onRowClick: { action: 'openSheet', component: 'record-detail' },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  { type: 'form', dataSource: { table: 'contacts', mode: 'single', param: 'id' } },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Ada Lovelace', 'ada@example.com')"
      )

      // AND: the form's code is slow to arrive
      const release: { go: () => void } = { go: () => {} }
      const held = new Promise<void>((resolve) => {
        Object.assign(release, { go: resolve })
      })
      await page.route(/crud-form-island[^/]*\.js/, async (route) => {
        await held
        await route.continue()
      })

      await page.goto('/contacts')
      await page.getByRole('row', { name: /Ada Lovelace/ }).click()
      const drawer = page.getByRole('dialog')
      const name = drawer.getByLabel('Name')
      await expect(name).toHaveValue('Ada Lovelace')

      // WHEN: the user starts replacing the name before the form has loaded…
      await name.selectText()
      await page.keyboard.type('Ada K')

      // …the form finishes loading while they type…
      release.go()
      await expect(drawer.locator('[data-island="crud-form"][data-island-ready]')).toHaveCount(1)

      // …and they keep typing
      await page.keyboard.type('. Byron')

      // THEN: every keystroke reached the name field
      await expect(name).toHaveValue('Ada K. Byron')

      // AND: saving stores the whole name, not the part typed before the load
      await drawer.getByRole('button', { name: 'Save' }).click()
      await expect(drawer).toBeHidden()
      const {
        rows: [stored],
      } = await executeQuery("SELECT name FROM contacts WHERE email = 'ada@example.com'")
      expect(stored.name).toBe('Ada K. Byron')
    }
  )

  test(
    "APP-PAGES-RECORD-DETAIL-056: one click on a row opens its sheet on that row's record, even when it comes before the sheet's code has arrived",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contacts grid whose rows open a sheet holding an update form
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts', sort: [{ field: 'name', direction: 'asc' }] },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'email', label: 'Email' },
                ],
                onRowClick: { action: 'openSheet', component: 'record-detail' },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  { type: 'form', dataSource: { table: 'contacts', mode: 'single', param: 'id' } },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Mary Jackson', 'mary@nasa.example')",
        "INSERT INTO contacts (name, email) VALUES ('Dorothy Vaughan', 'dorothy@nasa.example')",
      ])

      // WHEN: the reader clicks Mary's row once, while the sheet's code is still
      // on its way, and the code then arrives
      await clickRowBeforeSheetCodeArrives(page, 'Mary Jackson')

      // THEN: that one click opens the sheet, on Mary's record
      const sheet = page.getByRole('dialog')
      await expect(sheet).toBeVisible()
      await expect(sheet.getByLabel('Name')).toHaveValue('Mary Jackson')
      await expect(sheet.getByLabel('Email')).toHaveValue('mary@nasa.example')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying quick-edit drawer workflow
  // Generated from 8 @spec tests
  // ============================================================================

  test(
    "APP-PAGES-RECORD-DETAIL-036: clicking the mailto link in a row-click grid's email cell follows the link and does not open the record's drawer",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contacts grid whose rows open a quick-edit drawer, with an email column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts', sort: [{ field: 'name', direction: 'asc' }] },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'email', label: 'Email' },
                ],
                onRowClick: { action: 'openSheet', component: 'record-detail' },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  { type: 'form', dataSource: { table: 'contacts', mode: 'single', param: 'id' } },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Grace Hopper', 'grace.hopper@navy.example')",
        "INSERT INTO contacts (name, email) VALUES ('Katherine Johnson', 'katherine@nasa.example')",
      ])
      await page.goto('/contacts')
      const graceRow = page.getByRole('row', { name: /Grace Hopper/ })

      // AND (control): a click on the row's Name cell opens the drawer, so the
      // grid is hydrated and the drawer's code is loaded before the link is clicked
      await graceRow.getByRole('cell', { name: 'Grace Hopper' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // WHEN: the user clicks the email cell's link on the same row
      const emailLink = graceRow.getByRole('link', { name: 'grace.hopper@navy.example' })
      await expect(emailLink).toHaveAttribute('href', 'mailto:grace.hopper@navy.example')
      await emailLink.click()
      // Two animation frames: any drawer the click opened has committed by now
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          )
      )

      // THEN: the link is followed (handed to the mail client) and the row's
      // action does not fire: no drawer opens, and the page stays on the grid
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page).toHaveURL(/\/contacts$/)
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-DRAWER-REGRESSION: user can complete full quick-edit drawer workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('Setup: Start server with table and drawer', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'email', type: 'email' },
                { name: 'phone', type: 'single-line-text' },
                { name: 'preferences', type: 'json' },
              ],
            },
            { name: 'notes', fields: [{ name: 'title', type: 'single-line-text' }] },
          ],
          pages: [
            {
              name: 'contacts-list',
              path: '/contacts',
              meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
              components: [
                {
                  type: 'table',
                  dataSource: {
                    table: 'contacts',
                    sort: [{ field: 'name', direction: 'asc' }],
                  },
                  columns: [
                    { field: 'name', label: 'Name' },
                    { field: 'email', label: 'Email' },
                  ],
                  onRowClick: {
                    action: 'openSheet',
                    component: 'record-detail',
                    props: { width: 600 },
                  },
                },
                {
                  type: 'sheet',
                  id: 'record-detail',
                  props: { width: 600, position: 'right' },
                  children: [
                    {
                      type: 'form',
                      dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                    },
                    {
                      type: 'form',
                      dataSource: { table: 'notes', mode: 'single', param: 'id' },
                    },
                  ],
                },
              ],
            },
          ],
        })

        await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin User',
        })

        await executeQuery([
          `INSERT INTO contacts (name, email, phone, preferences) VALUES ('Alice Johnson', 'alice@example.com', '555-0100', '{"newsletter":"weekly","seats":5}')`,
          "INSERT INTO contacts (name, email, phone) VALUES ('Bob Smith', 'bob@example.com', '555-0200')",
          "INSERT INTO notes (title) VALUES ('Kickoff agenda')",
          "INSERT INTO notes (title) VALUES ('Renewal terms')",
        ])
      })

      await test.step('APP-PAGES-RECORD-DETAIL-031: typing across the form load reaches the loaded form', async () => {
        const release: { go: () => void } = { go: () => {} }
        const held = new Promise<void>((resolve) => {
          Object.assign(release, { go: resolve })
        })
        const chunk = /crud-form-island[^/]*\.js/
        await page.route(chunk, async (route) => {
          await held
          await route.continue()
        })
        await page.goto('/contacts')
        await page
          .getByRole('row', { name: /Bob Smith/ })
          .getByRole('cell')
          .first()
          .click()
        const drawer = page.getByRole('dialog')
        const name = drawer.getByLabel('Name')
        await expect(name).toHaveValue('Bob Smith')
        await name.selectText()
        await page.keyboard.type('Bob S')
        release.go()
        await expect(
          drawer
            .locator('[data-island="crud-form"][data-island-ready]')
            .filter({ has: page.getByRole('form', { name: 'Edit contacts' }) })
        ).toHaveCount(1)
        await page.keyboard.type('mith')
        await expect(name).toHaveValue('Bob Smith')
        await drawer
          .getByRole('form', { name: 'Edit contacts' })
          .getByRole('button', { name: 'Save' })
          .click()
        await expect(drawer).toBeHidden()
        await page.unroute(chunk)
        const {
          rows: [bob],
        } = await executeQuery("SELECT name FROM contacts WHERE email = 'bob@example.com'")
        expect(bob.name).toBe('Bob Smith')
      })

      await test.step("APP-PAGES-RECORD-DETAIL-056: one click opens the sheet, even before the sheet's code has arrived", async () => {
        await clickRowBeforeSheetCodeArrives(page, 'Bob Smith')
        const sheet = page.getByRole('dialog')
        await expect(sheet).toBeVisible()
        await expect(sheet.getByLabel('Name')).toHaveValue('Bob Smith')
        await expect(sheet.getByLabel('Email')).toHaveValue('bob@example.com')
        await page.unroute(SHEET_CODE)
      })

      await test.step('APP-PAGES-RECORD-DETAIL-009: Row click opens drawer', async () => {
        await page.goto('/contacts')
        await page
          .getByRole('row', { name: /Alice Johnson/ })
          .getByRole('cell')
          .first()
          .click()
        await expect(page.getByRole('dialog')).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-010: Drawer fetches clicked record', async () => {
        await expect(page.getByLabel('Name')).toHaveValue('Alice Johnson')
        await expect(page.getByLabel('Email')).toHaveValue('alice@example.com')
        await expect(page.getByLabel('Phone')).toHaveValue('555-0100')
        await page.keyboard.press('Escape')
      })

      await test.step("APP-PAGES-RECORD-DETAIL-036: the email cell's mailto link does not open the drawer", async () => {
        await expect(page.getByRole('dialog')).toHaveCount(0)
        const emailLink = page
          .getByRole('row', { name: /Bob Smith/ })
          .getByRole('link', { name: 'bob@example.com' })
        await expect(emailLink).toHaveAttribute('href', 'mailto:bob@example.com')
        await emailLink.click()
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            )
        )
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(page).toHaveURL(/\/contacts$/)
      })

      await test.step('APP-PAGES-RECORD-DETAIL-029: an object-valued json field shows as JSON text', async () => {
        await page
          .getByRole('row', { name: /Alice Johnson/ })
          .getByRole('cell')
          .first()
          .click()
        const preferences = page.getByRole('dialog').getByLabel('Preferences')
        await expect(preferences).not.toHaveValue('[object Object]')
        await expect
          .poll(async () => parseJsonOrRaw(await preferences.inputValue()))
          .toEqual({ newsletter: 'weekly', seats: 5 })
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-011: Save closes drawer and refreshes table', async () => {
        await page
          .getByRole('row', { name: /Alice Johnson/ })
          .getByRole('cell')
          .first()
          .click()
        await page.getByLabel('Name').clear()
        await page.getByLabel('Name').fill('Alice J. Johnson')
        await page
          .getByRole('form', { name: 'Edit contacts' })
          .getByRole('button', { name: 'Save' })
          .click()
        await expect(page.getByRole('dialog')).toBeHidden()
        await expect(page.getByRole('row', { name: /Alice J\. Johnson/ })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-012: Escape closes drawer without saving', async () => {
        await page
          .getByRole('row', { name: /Bob Smith/ })
          .getByRole('cell')
          .first()
          .click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
        const result = await executeQuery("SELECT name FROM contacts WHERE name = 'Bob Smith'")
        expect(result.rows[0].name).toBe('Bob Smith')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-027: saving sends one fetch PATCH to the clicked record', async () => {
        const {
          rows: [bob],
        } = await executeQuery("SELECT id FROM contacts WHERE name = 'Bob Smith'")
        const recordPath = `/api/tables/contacts/records/${String(bob.id)}`
        const submissions = trackSubmissions(page, 'PATCH', recordPath)
        // On the name: the email cell is a mailto: link, a document request of its own
        await page
          .getByRole('row', { name: /Bob Smith/ })
          .getByRole('cell', { name: 'Bob Smith' })
          .click()
        const drawer = page.getByRole('dialog')
        await expect(drawer).toBeVisible()
        await expect(drawer.getByLabel('Name')).toHaveValue('Bob Smith')
        await drawer.getByLabel('Name').fill('Bob R. Smith')
        await drawer
          .getByRole('form', { name: 'Edit contacts' })
          .getByRole('button', { name: 'Save' })
          .click()
        await expect
          .poll(() => ({ ...submissions }), {
            message: `the drawer form must save through its update action (PATCH ${recordPath}), not a native browser submit`,
            timeout: 5000,
          })
          .toEqual({ apiRequests: [`fetch PATCH ${recordPath}`], documentRequests: [] })
        await expect(page.getByRole('row', { name: /Bob R\. Smith/ })).toBeVisible()
      })

      await test.step("APP-PAGES-RECORD-DETAIL-028: the clicked contact's id is never bound to the notes form", async () => {
        const {
          rows: [bob],
        } = await executeQuery("SELECT id FROM contacts WHERE email = 'bob@example.com'")
        const notesPatches = trackSubmissions(
          page,
          'PATCH',
          `/api/tables/notes/records/${String(bob.id)}`
        )
        await page
          .getByRole('row', { name: /Bob R\. Smith/ })
          .getByRole('cell')
          .first()
          .click()
        const drawer = page.getByRole('dialog')
        await expect(drawer.getByLabel('Name')).toHaveValue('Bob R. Smith')
        const notesForm = drawer.getByRole('form', { name: 'Edit notes' })
        await notesForm.getByLabel('Title').fill('Follow-up call')
        await notesForm.getByRole('button', { name: 'Save' }).click()
        await page.waitForTimeout(1000)
        expect(notesPatches.apiRequests).toEqual([])
        const {
          rows: [note],
        } = await executeQuery(`SELECT title FROM notes WHERE id = ${String(bob.id)}`)
        expect(note.title).toBe('Renewal terms')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-030: a save over a concurrently-changed record is refused and surfaced', async () => {
        const patches = captureContactPatches(page)
        await page
          .getByRole('row', { name: /Alice J\. Johnson/ })
          .getByRole('cell')
          .first()
          .click()
        const drawer = page.getByRole('dialog')
        await expect(drawer.getByLabel('Name')).toHaveValue('Alice J. Johnson')
        await executeQuery(
          "UPDATE contacts SET name = 'Alice Jane Johnson', updated_at = '2099-01-01T00:00:00Z' WHERE email = 'alice@example.com'"
        )
        await drawer.getByLabel('Name').fill('Alice K. Johnson')
        await drawer
          .getByRole('form', { name: 'Edit contacts' })
          .getByRole('button', { name: 'Save' })
          .click()
        await expect.poll(() => patches.length, { timeout: 10_000 }).toBe(1)
        expect(patches[0]!.body).toHaveProperty('updatedAt')
        expect(patches[0]!.status).toBe(409)
        const {
          rows: [stored],
        } = await executeQuery("SELECT name FROM contacts WHERE email = 'alice@example.com'")
        expect(stored.name).toBe('Alice Jane Johnson')
        await expect(drawer.getByRole('alert').filter({ hasText: /modified/i })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-CLOSE-REGRESSION: boot the call desk with two contacts', async () => {
        await startServerWithSchema(callDeskApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        await executeQuery(CALL_DESK_CONTACTS)
      })

      await test.step('APP-PAGES-RECORD-DETAIL-033: the drawer stays open across two saves, and a drawer that does not ask closes', async () => {
        await page.goto('/call-desk')
        await page.getByRole('row', { name: /Inès Garnier/ }).click()
        const drawer = page.getByRole('dialog')
        const nextStep = drawer.locator('[name="next_step"]')
        await expect(nextStep).toHaveValue('Send the spring catalogue')
        await nextStep.fill('Call back on Thursday')
        await drawer.getByRole('button', { name: 'Save the call notes' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Call notes saved' })).toBeVisible()
        await expect(drawer).toBeVisible()
        await nextStep.fill('Call back on Thursday, after 2 pm')
        await drawer.getByRole('button', { name: 'Save the call notes' }).click()
        await expect
          .poll(() => nextStepOf(executeQuery, 'Inès Garnier'))
          .toBe('Call back on Thursday, after 2 pm')
        await expect(drawer).toBeVisible()

        await page.goto('/contacts-review')
        await page.getByRole('row', { name: /Paul Rivière/ }).click()
        const review = page.getByRole('dialog')
        await expect(review.locator('[name="next_step"]')).toHaveValue('Confirm the delivery date')
        await review.locator('[name="next_step"]').fill('Delivery confirmed for 14 May')
        await review.getByRole('button', { name: 'Save the contact' }).click()
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-TABLES-WRITE-ONLY-051: on both engines the sheet says whether a write-only value is set, and keeps or replaces it', async () => {
        for (const databaseEngine of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(hostingDeskApp, {
            databaseEngine,
            mode: 'spawn',
            freshDatabase: true,
          })
          await executeQuery(HOSTED_APP)
          await createAuthenticatedAdmin({ email: 'camille@cloud.example' })
          await expectSheetKeepsOrReplacesTheSecret(page, executeQuery)
        }
      })
    }
  )
})

// ============================================================================
// A quick-edit drawer that stays open across saves (APP-PAGES-RECORD-DETAIL-033)
//
// A call desk noting several things about one contact in a row needs the drawer to stay on that
// contact: the form keeps it open with `onSuccess.close: false`, and a form that does not ask
// closes its drawer after its write.
// ============================================================================

/** Two contact lists with the same row-click drawer: one keeps it open across saves, one does not ask. */
const callDeskApp = {
  name: 'call-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'contacts',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'email', type: 'email' as const },
        { name: 'next_step', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'call-desk',
      path: '/call-desk',
      meta: { lang: 'en-US', title: 'Call desk', description: 'Contacts to call today' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'contacts', sort: [{ field: 'name', direction: 'asc' as const }] },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'next_step', label: 'Next step' },
          ],
          onRowClick: { action: 'openSheet' as const, component: 'call-notes' },
        },
        {
          type: 'sheet',
          id: 'call-notes',
          props: { width: 600, position: 'right' },
          children: [
            {
              type: 'form',
              props: { id: 'call-notes-form' },
              dataSource: { table: 'contacts', mode: 'single' as const, param: 'id' },
              action: {
                type: 'crud' as const,
                operation: 'update' as const,
                table: 'contacts',
                submitLabel: 'Save the call notes',
                onSuccess: {
                  toast: { message: 'Call notes saved', variant: 'success' as const },
                  close: false,
                },
              },
            },
          ],
        },
      ],
    },
    {
      name: 'contacts-review',
      path: '/contacts-review',
      meta: { lang: 'en-US', title: 'Contacts review', description: 'Review each contact' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'contacts', sort: [{ field: 'name', direction: 'asc' as const }] },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'next_step', label: 'Next step' },
          ],
          onRowClick: { action: 'openSheet' as const, component: 'contact-review' },
        },
        {
          type: 'sheet',
          id: 'contact-review',
          props: { width: 600, position: 'right' },
          children: [
            {
              type: 'form',
              props: { id: 'contact-review-form' },
              dataSource: { table: 'contacts', mode: 'single' as const, param: 'id' },
              action: {
                type: 'crud' as const,
                operation: 'update' as const,
                table: 'contacts',
                submitLabel: 'Save the contact',
                onSuccess: { toast: { message: 'Contact saved', variant: 'success' as const } },
              },
            },
          ],
        },
      ],
    },
  ],
}

const CALL_DESK_CONTACTS = [
  "INSERT INTO contacts (name, email, next_step) VALUES ('Inès Garnier', 'ines@garnier-traiteur.example', 'Send the spring catalogue')",
  "INSERT INTO contacts (name, email, next_step) VALUES ('Paul Rivière', 'paul@riviere-cycles.example', 'Confirm the delivery date')",
]

/** The next step stored for the contact named `name`. */
const nextStepOf = async (executeQuery: ExecuteQueryFn, name: string) => {
  const result = await executeQuery(`SELECT next_step FROM contacts WHERE name = '${name}'`)
  return result.rows[0]?.next_step
}

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-003: Quick-Edit Drawer — staying open', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-033: a row-click drawer whose form sets onSuccess close false stays open on the saved record across saves, while the same drawer whose form does not ask closes after its save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an admin on the call desk, two contacts to call
      await startServerWithSchema(callDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(CALL_DESK_CONTACTS)
      await page.goto('/call-desk')

      // WHEN: the admin opens Inès Garnier's row and saves a new next step
      await page.getByRole('row', { name: /Inès Garnier/ }).click()
      const drawer = page.getByRole('dialog')
      const nextStep = drawer.locator('[name="next_step"]')
      await expect(nextStep).toHaveValue('Send the spring catalogue')
      await nextStep.fill('Call back on Thursday')
      await drawer.getByRole('button', { name: 'Save the call notes' }).click()

      // THEN: the save is confirmed and written
      await expect(page.locator('[data-toast]', { hasText: 'Call notes saved' })).toBeVisible()
      await expect
        .poll(() => nextStepOf(executeQuery, 'Inès Garnier'))
        .toBe('Call back on Thursday')

      // AND: the drawer is still open on Inès Garnier, showing what was saved
      await expect(drawer).toBeVisible()
      await expect(drawer.locator('[name="name"]')).toHaveValue('Inès Garnier')
      await expect(nextStep).toHaveValue('Call back on Thursday')

      // WHEN: the admin saves a second note on the same contact, still in the drawer
      await nextStep.fill('Call back on Thursday, after 2 pm')
      await drawer.getByRole('button', { name: 'Save the call notes' }).click()

      // THEN: the second save lands on the same contact, and the drawer still stays open
      await expect
        .poll(() => nextStepOf(executeQuery, 'Inès Garnier'))
        .toBe('Call back on Thursday, after 2 pm')
      await expect(drawer).toBeVisible()
      expect(await nextStepOf(executeQuery, 'Paul Rivière')).toBe('Confirm the delivery date')

      // GIVEN (control): the review list, whose drawer form declares no close
      await page.goto('/contacts-review')

      // WHEN: the admin opens Paul Rivière's row and saves a new next step
      await page.getByRole('row', { name: /Paul Rivière/ }).click()
      const review = page.getByRole('dialog')
      await expect(review.locator('[name="next_step"]')).toHaveValue('Confirm the delivery date')
      await review.locator('[name="next_step"]').fill('Delivery confirmed for 14 May')
      await review.getByRole('button', { name: 'Save the contact' }).click()

      // THEN: the write lands and that drawer closes, as a row-click drawer does after a save
      await expect
        .poll(() => nextStepOf(executeQuery, 'Paul Rivière'))
        .toBe('Delivery confirmed for 14 May')
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(page.getByRole('row', { name: /Delivery confirmed for 14 May/ })).toBeVisible()
    }
  )
})

/** The client secret stored for the hosted app of `-051`, and the one it is changed to. */
const STORED_SECRET = 'not-a-real-secret-as-stored'
const TYPED_SECRET = 'not-a-real-secret-as-typed'

/**
 * A hosting desk's apps in a grid (APP-TABLES-WRITE-ONLY-051). A click on a row,
 * or the row's own button, opens a sheet holding the edit form of that app: its
 * visible client id beside two write-only fields.
 */
const hostingDeskApp = {
  name: 'hosting-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const },
        { id: 2, name: 'client_id', type: 'single-line-text' as const },
        { id: 3, name: 'client_secret', type: 'single-line-text' as const, writeOnly: true },
        { id: 4, name: 'signing_key', type: 'long-text' as const, writeOnly: true },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'hosted-apps',
      path: '/hosted-apps',
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'apps' },
          columns: [
            { field: 'slug', label: 'App' },
            {
              type: 'actions' as const,
              label: 'Sign-in',
              actions: [
                {
                  label: 'Edit sign-in',
                  action: { action: 'openSheet' as const, component: 'sign-in-sheet' },
                },
              ],
            },
          ],
          onRowClick: { action: 'openSheet' as const, component: 'sign-in-sheet' },
        },
        {
          type: 'sheet' as const,
          id: 'sign-in-sheet',
          title: 'Sign-in client',
          children: [
            {
              type: 'form' as const,
              dataSource: { table: 'apps', mode: 'single' as const, param: 'id' },
              fields: [
                { field: 'client_id', label: 'Client id' },
                { field: 'client_secret', label: 'Client secret' },
                { field: 'signing_key', label: 'Signing key' },
              ],
              action: {
                type: 'crud' as const,
                operation: 'update' as const,
                table: 'apps',
                submitLabel: 'Save',
              },
            },
          ],
        },
      ],
    },
  ],
}

const HOSTED_APP = `INSERT INTO apps (id, slug, client_id, client_secret) VALUES (1, 'atelier-mercier', 'atelier-sign-in', '${STORED_SECRET}')`

/**
 * Open the hosted app's sheet from its row, by the row itself or by its button,
 * and wait until its form holds the app: the visible client id is filled in.
 */
const openSignInSheet = async (
  page: Page,
  { by, clientId }: { readonly by: 'row' | 'button'; readonly clientId: string }
): Promise<Locator> => {
  await page.goto('/hosted-apps')
  const row = page.getByRole('row').filter({ hasText: 'atelier-mercier' })
  const opener =
    by === 'row'
      ? row.getByText('atelier-mercier')
      : row.getByRole('button', { name: 'Edit sign-in' })
  await opener.click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.locator('[name="client_id"]')).toHaveValue(clientId)
  return sheet
}

/**
 * APP-TABLES-WRITE-ONLY-051: the sheet saves what was typed in it and nothing
 * else, a write-only field being kept or replaced.
 */
const expectSheetKeepsOrReplacesTheSecret = async (page: Page, executeQuery: ExecuteQueryFn) => {
  const stored = async () =>
    (await executeQuery('SELECT client_id, client_secret, signing_key FROM apps WHERE id = 1'))
      .rows[0]
  expect(await stored()).toMatchObject({ client_secret: STORED_SECRET, signing_key: null })

  // WHEN: the operator opens the app's sheet from its row, changes the client
  // id, touches neither write-only field and saves
  const sheet = await openSignInSheet(page, { by: 'row', clientId: 'atelier-sign-in' })
  await sheet.locator('[name="client_id"]').fill('atelier-sign-in-v2')
  await sheet.getByRole('button', { name: 'Save' }).click()

  // THEN: the new client id is stored (the control: the save reached the
  // record), the secret is the one stored before, and the signing key is empty
  await expect.poll(async () => (await stored())?.client_id).toBe('atelier-sign-in-v2')
  expect((await stored())?.client_secret).toBe(STORED_SECRET)
  expect((await stored())?.signing_key ?? '').toBe('')

  // WHEN: she opens the sheet again, by the row's own button this time
  const reopened = await openSignInSheet(page, { by: 'button', clientId: 'atelier-sign-in-v2' })
  const boxOf = (name: string) =>
    reopened.locator('[data-slot="field"]', { has: page.locator(`[name="${name}"]`) })

  // THEN: each write-only field is an empty control whose helper says whether
  // a value is set, and the page holds no stored value
  await expect(reopened.locator('[name="client_secret"]')).toHaveValue('')
  await expect(reopened.locator('[name="signing_key"]')).toHaveValue('')
  await expect(boxOf('client_secret').getByText('Set', { exact: true })).toBeVisible()
  await expect(boxOf('signing_key').getByText('Not set', { exact: true })).toBeVisible()
  expect(await page.content()).not.toContain(STORED_SECRET)

  // WHEN: she types a new secret and saves
  await reopened.locator('[name="client_secret"]').fill(TYPED_SECRET)
  await reopened.getByRole('button', { name: 'Save' }).click()

  // THEN: the secret stored is the one she typed, and the signing key is empty
  await expect.poll(async () => (await stored())?.client_secret).toBe(TYPED_SECRET)
  expect((await stored())?.signing_key ?? '').toBe('')
}

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-003: Quick-Edit Drawer — write-only fields', () => {
  eachDialect('an edit form in the sheet a grid row opens', (dialect) => {
    test(
      'APP-TABLES-WRITE-ONLY-051: an edit form in the sheet a grid row opens draws each write-only field empty, saying whether a value is set, keeps the stored value when the field is left untouched and replaces it when one is typed',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
        // GIVEN: a grid of hosted apps, one with a client secret stored and no
        // signing key, and an operator signed in
        // (a server of its own per engine: an in-process worker keeps the first it boots)
        await startServerWithSchema(hostingDeskApp, { databaseEngine: dialect, mode: 'spawn' })
        await executeQuery(HOSTED_APP)
        await createAuthenticatedAdmin({ email: 'camille@cloud.example' })

        // WHEN: she saves the app's sheet with the secret untouched, then typed
        // THEN: the secret is kept, then replaced
        await expectSheetKeepsOrReplacesTheSecret(page, executeQuery)
      }
    )
  })
})
