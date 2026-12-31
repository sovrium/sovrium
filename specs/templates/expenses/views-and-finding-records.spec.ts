/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  CATEGORIES,
  NADIA,
  TOM,
  dataGrid,
  euros,
  pickView,
  recordBy,
  recordRows,
  signIn,
  useSeededTemplate,
  viewsSwitcher,
  FORECAST_BATCHES,
  gridCellPaint,
  headlineKpis,
  removeWorkbook,
  saveStatus,
  supplierBatches,
  workbookCell,
  workbookCopy,
  workbookSheet,
  withExpenses,
} from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: views and finding records (area VEW)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-003)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, VEW-01 to VEW-13
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

/** The date cells of the grid, in the order the rows are shown. */
async function shownDates(page: Page): Promise<readonly string[]> {
  const rows = recordRows(dataGrid(page))
  return rows.evaluateAll((trs) =>
    trs.map((tr) => tr.querySelector('td[data-field="date"]')?.textContent?.trim() ?? '')
  )
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-023 — VEW-01 */
async function expectSorted(page: Page, url: string): Promise<void> {
  // All expenses opens on the newest: the Casa do Rio dinner, eight days old
  await page.goto(`${url}/expenses`)
  const rows = recordRows(dataGrid(page))
  await expect(rows).toHaveCount(6)
  await expect(rows.first()).toContainText('Casa do Rio')
  await expect(rows.last()).toContainText('Ligne Ouest rail')
  // To repay sorts the other way: the oldest approved first
  await pickView(page, 'To repay')
  await expect(rows.first()).toContainText('Ligne Ouest rail')
  expect(await shownDates(page)).toHaveLength(2)
}

/** APP-TEMPLATE-EXPENSES-024 — VEW-02 */
async function expectSharedFilterViews(page: Page, url: string): Promise<void> {
  // Tom, a member, finds the same views as tabs, and they filter his own rows
  await signIn(page, url, TOM)
  await page.goto(`${url}/expenses`)
  const views = viewsSwitcher(page)
  for (const name of ['All expenses', 'To approve', 'To repay', 'By category', 'By person']) {
    await expect(views.getByRole('button', { name, exact: true })).toBeVisible()
  }
  await pickView(page, 'To repay')
  const rows = recordRows(dataGrid(page))
  await expect(rows).toHaveCount(2)
  await expect(dataGrid(page)).toContainText('Typeforge')
}

/** APP-TEMPLATE-EXPENSES-025 — VEW-03 */
async function expectGroupedByCategory(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  await pickView(page, 'By category')
  const grid = dataGrid(page)
  for (const [category, count] of [
    ['Travel', 3],
    ['Meals', 1],
    ['Office', 1],
    ['Software', 1],
  ] as const) {
    await expect(grid).toContainText(`${category} (${count})`)
  }
  // Equipment has no expense in the demo: with two added, its group appears and counts them
  await expect(grid).not.toContainText('Equipment (')
  await withExpenses(
    page.request,
    url,
    [
      ['Quincaillerie du Port', 'Equipment', 42],
      ['Atelier Lumière', 'Equipment', 96],
    ],
    async () => {
      await page.goto(`${url}/expenses`)
      await pickView(page, 'By category')
      await expect(grid).toContainText('Equipment (2)')
      await expect(grid).toContainText('Travel (3)')
    }
  )
}

/** APP-TEMPLATE-EXPENSES-026 — VEW-04 */
async function expectStatusFilter(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  const toolbar = page.getByRole('group', { name: 'Expense controls' })
  await toolbar.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Rejected', exact: true }).click()
  await page.keyboard.press('Escape')
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(grid).toContainText('Casa do Rio')
  await expect(grid).not.toContainText('Typeforge')
}

/** APP-TEMPLATE-EXPENSES-027 — VEW-05 */
async function expectFrozenDate(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  const cell = recordRows(dataGrid(page)).first().locator('td[data-field="date"]')
  expect(await cell.evaluate((el) => getComputedStyle(el).position)).toBe('sticky')
}

/** APP-TEMPLATE-EXPENSES-028 — VEW-06 */
async function expectOverBudgetTone(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/budgets`)
  const state = (category: string) =>
    dataGrid(page)
      .locator('tbody tr')
      .filter({ hasText: category })
      .locator('td[data-field="state"]')
  await expect(state('Travel')).toHaveClass(/\btext-error\b/)
  for (const category of ['Meals', 'Office', 'Software', 'Equipment']) {
    await expect(state(category), category).not.toHaveClass(/\btext-error\b/)
  }
}

/** APP-TEMPLATE-EXPENSES-029 — VEW-07 */
async function expectLightAndDarkThemes(page: Page, url: string): Promise<void> {
  const background = async (scheme: 'light' | 'dark'): Promise<string> => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto(`${url}/expenses`)
    return page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  }
  // The app's theme follows the reader's system, light or dark
  expect(await background('light')).not.toBe(await background('dark'))
}

/** APP-TEMPLATE-EXPENSES-030 — VEW-08 */
async function expectColumnTotals(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  const totals = dataGrid(page).locator('tfoot')
  await expect(totals).toContainText(/Rows:?\s*6(?!\d)/)
  await expect(totals).toContainText(euros(865.8))
  await expect(totals).toContainText(euros(233.5))
}

/** APP-TEMPLATE-EXPENSES-031 — VEW-09 */
async function expectSearch(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  const search = page.getByRole('searchbox', { name: 'Search expenses' })
  const grid = dataGrid(page)
  await search.fill('Typeforge')
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(grid).toContainText('Typeforge')
  await search.fill('Galeries Lafayette')
  await expect(recordRows(grid)).toHaveCount(0)
  // A shop paid three times is found three times
  await withExpenses(
    page.request,
    url,
    [
      ['Quincaillerie du Port, vis', 'Equipment', 12],
      ['Quincaillerie du Port, lampe', 'Equipment', 42],
      ['Quincaillerie du Port, colle', 'Office', 8],
    ],
    async () => {
      await page.goto(`${url}/expenses`)
      await search.fill('Quincaillerie')
      await expect(recordRows(grid)).toHaveCount(3)
      await expect(grid).not.toContainText('Typeforge')
    }
  )
}

/** APP-TEMPLATE-EXPENSES-032 — VEW-11 */
async function expectCategoryChart(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  const chart = page
    .getByRole('region', { name: 'Spend by category' })
    .locator('[data-component-type="chart"]')
  // The demo spends on three lines: its only meal is rejected, and it bought no equipment
  await expect(chart.locator('.recharts-bar-rectangle')).toHaveCount(3)
  for (const category of ['Travel', 'Office', 'Software']) {
    await expect(chart).toContainText(category)
  }
  // With a meal and a purchase of equipment, each of the five lines has its bar
  await withExpenses(
    page.request,
    url,
    [
      ['Crêperie du Port', 'Meals', 24],
      ['Quincaillerie du Port', 'Equipment', 42],
    ],
    async () => {
      await page.goto(`${url}/`)
      await expect(chart.locator('.recharts-bar-rectangle')).toHaveCount(5)
      for (const category of CATEGORIES) await expect(chart).toContainText(category)
    }
  )
}

/** APP-TEMPLATE-EXPENSES-033 — VEW-13 */
async function expectSummaryReport(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()
  await expect(headlineKpis(page)).toHaveCount(4)
  for (const region of ['Spend by category', 'Budget lines', 'Latest expenses']) {
    await expect(page.getByRole('region', { name: region })).toBeVisible()
  }
}

/** APP-TEMPLATE-EXPENSES-034 — VEW-10 */
async function expectExpenseTimeline(page: Page, url: string): Promise<void> {
  // The expense sheet has a Timeline tab beside the sheet itself
  await page.goto(`${url}/expenses`)
  await page.getByRole('tab', { name: 'Timeline', exact: true }).click()
  const timeline = page.locator('[data-component="data-timeline"]')
  await expect(timeline).toBeVisible()
  // One lane per person who paid, each expense placed on its date
  await expect(timeline.locator('[data-testid="timeline-swimlane"]')).toHaveCount(3)
  for (const person of ['Nadia Okafor', 'Tom Berger', 'Ines Marchal']) {
    await expect(timeline).toContainText(person)
  }
  await expect(timeline).toContainText('Skylane Air')
}

/** APP-TEMPLATE-EXPENSES-035 — VEW-12 */
async function expectRightToLeftSupplier(page: Page, url: string): Promise<void> {
  // A supplier in Casablanca is written in Arabic in a copy of the Supplier list
  const arabic = 'مطبعة الأطلس;الدار البيضاء'
  const id = await workbookCopy(
    page.request,
    url,
    'Supplier list, Casablanca',
    supplierBatches({ A7: arabic })
  )
  try {
    await page.goto(`${url}/workbooks/${id}`)
    // Its cell reads right to left, the French suppliers above it left to right
    await expect(workbookCell(page, 'A7').locator('[dir="auto"]')).toHaveText(arabic)
    await expect(workbookCell(page, 'A2').locator('[dir="auto"]')).toHaveText(
      'Papeterie du Port;Nantes'
    )
    // Selected, it is shown and edited right to left in the Formula bar
    await workbookCell(page, 'A7').click()
    const formulaBar = workbookSheet(page).getByRole('textbox', { name: 'Formula bar' })
    await expect(formulaBar).toHaveValue(arabic)
    await expect(formulaBar).toHaveAttribute('dir', 'auto')
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

/** APP-TEMPLATE-EXPENSES-085 — VEW-05 */
async function expectForecastMergedAndFrozen(page: Page, url: string): Promise<void> {
  const id = await workbookCopy(page.request, url, '2027 forecast, layout', FORECAST_BATCHES)
  try {
    await page.goto(`${url}/workbooks/${id}`)
    await expect(workbookCell(page, 'A1')).toHaveText('2027 forecast')
    // Nadia merges the title across the four columns from the Format menu
    await workbookCell(page, 'A1').click()
    await workbookCell(page, 'D1').click({ modifiers: ['Shift'] })
    await workbookSheet(page).locator('[data-slot="spreadsheet-format-menu"]').click()
    await page.getByRole('menuitem', { name: 'Merge all' }).click()
    await expect(workbookCell(page, 'A1')).toHaveAttribute('aria-colspan', '4')
    await expect(workbookCell(page, 'B1')).toHaveCount(0)
    // She freezes the title and the header row from row 2's header
    const rowHeader = workbookSheet(page).getByRole('rowheader', { name: '2', exact: true })
    await rowHeader.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Freeze up to row 2' }).click()
    await expect(saveStatus(page)).toHaveText('Saved.')
    // Both are kept with the workbook: after a reload the title still spans, and row 2 can be unfrozen
    await page.reload()
    await expect(workbookCell(page, 'A1')).toHaveAttribute('aria-colspan', '4')
    await workbookSheet(page)
      .getByRole('rowheader', { name: '2', exact: true })
      .click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Unfreeze rows' })).toBeVisible()
    await page.keyboard.press('Escape')
    // Formulas still compute under the merged, frozen title
    await expect(workbookCell(page, 'C8')).toHaveText('28200')
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

/** APP-TEMPLATE-EXPENSES-086 — VEW-06 */
async function expectAmountColourScale(page: Page, url: string): Promise<void> {
  // The All expenses view shades each amount from green (the smallest) to red (the largest)
  // The ends are taken over every row the view returns, so every row is read, not the first page
  const read = await page.request.get(
    `${url}/api/tables/expenses/views/all_expenses/records?limit=100`
  )
  expect(read.status()).toBe(200)
  const records = (
    (await read.json()) as {
      records: readonly {
        fields: { amount: number }
        _colors?: { cells?: Record<string, string> }
      }[]
    }
  ).records
  expect(records.length).toBeLessThan(100)
  const amounts = records.map((r) => Number(r.fields.amount))
  const smallest = records.find((r) => Number(r.fields.amount) === Math.min(...amounts))
  const largest = records.find((r) => Number(r.fields.amount) === Math.max(...amounts))
  expect(smallest?._colors?.cells?.['amount']).toBe('#bbf7d0')
  expect(largest?._colors?.cells?.['amount']).toBe('#fecaca')

  // The expense sheet draws those two ends, and an amount in between in neither colour
  await page.goto(`${url}/expenses`)
  expect((await gridCellPaint(page, euros(Number(smallest?.fields.amount)), 'amount')).fill).toBe(
    '#bbf7d0'
  )
  expect((await gridCellPaint(page, euros(Number(largest?.fields.amount)), 'amount')).fill).toBe(
    '#fecaca'
  )
  const middle = (await gridCellPaint(page, 'Typeforge', 'amount')).fill
  expect(['#bbf7d0', '#fecaca', '#ffffff']).not.toContain(middle)
}

/** APP-TEMPLATE-EXPENSES-087 — VEW-07 */
async function expectCellColouredByHand(page: Page, url: string): Promise<void> {
  const typeforge = await recordBy(page.request, url, 'expenses', ['merchant', 'Typeforge'])
  try {
    // Nadia fills the Typeforge merchant cell in yellow and writes it in dark red
    const coloured = await page.request.patch(
      `${url}/api/tables/expenses/records/${typeforge.id}`,
      {
        data: { cellColors: { merchant: '#fde68a' }, cellTextColors: { merchant: '#7f1d1d' } },
      }
    )
    expect(coloured.status()).toBe(200)
    // The expense sheet draws that one cell so, and its neighbour is untouched
    await page.goto(`${url}/expenses`)
    expect(await gridCellPaint(page, 'Typeforge', 'merchant')).toEqual({
      fill: '#fde68a',
      text: '#7f1d1d',
    })
    expect((await gridCellPaint(page, 'Typeforge', 'amount')).fill).not.toBe('#fde68a')
  } finally {
    await page.request.patch(`${url}/api/tables/expenses/records/${typeforge.id}`, {
      data: { cellColors: { merchant: null }, cellTextColors: { merchant: null } },
    })
  }
}

/** APP-TEMPLATE-EXPENSES-088 — VEW-08 */
async function expectAmountDistribution(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  const region = page.getByRole('region', { name: 'Expense amounts' })
  // The six amounts: how many, their median, and a histogram by steps of 100 euros
  const figure = (label: string) =>
    region.locator('[data-component-type="kpi"]').filter({ hasText: label })
  await expect(figure('Expenses')).toContainText('6')
  await expect(figure('Median expense')).toContainText(euros(116.75))
  const histogram = region.locator('[data-component-type="chart"]')
  await expect(histogram.locator('.recharts-bar-rectangle')).toHaveCount(4)
}

/** APP-TEMPLATE-EXPENSES-089 — VEW-09 */
async function expectForecastLineRenamed(page: Page, url: string): Promise<void> {
  const id = await workbookCopy(page.request, url, '2027 forecast, rename', FORECAST_BATCHES)
  try {
    await page.goto(`${url}/workbooks/${id}`)
    await expect(workbookCell(page, 'A7')).toHaveText('Equipment')
    // Nadia finds Equipment, opens Replace… and replaces every match with Hardware
    await workbookSheet(page).locator('[data-slot="spreadsheet-find"]').click()
    const bar = workbookSheet(page).getByRole('search')
    await bar.getByRole('textbox', { name: 'Find in sheet' }).fill('Equipment')
    await bar.getByRole('button', { name: 'Replace…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Find and replace' })
    await expect(dialog.getByRole('textbox', { name: 'Find', exact: true })).toHaveValue(
      'Equipment'
    )
    await dialog.getByRole('textbox', { name: 'Replace with' }).fill('Hardware')
    await dialog.getByRole('button', { name: 'Replace all' }).click()
    // One occurrence in one cell is replaced, and the line's figures are untouched
    await expect(saveStatus(page)).toHaveText('Saved. Occurrences replaced: 1. Cells changed: 1.')
    await dialog.getByRole('button', { name: 'Done' }).click()
    await expect(workbookCell(page, 'A7')).toHaveText('Hardware')
    await expect(workbookCell(page, 'C7')).toHaveText('9600')
  } finally {
    await removeWorkbook(page.request, url, id)
  }
}

/** APP-TEMPLATE-EXPENSES-090 — VEW-13 */
async function expectSummaryReportFilteredAndPrinted(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // The report prints as a PDF from its own button
  await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toBeVisible()
  // A Budget line filter narrows every figure and chart of the report
  await expect(page.locator('[data-component-type="kpi"]').first()).toContainText(euros(807.8))
  await page.getByRole('combobox', { name: 'Budget line' }).click()
  await page.getByRole('option', { name: 'Travel', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-component-type="kpi"]').first()).toContainText(euros(634.9))
  const chart = page
    .getByRole('region', { name: 'Spend by category' })
    .locator('[data-component-type="chart"]')
  await expect(chart.locator('.recharts-bar-rectangle')).toHaveCount(1)
}

test.describe('US-TEMPLATE-EXPENSES-003: Views and finding records', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-023: VEW-01 · the expense sheet opens newest first, and To repay sorts the oldest first',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she reads it, then picks To repay
      // THEN: the newest row first, then the oldest approved row first
      await expectSorted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-024: VEW-02 · the saved views are tabs every member shares, each filtering the rows they may read',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Tom, a member, on the expense sheet
      // WHEN: he picks To repay
      // THEN: the five tabs are his, and his two approved rows remain
      await expectSharedFilterViews(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-025: VEW-03 · By category groups the expenses under each budget line, with its count',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she picks By category
      // THEN: a group per budget line with expenses, each counted; with two
      // added, Equipment has its group
      await expectGroupedByCategory(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-026: VEW-04 · the Status filter above the expenses keeps the rows of the status picked',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she picks Rejected in the Status filter
      // THEN: the rejected expense alone remains
      await expectStatusFilter(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-027: VEW-05 · the expense sheet keeps its date column in place when it scrolls sideways',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she reads the first row
      // THEN: its date cell is pinned
      await expectFrozenDate(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-028: VEW-06 · a budget line over its budget reads in the error tone, the others in the ordinary ink',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the budget sheet
      // WHEN: she reads the State column
      // THEN: Travel is in the error tone, the four others are not
      await expectOverBudgetTone(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-029: VEW-07 · the app follows the reader, in a light theme or a dark one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: her system is light, then dark
      // THEN: the page background changes with it
      await expectLightAndDarkThemes(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-030: VEW-08 · the expense sheet closes on a line counting the rows and summing the amount and what is to repay',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she reads its footer
      // THEN: 6 rows, €865.80 and €233.50 to repay
      await expectColumnTotals(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-031: VEW-09 · searching the expenses keeps the rows that match, and none when nothing does',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she searches for Typeforge, then for a shop never paid, then for one paid three times
      // THEN: three rows, then none
      await expectSearch(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-032: VEW-11 · the Summary charts the spend with a bar for each budget line',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the Summary
      // WHEN: the chart draws
      // THEN: a bar for each line with spend, five once every line has some
      await expectCategoryChart(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-033: VEW-13 · the Summary is a report over the sheets: four figures, a chart, the budget lines and the newest expenses',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the Summary
      // WHEN: it loads
      // THEN: four figure cards and the three named sections
      await expectSummaryReport(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-034: VEW-10 · the expense sheet has a Timeline tab placing each expense on its date, a lane per person who paid',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /expenses holds a Timeline tab beside the sheet
      // WHEN: Nadia opens the tab
      // THEN: three lanes, one per person, the Skylane flight among the expenses
      await expectExpenseTimeline(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-035: VEW-12 · a supplier written in Arabic reads right to left in its cell of the Supplier list and in the Formula bar',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a copy of the Supplier list holding a supplier in Casablanca written in Arabic
      // WHEN: Nadia opens it and selects that supplier
      // THEN: the cell and the Formula bar take the right-to-left direction of the text
      await expectRightToLeftSupplier(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-085: VEW-05 · the 2027 forecast merges its title across four columns and freezes its first two rows, both kept with the workbook',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a copy of the 2027 forecast
      // WHEN: Nadia merges A1 to D1 from the Format menu and freezes up to row 2
      // THEN: the title spans four columns, row 2 can be unfrozen after a reload, and the formulas still compute
      await expectForecastMergedAndFrozen(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-086: VEW-06 · the expense sheet shades each amount on a scale, the smallest green and the largest red',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the All expenses view carries a colour scale on the amount, green to red
      // WHEN: Nadia opens the expense sheet
      // THEN: the smallest amount she sees is filled green, the largest red, one in between neither
      await expectAmountColourScale(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-EXPENSES-087: VEW-07 · a cell of the expense sheet keeps the fill and the text colour the admin gives it by hand',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the expenses keep cell colours
      // WHEN: Nadia colours the Typeforge merchant cell yellow with dark red text
      // THEN: the sheet draws that cell so, and its neighbour is untouched
      await expectCellColouredByHand(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-088: VEW-08 · the Summary shows how the six expense amounts are spread: their count, their median and a histogram',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the Summary holds an Expense amounts section
      // WHEN: Nadia opens the Summary
      // THEN: 6 amounts, a median of 116.75 euros, and four bars of 100 euros
      await expectAmountDistribution(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-089: VEW-09 · find and replace renames the Equipment line of the 2027 forecast to Hardware',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a copy of the 2027 forecast
      // WHEN: Nadia finds Equipment and replaces every match with Hardware
      // THEN: one cell changes, the status line counts it, and the line keeps its figures
      await expectForecastLineRenamed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-090: VEW-13 · the Summary report narrows every figure to one budget line and prints as a PDF',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the Summary holds a Budget line filter and a Download PDF button
      // WHEN: Nadia picks Travel in the filter
      // THEN: the Spent figure reads 634.90 euros and the chart one bar, and the print button is there
      await expectSummaryReportFilteredAndPrinted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-VEW-REGRESSION: the views and the ways of finding records the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EXPENSES-086: the expense sheet shades each amount on a scale, the smallest green an', async () => {
        await expectAmountColourScale(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-034: the expense sheet has a Timeline tab placing each expense on its date', async () => {
        await expectExpenseTimeline(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-035: a supplier written in Arabic reads right to left in its cell of the Su', async () => {
        await expectRightToLeftSupplier(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-085: the 2027 forecast merges its title across four columns and freezes its', async () => {
        await expectForecastMergedAndFrozen(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-088: the Summary shows how the six expense amounts are spread: their co', async () => {
        await expectAmountDistribution(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-089: find and replace renames the Equipment line of the 2027 forecast to Ha', async () => {
        await expectForecastLineRenamed(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-090: the Summary report narrows every figure to one budget line and prints', async () => {
        await expectSummaryReportFilteredAndPrinted(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-023: sorting', async () => {
        await expectSorted(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-025: grouped by category', async () => {
        await expectGroupedByCategory(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-026: the Status filter', async () => {
        await expectStatusFilter(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-027: the frozen date', async () => {
        await expectFrozenDate(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-028: the over-budget tone', async () => {
        await expectOverBudgetTone(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-029: light and dark', async () => {
        await expectLightAndDarkThemes(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-030: column totals', async () => {
        await expectColumnTotals(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-031: search', async () => {
        await expectSearch(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-032: the chart', async () => {
        await expectCategoryChart(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-033: the Summary report', async () => {
        await expectSummaryReport(page, url)
      })

      // Last: it signs Tom in on this page
      await test.step('APP-TEMPLATE-EXPENSES-024: shared filter views', async () => {
        await expectSharedFilterViews(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-EXPENSES-087
    }
  )
})
