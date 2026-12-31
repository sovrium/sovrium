/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NADIA,
  SEEDED_TABLES,
  TOM,
  dataGrid,
  euros,
  listRecords,
  openedDrawer,
  recordBy,
  recordRows,
  sessionUserId,
  apiAs,
  signIn,
  useSeededTemplate,
  FORECAST_BATCHES,
  readWorkbook,
  removeWorkbook,
  sheetTab,
  workbookCell,
  workbookCopy,
  workbookSheet,
} from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: tables and fields (area DAT)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-002)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, DAT-01 to DAT-14
 *
 * One criterion per row in scope, each asserting what the template does; the regression replays
 * them all.
 */

/** The id a link or a person holds, whether it is returned bare or as `{ id }`. */
const idOf = (value: unknown): string =>
  String(
    typeof value === 'object' && value !== null && 'id' in value
      ? (value as { id: unknown }).id
      : value
  )

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-011 — DAT-01 */
async function expectTwoSheetsOfRecords(page: Page, url: string): Promise<void> {
  for (const [table, count] of SEEDED_TABLES) {
    expect(await listRecords(page.request, url, table), table).toHaveLength(count)
  }
  // Each sheet is a page whose grid holds one row per record
  for (const [path, count] of [
    ['/expenses', 6],
    ['/budgets', 5],
  ] as const) {
    await page.goto(`${url}${path}`)
    await expect(recordRows(dataGrid(page)), path).toHaveCount(count)
  }
}

/** APP-TEMPLATE-EXPENSES-012 — DAT-02 */
async function expectFormattedTables(page: Page, url: string): Promise<void> {
  // Each sheet is a table: a header row naming the fields and a totals line under them
  await page.goto(`${url}/budgets`)
  const grid = dataGrid(page)
  for (const header of ['Category', 'Monthly budget', 'Spent', 'Remaining', 'State']) {
    await expect(grid.locator('thead')).toContainText(header)
  }
  await expect(grid.locator('tfoot')).toContainText('Lines')
  await expect(grid.locator('tfoot')).toContainText(euros(2350))
}

/** APP-TEMPLATE-EXPENSES-013 — DAT-03 */
async function expectBudgetReadsItsExpenses(page: Page, url: string): Promise<void> {
  // A budget line sums the counted expenses linked to it, and works out what is left
  // Travel sums its three expenses; the only meal is rejected, so Meals has spent nothing
  const expenses = await listRecords(page.request, url, 'expenses')
  for (const [category, budget, rows] of [
    ['Travel', 600, 3],
    ['Meals', 300, 0],
  ] as const) {
    const line = await recordBy(page.request, url, 'budgets', ['category', category])
    const counted = expenses.filter(
      (r) =>
        idOf(r.fields['category']) === String(line.id) &&
        ['Submitted', 'Approved', 'Reimbursed'].includes(String(r.fields['status']))
    )
    expect(counted, category).toHaveLength(rows)
    const spent = counted.reduce((sum, r) => sum + Number(r.fields['amount']), 0)
    expect(Number(line.fields['spent'] ?? 0), category).toBeCloseTo(spent, 2)
    expect(Number(line.fields['remaining']), category).toBeCloseTo(budget - spent, 2)
  }
}

/** APP-TEMPLATE-EXPENSES-014 — DAT-04 */
async function expectTypedFields(page: Page, url: string): Promise<void> {
  const rail = await recordBy(page.request, url, 'expenses', ['merchant', 'Ligne Ouest rail'])
  expect(String(rail.fields['date'])).toMatch(/^2026-10-14/)
  expect(rail.fields['amount']).toBe(84.5)
  expect(rail.fields['vat_rate']).toBe(10)
  expect(rail.fields['status']).toBe('Approved')
  expect(rail.fields['billable']).toBe(false)
  const travel = await recordBy(page.request, url, 'budgets', ['category', 'Travel'])
  expect(idOf(rail.fields['category'])).toBe(String(travel.id))
}

/** APP-TEMPLATE-EXPENSES-015 — DAT-05 */
async function expectPeopleAndLinks(page: Page, url: string): Promise<void> {
  // An expense names the member who paid it; the sheet shows the person and the budget line
  const tom = await apiAs(url, TOM)
  const tomId = await sessionUserId(tom, url)
  await tom.dispose()
  const rail = await recordBy(page.request, url, 'expenses', ['merchant', 'Ligne Ouest rail'])
  expect(idOf(rail.fields['paid_by'])).toBe(tomId)
  await page.goto(`${url}/expenses`)
  const row = dataGrid(page).locator('tbody tr').filter({ hasText: 'Ligne Ouest rail' })
  await expect(row.locator('td[data-field="paid_by"]')).toContainText('Tom Berger')
  await expect(row.locator('td[data-field="category"]')).toContainText('Travel')
}

/** APP-TEMPLATE-EXPENSES-016 — DAT-06 */
async function expectStatusDropdown(page: Page, url: string): Promise<void> {
  // The Status of an expense is picked from four options
  const rail = await recordBy(page.request, url, 'expenses', ['merchant', 'Ligne Ouest rail'])
  await page.goto(`${url}/expenses?record=${rail.id}`)
  await openedDrawer(page).getByRole('combobox', { name: 'Status' }).click()
  for (const option of ['Submitted', 'Approved', 'Reimbursed', 'Rejected']) {
    await expect(page.getByRole('option', { name: option, exact: true })).toBeVisible()
  }
  await page.keyboard.press('Escape')
}

/** APP-TEMPLATE-EXPENSES-017 — DAT-07 */
async function expectRebillCheckbox(page: Page, url: string): Promise<void> {
  const billable = (await listRecords(page.request, url, 'expenses')).filter(
    (r) => r.fields['billable'] === true
  )
  expect(billable.map((r) => r.fields['merchant']).sort()).toEqual(
    ['Hôtel des Quais', 'Skylane Air', 'Typeforge'].sort()
  )
  // The sheet shows the field as a checkbox, ticked on a rebilled expense
  await page.goto(`${url}/expenses`)
  const row = dataGrid(page).locator('tbody tr').filter({ hasText: 'Typeforge' })
  await expect(row.locator('td[data-field="billable"]').getByRole('checkbox')).toBeChecked()
}

/** APP-TEMPLATE-EXPENSES-018 — DAT-08 */
async function expectFormats(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  const row = dataGrid(page).locator('tbody tr').filter({ hasText: 'Ligne Ouest rail' })
  await expect(row.locator('td[data-field="amount"]')).toContainText(euros(84.5))
  await expect(row.locator('td[data-field="vat_rate"]')).toContainText('%')
  await expect(row.locator('td[data-field="date"]')).toContainText(/2026|Oct/)
}

/** APP-TEMPLATE-EXPENSES-019 — DAT-09 */
async function expectValidationRules(page: Page, url: string): Promise<void> {
  const bureau = await recordBy(page.request, url, 'expenses', ['merchant', 'Bureau Plus'])
  // A VAT rate above 100 and a status outside the four are refused
  for (const fields of [{ vat_rate: 150 }, { status: 'Paid' }]) {
    const refused = await page.request.patch(`${url}/api/tables/expenses/records/${bureau.id}`, {
      data: { fields },
    })
    expect(refused.status(), JSON.stringify(fields)).toBeGreaterThanOrEqual(400)
    expect(refused.status(), JSON.stringify(fields)).toBeLessThan(500)
  }
  const after = await recordBy(page.request, url, 'expenses', ['merchant', 'Bureau Plus'])
  expect(after.fields['vat_rate']).toBe(20)
  expect(after.fields['status']).toBe('Submitted')
}

/** APP-TEMPLATE-EXPENSES-020 — DAT-11 */
async function expectExpenseReadsTheBudgetSheet(page: Page, url: string): Promise<void> {
  // The budget line lists back the expenses of the other sheet that name it
  const travel = await recordBy(page.request, url, 'budgets', ['category', 'Travel'])
  await page.goto(`${url}/budgets?record=${travel.id}`)
  const linked = openedDrawer(page).getByRole('region', { name: 'Expenses' })
  for (const merchant of ['Ligne Ouest rail', 'Hôtel des Quais', 'Skylane Air']) {
    await expect(linked).toContainText(merchant)
  }
}

/** APP-TEMPLATE-EXPENSES-021 — DAT-13 */
async function expectFunctions(page: Page, url: string): Promise<void> {
  // VAT is ROUND(amount × rate / (100 + rate), 2); To repay is the amount once approved (CASE)
  const pixel = await recordBy(page.request, url, 'expenses', ['merchant', 'Typeforge'])
  expect(Number(pixel.fields['vat'])).toBeCloseTo(Math.round(((149 * 20) / 120) * 100) / 100, 2)
  expect(Number(pixel.fields['to_repay'])).toBeCloseTo(149, 2)
  const rejected = await recordBy(page.request, url, 'expenses', ['merchant', 'Casa do Rio'])
  expect(Number(rejected.fields['to_repay'])).toBe(0)
}

/** APP-TEMPLATE-EXPENSES-022 — DAT-14 */
async function expectSpendByPersonAndLine(page: Page, url: string): Promise<void> {
  // The Summary totals the spend (Rejected left out) of each person, and of each of her budget lines
  await page.goto(`${url}/`)
  const region = page.getByRole('region', { name: 'Spend by person' })
  const grid = region.locator('[data-component-type="data-table"]')
  for (const [person, count, total] of [
    ['Nadia Okafor', 1, 238],
    ['Tom Berger', 3, 257.4],
    ['Ines Marchal', 1, 312.4],
  ] as const) {
    await expect(grid).toContainText(`${person} (${count})`)
    await expect(grid).toContainText(euros(total))
  }
  // Inside Tom's group, his budget lines are grouped again with their own totals
  await expect(grid).toContainText(euros(84.5))
  await expect(grid).toContainText(euros(149))
  // The footer adds the three up
  await expect(grid.locator('tfoot')).toContainText(euros(807.8))
}

/** APP-TEMPLATE-EXPENSES-082 — DAT-10 */
async function expectNamedRangeAndFunction(page: Page, url: string): Promise<void> {
  const id = await workbookCopy(page.request, url, '2027 forecast, names', FORECAST_BATCHES)
  try {
    // The document names Assumptions!B2 vat_rate, and defines WITH_VAT over it
    const book = await readWorkbook(page.request, url, id)
    expect(book?.settings?.names).toEqual([{ name: 'vat_rate', sheet: 'assumptions', range: 'B2' }])
    expect(book?.settings?.functions?.map((f) => f.name)).toEqual(['WITH_VAT'])

    // The Year with VAT column calls the function, which reads the named range
    await page.goto(`${url}/workbooks/${id}`)
    await workbookCell(page, 'D3').click()
    await expect(workbookSheet(page).getByRole('textbox', { name: 'Formula bar' })).toHaveValue(
      '=WITH_VAT(C3)'
    )
    await expect(workbookCell(page, 'D3')).toHaveText('8640')

    // Nadia tries a VAT rate of 25% on Assumptions: every year with VAT follows
    await sheetTab(page, 'Assumptions').click()
    await workbookCell(page, 'B2').click()
    await page.keyboard.type('0.25')
    await page.keyboard.press('Enter')
    await sheetTab(page, 'Forecast').click()
    await expect(workbookCell(page, 'D3')).toHaveText('9000')
    await expect(workbookCell(page, 'C8')).toHaveText('28200')
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

/** APP-TEMPLATE-EXPENSES-084 — DAT-01 */
async function expectForecastOfSeveralSheets(page: Page, url: string): Promise<void> {
  // The template lists its workbooks, each with its owner
  await page.goto(`${url}/workbooks`)
  for (const name of ['2027 forecast', 'Supplier list']) {
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible()
  }
  const seeded = await recordBy(page.request, url, 'workbooks', ['name', '2027 forecast'])
  expect(idOf(seeded.fields['owner'])).toBe(await sessionUserId(page.request, url))

  // A copy of the forecast, its cells written, is a spreadsheet of two sheets
  const id = await workbookCopy(page.request, url, '2027 forecast, two sheets', FORECAST_BATCHES)
  try {
    await page.goto(`${url}/workbooks/${id}`)
    await expect(
      workbookSheet(page).getByRole('tablist', { name: 'Sheets' }).getByRole('tab')
    ).toHaveText(['Forecast', 'Assumptions'])
    // Free-form cells: a title, labels, figures, and formulas reading the other sheet
    await expect(workbookCell(page, 'A1')).toHaveText('2027 forecast')
    await expect(workbookCell(page, 'B3')).toHaveText('600')
    await expect(workbookCell(page, 'C3')).toHaveText('7200')
    await expect(workbookCell(page, 'C8')).toHaveText('28200')

    // Six months instead of twelve, typed on Assumptions, halve the year on Forecast
    await sheetTab(page, 'Assumptions').click()
    await workbookCell(page, 'B3').click()
    await page.keyboard.type('6')
    await page.keyboard.press('Enter')
    await sheetTab(page, 'Forecast').click()
    await expect(workbookCell(page, 'C8')).toHaveText('14100')
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

test.describe('US-TEMPLATE-EXPENSES-002: Tables and fields', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-011: DAT-01 · two sheets, the expenses and the budget lines, each row a record of its own',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted on its seed
      // WHEN: Nadia lists each table and opens each sheet
      // THEN: 15 expenses and 5 budget lines, a grid row for each
      await expectTwoSheetsOfRecords(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-012: DAT-02 · each sheet is a table with a header naming its fields and a totals line under them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the budget sheet
      // WHEN: she reads its header and its footer
      // THEN: the five field names, and the lines counted and the budgets totalled
      await expectFormattedTables(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-013: DAT-03 · a budget line sums the expenses that name it and works out what it has left',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Meals budget line and its expenses
      // WHEN: Nadia reads them
      // THEN: Spent is the sum of the counted expenses, Remaining the budget less it
      await expectBudgetReadsItsExpenses(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-014: DAT-04 · an expense keeps a date, an amount, a VAT rate, a budget line, a status and a rebill box',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the rail ticket expense
      // WHEN: Nadia reads it
      // THEN: each field holds a value of its type
      await expectTypedFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-015: DAT-05 · an expense names the member who paid it and its budget line, both shown in the sheet',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the rail ticket Tom paid
      // WHEN: Nadia reads it and the sheet
      // THEN: it is Tom's, and the sheet shows Tom Berger and Travel
      await expectPeopleAndLinks(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-016: DAT-06 · the Status of an expense is picked from four options',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the rail ticket in its drawer
      // WHEN: Nadia opens its Status
      // THEN: Submitted, Approved, Reimbursed and Rejected are offered
      await expectStatusDropdown(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-017: DAT-07 · the Rebill field is a checkbox, ticked on the three expenses billed to a client',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded expenses
      // WHEN: Nadia reads them and the sheet
      // THEN: three are rebilled, and the Typeforge row shows a ticked box
      await expectRebillCheckbox(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-018: DAT-08 · the sheet prints an amount in euros, a VAT rate in percent and a date as a date',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she reads the rail ticket row
      // THEN: €84.50, a percent, a date
      await expectFormats(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-019: DAT-09 · a VAT rate above 100 and a status outside the four are refused',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Bureau Plus expense
      // WHEN: Nadia writes a 150 percent rate, then a Paid status
      // THEN: both are refused and nothing changes
      await expectValidationRules(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-020: DAT-11 · a budget line lists back the expenses of the other sheet that name it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Travel budget line
      // WHEN: Nadia opens it in its drawer
      // THEN: the three travel expenses are listed
      await expectExpenseReadsTheBudgetSheet(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-021: DAT-13 · the VAT and the amount to repay are worked out with ROUND and CASE formulas',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an approved and a rejected expense
      // WHEN: Nadia reads them
      // THEN: the VAT rounds to the cent, the approved one is to repay, the rejected one is not
      await expectFunctions(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-022: DAT-14 · the Summary totals the spend of each person and of each of her budget lines, Rejected left out',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the Summary holds a Spend by person grid grouped by who paid, then by budget line
      // WHEN: Nadia opens the Summary
      // THEN: each person's group counts and totals her expenses, and the footer adds them up to 807.80
      await expectSpendByPersonAndLine(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-082: DAT-10 · the 2027 forecast names its VAT rate and defines WITH_VAT over it, and the year with VAT follows a new rate',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a copy of the template's 2027 forecast, holding the named range vat_rate and the named function WITH_VAT
      // WHEN: Nadia reads the Year with VAT formula, then tries a rate of 25% on Assumptions
      // THEN: the formula calls WITH_VAT, and the years with VAT are worked out again from the new rate
      await expectNamedRangeAndFunction(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-084: DAT-01 · the template lists its workbooks, and the 2027 forecast is a spreadsheet of two sheets whose formulas read each other',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which has a workbooks table and pages, and a copy of the 2027 forecast
      // WHEN: Nadia opens the list, then the copy, then changes the months on Assumptions
      // THEN: both workbooks are listed, the copy shows Forecast and Assumptions, and the year follows the months
      await expectForecastOfSeveralSheets(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-DAT-REGRESSION: the sheets and their fields hold what the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EXPENSES-022: the Summary totals the spend of each person and of each of her budget', async () => {
        await expectSpendByPersonAndLine(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-082: the 2027 forecast names its VAT rate and defines WITH_VAT over it, and', async () => {
        await expectNamedRangeAndFunction(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-084: the template lists its workbooks, and the 2027 forecast is a spreadshe', async () => {
        await expectForecastOfSeveralSheets(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-011: two sheets of records', async () => {
        await expectTwoSheetsOfRecords(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-012: formatted tables', async () => {
        await expectFormattedTables(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-013: a budget reads its expenses', async () => {
        await expectBudgetReadsItsExpenses(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-014: typed fields', async () => {
        await expectTypedFields(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-015: people and links', async () => {
        await expectPeopleAndLinks(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-016: the status options', async () => {
        await expectStatusDropdown(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-017: the rebill checkbox', async () => {
        await expectRebillCheckbox(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-018: formats', async () => {
        await expectFormats(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-019: validation rules', async () => {
        await expectValidationRules(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-020: the other sheet', async () => {
        await expectExpenseReadsTheBudgetSheet(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-021: functions', async () => {
        await expectFunctions(page, url)
      })
    }
  )
})
