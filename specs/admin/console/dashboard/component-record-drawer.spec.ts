/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the record-detail/edit drawer SPECIALIZATION on the existing `drawer` overlay +
 * `table.onRowClick`.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/component-record-drawer.md
 * Source: src/admin/config/pages/data/tables.ts
 *
 * The generic `drawer` component-type, opened by `table.onRowClick: { action: 'openDrawer' }`, is
 * SPECIALIZED to a record: click a row → fetch the record (`GET /api/tables/:t/records/:id`) →
 * auto-generate an editable form from the table's field schema (respecting field-level read/write
 * permissions) → save the whole record via `PATCH /api/tables/:t/records/:id`. One component serves
 * EVERY table because the form is DERIVED from the field schema at render time.
 *
 * These specs exercise the specialization through the dashboard's global Data-tab
 * Records page (`/_admin/records/{name}`, the dogfooded consumer).
 * The save targets the record CRUD API.
 *
 * The dashboard is a pure operational Data console (config code-only, ADR-022).
 *
 * The record-drawer specialization is a `drawer` carrying a `dataSource` (the
 * merged record-bound shape) plus its island: it fetches the clicked record,
 * renders a schema-derived form, and saves via the existing record CRUD API.
 *
 * The ISLAND is named `record-drawer` (`data-island="record-drawer"`), and so are the
 * `RecordDrawer*Schema` shapes and the spec IDs below: the component type is `drawer`, whose
 * `dataSource` is what makes it record-bound.
 */

import { openRecordItem, recordItem } from '@/specs/admin/_items'
import { expect, test, waitForSettledRuns } from '@/specs/fixtures'
import type { Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

const drawerApp = {
  name: 'admin-dashboard-record-drawer-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'contacts',
      fields: [
        // Required: ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-004 clears it, and a
        // drawer refuses only a required field left blank.
        { name: 'email', type: 'single-line-text', required: true },
        { name: 'name', type: 'single-line-text' },
      ],
    },
  ],
} as const

// Seed one contact via the records API so the grid has a row to open.
async function seedContact(page: Page, data: Record<string, string>): Promise<void> {
  await page.request.post('/api/tables/contacts/records', { data })
}

/**
 * The console's record sheet. Its header names the record it holds (its first
 * text field's value), so a locator cannot name it by one fixed title: it is
 * the open dialog drawn as a sheet.
 */
const recordSheetOf = (page: Page): Locator =>
  page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))

/**
 * The records grid's column header named `name`: from the `sm` breakpoint up
 * the records are a table (DEC-1689 point 6), headed by its fields' names.
 */
const columnHeader = (page: Page, name: string): Locator =>
  page.getByRole('grid').getByRole('columnheader', { name, exact: true })

/**
 * A joinery workshop's tasks, declared with no labels at all: every name the
 * console prints for them is the field or table name made readable. The
 * estimate declares a description, and the table declares comments.
 */
const workshopApp = {
  name: 'atelier-nord-workshop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'due_date', type: 'date' },
        {
          id: 3,
          name: 'estimated_hours',
          type: 'decimal',
          description: 'Time the fitters book against the job, in hours.',
        },
      ],
      comments: { threading: true },
      // Members and admins write the tasks; the console's read-only tier only reads them.
      permissions: {
        read: 'all',
        comment: 'authenticated',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
} as const

/**
 * The workshop's clients, whose notes hold payment habits: the app opens them
 * to admins and members only, as a field rule. Each client counts the quotes
 * made out to it, and the quotes themselves are read by admins and members
 * only, so the count is a value over a table the console's read-only tier
 * may not read.
 */
const clientNotesApp = {
  name: 'atelier-nord-clients',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', label: 'Name', type: 'single-line-text' },
        { id: 2, name: 'city', label: 'City', type: 'single-line-text' },
        { id: 3, name: 'notes', label: 'Notes', type: 'long-text' },
        { id: 4, name: 'phone', label: 'Phone', type: 'single-line-text' },
        {
          id: 5,
          name: 'quotes',
          label: 'Quotes',
          type: 'relationship',
          relatedTable: 'quotes',
          relationType: 'one-to-many',
          reciprocalField: 'client',
        },
        {
          id: 6,
          name: 'quote_count',
          label: 'Quote count',
          type: 'count',
          relationshipField: 'quotes',
        },
      ],
      permissions: {
        read: 'all',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [{ field: 'notes', read: ['admin', 'member'] }],
      },
    },
    {
      id: 2,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', label: 'Reference', type: 'single-line-text' },
        {
          id: 2,
          name: 'client',
          label: 'Client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
} as const

/** One client, with the notes only admins and members may read. */
const LEFEVRE = {
  name: 'Lefèvre, Julien',
  city: 'Lille',
  notes: 'Wants oak everywhere, prefers calls after 18:00.',
} as const

/**
 * The workshop's tasks with the crew each falls to; the table's default view
 * groups the grid by crew, as a team lead reads it.
 */
const crewTasksApp = {
  name: 'atelier-nord-crews',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'crew', type: 'single-select', options: ['Équipe A', 'Équipe B'] },
      ],
      views: [
        {
          id: 'by_crew',
          name: 'By crew',
          isDefault: true,
          sorts: [{ field: 'title', direction: 'asc' }],
          groupBy: { field: 'crew', direction: 'asc' },
        },
      ],
    },
  ],
} as const

/**
 * The workshop's clients and the quotes made out to them, both open to every
 * reader. Quotes are a scope table, so each is keyed by a generated text id —
 * the long key a relationship would print if it printed its ids.
 */
const clientQuotesApp = {
  name: 'atelier-nord-quotes',
  auth: { strategies: [{ type: 'emailAndPassword' }], scopeTables: ['quotes'] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', label: 'Name', type: 'single-line-text' },
        {
          id: 2,
          name: 'quotes',
          label: 'Quotes',
          type: 'relationship',
          relatedTable: 'quotes',
          relationType: 'one-to-many',
          reciprocalField: 'client',
        },
      ],
      permissions: {
        read: 'all',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', label: 'Reference', type: 'single-line-text' },
        {
          id: 2,
          name: 'client',
          label: 'Client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: {
        read: 'all',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
} as const

/**
 * The workshop's clients with the files a joiner keeps on each: the site
 * photos and the signed contract. Every reader may read both.
 */
const clientFilesApp = {
  name: 'atelier-nord-client-files',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', label: 'Name', type: 'single-line-text' },
        { id: 2, name: 'city', label: 'City', type: 'single-line-text' },
        { id: 3, name: 'phone', label: 'Phone', type: 'single-line-text' },
        { id: 4, name: 'photos', label: 'Photos', type: 'multiple-attachments' },
        { id: 5, name: 'contract', label: 'Contract', type: 'single-attachment' },
      ],
      permissions: {
        read: 'all',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
} as const

/** Three quotes for Lefèvre, each named at the length a joiner writes them. */
const LEFEVRE_QUOTES = [
  'DV-2026-0142 — Cuisine en chêne massif, plan de travail et crédence assortie',
  'DV-2026-0072 — Bibliothèque sur mesure en frêne huilé pour le séjour',
  'DV-2026-0081 — Escalier quart tournant en hêtre, garde-corps compris',
] as const

/** Boot the workshop as its admin, with two tasks, and open the console's grid of them. */
async function openWorkshopTasks(
  fixtures: {
    readonly startServerWithSchema: (
      app: typeof workshopApp,
      options: { readonly adminBootstrap: typeof ADMIN }
    ) => Promise<unknown>
    readonly signIn: (credentials: { email: string; password: string }) => Promise<unknown>
  },
  page: Page
): Promise<void> {
  await fixtures.startServerWithSchema(workshopApp, { adminBootstrap: ADMIN })
  await fixtures.signIn({ email: ADMIN.email, password: ADMIN.password })
  for (const fields of [
    { title: 'Measure the Lefèvre kitchen', due_date: '2026-10-21', estimated_hours: 2.5 },
    { title: 'Fit the Lefèvre worktop', due_date: '2026-10-28', estimated_hours: 6 },
  ]) {
    const created = await page.request.post('/api/tables/tasks/records', { data: { fields } })
    expect(created.status(), await created.text()).toBe(201)
  }
  await page.goto('/_admin/records/tasks')
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER: schema-derived record detail/edit drawer', () => {
  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-001: clicking a table row opens the record-detail drawer (reuses the existing openSheet action)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with one seeded contact on the Data grid
      await startServerWithSchema(drawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      await page.goto('/_admin/records/contacts')

      // WHEN: the admin clicks the row to open the record-detail drawer
      await openRecordItem(page, 'ada@example.com')

      // THEN: the record-detail drawer opens (built on the existing drawer + onRowClick),
      // named by the record it holds
      await expect(page.getByRole('dialog', { name: 'ada@example.com' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-002: the drawer renders a schema-derived form (one control per field, typed from the field schema)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with one seeded contact
      await startServerWithSchema(drawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      await page.goto('/_admin/records/contacts')

      // WHEN: the admin opens the drawer; capture the record fetch
      const recordLoad = page.waitForRequest(
        (req) => req.url().includes('/api/tables/contacts/records/') && req.method() === 'GET'
      )
      await openRecordItem(page, 'ada@example.com')
      await recordLoad

      // THEN: the drawer fetched the record and derived one editable control per table field
      const drawer = recordSheetOf(page)
      await expect(drawer.getByRole('textbox', { name: 'email' })).toHaveValue('ada@example.com')
      await expect(drawer.getByRole('textbox', { name: 'name' })).toHaveValue('Ada')
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-003: editing a field and saving persists via PATCH /api/tables/:t/records/:id and refreshes the row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with the record-detail drawer open
      await startServerWithSchema(drawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      await page.goto('/_admin/records/contacts')
      await openRecordItem(page, 'ada@example.com')
      const drawer = recordSheetOf(page)

      // WHEN: the admin edits the name field in the drawer and saves
      const patchReq = page.waitForRequest(
        (req) => req.url().includes('/api/tables/contacts/records/') && req.method() === 'PATCH'
      )
      await drawer.getByRole('textbox', { name: 'name' }).fill('Ada Lovelace')
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the save targets the existing record CRUD API (PATCH) and the grid row reflects the new value
      await patchReq
      await expect(recordItem(page, 'Ada Lovelace')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-004: a save with an invalid value surfaces inline validation errors (no PATCH on failure)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with the record-detail drawer open
      await startServerWithSchema(drawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      await page.goto('/_admin/records/contacts')
      await openRecordItem(page, 'ada@example.com')
      const drawer = recordSheetOf(page)

      // WHEN: the admin clears a required field and attempts to save
      await drawer.getByRole('textbox', { name: 'email' }).fill('')
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: an inline validation error shows (mirroring the YAML editor's inline-error pattern); the drawer stays open
      await expect(drawer.getByRole('alert', { name: 'Validation error' })).toBeVisible()
      await expect(drawer).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-017: the record sheet’s Save stays off until the admin changes a value on Details, turns off again when the value is put back, and Enter on the untouched sheet sends nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with one seeded contact, and every write to it noted
      await startServerWithSchema(drawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      const writes: string[] = []
      page.on('request', (request) => {
        if (
          request.method() === 'PATCH' &&
          request.url().includes('/api/tables/contacts/records/')
        ) {
          writes.push(request.postData() ?? '')
        }
      })

      // WHEN: the admin opens the contact from the grid
      await page.goto('/_admin/records/contacts')
      await openRecordItem(page, 'ada@example.com')
      const sheet = recordSheetOf(page)
      const name = sheet.getByRole('textbox', { name: 'name' })
      const save = sheet.getByRole('button', { name: 'Save' })
      // (control) the sheet holds the contact and accepts typing
      await expect(name).toHaveValue('Ada')
      await expect(name).toBeEditable()

      // THEN: on Details, with nothing changed, Save is off
      await expect(sheet.getByRole('tab', { name: 'Details' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(save).toBeDisabled()

      // WHEN: the admin presses Enter in the untouched name box
      await name.press('Enter')

      // THEN: the sheet stays open and Save stays off
      await expect(sheet).toBeVisible()
      await expect(save).toBeDisabled()

      // WHEN: the admin types a fuller name
      await name.fill('Ada Lovelace')

      // THEN: Save turns on
      await expect(save).toBeEnabled()

      // WHEN: the admin puts the name back as it was
      await name.fill('Ada')

      // THEN: the sheet holds the contact as loaded, and Save is off again
      await expect(save).toBeDisabled()

      // WHEN: the admin types the fuller name again and saves
      await name.fill('Ada Lovelace')
      await save.click()

      // THEN: the grid row reads the new name
      await expect(recordItem(page, 'Ada Lovelace')).toBeVisible()

      // AND: that Save was the only write the sheet sent — the Enter pressed on
      // the untouched sheet before it sent none
      expect(writes).toHaveLength(1)
      expect(writes[0]).toContain('Ada Lovelace')
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-005: the console’s record drawer carries the generic drawer’s Details and Activity tabs, and its address names the tab under the console’s mount',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and one contact, renamed once after it was created
      await startServerWithSchema(drawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/contacts/records', {
        data: { email: 'ada@example.com', name: 'Ada' },
      })
      const id = String(((await created.json()) as { id: string | number }).id)
      await page.request.patch(`/api/tables/contacts/records/${id}`, {
        data: { name: 'Ada Lovelace' },
      })

      // WHEN: the admin opens the contact from the grid and turns to Activity
      await page.goto('/_admin/records/contacts')
      await openRecordItem(page, 'ada@example.com')
      const drawer = recordSheetOf(page)
      await expect(drawer.getByRole('tab', { name: 'Details' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await drawer.getByRole('tab', { name: 'Activity' }).click()

      // THEN: the address names the record and the tab under the console's mount
      await expect(page).toHaveURL(
        new RegExp(`/_admin/records/contacts\\?record=${id}&tab=activity(&|$)`)
      )

      // AND: the contact's two changes are listed, newest first, by the admin
      const entries = drawer.getByRole('tabpanel', { name: 'Activity' }).getByRole('listitem')
      await expect(entries).toHaveCount(2)
      await expect(entries.nth(0)).toContainText('Ada Lovelace')
      await expect(entries.nth(0)).toContainText(ADMIN.name)
      await expect(entries.nth(1)).toContainText(/created/i)
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-007: the record sheet’s header names the record it holds and holds Previous and Next, saying where the record stands in the grid',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the workshop's two tasks on the console's grid
      await openWorkshopTasks({ startServerWithSchema, signIn }, page)

      // WHEN: the admin opens the first task
      await openRecordItem(page, 'Measure the Lefèvre kitchen')

      // THEN: the sheet is named by the task, not by a generic "Record details"
      const sheet = page.getByRole('dialog', { name: 'Measure the Lefèvre kitchen' })
      await expect(sheet).toBeVisible()
      const header = sheet.locator('[data-slot="sheet-header"]')
      await expect(header.locator('[data-slot="sheet-title"]')).toHaveText(
        'Measure the Lefèvre kitchen'
      )

      // AND: the header holds Previous and Next through the grid, and the task's place in it
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('1 of 2')
      const navigation = header.getByRole('navigation', { name: 'Record navigation' })
      await expect(navigation.getByRole('button', { name: 'Previous' })).toBeDisabled()

      // WHEN: she steps to the next task
      await navigation.getByRole('button', { name: 'Next' }).click()

      // THEN: the header names the worktop task and its place. The sheet is
      // found again by its slot: its name has followed the record it holds.
      const stepped = recordSheetOf(page).locator('[data-slot="sheet-header"]')
      await expect(stepped.locator('[data-slot="sheet-title"]')).toHaveText(
        'Fit the Lefèvre worktop'
      )
      await expect(stepped.locator('[data-slot="sheet-description"]')).toHaveText('2 of 2')
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-008: on a table that declares comments, the record sheet has a Comments tab beside Activity where the operator reads and adds to the record’s thread',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the workshop's tasks, the first one already commented on
      await openWorkshopTasks({ startServerWithSchema, signIn }, page)
      const listed = await page.request.get('/api/tables/tasks/records')
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ id: string | number; fields: { title: string } }>
      }
      const measure = records.find(
        (record) => record.fields.title === 'Measure the Lefèvre kitchen'
      )
      expect(measure).toBeDefined()
      const posted = await page.request.post(
        `/api/tables/tasks/records/${String(measure?.id)}/comments`,
        { data: { content: 'Bring the laser level, the floor slopes.' } }
      )
      expect(posted.status()).toBe(201)

      // WHEN: the admin opens the task and turns to its Comments tab
      await openRecordItem(page, 'Measure the Lefèvre kitchen')
      const sheet = recordSheetOf(page)
      await expect(sheet.getByRole('tab', { name: 'Activity' })).toBeVisible()
      await sheet.getByRole('tab', { name: 'Comments' }).click()

      // THEN: the address names the tab, and the thread holds the comment
      await expect(page).toHaveURL(/[?&]tab=comments(&|$)/)
      const thread = sheet.getByRole('tabpanel', { name: 'Comments' })
      await expect(thread.getByText('Bring the laser level, the floor slopes.')).toBeVisible()

      // WHEN: she adds a comment of her own
      await thread.getByRole('textbox', { name: 'Write a comment' }).fill('Measured: 3.20 m wall.')
      await thread.getByRole('button', { name: 'Submit comment' }).click()

      // THEN: it is in the thread, and stored on the record. The store is
      // polled: the box she typed in holds the same words until the post lands.
      await expect(thread.getByText('Measured: 3.20 m wall.')).toBeVisible()
      await expect
        .poll(async () =>
          (
            await page.request.get(`/api/tables/tasks/records/${String(measure?.id)}/comments`)
          ).text()
        )
        .toContain('Measured: 3.20 m wall.')
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-009: on a host that declares no labels, the record sheet and the grid name each field in readable sentence case, never by its raw name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the workshop's tasks, whose fields declare no label
      await openWorkshopTasks({ startServerWithSchema, signIn }, page)

      // THEN: the grid heads its columns in sentence case, never by a raw name
      await expect(columnHeader(page, 'Due date')).toBeVisible()
      await expect(columnHeader(page, 'Estimated hours')).toBeVisible()
      await expect(columnHeader(page, 'due_date')).toHaveCount(0)

      // WHEN: the admin opens a task
      await openRecordItem(page, 'Measure the Lefèvre kitchen')
      const sheet = recordSheetOf(page)

      // THEN: the sheet labels the same fields the same way — not due_date, not Due Date
      await expect(sheet.getByText('Due date', { exact: true })).toBeVisible()
      await expect(sheet.getByText('Estimated hours', { exact: true })).toBeVisible()
      await expect(sheet.getByText('due_date', { exact: true })).toHaveCount(0)
      await expect(sheet.getByText('Due Date', { exact: true })).toHaveCount(0)
      await expect(sheet.getByLabel('Due date', { exact: true })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-010: a field’s declared description reads as help under its control in the record sheet',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the workshop's tasks, whose estimate declares a description
      await openWorkshopTasks({ startServerWithSchema, signIn }, page)

      // WHEN: the admin opens a task
      await openRecordItem(page, 'Measure the Lefèvre kitchen')
      const sheet = recordSheetOf(page)

      // THEN: the estimate's box is described by the help text drawn under it
      const estimate = sheet.getByLabel('Estimated hours', { exact: true })
      await expect(estimate).toHaveValue('2.5')
      await expect(estimate).toHaveAccessibleDescription(
        'Time the fitters book against the job, in hours.'
      )
      await expect(
        sheet.getByText('Time the fitters book against the job, in hours.')
      ).toBeVisible()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the schema-derived drawer.
  // FUNCTIONAL only — no pixel baseline (see
  // docs/architecture/testing-strategy/19-per-platform-snapshots.md).
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-011: a console reader whose role may not change the table reads the record sheet read-only on every tab — no box to type in, no Save',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: the workshop's tasks, which only admins and members may change,
      // and Sarah, who holds the console's read-only tier
      await openWorkshopTasks({ startServerWithSchema, signIn }, page)
      const sarah = await signUp({
        email: 'sarah@atelier-nord.example',
        password: 'SarahNord1234!',
        name: 'Sarah Lemaire',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(sarah.user.id, 'admin-viewer')
      await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })

      // WHEN: she opens a task from the console's grid
      await page.goto('/_admin/records/tasks')
      await openRecordItem(page, 'Measure the Lefèvre kitchen')
      const sheet = recordSheetOf(page)

      // THEN: the task's values are there to read (control: the sheet holds the record)
      await expect(sheet).toContainText('Measure the Lefèvre kitchen')

      // AND: nothing on Details takes input, and there is no Save nor Cancel
      await expect(sheet.getByRole('textbox')).toHaveCount(0)
      await expect(sheet.getByRole('spinbutton')).toHaveCount(0)
      await expect(sheet.getByRole('button', { name: 'Save' })).toHaveCount(0)
      await expect(sheet.getByRole('button', { name: 'Cancel' })).toHaveCount(0)

      // AND: the other tabs offer no Save either
      await sheet.getByRole('tab', { name: 'Activity' }).click()
      await expect(sheet.getByRole('button', { name: 'Save' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-012: the record sheet draws exactly the fields the records API returns to its reader — a withheld field has no row, no label and no placeholder, and an empty readable field reads “—”',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: the workshop's clients, whose notes only admins and members may
      // read, and which count the quotes made out to them — quotes only admins
      // and members may read. Lefèvre has no phone on file and one quote.
      await startServerWithSchema(clientNotesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/clients/records', {
        data: { fields: LEFEVRE },
      })
      expect(created.status(), await created.text()).toBe(201)
      const { id } = (await created.json()) as { readonly id: string | number }
      const quoted = await page.request.post('/api/tables/quotes/records', {
        data: { fields: { reference: 'DV-2026-0142', client: id } },
      })
      expect(quoted.status(), await quoted.text()).toBe(201)

      // CONTROL: the records API answers the admin the notes and the count
      const read = await page.request.get(`/api/tables/clients/records/${String(id)}`)
      const adminFields = ((await read.json()) as { fields: Record<string, unknown> }).fields
      expect(adminFields['notes']).toBe(LEFEVRE.notes)
      expect(Number(adminFields['quote_count'])).toBe(1)

      // WHEN: the admin opens the client from the console's grid
      await page.goto('/_admin/records/clients')
      await openRecordItem(page, LEFEVRE.name)
      const sheet = recordSheetOf(page)
      await expect(sheet.getByLabel('City', { exact: true })).toHaveValue(LEFEVRE.city)

      // THEN: the sheet holds the notes and the count the API answers her
      await expect(sheet.getByLabel('Notes', { exact: true })).toHaveValue(LEFEVRE.notes)
      await expect(sheet.locator('[data-field="quote_count"]')).toContainText('1')

      // GIVEN: Sarah, who holds the console's read-only tier, which neither the
      // notes rule nor the quotes table names
      const sarah = await signUp({
        email: 'sarah@atelier-nord.example',
        password: 'SarahNord1234!',
        name: 'Sarah Lemaire',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(sarah.user.id, 'admin-viewer')
      await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })

      // CONTROL: the records API withholds the notes and the count from her,
      // and answers her the empty phone
      const hers = await page.request.get(`/api/tables/clients/records/${String(id)}`)
      expect(hers.status()).toBe(200)
      const hersFields = ((await hers.json()) as { fields: Record<string, unknown> }).fields
      expect(hersFields['city']).toBe(LEFEVRE.city)
      expect(hersFields).not.toHaveProperty('notes')
      expect(hersFields).not.toHaveProperty('quote_count')

      // WHEN: she opens the same client
      await page.goto('/_admin/records/clients')
      await openRecordItem(page, LEFEVRE.name)
      const hersSheet = recordSheetOf(page)
      await expect(hersSheet).toContainText(LEFEVRE.city)

      // THEN: her sheet neither names the notes nor holds them
      await expect(hersSheet.getByText('Notes', { exact: true })).toHaveCount(0)
      await expect(hersSheet.getByText(LEFEVRE.notes)).toHaveCount(0)

      // AND: the count the API withholds has no row — no label, no “—”
      await expect(hersSheet.getByText('Quote count', { exact: true })).toHaveCount(0)
      await expect(hersSheet.locator('[data-field="quote_count"]')).toHaveCount(0)

      // AND: the link to the quotes has a row exactly when the API returns it to her
      await expect(hersSheet.getByText('Quotes', { exact: true })).toHaveCount(
        'quotes' in hersFields ? 1 : 0
      )

      // AND: the phone, which she may read and which is empty, reads “—” under its label
      const phone = hersSheet.locator('[data-field="phone"]')
      await expect(hersSheet.getByText('Phone', { exact: true })).toHaveCount(1)
      await expect(phone).toHaveText('—')
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-013: the record’s place in the header counts the whole table the grid reads, not the page it has loaded, and keeps counting so as Previous and Next step through it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: 28 tasks, one page more than the console grid's 25 rows
      await startServerWithSchema(workshopApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const batch = await page.request.post('/api/tables/tasks/records/batch', {
        data: {
          records: Array.from({ length: 28 }, (_, index) => ({
            fields: { title: `Fitting ${String(index + 1).padStart(2, '0')}` },
          })),
        },
      })
      expect(batch.status(), await batch.text()).toBe(201)
      await page.goto('/_admin/records/tasks')

      // WHEN: the admin opens the first task on the first page
      await openRecordItem(page, 'Fitting 01')

      // THEN: its place counts the table, not the 25 rows on screen
      const header = recordSheetOf(page).locator('[data-slot="sheet-header"]')
      await expect(header.locator('[data-slot="sheet-title"]')).toHaveText('Fitting 01')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('1 of 28')

      // WHEN: she steps to the next task
      await header.getByRole('button', { name: 'Next', exact: true }).click()

      // THEN: the sheet holds the second task, still counted against the whole table
      await expect(header.locator('[data-slot="sheet-title"]')).toHaveText('Fitting 02')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('2 of 28')

      // WHEN: she closes it, turns to the second page and opens its first task
      await page.keyboard.press('Escape')
      await expect(recordSheetOf(page)).toHaveCount(0)
      await page.getByRole('button', { name: 'Next page' }).click()
      await openRecordItem(page, 'Fitting 26')

      // THEN: its place is counted from the start of the table
      const second = recordSheetOf(page).locator('[data-slot="sheet-header"]')
      await expect(second.locator('[data-slot="sheet-description"]')).toHaveText('26 of 28')

      // WHEN: she steps to the next task, then back
      await second.getByRole('button', { name: 'Next', exact: true }).click()

      // THEN: the place stays absolute on the second page, never « 2 of 3 »
      await expect(second.locator('[data-slot="sheet-title"]')).toHaveText('Fitting 27')
      await expect(second.locator('[data-slot="sheet-description"]')).toHaveText('27 of 28')
      await second.getByRole('button', { name: 'Previous', exact: true }).click()
      await expect(second.locator('[data-slot="sheet-title"]')).toHaveText('Fitting 26')
      await expect(second.locator('[data-slot="sheet-description"]')).toHaveText('26 of 28')
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-014: in a grid grouped by a field, the record’s place counts every record the grid reads, across its groups, and keeps counting so as Previous and Next cross them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: 20 tasks, 12 for crew A and 8 for crew B, on a grid grouped by crew
      await startServerWithSchema(crewTasksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const batch = await page.request.post('/api/tables/tasks/records/batch', {
        data: {
          records: Array.from({ length: 20 }, (_, index) => ({
            fields: {
              title: `Fitting ${String(index + 1).padStart(2, '0')}`,
              crew: index < 12 ? 'Équipe A' : 'Équipe B',
            },
          })),
        },
      })
      expect(batch.status(), await batch.text()).toBe(201)
      await page.goto('/_admin/records/tasks')

      // WHEN: the admin opens the first task of crew B, the second group
      await openRecordItem(page, 'Fitting 13')

      // THEN: its place counts the grid, not the group it sits in (« 1 of 8 »)
      const header = recordSheetOf(page).locator('[data-slot="sheet-header"]')
      await expect(header.locator('[data-slot="sheet-title"]')).toHaveText('Fitting 13')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('13 of 20')

      // WHEN: she steps to the next task of crew B
      await header.getByRole('button', { name: 'Next', exact: true }).click()

      // THEN: the place still counts the whole grid
      await expect(header.locator('[data-slot="sheet-title"]')).toHaveText('Fitting 14')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('14 of 20')

      // WHEN: she steps back twice, out of crew B into the last task of crew A
      await header.getByRole('button', { name: 'Previous', exact: true }).click()
      await header.getByRole('button', { name: 'Previous', exact: true }).click()

      // THEN: the place crosses the group boundary and stays absolute
      await expect(header.locator('[data-slot="sheet-title"]')).toHaveText('Fitting 12')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('12 of 20')
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-015: in a read-only record sheet, a relationship reads as the names of the records it links, never their ids, and a long list is cut short inside the sheet',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: Lefèvre and the three quotes made out to him, every one readable
      await startServerWithSchema(clientQuotesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const client = await page.request.post('/api/tables/clients/records', {
        data: { fields: { name: 'Lefèvre, Julien' } },
      })
      expect(client.status(), await client.text()).toBe(201)
      const { id: clientId } = (await client.json()) as { readonly id: string | number }
      for (const reference of LEFEVRE_QUOTES) {
        const quote = await page.request.post('/api/tables/quotes/records', {
          data: { fields: { reference, client: clientId } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
      }

      // AND: Sarah, who holds the console's read-only tier
      const sarah = await signUp({
        email: 'sarah@atelier-nord.example',
        password: 'SarahNord1234!',
        name: 'Sarah Lemaire',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(sarah.user.id, 'admin-viewer')
      await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })

      // CONTROL: the records API answers her the quotes by their generated
      // text ids, and names them under `_display`
      const read = await page.request.get(`/api/tables/clients/records/${String(clientId)}`)
      const body = (await read.json()) as {
        fields: Record<string, unknown>
        _display?: Record<string, unknown>
      }
      const ids = body.fields['quotes'] as readonly string[]
      expect(ids).toHaveLength(3)
      for (const quoteId of ids) expect(quoteId).toMatch(/^[0-9a-f-]{32,36}$/)
      expect(body._display?.['quotes']).toEqual(expect.arrayContaining([...LEFEVRE_QUOTES]))

      // WHEN: she opens Lefèvre from the console's grid, read-only
      await page.goto('/_admin/records/clients')
      await openRecordItem(page, 'Lefèvre, Julien')
      const sheet = recordSheetOf(page)
      await expect(sheet.getByRole('button', { name: 'Save' })).toHaveCount(0)

      // THEN: the quotes read by their names, and no id is printed
      const quotes = sheet.locator('[data-field="quotes"]')
      for (const reference of LEFEVRE_QUOTES) await expect(quotes).toContainText(reference)
      for (const quoteId of ids) await expect(sheet).not.toContainText(quoteId)

      // AND: the names are cut short inside the sheet: nothing runs past its edge
      const sheetBox = await sheet.boundingBox()
      const quotesBox = await quotes.boundingBox()
      expect(sheetBox).not.toBeNull()
      expect(quotesBox).not.toBeNull()
      expect(quotesBox!.x + quotesBox!.width).toBeLessThanOrEqual(sheetBox!.x + sheetBox!.width)
      const overflow = await sheet.evaluate((element) => element.scrollWidth - element.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)

      // WHEN: she opens one of the quotes, read-only too
      await page.keyboard.press('Escape')
      await page.goto('/_admin/records/quotes')
      await openRecordItem(page, LEFEVRE_QUOTES[0])

      // THEN: the quote names its client, not the client's id
      await expect(recordSheetOf(page).locator('[data-field="client"]')).toHaveText(
        'Lefèvre, Julien'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-016: in a read-only record sheet, an empty attachment field reads “—” under its label, as any empty readable field does',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: the workshop's clients, each with a strip of site photos and a
      // signed contract; André has neither on file yet
      await startServerWithSchema(clientFilesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/clients/records', {
        data: { fields: { name: 'André, Emma', city: 'Marcq' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const { id } = (await created.json()) as { readonly id: string | number }

      // AND: Sarah, who holds the console's read-only tier
      const sarah = await signUp({
        email: 'sarah@atelier-nord.example',
        password: 'SarahNord1234!',
        name: 'Sarah Lemaire',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(sarah.user.id, 'admin-viewer')
      await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })

      // CONTROL: the records API returns her both files fields, and both are empty
      const read = await page.request.get(`/api/tables/clients/records/${String(id)}`)
      expect(read.status()).toBe(200)
      const fields = ((await read.json()) as { fields: Record<string, unknown> }).fields
      expect(fields).toHaveProperty('photos')
      expect(fields).toHaveProperty('contract')
      expect(fields['photos'] ?? null).toBeNull()
      expect(fields['contract'] ?? null).toBeNull()

      // WHEN: she opens André from the console's grid, read-only
      await page.goto('/_admin/records/clients')
      await openRecordItem(page, 'André, Emma')
      const sheet = recordSheetOf(page)
      await expect(sheet).toContainText('Marcq')
      await expect(sheet.getByRole('button', { name: 'Save' })).toHaveCount(0)

      // THEN: the photos and the contract each read “—” under their label,
      // as the empty phone of a readable field does, never a bare label
      await expect(sheet.getByText('Photos', { exact: true })).toHaveCount(1)
      await expect(sheet.locator('[data-field="photos"]')).toHaveText('—')
      await expect(sheet.getByText('Contract', { exact: true })).toHaveCount(1)
      await expect(sheet.locator('[data-field="contract"]')).toHaveText('—')
      await expect(sheet.locator('[data-field="phone"]')).toHaveText('—')
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-REGRESSION: row click opens the schema-derived drawer, an invalid save shows inline errors, and a valid edit persists via PATCH',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole, executeQuery }) => {
      test.setTimeout(90_000)

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-001: row click opens the record-detail drawer', async () => {
        await startServerWithSchema(drawerApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
        await page.goto('/_admin/records/contacts')
        await openRecordItem(page, 'ada@example.com')
        await expect(page.getByRole('dialog', { name: 'ada@example.com' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-002: the drawer is a schema-derived form', async () => {
        const drawer = recordSheetOf(page)
        await expect(drawer.getByRole('textbox', { name: 'email' })).toHaveValue('ada@example.com')
        await expect(drawer.getByRole('textbox', { name: 'name' })).toHaveValue('Ada')
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-017: Save stays off on the untouched sheet, Enter sends nothing, and putting a value back turns Save off again', async () => {
        const drawer = recordSheetOf(page)
        const name = drawer.getByRole('textbox', { name: 'name' })
        const save = drawer.getByRole('button', { name: 'Save' })
        const writes: string[] = []
        const noteWrite = (request: Request): void => {
          if (
            request.method() === 'PATCH' &&
            request.url().includes('/api/tables/contacts/records/')
          ) {
            writes.push(request.postData() ?? '')
          }
        }
        page.on('request', noteWrite)
        await expect(name).toBeEditable()
        await expect(save).toBeDisabled()
        await name.press('Enter')
        await expect(drawer).toBeVisible()
        await expect(save).toBeDisabled()
        await name.fill('Ada Lovelace')
        await expect(save).toBeEnabled()
        await name.fill('Ada')
        await expect(save).toBeDisabled()
        page.off('request', noteWrite)
        expect(writes).toEqual([])
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-004: an invalid save surfaces inline errors (no persist)', async () => {
        const drawer = recordSheetOf(page)
        await drawer.getByRole('textbox', { name: 'email' }).fill('')
        await drawer.getByRole('button', { name: 'Save' }).click()
        await expect(drawer.getByRole('alert', { name: 'Validation error' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-003: a valid edit persists via PATCH and refreshes the row', async () => {
        const drawer = recordSheetOf(page)
        await drawer.getByRole('textbox', { name: 'email' }).fill('ada@example.com')
        const patchReq = page.waitForRequest(
          (req) => req.url().includes('/api/tables/contacts/records/') && req.method() === 'PATCH'
        )
        await drawer.getByRole('textbox', { name: 'name' }).fill('Ada Lovelace')
        await drawer.getByRole('button', { name: 'Save' }).click()
        await patchReq
        await expect(recordItem(page, 'Ada Lovelace')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-REGRESSION-2 + ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-005: the Activity tab lists the record’s changes', async () => {
        await page.goto('/_admin/records/contacts')
        const drawer = recordSheetOf(page)
        await openRecordItem(page, 'ada@example.com')
        await drawer.getByRole('tab', { name: 'Activity' }).click()
        await expect(page).toHaveURL(/[?&]tab=activity(&|$)/)
        await expect(
          drawer.getByRole('tabpanel', { name: 'Activity' }).getByRole('listitem').first()
        ).toContainText('Ada Lovelace')
      })

      // ── Story: ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-REGRESSION ──
      {
        const { recordsHits, patchHits } =
          await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-REGRESSION: an admin drills from a system-source runs grid into a read-only run-detail drawer fed by the detail endpoint', async () => {
            const recordsHits: string[] = []
            const patchHits: string[] = []
            page.on('request', (req) => {
              if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
                recordsHits.push(req.url())
              }
              if (req.method() === 'PATCH') patchHits.push(req.url())
            })
            return { recordsHits, patchHits }
          })

        await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-004: boot a system-detail drawer (recordField cross-validation skipped)', async () => {
          await startServerWithSchema(runDrawerApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await triggerRun(page)
          await page.goto('/runs')
          await expect(page.getByRole('table')).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-001: clicking a row fetches the run detail endpoint, never the records API', async () => {
          const detailRequest = page.waitForRequest((req) =>
            /\/api\/admin\/automations\/runs\/[^/?]+/.test(req.url())
          )
          await page.getByRole('row').filter({ hasText: 'bump-views-on-update' }).first().click()
          await detailRequest
          expect(recordsHits).toEqual([])
        })

        await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-002: the resolved run detail populates the drawer', async () => {
          // Addressed by its LOCALIZED accessible name: the mounted surface is the
          // record-detail dialog rendered from the page `lang: fr-FR`, not just some
          // dialog.
          const drawer = page.getByRole('dialog', { name: "Détail de l'enregistrement" })
          await expect(drawer).toBeVisible()
          await expect(drawer).toContainText('bump-views-on-update')
        })

        await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-003: the drawer is read-only (no save, no PATCH)', async () => {
          const drawer = page.getByRole('dialog')
          await expect(drawer.getByRole('button', { name: 'Enregistrer' })).toHaveCount(0)
          expect(patchHits).toEqual([])
        })
      }

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-006: the drawer shows a select value in the colour its option declares, and an option declaring none uncoloured', async () => {
        await startServerWithSchema(optionColourDrawerApp, {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await executeQuery([
          "INSERT INTO deals (title, stage) VALUES ('Harbour relaunch', 'Won')",
          "INSERT INTO deals (title, stage) VALUES ('Fleet renewal', 'Lost')",
        ])
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/records/deals')
        await openRecordItem(page, 'Harbour relaunch')
        const drawer = recordSheetOf(page)
        const stage = drawer.getByRole('combobox', { name: 'stage' })
        await expect(stage).toHaveText(/Won/)
        await expect(drawer.locator('input[name="stage"]')).toHaveValue('Won')
        await expect
          .poll(() => paintedFills(drawer.locator('label:has([data-name="stage"])')))
          .toContain(WON_RGB)
        expect(await hueDotOnTop(drawer)).toBe(true)
        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
        await openRecordItem(page, 'Fleet renewal')
        await expect(drawer.getByRole('combobox', { name: 'stage' })).toHaveText(/Lost/)
        await expect(drawer.locator('input[name="stage"]')).toHaveValue('Lost')
        expect(await paintedFills(drawer)).not.toContain(WON_RGB)
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-009: on a host declaring no labels, the grid and the sheet name each field in sentence case', async () => {
        await startServerWithSchema(workshopApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        for (const fields of [
          { title: 'Measure the Lefèvre kitchen', due_date: '2026-10-21', estimated_hours: 2.5 },
          { title: 'Fit the Lefèvre worktop', due_date: '2026-10-28', estimated_hours: 6 },
        ]) {
          const created = await page.request.post('/api/tables/tasks/records', {
            data: { fields },
          })
          expect(created.status(), await created.text()).toBe(201)
        }
        await page.goto('/_admin/records/tasks')
        await expect(columnHeader(page, 'Due date')).toBeVisible()
        await openRecordItem(page, 'Measure the Lefèvre kitchen')
        const sheet = recordSheetOf(page)
        await expect(sheet.getByLabel('Due date', { exact: true })).toBeVisible()
        await expect(sheet.getByText('due_date', { exact: true })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-010: a field’s description is the help under its control', async () => {
        const estimate = recordSheetOf(page).getByLabel('Estimated hours', { exact: true })
        await expect(estimate).toHaveValue('2.5')
        await expect(estimate).toHaveAccessibleDescription(
          'Time the fitters book against the job, in hours.'
        )
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-007: the header names the record and steps through the grid', async () => {
        const header = recordSheetOf(page).locator('[data-slot="sheet-header"]')
        await expect(header.locator('[data-slot="sheet-title"]')).toHaveText(
          'Measure the Lefèvre kitchen'
        )
        await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('1 of 2')
        await header
          .getByRole('navigation', { name: 'Record navigation' })
          .getByRole('button', { name: 'Next' })
          .click()
        await expect(header.locator('[data-slot="sheet-title"]')).toHaveText(
          'Fit the Lefèvre worktop'
        )
        await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('2 of 2')
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-008: the Comments tab takes the operator’s comment', async () => {
        const sheet = recordSheetOf(page)
        await sheet.getByRole('tab', { name: 'Comments' }).click()
        const thread = sheet.getByRole('tabpanel', { name: 'Comments' })
        await thread.getByRole('textbox', { name: 'Write a comment' }).fill('Worktop is oak.')
        await thread.getByRole('button', { name: 'Submit comment' }).click()
        await expect(thread.locator('li').filter({ hasText: 'Worktop is oak.' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-013: the record’s place in the header counts the whole table the grid reads, not the page it has loaded, and keeps counting so as Previous and Next step through it', async () => {
        const batch = await page.request.post('/api/tables/tasks/records/batch', {
          data: {
            records: Array.from({ length: 26 }, (_, index) => ({
              fields: { title: `Fitting ${String(index + 1).padStart(2, '0')}` },
            })),
          },
        })
        expect(batch.status(), await batch.text()).toBe(201)
        await page.goto('/_admin/records/tasks')
        await openRecordItem(page, 'Measure the Lefèvre kitchen')
        const description = recordSheetOf(page).locator(
          '[data-slot="sheet-header"] [data-slot="sheet-description"]'
        )
        await expect(description).toHaveText('1 of 28')
        const steps = recordSheetOf(page).locator('[data-slot="sheet-header"]')
        await steps.getByRole('button', { name: 'Next', exact: true }).click()
        await expect(description).toHaveText('2 of 28')
        await page.keyboard.press('Escape')
        await expect(recordSheetOf(page)).toHaveCount(0)
        await page.getByRole('button', { name: 'Next page' }).click()
        await openRecordItem(page, 'Fitting 24')
        await expect(description).toHaveText('26 of 28')
        await steps.getByRole('button', { name: 'Next', exact: true }).click()
        await expect(steps.locator('[data-slot="sheet-title"]')).toHaveText('Fitting 25')
        await expect(description).toHaveText('27 of 28')
        await steps.getByRole('button', { name: 'Previous', exact: true }).click()
        await expect(description).toHaveText('26 of 28')
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-011: a reader who may not change the table reads the sheet read-only', async () => {
        const sarah = await signUp({
          email: 'sarah@atelier-nord.example',
          password: 'SarahNord1234!',
          name: 'Sarah Lemaire',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(sarah.user.id, 'admin-viewer')
        await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })
        await page.goto('/_admin/records/tasks')
        await openRecordItem(page, 'Measure the Lefèvre kitchen')
        const sheet = recordSheetOf(page)
        await expect(sheet).toContainText('Measure the Lefèvre kitchen')
        await expect(sheet.getByRole('textbox')).toHaveCount(0)
        await expect(sheet.getByRole('button', { name: 'Save' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-012: a field the records API lets the console reader read is in her record sheet, and one it withholds from her — a field rule or a count over a table she may not read — has no row, while an empty readable field reads “—”', async () => {
        await startServerWithSchema(clientNotesApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const created = await page.request.post('/api/tables/clients/records', {
          data: { fields: LEFEVRE },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = (await created.json()) as { readonly id: string | number }
        const quoted = await page.request.post('/api/tables/quotes/records', {
          data: { fields: { reference: 'DV-2026-0142', client: id } },
        })
        expect(quoted.status(), await quoted.text()).toBe(201)
        await page.goto('/_admin/records/clients')
        await openRecordItem(page, LEFEVRE.name)
        const sheet = recordSheetOf(page)
        await expect(sheet.getByLabel('City', { exact: true })).toHaveValue(LEFEVRE.city)
        await expect(sheet.getByLabel('Notes', { exact: true })).toHaveValue(LEFEVRE.notes)
        await expect(sheet.locator('[data-field="quote_count"]')).toContainText('1')
        const sarah = await signUp({
          email: 'sarah@atelier-nord.example',
          password: 'SarahNord1234!',
          name: 'Sarah Lemaire',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(sarah.user.id, 'admin-viewer')
        await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })
        await page.goto('/_admin/records/clients')
        await openRecordItem(page, LEFEVRE.name)
        const hers = recordSheetOf(page)
        await expect(hers).toContainText(LEFEVRE.city)
        await expect(hers.getByText('Notes', { exact: true })).toHaveCount(0)
        await expect(hers.getByText(LEFEVRE.notes)).toHaveCount(0)
        await expect(hers.getByText('Quote count', { exact: true })).toHaveCount(0)
        await expect(hers.locator('[data-field="quote_count"]')).toHaveCount(0)
        await expect(hers.getByText('Phone', { exact: true })).toHaveCount(1)
        await expect(hers.locator('[data-field="phone"]')).toHaveText('—')
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-014: in a grid grouped by a field, the record’s place counts every record the grid reads, across its groups', async () => {
        await startServerWithSchema(crewTasksApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const batch = await page.request.post('/api/tables/tasks/records/batch', {
          data: {
            records: Array.from({ length: 20 }, (_, index) => ({
              fields: {
                title: `Fitting ${String(index + 1).padStart(2, '0')}`,
                crew: index < 12 ? 'Équipe A' : 'Équipe B',
              },
            })),
          },
        })
        expect(batch.status(), await batch.text()).toBe(201)
        await page.goto('/_admin/records/tasks')
        await openRecordItem(page, 'Fitting 13')
        const header = recordSheetOf(page).locator('[data-slot="sheet-header"]')
        await expect(header.locator('[data-slot="sheet-title"]')).toHaveText('Fitting 13')
        await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('13 of 20')
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-015: a read-only sheet names the records a relationship links, never their ids, inside the sheet', async () => {
        await startServerWithSchema(clientQuotesApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const client = await page.request.post('/api/tables/clients/records', {
          data: { fields: { name: 'Lefèvre, Julien' } },
        })
        expect(client.status(), await client.text()).toBe(201)
        const { id: clientId } = (await client.json()) as { readonly id: string | number }
        for (const reference of LEFEVRE_QUOTES) {
          const quote = await page.request.post('/api/tables/quotes/records', {
            data: { fields: { reference, client: clientId } },
          })
          expect(quote.status(), await quote.text()).toBe(201)
        }
        const sarah = await signUp({
          email: 'sarah@atelier-nord.example',
          password: 'SarahNord1234!',
          name: 'Sarah Lemaire',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(sarah.user.id, 'admin-viewer')
        await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })
        const read = await page.request.get(`/api/tables/clients/records/${String(clientId)}`)
        const ids = ((await read.json()) as { fields: Record<string, unknown> }).fields[
          'quotes'
        ] as readonly string[]
        await page.goto('/_admin/records/clients')
        await openRecordItem(page, 'Lefèvre, Julien')
        const sheet = recordSheetOf(page)
        const quotes = sheet.locator('[data-field="quotes"]')
        for (const reference of LEFEVRE_QUOTES) await expect(quotes).toContainText(reference)
        for (const quoteId of ids) await expect(sheet).not.toContainText(quoteId)
        expect(await sheet.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
      })

      await test.step('ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-016: in a read-only record sheet, an empty attachment field reads “—” under its label', async () => {
        await startServerWithSchema(clientFilesApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const created = await page.request.post('/api/tables/clients/records', {
          data: { fields: { name: 'André, Emma', city: 'Marcq' } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const sarah = await signUp({
          email: 'sarah@atelier-nord.example',
          password: 'SarahNord1234!',
          name: 'Sarah Lemaire',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(sarah.user.id, 'admin-viewer')
        await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })
        await page.goto('/_admin/records/clients')
        await openRecordItem(page, 'André, Emma')
        const sheet = recordSheetOf(page)
        await expect(sheet).toContainText('Marcq')
        await expect(sheet.locator('[data-field="photos"]')).toHaveText('—')
        await expect(sheet.locator('[data-field="contract"]')).toHaveText('—')
        await expect(sheet.locator('[data-field="phone"]')).toHaveText('—')
      })
    }
  )
})

/**
 * The record drawer bound to a system DETAIL endpoint.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/component-record-drawer.md
 *   → US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER, `-SYSTEM-*` acceptance criteria
 *
 * The system DETAIL-endpoint binding is the list → detail drill-down. A `drawer` whose
 * `dataSource.system` is a `SystemDetailSourceSchema` opens from a SYSTEM-SOURCE `table` row and
 * fetches the row's detail from a read endpoint (`/api/admin/automations/runs/:runId`) — never
 * `/api/tables/:t/records/:id`. It is READ-ONLY (no records table to PATCH).
 */

// A page whose Exécutions grid is a SYSTEM-SOURCE table (over the runs read
// endpoint); clicking a row opens a READ-ONLY record-drawer bound via
// `dataSource.system` to the run DETAIL endpoint. The drawer's `recordFields`
// describe the ENDPOINT envelope (NOT `articles` fields), so app.tables
// cross-validation must be skipped for it. The `articles` table + automation exist
// only so a real run exists to drill into.
const runDrawerApp = {
  name: 'record-drawer-system-detail-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'views', type: 'number' },
        { name: 'noted', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'bump-views-on-update',
      trigger: {
        type: 'record',
        table: 'articles',
        events: ['update'],
        watchFields: ['views'],
      },
      actions: [
        {
          name: 'noteUpdate',
          type: 'record',
          operator: 'update',
          props: {
            table: 'articles',
            data: { noted: 'yes' },
            filter: { conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }] },
          },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'runs',
      name: 'runs',
      path: '/runs',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history' },
      components: [
        {
          type: 'table',
          dataSource: {
            system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' },
          },
          columns: [
            { field: 'automationName', label: 'Automatisation' },
            { field: 'status', label: 'État' },
          ],
          // Clicking a row opens the system-detail drawer for that run id.
          onRowClick: { action: 'openSheet', component: 'run-detail' },
        },
        {
          type: 'sheet',
          id: 'run-detail',
          // System DETAIL-endpoint binding — the clicked row id is injected into
          // the `:runId` slot. recordKey omitted: the runs detail endpoint returns
          // the record at the top level.
          dataSource: {
            system: { endpoint: '/api/admin/automations/runs/:runId', param: 'runId' },
          },
          // READ-ONLY: a system-detail drawer has no records table to PATCH.
          canEdit: false,
          // recordFields describe the ENDPOINT envelope — NONE are `articles` fields,
          // which is exactly why app.tables validation must be skipped here.
          recordFields: [
            { name: 'automationName', type: 'single-line-text' },
            { name: 'status', type: 'single-line-text' },
            { name: 'durationMs', type: 'number' },
          ],
        },
      ],
    },
  ],
} as const

// Trigger one run so the runs endpoint (and its detail) has real data to drill into.
async function triggerRun(page: Page): Promise<void> {
  const created = await page.request.post('/api/tables/articles/records', { data: { views: 0 } })
  const body = (await created.json()) as { id?: string | number }
  if (body.id !== undefined) {
    await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
    await waitForSettledRuns(page.request, 'bump-views-on-update')
  }
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER: system detail-endpoint drawer (list → detail drill-down)', () => {
  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-001: a system-detail record-drawer fetches the detail endpoint (with the row id injected), never /api/tables/:t/records/:id',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a system-source runs grid with one triggered run
      await startServerWithSchema(runDrawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await triggerRun(page)

      // Record every records-API GET so we can prove it is NEVER hit for a system
      // detail drawer (the binding must not fall through to /api/tables/:t/records).
      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      // WHEN: the admin clicks a run row to open the detail drawer
      await page.goto('/runs')
      const detailRequest = page.waitForRequest((req) =>
        /\/api\/admin\/automations\/runs\/[^/?]+/.test(req.url())
      )
      await page.getByRole('row').filter({ hasText: 'bump-views-on-update' }).first().click()

      // THEN: the drawer fetched the run DETAIL endpoint (row id injected into :runId)
      await detailRequest
      // and never fell through to the DB-table records endpoint
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-002: the resolved run detail populates the drawer recordFields',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the system-source runs grid with one triggered run
      await startServerWithSchema(runDrawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await triggerRun(page)
      await page.goto('/runs')

      // WHEN: the admin opens the run-detail drawer
      await page.getByRole('row').filter({ hasText: 'bump-views-on-update' }).first().click()

      // THEN: the drawer renders the endpoint-shaped recordFields from the resolved run
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('bump-views-on-update')
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-003: a system-detail drawer is READ-ONLY (no save affordance, no PATCH issued)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with the system-detail drawer open
      await startServerWithSchema(runDrawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await triggerRun(page)
      await page.goto('/runs')

      // Record every PATCH so we can prove none is issued for a read-only drawer.
      const patchHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'PATCH') patchHits.push(req.url())
      })

      // WHEN: the admin opens the run-detail drawer
      await page.getByRole('row').filter({ hasText: 'bump-views-on-update' }).first().click()
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: there is no save affordance (no records table to PATCH) ...
      await expect(drawer.getByRole('button', { name: 'Enregistrer' })).toHaveCount(0)
      // ... and no PATCH was ever issued.
      expect(patchHits).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-004: app.tables cross-validation is skipped — recordFields that are NOT declared-table fields boot and render',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the drawer's recordFields (automationName/status/durationMs) are NOT
      // fields of any declared table. For a DB-table drawer this would fail
      // validation; for a system-detail drawer the field→table check is skipped.
      await startServerWithSchema(runDrawerApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await triggerRun(page)

      // WHEN: the runs page renders (boot already succeeded — startServerWithSchema
      // resolved, meaning AppSchema validation passed for the system-detail drawer)
      await page.goto('/runs')

      // THEN: the grid renders and no validation error is surfaced for the
      // endpoint-shaped recordFields.
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/not found in table|field .* not found/i)
    }
  )
})

// ============================================================================
// The drawer paints a declared option colour, as the grid does
// (ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-006).
// The grid half is ADMIN-DASHBOARD-TABLES-DATA-GRID-004; the platform rule is
// `specs/pages/data-components/data-table/option-colors.spec.ts` and, for an
// app page's drawer, APP-PAGES-RECORD-DRAWER-VALUE-001.
// ============================================================================

/** The hue `Won` declares, and the `rgb()` the browser computes for it. */
const WON_HEX = '#16A34A'
const WON_RGB = 'rgb(22, 163, 74)'

const optionColourDrawerApp = {
  name: 'admin-dashboard-record-drawer-option-colour-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'stage',
          type: 'single-select',
          options: [{ value: 'Won', color: WON_HEX }, { value: 'Lost' }],
        },
      ],
    },
  ],
} as const

/**
 * Every colour `root` and its descendants paint as a FILL — each element's
 * computed `background-color` and its `::before` dot's, transparent ones left
 * out — so the read holds for the filled chip and the outline-and-dot form.
 * The `<option>`s of a native select are left out: they are the choices on
 * offer, not the value the operator sees, and an unchosen green option must
 * neither satisfy the coloured read nor fail the uncoloured one.
 */
const paintedFills = (root: Locator): Promise<readonly string[]> =>
  root.evaluate((node) => {
    const unpainted = new Set(['rgba(0, 0, 0, 0)', 'transparent', ''])
    const painted = [node, ...Array.from(node.querySelectorAll('*'))].filter(
      (element) => element.tagName !== 'OPTION'
    )
    const fills = painted.flatMap((element) => [
      getComputedStyle(element).backgroundColor,
      getComputedStyle(element, '::before').backgroundColor,
    ])
    return [...new Set(fills.filter((fill) => !unpainted.has(fill)))]
  })

/**
 * Whether the option-colour dot in `root` is painted on top at its own centre.
 * The dot ignores the pointer, which hit-testing skips, so it is made hittable
 * for the measurement only — the answer is then the paint order alone.
 */
const hueDotOnTop = (root: Locator): Promise<boolean> =>
  root.locator('[data-option-dot]').evaluate((dot) => {
    const element = dot as HTMLElement
    const box = element.getBoundingClientRect()
    const before = element.style.pointerEvents
    element.style.pointerEvents = 'auto'
    const seen = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    element.style.pointerEvents = before
    return seen === element
  })

test.describe('US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER: the drawer paints a declared option colour', () => {
  test(
    'ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-006: the drawer shows a select value in the colour its option declares, as the grid row does, and an option declaring none uncoloured',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin, a won deal (a green option) and a lost one (no colour)
      await startServerWithSchema(optionColourDrawerApp, { adminBootstrap: ADMIN })
      await executeQuery([
        "INSERT INTO deals (title, stage) VALUES ('Harbour relaunch', 'Won')",
        "INSERT INTO deals (title, stage) VALUES ('Fleet renewal', 'Lost')",
      ])
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/deals')

      // WHEN: the admin opens the won deal
      await openRecordItem(page, 'Harbour relaunch')
      const drawer = recordSheetOf(page)
      await expect(drawer).toBeVisible()

      // THEN: its stage control holds Won (CONTROL: the drawer is on the right
      // record), and the field — the control and what is drawn beside it —
      // paints the declared green
      const stage = drawer.getByRole('combobox', { name: 'stage' })
      await expect(stage).toHaveText(/Won/)
      await expect(drawer.locator('input[name="stage"]')).toHaveValue('Won')
      const stageField = drawer.locator('label:has([data-name="stage"])')
      await expect.poll(() => paintedFills(stageField)).toContain(WON_RGB)

      // AND: the declared colour is drawn where the reader sees it, not hidden
      // behind the control
      expect(await hueDotOnTop(drawer)).toBe(true)

      // WHEN: the admin closes it and opens the lost deal
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()
      await openRecordItem(page, 'Fleet renewal')
      await expect(drawer).toBeVisible()

      // THEN: its stage holds Lost, and the drawer paints no green anywhere
      await expect(drawer.getByRole('combobox', { name: 'stage' })).toHaveText(/Lost/)
      await expect(drawer.locator('input[name="stage"]')).toHaveValue('Lost')
      expect(await paintedFills(drawer)).not.toContain(WON_RGB)
    }
  )
})
