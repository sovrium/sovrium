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
  recordRequests,
  silenceLiveConnection,
  TOAST,
} from './_write-refresh'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the write-refresh contract, writes of many records: a bulk
 * change, a bulk delete and an import show in every element of the page.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/write-refresh/bulk-imports-and-uploads.md
 *   → US-PAGES-DATA-LOADING-WRITE-REFRESH-BULK-IMPORTS-AND-UPLOADS
 * Decision: DEC-1667
 *
 * The board, the list and the count beside the grid follow a bulk action or an import, not the grid
 * alone.
 *
 * IMPORTS-004 and -005 boot the same stocktake signed in, with the page's live connection held
 * silent, so only the write's own answer can bring the new orders to the list and the count. Both
 * are one write of the page's write runtime, so the write's answer refreshes the list and the
 * count; the import is a guard.
 *
 * Boots: the stocktake page alone, for IMPORTS-001 to -003; the signed-in
 * stocktake for IMPORTS-004 and -005. The regression boots the first, then the
 * second as a reboot step.
 */

const STOCKTAKE_APP = {
  name: 'stocktake-bulk',
  tables: [
    {
      id: 1,
      name: 'orders',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['Quoted', 'Delivered'],
          default: 'Quoted',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'stocktake',
      path: '/stocktake',
      meta: { lang: 'en-GB', title: 'Stocktake', description: 'Every order at once' },
      components: [
        { type: 'button', content: 'Import', action: { action: 'openImport', table: 'orders' } },
        {
          type: 'table',
          dataSource: { table: 'orders', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Order' },
            { field: 'status', label: 'Status' },
          ],
          selection: { mode: 'multiple', showCheckboxes: true },
          bulkActions: [
            {
              label: 'Mark delivered',
              action: {
                type: 'crud',
                operation: 'update',
                table: 'orders',
                data: { status: 'Delivered' },
              },
            },
            {
              label: 'Delete selected',
              action: { type: 'crud', operation: 'delete', table: 'orders' },
            },
          ],
        },
        {
          type: 'list',
          props: { 'data-testid': 'orders-list' },
          dataSource: { table: 'orders', sort: [{ field: 'title', direction: 'asc' }] },
          listDisplay: { itemTemplate: { title: '$record.title' } },
        },
        {
          type: 'kanban',
          dataSource: { table: 'orders' },
          kanbanGroupBy: { field: 'status' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
        },
        {
          type: 'kpi',
          label: 'Delivered',
          props: { 'data-testid': 'delivered-count' },
          dataSource: {
            table: 'orders',
            filter: [{ field: 'status', operator: 'eq', value: 'Delivered' }],
          },
          kpiAggregate: { function: 'count' },
        },
        {
          type: 'kpi',
          label: 'Orders',
          props: { 'data-testid': 'order-count' },
          dataSource: { table: 'orders' },
          kpiAggregate: { function: 'count' },
        },
      ],
    },
  ],
} as const

/**
 * The same stocktake, signed in (IMPORTS-004, -005): a signed-in page holds a
 * live connection, and these criteria hold it SILENT (`silenceLiveConnection`),
 * so the list and the count can only show the new orders from the write's own
 * answer, never from the server echoing the change back.
 */
const SIGNED_IN_STOCKTAKE_APP = {
  name: 'stocktake-signed-in',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        delete: 'authenticated',
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['Quoted', 'Delivered'],
          default: 'Quoted',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'stocktake',
      path: '/stocktake',
      access: 'authenticated',
      meta: { lang: 'en-GB', title: 'Stocktake', description: 'Every order at once' },
      components: [
        { type: 'button', content: 'Import', action: { action: 'openImport', table: 'orders' } },
        {
          type: 'table',
          dataSource: { table: 'orders', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Order', editable: true },
            { field: 'status', label: 'Status', editable: true },
          ],
        },
        {
          type: 'list',
          props: { 'data-testid': 'orders-list' },
          dataSource: { table: 'orders', sort: [{ field: 'title', direction: 'asc' }] },
          listDisplay: { itemTemplate: { title: '$record.title' } },
        },
        {
          type: 'kpi',
          label: 'Orders',
          props: { 'data-testid': 'order-count' },
          dataSource: { table: 'orders' },
          kpiAggregate: { function: 'count' },
        },
      ],
    },
  ],
} as const

const NOAH = {
  name: 'Noah Girard',
  email: 'noah@workshop.example',
  password: 'Noah-Workshop-2026!',
}

async function resetStocktake(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery('DELETE FROM orders')
  await executeQuery(
    `INSERT INTO orders (id, title, status) VALUES
      (201, 'Ash coffee table', 'Quoted'),
      (202, 'Birch cabinet', 'Quoted'),
      (203, 'Cedar bench', 'Quoted')`
  )
}

const ordersList = (page: Page): Locator => page.getByTestId('orders-list')
const column = (page: Page, status: string): Locator =>
  page.locator(`[data-component="kanban"] [data-column="${status}"]`)
const figure = (page: Page, testId: string): Locator =>
  page.getByTestId(testId).locator('[data-role="kpi-value"]')

/** Select the first two orders of the grid (by title: the ash table and the birch cabinet). */
async function selectFirstTwo(page: Page): Promise<void> {
  await page.goto('/stocktake')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(figure(page, 'order-count')).toHaveText('3')
  const checkboxes = page.locator('tbody input[type="checkbox"]')
  await checkboxes.nth(0).check()
  await checkboxes.nth(1).check()
}

interface Stocktake {
  readonly page: Page
  readonly executeQuery: ExecuteQueryFn
}

// ─── Criteria ───────────────────────────────────────────────────────────────

async function expectBulkChangeShowsEverywhere({ page, executeQuery }: Stocktake): Promise<void> {
  await resetStocktake(executeQuery)
  await selectFirstTwo(page)
  await expect(figure(page, 'delivered-count')).toHaveText('0')
  const held = await holdWrite(page, /\/api\/tables\/orders\/records\/bulk-update$/, 'POST')

  await page.getByRole('button', { name: 'Mark delivered' }).click()
  await expectWriteSent(held)

  // While the change is held: both cards are under Delivered, the count is not changed yet
  await expect(column(page, 'Delivered').getByText('Ash coffee table')).toBeVisible()
  await expect(column(page, 'Delivered').getByText('Birch cabinet')).toBeVisible()
  await expect(column(page, 'Quoted').getByText('Cedar bench')).toBeVisible()
  await expect(figure(page, 'delivered-count')).toHaveText('0')

  held.release()
  await expect(figure(page, 'delivered-count')).toHaveText('2')
}

async function expectBulkDeleteUndoneInOneGo({ page, executeQuery }: Stocktake): Promise<void> {
  await resetStocktake(executeQuery)
  await selectFirstTwo(page)
  const held = await holdWrite(page, /\/api\/tables\/orders\/records\/bulk-delete$/, 'POST')

  // A bulk delete asks before it runs; the write leaves on the answer
  const bar = page.locator('[data-slot="data-table-bulk-actions"]')
  await bar.getByRole('button', { name: 'Delete selected', exact: true }).click()
  await expect(bar).toContainText('Delete 2 records?')
  await bar.getByRole('button', { name: 'Delete selected', exact: true }).click()
  await expectWriteSent(held)
  // While the delete is held, both have left the list beside the grid
  await expect(ordersList(page).getByText('Ash coffee table')).toHaveCount(0)
  await expect(ordersList(page).getByText('Birch cabinet')).toHaveCount(0)
  await expect(ordersList(page).getByText('Cedar bench')).toBeVisible()

  held.release()
  const notice = page.locator(TOAST).filter({ hasText: '2 records deleted.' })
  await expect(notice).toBeVisible()
  await notice.getByRole('button', { name: 'Undo' }).click()

  await expect(ordersList(page).getByText('Ash coffee table')).toBeVisible()
  await expect(ordersList(page).getByText('Birch cabinet')).toBeVisible()
  await expect
    .poll(
      async () => (await executeQuery('SELECT id FROM orders WHERE deleted_at IS NULL')).rows.length
    )
    .toBe(3)
}

async function expectImportShowsEverywhere({ page, executeQuery }: Stocktake): Promise<void> {
  await resetStocktake(executeQuery)
  await page.goto('/stocktake')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(figure(page, 'order-count')).toHaveText('3')
  const documents = countDocumentLoads(page)

  await page.getByRole('button', { name: 'Import', exact: true }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByText(/upload.*csv|browse/i).click()
  await (
    await chooser
  ).setFiles({
    name: 'orders.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('title,status\nDouglas fir shed,Quoted\nElm side table,Quoted\n'),
  })
  await page.getByRole('button', { name: /^(next|continue)$/i }).click()
  await page.getByRole('button', { name: /^import without/i }).click()

  // Positive control: the import wrote both rows, so a stale list is a refresh gap
  await expect
    .poll(
      async () =>
        (await executeQuery('SELECT id FROM orders WHERE deleted_at IS NULL')).rows.length,
      {
        timeout: 15_000,
      }
    )
    .toBe(5)
  await expect(ordersList(page).getByText('Douglas fir shed')).toBeVisible()
  await expect(ordersList(page).getByText('Elm side table')).toBeVisible()
  await expect(figure(page, 'order-count')).toHaveText('5')
  expect(documents.loads()).toBe(0)
}

/** Count the orders the database holds, so a stale element is a refresh gap, not a lost write. */
async function ordersStored(executeQuery: ExecuteQueryFn): Promise<number> {
  return (await executeQuery('SELECT id FROM orders WHERE deleted_at IS NULL')).rows.length
}

/** A write creating orders: a batch create, a chunk of an import, or one create. */
const isOrdersCreate = (request: Request): boolean =>
  request.method() === 'POST' &&
  new URL(request.url()).pathname.startsWith('/api/tables/orders/records')

/**
 * The question the import dialog asks when the reader leaves the preview:
 * which field each column of the file is. It is a POST under the records
 * route, yet it writes nothing, which the import criterion asserts itself.
 */
const isColumnsQuestion = (request: Request): boolean =>
  request.method() === 'POST' &&
  new URL(request.url()).pathname === '/api/tables/orders/records/import/columns'

/**
 * A write of an import: every POST that may create orders but that one
 * question. Left out by its address, never by a missing mutation id, so a
 * second send, a batch or a single create still counts, with or without one.
 */
const isImportWrite = (request: Request): boolean =>
  isOrdersCreate(request) && !isColumnsQuestion(request)

/** Open the signed-in stocktake with its live connection silent; resolves once all three orders show. */
async function openSilentStocktake(page: Page): Promise<void> {
  const live = await silenceLiveConnection(page)
  await page.goto('/stocktake')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(ordersList(page).getByText('Cedar bench')).toBeVisible()
  await expect(figure(page, 'order-count')).toHaveText('3')
  // Positive control: the page reached for its live connection, which stays silent
  await expect.poll(() => live.opened()).toBeGreaterThan(0)
}

async function expectPasteReachesTheListWithTheConnectionSilent({
  page,
  executeQuery,
}: Stocktake): Promise<void> {
  await resetStocktake(executeQuery)
  await openSilentStocktake(page)
  const documents = countDocumentLoads(page)
  const writes = recordRequests(page, isOrdersCreate)
  // Two orders copied from a spreadsheet, a header row first
  await page.evaluate((text) => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: async () => text },
    })
  }, 'title\tstatus\nDouglas fir shed\tQuoted\nElm side table\tQuoted\n')

  // Noah clicks in the grid and pastes them, then confirms the preview
  await page.locator('[data-component="data-table"] td[data-field="title"]').first().click()
  await page.keyboard.press('ControlOrMeta+V')
  const preview = page.getByRole('dialog')
  await expect(preview).toContainText('Douglas fir shed')
  await preview.getByRole('button', { name: 'Paste', exact: true }).click()

  // Both orders were written
  await expect.poll(() => ordersStored(executeQuery)).toBe(5)
  // The list beside the grid and the count show them, from the write's own answer
  await expect(ordersList(page).getByText('Douglas fir shed')).toBeVisible()
  await expect(ordersList(page).getByText('Elm side table')).toBeVisible()
  await expect(figure(page, 'order-count')).toHaveText('5')
  expect(writes.all(), 'the paste was not sent as one write').toHaveLength(1)
  expect(documents.loads(), 'a document was loaded after the paste').toBe(0)
}

async function expectImportReachesTheListWithTheConnectionSilent({
  page,
  executeQuery,
}: Stocktake): Promise<void> {
  await resetStocktake(executeQuery)
  await openSilentStocktake(page)
  const documents = countDocumentLoads(page)
  const writes = recordRequests(page, isImportWrite)

  await page.getByRole('button', { name: 'Import', exact: true }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByText(/upload.*csv|browse/i).click()
  await (
    await chooser
  ).setFiles({
    name: 'orders.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('title,status\nDouglas fir shed,Quoted\nElm side table,Quoted\n'),
  })

  // Leaving the preview asks the server which field each column is
  const answered = page.waitForResponse((response) => isColumnsQuestion(response.request()))
  await page.getByRole('button', { name: /^(next|continue)$/i }).click()
  expect((await answered).status(), 'the question about the columns was not answered').toBe(200)
  // The question wrote nothing: the three orders are still the only ones stored
  expect(await ordersStored(executeQuery), 'the question before the import wrote orders').toBe(3)
  expect(writes.all(), 'a write left before the import was pressed').toHaveLength(0)

  await page.getByRole('button', { name: /^import without/i }).click()

  // Both orders were written
  await expect.poll(() => ordersStored(executeQuery), { timeout: 15_000 }).toBe(5)
  // The list beside the grid and the count show them, from the write's own answer
  await expect(ordersList(page).getByText('Douglas fir shed')).toBeVisible()
  await expect(ordersList(page).getByText('Elm side table')).toBeVisible()
  await expect(figure(page, 'order-count')).toHaveText('5')
  expect(writes.all(), 'the import of two orders was not sent as one write').toHaveLength(1)
  expect(documents.loads(), 'a document was loaded after the import').toBe(0)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-WRITE-REFRESH-BULK-IMPORTS-AND-UPLOADS: A bulk change or an import shows in every element of the page', () => {
  test(
    'APP-PAGES-WRITE-REFRESH-IMPORTS-001: a bulk change of the grid selection moves the selected cards on the board beside it while unanswered, and the count of delivered orders shows the new figure after the answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the stocktake page, two orders selected in the grid
      await startServerWithSchema(STOCKTAKE_APP)
      // WHEN: they are marked delivered while the change is held
      // THEN: both cards are under Delivered before the answer, the count reads 2 after it
      await expectBulkChangeShowsEverywhere({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-IMPORTS-002: a bulk delete of the grid selection removes the records from the list beside it while unanswered, and one Undo puts them all back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the stocktake page, two orders selected in the grid
      await startServerWithSchema(STOCKTAKE_APP)
      // WHEN: they are deleted, then Undo is pressed
      // THEN: they leave the list before the answer, and one Undo brings both back
      await expectBulkDeleteUndoneInOneGo({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-IMPORTS-003: a spreadsheet import shows the imported rows in the list beside the grid and the new count, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the stocktake page, three orders
      await startServerWithSchema(STOCKTAKE_APP)
      // WHEN: a spreadsheet of two orders is imported
      // THEN: the list shows them and the count reads 5, no document loaded
      await expectImportShowsEverywhere({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-IMPORTS-004: rows pasted into the grid from a spreadsheet show in the list beside it and in the count from the write’s own answer, with the live connection silent and no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Noah, signed in, on the stocktake (three orders), his live connection silent
      await startServerWithSchema(SIGNED_IN_STOCKTAKE_APP)
      await createAuthenticatedUser(NOAH)
      // WHEN: he pastes two orders copied from a spreadsheet into the grid and confirms
      // THEN: both are stored, the list shows them and the count reads 5, from one
      // write and with no document loaded
      await expectPasteReachesTheListWithTheConnectionSilent({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-IMPORTS-005: a spreadsheet import shows the imported rows in the list beside the grid and in the count from the write’s own answer, with the live connection silent and no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Noah, signed in, on the stocktake (three orders), his live connection silent
      await startServerWithSchema(SIGNED_IN_STOCKTAKE_APP)
      await createAuthenticatedUser(NOAH)
      // WHEN: he imports a spreadsheet file of two orders
      // THEN: both are stored, the list shows them and the count reads 5, from one
      // write and with no document loaded
      await expectImportReachesTheListWithTheConnectionSilent({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-IMPORTS-REGRESSION: a stocktake at the workshop, many orders changed, deleted and imported at once show everywhere on the page',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      await startServerWithSchema(STOCKTAKE_APP)
      const stocktake = { page, executeQuery }

      await test.step('APP-PAGES-WRITE-REFRESH-IMPORTS-001: a bulk change shows on the board and the count', async () => {
        await expectBulkChangeShowsEverywhere(stocktake)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-IMPORTS-002: a bulk delete is undone in one go', async () => {
        await expectBulkDeleteUndoneInOneGo(stocktake)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-IMPORTS-003: an import shows in the list and the count', async () => {
        await expectImportShowsEverywhere(stocktake)
      })

      // Reboot: the same stocktake, signed in, its live connection held silent
      await startServerWithSchema(SIGNED_IN_STOCKTAKE_APP)
      await createAuthenticatedUser(NOAH)

      await test.step('APP-PAGES-WRITE-REFRESH-IMPORTS-004: a paste shows in the list and the count with the live connection silent', async () => {
        await expectPasteReachesTheListWithTheConnectionSilent(stocktake)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-IMPORTS-005: an import shows in the list and the count with the live connection silent', async () => {
        await expectImportReachesTheListWithTheConnectionSilent(stocktake)
      })
    }
  )
})
