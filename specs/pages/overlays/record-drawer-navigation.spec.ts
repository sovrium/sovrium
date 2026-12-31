/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Browser, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a record drawer's navigation
 *
 * User Story: US-PAGES-OVERLAYS-RECORD-DRAWER-NAVIGATION
 * Source: src/domain/models/app/pages/components/component-types/overlays/drawer.ts → navigation
 *
 * An orders grid sorted by reference, filtered to open orders: Previous and
 * Next must step through THAT list — its order and its filter — not the
 * table. Order 102 is closed and must be skipped. Each step is asserted in the
 * address as well as in the drawer, since the address is what makes it a link.
 */

const ORDERS_SEED = [
  "INSERT INTO orders (id, reference, client, status) VALUES (100, 'ORD-0412', 'Atelier Rousseau', 'open')",
  "INSERT INTO orders (id, reference, client, status) VALUES (101, 'ORD-0413', 'Maison Lefort', 'open')",
  "INSERT INTO orders (id, reference, client, status) VALUES (102, 'ORD-0414', 'Papeterie Morel', 'closed')",
  "INSERT INTO orders (id, reference, client, status) VALUES (103, 'ORD-0415', 'Encres Duval', 'open')",
]

const ordersApp = {
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', type: 'single-line-text' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Open orders' },
      components: [
        {
          type: 'table',
          dataSource: {
            table: 'orders',
            filter: [{ field: 'status', operator: 'eq' as const, value: 'open' }],
            sort: [{ field: 'reference', direction: 'asc' as const }],
          },
          columns: [{ field: 'reference', label: 'Reference' }],
          onRowClick: { action: 'openSheet' as const, component: 'order-drawer' },
        },
        {
          type: 'sheet',
          id: 'order-drawer',
          role: 'region' as const,
          props: { title: 'Order' },
          dataSource: { table: 'orders' },
          recordFields: [
            { name: 'reference', type: 'single-line-text' as const, label: 'Reference' },
            { name: 'client', type: 'single-line-text' as const, label: 'Client' },
          ],
          navigation: { siblings: true, fullPage: '/orders/$record.id' },
        },
      ],
    },
    {
      name: 'order',
      path: '/orders/:id',
      meta: { lang: 'en-GB', title: 'Order', description: 'One order' },
      components: [{ type: 'text', element: 'h1', content: 'Order page' }],
    },
  ],
}

/** One courier, so the couriers grids of the all-orders page draw a row. */
const COURIERS_SEED = ["INSERT INTO couriers (id, name) VALUES (1, 'Coursiers Lavallois')"]

/** The order drawer, the same on both desks: the id each desk's grid opens. */
const orderDrawer = {
  type: 'sheet' as const,
  id: 'order-drawer',
  role: 'region' as const,
  props: { title: 'Order' },
  dataSource: { table: 'orders' },
  recordFields: [
    { name: 'reference', type: 'single-line-text' as const, label: 'Reference' },
    { name: 'client', type: 'single-line-text' as const, label: 'Client' },
  ],
  navigation: { siblings: true, fullPage: '/orders/$record.id' },
}

/** A grid of the couriers, which opens nothing: it only stands before the orders grid. */
const couriersGrid = {
  type: 'table' as const,
  dataSource: { table: 'couriers' },
  columns: [{ field: 'name', label: 'Courier' }],
}

/**
 * Two desks over the same orders, each with a grid opening the same drawer.
 * The open-orders desk lists the open orders by reference, ascending; the
 * all-orders desk lists every order by reference, descending, behind two
 * couriers grids. Links on the first desk reach the second in place, with a
 * record in the address.
 */
const twoDesksApp = {
  name: 'order-desk',
  tables: [
    ...ordersApp.tables,
    {
      id: 2,
      name: 'couriers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Open orders' },
      components: [
        {
          type: 'table' as const,
          dataSource: {
            table: 'orders',
            filter: [{ field: 'status', operator: 'eq' as const, value: 'open' }],
            sort: [{ field: 'reference', direction: 'asc' as const }],
          },
          columns: [{ field: 'reference', label: 'Reference' }],
          onRowClick: { action: 'openSheet' as const, component: 'order-drawer' },
        },
        {
          type: 'link' as const,
          content: 'Papeterie Morel among all orders',
          props: { href: '/all-orders?record=102' },
        },
        {
          type: 'link' as const,
          content: 'Encres Duval among all orders',
          props: { href: '/all-orders?record=103' },
        },
        orderDrawer,
      ],
    },
    {
      name: 'all-orders',
      path: '/all-orders',
      meta: { lang: 'en-GB', title: 'All orders', description: 'Every order' },
      components: [
        couriersGrid,
        couriersGrid,
        {
          type: 'table' as const,
          dataSource: {
            table: 'orders',
            sort: [{ field: 'reference', direction: 'desc' as const }],
          },
          columns: [{ field: 'reference', label: 'Reference' }],
          onRowClick: { action: 'openSheet' as const, component: 'order-drawer' },
        },
        orderDrawer,
      ],
    },
    ...ordersApp.pages.filter((page) => page.name === 'order'),
  ],
}

/**
 * The order desk a colleague also works on (`-008` to `-010`): the same open-orders grid, now
 * showing each order's client, read by signed-in staff, whose open page follows changes made
 * elsewhere over its connection (a visitor's page does not, `APP-PAGES-ROW-EVENTS-012`).
 */
const sharedDeskApp = {
  ...ordersApp,
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      ...ordersApp.tables[0]!,
      permissions: {
        read: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      ...ordersApp.pages[0]!,
      components: [
        {
          ...ordersApp.pages[0]!.components[0]!,
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'client', label: 'Client' },
          ],
        },
        ordersApp.pages[0]!.components[1]!,
      ],
    },
    ordersApp.pages[1]!,
  ],
}

/** The order clerk who reads the desk, and the colleague who changes orders from her own. */
const CLERK = {
  email: 'nadia@order-desk.example',
  password: 'Comptoir-2026!',
  name: 'Nadia Benali',
}
const COLLEAGUE = {
  email: 'hugo@order-desk.example',
  password: 'Comptoir-2026!',
  name: 'Hugo Perrin',
}

/**
 * The colleague at her own desk: a second browser context signed in as her, as
 * `APP-PAGES-ROW-EVENTS-001` does. Her writes go through the records API and
 * carry no mutation id of the clerk's page, so to the clerk they are someone
 * else's change. The caller closes her.
 */
async function colleagueAt(page: Page, browser: Browser) {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: COLLEAGUE.email, password: COLLEAGUE.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return {
    changeOrder: async (id: number, fields: Record<string, string>) => {
      const response = await context.request.patch(`/api/tables/orders/records/${id}`, {
        data: { fields },
      })
      expect(response.ok(), `the colleague's change of order ${id}`).toBe(true)
    },
    deleteOrder: async (id: number) => {
      const response = await context.request.delete(`/api/tables/orders/records/${id}`)
      expect(response.ok(), `the colleague's delete of order ${id}`).toBe(true)
    },
    close: () => context.close(),
  }
}

/** Plant a marker a swap keeps and a document load drops. */
const markDocument = (page: Page) =>
  page.evaluate(() => {
    ;(window as unknown as { __deskMarker?: number }).__deskMarker = 1
  })

/** Whether the document the marker was planted in is still the one on screen. */
const sameDocument = (page: Page) =>
  page.evaluate(() => (window as unknown as { __deskMarker?: number }).__deskMarker === 1)

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-NAVIGATION: Record drawer navigation', () => {
  test(
    'APP-PAGES-DRAWER-NAVIGATION-001: should step to the next and previous rows of the opening list, in its order and filter, with the address following',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: three open orders and a closed one between them
      await startServerWithSchema(ordersApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.goto('/orders')

      // WHEN: the reader opens ORD-0413 and presses Next
      await page.getByRole('row', { name: /ORD-0413/ }).click()
      const drawer = page.getByRole('region', { name: 'Order' })
      // The drawer is editable here, so a field's value is its control's value.
      const client = drawer.locator('[name="client"]')
      await expect(client).toHaveValue('Maison Lefort')
      await drawer.getByRole('button', { name: 'Next' }).click()

      // THEN: the closed ORD-0414 is skipped and ORD-0415 is shown
      await expect(client).toHaveValue('Encres Duval')
      await expect(page).toHaveURL(/[?&]record=103(&|$)/)

      // AND: Next is disabled on the last row, and Previous goes back
      await expect(drawer.getByRole('button', { name: 'Next' })).toBeDisabled()
      await drawer.getByRole('button', { name: 'Previous' }).click()
      await expect(client).toHaveValue('Maison Lefort')
    }
  )

  test(
    'APP-PAGES-DRAWER-NAVIGATION-002: should link to the record’s full page from the drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the drawer open on ORD-0412
      await startServerWithSchema(ordersApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.goto('/orders?record=100')

      // WHEN: the reader follows "Open full page"
      await page
        .getByRole('region', { name: 'Order' })
        .getByRole('link', { name: 'Open full page' })
        .click()

      // THEN: the order's own page is open
      await expect(page).toHaveURL(/\/orders\/100$/)
      await expect(page.getByRole('heading', { name: 'Order page' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DRAWER-NAVIGATION-003: should hold Previous and Next in the sheet header beside its title, and say there where the record stands in the opening list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: three open orders listed by reference, and a closed one the list leaves out
      await startServerWithSchema(ordersApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.goto('/orders')

      // WHEN: the reader opens ORD-0413, the second row of the list
      await page.getByRole('row', { name: /ORD-0413/ }).click()
      const drawer = page.getByRole('region', { name: 'Order' })
      const header = drawer.locator('[data-slot="sheet-header"]')

      // THEN: the header holds the title, then Previous and Next, ahead of the record's fields
      await expect(header.locator('[data-slot="sheet-title"]')).toHaveText('Order')
      const navigation = header.getByRole('navigation', { name: 'Record navigation' })
      await expect(navigation.getByRole('button', { name: 'Previous' })).toBeEnabled()
      await expect(navigation.getByRole('button', { name: 'Next' })).toBeEnabled()

      // AND: the header says where the record stands in the list the drawer was opened from
      const position = header.locator('[data-slot="sheet-description"]')
      await expect(position).toHaveText('2 of 3')

      // WHEN: she steps to the next order
      await navigation.getByRole('button', { name: 'Next' }).click()

      // THEN: the position follows her, and the closed order was never counted
      await expect(drawer.locator('[name="client"]')).toHaveValue('Encres Duval')
      await expect(position).toHaveText('3 of 3')
      await expect(navigation.getByRole('button', { name: 'Next' })).toBeDisabled()
    }
  )

  // ── A drawer opened from its address (DEC-1812 point 2) ──
  //
  // A shared link or a reload carries `?record=`. The drawer it reopens must be
  // in the state a click on that row gives: the list of the page's grid that
  // opens it, in that grid's order and filter, with its steps and its position.

  test(
    'APP-PAGES-DRAWER-NAVIGATION-004: should step through the opening grid’s list and say where the record stands when the drawer is opened from its address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: three open orders listed by reference, and a closed one the list leaves out
      await startServerWithSchema(ordersApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)

      // WHEN: the reader follows a link to ORD-0413, the second row of the list
      await page.goto('/orders?record=101')
      const drawer = page.getByRole('region', { name: 'Order' })
      const client = drawer.locator('[name="client"]')
      await expect(client).toHaveValue('Maison Lefort')
      await expect(page.getByRole('row', { name: /ORD-0415/ })).toBeVisible()

      // THEN: the header steps through the grid's list and says where the record stands in it
      const header = drawer.locator('[data-slot="sheet-header"]')
      const navigation = header.getByRole('navigation', { name: 'Record navigation' })
      const position = header.locator('[data-slot="sheet-description"]')
      await expect(position).toHaveText('2 of 3')
      await expect(navigation.getByRole('button', { name: 'Previous' })).toBeEnabled()
      await expect(navigation.getByRole('button', { name: 'Next' })).toBeEnabled()

      // WHEN: she steps to the next order
      await navigation.getByRole('button', { name: 'Next' }).click()

      // THEN: the closed ORD-0414 is skipped, the address follows, and Next is
      // disabled on the last row of the list
      await expect(client).toHaveValue('Encres Duval')
      await expect(page).toHaveURL(/[?&]record=103(&|$)/)
      await expect(position).toHaveText('3 of 3')
      await expect(navigation.getByRole('button', { name: 'Next' })).toBeDisabled()

      // WHEN: she reloads the page on the first order of the list
      await page.goto('/orders?record=100')

      // THEN: Previous is disabled there, and Next leads to the second order
      await expect(client).toHaveValue('Atelier Rousseau')
      await expect(position).toHaveText('1 of 3')
      await expect(navigation.getByRole('button', { name: 'Previous' })).toBeDisabled()
      await navigation.getByRole('button', { name: 'Next' }).click()
      await expect(client).toHaveValue('Maison Lefort')
    }
  )

  test(
    'APP-PAGES-DRAWER-NAVIGATION-005: should open a record the grid does not show from its address with no steps and no position, and nothing fails',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the open orders grid, and ORD-0414, closed, which its filter leaves out
      await startServerWithSchema(ordersApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      const failures: string[] = []
      page.on('pageerror', (error) => failures.push(error.message))

      // WHEN: the reader follows a link to ORD-0414
      await page.goto('/orders?record=102')

      // THEN: the drawer shows it, and the grid behind holds the three open orders
      const drawer = page.getByRole('region', { name: 'Order' })
      await expect(drawer.locator('[name="client"]')).toHaveValue('Papeterie Morel')
      await expect(page.getByRole('row', { name: /ORD-0415/ })).toBeVisible()

      // AND: its navigation is there (the control: the full-page link) …
      const navigation = drawer.getByRole('navigation', { name: 'Record navigation' })
      await expect(navigation.getByRole('link', { name: 'Open full page' })).toBeVisible()

      // … with no steps and no position, since the list does not hold the record
      await expect(navigation.getByRole('button', { name: 'Previous' })).toHaveCount(0)
      await expect(navigation.getByRole('button', { name: 'Next' })).toHaveCount(0)
      await expect(drawer.locator('[data-slot="sheet-description"]')).toHaveCount(0)

      // AND: nothing failed on the page
      expect(failures).toEqual([])
    }
  )

  // ── A sheet reached by its address after the reader moved (DEC-1812 point 2) ──
  //
  // The list a sheet walks is the list of the grid behind it NOW. A list a
  // click or another page handed it earlier, in the same document, is gone
  // once the reader has moved on: the address names the record, and the grid
  // on screen names its place.

  test(
    'APP-PAGES-DRAWER-NAVIGATION-006: should walk the grid on screen when the sheet is reached by its address after a row of another grid was clicked and the sheet closed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the open-orders desk, and an all-orders desk listing every order
      // by reference, descending
      await startServerWithSchema(twoDesksApp)
      for (const statement of [...ORDERS_SEED, ...COURIERS_SEED]) await executeQuery(statement)
      await page.goto('/orders')
      await markDocument(page)

      // AND: the reader opened ORD-0412 from the open orders, then closed the sheet
      await page.getByRole('row', { name: /ORD-0412/ }).click()
      const drawer = page.getByRole('region', { name: 'Order' })
      const client = drawer.locator('[name="client"]')
      await expect(client).toHaveValue('Atelier Rousseau')
      await drawer.getByRole('button', { name: 'Close' }).click()
      await expect(drawer).toBeHidden()

      // WHEN: she follows a link, in place, to the closed ORD-0414 among all orders
      await page.getByRole('link', { name: 'Papeterie Morel among all orders' }).click()
      await expect(page).toHaveURL(/\/all-orders\?record=102$/)
      await expect(client).toHaveValue('Papeterie Morel')
      await expect(page.getByRole('row', { name: /ORD-0415/ })).toBeVisible()
      expect(await sameDocument(page), 'the link loaded a new document').toBe(true)

      // THEN: the sheet walks the all-orders list, where ORD-0414 is second of four
      const header = drawer.locator('[data-slot="sheet-header"]')
      const navigation = header.getByRole('navigation', { name: 'Record navigation' })
      const position = header.locator('[data-slot="sheet-description"]')
      await expect(position).toHaveText('2 of 4')

      // AND: Next leads to ORD-0413, the next order down that list
      await navigation.getByRole('button', { name: 'Next' }).click()
      await expect(client).toHaveValue('Maison Lefort')
      await expect(page).toHaveURL(/[?&]record=101(&|$)/)
      await expect(position).toHaveText('3 of 4')
    }
  )

  test(
    'APP-PAGES-DRAWER-NAVIGATION-007: should walk the new page’s grid when the reader moves in place to another page holding the same sheet on the same record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the open-orders desk opened on ORD-0415 from its address, last of the open orders
      await startServerWithSchema(twoDesksApp)
      for (const statement of [...ORDERS_SEED, ...COURIERS_SEED]) await executeQuery(statement)
      await page.goto('/orders?record=103')
      await markDocument(page)
      const drawer = page.getByRole('region', { name: 'Order' })
      const client = drawer.locator('[name="client"]')
      const header = drawer.locator('[data-slot="sheet-header"]')
      const navigation = header.getByRole('navigation', { name: 'Record navigation' })
      const position = header.locator('[data-slot="sheet-description"]')
      await expect(client).toHaveValue('Encres Duval')
      await expect(position).toHaveText('3 of 3')

      // WHEN: she follows a link, in place, to the same order among all orders,
      // whose grid stands after two couriers grids
      await page.getByRole('link', { name: 'Encres Duval among all orders' }).click()
      await expect(page).toHaveURL(/\/all-orders\?record=103$/)
      await expect(page.getByRole('row', { name: /Coursiers Lavallois/ }).first()).toBeVisible()
      await expect(client).toHaveValue('Encres Duval')
      expect(await sameDocument(page), 'the link loaded a new document').toBe(true)

      // THEN: the sheet walks the all-orders list, which ORD-0415 heads
      await expect(position).toHaveText('1 of 4')
      await expect(navigation.getByRole('button', { name: 'Previous' })).toBeDisabled()

      // AND: Next leads to the closed ORD-0414, which only this list holds
      await navigation.getByRole('button', { name: 'Next' }).click()
      await expect(client).toHaveValue('Papeterie Morel')
      await expect(position).toHaveText('2 of 4')
    }
  )

  // ── The list follows the grid after the sheet opened (DEC-1817 point 3) ──
  //
  // The grid keeps its rows current as others write; the sheet it opened walks
  // those rows as they stand now, never the list it was handed at the click.

  test(
    'APP-PAGES-DRAWER-NAVIGATION-008: should stop counting and stepping to a row that leaves the grid behind the drawer, and change nothing for a change that keeps it there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page, browser, createAuthenticatedUser }) => {
      // GIVEN: the shared desk, read by a signed-in clerk (an editable sheet),
      // with the drawer opened on ORD-0412, first of three open orders
      await startServerWithSchema(sharedDeskApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await createAuthenticatedUser(COLLEAGUE)
      await createAuthenticatedUser(CLERK)
      await page.goto('/orders')
      await page.getByRole('row', { name: /ORD-0412/ }).click()
      const drawer = page.getByRole('region', { name: 'Order' })
      const header = drawer.locator('[data-slot="sheet-header"]')
      const navigation = header.getByRole('navigation', { name: 'Record navigation' })
      const position = header.locator('[data-slot="sheet-description"]')
      await expect(drawer.locator('[name="client"]')).toHaveValue('Atelier Rousseau')
      await expect(position).toHaveText('1 of 3')
      const colleague = await colleagueAt(page, browser)

      // WHEN: a colleague renames ORD-0413's client, which keeps it among the open orders
      await colleague.changeOrder(101, { client: 'Maison Lefort & Fils' })

      // THEN: the grid shows the new name (the change reached it), and the
      // drawer's place is unchanged
      await expect(page.getByRole('row', { name: /Maison Lefort & Fils/ })).toBeVisible()
      await expect(position).toHaveText('1 of 3')

      // WHEN: she closes ORD-0413, which takes it out of the open orders
      await colleague.changeOrder(101, { status: 'closed' })

      // THEN: the grid drops it, and the drawer counts the two orders left
      await expect(page.getByRole('row', { name: /ORD-0413/ })).toHaveCount(0)
      await expect(page.getByRole('row', { name: /ORD-0415/ })).toBeVisible()
      await expect(position).toHaveText('1 of 2')

      // WHEN: the reader presses Next
      await navigation.getByRole('button', { name: 'Next' }).click()

      // THEN: she reaches ORD-0415, never the order that left, and it is the last
      await expect(drawer.locator('[name="client"]')).toHaveValue('Encres Duval')
      await expect(page).toHaveURL(/[?&]record=103(&|$)/)
      await expect(position).toHaveText('2 of 2')
      await expect(navigation.getByRole('button', { name: 'Next' })).toBeDisabled()
      await colleague.close()
    }
  )

  test(
    'APP-PAGES-DRAWER-NAVIGATION-009: should keep the drawer on its record when that record leaves the grid behind it, with no position, and step from where it stood',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page, browser, createAuthenticatedUser }) => {
      // GIVEN: the shared desk, read by a signed-in clerk (an editable sheet),
      // with the drawer opened on ORD-0413, second of three open orders
      await startServerWithSchema(sharedDeskApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await createAuthenticatedUser(COLLEAGUE)
      await createAuthenticatedUser(CLERK)
      await page.goto('/orders')
      await page.getByRole('row', { name: /ORD-0413/ }).click()
      const drawer = page.getByRole('region', { name: 'Order' })
      const header = drawer.locator('[data-slot="sheet-header"]')
      const navigation = header.getByRole('navigation', { name: 'Record navigation' })
      await expect(drawer.locator('[name="client"]')).toHaveValue('Maison Lefort')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('2 of 3')
      const colleague = await colleagueAt(page, browser)

      // WHEN: a colleague closes ORD-0413, the very order the drawer shows
      await colleague.changeOrder(101, { status: 'closed' })

      // THEN: the grid drops it (the change reached it), and the drawer stays on it
      await expect(page.getByRole('row', { name: /ORD-0413/ })).toHaveCount(0)
      await expect(page.getByRole('row', { name: /ORD-0415/ })).toBeVisible()
      await expect(drawer).toBeVisible()
      await expect(drawer.locator('[name="client"]')).toHaveValue('Maison Lefort')

      // AND: it says no place in a list that no longer holds it, while its
      // steps lead on either side of where it stood
      await expect(navigation.getByRole('button', { name: 'Previous' })).toBeEnabled()
      await expect(navigation.getByRole('button', { name: 'Next' })).toBeEnabled()
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveCount(0)

      // WHEN: the reader presses Next
      await navigation.getByRole('button', { name: 'Next' }).click()

      // THEN: she reaches ORD-0415, last of the two open orders
      await expect(drawer.locator('[name="client"]')).toHaveValue('Encres Duval')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('2 of 2')

      // AND: Previous leads to ORD-0412, past the order that left
      await navigation.getByRole('button', { name: 'Previous' }).click()
      await expect(drawer.locator('[name="client"]')).toHaveValue('Atelier Rousseau')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('1 of 2')
      await colleague.close()
    }
  )

  test(
    'APP-PAGES-DRAWER-NAVIGATION-010: should say the open record could not be found when it is deleted elsewhere, and step from where it stood in the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page, browser, createAuthenticatedUser }) => {
      // GIVEN: the shared desk, read by a signed-in clerk (an editable sheet),
      // with the drawer opened on ORD-0413, second of three open orders
      await startServerWithSchema(sharedDeskApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await createAuthenticatedUser(COLLEAGUE)
      await createAuthenticatedUser(CLERK)
      await page.goto('/orders')
      await page.getByRole('row', { name: /ORD-0413/ }).click()
      const drawer = page.getByRole('region', { name: 'Order' })
      const header = drawer.locator('[data-slot="sheet-header"]')
      const navigation = header.getByRole('navigation', { name: 'Record navigation' })
      await expect(drawer.locator('[name="client"]')).toHaveValue('Maison Lefort')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('2 of 3')
      const colleague = await colleagueAt(page, browser)

      // WHEN: a colleague deletes ORD-0413
      await colleague.deleteOrder(101)

      // THEN: the grid drops it (the delete reached it), and the drawer says
      // the record could not be found, with no place in the list
      await expect(page.getByRole('row', { name: /ORD-0413/ })).toHaveCount(0)
      await expect(page.getByRole('row', { name: /ORD-0415/ })).toBeVisible()
      await expect(drawer).toContainText('This record could not be found.')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveCount(0)

      // WHEN: the reader presses Previous
      await navigation.getByRole('button', { name: 'Previous' }).click()

      // THEN: she reaches ORD-0412, first of the two open orders left
      await expect(drawer.locator('[name="client"]')).toHaveValue('Atelier Rousseau')
      await expect(page).toHaveURL(/[?&]record=100(&|$)/)
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('1 of 2')

      // AND: Next from there skips the deleted order
      await navigation.getByRole('button', { name: 'Next' }).click()
      await expect(drawer.locator('[name="client"]')).toHaveValue('Encres Duval')
      await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('2 of 2')
      await colleague.close()
    }
  )

  test(
    'APP-PAGES-DRAWER-NAVIGATION-REGRESSION: a reader walks through open orders in the drawer and opens one in full',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page, browser, createAuthenticatedUser }) => {
      await test.step('APP-PAGES-DRAWER-NAVIGATION-001: previous and next follow the list', async () => {
        await startServerWithSchema(ordersApp)
        for (const statement of ORDERS_SEED) await executeQuery(statement)
        await page.goto('/orders')
        await page.getByRole('row', { name: /ORD-0413/ }).click()
        await page
          .getByRole('region', { name: 'Order' })
          .getByRole('button', { name: 'Next' })
          .click()
        await expect(page).toHaveURL(/[?&]record=103(&|$)/)
      })

      await test.step('APP-PAGES-DRAWER-NAVIGATION-003: the header holds the steps and says where the record stands', async () => {
        const header = page
          .getByRole('region', { name: 'Order' })
          .locator('[data-slot="sheet-header"]')
        await expect(header.locator('[data-slot="sheet-description"]')).toHaveText('3 of 3')
        await expect(
          header
            .getByRole('navigation', { name: 'Record navigation' })
            .getByRole('button', { name: 'Next' })
        ).toBeDisabled()
      })

      await test.step('APP-PAGES-DRAWER-NAVIGATION-004: a drawer opened from its address walks the grid behind it', async () => {
        await page.goto('/orders?record=101')
        const drawer = page.getByRole('region', { name: 'Order' })
        const client = drawer.locator('[name="client"]')
        await expect(client).toHaveValue('Maison Lefort')
        const header = drawer.locator('[data-slot="sheet-header"]')
        const navigation = header.getByRole('navigation', { name: 'Record navigation' })
        const position = header.locator('[data-slot="sheet-description"]')
        await expect(position).toHaveText('2 of 3')
        await navigation.getByRole('button', { name: 'Next' }).click()
        await expect(client).toHaveValue('Encres Duval')
        await expect(page).toHaveURL(/[?&]record=103(&|$)/)
        await expect(position).toHaveText('3 of 3')
        await expect(navigation.getByRole('button', { name: 'Next' })).toBeDisabled()
      })

      await test.step('APP-PAGES-DRAWER-NAVIGATION-005: a record the list leaves out opens alone', async () => {
        await page.goto('/orders?record=102')
        const drawer = page.getByRole('region', { name: 'Order' })
        await expect(drawer.locator('[name="client"]')).toHaveValue('Papeterie Morel')
        await expect(drawer.getByRole('button', { name: 'Next' })).toHaveCount(0)
        await page.goto('/orders')
        await page.getByRole('row', { name: /ORD-0415/ }).click()
      })

      await test.step('APP-PAGES-DRAWER-NAVIGATION-002: the full page opens', async () => {
        await page
          .getByRole('region', { name: 'Order' })
          .getByRole('link', { name: 'Open full page' })
          .click()
        await expect(page).toHaveURL(/\/orders\/103$/)
      })

      await test.step('APP-PAGES-DRAWER-NAVIGATION-006: an address reached in place after a click walks the grid on screen', async () => {
        await startServerWithSchema(twoDesksApp, { freshDatabase: true })
        for (const statement of [...ORDERS_SEED, ...COURIERS_SEED]) await executeQuery(statement)
        await page.goto('/orders')
        await markDocument(page)
        await page.getByRole('row', { name: /ORD-0412/ }).click()
        const drawer = page.getByRole('region', { name: 'Order' })
        const client = drawer.locator('[name="client"]')
        await expect(client).toHaveValue('Atelier Rousseau')
        await drawer.getByRole('button', { name: 'Close' }).click()
        await expect(drawer).toBeHidden()
        await page.getByRole('link', { name: 'Papeterie Morel among all orders' }).click()
        await expect(client).toHaveValue('Papeterie Morel')
        await expect(page.getByRole('row', { name: /ORD-0415/ })).toBeVisible()
        expect(await sameDocument(page), 'the link loaded a new document').toBe(true)
        const position = drawer.locator(
          '[data-slot="sheet-header"] [data-slot="sheet-description"]'
        )
        await expect(position).toHaveText('2 of 4')
        await drawer.getByRole('button', { name: 'Next' }).click()
        await expect(client).toHaveValue('Maison Lefort')
        await expect(position).toHaveText('3 of 4')
      })

      await test.step('APP-PAGES-DRAWER-NAVIGATION-007: an in-place move to another page walks that page’s grid', async () => {
        await page.goto('/orders?record=103')
        await markDocument(page)
        const drawer = page.getByRole('region', { name: 'Order' })
        const client = drawer.locator('[name="client"]')
        const position = drawer.locator(
          '[data-slot="sheet-header"] [data-slot="sheet-description"]'
        )
        await expect(position).toHaveText('3 of 3')
        await page.getByRole('link', { name: 'Encres Duval among all orders' }).click()
        await expect(page).toHaveURL(/\/all-orders\?record=103$/)
        await expect(page.getByRole('row', { name: /Coursiers Lavallois/ }).first()).toBeVisible()
        expect(await sameDocument(page), 'the link loaded a new document').toBe(true)
        await expect(position).toHaveText('1 of 4')
        await drawer.getByRole('button', { name: 'Next' }).click()
        await expect(client).toHaveValue('Papeterie Morel')
        await expect(position).toHaveText('2 of 4')
      })

      // The shared desk: a signed-in clerk whose grid follows a colleague's changes.
      const colleague =
        await test.step('APP-PAGES-DRAWER-NAVIGATION-SHARED-DESK: the clerk and her colleague sign in to the shared desk', async () => {
          await startServerWithSchema(sharedDeskApp, { freshDatabase: true })
          for (const statement of ORDERS_SEED) await executeQuery(statement)
          await createAuthenticatedUser(COLLEAGUE)
          await createAuthenticatedUser(CLERK)
          await page.goto('/orders')
          return colleagueAt(page, browser)
        })

      const drawer = page.getByRole('region', { name: 'Order' })
      const header = drawer.locator('[data-slot="sheet-header"]')
      const navigation = header.getByRole('navigation', { name: 'Record navigation' })
      const position = header.locator('[data-slot="sheet-description"]')
      const client = drawer.locator('[name="client"]')

      await test.step('APP-PAGES-DRAWER-NAVIGATION-008: a row that leaves the grid leaves the list; a change that keeps it changes nothing', async () => {
        await page.getByRole('row', { name: /ORD-0412/ }).click()
        await expect(client).toHaveValue('Atelier Rousseau')
        await expect(position).toHaveText('1 of 3')
        await colleague.changeOrder(101, { client: 'Maison Lefort & Fils' })
        await expect(page.getByRole('row', { name: /Maison Lefort & Fils/ })).toBeVisible()
        await expect(position).toHaveText('1 of 3')
        await colleague.changeOrder(101, { status: 'closed' })
        await expect(page.getByRole('row', { name: /ORD-0413/ })).toHaveCount(0)
        await expect(position).toHaveText('1 of 2')
        await navigation.getByRole('button', { name: 'Next' }).click()
        await expect(client).toHaveValue('Encres Duval')
        await expect(page).toHaveURL(/[?&]record=103(&|$)/)
        await expect(position).toHaveText('2 of 2')
        await expect(navigation.getByRole('button', { name: 'Next' })).toBeDisabled()
      })

      await test.step('APP-PAGES-DRAWER-NAVIGATION-009: the open record leaving the grid stays, with no position, its steps around where it stood', async () => {
        await colleague.changeOrder(101, { status: 'open', client: 'Maison Lefort' })
        await page.goto('/orders')
        await page.getByRole('row', { name: /ORD-0413/ }).click()
        await expect(client).toHaveValue('Maison Lefort')
        await expect(position).toHaveText('2 of 3')
        await colleague.changeOrder(101, { status: 'closed' })
        await expect(page.getByRole('row', { name: /ORD-0413/ })).toHaveCount(0)
        await expect(client).toHaveValue('Maison Lefort')
        await expect(navigation.getByRole('button', { name: 'Previous' })).toBeEnabled()
        await expect(navigation.getByRole('button', { name: 'Next' })).toBeEnabled()
        await expect(position).toHaveCount(0)
        await navigation.getByRole('button', { name: 'Next' }).click()
        await expect(client).toHaveValue('Encres Duval')
        await expect(position).toHaveText('2 of 2')
        await navigation.getByRole('button', { name: 'Previous' }).click()
        await expect(client).toHaveValue('Atelier Rousseau')
        await expect(position).toHaveText('1 of 2')
      })

      await test.step('APP-PAGES-DRAWER-NAVIGATION-010: the open record deleted elsewhere could not be found, its steps around where it stood', async () => {
        await colleague.changeOrder(101, { status: 'open' })
        await page.goto('/orders')
        await page.getByRole('row', { name: /ORD-0413/ }).click()
        await expect(client).toHaveValue('Maison Lefort')
        await expect(position).toHaveText('2 of 3')
        await colleague.deleteOrder(101)
        await expect(page.getByRole('row', { name: /ORD-0413/ })).toHaveCount(0)
        await expect(drawer).toContainText('This record could not be found.')
        await expect(position).toHaveCount(0)
        await navigation.getByRole('button', { name: 'Previous' }).click()
        await expect(client).toHaveValue('Atelier Rousseau')
        await expect(page).toHaveURL(/[?&]record=100(&|$)/)
        await expect(position).toHaveText('1 of 2')
        await navigation.getByRole('button', { name: 'Next' }).click()
        await expect(client).toHaveValue('Encres Duval')
        await expect(position).toHaveText('2 of 2')
        await colleague.close()
      })
    }
  )
})
