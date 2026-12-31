/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a record sheet's per-record `visibleWhen`
 *
 * User Story: US-PAGES-OVERLAYS-RECORD-DRAWER-VISIBLE-WHEN
 * Source: src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts
 *         → RecordDrawerFieldSchema.visibleWhen, RecordDrawerActionSchema.visibleWhen
 *
 * A helpdesk's ticket sheet. An open ticket carries the resolution an agent drafted before closing
 * it, so "the resolution is not shown" can only pass because the condition hid a stored value —
 * never because the value was empty. Every absence is asserted after a positive control proves the
 * record has loaded into the sheet.
 */

const PRINTER = 'Printer jams on the second floor'
const PRINTER_FIX = 'Replaced the fuser unit'
const VPN = 'VPN drops every hour'
const VPN_FIX = 'Raised the keep-alive interval to 30 seconds'

const TICKETS_SEED = [
  `INSERT INTO tickets (id, subject, status, resolution, priority) VALUES (1, '${PRINTER}', 'open', '${PRINTER_FIX}', 'normal')`,
  `INSERT INTO tickets (id, subject, status, resolution, priority) VALUES (2, '${VPN}', 'closed', '${VPN_FIX}', 'normal')`,
]

const ticketsTable = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'subject', type: 'single-line-text' as const },
    { id: 2, name: 'status', type: 'single-line-text' as const },
    { id: 3, name: 'resolution', type: 'long-text' as const },
    { id: 4, name: 'priority', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const patchTicket = (fields: Record<string, string>) => ({
  type: 'fetch' as const,
  method: 'PATCH' as const,
  url: '/api/tables/tickets/records/$record.id',
  body: { fields },
})

/** The ticket sheet: read-only, the resolution and the close/reopen pair conditional. */
const helpdeskApp = (canEdit: boolean) => ({
  name: 'helpdesk',
  tables: [ticketsTable],
  pages: [
    {
      name: 'tickets',
      path: '/tickets',
      meta: { lang: 'en-GB', title: 'Tickets', description: 'Support tickets' },
      components: [
        {
          type: 'sheet',
          id: 'ticket',
          role: 'region' as const,
          props: { title: 'Ticket' },
          canEdit,
          dataSource: { table: 'tickets' },
          recordFields: [
            { name: 'subject', type: 'single-line-text' as const, label: 'Subject' },
            { name: 'status', type: 'single-line-text' as const, label: 'Status' },
            {
              name: 'resolution',
              type: 'long-text' as const,
              label: 'Resolution',
              visibleWhen: { field: 'status', eq: 'closed' },
            },
          ],
          actions: [
            {
              label: 'Close ticket',
              visibleWhen: { field: 'status', neq: 'closed' },
              action: patchTicket({ status: 'closed' }),
            },
            {
              label: 'Reopen',
              visibleWhen: { field: 'status', eq: 'closed' },
              action: patchTicket({ status: 'open' }),
            },
            { label: 'Mark urgent', action: patchTicket({ priority: 'urgent' }) },
          ],
        },
      ],
    },
  ],
})

/**
 * The same ticket sheet as a MODAL — the sheet's default `dialog` role — so
 * focus has a dialog to stay inside when the action that held it disappears.
 */
const helpdeskDialogApp = () => {
  const app = helpdeskApp(false)
  const { role: _region, ...sheet } = app.pages[0]!.components[0]!
  return { ...app, pages: [{ ...app.pages[0]!, components: [sheet] }] }
}

/**
 * `-007`: a contact form's inbox, read over the admin submissions endpoints,
 * whose sheet reads values nested in the detail envelope. The sheet names the
 * table the submission wrote into (`_admin.linkedRecord.table`), names its
 * sender only when it has one (`_admin.submitter`, absent for an anonymous
 * submission), and offers Open the lead only when it created one, leaving for
 * an address built from the nested id.
 */
const INBOX_ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Inbox Admin' }

const nestedInboxApp = {
  name: 'nested-inbox',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'email', type: 'single-line-text' as const },
        { id: 2, name: 'message', type: 'long-text' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'message' },
      ],
    },
  ],
  pages: [
    {
      name: 'inbox',
      path: '/inbox',
      meta: { lang: 'en-GB', title: 'Inbox', description: 'Contact form submissions' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Submissions' },
          dataSource: {
            system: {
              endpoint: '/api/admin/forms/contact/submissions',
              rowsKey: 'items',
              idKey: 'id',
            },
          },
          columns: [{ field: 'status', label: 'Status' }],
          onRowClick: { action: 'openSheet' as const, component: 'submission' },
        },
        {
          type: 'sheet',
          id: 'submission',
          role: 'region' as const,
          props: { title: 'Submission' },
          canEdit: false,
          dataSource: { system: { endpoint: '/api/admin/forms/contact/submissions/:id' } },
          recordFields: [
            { name: 'status', type: 'single-line-text' as const, label: 'Status' },
            {
              name: '_admin.linkedRecord.table',
              type: 'single-line-text' as const,
              label: 'Created in',
            },
            {
              name: '_admin.submitter',
              type: 'single-line-text' as const,
              label: 'Sent by',
              visibleWhen: { field: '_admin.submitter', isNotEmpty: true },
            },
          ],
          actions: [
            {
              label: 'Open the lead',
              visibleWhen: { field: '_admin.linkedRecord.id', isNotEmpty: true },
              action: {
                type: 'navigate' as const,
                path: '/leads?record=$record._admin.linkedRecord.id',
              },
            },
          ],
        },
      ],
    },
  ],
}

/**
 * Where focus sits relative to the open dialog: inside it, on the body, or
 * somewhere else on the page.
 */
const focusPlacement = (page: Page): Promise<'inside' | 'body' | 'outside'> =>
  page.evaluate(() => {
    const active = document.activeElement
    if (active === null || active === document.body) return 'body'
    const dialog = document.querySelector('[role="dialog"]')
    return dialog !== null && dialog.contains(active) ? 'inside' : 'outside'
  })

async function openTicket(page: Page, id: number, subject: string): Promise<Locator> {
  await page.goto(`/tickets?record=${id}`)
  const sheet = page.getByRole('region', { name: 'Ticket' })
  // Positive control: the record is in the sheet before anything is said absent.
  await expect(sheet).toContainText(subject)
  return sheet
}

async function readTicket(page: Page, id: number): Promise<Record<string, unknown>> {
  const response = await page.request.get(`/api/tables/tickets/records/${id}`)
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

/** The ticket sheet whose Escalate action shows on an urgent ticket, the priority an admin's to read. */
function escalationDeskApp() {
  const base = helpdeskApp(false)
  const sheet = base.pages[0]!.components[0]!
  return {
    ...base,
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        ...ticketsTable,
        permissions: {
          read: 'authenticated' as const,
          update: 'authenticated' as const,
          fields: [{ field: 'priority', read: ['admin'] }],
        },
      },
    ],
    pages: [
      {
        ...base.pages[0]!,
        components: [
          {
            ...sheet,
            actions: [
              ...sheet.actions,
              {
                label: 'Escalate',
                visibleWhen: { field: 'priority', eq: 'urgent' },
                action: patchTicket({ status: 'escalated' }),
              },
            ],
          },
        ],
      },
    ],
  }
}

/**
 * `-010`: the ticket sheet with two footer actions that write the table through
 * `crud`. An agent (member) may close a ticket, only an admin may delete one,
 * and a viewer may do neither. Open the knowledge base writes nothing.
 */
function ticketRightsApp() {
  const base = helpdeskApp(false)
  const sheet = base.pages[0]!.components[0]!
  return {
    ...base,
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        ...ticketsTable,
        permissions: {
          read: 'authenticated' as const,
          update: ['admin', 'member'],
          delete: ['admin'],
          // An entry here replaces a viewer's default, which shows her names and titles only.
          fields: [{ field: 'subject', read: 'authenticated' as const }],
        },
      },
    ],
    pages: [
      {
        ...base.pages[0]!,
        components: [
          {
            ...sheet,
            actions: [
              {
                label: 'Open the knowledge base',
                action: { type: 'navigate' as const, path: '/tickets' },
              },
              {
                label: 'Close this ticket',
                action: {
                  type: 'crud' as const,
                  operation: 'update' as const,
                  table: 'tickets',
                  data: { status: 'closed' },
                },
              },
              {
                label: 'Delete this ticket',
                variant: 'destructive' as const,
                action: {
                  type: 'crud' as const,
                  operation: 'delete' as const,
                  table: 'tickets',
                },
              },
            ],
          },
        ],
      },
    ],
  }
}

/**
 * `-009`: a QA team's triage sheet, whose three footer actions move a finding between `open`,
 * `fixed` and `ignored` with `crud` updates — `in` / `notIn` conditions included — beside the list
 * of fixed findings it was opened from. Each action changes the very field every condition reads,
 * so after each write exactly one set is right.
 */
const SAFARI_FINDING = 'Login button misaligned on Safari 18'

const triageApp = {
  name: 'qa-triage',
  tables: [
    {
      id: 1,
      name: 'findings',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['open', 'fixed', 'ignored'],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'findings',
      path: '/findings',
      meta: { lang: 'en-GB', title: 'Findings', description: 'QA findings' },
      components: [
        {
          type: 'table' as const,
          dataSource: {
            table: 'findings',
            filter: [{ field: 'status', operator: 'eq' as const, value: 'fixed' }],
          },
          columns: [{ field: 'summary', label: 'Summary' }],
          onRowClick: { action: 'openSheet' as const, component: 'finding' },
        },
        {
          type: 'sheet' as const,
          id: 'finding',
          role: 'region' as const,
          props: { title: 'Finding' },
          canEdit: false,
          dataSource: { table: 'findings' },
          recordFields: [
            { name: 'summary', type: 'single-line-text' as const, label: 'Summary' },
            { name: 'status', type: 'single-line-text' as const, label: 'Status' },
          ],
          actions: [
            {
              label: 'Mark as fixed',
              visibleWhen: { field: 'status', neq: 'fixed' },
              action: {
                type: 'crud' as const,
                operation: 'update' as const,
                table: 'findings',
                data: { status: 'fixed' },
              },
            },
            {
              label: 'Ignore',
              visibleWhen: { field: 'status', notIn: ['fixed', 'ignored'] },
              action: {
                type: 'crud' as const,
                operation: 'update' as const,
                table: 'findings',
                data: { status: 'ignored' },
              },
            },
            {
              label: 'Reopen',
              visibleWhen: { field: 'status', in: ['fixed', 'ignored'] },
              action: {
                type: 'crud' as const,
                operation: 'update' as const,
                table: 'findings',
                data: { status: 'open' },
              },
            },
          ],
        },
      ],
    },
  ],
}

/** The finding's stored status, through the records API. */
async function storedFindingStatus(page: Page): Promise<unknown> {
  const response = await page.request.get('/api/tables/findings/records/1')
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields['status']
}

/** Press a footer action of the sheet and wait for its write to be answered. */
async function pressSheetAction(page: Page, sheet: Locator, label: string): Promise<void> {
  const written = page.waitForResponse(
    (r) => r.url().includes('/api/tables/findings/records/1') && r.request().method() !== 'GET'
  )
  await sheet.getByRole('button', { name: label, exact: true }).click()
  expect((await written).ok()).toBe(true)
}

/** Press a footer action of the ticket sheet and wait for its write to be accepted. */
async function pressTicketAction(page: Page, sheet: Locator, label: string): Promise<void> {
  const written = page.waitForResponse(
    (r) => r.url().includes('/api/tables/tickets/records/1') && r.request().method() !== 'GET'
  )
  await sheet.getByRole('button', { name: label, exact: true }).click()
  expect((await written).ok()).toBe(true)
}

/** The sheet offers every action of `offered` (the positive control) and none of `absent`. */
async function expectOffered(sheet: Locator, offered: string[], absent: string[]): Promise<void> {
  for (const label of offered) {
    await expect(sheet.getByRole('button', { name: label, exact: true })).toBeVisible()
  }
  for (const label of absent) {
    await expect(sheet.getByRole('button', { name: label, exact: true })).toHaveCount(0)
  }
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-VISIBLE-WHEN: Record drawer visible when', () => {
  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-001: should draw a record field on a record that meets its condition and leave it out of the sheet of one that does not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an open ticket whose drafted resolution is stored, and a closed one
      await startServerWithSchema(helpdeskApp(false))
      for (const statement of TICKETS_SEED) await executeQuery(statement)

      // WHEN: the reader opens the closed ticket
      const closed = await openTicket(page, 2, VPN)

      // THEN: its resolution is drawn, under its label
      await expect(closed.getByText('Resolution', { exact: true })).toBeVisible()
      await expect(closed).toContainText(VPN_FIX)

      // WHEN: the reader opens the open ticket
      const open = await openTicket(page, 1, PRINTER)

      // THEN: neither the label nor the stored resolution is in the sheet
      await expect(open.getByText('Resolution', { exact: true })).toHaveCount(0)
      await expect(open).not.toContainText(PRINTER_FIX)
      // AND: the unconditional fields are still drawn
      await expect(open.getByText('Status', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-002: should draw a footer action on a record that meets its condition and leave it out on one that does not, keeping an unconditional action on both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an open and a closed ticket
      await startServerWithSchema(helpdeskApp(false))
      for (const statement of TICKETS_SEED) await executeQuery(statement)

      // WHEN: the reader opens the open ticket
      const open = await openTicket(page, 1, PRINTER)

      // THEN: Close ticket is offered and Reopen is not
      await expect(open.getByRole('button', { name: 'Close ticket' })).toBeVisible()
      await expect(open.getByRole('button', { name: 'Reopen' })).toHaveCount(0)
      await expect(open.getByRole('button', { name: 'Mark urgent' })).toBeVisible()

      // WHEN: the reader opens the closed ticket
      const closed = await openTicket(page, 2, VPN)

      // THEN: Reopen is offered and Close ticket is not
      await expect(closed.getByRole('button', { name: 'Reopen' })).toBeVisible()
      await expect(closed.getByRole('button', { name: 'Close ticket' })).toHaveCount(0)
      await expect(closed.getByRole('button', { name: 'Mark urgent' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-003: should make the sheet follow the record when a footer action changes it while the sheet stays open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the open ticket in its sheet, offering Close ticket and no resolution
      await startServerWithSchema(helpdeskApp(false))
      for (const statement of TICKETS_SEED) await executeQuery(statement)
      const sheet = await openTicket(page, 1, PRINTER)
      await expect(sheet.getByRole('button', { name: 'Close ticket' })).toBeVisible()
      await expect(sheet).not.toContainText(PRINTER_FIX)

      // WHEN: the agent closes the ticket from the sheet
      const patched = page.waitForResponse(
        (r) => r.url().endsWith('/api/tables/tickets/records/1') && r.request().method() === 'PATCH'
      )
      await sheet.getByRole('button', { name: 'Close ticket' }).click()
      expect((await patched).ok()).toBe(true)

      // THEN: the same open sheet now shows the resolution and offers Reopen
      await expect(sheet).toBeVisible()
      await expect(sheet).toContainText(PRINTER_FIX)
      await expect(sheet.getByRole('button', { name: 'Reopen' })).toBeVisible()
      await expect(sheet.getByRole('button', { name: 'Close ticket' })).toHaveCount(0)

      // AND: the ticket is closed in the table
      expect((await readTicket(page, 1))['status']).toBe('closed')
    }
  )

  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-004: should leave a hidden field’s stored value unchanged when the sheet is saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the editable sheet on the open ticket, its drafted resolution hidden
      await startServerWithSchema(helpdeskApp(true))
      for (const statement of TICKETS_SEED) await executeQuery(statement)
      await page.goto('/tickets?record=1')
      const sheet = page.getByRole('region', { name: 'Ticket' })
      const subject = sheet.getByRole('textbox', { name: 'Subject' })
      await expect(subject).toHaveValue(PRINTER)
      await expect(sheet.getByRole('textbox', { name: 'Resolution' })).toHaveCount(0)

      // WHEN: the agent corrects the subject and saves
      await subject.fill('Printer jams on the third floor')
      await sheet.getByRole('button', { name: 'Save' }).click()
      await expect(sheet).toBeHidden()

      // THEN: the subject changed and the hidden resolution kept its value
      const saved = await readTicket(page, 1)
      expect(saved['subject']).toBe('Printer jams on the third floor')
      expect(saved['resolution']).toBe(PRINTER_FIX)
    }
  )

  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-005: should refuse at boot a visibleWhen naming a field the sheet’s table does not have',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the sheet with `state` written for `status`, once on a field and once on an action
      const app = helpdeskApp(false)
      const sheet = app.pages[0]!.components[0]!
      const onField = {
        ...app,
        pages: [
          {
            ...app.pages[0]!,
            components: [
              {
                ...sheet,
                recordFields: [
                  ...sheet.recordFields.slice(0, 2),
                  { ...sheet.recordFields[2]!, visibleWhen: { field: 'state', eq: 'closed' } },
                ],
              },
            ],
          },
        ],
      }
      const onAction = {
        ...app,
        pages: [
          {
            ...app.pages[0]!,
            components: [
              {
                ...sheet,
                actions: [
                  { ...sheet.actions[0]!, visibleWhen: { field: 'state', neq: 'closed' } },
                  ...sheet.actions.slice(1),
                ],
              },
            ],
          },
        ],
      }

      // WHEN: each app boots
      // THEN: each is refused, naming the condition, the field and the table
      await expect(startServerWithSchema(onField)).rejects.toThrow(
        /recordFields\[2\]\.visibleWhen\.field: field 'state' not found in table 'tickets'/
      )
      await expect(startServerWithSchema(onAction)).rejects.toThrow(
        /actions\[0\]\.visibleWhen\.field: field 'state' not found in table 'tickets'/
      )
    }
  )

  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-006: should keep focus inside the sheet when the footer action that was pressed hides itself by its own write',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the open ticket in its modal sheet, offering Close ticket — an
      // action visible only while the ticket is not closed
      await startServerWithSchema(helpdeskDialogApp())
      for (const statement of TICKETS_SEED) await executeQuery(statement)
      await page.goto('/tickets?record=1')
      const sheet = page.getByRole('dialog', { name: 'Ticket' })
      await expect(sheet).toContainText(PRINTER)
      const closeTicket = sheet.getByRole('button', { name: 'Close ticket' })
      await expect(closeTicket).toBeVisible()

      // WHEN: the agent presses Close ticket — its own write turns its
      // condition false, so the control holding focus leaves the sheet
      const patched = page.waitForResponse(
        (r) => r.url().endsWith('/api/tables/tickets/records/1') && r.request().method() === 'PATCH'
      )
      await closeTicket.click()
      expect((await patched).ok()).toBe(true)
      await expect(sheet.getByRole('button', { name: 'Reopen' })).toBeVisible()
      await expect(closeTicket).toHaveCount(0)

      // THEN: the sheet is still open and focus stayed inside it — on the
      // sheet itself (its heading or Close) — never dropped to the body,
      // where a keyboard or screen-reader user would lose their place
      await expect(sheet).toBeVisible()
      await expect.poll(() => focusPlacement(page)).toBe('inside')
    }
  )

  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-007: should read a nested value into a system-bound sheet, judge a condition on a nested value, and leave through a footer navigate action whose address is built from a nested value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the nested inbox with two submissions — one anonymous, one sent
      // by the signed-in admin — each having written a lead
      await startServerWithSchema(nestedInboxApp, { adminBootstrap: INBOX_ADMIN })
      const anonymous = await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'noor.haddad@example.com', message: 'Do you ship to Lebanon?' },
      })
      expect(anonymous.ok()).toBe(true)
      await signIn({ email: INBOX_ADMIN.email, password: INBOX_ADMIN.password })
      const signed = await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'ines.garnier@example.com', message: 'Do you offer a non-profit rate?' },
      })
      expect(signed.ok()).toBe(true)
      const listed = (await (
        await page.request.get('/api/admin/forms/contact/submissions')
      ).json()) as {
        readonly items: ReadonlyArray<{
          readonly id: string
          readonly _admin: {
            readonly submitter?: string
            readonly linkedRecord?: { readonly id: string } | null
          }
        }>
      }
      const fromAdmin = listed.items.find((item) => item._admin.submitter === INBOX_ADMIN.name)!
      const fromNobody = listed.items.find((item) => item._admin.submitter === undefined)!
      // Control: the envelope really nests what the sheet reads
      expect(fromAdmin._admin.linkedRecord?.id).toBeTruthy()
      expect(fromNobody._admin.linkedRecord?.id).toBeTruthy()

      // WHEN: the admin opens the submission they sent
      await page.goto('/inbox')
      const grid = page.getByRole('table', { name: 'Submissions' })
      await grid.locator(`tbody tr[data-row-id="${fromAdmin.id}"]`).click()
      const sheet = page.getByRole('region', { name: 'Submission' })
      await expect(sheet.getByText('Status', { exact: true })).toBeVisible()

      // THEN: the sheet reads the nested table name and the nested sender
      await expect(sheet.locator('[data-field="_admin.linkedRecord.table"]')).toHaveText('leads')
      await expect(sheet.getByText('Sent by', { exact: true })).toBeVisible()
      await expect(sheet).toContainText(INBOX_ADMIN.name)

      // WHEN: the admin opens the anonymous submission instead
      await page.goto('/inbox')
      await grid.locator(`tbody tr[data-row-id="${fromNobody.id}"]`).click()
      await expect(sheet.locator('[data-field="_admin.linkedRecord.table"]')).toHaveText('leads')

      // THEN: with no sender, the condition on the nested value hides Sent by
      await expect(sheet.getByText('Sent by', { exact: true })).toHaveCount(0)

      // WHEN: the admin presses Open the lead, which a created lead makes visible
      await sheet.getByRole('button', { name: 'Open the lead', exact: true }).click()

      // THEN: the page leaves for the address built from the nested lead id
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === '/leads' &&
          url.searchParams.get('record') === fromNobody._admin.linkedRecord!.id
      )
    }
  )

  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-REGRESSION: a support agent closes an open ticket from its sheet and the sheet turns to the closed ticket’s resolution and Reopen',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      page,
      signIn,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-005: a mistyped field is refused at boot', async () => {
        const app = helpdeskApp(false)
        const sheet = app.pages[0]!.components[0]!
        await expect(
          startServerWithSchema({
            ...app,
            pages: [
              {
                ...app.pages[0]!,
                components: [
                  {
                    ...sheet,
                    actions: [
                      { ...sheet.actions[0]!, visibleWhen: { field: 'state', neq: 'closed' } },
                    ],
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/visibleWhen\.field: field 'state' not found in table 'tickets'/)
      })

      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-001: the closed ticket shows its resolution', async () => {
        await startServerWithSchema(helpdeskApp(false))
        for (const statement of TICKETS_SEED) await executeQuery(statement)
        const closed = await openTicket(page, 2, VPN)
        await expect(closed).toContainText(VPN_FIX)
      })

      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-002: the open ticket offers Close ticket, not Reopen, and hides its draft', async () => {
        const open = await openTicket(page, 1, PRINTER)
        await expect(open.getByRole('button', { name: 'Close ticket' })).toBeVisible()
        await expect(open.getByRole('button', { name: 'Reopen' })).toHaveCount(0)
        await expect(open).not.toContainText(PRINTER_FIX)
      })

      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-003: closing it turns the open sheet', async () => {
        const sheet = page.getByRole('region', { name: 'Ticket' })
        await sheet.getByRole('button', { name: 'Close ticket' }).click()
        await expect(sheet.getByRole('button', { name: 'Reopen' })).toBeVisible()
        await expect(sheet).toContainText(PRINTER_FIX)
      })

      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-006: an action that hides itself leaves focus inside the modal sheet', async () => {
        await startServerWithSchema(helpdeskDialogApp())
        await executeQuery(
          `INSERT INTO tickets (id, subject, status, resolution, priority) VALUES (4, 'Projector has no signal', 'open', 'Reseated the HDMI cable', 'normal')`
        )
        await page.goto('/tickets?record=4')
        const sheet = page.getByRole('dialog', { name: 'Ticket' })
        await expect(sheet).toContainText('Projector has no signal')
        await sheet.getByRole('button', { name: 'Close ticket' }).click()
        await expect(sheet.getByRole('button', { name: 'Reopen' })).toBeVisible()
        await expect(sheet.getByRole('button', { name: 'Close ticket' })).toHaveCount(0)
        await expect.poll(() => focusPlacement(page)).toBe('inside')
      })

      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-004: saving with a hidden field keeps its value', async () => {
        await startServerWithSchema(helpdeskApp(true))
        await executeQuery(
          `INSERT INTO tickets (id, subject, status, resolution, priority) VALUES (3, 'Badge reader offline', 'open', 'Swapped the reader', 'normal')`
        )
        await page.goto('/tickets?record=3')
        const sheet = page.getByRole('region', { name: 'Ticket' })
        await sheet
          .getByRole('textbox', { name: 'Subject' })
          .fill('Badge reader offline at reception')
        await sheet.getByRole('button', { name: 'Save' }).click()
        await expect(sheet).toBeHidden()
        expect((await readTicket(page, 3))['resolution']).toBe('Swapped the reader')
      })

      // Its own boot: a system-bound sheet over the admin submissions reads.
      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-007: a system-bound sheet reads a nested value, judges a nested condition and leaves for an address built from one', async () => {
        await startServerWithSchema(nestedInboxApp, {
          adminBootstrap: INBOX_ADMIN,
          freshDatabase: true,
        })
        await page.request.post('/api/forms/contact/submissions', {
          data: { email: 'noor.haddad@example.com', message: 'Do you ship to Lebanon?' },
        })
        await signIn({ email: INBOX_ADMIN.email, password: INBOX_ADMIN.password })
        const listed = (await (
          await page.request.get('/api/admin/forms/contact/submissions')
        ).json()) as {
          readonly items: ReadonlyArray<{
            readonly id: string
            readonly _admin: { readonly linkedRecord?: { readonly id: string } | null }
          }>
        }
        const only = listed.items[0]!
        await page.goto('/inbox')
        await page
          .getByRole('table', { name: 'Submissions' })
          .locator(`tbody tr[data-row-id="${only.id}"]`)
          .click()
        const sheet = page.getByRole('region', { name: 'Submission' })
        await expect(sheet.locator('[data-field="_admin.linkedRecord.table"]')).toHaveText('leads')
        await expect(sheet.getByText('Sent by', { exact: true })).toHaveCount(0)
        await sheet.getByRole('button', { name: 'Open the lead', exact: true }).click()
        await expect(page).toHaveURL(
          (url) =>
            url.pathname === '/leads' &&
            url.searchParams.get('record') === only._admin.linkedRecord!.id
        )
      })

      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-008: an action whose visibleWhen reads a field the reader may not read is not offered to her, and she is never sent the field', async () => {
        await startServerWithSchema(escalationDeskApp(), { freshDatabase: true })
        await executeQuery([
          `INSERT INTO tickets (id, subject, status, resolution, priority) VALUES (1, '${PRINTER}', 'open', '${PRINTER_FIX}', 'urgent')`,
          `INSERT INTO tickets (id, subject, status, resolution, priority) VALUES (2, '${VPN}', 'open', '${VPN_FIX}', 'normal')`,
        ])
        await createAuthenticatedViewer({ email: 'sam@helpdesk.example' })
        const urgent = await openTicket(page, 1, PRINTER)
        await expect(urgent.getByRole('button', { name: 'Close ticket' })).toBeVisible()
        await expect(urgent.getByRole('button', { name: 'Escalate' })).toHaveCount(0)
        expect(await page.content()).not.toMatch(
          /(["']|&quot;)priority\1\s*:\s*(["']|&quot;)urgent/
        )
        expect(await readTicket(page, 1)).not.toHaveProperty('priority')
        await createAuthenticatedAdmin({ email: 'lea@helpdesk.example' })
        await expect(
          (await openTicket(page, 1, PRINTER)).getByRole('button', { name: 'Escalate' })
        ).toBeVisible()
        await expect(
          (await openTicket(page, 2, VPN)).getByRole('button', { name: 'Escalate' })
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-009: successive footer actions each leave the sheet offering what holds on the record they wrote', async () => {
        await startServerWithSchema(triageApp, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO findings (id, summary, status) VALUES (1, '${SAFARI_FINDING}', 'fixed')`
        )
        await page.goto('/findings')
        await page.getByRole('row', { name: new RegExp(SAFARI_FINDING) }).click()
        const sheet = page.getByRole('region', { name: 'Finding' })
        await expectOffered(sheet, ['Reopen'], ['Mark as fixed', 'Ignore'])
        await pressSheetAction(page, sheet, 'Reopen')
        await expectOffered(sheet, ['Mark as fixed', 'Ignore'], ['Reopen'])
        await pressSheetAction(page, sheet, 'Ignore')
        expect(await storedFindingStatus(page)).toBe('ignored')
        await expectOffered(sheet, ['Reopen', 'Mark as fixed'], ['Ignore'])
      })

      await test.step('APP-PAGES-DRAWER-VISIBLE-WHEN-010: a crud delete or update footer action is offered only to a reader the table lets delete or update', async () => {
        await startServerWithSchema(ticketRightsApp(), { freshDatabase: true })
        await executeQuery(TICKETS_SEED[0]!)
        const [other, update, remove] = [
          'Open the knowledge base',
          'Close this ticket',
          'Delete this ticket',
        ]
        await createAuthenticatedAdmin({ email: 'lea@helpdesk.example' })
        await expectOffered(await openTicket(page, 1, PRINTER), [other, update, remove], [])
        await createAuthenticatedMember({ email: 'noe@helpdesk.example' })
        await expectOffered(await openTicket(page, 1, PRINTER), [other, update], [remove])
        await createAuthenticatedViewer({ email: 'sam@helpdesk.example' })
        await expectOffered(await openTicket(page, 1, PRINTER), [other], [update, remove])
      })
    }
  )

  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-008: a footer action whose visibleWhen reads a field the reader may not read is not offered to her, on any record, and she is never sent the field; a reader of the field is offered it where it holds',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      page,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the ticket sheet, whose Escalate action shows on an urgent ticket,
      // where the priority is an admin's to read; one urgent ticket and one normal
      await startServerWithSchema(escalationDeskApp())
      await executeQuery(
        `INSERT INTO tickets (id, subject, status, resolution, priority) VALUES (1, '${PRINTER}', 'open', '${PRINTER_FIX}', 'urgent')`
      )
      await executeQuery(
        `INSERT INTO tickets (id, subject, status, resolution, priority) VALUES (2, '${VPN}', 'open', '${VPN_FIX}', 'normal')`
      )

      // WHEN: a viewer, who may not read the priority, opens the urgent ticket
      await createAuthenticatedViewer({ email: 'sam@helpdesk.example' })
      const urgent = await openTicket(page, 1, PRINTER)

      // THEN: the action she may use is there, Escalate is not offered, and
      // the priority is in neither the page nor the record read
      await expect(urgent.getByRole('button', { name: 'Close ticket' })).toBeVisible()
      await expect(urgent.getByRole('button', { name: 'Escalate' })).toHaveCount(0)
      expect(await page.content()).not.toMatch(/(["']|&quot;)priority\1\s*:\s*(["']|&quot;)urgent/)
      expect(await readTicket(page, 1)).not.toHaveProperty('priority')

      // WHEN: she opens the normal ticket
      const normal = await openTicket(page, 2, VPN)

      // THEN: Escalate is not offered there either, so its absence tells her nothing
      await expect(normal.getByRole('button', { name: 'Close ticket' })).toBeVisible()
      await expect(normal.getByRole('button', { name: 'Escalate' })).toHaveCount(0)

      // WHEN: an admin, who reads the priority, opens both tickets
      await createAuthenticatedAdmin({ email: 'lea@helpdesk.example' })
      const urgentForAdmin = await openTicket(page, 1, PRINTER)

      // THEN: she is offered Escalate on the urgent ticket and not on the normal one
      await expect(urgentForAdmin.getByRole('button', { name: 'Escalate' })).toBeVisible()
      const normalForAdmin = await openTicket(page, 2, VPN)
      await expect(normalForAdmin.getByRole('button', { name: 'Close ticket' })).toBeVisible()
      await expect(normalForAdmin.getByRole('button', { name: 'Escalate' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-009: should offer, after each of several footer actions that change the field a condition reads, exactly the actions that hold on the record as that write left it, without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a fixed finding, opened in its sheet from the list of fixed findings
      await startServerWithSchema(triageApp)
      await executeQuery(
        `INSERT INTO findings (id, summary, status) VALUES (1, '${SAFARI_FINDING}', 'fixed')`
      )
      await page.goto('/findings')
      await page.getByRole('row', { name: new RegExp(SAFARI_FINDING) }).click()
      const sheet = page.getByRole('region', { name: 'Finding' })
      await expect(sheet).toContainText(SAFARI_FINDING)
      const documents = { loads: 0 }
      page.on('load', () => {
        documents.loads += 1
      })

      // THEN: a fixed finding offers Reopen only
      await expectOffered(sheet, ['Reopen'], ['Mark as fixed', 'Ignore'])

      // WHEN: the tester reopens it from the sheet (the first write)
      await pressSheetAction(page, sheet, 'Reopen')

      // THEN: the open finding offers Mark as fixed and Ignore, not Reopen
      expect(await storedFindingStatus(page)).toBe('open')
      await expectOffered(sheet, ['Mark as fixed', 'Ignore'], ['Reopen'])

      // WHEN: she ignores it from the same sheet (the second write)
      await pressSheetAction(page, sheet, 'Ignore')

      // THEN: the ignored finding offers Reopen and Mark as fixed (it is not
      // fixed), and no longer Ignore — the conditions are read against the
      // record the second write left, not the one the first did
      expect(await storedFindingStatus(page)).toBe('ignored')
      await expect(sheet).toContainText('ignored')
      await expectOffered(sheet, ['Reopen', 'Mark as fixed'], ['Ignore'])

      // WHEN: she reopens it once more (the third write)
      await pressSheetAction(page, sheet, 'Reopen')

      // THEN: the sheet follows again, and no document was loaded along the way
      expect(await storedFindingStatus(page)).toBe('open')
      await expectOffered(sheet, ['Mark as fixed', 'Ignore'], ['Reopen'])
      expect(documents.loads, 'a document was loaded between the writes').toBe(0)
    }
  )

  // A page button that deletes or updates a record leaves the page of a reader the table refuses,
  // and the sheet's own More actions leaves out its Delete. The same action declared at the foot of
  // the sheet follows the same rule.
  test(
    'APP-PAGES-DRAWER-VISIBLE-WHEN-010: should offer a crud delete or a crud update footer action only to a reader the table lets delete or update, and keep it for one it admits',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      page,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: an open ticket, on a table a member may update and only an admin may delete from
      await startServerWithSchema(ticketRightsApp())
      await executeQuery(TICKETS_SEED[0]!)

      // WHEN: an admin opens the ticket
      await createAuthenticatedAdmin({ email: 'lea@helpdesk.example' })
      const forAdmin = await openTicket(page, 1, PRINTER)

      // THEN (control): she is offered both actions beside the one that writes nothing
      await expectOffered(
        forAdmin,
        ['Open the knowledge base', 'Close this ticket', 'Delete this ticket'],
        []
      )

      // WHEN: a member, who may update and not delete, opens it
      await createAuthenticatedMember({ email: 'noe@helpdesk.example' })
      const forMember = await openTicket(page, 1, PRINTER)

      // THEN: she is offered the update and not the delete
      await expectOffered(
        forMember,
        ['Open the knowledge base', 'Close this ticket'],
        ['Delete this ticket']
      )

      // AND: the update she is offered is one the table accepts from her
      await pressTicketAction(page, forMember, 'Close this ticket')
      expect((await readTicket(page, 1))['status']).toBe('closed')

      // WHEN: a viewer, who may do neither, opens it
      await createAuthenticatedViewer({ email: 'sam@helpdesk.example' })
      const forViewer = await openTicket(page, 1, PRINTER)

      // THEN: she is offered neither, and still the action that writes nothing
      await expectOffered(
        forViewer,
        ['Open the knowledge base'],
        ['Close this ticket', 'Delete this ticket']
      )
    }
  )
})
