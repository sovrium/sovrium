/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  SAM,
  dataGrid,
  expectDrawerToShow,
  listRecords,
  openedDrawer,
  recordBy,
  recordRows,
  rowOpener,
  signIn,
  useSeededTemplate,
} from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: records and editing (area REC)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-004)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, REC-01 to REC-04
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-039 — REC-01 */
async function expectAddAndDeleteProduct(page: Page, url: string): Promise<void> {
  // New product opens an empty product in the sheet, and Save adds it
  await page.goto(`${url}/products`)
  await page
    .getByRole('group', { name: 'Product controls' })
    .getByRole('button', { name: 'New product' })
    .click()
  const drawer = openedDrawer(page)
  await drawer.getByRole('textbox', { name: 'SKU' }).fill('TEA-OOL-100')
  await drawer.getByRole('textbox', { name: 'Name' }).fill('Milk oolong 100 g')
  await drawer.getByRole('combobox', { name: 'Category' }).click()
  await page.getByRole('option', { name: 'Green tea', exact: true }).click()
  await drawer.getByRole('textbox', { name: 'Unit price' }).fill('12.5')
  await drawer.getByRole('button', { name: 'Save', exact: true }).click()
  try {
    await expect
      .poll(async () =>
        (await listRecords(page.request, url, 'products')).some(
          (r) => r.fields['sku'] === 'TEA-OOL-100'
        )
      )
      .toBe(true)

    // The admin deletes it, and it leaves the grid
    const added = await recordBy(page.request, url, 'products', ['sku', 'TEA-OOL-100'])
    const deleted = await page.request.delete(`${url}/api/tables/products/records/${added.id}`)
    expect(deleted.ok()).toBe(true)
    await page.goto(`${url}/products`)
    await expect(recordRows(dataGrid(page))).toHaveCount(6)
    await expect(dataGrid(page)).not.toContainText('Milk oolong 100 g')
  } finally {
    const left = (await listRecords(page.request, url, 'products')).find(
      (r) => r.fields['sku'] === 'TEA-OOL-100'
    )
    if (left !== undefined)
      await page.request.delete(`${url}/api/tables/products/records/${left.id}`)
  }
}

/** APP-TEMPLATE-INVENTORY-040 — REC-03 */
async function expectSheetShowsEveryField(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  await rowOpener(dataGrid(page), 'sku', 'TEA-SEN-100').click()
  await expect(page).toHaveURL(/[?&]record=/)
  const drawer = openedDrawer(page)
  await expectDrawerToShow(drawer, 'Sencha 100 g')
  // Every field of the product, by its label
  for (const label of [
    'SKU',
    'Name',
    'Category',
    'Unit price',
    'Reorder level',
    'Supplier',
    'On hand',
    'Stock state',
    'Stock value',
    'Photo',
    'Notes',
  ]) {
    await expectDrawerToShow(drawer, label)
  }
  // And the movements that link to it
  await expect(
    drawer.getByRole('region', { name: 'Stock movements' }).getByRole('listitem')
  ).not.toHaveCount(0)
}

/** APP-TEMPLATE-INVENTORY-120 — REC-03 */
async function expectSheetStepsThroughTheGrid(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  const rows = recordRows(dataGrid(page))
  await expect(rows).toHaveCount(6)
  const firstSku = (await rows.nth(0).locator('td[data-field="sku"]').innerText()).trim()
  const secondSku = (await rows.nth(1).locator('td[data-field="sku"]').innerText()).trim()
  const first = await recordBy(page.request, url, 'products', ['sku', firstSku])
  const second = await recordBy(page.request, url, 'products', ['sku', secondSku])

  // The first product of the grid opens with its place in the grid in the sheet header
  await rowOpener(dataGrid(page), 'sku', firstSku).click()
  const drawer = openedDrawer(page)
  await expectDrawerToShow(drawer, String(first.fields['name']))
  const header = drawer.locator('[data-slot="sheet-header"]')
  const position = header.locator('[data-slot="sheet-description"]')
  await expect(position).toHaveText('1 of 6')
  const navigation = header.getByRole('navigation', { name: 'Record navigation' })
  await expect(navigation.getByRole('button', { name: 'Previous' })).toBeDisabled()

  // Next shows the second product of the grid, and the address follows
  await navigation.getByRole('button', { name: 'Next' }).click()
  await expect(position).toHaveText('2 of 6')
  await expect(page).toHaveURL(new RegExp(`[?&]record=${second.id}(&|$)`))
  await expectDrawerToShow(drawer, String(second.fields['name']))

  // Previous goes back to the first
  await navigation.getByRole('button', { name: 'Previous' }).click()
  await expect(position).toHaveText('1 of 6')
  await expect(page).toHaveURL(new RegExp(`[?&]record=${first.id}(&|$)`))
}

/** APP-TEMPLATE-INVENTORY-041 — REC-02 */
async function expectPasteFillsRecords(page: Page, url: string): Promise<void> {
  const before = await listRecords(page.request, url, 'products')
  await page.goto(`${url}/products`)
  const rows = recordRows(dataGrid(page))
  await expect(rows).toHaveCount(6)

  // Two reorder levels copied from a spreadsheet are pasted into the first two records
  const cell = rows.first().locator('td[data-field="reorder_level"]')
  await cell.click()
  await cell.evaluate((el) => {
    const data = new DataTransfer()
    data.setData('text/plain', '45\n35')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
  })
  try {
    await expect(rows.nth(0).locator('td[data-field="reorder_level"]')).toHaveText('45')
    await expect(rows.nth(1).locator('td[data-field="reorder_level"]')).toHaveText('35')
  } finally {
    for (const record of before) {
      await page.request.patch(`${url}/api/tables/products/records/${record.id}`, {
        data: { fields: { reorder_level: record.fields['reorder_level'] } },
      })
    }
  }
}

/** APP-TEMPLATE-INVENTORY-042 — REC-04 */
async function expectGridKeyboardEditing(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  const grid = dataGrid(page)
  const first = recordRows(grid).first()

  // The arrow keys move a cell cursor across the grid
  await first.locator('td[data-field="category"]').click()
  await expect(first.locator('td[data-field="category"]')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(first.locator('td[data-field="on_hand"]')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(recordRows(grid).nth(1).locator('td[data-field="on_hand"]')).toBeFocused()

  // Enter edits the cell in place, Escape leaves it unchanged
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(
    recordRows(grid).nth(1).locator('td[data-field="reorder_level"] input')
  ).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(recordRows(grid).nth(1).locator('td[data-field="reorder_level"] input')).toHaveCount(
    0
  )
}

test.describe('US-TEMPLATE-INVENTORY-004: Records and editing', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-039: REC-01 · New product adds a product from the sheet, and the admin deletes it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid
      // WHEN: he adds Milk oolong 100 g with New product, then deletes it
      // THEN: the product is written, then gone from the grid
      await expectAddAndDeleteProduct(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-040: REC-03 · a product opens in a sheet showing every one of its fields and the movements linked to it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid
      // WHEN: he opens the Sencha
      // THEN: every field by its label, and its movements
      await expectSheetShowsEveryField(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-120: REC-03 · a product sheet opened from the grid says where the product stands in it, and Previous and Next step to the products beside it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid, its six products listed
      // WHEN: he opens the first product, presses Next, then Previous
      // THEN: the sheet header reads 1 of 6, then 2 of 6, and the address names each product
      await expectSheetStepsThroughTheGrid(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-INVENTORY-041: REC-02 · the template makes the products grid editable in place, so values pasted from a spreadsheet fill the records',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the products grid edits its cells in place
      // WHEN: Sam pastes two reorder levels into the first record's cell
      // THEN: the first two records take them
      await expectPasteFillsRecords(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-INVENTORY-042: REC-04 · the template makes its grids editable in place, so the arrow keys move between cells and Enter edits one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose grids edit their cells in place
      // WHEN: Sam moves with the arrow keys and presses Enter
      // THEN: the cursor moves and the reorder level opens for editing
      await expectGridKeyboardEditing(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-REC-REGRESSION: records are added, opened and deleted as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-039: add and delete a product', async () => {
        await expectAddAndDeleteProduct(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-040: every field in the sheet', async () => {
        await expectSheetShowsEveryField(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-120: Previous and Next through the grid', async () => {
        await expectSheetStepsThroughTheGrid(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-INVENTORY-041 and 042
    }
  )
})
