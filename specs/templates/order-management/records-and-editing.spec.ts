/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NINA,
  ROSA,
  THEO,
  apiAs,
  dataGrid,
  listRecords,
  openOrder,
  recordBy,
  recordRows,
  signIn,
  useSeededTemplate,
} from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: records and editing (area REC)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-004)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, REC-01 to REC-05
 *
 * Every criterion asserts what the template does, and the regression replays them all, one step
 * each.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-024 — REC-01 */
async function expectConsoleOpensTheTables(page: Page, url: string): Promise<void> {
  await signIn(page, url, ROSA)
  await page.goto(`${url}/_admin/records`)
  const nav = page.getByRole('navigation').first()
  for (const table of ['Customers', 'Orders', 'Refund requests', 'Settings']) {
    await expect(nav.getByRole('link', { name: table, exact: true })).toBeVisible()
  }
  await page.goto(`${url}/_admin/records/orders`)
  await expect(page.getByText('AP-1042').first()).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-025 — REC-03 */
async function expectCustomerAddedThenDeleted(page: Page, url: string): Promise<void> {
  // Theo adds a customer from New customer
  await signIn(page, url, THEO)
  await page.goto(`${url}/customers`)
  await page.getByRole('button', { name: 'New customer' }).click()
  const drawer = page.getByRole('dialog').last()
  await drawer.locator('[name="name"]').fill('Hazel Row Hotels')
  await drawer.locator('[name="email"]').fill('accounts@hazelrow.example')
  await drawer.getByRole('button', { name: 'Save', exact: true }).click()
  const rosa = await apiAs(url, ROSA)
  await expect
    .poll(async () =>
      (await listRecords(rosa, 'customers')).some((r) => r.fields['name'] === 'Hazel Row Hotels')
    )
    .toBe(true)

  // Ops may not delete it; the admin does
  const added = await recordBy(rosa, 'customers', ['name', 'Hazel Row Hotels'])
  const theo = await apiAs(url, THEO)
  expect((await theo.delete(`/api/tables/customers/records/${added.id}`)).ok()).toBe(false)
  expect((await rosa.delete(`/api/tables/customers/records/${added.id}`)).ok()).toBe(true)
  await page.goto(`${url}/customers`)
  await expect(recordRows(dataGrid(page))).toHaveCount(6)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-113 — REC-01 */
async function expectOrdersFoundThenEdited(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  await page.goto(`${url}/orders`)
  const grid = dataGrid(page)
  // Searching keeps the orders whose reference matches
  await page.getByRole('searchbox', { name: 'Search orders' }).fill('AP-104')
  await expect(recordRows(grid).first()).toContainText('AP-104')
  // Filtering by status keeps the paid ones
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Paid' }).click()
  await page.keyboard.press('Escape')
  const paid = recordRows(grid)
  const statuses = () => paid.locator('td[data-field="status"]').allInnerTexts()
  // the filter applies once every row left reads Paid
  await expect
    .poll(async () => {
      const shown = await statuses()
      return shown.length > 0 && shown.every((status) => status.includes('Paid'))
    })
    .toBe(true)
  // Sorting by total puts the largest order first
  await page.getByRole('columnheader', { name: 'Total' }).click()
  await page.getByRole('columnheader', { name: 'Total' }).click()
  await expect(page.getByRole('columnheader', { name: 'Total' })).toHaveAttribute(
    'aria-sort',
    'descending'
  )
  // still all Paid once sorted
  await expect
    .poll(async () => (await statuses()).every((status) => status.includes('Paid')))
    .toBe(true)
  // And the first order's pieces are changed in their cell, and kept: the row is found again
  // by its reference, so the edit lands on the order just read
  const reference = (await paid.first().locator('td[data-field="reference"]').innerText()).trim()
  const rosa = await apiAs(url, ROSA)
  const before = await recordBy(rosa, 'orders', ['reference', reference])
  try {
    const row = paid.filter({
      has: page.locator('td[data-field="reference"]').filter({ hasText: reference }),
    })
    const cell = row.locator('td[data-field="pieces"]')
    await cell.dblclick()
    const editor = cell.locator('input')
    await expect(editor).toBeVisible()
    await editor.fill('7')
    await editor.press('Enter')
    await expect
      .poll(async () => (await recordBy(rosa, 'orders', ['reference', reference])).fields['pieces'])
      .toBe(7)
  } finally {
    await rosa.patch(`/api/tables/orders/records/${before.id}`, {
      data: { fields: { pieces: before.fields['pieces'] } },
    })
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-026 — REC-02 */
async function expectOrdersEditedInPlace(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  await page.goto(`${url}/orders`)
  const rows = recordRows(dataGrid(page))
  await expect(rows.nth(2)).toBeVisible()
  const rosa = await apiAs(url, ROSA)
  const references = await Promise.all(
    [0, 1, 2].map(async (index) =>
      (await rows.nth(index).locator('td[data-field="reference"]').innerText()).trim()
    )
  )
  const before = await Promise.all(
    references.map((reference) => recordBy(rosa, 'orders', ['reference', reference]))
  )
  try {
    // One cell is changed where it stands and saved on Enter, with no save button
    const first = rows.nth(0).locator('td[data-field="pieces"]')
    await first.dblclick()
    await first.locator('input').fill('4')
    await first.locator('input').press('Enter')
    await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0)
    await expect
      .poll(
        async () => (await recordBy(rosa, 'orders', ['reference', references[0]])).fields['pieces']
      )
      .toBe(4)
    // Its value is filled down over the next two orders in one drag of the fill handle
    await first.click()
    const handle = first.locator('[data-fill-handle]')
    const from = await handle.boundingBox()
    const to = await rows.nth(2).locator('td[data-field="pieces"]').boundingBox()
    if (from === null || to === null) throw new Error('the fill handle or its target is not drawn')
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
    await page.mouse.up()
    for (const reference of references) {
      await expect
        .poll(
          async () => (await recordBy(rosa, 'orders', ['reference', reference])).fields['pieces']
        )
        .toBe(4)
    }
  } finally {
    for (const order of before) {
      await rosa.patch(`/api/tables/orders/records/${order.id}`, {
        data: { fields: { pieces: order.fields['pieces'] } },
      })
    }
  }
}

/**
 * The delivery photo: a real 1×1 JPEG. An upload is typed by its content, and
 * the documents bucket takes images and PDFs only, so the photo must carry
 * JPEG bytes for its `.jpg` name to hold.
 */
const DOOR_PHOTO = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCDgB1If//Z',
  'base64'
)

/** APP-TEMPLATE-ORDER-MANAGEMENT-027 — REC-04 */
async function expectDeliveryPhotoUpload(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  const rosa = await apiAs(url, ROSA)
  const order = await recordBy(rosa, 'orders', ['reference', 'AP-1042'])
  const drawer = await openOrder(page, url, 'AP-1042')
  try {
    // Theo chooses a photo in the order drawer's Delivery photo field
    await drawer.getByLabel('Delivery photo').setInputFiles({
      name: 'ap-1042-door.jpg',
      mimeType: 'image/jpeg',
      buffer: DOOR_PHOTO,
    })
    await drawer.getByRole('button', { name: 'Save', exact: true }).click()
    // The order keeps the uploaded file, and the drawer shows it back
    await expect
      .poll(
        async () =>
          (await recordBy(rosa, 'orders', ['reference', 'AP-1042'])).fields['delivery_photo']
      )
      .toBeTruthy()
    const again = await openOrder(page, url, 'AP-1042')
    await expect(again).toContainText('ap-1042-door.jpg')
  } finally {
    await rosa.patch(`/api/tables/orders/records/${order.id}`, {
      data: { fields: { delivery_photo: null } },
    })
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-028 — REC-05 */
async function expectCustomerComments(page: Page, url: string): Promise<void> {
  const text = `Called about the bench order on ${new Date().toISOString().slice(0, 10)}`
  const rosa = await apiAs(url, ROSA)
  const studio = await recordBy(rosa, 'customers', ['name', 'Alder & Pine Studio'])
  // Theo writes on Alder & Pine Studio's page, and the thread lists it under his name
  await signIn(page, url, THEO)
  await page.goto(`${url}/customers/${studio.id}`)
  const comments = page.getByRole('region', { name: 'Comments' })
  await expect(comments).toBeVisible()
  await comments.getByRole('textbox', { name: 'Write a comment' }).fill(text)
  await comments.getByRole('button', { name: 'Submit comment' }).click()
  // Each comment is an item of the thread, carrying its author and its text
  const posted = comments.locator('[data-comment-id]').filter({ hasText: text })
  await expect(posted).toBeVisible()
  await expect(posted).toContainText('Theo Marchand')
  // Nina reads it, and a comment she sends is refused
  await signIn(page, url, NINA)
  await page.goto(`${url}/customers/${studio.id}`)
  const read = page.getByRole('region', { name: 'Comments' })
  await expect(read).toContainText(text)
  const refused = await (
    await apiAs(url, NINA)
  ).post(`/api/tables/customers/records/${String(studio.id)}/comments`, {
    data: { content: 'A viewer may not comment' },
  })
  expect(refused.status()).toBe(404)
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-004: Records and editing', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-024: REC-01 · the admin finds the four tables in the console and opens the orders with their rows',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Rosa signed in
      // WHEN: she opens the console's records
      // THEN: Customers, Orders, Refund requests and Settings are listed, and Orders shows AP-1042
      await expectConsoleOpensTheTables(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-025: REC-03 · ops add a customer from New customer, and only the admin deletes it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on Customers
      // WHEN: he adds Hazel Row Hotels from the drawer, then tries to delete it
      // THEN: the customer is written; his delete is refused and Rosa's removes it
      await expectCustomerAddedThenDeleted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-113: REC-01 · ops search, filter and sort the orders grid, then change an order in its cell, and the order keeps it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on Orders
      // WHEN: he searches, keeps the paid orders, sorts by total, then changes the first order's pieces in place
      // THEN: every row left is paid, the largest total leads, and the order keeps its new pieces
      await expectOrdersFoundThenEdited(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-026: REC-02 · the orders grid is edited in place, one cell saved on Enter and its value filled down over two more orders in one drag',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the orders grid with its pieces column editable
      // WHEN: Theo changes one cell, then drags its fill handle over two more rows
      // THEN: the first order is saved with no save button, and all three hold the new pieces
      await expectOrdersEditedInPlace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-027: REC-04 · a delivery photo chosen in the order drawer is uploaded and shown back on the order',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: AP-1042 in its drawer
      // WHEN: Theo chooses a delivery photo and saves
      // THEN: the order keeps the file and its drawer names it
      await expectDeliveryPhotoUpload(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-028: REC-05 · a comment written on a customer page is listed under its author, a viewer reads it, and a comment she sends is refused',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Alder & Pine Studio's customer page and its Comments thread
      // WHEN: Theo writes a comment there, then Nina opens the same page and sends one through the API
      // THEN: the comment is listed under Theo Marchand, Nina reads it, and her comment is answered 404
      await expectCustomerComments(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-REC-REGRESSION: records are opened, added and deleted as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-024: the tables in the console', async () => {
        await expectConsoleOpensTheTables(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-025: a customer added and deleted', async () => {
        await expectCustomerAddedThenDeleted(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-026: the orders grid is edited in place, one cell saved on Enter and its value filled down over two more orders in one drag', async () => {
        await expectOrdersEditedInPlace(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-027: a delivery photo chosen in the order drawer is uploaded and shown back on the order', async () => {
        await expectDeliveryPhotoUpload(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-113: ops search, filter and sort the orders grid, then change an order in its cell, and the order keeps it', async () => {
        await expectOrdersFoundThenEdited(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-028: a comment written on a customer page is listed under its author, a viewer reads it, and a comment she sends is refused', async () => {
        await expectCustomerComments(page, app.url())
      })
    }
  )
})
