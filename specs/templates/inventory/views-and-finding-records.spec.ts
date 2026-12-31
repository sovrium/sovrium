/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  LATEST_MOVEMENT_CLOCK,
  LENA,
  SAM,
  dataGrid,
  expectDrawerToShow,
  listRecords,
  openedDrawer,
  pickView,
  recordBy,
  recordRows,
  signIn,
  useSeededTemplate,
  viewsSwitcher,
} from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: views and finding records (area VEW)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-003)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, VEW-01 to VEW-12
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

/**
 * Drag a card into another column with a stepped pointer, repeated until the
 * board's PATCH for that move has answered (a single `dragTo` races the
 * board's hydration; see specs/pages/data-components/data-kanban.spec.ts).
 */
async function dragCard(
  page: Page,
  { name, from, to }: { readonly name: string; readonly from: string; readonly to: string }
): Promise<void> {
  const patched = { answered: false }
  page.on('response', (res) => {
    if (
      res.request().method() === 'PATCH' &&
      /\/api\/tables\/products\/records\//.test(res.url())
    ) {
      patched.answered = true
    }
  })
  const card = page.locator(`[data-column="${from}"] [data-card]`).filter({ hasText: name })
  const target = page.locator(`[data-column="${to}"]`)
  await expect(card).toHaveAttribute('draggable', 'true', { timeout: 30_000 })
  await expect(async () => {
    if (!patched.answered && (await card.count()) > 0) {
      const source = await card.first().boundingBox()
      const destination = await target.boundingBox()
      if (source === null || destination === null) throw new Error('board not laid out yet')
      const startX = source.x + source.width / 2
      const startY = source.y + source.height / 2
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX + 12, startY + 12, { steps: 4 })
      await page.mouse.move(
        destination.x + destination.width / 2,
        destination.y + Math.min(destination.height / 2, 120),
        { steps: 20 }
      )
      await page.mouse.up()
    }
    await expect.poll(() => patched.answered, { timeout: 5000 }).toBe(true)
  }).toPass({ timeout: 45_000 })
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-027 — VEW-01 */
async function expectGridNumbersAndFrozenColumns(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(6)

  // Each record carries its number, before the SKU
  await expect(grid.locator('thead th').first()).toHaveText(/#/)
  await expect(recordRows(grid).first().locator('td').first()).toHaveText(/^\s*1\s*$/)

  // The SKU and the name stay in place when the grid scrolls sideways
  for (const field of ['sku', 'name']) {
    const position = await recordRows(grid)
      .first()
      .locator(`td[data-field="${field}"]`)
      .evaluate((cell) => getComputedStyle(cell).position)
    expect(position, field).toBe('sticky')
  }
}

/** APP-TEMPLATE-INVENTORY-118 — VEW-01 */
async function expectReorderLevelEditedInPlace(page: Page, url: string): Promise<void> {
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  expect(assam.fields['reorder_level']).toBe(40)
  try {
    await page.goto(`${url}/products`)
    const grid = dataGrid(page)
    const row = recordRows(grid).filter({ hasText: 'TEA-ASM-250' })
    const cell = row.locator('td[data-field="reorder_level"]')
    await expect(cell).toContainText('40')

    // A double-click on the reorder level opens an editor in the cell itself, not the sheet
    await cell.dblclick()
    const editor = cell.locator('input')
    await expect(editor).toBeVisible()
    await expect(page.locator('[role="dialog"], body > section[role="region"]')).toHaveCount(0)

    // Enter keeps the new level: the cell and the record both say 45
    await editor.fill('45')
    await editor.press('Enter')
    await expect(cell.locator('input')).toHaveCount(0)
    await expect(cell).toContainText('45')
    await expect
      .poll(async () => {
        const read = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
        return read.fields['reorder_level']
      })
      .toBe(45)

    // A click on any other cell still opens the product in its sheet
    await row.locator('td[data-field="category"]').click()
    await expectDrawerToShow(openedDrawer(page), 'Assam breakfast tea 250 g')
  } finally {
    // Put the seed back
    await page.request.patch(`${url}/api/tables/products/records/${assam.id}`, {
      data: { fields: { reorder_level: 40 } },
    })
  }
}

/** APP-TEMPLATE-INVENTORY-028 — VEW-02 */
async function expectProductGallery(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products/gallery`)
  const cards = page.locator('[data-component-type="gallery"] [data-role="gallery-card"]')
  await expect(cards).toHaveCount(6)

  // Each card says the product's name and its category
  const card = cards.filter({ hasText: 'Jasmine pearls 100 g' })
  await expect(card.getByRole('heading', { name: 'Jasmine pearls 100 g' })).toBeVisible()
  await expect(card).toContainText('Green tea')
}

/** APP-TEMPLATE-INVENTORY-029 — VEW-03 */
async function expectBoardDragChangesCategory(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products/board`)
  const board = page.locator('[data-component-type="kanban"]')
  for (const [category, count] of [
    ['Black tea', 2],
    ['Green tea', 2],
    ['Herbal', 1],
    ['Accessories', 1],
  ] as const) {
    await expect(board.locator(`[data-column="${category}"] [data-card]`), category).toHaveCount(
      count
    )
  }

  // The peppermint dragged from Herbal to Green tea changes its category
  const peppermint = await recordBy(page.request, url, 'products', ['sku', 'HRB-PEP-100'])
  try {
    await dragCard(page, { name: 'Peppermint leaf 100 g', from: 'Herbal', to: 'Green tea' })
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'products', ['sku', 'HRB-PEP-100'])).fields['category']
      )
      .toBe('Green tea')
  } finally {
    await page.request.patch(`${url}/api/tables/products/records/${peppermint.id}`, {
      data: { fields: { category: 'Herbal' } },
    })
  }
}

/** APP-TEMPLATE-INVENTORY-030 — VEW-04 */
async function expectMovementCalendar(page: Page, url: string): Promise<void> {
  await page.clock.setFixedTime(LATEST_MOVEMENT_CLOCK)
  await page.goto(`${url}/movements/calendar`)
  const calendar = page.locator('[data-component-type="event-calendar"]')

  // The month of the latest movement, each movement on its date and named by its product
  const month = LATEST_MOVEMENT_CLOCK.toLocaleString('en-US', { month: 'long', year: 'numeric' })
  await expect(calendar).toContainText(month)
  // The latest movement of all is the dispatch of the infuser: the month grid lists the
  // events in date order, so the infuser's last event is that dispatch
  const infuser = calendar.getByText('Stainless steel infuser')
  await expect(infuser.last()).toBeVisible()
  await infuser.last().click()
  await expect(page).toHaveURL(/[?&]record=/)
  await expectDrawerToShow(openedDrawer(page), 'Dispatched')
}

/** APP-TEMPLATE-INVENTORY-031 — VEW-06 */
async function expectCategoryFilter(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(6)

  // Picking Black tea in the Category filter keeps the two black teas
  const toolbar = page.getByRole('group', { name: 'Product controls' })
  await toolbar.getByRole('combobox', { name: 'Category' }).click()
  await page.getByRole('option', { name: 'Black tea', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(recordRows(grid)).toHaveCount(2)
  await expect(grid).toContainText('Assam breakfast tea 250 g')
  await expect(grid).toContainText('Earl Grey with blue cornflower 250 g')
  await expect(grid).not.toContainText('Sencha 100 g')
}

/** APP-TEMPLATE-INVENTORY-032 — VEW-07 */
async function expectSuppliersSorted(page: Page, url: string): Promise<void> {
  // All suppliers opens sorted by name
  await page.goto(`${url}/suppliers`)
  const rows = recordRows(dataGrid(page))
  await expect(rows).toHaveCount(5)
  await expect(rows.first().locator('td[data-field="name"]')).toHaveText('Hillside Estates')
  await expect(rows.last().locator('td[data-field="name"]')).toHaveText('Northgate Tinworks')

  // Slowest to deliver first puts the 35-day supplier at the top
  await pickView(page, 'Slowest to deliver first')
  await expect(rows.first().locator('td[data-field="name"]')).toHaveText('Misty Ridge Gardens')
  await expect(rows.last().locator('td[data-field="name"]')).toHaveText('Kettlebrook Merchants')
}

/** APP-TEMPLATE-INVENTORY-033 — VEW-08 */
async function expectGroupsWithCounts(page: Page, url: string): Promise<void> {
  // The products grouped by category, each group with its count
  await page.goto(`${url}/products`)
  await pickView(page, 'Grouped by category')
  const grid = dataGrid(page)
  for (const label of ['Black tea (2)', 'Green tea (2)', 'Herbal (1)', 'Accessories (1)']) {
    await expect(grid).toContainText(label)
  }
  await expect(recordRows(grid)).toHaveCount(6)

  // The movements grouped by warehouse, six in each
  await page.goto(`${url}/movements`)
  await pickView(page, 'Grouped by warehouse')
  await expect(dataGrid(page)).toContainText('Leeds (6)')
  await expect(dataGrid(page)).toContainText('Bristol (6)')
}

/** APP-TEMPLATE-INVENTORY-034 — VEW-09 */
async function expectProductsSummary(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  const footer = dataGrid(page).locator('tfoot')
  await expect(footer).toContainText('Products: 6')
  // The units on hand and the stock value of the six, read from the records
  const products = await listRecords(page.request, url, 'products')
  const units = products.reduce((sum, r) => sum + Number(r.fields['on_hand']), 0)
  expect(units).toBe(205)
  await expect(footer).toContainText('205')
  await expect(footer).toContainText('2,062.40')
}

/** APP-TEMPLATE-INVENTORY-035 — VEW-10 */
async function expectSupplierSearch(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/suppliers`)
  const grid = dataGrid(page)
  const search = page.getByRole('searchbox', { name: 'Search suppliers' })

  await search.fill('Meadow')
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(grid).toContainText('Meadowsweet Herbs')

  await search.fill('Darjeeling Direct')
  await expect(recordRows(grid)).toHaveCount(0)
  await expect(page.getByText('No suppliers match these filters.').first()).toBeVisible()
}

/** APP-TEMPLATE-INVENTORY-036 — VEW-12 */
async function expectSharedLockedViews(page: Page, url: string): Promise<void> {
  // Lena, a member, finds the same saved views as the admin
  await signIn(page, url, LENA)
  await page.goto(`${url}/products`)
  const views = viewsSwitcher(page)
  for (const name of ['All products', 'Below reorder level', 'Grouped by category']) {
    await expect(views.getByRole('button', { name, exact: true })).toBeVisible()
  }

  // Applying one changes her grid, never the view: there is no control to save or edit it
  await views.getByRole('button', { name: 'Below reorder level', exact: true }).click()
  await expect(recordRows(dataGrid(page))).toHaveCount(3)
  await expect(page.getByRole('button', { name: /save view|edit view|new view/i })).toHaveCount(0)
}

/** APP-TEMPLATE-INVENTORY-037 — VEW-05 */
async function expectDeliveriesTimeline(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/movements/timeline`)
  await expect(page.getByRole('heading', { level: 1, name: 'Deliveries timeline' })).toBeVisible()
  // Each delivery is a bar from the day it was ordered to the day it arrived, a lane per warehouse
  const timeline = page.locator('[data-component="data-timeline"]')
  await expect(timeline.locator('[data-testid="timeline-bar"]')).toHaveCount(6)
  await expect(timeline.locator('[data-testid="timeline-swimlane"]')).toHaveCount(2)
}

/** APP-TEMPLATE-INVENTORY-038 — VEW-11 */
async function expectLedgerColouredByKind(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/movements`)
  const paint = async (kind: string): Promise<string> =>
    recordRows(dataGrid(page))
      .filter({ has: page.locator('td[data-field="kind"]', { hasText: kind }) })
      .first()
      .evaluate((row) => getComputedStyle(row).backgroundColor)
  // A delivery and a dispatch are painted in the colours of their kinds
  const received = await paint('Received')
  const dispatched = await paint('Dispatched')
  expect(received).not.toBe('rgba(0, 0, 0, 0)')
  expect(received).not.toBe(dispatched)
}

test.describe('US-TEMPLATE-INVENTORY-003: Views and finding records', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-027: VEW-01 · each grid numbers its records and keeps the SKU and the name in place when it scrolls sideways',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid
      // WHEN: he reads its first record
      // THEN: the record is numbered 1 and the SKU and name columns are pinned
      await expectGridNumbersAndFrozenColumns(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-118: VEW-01 · the reorder level is edited in place in the products grid, while a click on any other cell opens the product',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid, the Assam tea at a reorder level of 40
      // WHEN: he double-clicks its reorder level, types 45 and presses Enter, then clicks its category
      // THEN: an editor opens in the cell, the cell and the record keep 45, and the category click opens the sheet
      await expectReorderLevelEditedInPlace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-028: VEW-02 · the product gallery shows a card per product with its name and category',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the product gallery
      // WHEN: the gallery loads
      // THEN: six cards, the jasmine pearls titled and marked Green tea
      await expectProductGallery(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-029: VEW-03 · the products board holds a column per category, and a card dragged from Herbal to Green tea changes its category',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the board
      // WHEN: he drags the peppermint into Green tea
      // THEN: four columns with their cards, and the peppermint is now a green tea
      await expectBoardDragChangesCategory(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-030: VEW-04 · the movement calendar shows the month, each movement on its date, and opens one in its sheet',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the calendar, on the day of the latest movement
      // WHEN: he clicks the latest movement, the infuser's dispatch
      // THEN: the month is shown with the movements named by product, and the dispatch opens
      await expectMovementCalendar(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-031: VEW-06 · the Category filter above the products keeps the products of the category picked',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid
      // WHEN: he picks Black tea in the Category filter
      // THEN: the two black teas remain
      await expectCategoryFilter(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-032: VEW-07 · the suppliers open sorted by name, and Slowest to deliver first sorts them by lead time',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the suppliers grid
      // WHEN: he reads it, then picks Slowest to deliver first
      // THEN: Hillside first by name, Misty Ridge first by lead time
      await expectSuppliersSorted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-033: VEW-08 · the products group by category and the movements by warehouse, each group with its count',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products and the ledger
      // WHEN: he picks the grouped views
      // THEN: a group per category and per warehouse, each counted
      await expectGroupsWithCounts(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-034: VEW-09 · the products grid closes on a line counting the products and summing their units and their value',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid
      // WHEN: he reads its footer
      // THEN: 6 products, 205 units and £2,062.40
      await expectProductsSummary(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-035: VEW-10 · searching the suppliers keeps those that match, and says so when none does',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the suppliers grid
      // WHEN: he searches for Meadow, then for a supplier that does not exist
      // THEN: Meadowsweet Herbs alone, then the no-match message
      await expectSupplierSearch(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-036: VEW-12 · a member finds the same saved views as the admin and can apply them but not change them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lena, a member, on the products grid
      // WHEN: she applies Below reorder level
      // THEN: the three views are hers too, the view applies, nothing offers to save or edit it
      await expectSharedLockedViews(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-037: VEW-05 · the template adds an ordered date to deliveries and a Deliveries timeline page drawing each from its order to its arrival, a lane per warehouse',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where movements carry an ordered_at date and /movements/timeline exists
      // WHEN: Sam opens the timeline
      // THEN: a bar per delivery, two warehouse lanes
      await expectDeliveriesTimeline(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-038: VEW-11 · the template colours each record of the ledger by its kind',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the ledger grid colours its records by kind
      // WHEN: Sam opens the ledger
      // THEN: a delivery and a dispatch have different background colours
      await expectLedgerColouredByKind(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-VEW-REGRESSION: the views and the ways of finding records the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-027: numbered records, pinned columns', async () => {
        await expectGridNumbersAndFrozenColumns(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-118: the reorder level edited in place', async () => {
        await expectReorderLevelEditedInPlace(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-028: the product gallery', async () => {
        await expectProductGallery(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-029: the board and a drag', async () => {
        await expectBoardDragChangesCategory(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-030: the movement calendar', async () => {
        await expectMovementCalendar(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-031: the Category filter', async () => {
        await expectCategoryFilter(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-032: the sorted suppliers', async () => {
        await expectSuppliersSorted(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-033: groups with counts', async () => {
        await expectGroupsWithCounts(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-034: the products footer', async () => {
        await expectProductsSummary(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-035: searching the suppliers', async () => {
        await expectSupplierSearch(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-036: shared views a member applies', async () => {
        await expectSharedLockedViews(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-037: the deliveries timeline', async () => {
        await expectDeliveriesTimeline(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-038: the ledger coloured by kind', async () => {
        await expectLedgerColouredByKind(page, url)
      })
    }
  )
})
