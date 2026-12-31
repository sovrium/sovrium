/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  FORECAST_BATCHES,
  NADIA,
  SEED_DAY,
  TOM,
  apiAs,
  dataGrid,
  listRecords,
  openedDrawer,
  recordBy,
  recordRows,
  removeWorkbook,
  saveStatus,
  scaffoldFile,
  signIn,
  supplierBatches,
  useSeededTemplate,
  workbookCell,
  workbookCopy,
  workbookSheet,
} from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: records and editing (area REC)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-004)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, REC-01 to REC-12
 *
 * Every criterion asserts what the template does today, and the regression
 * folds them all.
 */

/** Put back the fields of the expenses as they were before a criterion wrote them. */
async function restore(
  page: Page,
  url: string,
  before: readonly { id: string | number; fields: Readonly<Record<string, unknown>> }[],
  fields: readonly string[]
): Promise<void> {
  for (const row of before) {
    await page.request.patch(`${url}/api/tables/expenses/records/${row.id}`, {
      data: { fields: Object.fromEntries(fields.map((f) => [f, row.fields[f] ?? null])) },
    })
  }
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-036 — REC-01 */
async function expectCellEditedInPlace(page: Page, url: string): Promise<void> {
  const before = await recordBy(page.request, url, 'expenses', ['merchant', 'Bureau Plus'])
  await page.goto(`${url}/expenses`)
  const rows = recordRows(dataGrid(page))
  await expect(rows).toHaveCount(6)
  const index = await rows.evaluateAll((trs) =>
    trs.findIndex((tr) =>
      tr.querySelector('td[data-field="merchant"]')?.textContent?.includes('Bureau Plus')
    )
  )
  const cell = rows.nth(index).locator('td[data-field="merchant"]')
  try {
    // A double-click opens the cell's editor; Enter writes what was typed
    await cell.dblclick()
    await cell.locator('input').fill('Bureau Plus, quai de la Fosse')
    await cell.locator('input').press('Enter')
    await expect
      .poll(async () =>
        (await listRecords(page.request, url, 'expenses')).some(
          (r) => r.fields['merchant'] === 'Bureau Plus, quai de la Fosse'
        )
      )
      .toBe(true)
  } finally {
    await restore(page, url, [before], ['merchant'])
  }
}

/** APP-TEMPLATE-EXPENSES-037 — REC-02 */
async function expectAddAndDeleteRow(page: Page, url: string): Promise<void> {
  // New expense opens an empty row in the drawer, and Save adds it
  await page.goto(`${url}/expenses`)
  await page
    .getByRole('group', { name: 'Expense controls' })
    .getByRole('button', { name: 'New expense' })
    .click()
  const drawer = openedDrawer(page)
  await drawer.getByRole('textbox', { name: 'Merchant' }).fill('Papeterie du Port')
  await drawer.getByRole('textbox', { name: 'Amount' }).fill('18.6')
  await drawer.getByRole('combobox', { name: 'Category' }).click()
  await page.getByRole('option', { name: 'Office', exact: true }).click()
  await drawer.getByLabel(/^Date/).fill('2026-11-08')
  await drawer.getByRole('button', { name: 'Save', exact: true }).click()
  try {
    await expect
      .poll(async () =>
        (await listRecords(page.request, url, 'expenses')).some(
          (r) => r.fields['merchant'] === 'Papeterie du Port'
        )
      )
      .toBe(true)
    // The admin deletes it, and the sheet is back to its six rows
    const added = await recordBy(page.request, url, 'expenses', ['merchant', 'Papeterie du Port'])
    expect((await page.request.delete(`${url}/api/tables/expenses/records/${added.id}`)).ok()).toBe(
      true
    )
    await page.goto(`${url}/expenses`)
    await expect(recordRows(dataGrid(page))).toHaveCount(6)
  } finally {
    for (const row of (await listRecords(page.request, url, 'expenses')).filter(
      (r) => r.fields['merchant'] === 'Papeterie du Port'
    )) {
      await page.request.delete(`${url}/api/tables/expenses/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-EXPENSES-038 — REC-03 */
async function expectPastedRowsAdded(page: Page, url: string): Promise<void> {
  // Two budget lines copied from a spreadsheet, a header line first, are pasted on the sheet
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(`${url}/budgets`)
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(5)
  await page.evaluate(() =>
    navigator.clipboard.writeText('category\tmonthly_budget\nTraining\t150\nEvents\t200')
  )
  await recordRows(grid).first().locator('td[data-field="category"]').click()
  await page.keyboard.press('ControlOrMeta+V')
  try {
    // A preview names what will be added, and Paste adds it
    const preview = page.getByRole('dialog')
    await expect(preview).toContainText('Training')
    await preview.getByRole('button', { name: 'Paste', exact: true }).click()
    await expect.poll(async () => (await listRecords(page.request, url, 'budgets')).length).toBe(7)
  } finally {
    for (const row of (await listRecords(page.request, url, 'budgets')).filter((r) =>
      ['Training', 'Events'].includes(String(r.fields['category']))
    )) {
      await page.request.delete(`${url}/api/tables/budgets/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-EXPENSES-039 — REC-04 */
async function expectFillHandleCopiesDown(page: Page, url: string): Promise<void> {
  const before = await listRecords(page.request, url, 'expenses')
  await page.goto(`${url}/expenses`)
  const rows = recordRows(dataGrid(page))
  await expect(rows).toHaveCount(6)
  // The first row's VAT rate, dragged by its fill handle onto the next row, is copied there
  const first = rows.nth(0).locator('td[data-field="vat_rate"]')
  const second = rows.nth(1).locator('td[data-field="vat_rate"]')
  const rate = (await first.innerText()).trim()
  await first.click()
  const handle = first.locator('[data-fill-handle]')
  await expect(handle).toBeVisible()
  try {
    const from = await handle.boundingBox()
    const to = await second.boundingBox()
    if (from === null || to === null) throw new Error('the grid is not laid out')
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 })
    await page.mouse.up()
    await expect(second).toHaveText(rate)
  } finally {
    await restore(page, url, before, ['vat_rate'])
  }
}

/** A one-pixel PNG, standing for the photo of a receipt. */
const RECEIPT_PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** APP-TEMPLATE-EXPENSES-040 — REC-07 */
async function expectReceiptAttached(page: Page, url: string): Promise<void> {
  const tom = await apiAs(url, TOM)
  const typeforge = await recordBy(tom, url, 'expenses', ['merchant', 'Typeforge'])
  try {
    // Tom uploads the photo of the Typeforge invoice to the receipts bucket and attaches it
    const upload = await tom.post('/api/buckets/receipts/files', {
      multipart: {
        file: { name: 'typeforge-1147.png', mimeType: 'image/png', buffer: RECEIPT_PHOTO },
      },
    })
    expect(upload.status()).toBe(201)
    const key = ((await upload.json()) as { key: string }).key
    const attached = await tom.patch(`/api/tables/expenses/records/${typeforge.id}`, {
      data: { fields: { receipt: key } },
    })
    expect(attached.status()).toBe(200)

    // The sheet shows the file in the expense's Receipt cell, and its drawer keeps it
    await page.goto(`${url}/expenses`)
    const cell = dataGrid(page)
      .locator('tbody tr')
      .filter({ hasText: 'Typeforge' })
      .locator('td[data-field="receipt"]')
    await expect(cell).toContainText('typeforge-1147.png')
    await page.goto(`${url}/expenses?record=${typeforge.id}`)
    await expect(openedDrawer(page)).toContainText('typeforge-1147.png')
  } finally {
    await tom.patch(`/api/tables/expenses/records/${typeforge.id}`, {
      data: { fields: { receipt: null } },
    })
    await tom.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-041 — REC-08 */
async function expectSpreadsheetShortcuts(page: Page, url: string): Promise<void> {
  const id = await workbookCopy(page.request, url, '2027 forecast, shortcuts', FORECAST_BATCHES)
  try {
    await page.goto(`${url}/workbooks/${id}`)
    const sheet = workbookSheet(page)
    await expect(workbookCell(page, 'C8')).toHaveText('28200')

    // F2 opens the selected cell for editing; Escape puts it back as it was
    await workbookCell(page, 'B3').click()
    await page.keyboard.press('F2')
    await expect(sheet.getByRole('textbox', { name: 'Cell B3' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(workbookCell(page, 'B3')).toHaveText('600')

    // Ctrl+F (⌘F) opens the find bar
    await page.keyboard.press('ControlOrMeta+f')
    await expect(
      sheet.getByRole('search').getByRole('textbox', { name: 'Find in sheet' })
    ).toBeVisible()
    await page.keyboard.press('Escape')

    // Ctrl+H opens Find and replace
    await workbookCell(page, 'A3').click()
    await page.keyboard.press('ControlOrMeta+h')
    await expect(page.getByRole('dialog', { name: 'Find and replace' })).toBeVisible()
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

/**
 * The studio's time zone, as the scaffold's `.env.example` sets it. The copy this
 * file boots runs with it, as an operator who copies `.env.example` would.
 */
const STUDIO_TIME_ZONE = 'Europe/Paris'

/** APP-TEMPLATE-EXPENSES-042 — REC-10 */
async function expectStudioTimeZone(page: Page, url: string): Promise<void> {
  // The scaffold sets the studio's time zone, the one this copy runs with
  expect(await scaffoldFile('.env.example')).toMatch(
    new RegExp(`^#?\\s*SOVRIUM_TIMEZONE=${STUDIO_TIME_ZONE}$`, 'm')
  )
  // An expense added now shows when it was added in Paris time, whatever the host's clock
  const travel = await recordBy(page.request, url, 'budgets', ['category', 'Travel'])
  const created = await page.request.post(`${url}/api/tables/expenses/records`, {
    data: {
      fields: {
        date: SEED_DAY,
        merchant: 'Kiosque Montparnasse',
        category: travel.id,
        amount: 4.2,
      },
    },
  })
  expect(created.status()).toBe(201)
  const row = (await created.json()) as { id: string | number; fields: { created_at: string } }
  try {
    const at = new Date(row.fields.created_at)
    const paris = (hour12: boolean) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: STUDIO_TIME_ZONE,
        hour: hour12 ? 'numeric' : '2-digit',
        minute: '2-digit',
        hour12,
      })
        .format(at)
        .replace(/\s?(am|pm)$/i, '')
    await page.goto(`${url}/expenses?record=${row.id}`)
    await expect(openedDrawer(page)).toContainText(
      new RegExp(`(${paris(false)}|${paris(true)}\\s?[AP]M)`, 'i')
    )
  } finally {
    await page.request.delete(`${url}/api/tables/expenses/records/${row.id}`)
  }
}

/** APP-TEMPLATE-EXPENSES-080 — REC-05 */
async function expectSupplierListCleaned(page: Page, url: string): Promise<void> {
  // The template lists the Supplier list among its workbooks
  await page.goto(`${url}/workbooks`)
  await expect(page.getByText('Supplier list', { exact: true }).first()).toBeVisible()
  const id = await workbookCopy(
    page.request,
    url,
    'Supplier list, November clean-up',
    supplierBatches()
  )
  try {
    await page.goto(`${url}/workbooks/${id}`)
    await expect(workbookCell(page, 'A2')).toHaveText('Papeterie du Port;Nantes')

    // Remove duplicates, under the header row, takes out the second Papeterie du Port
    await workbookCell(page, 'A2').click()
    const data = workbookSheet(page).getByRole('button', { name: 'Data', exact: true })
    await data.click()
    await page.getByRole('menuitem', { name: 'Remove duplicates…' }).click()
    const dedupe = page.getByRole('dialog', { name: 'Remove duplicates' })
    await dedupe.getByRole('textbox', { name: 'Range' }).fill('A1:A6')
    await dedupe.getByRole('checkbox', { name: 'The range has a header row' }).check()
    await dedupe.getByRole('button', { name: 'Remove duplicates' }).click()
    await expect(saveStatus(page)).toHaveText('Saved. Duplicate rows removed: 1. Rows left: 4.')
    await expect(workbookCell(page, 'A4')).toHaveText('Verdure;Lyon')

    // Split text to columns at the semicolon puts each city in the next column
    await data.click()
    await page.getByRole('menuitem', { name: 'Split text to columns…' }).click()
    const split = page.getByRole('dialog', { name: 'Split text to columns' })
    await split.getByRole('textbox', { name: 'Range' }).fill('A1:A5')
    await split.getByLabel('Separator').selectOption({ label: 'Semicolon' })
    await split.getByRole('button', { name: 'Split' }).click()
    await expect(workbookCell(page, 'A2')).toHaveText('Papeterie du Port')
    await expect(workbookCell(page, 'B1')).toHaveText('City')
    await expect(workbookCell(page, 'B2')).toHaveText('Nantes')
    await expect(workbookCell(page, 'B5')).toHaveText('Paris')
    await expect(workbookCell(page, 'A6')).toHaveText('')
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

/** APP-TEMPLATE-EXPENSES-081 — REC-09 */
async function expectSupplierListSpellChecked(page: Page, url: string): Promise<void> {
  const id = await workbookCopy(page.request, url, 'Supplier list, spelling', supplierBatches())
  try {
    await page.goto(`${url}/workbooks/${id}`)
    const formulaBar = workbookSheet(page).getByRole('textbox', { name: 'Formula bar' })
    await expect(workbookCell(page, 'A2')).toHaveText('Papeterie du Port;Nantes')

    // A supplier name typed into the Formula bar is spell-checked; a formula never is
    await workbookCell(page, 'A7').click()
    await formulaBar.fill('Atelier Lumiere;Lyon')
    await expect(formulaBar).toHaveAttribute('spellcheck', 'true')
    await formulaBar.fill('=COUNTA(A2:A6)')
    await expect(formulaBar).toHaveAttribute('spellcheck', 'false')
    await page.keyboard.press('Escape')

    // Spelling suggestions in the Data menu switch the checker off for the sheet
    await workbookSheet(page).getByRole('button', { name: 'Data', exact: true }).click()
    const spelling = page.getByRole('menuitemcheckbox', { name: 'Spelling suggestions' })
    await expect(spelling).toHaveAttribute('aria-checked', 'true')
    await spelling.click()
    await expect(saveStatus(page)).toHaveText('Saved.')
    await page.reload()
    await workbookCell(page, 'A7').click()
    await formulaBar.fill('Atelier Lumiere;Lyon')
    await expect(formulaBar).toHaveAttribute('spellcheck', 'false')
    await page.keyboard.press('Escape')
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

/** APP-TEMPLATE-EXPENSES-083 — REC-06 */
async function expectYearSoughtFromTravel(page: Page, url: string): Promise<void> {
  const id = await workbookCopy(page.request, url, '2027 forecast, goal seek', FORECAST_BATCHES)
  try {
    await page.goto(`${url}/workbooks/${id}`)
    await expect(workbookCell(page, 'C8')).toHaveText('28200')

    // Nadia selects the year's total and opens Goal seek from the Data menu
    await workbookCell(page, 'C8').click()
    await workbookSheet(page).getByRole('button', { name: 'Data', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Goal seek…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Goal seek' })
    await expect(dialog.getByRole('textbox', { name: 'Set cell' })).toHaveValue('C8')

    // She asks which monthly Travel budget keeps the year at 30,000
    await dialog.getByRole('textbox', { name: 'To value' }).fill('30000')
    await dialog.getByRole('textbox', { name: 'By changing cell' }).fill('B3')
    await dialog.getByRole('button', { name: 'Solve' }).click()

    // Travel is set to 750 a month, and the year reaches 30,000
    await expect(saveStatus(page)).toHaveText('Saved. B3 is now 750.')
    await expect(dialog).toBeHidden()
    await expect(workbookCell(page, 'B3')).toHaveText('750')
    await expect(workbookCell(page, 'C3')).toHaveText('9000')
    await expect(workbookCell(page, 'C8')).toHaveText('30000')
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

/** APP-TEMPLATE-EXPENSES-091 — REC-01 */
async function expectForecastEditedInPlace(page: Page, url: string): Promise<void> {
  const id = await workbookCopy(page.request, url, '2027 forecast, in place', FORECAST_BATCHES)
  try {
    await page.goto(`${url}/workbooks/${id}`)
    const sheet = workbookSheet(page)
    const formulaBar = sheet.getByRole('textbox', { name: 'Formula bar' })
    const nameBox = sheet.getByRole('textbox', { name: 'Name box' })

    // A selected cell is named in the Name box, its formula in the Formula bar, its value in the grid
    await workbookCell(page, 'C4').click()
    await expect(nameBox).toHaveValue('C4')
    await expect(formulaBar).toHaveValue('=B4*Assumptions!B3')
    await expect(workbookCell(page, 'C4')).toHaveText('3600')

    // Typing over the Meals budget writes it on Enter, and the year follows
    await workbookCell(page, 'B4').click()
    await page.keyboard.type('350')
    await page.keyboard.press('Enter')
    await expect(workbookCell(page, 'C4')).toHaveText('4200')
    await expect(workbookCell(page, 'C8')).toHaveText('28800')

    // A formula typed into the Formula bar for Office reads a fifth of Equipment
    await nameBox.fill('B5')
    await nameBox.press('Enter')
    await formulaBar.fill('=B7/5')
    await formulaBar.press('Enter')
    await expect(workbookCell(page, 'B5')).toHaveText('160')
    await expect(workbookCell(page, 'C8')).toHaveText('27720')

    // Both are stored: a reload shows them
    await page.reload()
    await expect(workbookCell(page, 'B4')).toHaveText('350')
    await expect(workbookCell(page, 'C8')).toHaveText('27720')
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

test.describe('US-TEMPLATE-EXPENSES-004: Records and editing', () => {
  // Booted with the time zone the scaffold's .env.example sets (REC-10)
  const app = useSeededTemplate({ SOVRIUM_TIMEZONE: STUDIO_TIME_ZONE })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-036: REC-01 · a cell of the expense sheet is edited in place, the value typed written on Enter',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she double-clicks the Bureau Plus merchant, types a new name and presses Enter
      // THEN: the row is written with the new name
      await expectCellEditedInPlace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-037: REC-02 · New expense adds a row from the drawer, and the admin deletes it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she adds a stationery expense, then deletes it
      // THEN: the row is written, then gone
      await expectAddAndDeleteRow(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-038: REC-03 · rows copied from a spreadsheet and pasted on the budget sheet are previewed, then added',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the budget sheet, two lines with their header in the clipboard
      // WHEN: she pastes them and confirms the preview
      // THEN: seven budget lines
      await expectPastedRowsAdded(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-039: REC-04 · dragging the fill handle of a VAT rate onto the next row copies it there',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she drags the first row's VAT rate handle onto the second row
      // THEN: the second row takes the same rate
      await expectFillHandleCopiesDown(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-040: REC-07 · the template keeps the photo of a receipt as a file attached to its expense, shown in its cell and its drawer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose expense receipt is an attachment kept in a receipts bucket
      // WHEN: Tom uploads the photo of the Typeforge invoice and attaches it to his expense
      // THEN: the Receipt cell and the drawer name the file
      await expectReceiptAttached(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-041: REC-08 · the forecast workbook answers the spreadsheet shortcuts F2, Ctrl+F and Ctrl+H',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which has a workbooks page, and a copy of the 2027 forecast
      // WHEN: Nadia presses F2 on a cell, then Ctrl+F, then Ctrl+H
      // THEN: the cell opens for editing, the find bar opens, then Find and replace
      await expectSpreadsheetShortcuts(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-042: REC-10 · the template runs in the time zone its scaffold sets, Europe/Paris, so an expense shows the Paris time it was added',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted with the SOVRIUM_TIMEZONE its scaffold's .env.example sets, Europe/Paris
      // WHEN: Nadia adds an expense and opens it in the drawer
      // THEN: the drawer shows the time it was added in Paris
      await expectStudioTimeZone(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-EXPENSES-080: REC-05 · the Supplier list workbook's Data menu removes a repeated supplier and splits each supplier's city into the next column",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which lists a Supplier list workbook, and a copy of it holding six lines
      // WHEN: Nadia removes the duplicates under its header row, then splits it at the semicolon
      // THEN: one repeated supplier is removed, four are left, and each city sits in column B
      await expectSupplierListCleaned(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-EXPENSES-081: REC-09 · the Supplier list's Formula bar is spell-checked for text and never for a formula, and the Data menu switches the suggestions off",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a copy of the template's Supplier list workbook
      // WHEN: Nadia types a supplier name, then a formula, then switches Spelling suggestions off
      // THEN: the name is checked, the formula is not, and after a reload nothing is checked
      await expectSupplierListSpellChecked(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-083: REC-06 · goal seek on the 2027 forecast finds the monthly Travel budget that keeps the year at 30,000',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a copy of the template's 2027 forecast, its year at 28,200
      // WHEN: Nadia seeks 30,000 in the year's total by changing the Travel budget, from the Data menu
      // THEN: Travel is set to 750 a month and the year reads 30,000
      await expectYearSoughtFromTravel(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-091: REC-01 · a cell of the 2027 forecast is edited in place or in the Formula bar, and the year follows',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a copy of the template's 2027 forecast
      // WHEN: Nadia reads a formula in the Formula bar, types over the Meals budget, then types a formula for Office
      // THEN: each is written, the year is worked out again, and a reload keeps both
      await expectForecastEditedInPlace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-REC-REGRESSION: rows are edited, added, pasted and filled as on a spreadsheet',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EXPENSES-040: a receipt attached to its expense', async () => {
        await expectReceiptAttached(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-042: the Paris time an expense was added', async () => {
        await expectStudioTimeZone(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-041: the forecast workbook answers the spreadsheet shortcuts F2, Ctrl+F and', async () => {
        await expectSpreadsheetShortcuts(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-080: the Supplier list workbook’s Data menu removes a repeated supplier and', async () => {
        await expectSupplierListCleaned(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-081: the Supplier list’s Formula bar is spell-checked for text and never fo', async () => {
        await expectSupplierListSpellChecked(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-083: goal seek on the 2027 forecast finds the monthly Travel budget that ke', async () => {
        await expectYearSoughtFromTravel(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-091: a cell of the 2027 forecast is edited in place or in the Formula bar', async () => {
        await expectForecastEditedInPlace(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-036: a cell edited in place', async () => {
        await expectCellEditedInPlace(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-037: a row added and deleted', async () => {
        await expectAddAndDeleteRow(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-038: a paste', async () => {
        await expectPastedRowsAdded(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-039: the fill handle', async () => {
        await expectFillHandleCopiesDown(page, url)
      })
    }
  )
})
