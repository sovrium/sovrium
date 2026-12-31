/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  LENA,
  SAM,
  SEEDED_TABLES,
  apiAs,
  dataGrid,
  expectDrawerToShow,
  listRecords,
  openedDrawer,
  recordBy,
  rowOpener,
  scaffoldFile,
  signIn,
  useSeededTemplate,
} from './copperleaf'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: tables and fields (area DAT)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-002)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, DAT-01 to DAT-16
 *
 * One criterion per row in scope. A criterion asserts what the template does; one marked
 * `test.fixme` asserts what it does not do yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-012 — DAT-01 */
async function expectFourLinkedTables(page: Page, url: string): Promise<void> {
  // Each table answers with the records the seed writes
  for (const [table, count] of SEEDED_TABLES) {
    expect(await listRecords(page.request, url, table), table).toHaveLength(count)
  }

  // A product names its supplier, and the supplier lists the product back
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  const hillside = await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])
  expect(JSON.stringify(assam.fields['supplier'])).toContain(String(hillside.id))
  expect(JSON.stringify(hillside.fields['products'])).toContain(String(assam.id))

  // Each grid leads with the field that names its records (the first header is the row number)
  for (const [path, label] of [
    ['/products', 'SKU'],
    ['/suppliers', 'Name'],
    ['/warehouses', 'Name'],
  ] as const) {
    await page.goto(`${url}${path}`)
    await expect(dataGrid(page).locator('thead th').nth(1), path).toContainText(label)
  }
}

/** APP-TEMPLATE-INVENTORY-013 — DAT-02 */
async function expectTypedTextFields(page: Page, url: string): Promise<void> {
  // A supplier opens with its contact email entered as an email, and its phone number
  await page.goto(`${url}/suppliers`)
  await rowOpener(dataGrid(page), 'name', 'Hillside Estates').click()
  const supplier = openedDrawer(page)
  await expect(supplier.locator('input[type="email"]')).toHaveValue(
    'orders@hillside-estates.example'
  )
  await expectDrawerToShow(supplier, '+44 20 7946 0101')

  // A product keeps its notes as long text
  await page.goto(`${url}/products`)
  await rowOpener(dataGrid(page), 'sku', 'TEA-ASM-250').click()
  await expect(openedDrawer(page).getByRole('textbox', { name: 'Notes' })).toHaveValue(
    'Malty and strong; the café trade buys it by the case.'
  )
}

/** APP-TEMPLATE-INVENTORY-014 — DAT-03 */
async function expectNumberFields(page: Page, url: string): Promise<void> {
  // Every movement numbers itself, each number its own
  const movements = await listRecords(page.request, url, 'movements')
  const refs = movements.map((r) => Number(r.fields['ref']))
  expect(refs.every((ref) => Number.isInteger(ref) && ref > 0)).toBe(true)
  expect(new Set(refs).size).toBe(movements.length)

  // A product keeps a reorder level, a supplier a rating out of five and a lead time in days
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  expect(assam.fields['reorder_level']).toBe(40)
  const hillside = await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])
  expect(hillside.fields['rating']).toBe(5)
  expect(hillside.fields['lead_time_days']).toBe(28)
}

/** APP-TEMPLATE-INVENTORY-015 — DAT-04 */
async function expectDateFields(page: Page, url: string): Promise<void> {
  // A movement keeps the day it happened, within the six weeks the seed covers
  const movements = await listRecords(page.request, url, 'movements')
  const days = movements.map((r) => String(r.fields['moved_at']).slice(0, 10))
  const sixWeeksAgo = new Date(Date.now() - 43 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  expect(days.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= sixWeeksAgo)).toBe(true)

  // A product keeps the moment it was last modified, written by the app itself
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  expect(String(assam.fields['updated_at'])).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  await page.goto(`${url}/products?record=${assam.id}`)
  await expectDrawerToShow(openedDrawer(page), 'Last modified')
}

/** APP-TEMPLATE-INVENTORY-016 — DAT-05 */
async function expectRecordedBy(page: Page, url: string): Promise<void> {
  // A movement names the team member who recorded it
  const movements = await listRecords(page.request, url, 'movements')
  expect(movements.every((r) => r.fields['recorded_by'] !== null)).toBe(true)
  await page.goto(`${url}/movements`)
  const cells = dataGrid(page).locator('tbody td[data-field="recorded_by"]')
  await expect(cells.filter({ hasText: 'Sam Whitlow' }).first()).toBeVisible()
  await expect(cells.filter({ hasText: 'Lena Marsh' }).first()).toBeVisible()
}

/** APP-TEMPLATE-INVENTORY-017 — DAT-07 */
async function expectProductPhotos(page: Page, url: string): Promise<void> {
  // A product opens with a place to drop its photos
  await page.goto(`${url}/products`)
  await rowOpener(dataGrid(page), 'sku', 'TEA-ASM-250').click()
  const drawer = openedDrawer(page)
  await expectDrawerToShow(drawer, 'Photo')
  await expect(drawer.locator('input[type="file"]')).toHaveCount(1)
}

/** APP-TEMPLATE-INVENTORY-018 — DAT-08 */
async function expectChoiceFields(page: Page, url: string): Promise<void> {
  // Each product has one of the four categories, each movement one of the three kinds
  const products = await listRecords(page.request, url, 'products')
  expect(new Set(products.map((r) => String(r.fields['category']))).size, 'categories in use').toBe(
    4
  )
  const kinds = new Set(
    (await listRecords(page.request, url, 'movements')).map((r) => r.fields['kind'])
  )
  expect([...kinds].sort()).toEqual(['Dispatched', 'Received'])

  // The category is picked from its list in the product sheet
  await page.goto(`${url}/products`)
  await rowOpener(dataGrid(page), 'sku', 'TEA-ASM-250').click()
  await expect(openedDrawer(page).getByRole('combobox', { name: 'Category' })).toContainText(
    'Black tea'
  )
}

/** APP-TEMPLATE-INVENTORY-019 — DAT-09 */
async function expectLinkedRecords(page: Page, url: string): Promise<void> {
  // A movement links to its product and its warehouse
  await page.goto(`${url}/movements`)
  const row = dataGrid(page)
    .locator('tbody tr')
    .filter({ hasText: 'Assam breakfast tea 250 g' })
    .first()
  await expect(row.locator('td[data-field="warehouse"]')).toHaveText(/Leeds|Bristol/)

  // A product's sheet lists the movements that link to it
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  await page.goto(`${url}/products?record=${assam.id}`)
  const linked = openedDrawer(page).getByRole('region', { name: 'Stock movements' })
  await expect(linked.getByRole('listitem')).not.toHaveCount(0)
}

/** APP-TEMPLATE-INVENTORY-020 — DAT-10 */
async function expectRollupAndCount(page: Page, url: string): Promise<void> {
  // A product's On hand is the sum of its movements
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  const linked = (assam.fields['movements'] as readonly unknown[]).map((m) =>
    String(typeof m === 'object' && m !== null && 'id' in m ? (m as { id: unknown }).id : m)
  )
  expect(linked.length).toBeGreaterThan(0)
  const movements = (await listRecords(page.request, url, 'movements')).filter((r) =>
    linked.includes(String(r.id))
  )
  const sum = movements.reduce((total, r) => total + Number(r.fields['quantity']), 0)
  expect(Number(assam.fields['on_hand'])).toBe(sum)
  expect(sum).toBe(22)

  // A supplier counts the products it supplies
  const kettlebrook = await recordBy(page.request, url, 'suppliers', [
    'name',
    'Kettlebrook Merchants',
  ])
  const supplied = (await listRecords(page.request, url, 'products')).filter((r) => {
    const supplier = r.fields['supplier'] as unknown
    const id =
      typeof supplier === 'object' && supplier !== null && 'id' in supplier
        ? (supplier as { id: unknown }).id
        : supplier
    return String(id) === String(kettlebrook.id)
  })
  expect(supplied.length).toBeGreaterThan(0)
  expect(Number(kettlebrook.fields['product_count'])).toBe(supplied.length)
}

/** APP-TEMPLATE-INVENTORY-021 — DAT-11 */
async function expectFormulaFields(page: Page, url: string): Promise<void> {
  // The stock state and the stock value are worked out from the stock on hand
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  expect(assam.fields['stock_state']).toBe('Reorder')
  expect(Number(assam.fields['stock_value'])).toBeCloseTo(9.5 * 22, 2)
  const earlGrey = await recordBy(page.request, url, 'products', ['sku', 'TEA-ERL-250'])
  expect(earlGrey.fields['stock_state']).toBe('In stock')

  // The grid shows the value in pounds
  await page.goto(`${url}/products`)
  const row = dataGrid(page).locator('tbody tr').filter({ hasText: 'TEA-ASM-250' })
  await expect(row.locator('td[data-field="stock_value"]')).toContainText('£209.00')
}

/** APP-TEMPLATE-INVENTORY-022 — DAT-06 */
async function expectOrganicCheckbox(page: Page, url: string): Promise<void> {
  // The herbal teas are ticked organic, the accessories are not
  const products = await listRecords(page.request, url, 'products')
  const herbal = products.filter((r) => r.fields['category'] === 'Herbal')
  expect(herbal.length).toBeGreaterThan(0)
  expect(herbal.every((r) => r.fields['organic'] === true)).toBe(true)
  const accessories = products.filter((r) => r.fields['category'] === 'Accessories')
  expect(accessories.every((r) => r.fields['organic'] === false)).toBe(true)

  await page.goto(`${url}/products?record=${herbal[0]?.id}`)
  await expect(openedDrawer(page).getByRole('checkbox', { name: 'Organic' })).toBeChecked()
}

/** APP-TEMPLATE-INVENTORY-023 — DAT-13 */
async function expectWriteOnlyPortalCode(page: Page, url: string): Promise<void> {
  // The supplier sheet takes a portal access code…
  const hillside = await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])
  await page.goto(`${url}/suppliers?record=${hillside.id}`)
  await expect(openedDrawer(page).getByLabel('Portal access code')).toHaveCount(1)

  // …which is written but never read back
  const written = await page.request.patch(`${url}/api/tables/suppliers/records/${hillside.id}`, {
    data: { fields: { portal_code: 'hillside-portal-7731' } },
  })
  expect(written.status()).toBe(200)
  const read = await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])
  expect(JSON.stringify(read.fields)).not.toContain('hillside-portal-7731')
}

/** APP-TEMPLATE-INVENTORY-024 — DAT-14 */
async function expectOpenWebsiteButton(page: Page, url: string): Promise<void> {
  // The supplier's site stands in for the real one, so the test never leaves the machine
  const hillside = await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])
  expect(hillside.fields['website']).toBe('https://www.hillside-estates.example')
  // (routed on the browser context, since the site opens in a tab of its own)
  await page
    .context()
    .route(/^https:\/\/www\.hillside-estates\.example\//, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Hillside Estates price list</h1>' })
    )

  // Each row of the suppliers grid carries a Website button
  await page.goto(`${url}/suppliers`)
  const grid = dataGrid(page)
  await expect(grid.locator('thead').getByText('Website', { exact: true })).toBeVisible()
  const row = grid.locator('tbody tr').filter({ hasText: 'Hillside Estates' })
  const button = row.getByRole('button', { name: 'Open website' })
  await expect(button).toHaveAttribute('data-button-action', 'url')

  // Pressing it on Hillside's row opens Hillside's website, not another
  // supplier's, in a new tab: an address a record holds on another site opens
  // apart from the app
  const [site] = await Promise.all([page.context().waitForEvent('page'), button.click()])
  await site.waitForLoadState()
  expect(site.url()).toMatch(/^https:\/\/www\.hillside-estates\.example\/?$/)
  await expect(site.getByRole('heading', { name: 'Hillside Estates price list' })).toBeVisible()

  // …with no handle on the app, which stays where Sam pressed the button
  expect(await site.evaluate(() => window.opener)).toBeNull()
  expect(new URL(page.url()).pathname).toBe('/suppliers')
  await site.close()
}

/** A tea product under the SKU given, every required field filled. */
const teaProduct = (sku: string) => ({
  sku,
  name: 'Milk oolong 100 g',
  category: 'Green tea',
  unit_price: 12.5,
})

/** APP-TEMPLATE-INVENTORY-025 — DAT-15 */
async function expectUniqueSku(page: Page, url: string): Promise<void> {
  try {
    // A product under a fresh SKU is added
    const fresh = await page.request.post(`${url}/api/tables/products/records`, {
      data: { fields: teaProduct('TEA-OOL-100') },
    })
    expect(fresh.ok()).toBe(true)
    // The same product under the sencha's SKU is refused, and the sencha stays alone
    const taken = await page.request.post(`${url}/api/tables/products/records`, {
      data: { fields: teaProduct('TEA-SEN-100') },
    })
    expect(taken.status()).toBeGreaterThanOrEqual(400)
    expect(taken.status()).toBeLessThan(500)
    expect(
      (await listRecords(page.request, url, 'products')).filter(
        (r) => r.fields['sku'] === 'TEA-SEN-100'
      )
    ).toHaveLength(1)
  } finally {
    // Put the seed back
    const all = await listRecords(page.request, url, 'products')
    const added = all.filter((r) => r.fields['name'] === 'Milk oolong 100 g')
    for (const extra of added) {
      await page.request.delete(`${url}/api/tables/products/records/${extra.id}`)
    }
  }
}

/** APP-TEMPLATE-INVENTORY-026 — DAT-16 */
async function expectMovementsIndexedByDate(): Promise<void> {
  // The ledger declares no index: its views sort on the movement date, and the
  // engine derives the index on moved_at from those sorts
  const movements = await scaffoldFile('config/tables/movements.yaml')
  expect(movements).not.toMatch(/^\s*indexes:/m)
  expect(movements).toMatch(/sorts:\s*\n\s*- \{ field: moved_at, direction: desc \}/)
}

/** APP-TEMPLATE-INVENTORY-112 — DAT-17 */
async function expectStockCountsFollowEachOther(page: Page, url: string): Promise<void> {
  // The Leeds count runs first; the Bristol count waits on it
  const leeds = await recordBy(page.request, url, 'warehouses', ['name', 'Leeds'])
  const bristol = await recordBy(page.request, url, 'warehouses', ['name', 'Bristol'])
  const created: Array<string | number> = []
  try {
    const first = await page.request.post(`${url}/api/tables/stock_counts/records`, {
      data: {
        fields: {
          name: 'October count, Leeds',
          warehouse: leeds.id,
          starts_on: '2026-10-12',
          ends_on: '2026-10-13',
        },
      },
    })
    expect(first.status()).toBe(201)
    const firstId = ((await first.json()) as { id: string | number }).id
    created.push(firstId)
    const second = await page.request.post(`${url}/api/tables/stock_counts/records`, {
      data: {
        fields: {
          name: 'October count, Bristol',
          warehouse: bristol.id,
          starts_on: '2026-10-14',
          ends_on: '2026-10-15',
          after: [firstId],
        },
      },
    })
    expect(second.status()).toBe(201)
    created.push(((await second.json()) as { id: string | number }).id)

    // The Leeds count runs two days late: the Bristol count starts the day after, two days long
    const late = await page.request.patch(`${url}/api/tables/stock_counts/records/${firstId}`, {
      data: { fields: { ends_on: '2026-10-15' } },
    })
    expect(late.ok()).toBe(true)
    const moved = await recordBy(page.request, url, 'stock_counts', [
      'name',
      'October count, Bristol',
    ])
    expect(moved.fields['starts_on']).toBe('2026-10-16')
    expect(moved.fields['ends_on']).toBe('2026-10-17')
  } finally {
    for (const id of created.reverse()) {
      await page.request.delete(`${url}/api/tables/stock_counts/records/${id}`)
    }
  }
}

/** APP-TEMPLATE-INVENTORY-113 — DAT-02 */
async function expectSupplierWebsites(page: Page, url: string): Promise<void> {
  // Every supplier keeps the address of its website
  const suppliers = await listRecords(page.request, url, 'suppliers')
  expect(suppliers).toHaveLength(5)
  for (const supplier of suppliers) {
    expect(String(supplier.fields['website']), String(supplier.fields['name'])).toMatch(
      /^https:\/\/www\.[a-z-]+\.example$/
    )
  }

  // Hillside's sheet takes it in a web-address input
  const hillside = await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])
  await page.goto(`${url}/suppliers?record=${hillside.id}`)
  const website = openedDrawer(page).getByRole('textbox', { name: 'Website', exact: true })
  await expect(website).toHaveValue('https://www.hillside-estates.example')
  await expect(website).toHaveAttribute('type', 'url')
}

/** APP-TEMPLATE-INVENTORY-114 — DAT-03 */
async function expectBrewTimes(page: Page, url: string): Promise<void> {
  // Each tea keeps how long it brews, in seconds; an accessory keeps none
  const expected: Readonly<Record<string, number | null>> = {
    'Black tea': 240,
    'Green tea': 120,
    Herbal: 300,
    Accessories: null,
  }
  for (const product of await listRecords(page.request, url, 'products')) {
    expect(product.fields['brew_time'], String(product.fields['sku'])).toBe(
      expected[String(product.fields['category'])]
    )
  }

  // The Assam's sheet shows its four minutes as hours, minutes and seconds
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  await page.goto(`${url}/products?record=${assam.id}`)
  await expect(openedDrawer(page).getByRole('textbox', { name: 'Brew time' })).toHaveValue(
    '0:04:00'
  )
}

/** APP-TEMPLATE-INVENTORY-115 — DAT-04 */
async function expectArrivalTimeAndAddedOn(page: Page, url: string): Promise<void> {
  // Every product keeps the moment it was added, written by the app itself
  const products = await listRecords(page.request, url, 'products')
  expect(
    products.every((r) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(r.fields['added_on'])))
  ).toBe(true)
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  await page.goto(`${url}/products?record=${assam.id}`)
  await expect(openedDrawer(page).locator('[data-field="added_on"]')).toContainText(/\d{4}/)

  // A delivery takes the moment it arrived; 08:30 UTC on 1 July reads 09:30 in London
  const delivery = await recordBy(page.request, url, 'movements', [
    'delivery_note_number',
    'DN-4401',
  ])
  try {
    const written = await page.request.patch(`${url}/api/tables/movements/records/${delivery.id}`, {
      data: { fields: { arrived_at: '2026-07-01T08:30:00Z' } },
    })
    expect(written.ok()).toBe(true)
    const read = await recordBy(page.request, url, 'movements', ['delivery_note_number', 'DN-4401'])
    expect(new Date(String(read.fields['arrived_at'])).toISOString()).toBe(
      '2026-07-01T08:30:00.000Z'
    )
    await page.goto(`${url}/movements?record=${delivery.id}`)
    await expect(
      openedDrawer(page).locator('input[name="arrived_at"][type="datetime-local"]')
    ).toHaveValue('2026-07-01T09:30')
  } finally {
    // Put the seed back
    await page.request.patch(`${url}/api/tables/movements/records/${delivery.id}`, {
      data: { fields: { arrived_at: null } },
    })
  }
}

/** The id of the user whose session an API client holds. */
async function sessionUserId(api: APIRequestContext, url: string): Promise<string> {
  const session = (await (await api.get(`${url}/api/auth/get-session`)).json()) as {
    readonly user: { readonly id: string }
  }
  return session.user.id
}

/** APP-TEMPLATE-INVENTORY-116 — DAT-05 */
async function expectAddedByAndModifiedBy(page: Page, url: string): Promise<void> {
  // A seeded product was added and last changed by the system
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  expect(assam.fields['added_by']).toBe('system')
  expect(assam.fields['modified_by']).toBe('system')

  const lena = await apiAs(url, LENA)
  const samId = await sessionUserId(page.request, url)
  const lenaId = await sessionUserId(lena, url)
  const created = await page.request.post(`${url}/api/tables/products/records`, {
    data: {
      fields: {
        sku: 'TEA-BAI-100',
        name: 'Silver needle 100 g',
        category: 'Green tea',
        unit_price: 18,
      },
    },
  })
  expect(created.status()).toBe(201)
  const id = ((await created.json()) as { id: string | number }).id
  try {
    // Sam adds a product: he is both who added it and who changed it last
    const added = await recordBy(page.request, url, 'products', ['sku', 'TEA-BAI-100'])
    expect(added.fields['added_by']).toBe(samId)
    expect(added.fields['modified_by']).toBe(samId)

    // Lena changes its reorder level: she is now who changed it last, Sam still who added it
    const edited = await lena.patch(`${url}/api/tables/products/records/${id}`, {
      data: { fields: { reorder_level: 10 } },
    })
    expect(edited.ok()).toBe(true)
    const after = await recordBy(page.request, url, 'products', ['sku', 'TEA-BAI-100'])
    expect(after.fields['added_by']).toBe(samId)
    expect(after.fields['modified_by']).toBe(lenaId)

    // The sheet names them both
    await page.goto(`${url}/products?record=${id}`)
    const drawer = openedDrawer(page)
    await expect(drawer.locator('[data-field="added_by"]')).toContainText('Sam Whitlow')
    await expect(drawer.locator('[data-field="modified_by"]')).toContainText('Lena Marsh')
  } finally {
    // Put the seed back
    await page.request.delete(`${url}/api/tables/products/records/${id}`)
    await lena.dispose()
  }
}

/** APP-TEMPLATE-INVENTORY-117 — DAT-08 */
async function expectBestForOccasions(page: Page, url: string): Promise<void> {
  // A tea may suit several occasions; an accessory suits none
  const expected: Readonly<Record<string, readonly string[] | null>> = {
    'Black tea': ['Breakfast', 'Afternoon'],
    'Green tea': ['Afternoon', 'Iced'],
    Herbal: ['Evening'],
    Accessories: null,
  }
  for (const product of await listRecords(page.request, url, 'products')) {
    expect(product.fields['occasions'], String(product.fields['sku'])).toEqual(
      expected[String(product.fields['category'])]
    )
  }

  // The Assam's sheet offers the four occasions, Breakfast and Afternoon ticked
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  await page.goto(`${url}/products?record=${assam.id}`)
  const bestFor = openedDrawer(page).getByRole('group', { name: 'Best for' })
  for (const [occasion, ticked] of [
    ['Breakfast', true],
    ['Afternoon', true],
    ['Evening', false],
    ['Iced', false],
  ] as const) {
    const box = bestFor.getByRole('checkbox', { name: occasion })
    if (ticked) await expect(box, occasion).toBeChecked()
    else await expect(box, occasion).not.toBeChecked()
  }
}

test.describe('US-TEMPLATE-INVENTORY-002: Tables and fields', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-012: DAT-01 · four linked tables, each record named by its first field',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted on its seed
      // WHEN: Sam lists each table and opens its grid
      // THEN: 5 suppliers, 2 warehouses, 6 products and 12 movements, a product and its supplier linked both ways, each grid led by its naming field
      await expectFourLinkedTables(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-013: DAT-02 · a supplier keeps a contact email and a phone number, and a product its notes as long text',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Hillside Estates and the Assam tea
      // WHEN: Sam opens each in its sheet
      // THEN: the email is an email input, the phone is shown, the notes are a text area
      await expectTypedTextFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-014: DAT-03 · a movement numbers itself, a product keeps a reorder level and a supplier a rating out of five',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded ledger, products and suppliers
      // WHEN: Sam reads them
      // THEN: every movement has its own number, the Assam tea a reorder level of 40, Hillside a rating of 5
      await expectNumberFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-015: DAT-04 · a movement keeps the day it happened and a product the moment it was last modified',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded ledger and the Assam tea
      // WHEN: Sam reads them and opens the tea
      // THEN: each movement has a day in the last six weeks, the tea a last-modified time shown in its sheet
      await expectDateFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-016: DAT-05 · a movement names the team member who recorded it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: movements recorded by Sam and by Lena
      // WHEN: Sam opens the ledger
      // THEN: the Recorded by column names both of them
      await expectRecordedBy(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-017: DAT-07 · a product opens with a place to drop its photos',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Assam tea
      // WHEN: Sam opens it in its sheet
      // THEN: the Photo field takes files
      await expectProductPhotos(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-018: DAT-08 · a product has one category from a list, and a movement one kind',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded products and ledger
      // WHEN: Sam reads them and opens the Assam tea
      // THEN: four categories and two kinds in use, the category picked from its list
      await expectChoiceFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-019: DAT-09 · a movement links to its product and its warehouse, and a product lists its movements back',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the ledger and the Assam tea
      // WHEN: Sam reads the ledger and opens the tea
      // THEN: a movement names its warehouse, the tea's sheet lists the movements linked to it
      await expectLinkedRecords(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-020: DAT-10 · a product sums its movements into its stock on hand, and a supplier counts the products it supplies',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Assam tea and Kettlebrook Merchants
      // WHEN: Sam reads them beside the ledger and the products
      // THEN: On hand is 22, the sum of its movements; Products supplied matches the products
      await expectRollupAndCount(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-021: DAT-11 · a product works out its stock state and its stock value from formulas',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Assam tea, under its reorder level, and the Earl Grey, above it
      // WHEN: Sam reads them and the products grid
      // THEN: Reorder and £209.00 for the Assam, In stock for the Earl Grey
      await expectFormulaFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-022: DAT-06 · the template adds an Organic checkbox to products, ticked on the herbal teas',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where products declare an organic checkbox the seed ticks
      // WHEN: Sam reads the products and opens a herbal tea
      // THEN: the herbal teas are organic, the accessories are not, the sheet shows the ticked box
      await expectOrganicCheckbox(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-INVENTORY-023: DAT-13 · the template keeps a supplier portal access code in a write-only field, never shown back',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where suppliers declare a write-only portal_code field
      // WHEN: Sam writes Hillside's code and reads the supplier back
      // THEN: the sheet takes the code, the record never returns it
      await expectWriteOnlyPortalCode(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-024: DAT-14 · the suppliers grid has a Website column whose Open website button opens the website of the supplier it is pressed on',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the suppliers grid, with a url button field opening $record.website
      // WHEN: Sam presses Open website on the row of Hillside Estates
      // THEN: Hillside's website opens in a new tab, and the app stays on /suppliers
      await expectOpenWebsiteButton(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-025: DAT-15 · a second product under an SKU already in use is refused',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the sencha, under TEA-SEN-100
      // WHEN: Sam adds a product under a fresh SKU, then another under TEA-SEN-100
      // THEN: the first is added, the second refused, and the sencha stays alone
      await expectUniqueSku(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-026: DAT-16 · the template declares no index on the movements: its ledger views sort on the date, which the engine indexes from those sorts',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded
      // WHEN: its config/tables/movements.yaml is read
      // THEN: it declares no indexes key, and its views sort on moved_at
      await expectMovementsIndexedByDate()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-112: DAT-17 · the template plans its stock counts with a first and a last day, each count after the one it waits on, so a count that runs late pushes the next one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Leeds and Bristol counts, Bristol waiting on Leeds, where the template declares its stock counts and their date dependency
      // WHEN: Sam moves the last day of the Leeds count two days later
      // THEN: the Bristol count starts the day after it and keeps its two days
      await expectStockCountsFollowEachOther(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-113: DAT-02 · every supplier keeps the address of its website, entered in the sheet as a web address',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the five seeded suppliers, each with its website
      // WHEN: Sam reads them and opens Hillside Estates
      // THEN: each website is an https address, and Hillside's sits in a URL input
      await expectSupplierWebsites(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-114: DAT-03 · a tea keeps how long it brews as a duration, shown in its sheet in hours, minutes and seconds',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: black teas brewing 240 seconds, green teas 120, herbal teas 300, accessories none
      // WHEN: Sam reads the products and opens the Assam tea
      // THEN: each brew time is stored in seconds, and the Assam's sheet reads 0:04:00
      await expectBrewTimes(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-115: DAT-04 · a product keeps the moment it was added, and a delivery the moment it arrived, read in London time',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded products and the opening Assam delivery, DN-4401
      // WHEN: Sam reads the products, then sets the delivery's arrival to 08:30 UTC on 1 July
      // THEN: each product has its added-on moment, the arrival reads back as written, and its sheet shows 09:30
      await expectArrivalTimeAndAddedOn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-116: DAT-05 · a product names who added it and who changed it last',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded Assam tea, written by the system
      // WHEN: Sam adds a Silver needle tea and Lena changes its reorder level
      // THEN: the Assam names the system twice; the new tea names Sam as who added it and Lena as who changed it last, in the record and its sheet
      await expectAddedByAndModifiedBy(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-117: DAT-08 · a tea may suit several occasions picked from a list, Breakfast, Afternoon, Evening or Iced',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: black teas for breakfast and afternoon, green teas for afternoon and iced, herbal teas for the evening
      // WHEN: Sam reads the products and opens the Assam tea
      // THEN: each product holds its occasions, and the Assam's sheet ticks Breakfast and Afternoon among the four
      await expectBestForOccasions(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-DAT-REGRESSION: the tables and their fields hold what the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-012: four linked tables', async () => {
        await expectFourLinkedTables(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-013: typed text fields', async () => {
        await expectTypedTextFields(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-014: number fields', async () => {
        await expectNumberFields(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-015: date fields', async () => {
        await expectDateFields(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-016: who recorded a movement', async () => {
        await expectRecordedBy(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-017: product photos', async () => {
        await expectProductPhotos(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-018: choice fields', async () => {
        await expectChoiceFields(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-019: linked records', async () => {
        await expectLinkedRecords(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-020: the rollup and the count', async () => {
        await expectRollupAndCount(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-021: the formulas', async () => {
        await expectFormulaFields(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-025: a unique SKU', async () => {
        await expectUniqueSku(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-022: the organic checkbox', async () => {
        await expectOrganicCheckbox(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-026: no declared index, the views sorting on the movement date', async () => {
        await expectMovementsIndexedByDate()
      })

      await test.step('APP-TEMPLATE-INVENTORY-112: the stock counts that follow each other', async () => {
        await expectStockCountsFollowEachOther(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-113: the supplier websites', async () => {
        await expectSupplierWebsites(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-115: the added-on and arrival moments', async () => {
        await expectArrivalTimeAndAddedOn(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-116: who added a product and who changed it last', async () => {
        await expectAddedByAndModifiedBy(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-117: the occasions a tea suits', async () => {
        await expectBestForOccasions(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-114: brew times as durations', async () => {
        await expectBrewTimes(page, url)
      })

      // Last: the step ends on the supplier's website, outside the app
      await test.step("APP-TEMPLATE-INVENTORY-024: the Open website button in the grid opens Hillside's website in a new tab, and the app stays", async () => {
        await expectOpenWebsiteButton(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-INVENTORY-023
    }
  )
})
