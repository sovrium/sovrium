/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  countDocumentLoads,
  expectWriteSent,
  holdWrite,
  isRecordsRead,
  MUTATION_ID_HEADER,
  PENDING,
  recordRequests,
  silenceLiveConnection,
  TOAST,
} from './_write-refresh'
import type { HeldRequests } from '@/specs/fixtures/in-flight'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page, Request, Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the write-refresh contract in the browser, row lists: an edit
 * or a delete made in one element changes every element showing that record
 * before the server answers; a create shows at once only where it was started.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/write-refresh/row-lists.md
 *   → US-PAGES-DATA-LOADING-WRITE-REFRESH-ROW-LISTS
 * Decision: DEC-1667 and its amendment 2 (and the receipt of DEC-1665)
 *
 * ROWS-010 to -016 are points 1, 2 and 4 of
 * DEC-1667 amendment 2. An edit shows in every list holding the record from the values sent, then
 * the answer decides a computed field, a list's filter and order and the reader's row rule; the
 * record drawer follows a write made beside it, and the grid a write made in the drawer (ROWS-015).
 * ROWS-016, the write runtime fetched ahead of the first write, is not implemented (`test.fixme`).
 *
 * Every "before the answer" assertion is made while the write is HELD at a gate
 * (`holdWrite`), never against a clock: see `_write-refresh.ts`.
 *
 * ROWS-018 to -021 are a calendar drop, a timeline resize, a gallery toggle and a spreadsheet
 * batch. Each boots the signed-in workshop with the page's live connection held silent, so only the
 * write's own answer can bring the change to the other element reading the table. Each write goes
 * through the page's write runtime, so its answer refreshes the other element.
 *
 * ROWS-022 to -025 (DEC-1761 amendment A3): a column's badge is the server's count, so the reader's
 * own write must move it as it moves the card: her own delete and her own move change the badges
 * before the answer; her own create and her own edit taking a card off a filtered board are guards,
 * counted after the answer.
 *
 * Boots: the order desk alone, for every criterion and for the regression;
 * ROWS-013 boots the job board, whose jobs each worker reads only when they
 * are hers (a row rule needs a signed-in reader), as a reboot step of the
 * regression. ROWS-018 to -021 boot the workshop, signed in; the regression
 * reboots onto it once, after the job board, for their four steps.
 */

// ─── The order desk ─────────────────────────────────────────────────────────

/** A day of the current month, as the date field stores it, so the calendar opens on it. */
const dayOfThisMonth = (day: number): string => {
  const now = new Date()
  const month = String(now.getUTCMonth() + 1).padStart(2, '0')
  return `${String(now.getUTCFullYear())}-${month}-${String(day).padStart(2, '0')}`
}

const ordersTable = {
  id: 1,
  name: 'orders',
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
  fields: [
    { id: 1, name: 'title', type: 'single-line-text', required: true },
    {
      id: 2,
      name: 'status',
      type: 'single-select',
      options: ['Quoted', 'Confirmed', 'Delivered'],
      default: 'Quoted',
    },
    { id: 3, name: 'due', type: 'date' },
    { id: 4, name: 'amount', type: 'number' },
    {
      id: 5,
      name: 'customer',
      type: 'relationship',
      relatedTable: 'customers',
      relationType: 'many-to-one',
      displayField: 'name',
    },
    // The price with delivery, computed by the server (ROWS-011)
    { id: 6, name: 'total', type: 'formula', formula: 'amount * 1.2' },
  ],
} as const

const customersTable = {
  id: 2,
  name: 'customers',
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
  fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
} as const

/**
 * A joinery's order desk. `/orders` shows the orders five ways: a grid to edit
 * in, a list of titles, a board by status, a calendar by due date (a click on a
 * day creates an order), and nothing else reads them. `/booked` is a grid of the
 * orders confirmed or delivered, where a new order (Quoted by default) does not
 * belong: a filter naming ONE status would give it to the order typed there
 * (DEC-2145), a list of two gives it none (ROWS-007).
 * `/orders/:id/customer` edits one order's customer beside a grid and a gallery
 * of customers. `/quoted` shows the quoted orders only, in a grid to edit in and
 * a list by due date (ROWS-010 to -012). `/desk-drawer` shows the orders in a
 * grid beside a record drawer drawn as a region, whose footer confirms the
 * order (ROWS-014, -015). `/open-orders` is a board of the orders not
 * delivered yet, beside a grid to set their status in (ROWS-025).
 */
const ORDER_DESK_APP = {
  name: 'order-desk-rows',
  tables: [ordersTable, customersTable],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'The order desk' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Order', editable: true },
            { field: 'status', label: 'Status', editable: true },
            { field: 'due', label: 'Due', editable: true },
            { field: 'amount', label: 'Amount', editable: true },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Delete',
                  variant: 'destructive',
                  action: { type: 'crud', operation: 'delete', table: 'orders' },
                },
              ],
            },
          ],
        },
        {
          type: 'list',
          dataSource: { table: 'orders', sort: [{ field: 'title', direction: 'asc' }] },
          listDisplay: { itemTemplate: { title: '$record.title', subtitle: '$record.status' } },
        },
        {
          type: 'kanban',
          dataSource: { table: 'orders' },
          kanbanGroupBy: { field: 'status' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
        },
        {
          type: 'event-calendar',
          dataSource: { table: 'orders' },
          dateField: 'due',
          labelField: 'title',
          defaultView: 'month',
          calendarInteraction: {
            onDateClick: { type: 'crud', operation: 'create', table: 'orders' },
          },
        },
      ],
    },
    {
      name: 'booked',
      path: '/booked',
      meta: { lang: 'en-GB', title: 'Booked', description: 'Orders confirmed or delivered' },
      components: [
        {
          type: 'table',
          dataSource: {
            table: 'orders',
            filter: [{ field: 'status', operator: 'in', value: ['Confirmed', 'Delivered'] }],
          },
          columns: [
            { field: 'title', label: 'Order', editable: true },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
    {
      name: 'order-customer',
      path: '/orders/:id/customer',
      meta: { lang: 'en-GB', title: 'Customer', description: 'Who the order is for' },
      dataSource: { table: 'orders', mode: 'single', param: 'id' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'customers', sort: [{ field: 'name', direction: 'asc' }] },
          columns: [{ field: 'name', label: 'Customer', editable: true }],
        },
        {
          type: 'gallery',
          dataSource: { table: 'customers' },
          galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
        },
        {
          type: 'form',
          dataSource: { table: 'orders' },
          fields: [{ field: 'customer', label: 'Customer' }],
          action: { type: 'crud', operation: 'update', table: 'orders' },
        },
      ],
    },
    {
      name: 'quoted',
      path: '/quoted',
      meta: { lang: 'en-GB', title: 'Quoted', description: 'Orders still to confirm' },
      components: [
        {
          type: 'table',
          dataSource: {
            table: 'orders',
            filter: [{ field: 'status', operator: 'eq', value: 'Quoted' }],
            sort: [{ field: 'title', direction: 'asc' }],
          },
          columns: [
            { field: 'title', label: 'Order' },
            { field: 'status', label: 'Status', editable: true },
            { field: 'due', label: 'Due', editable: true },
            { field: 'amount', label: 'Amount', editable: true },
            { field: 'total', label: 'Total' },
            // Who the order is for, by name (ROWS-017)
            { field: 'customer', label: 'Customer', editable: true },
          ],
        },
        {
          type: 'list',
          dataSource: {
            table: 'orders',
            filter: [{ field: 'status', operator: 'eq', value: 'Quoted' }],
            sort: [{ field: 'due', direction: 'asc' }],
          },
          listDisplay: { itemTemplate: { title: '$record.title', subtitle: '$record.due' } },
        },
      ],
    },
    {
      name: 'desk-drawer',
      path: '/desk-drawer',
      meta: { lang: 'en-GB', title: 'Desk', description: 'Orders beside one order' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Order', editable: true },
            { field: 'status', label: 'Status' },
          ],
          onRowClick: { action: 'openSheet', component: 'order-sheet' },
        },
        {
          type: 'sheet',
          id: 'order-sheet',
          role: 'region',
          canEdit: false,
          props: { title: 'Order sheet' },
          dataSource: { table: 'orders' },
          recordFields: [
            { name: 'title', type: 'single-line-text', label: 'Title' },
            { name: 'status', type: 'single-select', label: 'Stage' },
          ],
          actions: [
            {
              label: 'Confirm order',
              action: {
                type: 'crud',
                operation: 'update',
                table: 'orders',
                data: { status: 'Confirmed' },
              },
            },
          ],
        },
      ],
    },
    {
      name: 'open-orders',
      path: '/open-orders',
      meta: { lang: 'en-GB', title: 'Open orders', description: 'Orders not delivered yet' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Order' },
            { field: 'status', label: 'Status', editable: true },
          ],
        },
        {
          type: 'kanban',
          dataSource: {
            table: 'orders',
            filter: [{ field: 'status', operator: 'neq', value: 'Delivered' }],
          },
          kanbanGroupBy: { field: 'status' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
        },
      ],
    },
  ],
} as const

/**
 * A joinery's job board (ROWS-013): each worker reads only the jobs assigned
 * to her, and hands a job over by writing a colleague into its assignee.
 */
const JOB_BOARD_APP = {
  name: 'job-board-rows',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'jobs',
      permissions: { read: 'authenticated', update: 'authenticated' },
      rowLevelPermissions: {
        read: { when: { field: 'assignee', operator: 'eq', value: '$currentUser.email' } },
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'assignee', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'my-jobs',
      path: '/my-jobs',
      meta: { lang: 'en-GB', title: 'My jobs', description: 'The jobs assigned to me' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'jobs', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Job' },
            { field: 'assignee', label: 'Assignee', editable: true },
          ],
        },
        {
          type: 'list',
          dataSource: { table: 'jobs', sort: [{ field: 'title', direction: 'asc' }] },
          listDisplay: { itemTemplate: { title: '$record.title' } },
        },
      ],
    },
  ],
} as const

/**
 * A joinery's workshop, signed in (ROWS-018 to -021): a page a person reads
 * signed in holds a live connection, and these four criteria hold it SILENT
 * (`silenceLiveConnection`), so what the page shows after its own write came
 * from that write's answer, never from the server echoing the change back.
 * Each page pairs the element a person writes in with another element reading
 * the same table:
 *
 * - `/schedule`: a calendar of jobs by due date, and the count of jobs due on
 *   delivery day (the 24th).
 * - `/plan`: a timeline of jobs, resizable, and the count of jobs ending on
 *   13 April 2026.
 * - `/samples`: a gallery of wood samples, each with the reader's own
 *   shortlist toggle (`dataSource.mine`), and the count of shortlisted samples.
 * - `/jobs/:id/plan`: a job's cutting plan as a spreadsheet, and a grid of
 *   jobs showing each plan's sheet names.
 */
const WORKSHOP_APP = {
  name: 'workshop-rows',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'jobs',
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        delete: 'authenticated',
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'due', type: 'date' },
        { id: 3, name: 'starts', type: 'date' },
        { id: 4, name: 'ends', type: 'date' },
        { id: 5, name: 'plan', type: 'sheet' },
      ],
    },
    {
      id: 2,
      name: 'samples',
      permissions: { read: 'authenticated' },
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
    {
      id: 3,
      name: 'picks',
      permissions: { read: 'authenticated', create: 'authenticated', delete: 'authenticated' },
      fields: [
        {
          id: 1,
          name: 'sample',
          type: 'relationship',
          relatedTable: 'samples',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        { id: 2, name: 'member', type: 'user' },
      ],
    },
  ],
  pages: [
    {
      name: 'schedule',
      path: '/schedule',
      access: 'authenticated',
      meta: { lang: 'en-GB', title: 'Schedule', description: 'The jobs by due date' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'jobs' },
          dateField: 'due',
          labelField: 'title',
          defaultView: 'month',
        },
        {
          type: 'kpi',
          label: 'Due on delivery day',
          props: { 'data-testid': 'due-on-delivery-day' },
          dataSource: {
            table: 'jobs',
            filter: [{ field: 'due', operator: 'eq', value: dayOfThisMonth(24) }],
          },
          kpiAggregate: { function: 'count' },
        },
      ],
    },
    {
      name: 'plan',
      path: '/plan',
      access: 'authenticated',
      meta: { lang: 'en-GB', title: 'Plan', description: 'The jobs on a timeline' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'jobs' },
          props: {
            startField: 'starts',
            endField: 'ends',
            labelField: 'title',
            defaultZoom: 'week',
            resizable: true,
          },
        },
        {
          type: 'kpi',
          label: 'Ending on 13 April',
          props: { 'data-testid': 'ending-13-april' },
          dataSource: {
            table: 'jobs',
            filter: [{ field: 'ends', operator: 'eq', value: '2026-04-13' }],
          },
          kpiAggregate: { function: 'count' },
        },
      ],
    },
    {
      name: 'samples',
      path: '/samples',
      access: 'authenticated',
      meta: { lang: 'en-GB', title: 'Samples', description: 'The wood samples to choose from' },
      components: [
        {
          type: 'gallery',
          dataSource: {
            table: 'samples',
            sort: [{ field: 'name', direction: 'asc' }],
            mine: { table: 'picks', link: 'sample', user: 'member', as: 'pick' },
          },
          galleryCard: {
            children: [
              { type: 'text', element: 'h3', content: '$record.name' },
              {
                type: 'button',
                content: 'Shortlist',
                visibility: { record: { field: 'pick', isEmpty: true } },
                action: { type: 'crud', operation: 'toggle', table: 'picks', mine: 'pick' },
              },
              {
                type: 'button',
                content: 'Remove from shortlist',
                visibility: { record: { field: 'pick', isNotEmpty: true } },
                action: { type: 'crud', operation: 'toggle', table: 'picks', mine: 'pick' },
              },
            ],
          },
        },
        {
          type: 'kpi',
          label: 'Shortlisted',
          props: { 'data-testid': 'shortlisted' },
          dataSource: { table: 'picks' },
          kpiAggregate: { function: 'count' },
        },
      ],
    },
    {
      name: 'job-plan',
      path: '/jobs/:id/plan',
      access: 'authenticated',
      meta: { lang: 'en-GB', title: 'Cutting plan', description: 'A job and its cutting plan' },
      components: [
        { type: 'spreadsheet', table: 'jobs', record: '$param.id', field: 'plan' },
        {
          type: 'table',
          dataSource: { table: 'jobs', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Job' },
            { field: 'plan', label: 'Plan' },
          ],
        },
      ],
    },
  ],
} as const

const ELODIE = {
  name: 'Élodie Brun',
  email: 'elodie@joinery.example',
  password: 'Elodie-Joinery-2026!',
}

/** Seed the workshop: two jobs, two wood samples, no shortlist yet. */
async function seedWorkshop(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery('DELETE FROM picks')
  await executeQuery('DELETE FROM samples')
  await executeQuery('DELETE FROM jobs')
  await executeQuery(
    `INSERT INTO jobs (id, title, due, starts, ends) VALUES
      (301, 'Fit the oak staircase', '${dayOfThisMonth(10)}', '2026-04-01', '2026-04-10'),
      (302, 'Hang the larch cladding', '${dayOfThisMonth(12)}', '2026-04-20', '2026-04-24')`
  )
  await executeQuery(
    "INSERT INTO samples (id, name) VALUES (401, 'Smoked oak'), (402, 'Steamed beech')"
  )
}

/** The figure a KPI shows, by its test id. */
const kpiFigure = (page: Page, testId: string): Locator =>
  page.getByTestId(testId).locator('[data-role="kpi-value"]')

/** A record write of a workshop table (`PATCH /api/tables/jobs/records/301`, …). */
const isJobWrite = (request: Request): boolean =>
  request.method() === 'PATCH' &&
  /^\/api\/tables\/jobs\/records\/\d+$/.test(new URL(request.url()).pathname)

/** Press at the middle of `from`, move to the middle of `to` in steps, release. */
async function dragBetween(page: Page, from: Locator, to: Locator): Promise<void> {
  const start = await from.boundingBox()
  const end = await to.boundingBox()
  if (!start || !end) throw new Error('a drag end has no layout box')
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 15 })
  await page.mouse.up()
}

const MAYA = { name: 'Maya Fitter', email: 'maya@joinery.example', password: 'Maya-Joinery-2026!' }
const JONAH = 'jonah@joinery.example'

/** Empty the desk and seed it again, so every criterion starts from the same morning. */
async function resetDesk(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery('DELETE FROM orders')
  await executeQuery('DELETE FROM customers')
  await executeQuery(
    "INSERT INTO customers (id, name) VALUES (101, 'Atelier Morel'), (102, 'Brasserie Caron')"
  )
  await executeQuery(
    `INSERT INTO orders (id, title, status, due, amount, customer) VALUES
      (201, 'Oak dining table', 'Quoted', '${dayOfThisMonth(10)}', 2400, 101),
      (202, 'Walnut bar counter', 'Confirmed', '${dayOfThisMonth(12)}', 5800, 102)`
  )
}

// ─── Locators ───────────────────────────────────────────────────────────────

const grid = (page: Page): Locator => page.locator('[data-component="data-table"]').first()
const list = (page: Page): Locator => page.locator('[data-component="list"]')
const board = (page: Page): Locator => page.locator('[data-component="kanban"]')
const column = (page: Page, status: string): Locator =>
  board(page).locator(`[data-column="${status}"]`)
const calendarDay = (page: Page, date: string): Locator =>
  page.locator(`[data-component="event-calendar"] .fc-daygrid-day[data-date="${date}"]`)
const gallery = (page: Page): Locator => page.locator('[data-component="gallery"]')

/** The grid row holding `title`. */
const gridRow = (page: Page, title: string): Locator =>
  grid(page).locator('tr[data-slot="table-row"]').filter({ hasText: title })

/**
 * The grid's first record. A row whose title is being saved is found by its
 * place: its title is the editor's value until the answer, never text.
 */
const firstRow = (page: Page): Locator =>
  grid(page).locator('tbody tr[data-slot="table-row"]').first()

/** The cell of `field` in the grid row holding `title`. */
const gridCell = (page: Page, title: string, field: string): Locator =>
  gridRow(page, title).locator(`td[data-field="${field}"]`)

/** Open the order desk and wait for every element to have drawn the morning's orders. */
async function openDesk(page: Page): Promise<void> {
  await page.goto('/orders')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(gridRow(page, 'Oak dining table')).toHaveCount(1)
  await expect(list(page).getByText('Oak dining table')).toBeVisible()
  await expect(column(page, 'Quoted').getByText('Oak dining table')).toBeVisible()
  await expect(calendarDay(page, dayOfThisMonth(10)).getByText('Oak dining table')).toBeVisible()
}

/**
 * Type `value` into a text, number or date cell and commit it with Enter. The
 * editor is found by focus, not inside `cell`: a cell located by its row's text
 * stops matching once its own text becomes the editor's value.
 */
async function editTextCell(cell: Locator, value: string): Promise<void> {
  await cell.dblclick()
  const editor = cell.page().locator('td input:focus, td textarea:focus')
  await expect(editor).toBeVisible()
  await editor.fill(value)
  await editor.press('Enter')
}

/**
 * Choose `option` in a single-select cell. The choice IS the commit: the grid
 * saves it at once and gives the focus back to the cell. Never press a key on
 * the list box afterwards: it stays drawn until the save is answered, so the
 * press either finds it gone, or puts the focus back in it, which no person
 * does, and saves the same choice a second time (a second write, and now and
 * then a second notice).
 */
async function chooseInSelectCell(cell: Locator, option: string): Promise<void> {
  await cell.dblclick()
  const select = cell.getByRole('combobox')
  await expect(select).toBeVisible()
  await select.selectOption(option)
}

/**
 * Let a held save go, and wait until the page says it was answered: the edited
 * row stops being marked as saving. What the page drew before the answer is
 * still drawn after it, so a step asserting only that would end with its save
 * on its way, to land on the next step's freshly seeded desk.
 */
async function releaseUntilSaved(held: HeldRequests, editedRow: Locator): Promise<void> {
  await expect(editedRow).toHaveAttribute('aria-busy', 'true')
  held.release()
  await expect(editedRow).not.toHaveAttribute('aria-busy', 'true')
}

const ORDER_WRITE = /\/api\/tables\/orders\/records\/\d+$/
const ORDER_CREATE = /\/api\/tables\/orders\/records$/

// ─── Criteria, each a function so the regression replays it as a step ────────

interface Desk {
  readonly page: Page
  readonly executeQuery: ExecuteQueryFn
}

async function expectGridEditShownEverywhereBeforeTheAnswer({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await openDesk(page)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_WRITE, 'PATCH')
  const sent = page.waitForRequest(
    (request) => request.method() === 'PATCH' && ORDER_WRITE.test(new URL(request.url()).pathname)
  )

  await editTextCell(gridCell(page, 'Oak dining table', 'title'), 'Oak dining table, 8 seats')
  await expectWriteSent(held)

  // While the save is held: the edited row (the first, by title) is marked as saving…
  const editedRow = firstRow(page)
  await expect(editedRow).toHaveAttribute('aria-busy', 'true')
  await expect(editedRow).toContainText('Saving…')
  // …and the list beside the grid already shows it
  await expect(list(page).getByText('Oak dining table, 8 seats')).toBeVisible()
  // The save names itself with a mutation id the page chose
  expect((await sent).headers()[MUTATION_ID_HEADER]).toMatch(/^[A-Za-z0-9_-]{1,64}$/)

  held.release()
  await expect(gridRow(page, 'Oak dining table, 8 seats')).toHaveCount(1)
  await expect(editedRow).not.toHaveAttribute('aria-busy', 'true')
  await expect(list(page).getByText('Oak dining table, 8 seats')).toBeVisible()
  expect(documents.loads(), 'a document was loaded after the edit').toBe(0)
}

async function expectStatusEditMovesTheCardBeforeTheAnswer({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await openDesk(page)
  const held = await holdWrite(page, ORDER_WRITE, 'PATCH')

  await chooseInSelectCell(gridCell(page, 'Oak dining table', 'status'), 'Confirmed')
  await expectWriteSent(held)

  // While the save is held, the card has already moved to its new column
  await expect(column(page, 'Confirmed').getByText('Oak dining table')).toBeVisible()
  await expect(column(page, 'Quoted').getByText('Oak dining table')).toHaveCount(0)

  await releaseUntilSaved(held, gridRow(page, 'Oak dining table'))
  await expect(column(page, 'Confirmed').getByText('Oak dining table')).toBeVisible()
}

async function expectDateEditMovesTheEventBeforeTheAnswer({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await openDesk(page)
  const held = await holdWrite(page, ORDER_WRITE, 'PATCH')

  await editTextCell(gridCell(page, 'Oak dining table', 'due'), dayOfThisMonth(24))
  await expectWriteSent(held)

  // While the save is held, the event is on its new day and gone from the old one
  await expect(calendarDay(page, dayOfThisMonth(24)).getByText('Oak dining table')).toBeVisible()
  await expect(calendarDay(page, dayOfThisMonth(10)).getByText('Oak dining table')).toHaveCount(0)

  await releaseUntilSaved(held, gridRow(page, 'Oak dining table'))
  await expect(calendarDay(page, dayOfThisMonth(24)).getByText('Oak dining table')).toBeVisible()
}

async function expectRenameShownInGalleryAndPickerBeforeTheAnswer({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/orders/201/customer')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(gallery(page).getByText('Atelier Morel')).toBeVisible()

  // The picker has listed its choices once, so it holds them
  const picker = page.getByLabel('Customer', { exact: true }).last()
  await picker.click()
  await expect(page.getByRole('option', { name: 'Atelier Morel' })).toBeVisible()
  await page.keyboard.press('Escape')

  const held = await holdWrite(page, /\/api\/tables\/customers\/records\/\d+$/, 'PATCH')
  const nameCell = grid(page)
    .locator('tr[data-slot="table-row"]')
    .filter({ hasText: 'Atelier Morel' })
    .locator('td[data-field="name"]')
  await editTextCell(nameCell, 'Atelier Morel & Fils')
  await expectWriteSent(held)

  // While the save is held: the gallery card reads the new name…
  await expect(gallery(page).getByText('Atelier Morel & Fils')).toBeVisible()
  // …and so does the picker's choice, from what it already held (the server
  // still has the old name, so a fresh read could not show the new one)
  await picker.click()
  await expect(page.getByRole('option', { name: 'Atelier Morel & Fils' })).toBeVisible()
  await page.keyboard.press('Escape')

  await releaseUntilSaved(held, firstRow(page))
  await expect(gallery(page).getByText('Atelier Morel & Fils')).toBeVisible()
}

async function expectDeleteLeavesEveryListBeforeTheAnswer({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await openDesk(page)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_WRITE, 'DELETE')

  await gridRow(page, 'Walnut bar counter').getByRole('button', { name: 'Delete' }).click()
  await expectWriteSent(held)

  // While the delete is held, the order has left the grid, the list and the board
  await expect(gridRow(page, 'Walnut bar counter')).toHaveCount(0)
  await expect(list(page).getByText('Walnut bar counter')).toHaveCount(0)
  await expect(board(page).getByText('Walnut bar counter')).toHaveCount(0)
  // Positive control: the other order is still everywhere
  await expect(list(page).getByText('Oak dining table')).toBeVisible()

  held.release()
  await expect
    .poll(
      async () =>
        (await executeQuery('SELECT id FROM orders WHERE id = 202 AND deleted_at IS NULL')).rows
          .length
    )
    .toBe(0)
  await expect(list(page).getByText('Walnut bar counter')).toHaveCount(0)
  expect(documents.loads(), 'a document was loaded after the delete').toBe(0)
}

async function expectCreateShownOnlyInItsOpenerUntilTheAnswer({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await openDesk(page)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_CREATE, 'POST')

  await grid(page)
    .locator('tr[data-add-row]')
    .getByRole('button', { name: /new (row|record)/i })
    .click()
  const titleInput = grid(page).locator('tr[data-add-row] td[data-field="title"] input')
  await titleInput.fill('Cherry bookcase')
  await titleInput.press('Enter')
  await expectWriteSent(held)

  // While the create is held: a saving row in the grid that opened it…
  const saving = grid(page).locator(PENDING).filter({ hasText: 'Cherry bookcase' })
  await expect(saving).toHaveCount(1)
  await expect(saving).toContainText('Saving…')
  // …and nowhere else: only the server knows where the list would place it
  await expect(list(page).getByText('Cherry bookcase')).toHaveCount(0)

  held.release()
  // After the answer: the saved row replaces the saving one, and the list shows it
  await expect(grid(page).locator(PENDING)).toHaveCount(0)
  await expect(gridRow(page, 'Cherry bookcase')).toHaveCount(1)
  await expect(list(page).getByText('Cherry bookcase')).toBeVisible()
  expect(documents.loads(), 'a document was loaded after the create').toBe(0)
}

async function expectCreateHiddenByTheFilterLeavesWithANotice({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/booked')
  await waitForIslandReady(page, '[data-island="table"]')
  // Control: the grid shows the confirmed order and leaves the quoted one out
  await expect(gridRow(page, 'Walnut bar counter')).toHaveCount(1)
  await expect(gridRow(page, 'Oak dining table')).toHaveCount(0)
  const held = await holdWrite(page, ORDER_CREATE, 'POST')

  await grid(page)
    .locator('tr[data-add-row]')
    .getByRole('button', { name: /new (row|record)/i })
    .click()
  const titleInput = grid(page).locator('tr[data-add-row] td[data-field="title"] input')
  await titleInput.fill('Beech stool')
  await titleInput.press('Enter')
  await expectWriteSent(held)
  await expect(grid(page).locator(PENDING).filter({ hasText: 'Beech stool' })).toHaveCount(1)

  held.release()
  // A new order is Quoted, which this grid does not show: it leaves, and says why
  await expect(
    page.locator(TOAST).filter({ hasText: 'Saved. This list does not show it.' })
  ).toBeVisible()
  await expect(gridRow(page, 'Beech stool')).toHaveCount(0)
  await expect(grid(page).locator(PENDING)).toHaveCount(0)
  // Positive control: it was saved
  expect(
    (await executeQuery("SELECT status FROM orders WHERE title = 'Beech stool'")).rows
  ).toEqual([{ status: 'Quoted' }])
}

async function expectScrollAndFocusKeptAfterASave({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  const more = Array.from(
    { length: 28 },
    (_, index) =>
      `(${String(301 + index)}, 'Shelf ${String(index + 1).padStart(2, '0')}', 'Quoted', 120)`
  ).join(', ')
  await executeQuery(`INSERT INTO orders (id, title, status, amount) VALUES ${more}`)
  await openDesk(page)

  const cell = gridCell(page, 'Shelf 20', 'amount')
  await cell.scrollIntoViewIfNeeded()
  const held = await holdWrite(page, ORDER_WRITE, 'PATCH')

  await editTextCell(cell, '135')
  await expectWriteSent(held)
  // Where the person is, once the edit is committed: the page's scroll and the focused cell
  const before = await page.evaluate(() => window.scrollY)
  expect(before, 'the page did not scroll to the 20th shelf').toBeGreaterThan(0)
  const focused = await focusedCell(page)
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && ORDER_WRITE.test(new URL(response.url()).pathname)
  )

  held.release()
  // The save is answered and the grid has drawn the saved value
  expect((await answered).ok()).toBe(true)
  await expect(gridCell(page, 'Shelf 20', 'amount')).toHaveText('135')

  // Nothing moved under the person
  expect(await page.evaluate(() => window.scrollY)).toBe(before)
  expect(await focusedCell(page)).toBe(focused)
}

/** The focused grid cell, as `"<row text>|<field>"`, or what has the focus instead. */
const focusedCell = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const cell = document.activeElement?.closest('td')
    if (!cell) return `NOT-A-CELL:${document.activeElement?.tagName ?? 'none'}`
    const row = cell.closest('tr')?.querySelector('td[data-field="title"]')?.textContent ?? '?'
    return `${row.trim()}|${cell.getAttribute('data-field') ?? '?'}`
  })

async function expectCalendarCreateShownOnItsDayThenInTheList({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await openDesk(page)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_CREATE, 'POST')

  await calendarDay(page, dayOfThisMonth(18)).click()
  await page.getByLabel('Title').fill('Pine wardrobe')
  await page.getByRole('button', { name: 'Create' }).click()
  await expectWriteSent(held)

  // While the create is held: a saving event on the day that was clicked, not in the list
  await expect(
    calendarDay(page, dayOfThisMonth(18)).locator(PENDING).filter({ hasText: 'Pine wardrobe' })
  ).toHaveCount(1)
  await expect(list(page).getByText('Pine wardrobe')).toHaveCount(0)

  held.release()
  await expect(calendarDay(page, dayOfThisMonth(18)).getByText('Pine wardrobe')).toBeVisible()
  await expect(calendarDay(page, dayOfThisMonth(18)).locator(PENDING)).toHaveCount(0)
  await expect(list(page).getByText('Pine wardrobe')).toBeVisible()
  expect(documents.loads(), 'a document was loaded after the create').toBe(0)
}

// ─── A list's filter, order and row rules after an edit (ROWS-010 to -013) ───

/** The quoted orders' grid and list, with a third order still to confirm. */
async function openQuoted(page: Page, executeQuery: ExecuteQueryFn): Promise<void> {
  await resetDesk(executeQuery)
  await executeQuery(
    `INSERT INTO orders (id, title, status, due, amount) VALUES
      (203, 'Ash sideboard', 'Quoted', '${dayOfThisMonth(14)}', 900)`
  )
  await page.goto('/quoted')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(gridRow(page, 'Oak dining table')).toHaveCount(1)
  await expect(list(page).getByText('Oak dining table')).toBeVisible()
  // Positive control: the confirmed order is in neither element
  await expect(gridRow(page, 'Walnut bar counter')).toHaveCount(0)
}

/** The titles the list shows, top to bottom. */
const listedTitles = (page: Page): Promise<readonly string[]> =>
  list(page)
    .getByRole('listitem')
    .evaluateAll((items) =>
      items.map((item) => (item.textContent ?? '').replace(/\s+/g, ' ').trim())
    )

async function expectEditLeavingTheFilterLeavesEveryFilteredList({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await openQuoted(page, executeQuery)
  const documents = countDocumentLoads(page)
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && ORDER_WRITE.test(new URL(response.url()).pathname)
  )

  await chooseInSelectCell(gridCell(page, 'Oak dining table', 'status'), 'Confirmed')
  expect((await saved).ok()).toBe(true)

  // The oak table is confirmed now: the grid where it was confirmed lets it go,
  // and says the change was saved…
  await expect(
    page.locator(TOAST).filter({ hasText: 'Saved. This list does not show it.' })
  ).toBeVisible()
  await expect(gridRow(page, 'Oak dining table')).toHaveCount(0)
  // …and the list of quoted orders beside it no longer shows it either
  await expect(list(page).getByText('Oak dining table')).toHaveCount(0)
  // Positive control: the other quoted order stays in both
  await expect(gridRow(page, 'Ash sideboard')).toHaveCount(1)
  await expect(list(page).getByText('Ash sideboard')).toBeVisible()
  expect(documents.loads(), 'a document was loaded after the edit').toBe(0)
}

async function expectComputedFieldFromTheAnswerWithNoRead({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await openQuoted(page, executeQuery)
  const reads = recordRequests(page, isRecordsRead('orders'))
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && ORDER_WRITE.test(new URL(response.url()).pathname)
  )

  await editTextCell(gridCell(page, 'Oak dining table', 'amount'), '30')
  const answer = await saved
  // Positive control: the server computed the new total and sent it back
  expect((await answer.json()) as { fields: { total: unknown } }).toMatchObject({
    fields: { total: expect.anything() },
  })
  expect(
    (await executeQuery('SELECT amount FROM orders WHERE id = 201')).rows.map((row) =>
      Number(row['amount'])
    )
  ).toEqual([30])

  // The total the server computed is drawn, taken from the answer…
  await expect(gridCell(page, 'Oak dining table', 'total')).toHaveText('36.0')
  // A read the edit would cause leaves with its answer's refresh; give it a second to show
  await page.waitForTimeout(1000)
  // …with no read: the amount is neither filtered nor sorted on by any list
  expect(
    reads.all(),
    'a list was read again after an edit no list filters or sorts by'
  ).toHaveLength(0)
}

/** Whether a request reads records for the page, by any door: a list, one record, or a batch. */
const isAnyRecordsRead = (request: Request): boolean => {
  const url = new URL(request.url())
  if (request.method() === 'POST' && url.pathname === '/api/reads') return true
  return request.method() === 'GET' && /^\/api\/tables\/[a-z_]+\/records(\/|$)/.test(url.pathname)
}

/**
 * Pick `customer` in the order's customer cell (search by first word, choose
 * by name), then expect the cell to read that name once the save is answered,
 * with no record read after the answer to find it.
 */
async function expectPickShownByName(page: Page, title: string, customer: string): Promise<void> {
  const cell = gridCell(page, title, 'customer')
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && ORDER_WRITE.test(new URL(response.url()).pathname)
  )
  await cell.dblclick()
  const search = page.getByRole('combobox')
  await expect(search).toBeVisible()
  await search.fill(customer.split(' ')[0] ?? customer)
  await page.getByRole('option', { name: customer }).click()
  const answer: Response = await saved
  expect(answer.ok(), `the save failed: ${answer.status()}`).toBe(true)
  // Counted from the answer on: the picker's own search came before it
  const reads = recordRequests(page, isAnyRecordsRead)

  // The cell names the customer chosen, never her key nor the name it held before
  await expect(cell).toHaveText(customer)
  // A read the edit would cause leaves with its answer's refresh; give it a second to show
  await page.waitForTimeout(1000)
  expect(
    reads.all().map((request) => request.url()),
    'a record was read after the save to name the customer'
  ).toEqual([])
}

async function expectRelationshipLabelFromTheAnswerWithNoRead({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await openQuoted(page, executeQuery)
  const documents = countDocumentLoads(page)
  // Positive control: the page's first read draws a customer by name, never by key
  // (and an order for nobody as the empty-value dash)
  await expect(gridCell(page, 'Oak dining table', 'customer')).toHaveText('Atelier Morel')
  await expect(gridCell(page, 'Ash sideboard', 'customer')).toHaveText('—')

  // The oak table goes to the brasserie: the name shown changes with the key
  await expectPickShownByName(page, 'Oak dining table', 'Brasserie Caron')
  // The ash sideboard, for nobody yet, goes to the atelier
  await expectPickShownByName(page, 'Ash sideboard', 'Atelier Morel')

  // The keys are stored: 102 and 101, the ids the names stand for
  const stored = await executeQuery(
    'SELECT id, customer FROM orders WHERE id IN (201, 203) ORDER BY id'
  )
  expect(stored.rows.map((row) => [Number(row['id']), Number(row['customer'])])).toEqual([
    [201, 102],
    [203, 101],
  ])
  expect(documents.loads(), 'a document was loaded after the edits').toBe(0)

  // After a reload the cells read the same names
  await page.reload()
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(gridCell(page, 'Oak dining table', 'customer')).toHaveText('Brasserie Caron')
  await expect(gridCell(page, 'Ash sideboard', 'customer')).toHaveText('Atelier Morel')
}

async function expectEditMovingTheSortReordersTheList({ page, executeQuery }: Desk): Promise<void> {
  await openQuoted(page, executeQuery)
  // By due date: the oak table (the 10th) comes before the ash sideboard (the 14th)
  await expect
    .poll(() => listedTitles(page))
    .toEqual(['Oak dining table', 'Ash sideboard'].map((title) => expect.stringContaining(title)))
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && ORDER_WRITE.test(new URL(response.url()).pathname)
  )

  await editTextCell(gridCell(page, 'Oak dining table', 'due'), dayOfThisMonth(20))
  expect((await saved).ok()).toBe(true)

  // Due on the 20th now, the oak table moves below the ash sideboard
  await expect
    .poll(() => listedTitles(page))
    .toEqual(['Ash sideboard', 'Oak dining table'].map((title) => expect.stringContaining(title)))
}

async function expectRowLostToARowRuleLeavesEveryList({
  page,
  executeQuery,
  createAuthenticatedUser,
  signIn,
}: Desk & {
  readonly createAuthenticatedUser: (data: typeof MAYA) => Promise<{ user: { id: string } }>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
}): Promise<void> {
  const { user } = await createAuthenticatedUser(MAYA)
  await executeQuery('UPDATE auth."user" SET role = $1 WHERE id = $2', ['member', user.id])
  await signIn({ email: MAYA.email, password: MAYA.password })
  await executeQuery(
    `INSERT INTO jobs (id, title, assignee) VALUES
      (1, 'Fit the oak doors', '${MAYA.email}'),
      (2, 'Sand the walnut counter', '${MAYA.email}')`
  )
  await page.goto('/my-jobs')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(gridRow(page, 'Fit the oak doors')).toHaveCount(1)
  await expect(list(page).getByText('Fit the oak doors')).toBeVisible()
  const documents = countDocumentLoads(page)
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      /\/api\/tables\/jobs\/records\/1$/.test(new URL(response.url()).pathname)
  )

  // Maya hands the oak doors over to Jonah: under her row rule she may no longer read it
  await editTextCell(gridCell(page, 'Fit the oak doors', 'assignee'), JONAH)
  expect((await saved).ok()).toBe(true)
  // Positive control: the hand-over was saved
  expect((await executeQuery('SELECT assignee FROM jobs WHERE id = 1')).rows).toEqual([
    { assignee: JONAH },
  ])

  // The job leaves her grid, saying it was saved, and her list
  await expect(
    page.locator(TOAST).filter({ hasText: 'Saved. This list does not show it.' })
  ).toBeVisible()
  await expect(gridRow(page, 'Fit the oak doors')).toHaveCount(0)
  await expect(list(page).getByText('Fit the oak doors')).toHaveCount(0)
  // Positive control: her other job stays in both
  await expect(gridRow(page, 'Sand the walnut counter')).toHaveCount(1)
  await expect(list(page).getByText('Sand the walnut counter')).toBeVisible()
  expect(documents.loads(), 'a document was loaded after the hand-over').toBe(0)
}

// ─── The record drawer (ROWS-014, -015) ─────────────────────────────────────

const drawer = (page: Page): Locator => page.getByRole('region', { name: 'Order sheet' })

/** The orders beside the oak table's drawer, open by its address. */
async function openDeskWithDrawer(page: Page, executeQuery: ExecuteQueryFn): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/desk-drawer?record=201')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(drawer(page)).toContainText('Oak dining table')
  await expect(drawer(page)).toContainText('Quoted')
}

async function expectGridEditChangesTheOpenDrawer({ page, executeQuery }: Desk): Promise<void> {
  await openDeskWithDrawer(page, executeQuery)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_WRITE, 'PATCH')

  await editTextCell(gridCell(page, 'Oak dining table', 'title'), 'Oak dining table, 8 seats')
  await expectWriteSent(held)

  // While the save is held, the drawer showing the oak table already reads the new title
  await expect(drawer(page)).toContainText('Oak dining table, 8 seats')

  await releaseUntilSaved(held, firstRow(page))
  await expect(drawer(page)).toContainText('Oak dining table, 8 seats')
  expect(documents.loads(), 'a document was loaded after the edit').toBe(0)
}

async function expectDrawerActionChangesTheGridBehindIt({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await openDeskWithDrawer(page, executeQuery)
  await expect(gridCell(page, 'Oak dining table', 'status')).toHaveText('Quoted')
  const documents = countDocumentLoads(page)

  await drawer(page).getByRole('button', { name: 'Confirm order' }).click()

  // Positive control: the drawer's own write was saved, and the drawer shows it
  await expect
    .poll(async () => (await executeQuery('SELECT status FROM orders WHERE id = 201')).rows)
    .toEqual([{ status: 'Confirmed' }])
  await expect(drawer(page)).toContainText('Confirmed')
  // The grid beside the drawer shows it too
  await expect(gridCell(page, 'Oak dining table', 'status')).toHaveText('Confirmed')
  expect(documents.loads(), 'a document was loaded after the drawer action').toBe(0)
}

// ─── The first write of a page (ROWS-016) ───────────────────────────────────

/** A fetch of the page's write runtime, the lazy chunk every write goes through. */
const isWriteRuntime = (request: { url: () => string }): boolean =>
  /\/apply-write-[a-z0-9]+\.js$/.test(new URL(request.url()).pathname)

async function expectFocusWarmsTheWriteRuntime({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  const runtime = recordRequests(page, isWriteRuntime)
  const writes = recordRequests(page, (request) =>
    ORDER_WRITE.test(new URL(request.url()).pathname)
  )
  await openDesk(page)
  // Control: a page nobody has touched has not fetched the write runtime
  expect(
    runtime.all(),
    'the write runtime was fetched before anyone touched the page'
  ).toHaveLength(0)

  // A person puts the focus in an editable cell, and writes nothing yet
  await gridCell(page, 'Oak dining table', 'amount').click()

  // The write runtime is on its way before any write
  await expect.poll(() => runtime.all().length).toBeGreaterThan(0)
  expect(writes.all(), 'a write was sent').toHaveLength(0)
}

// ─── A board's column badges after the reader's own write (ROWS-022 to -025) ──

/**
 * A column's badge reads `count`: the server's count of that column, never the
 * cards held. Found by its place in the column's header, so a badge drawn on a
 * card is never taken for it, and checked by its figure AND by the name a
 * screen reader says: « 1 record », « 2 records ».
 */
async function expectColumnCount(page: Page, status: string, count: number): Promise<void> {
  const badge = column(page, status).locator(
    '[data-slot="kanban-column-header"] [data-slot="badge"]'
  )
  await expect(badge).toHaveText(String(count))
  await expect(badge).toHaveAttribute('aria-label', count === 1 ? '1 record' : `${count} records`)
}

/** The database's count of the live orders of one status. */
const ordersCounted = async (executeQuery: ExecuteQueryFn, status: string): Promise<number> =>
  Number(
    (
      await executeQuery(
        `SELECT COUNT(*) AS n FROM orders WHERE status = '${status}' AND deleted_at IS NULL`
      )
    ).rows[0]?.['n']
  )

/** The desk with a second confirmed order, so the Confirmed column counts two. */
async function openDeskWithTwoConfirmed(page: Page, executeQuery: ExecuteQueryFn): Promise<void> {
  await resetDesk(executeQuery)
  await executeQuery(
    `INSERT INTO orders (id, title, status, due, amount) VALUES
      (204, 'Maple bench', 'Confirmed', '${dayOfThisMonth(16)}', 700)`
  )
  await openDesk(page)
  await expect(column(page, 'Confirmed').getByText('Maple bench')).toBeVisible()
  await expectColumnCount(page, 'Quoted', 1)
  await expectColumnCount(page, 'Confirmed', 2)
}

async function expectOwnDeleteLowersItsColumnBadge({ page, executeQuery }: Desk): Promise<void> {
  await openDeskWithTwoConfirmed(page, executeQuery)
  const documents = countDocumentLoads(page)
  const reads = recordRequests(page, isAnyRecordsRead)
  const held = await holdWrite(page, ORDER_WRITE, 'DELETE')

  await gridRow(page, 'Walnut bar counter').getByRole('button', { name: 'Delete' }).click()
  await expectWriteSent(held)

  // While the delete is held: the card has left the board (control)…
  await expect(board(page).getByText('Walnut bar counter')).toHaveCount(0)
  // …and its column's badge has dropped with it; the other column is untouched
  await expectColumnCount(page, 'Confirmed', 1)
  await expectColumnCount(page, 'Quoted', 1)

  held.release()
  await expect
    .poll(
      async () =>
        (await executeQuery('SELECT id FROM orders WHERE id = 202 AND deleted_at IS NULL')).rows
          .length
    )
    .toBe(0)
  // After the answer the badge is the database's count of the column…
  await expectColumnCount(page, 'Confirmed', await ordersCounted(executeQuery, 'Confirmed'))
  // …reached with no read: a list a delete left short reads again once the
  // deletes pause, so give such a read time to show before counting none
  await page.waitForTimeout(2000)
  expect(reads.all(), 'a list was read again after her own delete').toHaveLength(0)
  await expectColumnCount(page, 'Confirmed', 1)
  expect(documents.loads(), 'a document was loaded after the delete').toBe(0)
}

async function expectOwnMoveMovesBothBadges({ page, executeQuery }: Desk): Promise<void> {
  await openDeskWithTwoConfirmed(page, executeQuery)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_WRITE, 'PATCH')

  await chooseInSelectCell(gridCell(page, 'Oak dining table', 'status'), 'Confirmed')
  await expectWriteSent(held)

  // While the save is held: the card is already under Confirmed (control)…
  await expect(column(page, 'Confirmed').getByText('Oak dining table')).toBeVisible()
  await expect(column(page, 'Quoted').getByText('Oak dining table')).toHaveCount(0)
  // …and both badges count it where it now stands
  await expectColumnCount(page, 'Quoted', 0)
  await expectColumnCount(page, 'Confirmed', 3)

  held.release()
  await expect
    .poll(async () => (await executeQuery('SELECT status FROM orders WHERE id = 201')).rows)
    .toEqual([{ status: 'Confirmed' }])
  // After the answer both badges are the database's counts
  await expectColumnCount(page, 'Quoted', await ordersCounted(executeQuery, 'Quoted'))
  await expectColumnCount(page, 'Confirmed', await ordersCounted(executeQuery, 'Confirmed'))
  expect(documents.loads(), 'a document was loaded after the move').toBe(0)
}

async function expectOwnCreateCountsInItsColumnAfterTheAnswer({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await openDesk(page)
  await expectColumnCount(page, 'Quoted', 1)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_CREATE, 'POST')

  await grid(page)
    .locator('tr[data-add-row]')
    .getByRole('button', { name: /new (row|record)/i })
    .click()
  const titleInput = grid(page).locator('tr[data-add-row] td[data-field="title"] input')
  await titleInput.fill('Cherry bookcase')
  await titleInput.press('Enter')
  await expectWriteSent(held)

  // While the create is held: a saving row in the grid (control); the board
  // shows nothing of it, so its column's count has not moved either
  await expect(grid(page).locator(PENDING).filter({ hasText: 'Cherry bookcase' })).toHaveCount(1)
  await expect(board(page).getByText('Cherry bookcase')).toHaveCount(0)
  await expectColumnCount(page, 'Quoted', 1)

  held.release()
  // After the answer: a new order is Quoted, and that column counts it once
  await expect(column(page, 'Quoted').getByText('Cherry bookcase')).toBeVisible()
  await expectColumnCount(page, 'Quoted', await ordersCounted(executeQuery, 'Quoted'))
  await expectColumnCount(page, 'Quoted', 2)
  await expectColumnCount(page, 'Confirmed', 1)
  expect(documents.loads(), 'a document was loaded after the create').toBe(0)
}

async function expectOwnEditTakingACardOffTheBoardLowersItsBadge({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await executeQuery(
    `INSERT INTO orders (id, title, status, due, amount) VALUES
      (204, 'Maple bench', 'Confirmed', '${dayOfThisMonth(16)}', 700)`
  )
  await page.goto('/open-orders')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(column(page, 'Confirmed').getByText('Walnut bar counter')).toBeVisible()
  await expectColumnCount(page, 'Confirmed', 2)
  const documents = countDocumentLoads(page)
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && ORDER_WRITE.test(new URL(response.url()).pathname)
  )

  await chooseInSelectCell(gridCell(page, 'Walnut bar counter', 'status'), 'Delivered')
  expect((await saved).ok()).toBe(true)

  // A delivered order is not on this board: its card leaves, and its column counts one fewer
  await expect(board(page).getByText('Walnut bar counter')).toHaveCount(0)
  await expectColumnCount(page, 'Confirmed', await ordersCounted(executeQuery, 'Confirmed'))
  await expectColumnCount(page, 'Confirmed', 1)
  // Positive control: the other confirmed order stays, and the Quoted column is untouched
  await expect(column(page, 'Confirmed').getByText('Maple bench')).toBeVisible()
  await expectColumnCount(page, 'Quoted', 1)
  expect(documents.loads(), 'a document was loaded after the edit').toBe(0)
}

// ─── The workshop: writes made with the live connection silent ─────────────

interface Workshop {
  readonly page: Page
  readonly executeQuery: ExecuteQueryFn
}

/**
 * Pixels per day on the timeline's axis, read from two ticks' own instants
 * (`data-timeline-tick` holds epoch milliseconds) and their positions, so a
 * drag moves a known number of days whatever width the axis chose.
 */
async function timelinePixelsPerDay(page: Page): Promise<number> {
  const ticks = page.locator('[data-timeline-tick]')
  await expect(ticks.nth(1)).toBeVisible()
  const [a, b] = [ticks.nth(0), ticks.nth(1)]
  const [ta, tb] = [
    Number(await a.getAttribute('data-timeline-tick')),
    Number(await b.getAttribute('data-timeline-tick')),
  ]
  const [ba, bb] = [await a.boundingBox(), await b.boundingBox()]
  if (!ba || !bb) throw new Error('an axis tick has no layout box')
  return (bb.x - ba.x) / ((tb - ta) / 86_400_000)
}

/** A job's date column as text, on either engine. */
async function jobDate(
  executeQuery: ExecuteQueryFn,
  id: number,
  column: 'due' | 'ends'
): Promise<unknown> {
  const { rows } = await executeQuery(
    `SELECT CAST(${column} AS TEXT) AS day FROM jobs WHERE id = ${id}`
  )
  return String(rows[0]?.['day'] ?? '').slice(0, 10)
}

async function expectCalendarDragReachesTheCountWithTheConnectionSilent({
  page,
  executeQuery,
}: Workshop): Promise<void> {
  await seedWorkshop(executeQuery)
  const live = await silenceLiveConnection(page)
  await page.goto('/schedule')
  const staircase = (day: number): Locator =>
    calendarDay(page, dayOfThisMonth(day)).getByText('Fit the oak staircase')
  await expect(staircase(10)).toBeVisible()
  await expect(kpiFigure(page, 'due-on-delivery-day')).toHaveText('0')
  // Positive control: the page reached for its live connection, which stays silent
  await expect.poll(() => live.opened()).toBeGreaterThan(0)
  const documents = countDocumentLoads(page)
  const writes = recordRequests(page, isJobWrite)

  // The staircase is dragged from the 10th to delivery day, the 24th
  await dragBetween(page, staircase(10), calendarDay(page, dayOfThisMonth(24)))

  // The calendar shows it on its new day, and the move was saved
  await expect(staircase(24)).toBeVisible()
  await expect.poll(() => jobDate(executeQuery, 301, 'due')).toBe(dayOfThisMonth(24))
  // The count of jobs due on delivery day shows it, from the write's own answer
  await expect(kpiFigure(page, 'due-on-delivery-day')).toHaveText('1')
  expect(writes.all(), 'the drop was not sent exactly once').toHaveLength(1)
  expect(documents.loads(), 'a document was loaded after the drop').toBe(0)
}

async function expectTimelineResizeReachesTheCountWithTheConnectionSilent({
  page,
  executeQuery,
}: Workshop): Promise<void> {
  await seedWorkshop(executeQuery)
  const live = await silenceLiveConnection(page)
  await page.goto('/plan')
  const bar = page.locator('[data-testid="timeline-bar"]').first()
  await expect(bar).toBeVisible()
  await expect(kpiFigure(page, 'ending-13-april')).toHaveText('0')
  await expect.poll(() => live.opened()).toBeGreaterThan(0)
  const documents = countDocumentLoads(page)
  const writes = recordRequests(page, isJobWrite)

  // The staircase's end handle (1 → 10 April) is dragged 3.4 days later
  const perDay = await timelinePixelsPerDay(page)
  const handle = await bar.locator('[data-timeline-resize-handle="end"]').boundingBox()
  if (!handle) throw new Error('the end handle has no layout box')
  const y = handle.y + handle.height / 2
  await page.mouse.move(handle.x + handle.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 + perDay * 3.4, y, { steps: 12 })
  await page.mouse.up()

  // The new end, snapped to 13 April, was saved
  await expect.poll(() => jobDate(executeQuery, 301, 'ends')).toBe('2026-04-13')
  // The count of jobs ending on 13 April shows it, from the write's own answer
  await expect(kpiFigure(page, 'ending-13-april')).toHaveText('1')
  expect(writes.all(), 'the resize was not sent exactly once').toHaveLength(1)
  expect(documents.loads(), 'a document was loaded after the resize').toBe(0)
}

async function expectGalleryToggleReachesTheCountWithTheConnectionSilent({
  page,
  executeQuery,
}: Workshop): Promise<void> {
  await seedWorkshop(executeQuery)
  const live = await silenceLiveConnection(page)
  await page.goto('/samples')
  const card = (name: string): Locator =>
    gallery(page).locator('[data-role="gallery-card"]', { hasText: name })
  await expect(card('Smoked oak').getByRole('button', { name: 'Shortlist' })).toBeVisible()
  await expect(kpiFigure(page, 'shortlisted')).toHaveText('0')
  await expect.poll(() => live.opened()).toBeGreaterThan(0)
  const documents = countDocumentLoads(page)
  const writes = recordRequests(
    page,
    (request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/api/tables/picks/records'
  )

  // She shortlists the smoked oak
  await card('Smoked oak').getByRole('button', { name: 'Shortlist' }).click()

  // The card says it is on her shortlist, and her pick was saved
  await expect(
    card('Smoked oak').getByRole('button', { name: 'Remove from shortlist' })
  ).toBeVisible()
  await expect
    .poll(async () => (await executeQuery('SELECT id FROM picks WHERE sample = 401')).rows.length)
    .toBe(1)
  // The count of shortlisted samples shows it, from the write's own answer
  await expect(kpiFigure(page, 'shortlisted')).toHaveText('1')
  expect(writes.all(), 'the shortlist was not sent exactly once').toHaveLength(1)
  expect(documents.loads(), 'a document was loaded after the shortlist').toBe(0)
}

async function expectSheetChangeReachesTheGridWithTheConnectionSilent({
  page,
  executeQuery,
}: Workshop): Promise<void> {
  await seedWorkshop(executeQuery)
  // The staircase's cutting plan: one sheet of cuts (version 1)
  const seeded = await page.request.post('/api/tables/jobs/records/301/sheets/plan/operations', {
    data: {
      version: 0,
      operations: [
        {
          op: 'setCells',
          sheet: 'sheet1',
          cells: {
            A1: { value: 'Part' },
            B1: { value: 'Length (mm)' },
            A2: { value: 'Stringer' },
            B2: { value: 3600 },
          },
        },
      ],
    },
  })
  expect(seeded.status(), await seeded.text()).toBe(200)
  const live = await silenceLiveConnection(page)
  await page.goto('/jobs/301/plan')
  const sheet = page.locator('[data-component-type="spreadsheet"]')
  const tabs = sheet.getByRole('tablist', { name: 'Sheets' })
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1'])
  const staircaseRow = page
    .locator('[data-component="data-table"] tr[data-slot="table-row"]')
    .filter({ hasText: 'Fit the oak staircase' })
  await expect(staircaseRow.locator('td[data-field="plan"]')).toContainText('Sheet1')
  await expect(staircaseRow.locator('td[data-field="plan"]')).not.toContainText('Sheet2')
  await expect.poll(() => live.opened()).toBeGreaterThan(0)
  const documents = countDocumentLoads(page)
  const writes = recordRequests(
    page,
    (request) =>
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/tables/jobs/records/301/sheets/plan/operations'
  )

  // She adds a sheet to the plan
  await sheet.getByRole('button', { name: 'Add sheet' }).click()

  // The plan shows its second tab, and the document was saved with it
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1', 'Sheet2'])
  await expect.poll(() => writes.all().length).toBeGreaterThan(0)
  await expect(sheet).toContainText('Saved')
  // The grid beside it names both sheets of the staircase's plan, from the write's own answer
  await expect(staircaseRow.locator('td[data-field="plan"]')).toContainText('Sheet2')
  expect(writes.all(), 'the new sheet was not sent exactly once').toHaveLength(1)
  expect(documents.loads(), 'a document was loaded after the new sheet').toBe(0)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-WRITE-REFRESH-ROW-LISTS: Every list showing a record changes with it, at once', () => {
  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-001: while a grid edit is unanswered, the edited cell shows the new value marked as saving and the list beside the grid shows it too, the save carries a mutation id, and no document is loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk, its grid and list both showing the oak table
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: the title is changed in the grid while the save is held
      // THEN: the grid row (saving) and the list show it before the answer, with no document load
      await expectGridEditShownEverywhereBeforeTheAnswer({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-002: while a status edit in the grid is unanswered, the record card moves to its new column on the board beside the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk, the oak table Quoted on the board
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: its status is set to Confirmed in the grid while the save is held
      // THEN: its card is already under Confirmed and no longer under Quoted
      await expectStatusEditMovesTheCardBeforeTheAnswer({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-003: while a date edit in the grid is unanswered, the record event moves to its new day on the calendar beside the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk, the oak table due on the 10th on the calendar
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: its due date is moved to the 24th in the grid while the save is held
      // THEN: its event is on the 24th and gone from the 10th
      await expectDateEditMovesTheEventBeforeTheAnswer({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-004: while a rename in the grid is unanswered, the gallery card and the record picker choice show the new name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an order's customer page, with a grid and a gallery of customers and the order's customer picker
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: a customer is renamed in the grid while the save is held
      // THEN: the gallery card and the picker's choice read the new name
      await expectRenameShownInGalleryAndPickerBeforeTheAnswer({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-005: while a delete from the grid is unanswered, the record leaves the grid, the list and the board, and it stays gone after the answer with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk showing the walnut counter in every element
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: it is deleted from the grid while the delete is held
      // THEN: it has left the grid, the list and the board, and stays gone after the answer
      await expectDeleteLeavesEveryListBeforeTheAnswer({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-006: a record created in the grid new row shows in that grid marked as saving and in no other list while unanswered, then the list beside the grid shows it after the answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: a cherry bookcase is typed into the grid's new row while the create is held
      // THEN: a saving row in the grid only; after the answer, the saved row in the grid and the list
      await expectCreateShownOnlyInItsOpenerUntilTheAnswer({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-007: a created record that the grid filter does not show leaves the grid after the answer, with a notice that it was saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the grid of orders confirmed or delivered, where a new order (Quoted) does not belong
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: a beech stool is created in its new row
      // THEN: after the answer it leaves the grid and a notice says it was saved
      await expectCreateHiddenByTheFilterLeavesWithANotice({ page, executeQuery })
    }
  )

  // A guard: the refresh must not move the person
  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-008: after an edit is saved, the page scroll and the focused cell are both kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk with thirty orders, scrolled down to the twentieth shelf
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: its amount is edited and saved
      // THEN: the page has not scrolled and the edited cell still has the focus
      await expectScrollAndFocusKeptAfterASave({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-009: a record created by clicking a calendar day shows on that day while unanswered and in the list beside the calendar after the answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk's calendar, whose day click creates an order
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: the 18th is clicked and a pine wardrobe created while the create is held
      // THEN: a saving event on the 18th; after the answer, the event and the list entry
      await expectCalendarCreateShownOnItsDayThenInTheList({ page, executeQuery })
    }
  )

  // ROWS-010 to -016 (DEC-1667 amendment 2). -016 is not implemented, so it is not a step of the
  // regression.
  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-010: an edit that takes a record out of a filtered grid and list removes it from both after the answer, with a notice in the grid that it was saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the quoted orders, in a grid to edit in and a list beside it
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: the oak table's status is set to Confirmed in the grid
      // THEN: after the answer it has left the grid (with a notice) and the list
      await expectEditLeavingTheFilterLeavesEveryFilteredList({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-011: after an edit, the grid shows the field the server computed from the saved record, with no list read again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the quoted orders' grid, whose total (the amount with 20% added) the server computes
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: the oak table's amount is set to 30
      // THEN: its total reads 36.0 from the answer, and no list was read again
      await expectComputedFieldFromTheAnswerWithNoRead({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-012: an edit of the field a list is sorted by moves the record to its new place in that list after the answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the quoted orders' list by due date, the oak table first
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: the oak table's due date is moved after the ash sideboard's in the grid
      // THEN: the list shows the ash sideboard first
      await expectEditMovingTheSortReordersTheList({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-013: a record its writer hands to someone else under a rule showing her only her own leaves her grid and list after the answer, with a notice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: Maya's jobs, which a row rule shows her only while they are hers
      await startServerWithSchema(JOB_BOARD_APP)
      // WHEN: she writes Jonah into the oak doors' assignee
      // THEN: the job leaves her grid (with a notice) and her list, and no document loads
      await expectRowLostToARowRuleLeavesEveryList({
        page,
        executeQuery,
        createAuthenticatedUser,
        signIn,
      })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-014: an edit in the grid shows in the record drawer open on that record beside it, before the answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the orders' grid beside a drawer open on the oak table
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: its title is changed in the grid while the save is held
      // THEN: the drawer reads the new title before the answer, and after it
      await expectGridEditChangesTheOpenDrawer({ page, executeQuery })
    }
  )

  // The drawer's own write reaches the grid beside it
  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-015: a write from the record drawer footer shows in the grid beside the drawer, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the orders' grid beside a drawer open on the oak table, Quoted
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: the drawer's Confirm order is pressed
      // THEN: the grid's status cell reads Confirmed, with no document loaded
      await expectDrawerActionChangesTheGridBehindIt({ page, executeQuery })
    }
  )

  test.fixme(
    'APP-PAGES-WRITE-REFRESH-ROWS-016: putting the focus in an editable cell fetches the page write runtime before any write is made',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk, open and untouched: no write runtime fetched
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: a person clicks into the oak table's amount cell
      // THEN: the write runtime is fetched, and no write was sent
      await expectFocusWarmsTheWriteRuntime({ page, executeQuery })
    }
  )

  // The save's answer names the chosen record, laid over the row with no read
  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-017: after a relationship cell edit, the grid shows the chosen record by its display field, from the answer with no read, and the same after a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the quoted orders' grid, whose customer column names each customer
      // (the oak table's is Atelier Morel, the ash sideboard has none)
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: the oak table's customer is changed to Brasserie Caron in the grid,
      // then the ash sideboard's is set to Atelier Morel
      // THEN: each cell reads the name just chosen, with no record read after the
      // answer and no document loaded, and a reload shows the same names
      await expectRelationshipLabelFromTheAnswerWithNoRead({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-018: an event dragged to another day on the calendar shows in the count beside it from the write’s own answer, with the live connection silent and no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Élodie, signed in, on the workshop schedule: the oak staircase due on
      // the 10th, no job due on delivery day (the 24th), and her live connection silent
      await startServerWithSchema(WORKSHOP_APP)
      await createAuthenticatedUser(ELODIE)
      // WHEN: she drags the staircase to the 24th on the calendar
      // THEN: the calendar shows it on the 24th, the count of jobs due on delivery
      // day reads 1, the drop was sent once and no document was loaded
      await expectCalendarDragReachesTheCountWithTheConnectionSilent({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-019: a timeline bar resized to a new end shows in the count beside it from the write’s own answer, with the live connection silent and no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Élodie, signed in, on the workshop plan: the oak staircase runs from
      // 1 to 10 April, no job ends on 13 April, and her live connection is silent
      await startServerWithSchema(WORKSHOP_APP)
      await createAuthenticatedUser(ELODIE)
      // WHEN: she drags the staircase bar's end handle three days and a bit later
      // THEN: the new end, 13 April, is saved, the count of jobs ending on 13 April
      // reads 1, the resize was sent once and no document was loaded
      await expectTimelineResizeReachesTheCountWithTheConnectionSilent({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-020: a gallery card the reader adds to her shortlist shows in the shortlist count beside the gallery from the write’s own answer, with the live connection silent and no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Élodie, signed in, on the wood samples: nothing shortlisted yet, and
      // her live connection silent
      await startServerWithSchema(WORKSHOP_APP)
      await createAuthenticatedUser(ELODIE)
      // WHEN: she presses Shortlist on the smoked oak card
      // THEN: the card offers to remove it, her pick is saved, the shortlisted count
      // reads 1, the pick was sent once and no document was loaded
      await expectGalleryToggleReachesTheCountWithTheConnectionSilent({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-021: a sheet added to a spreadsheet shows in the grid of the same records beside it from the write’s own answer, with the live connection silent and no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Élodie, signed in, on the oak staircase's cutting plan (one sheet),
      // the grid of jobs beside it naming that sheet, and her live connection silent
      await startServerWithSchema(WORKSHOP_APP)
      await createAuthenticatedUser(ELODIE)
      // WHEN: she adds a sheet to the plan
      // THEN: the plan shows a second tab and saves it, the grid names Sheet1 and
      // Sheet2 for the staircase, the batch was sent once and no document was loaded
      await expectSheetChangeReachesTheGridWithTheConnectionSilent({ page, executeQuery })
    }
  )

  // ROWS-022 to -025: a board's badges are the server's counts (DEC-1761), and
  // the reader's own write moves them as it moves the card.
  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-022: the reader’s own delete lowers the deleted card’s column badge by one as the card leaves the board, and after the answer the badge equals the database count with no list read again and no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk, two orders under Confirmed on the board (the walnut counter one of them)
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: she deletes the walnut counter from the grid while the delete is held
      // THEN: its card leaves and the Confirmed badge reads 1 before the answer, and
      // after it the badge is the database's count, with no read and no document load
      await expectOwnDeleteLowersItsColumnBadge({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-023: while the reader’s own status edit is unanswered, the card stands in its new column and both column badges count it there, and after the answer both equal the database counts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk, the oak table alone under Quoted and two orders under Confirmed
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: she sets the oak table to Confirmed in the grid while the save is held
      // THEN: the Quoted badge reads 0 and the Confirmed badge 3 before the answer,
      // and both are the database's counts after it, with no document load
      await expectOwnMoveMovesBothBadges({ page, executeQuery })
    }
  )

  // A guard: a create shows on the board after the answer, and its column counts it once
  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-024: the reader’s own create leaves the board and its badges as they were while unanswered, and after the answer its column shows the card and its badge equals the database count',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order desk, one order under Quoted
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: she creates a cherry bookcase in the grid's new row while the create is held
      // THEN: the board is unchanged before the answer; after it the card is under
      // Quoted and the badge reads the database's count, 2, with no document load
      await expectOwnCreateCountsInItsColumnAfterTheAnswer({ page, executeQuery })
    }
  )

  // A guard: a board whose filter the edit leaves is read again, its badge with it
  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-025: the reader’s own edit that takes a card off a filtered board removes the card after the answer and lowers its column badge to the database count',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the board of orders not delivered yet, two orders under Confirmed
      await startServerWithSchema(ORDER_DESK_APP)
      // WHEN: she sets the walnut counter to Delivered in the grid beside the board
      // THEN: its card leaves the board and the Confirmed badge reads the database's
      // count, 1, with no document load
      await expectOwnEditTakingACardOffTheBoardLowersItsBadge({ page, executeQuery })
    }
  )

  // The file's ONE regression: every criterion above, on one boot, each step
  // starting from the same morning (resetDesk).
  test(
    'APP-PAGES-WRITE-REFRESH-ROWS-REGRESSION: a morning at a joinery order desk, every edit, delete and create in one element shows in every list of the page, at once where it can, with no document loaded',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      await startServerWithSchema(ORDER_DESK_APP)
      const desk = { page, executeQuery }

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-001: a grid edit shows in the grid and the list before the answer', async () => {
        await expectGridEditShownEverywhereBeforeTheAnswer(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-002: a status edit moves the board card before the answer', async () => {
        await expectStatusEditMovesTheCardBeforeTheAnswer(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-003: a date edit moves the calendar event before the answer', async () => {
        await expectDateEditMovesTheEventBeforeTheAnswer(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-004: a rename shows in the gallery and the picker before the answer', async () => {
        await expectRenameShownInGalleryAndPickerBeforeTheAnswer(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-005: a delete leaves every list before the answer', async () => {
        await expectDeleteLeavesEveryListBeforeTheAnswer(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-006: a create shows only in its opener until the answer', async () => {
        await expectCreateShownOnlyInItsOpenerUntilTheAnswer(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-007: a create the filter hides leaves with a notice', async () => {
        await expectCreateHiddenByTheFilterLeavesWithANotice(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-008: scroll and focus are kept after a save', async () => {
        await expectScrollAndFocusKeptAfterASave(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-009: a calendar create shows on its day, then in the list', async () => {
        await expectCalendarCreateShownOnItsDayThenInTheList(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-010: an edit taking a record out of a filter leaves the grid and the list, with a notice', async () => {
        await expectEditLeavingTheFilterLeavesEveryFilteredList(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-011: a computed field shows from the answer, with no read', async () => {
        await expectComputedFieldFromTheAnswerWithNoRead(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-012: an edit of the sort field reorders the list', async () => {
        await expectEditMovingTheSortReordersTheList(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-014: a grid edit shows in the open drawer before the answer', async () => {
        await expectGridEditChangesTheOpenDrawer(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-015: a write from the drawer footer shows in the grid beside it', async () => {
        await expectDrawerActionChangesTheGridBehindIt(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-017: a relationship cell edit shows the chosen record by name, from the answer with no read', async () => {
        await expectRelationshipLabelFromTheAnswerWithNoRead(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-022: her own delete lowers its board column badge with the card, and no list reads again', async () => {
        await expectOwnDeleteLowersItsColumnBadge(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-023: her own status edit moves one between both column badges before the answer', async () => {
        await expectOwnMoveMovesBothBadges(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-024: her own create counts in its board column once answered', async () => {
        await expectOwnCreateCountsInItsColumnAfterTheAnswer(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-025: her own edit taking a card off a filtered board lowers its badge', async () => {
        await expectOwnEditTakingACardOffTheBoardLowersItsBadge(desk)
      })

      // A reboot step: a row rule needs a signed-in reader, so the job board boots on its own
      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-013: a record handed to someone else leaves her grid and list, with a notice', async () => {
        await startServerWithSchema(JOB_BOARD_APP, { freshDatabase: true })
        await expectRowLostToARowRuleLeavesEveryList({
          page,
          executeQuery,
          createAuthenticatedUser,
          signIn,
        })
      })

      // A reboot: the signed-in workshop, its live connection held silent in each step
      await startServerWithSchema(WORKSHOP_APP, { freshDatabase: true })
      await createAuthenticatedUser(ELODIE)
      const workshop = { page, executeQuery }

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-018: a calendar drop shows in the count beside it from the write’s own answer, with the live connection silent', async () => {
        await expectCalendarDragReachesTheCountWithTheConnectionSilent(workshop)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-019: a timeline resize shows in the count beside it from the write’s own answer, with the live connection silent', async () => {
        await expectTimelineResizeReachesTheCountWithTheConnectionSilent(workshop)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-020: a gallery shortlist toggle shows in the shortlist count from the write’s own answer, with the live connection silent', async () => {
        await expectGalleryToggleReachesTheCountWithTheConnectionSilent(workshop)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ROWS-021: a sheet added to a spreadsheet shows in the grid beside it from the write’s own answer, with the live connection silent', async () => {
        await expectSheetChangeReachesTheGridWithTheConnectionSilent(workshop)
      })
    }
  )
})
