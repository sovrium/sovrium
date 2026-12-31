/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for form actions
 *
 */

/**
 * A report-request page whose form runs an automation and then lands on the
 * reports page (APP-PAGES-FORM-078).
 */
const REPORT_REQUEST_APP = {
  name: 'form-actions-test-app',
  tables: [
    {
      name: 'report_requests',
      fields: [
        { name: 'report_type', type: 'single-line-text' },
        { name: 'date_range', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  automations: [
    {
      name: 'generate-report',
      trigger: { type: 'manual' },
      actions: [{ name: 'done', type: 'flow', operator: 'stop', props: { status: 'success' } }],
    },
  ],
  pages: [
    {
      name: 'report-request',
      path: '/reports/request',
      meta: { lang: 'en-US', title: 'Request a report' },
      components: [
        {
          type: 'form',
          props: { id: 'report-request-form' },
          dataSource: { table: 'report_requests' },
          action: {
            type: 'automation',
            name: 'generate-report',
            inputData: { report_type: '$form.report_type', date_range: '$form.date_range' },
            await: true,
            onSuccess: { navigate: '/reports' },
          },
        },
      ],
    },
    {
      name: 'reports',
      path: '/reports',
      meta: { lang: 'en-US', title: 'Reports' },
      components: [{ type: 'text', element: 'h1', content: 'Reports' }],
    },
  ],
} as const

/**
 * An order edit page whose form saves the order and lands on the orders page
 * (APP-PAGES-FORM-020, -023). A page form edits a record; adding one is a
 * `forms[]` entry placed with `formRef`.
 */
const ORDER_EDIT_APP = {
  name: 'form-actions-test-app',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'product', type: 'single-line-text', required: true },
        { name: 'quantity', type: 'number' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '6',
      name: 'edit-order',
      path: '/orders/:id/edit',
      components: [
        {
          type: 'form',
          dataSource: { table: 'orders', mode: 'single', param: 'id' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'orders',
            onSuccess: { navigate: '/orders' },
          },
          props: { label: 'Save order', variant: 'primary' },
        },
      ],
    },
  ],
} as const

const SEED_ORDER = "INSERT INTO orders (product, quantity) VALUES ('Widget', 1)"

/**
 * A notes app with two forms that run an automation and name no `inputData`:
 * one takes its fields from the notes table, the other is bound to no table
 * and declares its own controls (APP-PAGES-FORM-AUTOMATION-001, -002).
 */
const NOTE_FILING_APP = {
  name: 'note-filing',
  tables: [
    {
      name: 'notes',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'body', type: 'long-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  automations: [
    {
      name: 'file-note',
      trigger: { type: 'manual' },
      actions: [{ name: 'done', type: 'flow', operator: 'stop', props: { status: 'success' } }],
    },
    {
      name: 'request-callback',
      trigger: { type: 'manual' },
      actions: [{ name: 'done', type: 'flow', operator: 'stop', props: { status: 'success' } }],
    },
  ],
  pages: [
    {
      name: 'new-note',
      path: '/notes/new',
      meta: { lang: 'en-GB', title: 'File a note' },
      components: [
        {
          type: 'form',
          dataSource: { table: 'notes' },
          props: { label: 'File the note' },
          action: {
            type: 'automation',
            name: 'file-note',
            await: true,
            onSuccess: { toast: { message: 'Note filed', variant: 'success' } },
          },
          fields: [
            { field: 'title', label: 'Title' },
            { field: 'body', label: 'Body' },
          ],
        },
      ],
    },
    {
      name: 'callback',
      path: '/callback',
      meta: { lang: 'en-GB', title: 'Request a callback' },
      components: [
        {
          type: 'form',
          props: { label: 'Call me back' },
          action: {
            type: 'automation',
            name: 'request-callback',
            await: true,
          },
          fields: [
            { field: 'phone', control: 'text', label: 'Phone number' },
            { field: 'topic', control: 'textarea', label: 'What is it about?' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A shop's note board (APP-PAGES-FORM-AUTOMATION-003): the board lists the
 * notes, and its form adds one through an automation it waits for, then moves
 * on to the board, which it is already on, with a toast.
 */
const NOTE_BOARD_APP = {
  name: 'note-board',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'body', type: 'single-line-text', required: true }],
      permissions: { read: 'all' },
    },
  ],
  automations: [
    {
      name: 'add-note',
      trigger: {
        type: 'manual',
        label: 'Add a note',
        inputSchema: { body: { type: 'string' } },
      },
      actions: [
        {
          name: 'add',
          type: 'record',
          operator: 'create',
          props: { table: 'notes', data: { body: '{{trigger.input.body}}' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'board',
      path: '/',
      meta: { lang: 'en-GB', title: 'Note board' },
      components: [
        { type: 'text', element: 'h1', content: 'Notes' },
        {
          type: 'list',
          props: { 'aria-label': 'Notes' },
          dataSource: { table: 'notes' },
          listDisplay: { emptyMessage: 'No notes yet.' },
          children: [{ type: 'text', element: 'p', content: '$record.body' }],
        },
        {
          type: 'form',
          props: { 'aria-label': 'Add a note' },
          action: {
            type: 'automation',
            name: 'add-note',
            await: true,
            onSuccess: {
              navigate: '/',
              toast: { variant: 'success', message: 'Note added.' },
            },
            onError: { toast: { variant: 'error', message: 'The note was not added.' } },
          },
          fields: [{ field: 'body', control: 'text', label: 'Note', required: true }],
        },
      ],
    },
  ],
} as const

/**
 * A workshop's note desk (APP-PAGES-FORM-AUTOMATION-004 to -006): the same board, whose notes are
 * unique, so a note already on the board makes the run fail; its form renames its pending submit,
 * and asks for ten characters at least.
 */
const NOTE_DESK_APP = {
  name: 'note-desk',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'body', type: 'single-line-text', required: true, unique: true }],
      permissions: { read: 'all' },
    },
  ],
  automations: [
    {
      name: 'add-note',
      trigger: {
        type: 'manual',
        label: 'Add a note',
        inputSchema: { body: { type: 'string' } },
      },
      actions: [
        {
          name: 'add',
          type: 'record',
          operator: 'create',
          props: { table: 'notes', data: { body: '{{trigger.input.body}}' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'desk',
      path: '/',
      meta: { lang: 'en-GB', title: 'Note desk' },
      components: [
        { type: 'text', element: 'h1', content: 'Notes' },
        {
          type: 'list',
          props: { 'aria-label': 'Notes' },
          dataSource: { table: 'notes' },
          listDisplay: { emptyMessage: 'No notes yet.' },
          children: [{ type: 'text', element: 'p', content: '$record.body' }],
        },
        {
          type: 'form',
          props: { 'aria-label': 'Add a note' },
          action: {
            type: 'automation',
            name: 'add-note',
            await: true,
            pendingLabel: 'Adding…',
            onSuccess: { toast: { variant: 'success', message: 'Note added.' } },
            onError: { toast: { variant: 'error', message: 'The note was not added.' } },
          },
          fields: [
            { field: 'body', control: 'text', label: 'Note', required: true, minLength: 10 },
          ],
        },
      ],
    },
  ],
} as const

/** The answer of the note desk's automation form, as the form receives it. */
const NOTE_DESK_ANSWER = (response: { request(): { method(): string }; url(): string }) =>
  response.request().method() === 'POST' &&
  response.url().endsWith('/api/automations/add-note/form-action')

/**
 * Every script the page serves. Aborting them models a browser that has the
 * page but has not run its scripts yet — the window a slow connection opens
 * between the markup arriving and the form being taken over.
 */
const PAGE_SCRIPT_PATTERN = /\/assets\/.*\.js(\?|$)/

/**
 * Press where a button is drawn, as a person would — whether or not the page
 * considers it ready. A locator click would wait for the button to be enabled,
 * which is exactly the state under test.
 */
async function pressAt(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox()
  expect(box, 'the button is drawn on the page').not.toBeNull()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
}

/**
 * Give a submit the moment it needs to leave the page, if it is going to. A
 * mouse press or a key press does not wait for the navigation it starts, so an
 * address read straight after it would read the page BEFORE a leaking submit
 * lands — an absence that proves nothing.
 */
async function settleAfterSubmit(page: Page): Promise<void> {
  await page
    .waitForEvent('framenavigated', {
      predicate: (frame) => frame === page.mainFrame(),
      timeout: 2000,
    })
    .catch(() => undefined)
  await page.waitForLoadState('load')
}

/**
 * Every request, from now on, that could carry the form away from the page:
 * one whose URL names `needle` (a GET leak), and every non-GET request at all
 * (a native POST carries the values in its body, where no URL shows them).
 */
function outgoingSubmits(page: Page, needle: string): () => readonly string[] {
  const seen: string[] = []
  page.on('request', (request) => {
    if (request.url().includes(needle) || request.method() !== 'GET') {
      seen.push(`${request.method()} ${request.url()}`)
    }
  })
  return () => seen
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-005: form actions', () => {
  test(
    'APP-PAGES-FORM-020: action.type crud updates the record the page shows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form with action.type crud and operation update, and an order
      await startServerWithSchema(ORDER_EDIT_APP)
      await executeQuery(SEED_ORDER)

      // WHEN: user opens the order's edit form
      await page.goto('/orders/1/edit')

      // THEN: a form element is rendered with the order's values
      await expect(page.locator('form')).toBeVisible()
      await expect(page.getByLabel(/product/i)).toHaveValue('Widget')
      await expect(page.getByRole('spinbutton', { name: 'Quantity' })).toBeVisible()

      // WHEN: user changes the order and saves
      await page.getByLabel(/product/i).fill('Widget Pro')
      await page.getByRole('spinbutton', { name: 'Quantity' }).fill('42')
      await page.getByRole('button', { name: 'Save order' }).click()

      // THEN: the onSuccess navigation occurs (also serves as "wait for write")
      await expect(page).toHaveURL('/orders')

      // AND: the order is updated in place, not duplicated
      // Note: NUMERIC/DECIMAL columns are returned as strings by the PostgreSQL driver.
      const result = await executeQuery('SELECT * FROM orders')
      expect(result.rowCount).toBe(1)
      expect(result.rows[0].product).toBe('Widget Pro')
      expect(Number(result.rows[0].quantity)).toBe(42)
    }
  )

  test(
    'APP-PAGES-FORM-021: action.type automation triggers automation with form data as inputData',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a form with action.type: automation
      await startServerWithSchema({
        name: 'form-actions-test-app',
        tables: [
          {
            name: 'report-requests',
            fields: [
              { name: 'report_type', type: 'single-line-text' },
              { name: 'date_range', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'generate-report',
            trigger: { type: 'manual' },
            actions: [
              { name: 'done', type: 'flow', operator: 'stop', props: { status: 'success' } },
            ],
          },
        ],
        pages: [
          {
            id: '5',
            name: 'report-request',
            path: '/reports/request',
            components: [
              {
                type: 'form',
                dataSource: { table: 'report-requests' },
                action: {
                  type: 'automation',
                  name: 'generate-report',
                  inputData: { report_type: '$form.report_type', date_range: '$form.date_range' },
                  await: true,
                  onSuccess: {
                    toast: { message: 'Report started!', variant: 'success' },
                    navigate: '/reports',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: user fills in the form and submits
      await page.goto('/reports/request')
      await page.getByLabel(/report type/i).fill('monthly')
      await page.getByLabel(/date range/i).fill('2025-Q1')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the automation is triggered and onSuccess fires
      await expect(page.getByText('Report started!')).toBeVisible()
      await expect(page).toHaveURL('/reports')
    }
  )

  test(
    'APP-PAGES-FORM-023: submit button props.label and props.variant customizable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form with custom submit button label "Save order" and variant "primary"
      await startServerWithSchema(ORDER_EDIT_APP)
      await executeQuery(SEED_ORDER)

      // WHEN: user navigates to the form
      await page.goto('/orders/1/edit')

      // THEN: the submit button shows the custom label "Save order"
      const submitButton = page.getByRole('button', { name: 'Save order' })
      await expect(submitButton).toBeVisible()

      // THEN: the button does NOT have the default "Submit" or "Update" text
      await expect(page.getByRole('button', { name: /^(submit|update)$/i })).toBeHidden()

      // THEN: the button has the primary variant styling applied
      await expect(submitButton).toHaveAttribute('data-variant', 'primary')
    }
  )

  test(
    'APP-PAGES-FORM-078: a form that runs an automation, submitted before the page scripts have run, puts no value in the address and runs nothing, and runs the automation once they have',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the report-request page, opened by a browser that has the page
      // but has not run its scripts yet — a slow connection or a blocked asset.
      // The form only runs its automation through its script, so until then it
      // must refuse a submit rather than fall back to the browser's default: a
      // GET to the page's address carrying every field.
      await startServerWithSchema(REPORT_REQUEST_APP)
      const submits = outgoingSubmits(page, 'monthly')
      await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
      await page.goto('/reports/request')

      const reportType = page.locator('#report-request-form [name="report_type"]')
      const submit = page.locator('#report-request-form button[type="submit"]')
      await reportType.fill('monthly')
      await page.locator('#report-request-form [name="date_range"]').fill('2026-Q3')

      // WHEN: the reader presses the submit button
      await pressAt(page, submit)
      await settleAfterSubmit(page)

      // THEN: the address carries no field value
      expect(new URL(page.url()).search).toBe('')

      // WHEN: they press Enter in the report-type box instead
      await reportType.press('Enter')
      await settleAfterSubmit(page)

      // THEN: still nothing in the address, no request of any method carried
      // the form, and the automation never ran
      expect(new URL(page.url()).pathname).toBe('/reports/request')
      expect(new URL(page.url()).search).toBe('')
      expect(submits()).toEqual([])
      expect(await findAutomationRunsByName(executeQuery, 'generate-report')).toHaveLength(0)

      // AND: the form shows it cannot be sent yet: a POST form whose submit is
      // disabled
      await expect(page.getByRole('form', { name: 'Submit generate-report' })).toHaveAttribute(
        'method',
        /^post$/i
      )
      await expect(submit).toBeDisabled()

      // WHEN (control): the scripts arrive and the reader submits again
      await page.unroute(PAGE_SCRIPT_PATTERN)
      await page.goto('/reports/request')
      await waitForIslandReady(page, '[data-island="crud-form"]')
      await reportType.fill('monthly')
      await page.locator('#report-request-form [name="date_range"]').fill('2026-Q3')
      await submit.click()

      // THEN: the automation runs once with the form's values and the reader
      // lands on the reports page — the guard above is a wait, not a lock
      await expect(page).toHaveURL('/reports')
      const runs = await findAutomationRunsByName(executeQuery, 'generate-report')
      expect(runs).toHaveLength(1)
      expect(JSON.stringify(runs[0]?.triggerData)).toContain('monthly')
    }
  )

  // A form whose action runs an automation, and that names no `inputData` of its own, sends its
  // fields' values as the run's input, so the run reads them as `{{trigger.input.<field>}}`.
  // Without a `dataSource` the same form draws the fields it declares.

  test(
    'APP-PAGES-FORM-AUTOMATION-001: a form whose action runs an automation, naming no inputData, sends the values typed in its fields as the run input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a notes page whose form, bound to the notes table for its
      // fields, runs the "file-note" automation with no inputData of its own
      await startServerWithSchema(NOTE_FILING_APP)
      await page.goto('/notes/new')
      await waitForIslandReady(page, '[data-island="crud-form"]')

      // WHEN: the reader types a title and a body and submits
      await page.getByLabel('Title').fill('Supplier call')
      await page.getByLabel('Body').fill('Deliveries move to Thursday')
      const posted = page.waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          request.url().endsWith('/api/automations/file-note/form-action')
      )
      await page.getByRole('button', { name: 'File the note' }).click()

      // THEN: the request carries the typed values as the run input
      const body = (await posted).postDataJSON() as { inputData: Record<string, unknown> }
      expect(body.inputData).toEqual({
        title: 'Supplier call',
        body: 'Deliveries move to Thursday',
      })

      // AND: the run received them
      await expect(page.getByText('Note filed')).toBeVisible()
      const runs = await findAutomationRunsByName(executeQuery, 'file-note')
      expect(runs).toHaveLength(1)
      expect(JSON.stringify(runs[0]?.triggerData)).toContain('Deliveries move to Thursday')
    }
  )

  test(
    'APP-PAGES-FORM-AUTOMATION-002: a form whose action runs an automation and which is bound to no table draws the fields it declares, and sends what is typed in them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a callback page whose form is bound to no table, declares two
      // fields with their own controls, and runs the "request-callback" automation
      await startServerWithSchema(NOTE_FILING_APP)
      await page.goto('/callback')
      await waitForIslandReady(page, '[data-island="crud-form"]')

      // THEN: both declared fields are drawn, not only the submit button
      const phone = page.getByLabel('Phone number')
      const topic = page.getByLabel('What is it about?')
      await expect(phone).toBeVisible()
      await expect(topic).toBeVisible()

      // WHEN: the reader fills them and submits
      await phone.fill('+33 6 39 98 56 78')
      await topic.fill('Invoice 2026-114')
      const posted = page.waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          request.url().endsWith('/api/automations/request-callback/form-action')
      )
      await page.getByRole('button', { name: 'Call me back' }).click()

      // THEN: the run input holds what was typed
      const body = (await posted).postDataJSON() as { inputData: Record<string, unknown> }
      expect(body.inputData).toEqual({ phone: '+33 6 39 98 56 78', topic: 'Invoice 2026-114' })
      await expect
        .poll(async () => (await findAutomationRunsByName(executeQuery, 'request-callback')).length)
        .toBe(1)
    }
  )

  test(
    'APP-PAGES-FORM-AUTOMATION-003: a form whose action runs an automation it waits for gives its submit back once the run has completed, and follows its onSuccess navigate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the note board, whose form adds a note through an automation it
      // waits for, then moves on to the board with a toast
      await startServerWithSchema(NOTE_BOARD_APP)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="crud-form"]')
      await expect(page.getByText('No notes yet.')).toBeVisible()
      const note = page.getByLabel('Note', { exact: true })
      const submit = page.getByRole('button', { name: 'Submit' })

      // WHEN: a note is typed and submitted, and the run completes
      await note.fill('Restock the sanding discs')
      const answered = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().endsWith('/api/automations/add-note/form-action')
      )
      await submit.click()
      const answer = (await (await answered).json()) as { readonly status?: string }

      // THEN (control): the run completed and wrote the note, which the toast and the board show
      expect(answer.status).toBe('completed')
      await expect
        .poll(async () => (await executeQuery('SELECT body FROM notes')).rows)
        .toEqual([{ body: 'Restock the sanding discs' }])
      await expect(page.getByText('Note added.')).toBeVisible()
      await expect(page.getByRole('list', { name: 'Notes' })).toContainText(
        'Restock the sanding discs'
      )

      // AND: the move on to the board was followed: the board is drawn again,
      // its form empty, and the submit is given back
      await expect(page).toHaveURL(/\/$/)
      await expect(note).toHaveValue('')
      await expect(submit).toBeEnabled()
      await expect(submit).not.toHaveAttribute('data-pending', 'true')
      await expect(submit).not.toHaveAttribute('aria-disabled', 'true')
    }
  )

  test(
    'APP-PAGES-FORM-AUTOMATION-004: a form whose action runs an automation shows its onError toast, never its success toast, when the run ends failed, and gives its submit back with the typed value kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the note desk, whose board already holds the note "Restock the
      // sanding discs" — notes are unique, so adding it again fails the run
      await startServerWithSchema(NOTE_DESK_APP)
      await executeQuery("INSERT INTO notes (body) VALUES ('Restock the sanding discs')")
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="crud-form"]')
      const note = page.getByLabel('Note', { exact: true })
      const submit = page.getByRole('button', { name: 'Submit' })
      let documentLoads = 0
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) documentLoads += 1
      })

      // WHEN: the same note is typed and submitted
      await note.fill('Restock the sanding discs')
      const answered = page.waitForResponse(NOTE_DESK_ANSWER)
      await submit.click()
      const answer = await answered

      // THEN (control): the server answers 200, with a run that ended failed
      expect(answer.status()).toBe(200)
      expect(((await answer.json()) as { readonly status?: string }).status).toBe('failed')

      // THEN: the onError toast shows, and the success toast does not
      await expect(page.getByText('The note was not added.')).toBeVisible()
      await expect(page.getByText('Note added.')).toHaveCount(0)

      // AND: the submit is given back, the typed note is kept, and the page
      // stays as it is: no document was loaded
      await expect(submit).toBeEnabled()
      await expect(submit).not.toHaveAttribute('data-pending', 'true')
      await expect(note).toHaveValue('Restock the sanding discs')
      expect(documentLoads).toBe(0)

      // AND: the board still holds the one note
      expect((await executeQuery('SELECT body FROM notes')).rows).toEqual([
        { body: 'Restock the sanding discs' },
      ])
    }
  )

  test(
    'APP-PAGES-FORM-AUTOMATION-005: a form whose action runs an automation it waits for reads its pendingLabel until the run answers, and shows its success toast only after the answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the note desk, whose form waits for its run and renames its
      // pending submit "Adding…"; the run's answer is held on its way back
      await startServerWithSchema(NOTE_DESK_APP)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="crud-form"]')
      const { promise: held, resolve: release } = Promise.withResolvers<void>()
      await page.route('**/api/automations/add-note/form-action', async (route) => {
        const response = await route.fetch()
        await held
        await route.fulfill({ response })
      })

      // WHEN: a note is typed and submitted, and the answer has not arrived yet
      await page.getByLabel('Note', { exact: true }).fill('Oil the band saw on Friday')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the submit reads "Adding…" while the run is on its way
      await expect(page.getByRole('button', { name: 'Adding…' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Saving…' })).toHaveCount(0)

      // AND (control): the run itself has completed on the server
      await expect
        .poll(async () => (await executeQuery('SELECT body FROM notes')).rows)
        .toEqual([{ body: 'Oil the band saw on Friday' }])

      // AND: the form waits for the answer before its success toast
      await expect(page.getByText('Note added.')).toHaveCount(0)

      // WHEN: the answer arrives
      const answered = page.waitForResponse(NOTE_DESK_ANSWER)
      release()
      await answered

      // THEN: the success toast shows and the submit reads "Submit" again
      await expect(page.getByText('Note added.')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Submit' })).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-FORM-AUTOMATION-006: a form whose action runs an automation stops a value shorter than its field minLength in the browser, with the reason beside the field, and starts no run',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the note desk, whose Note asks for ten characters at least
      await startServerWithSchema(NOTE_DESK_APP)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="crud-form"]')
      const runs: string[] = []
      page.on('request', (request) => {
        if (request.url().endsWith('/api/automations/add-note/form-action'))
          runs.push(request.url())
      })
      const note = page.getByLabel('Note', { exact: true })

      // WHEN: five characters are typed and submitted
      await note.fill('short')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the field is marked invalid, its reason naming the field and the
      // minimum it missed, as an endpoint form announces it
      await expect(note).toHaveAttribute('aria-invalid', 'true')
      await expect(note).toHaveAccessibleDescription(/Note.*10/)

      // AND: no run was asked for, and nothing was stored
      expect(runs).toEqual([])
      expect((await executeQuery('SELECT body FROM notes')).rows).toEqual([])

      // WHEN (control): ten characters or more are typed and submitted
      const answered = page.waitForResponse(NOTE_DESK_ANSWER)
      await note.fill('Sharpen the chisels')
      await page.getByRole('button', { name: 'Submit' }).click()
      await answered

      // THEN: the run starts and the note is stored
      await expect
        .poll(async () => (await executeQuery('SELECT body FROM notes')).rows)
        .toEqual([{ body: 'Sharpen the chisels' }])
    }
  )

  test(
    'APP-PAGES-FORM-ACTIONS-REGRESSION: user can complete full form actions workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: consolidated configuration with custom button and CRUD update action
      await startServerWithSchema(ORDER_EDIT_APP)
      await executeQuery(SEED_ORDER)
      await page.goto('/orders/1/edit')

      await test.step('APP-PAGES-FORM-021: automation action triggers with form data', async () => {
        // The automation action runs on its own schema (APP-PAGES-FORM-078 below);
        // here the bound form renders its fields
        await expect(page.getByLabel(/product/i)).toBeVisible()
        await expect(page.getByRole('spinbutton', { name: 'Quantity' })).toBeVisible()
      })

      await test.step('APP-PAGES-FORM-023: submit button shows custom label and variant', async () => {
        const submitButton = page.getByRole('button', { name: 'Save order' })
        await expect(submitButton).toBeVisible()
        await expect(submitButton).toHaveAttribute('data-variant', 'primary')
      })

      await test.step('APP-PAGES-FORM-020: crud update writes the record back', async () => {
        await page.getByLabel(/product/i).fill('Widget Pro')
        await page.getByRole('spinbutton', { name: 'Quantity' }).fill('42')
        await page.getByRole('button', { name: 'Save order' }).click()
        await expect(page).toHaveURL('/orders')
        // Note: NUMERIC/DECIMAL columns are returned as strings by the PostgreSQL driver.
        const result = await executeQuery('SELECT * FROM orders')
        expect(result.rowCount).toBe(1)
        expect(Number(result.rows[0].quantity)).toBe(42)
      })

      await test.step('APP-PAGES-FORM-078: an automation form waits for the page scripts before it runs anything', async () => {
        // The orders table stays declared: the restart ADDS the report table
        // rather than replacing one table with another
        await startServerWithSchema({
          ...REPORT_REQUEST_APP,
          tables: [
            {
              name: 'orders',
              fields: [
                { name: 'product', type: 'single-line-text', required: true },
                { name: 'quantity', type: 'number' },
              ],
            },
            ...REPORT_REQUEST_APP.tables,
          ],
        })
        const submits = outgoingSubmits(page, 'monthly')
        await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
        await page.goto('/reports/request')
        const reportType = page.locator('#report-request-form [name="report_type"]')
        const submit = page.locator('#report-request-form button[type="submit"]')
        await reportType.fill('monthly')
        await pressAt(page, submit)
        await settleAfterSubmit(page)
        await reportType.press('Enter')
        await settleAfterSubmit(page)
        expect(new URL(page.url()).search).toBe('')
        expect(submits()).toEqual([])
        expect(await findAutomationRunsByName(executeQuery, 'generate-report')).toHaveLength(0)
        await expect(submit).toBeDisabled()

        await page.unroute(PAGE_SCRIPT_PATTERN)
        await page.goto('/reports/request')
        await waitForIslandReady(page, '[data-island="crud-form"]')
        await reportType.fill('monthly')
        await submit.click()
        await expect(page).toHaveURL('/reports')
        expect(await findAutomationRunsByName(executeQuery, 'generate-report')).toHaveLength(1)
      })

      await test.step('APP-PAGES-FORM-AUTOMATION-001 / APP-PAGES-FORM-AUTOMATION-002: an automation form naming no inputData sends what its fields hold, with or without a table', async () => {
        await startServerWithSchema(NOTE_FILING_APP, { freshDatabase: true })
        await page.goto('/notes/new')
        await waitForIslandReady(page, '[data-island="crud-form"]')
        await page.getByLabel('Title').fill('Supplier call')
        await page.getByLabel('Body').fill('Deliveries move to Thursday')
        const filed = page.waitForRequest((sent) =>
          sent.url().endsWith('/api/automations/file-note/form-action')
        )
        await page.getByRole('button', { name: 'File the note' }).click()
        expect(((await filed).postDataJSON() as { inputData: unknown }).inputData).toEqual({
          title: 'Supplier call',
          body: 'Deliveries move to Thursday',
        })
        await expect(page.getByText('Note filed')).toBeVisible()

        await page.goto('/callback')
        await waitForIslandReady(page, '[data-island="crud-form"]')
        await page.getByLabel('Phone number').fill('+33 6 39 98 56 78')
        await page.getByLabel('What is it about?').fill('Invoice 2026-114')
        const asked = page.waitForRequest((sent) =>
          sent.url().endsWith('/api/automations/request-callback/form-action')
        )
        await page.getByRole('button', { name: 'Call me back' }).click()
        expect(((await asked).postDataJSON() as { inputData: unknown }).inputData).toEqual({
          phone: '+33 6 39 98 56 78',
          topic: 'Invoice 2026-114',
        })
        await expect
          .poll(
            async () => (await findAutomationRunsByName(executeQuery, 'request-callback')).length
          )
          .toBe(1)
      })

      await test.step('APP-PAGES-FORM-AUTOMATION-003: an automation form it waits for gives its submit back once the run has completed, and follows its onSuccess navigate', async () => {
        await startServerWithSchema(NOTE_BOARD_APP, { freshDatabase: true })
        await page.goto('/')
        await waitForIslandReady(page, '[data-island="crud-form"]')
        await expect(page.getByText('No notes yet.')).toBeVisible()
        const note = page.getByLabel('Note', { exact: true })
        const submit = page.getByRole('button', { name: 'Submit' })
        await note.fill('Restock the sanding discs')
        const answered = page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            response.url().endsWith('/api/automations/add-note/form-action')
        )
        await submit.click()
        const answer = (await (await answered).json()) as { readonly status?: string }
        expect(answer.status).toBe('completed')
        await expect
          .poll(async () => (await executeQuery('SELECT body FROM notes')).rows)
          .toEqual([{ body: 'Restock the sanding discs' }])
        await expect(page.getByText('Note added.')).toBeVisible()
        await expect(page.getByRole('list', { name: 'Notes' })).toContainText(
          'Restock the sanding discs'
        )
        await expect(page).toHaveURL(/\/$/)
        await expect(note).toHaveValue('')
        await expect(submit).toBeEnabled()
        await expect(submit).not.toHaveAttribute('data-pending', 'true')
        await expect(submit).not.toHaveAttribute('aria-disabled', 'true')
      })

      await startServerWithSchema(NOTE_DESK_APP, { freshDatabase: true })
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="crud-form"]')
      const deskNote = page.getByLabel('Note', { exact: true })
      const deskSubmit = page.getByRole('button', { name: 'Submit' })

      await test.step('APP-PAGES-FORM-AUTOMATION-006: a value shorter than its field minLength is stopped in the browser, the reason beside the field, and starts no run', async () => {
        const runs: string[] = []
        const countRun = (request: { url(): string }) => {
          if (request.url().endsWith('/api/automations/add-note/form-action'))
            runs.push(request.url())
        }
        page.on('request', countRun)
        await deskNote.fill('short')
        await deskSubmit.click()
        await expect(deskNote).toHaveAttribute('aria-invalid', 'true')
        await expect(deskNote).toHaveAccessibleDescription(/Note.*10/)
        expect(runs).toEqual([])
        expect((await executeQuery('SELECT body FROM notes')).rows).toEqual([])
        page.off('request', countRun)
      })

      await test.step('APP-PAGES-FORM-AUTOMATION-005: an awaited run reads its pendingLabel until it answers, and its success toast follows the answer', async () => {
        const { promise: held, resolve: release } = Promise.withResolvers<void>()
        await page.route('**/api/automations/add-note/form-action', async (route) => {
          const response = await route.fetch()
          await held
          await route.fulfill({ response })
        })
        await deskNote.fill('Oil the band saw on Friday')
        await deskSubmit.click()
        await expect(page.getByRole('button', { name: 'Adding…' })).toBeVisible()
        await expect
          .poll(async () => (await executeQuery('SELECT body FROM notes')).rows)
          .toEqual([{ body: 'Oil the band saw on Friday' }])
        await expect(page.getByText('Note added.')).toHaveCount(0)
        const answered = page.waitForResponse(NOTE_DESK_ANSWER)
        release()
        await answered
        await expect(page.getByText('Note added.')).toBeVisible()
        await expect(deskSubmit).toBeEnabled()
        await page.unroute('**/api/automations/add-note/form-action')
      })

      await test.step('APP-PAGES-FORM-AUTOMATION-004: a run that ends failed shows the onError toast, gives the submit back and keeps the typed value', async () => {
        await deskNote.fill('Oil the band saw on Friday')
        const answered = page.waitForResponse(NOTE_DESK_ANSWER)
        await deskSubmit.click()
        const answer = await answered
        expect(((await answer.json()) as { readonly status?: string }).status).toBe('failed')
        await expect(page.getByText('The note was not added.')).toBeVisible()
        await expect(deskSubmit).toBeEnabled()
        await expect(deskSubmit).not.toHaveAttribute('data-pending', 'true')
        await expect(deskNote).toHaveValue('Oil the band saw on Friday')
        expect((await executeQuery('SELECT body FROM notes')).rows).toEqual([
          { body: 'Oil the band saw on Friday' },
        ])
      })
    }
  )
})
