/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse, Browser, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a sheet's layout, range selection, find and replace
 *
 * Source: docs/user-stories/as-developer/pages/data-components/sheet/layout-and-find.md
 * User Story: US-PAGES-DATA-COMPONENTS-SHEET-LAYOUT-AND-FIND
 * Schema: src/domain/models/app/tables/fields/field-types/advanced/sheet-field-document.ts
 *         src/domain/models/app/tables/fields/field-types/advanced/sheet-field-operations.ts
 * Wire: src/domain/models/api/tables/operations.ts
 *
 * One app, one table: Inès keeps each project's budget in a `workbook` sheet field and lays it out,
 * searches and fixes it, through the operations endpoint and from the grid. Hugo, a member, may
 * read the budgets but not change them.
 */

const ADMIN = { email: 'ines.morel@atelier-budget.example', password: 'AtelierBudget-Ines-2027!' }
const MEMBER = {
  email: 'hugo.lambert@atelier-budget.example',
  password: 'AtelierBudget-Hugo-2027!',
}

const BUDGET_APP = {
  name: 'atelier-budget',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'budgets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'workbook', type: 'sheet' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin'],
      },
    },
  ],
  pages: [
    {
      id: 'budgets',
      name: 'budgets',
      path: '/budgets/:id',
      meta: { lang: 'en-US', title: 'Atelier budget', description: 'A project’s budget' },
      components: [
        {
          type: 'spreadsheet' as const,
          table: 'budgets',
          record: '$param.id',
          field: 'workbook',
        },
      ],
    },
  ],
} as const

type CellValue = string | number | boolean | null
interface StoredCell {
  readonly v?: CellValue
  readonly f?: string
  readonly e?: string
}
interface RowSpan {
  readonly from: number
  readonly count: number
}
interface ColumnSpan {
  readonly from: string
  readonly count: number
}
interface StoredSheet {
  readonly id: string
  readonly name: string
  readonly rowCount: number
  readonly columnCount: number
  readonly cells: Readonly<Record<string, StoredCell>>
  readonly merges?: readonly string[]
  readonly frozen?: { readonly rows?: number; readonly columns?: number }
  readonly hiddenRows?: readonly RowSpan[]
  readonly hiddenColumns?: readonly ColumnSpan[]
  readonly rowGroups?: readonly (RowSpan & { readonly collapsed?: boolean })[]
  readonly columnGroups?: readonly (ColumnSpan & { readonly collapsed?: boolean })[]
  readonly rowHeights?: readonly (RowSpan & { readonly size: number })[]
  readonly columnWidths?: readonly (ColumnSpan & { readonly size: number })[]
}
interface StoredDocument {
  readonly version: number
  readonly sheets: readonly StoredSheet[]
}

/** A cell as a batch writes it: a value, or a formula. */
type CellInput = { readonly value: CellValue } | { readonly formula: string }

const OPERATIONS = '/sheets/workbook/operations'

/** Sends one batch of operations made on `version` to a project's budget. */
const sendBatch = (
  request: APIRequestContext,
  id: string,
  version: number,
  operations: readonly Record<string, unknown>[]
): Promise<APIResponse> =>
  request.post(`/api/tables/budgets/records/${id}${OPERATIONS}`, {
    data: { version, operations },
  })

/** Sends a batch that must be stored, and answers the version it gave. */
async function stored(
  request: APIRequestContext,
  id: string,
  version: number,
  operations: readonly Record<string, unknown>[]
): Promise<number> {
  const response = await sendBatch(request, id, version, operations)
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { version: number }).version
}

/** Text and number values, keyed by address, as a batch writes them. */
const values = (cells: Readonly<Record<string, CellValue>>): Record<string, CellInput> =>
  Object.fromEntries(Object.entries(cells).map(([address, value]) => [address, { value }]))

/** Creates a project titled `title` and writes its first cells (version 1). */
async function seedBudget(
  request: APIRequestContext,
  cells: Readonly<Record<string, CellInput>>,
  title = 'Atelier 2027'
) {
  const created = await request.post('/api/tables/budgets/records', {
    data: { fields: { title } },
  })
  if (created.status() !== 201) throw new Error(`creating a budget: ${created.status()}`)
  const id = String(((await created.json()) as { id: string | number }).id)
  const seeded = await sendBatch(request, id, 0, [{ op: 'setCells', sheet: 'sheet1', cells }])
  if (seeded.status() !== 200) throw new Error(`seeding the budget: ${seeded.status()}`)
  return id
}

/** Reads a project's budget through the records API. */
async function readDocument(request: APIRequestContext, id: string) {
  const read = await request.get(`/api/tables/budgets/records/${id}`)
  if (read.status() !== 200) throw new Error(`reading the budget: ${read.status()}`)
  return ((await read.json()) as { fields: { workbook: StoredDocument } }).fields.workbook
}

/** A sheet of a stored document, by id. */
const sheetOf = (document: StoredDocument, id = 'sheet1') => {
  const sheet = document.sheets.find((candidate) => candidate.id === id)
  if (sheet === undefined) throw new Error(`no ${id} in the document`)
  return sheet
}

/** The values of a sheet, by address: what a reader of the budget sees. */
const valuesOf = (document: StoredDocument, id = 'sheet1') =>
  Object.fromEntries(
    Object.entries(sheetOf(document, id).cells).map(([address, cell]) => [address, cell.v])
  )

/** The codes and the messages of a refused batch's entries. */
const refusal = async (response: APIResponse) => {
  const { errors } = (await response.json()) as {
    errors: { code?: string; message: string }[]
  }
  return {
    codes: errors.map((entry) => entry.code),
    text: errors.map((entry) => entry.message).join(' '),
  }
}

/** Sends a batch that must be refused with `code`, and answers its message. */
async function refused(
  on: { readonly request: APIRequestContext; readonly id: string; readonly version: number },
  operations: readonly Record<string, unknown>[],
  code: string
): Promise<string> {
  const { request, id, version } = on
  const response = await sendBatch(request, id, version, operations)
  expect(response.status()).toBe(400)
  const { codes, text } = await refusal(response)
  expect(codes).toEqual([code])
  return text
}

/** The spreadsheet component on the page. */
const sheetOn = (page: Page) => page.locator('[data-component-type="spreadsheet"]')

/** The grid of the spreadsheet on the page. */
const gridOn = (page: Page) => sheetOn(page).locator('[data-slot="spreadsheet-grid"]')

/** A cell of the grid on the page, by address. */
const gridCell = (page: Page, address: string) =>
  sheetOn(page).locator(`[role="gridcell"][data-address="${address}"]`)

/** The Name box of the spreadsheet on the page. */
const nameBox = (page: Page) => sheetOn(page).getByRole('textbox', { name: 'Name box' })

/** The status line of the spreadsheet on the page. */
const saveStatus = (page: Page) => sheetOn(page).locator('[data-slot="spreadsheet-save-status"]')

/** A row header of the grid, by its number. */
const rowHeader = (page: Page, row: number) =>
  gridOn(page).getByRole('rowheader', { name: String(row), exact: true })

/** A column header of the grid, by its letters. */
const columnHeader = (page: Page, letters: string) =>
  gridOn(page).getByRole('columnheader', { name: letters, exact: true })

/** The next batch the page stores. */
const nextStoredBatch = (page: Page) =>
  page.waitForResponse(
    (response) =>
      response.url().includes(OPERATIONS) &&
      response.request().method() === 'POST' &&
      response.status() === 200
  )

/** The operations of a batch the page sent, read from its request. */
const operationsOf = (response: Awaited<ReturnType<typeof nextStoredBatch>>) =>
  (response.request().postDataJSON() as { operations: Record<string, unknown>[] }).operations

/** Counts every batch the page sends from now on. */
const countBatches = (page: Page) => {
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.url().includes(OPERATIONS) && request.method() === 'POST') sent.push(request.url())
  })
  return sent
}

interface BudgetDesk {
  readonly page: Page
  readonly request: APIRequestContext
  readonly browser: Browser
  readonly as: (who: 'admin' | 'member') => Promise<void>
}

interface DeskFixtures {
  readonly page: Page
  readonly request: APIRequestContext
  readonly browser: Browser
  readonly startServerWithSchema: (app: typeof BUDGET_APP) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: {
    email: string
    password: string
    name: string
  }) => Promise<unknown>
  readonly createAuthenticatedMember: (data: {
    email: string
    password: string
    name: string
  }) => Promise<unknown>
}

/**
 * Boots the budget desk, enrols Hugo (member) then Inès (admin), and answers a
 * switch between them: a sign-in per switch would run into the sign-in rate
 * limit. Ends as Inès.
 */
async function openBudgetDesk(fixtures: DeskFixtures): Promise<BudgetDesk> {
  const { page } = fixtures
  await fixtures.startServerWithSchema(BUDGET_APP)
  await fixtures.createAuthenticatedMember({ ...MEMBER, name: 'Hugo Lambert' })
  const memberCookies = await page.context().cookies()
  await fixtures.createAuthenticatedAdmin({ ...ADMIN, name: 'Inès Morel' })
  const adminCookies = await page.context().cookies()
  const as = async (who: 'admin' | 'member') => {
    await page.context().clearCookies()
    await page.context().addCookies(who === 'admin' ? adminCookies : memberCookies)
  }
  return { page, request: fixtures.request, browser: fixtures.browser, as }
}

/** Opens the page of a budget in a browser without JavaScript, as the signed-in reader. */
async function openWithoutJavaScript({ page, browser }: BudgetDesk, id: string) {
  const plain = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1280, height: 800 },
  })
  await plain.addCookies(await page.context().cookies())
  const reader = await plain.newPage()
  await reader.goto(new URL(`/budgets/${id}`, page.url()).toString())
  return {
    table: reader.locator(
      '[data-component-type="spreadsheet"] table[data-slot="spreadsheet-table"]'
    ),
    close: () => plain.close(),
  }
}

/** `count` freezes of sheet1, alternating between one row frozen and none. */
const freezes = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    op: 'setFrozen',
    sheet: 'sheet1',
    rows: index % 2,
  }))

/** `count` replaces of `find` over sheet1. */
const searchesFor = (find: string, count: number) =>
  Array.from({ length: count }, () => ({
    op: 'findReplace',
    sheet: 'sheet1',
    find,
    replacement: 'y',
  }))

/** APP-PAGES-SHEET-082. */
async function expectRangesMerged({ request }: BudgetDesk) {
  // GIVEN: a budget with a title row, two regions over four figures, quarters in column D,
  // and a formula reading one of the figures a merge will clear
  const id = await seedBudget(request, {
    ...values({
      A1: 'Budget 2027',
      B1: 'draft',
      C1: 'old',
      A3: 10,
      B3: 20,
      A4: 30,
      B4: 40,
      D2: 'Q1',
      D3: 'Q2',
    }),
    E3: { formula: '=B3*2' },
  })
  expect(valuesOf(await readDocument(request, id))['E3']).toBe(40)

  // WHEN: Inès merges the title row all at once, the figures horizontally and the quarters vertically
  const merged = await sendBatch(request, id, 1, [
    { op: 'mergeCells', sheet: 'sheet1', range: 'A1:C1', how: 'all' },
    { op: 'mergeCells', sheet: 'sheet1', range: 'A3:B4', how: 'horizontally' },
    { op: 'mergeCells', sheet: 'sheet1', range: 'D2:D4', how: 'vertically' },
  ])

  // THEN: the merges are kept with the sheet, one per row for horizontally, one per column for vertically
  expect(merged.status()).toBe(200)
  const document = await readDocument(request, id)
  expect(document.version).toBe(2)
  const sheet = sheetOf(document)
  expect([...(sheet.merges ?? [])].sort()).toEqual(['A1:C1', 'A3:B3', 'A4:B4', 'D2:D4'])
  // AND: each merge keeps its top-left value and its other cells are empty
  expect(valuesOf(document)).toMatchObject({ A1: 'Budget 2027', A3: 10, A4: 30, D2: 'Q1' })
  for (const covered of ['B1', 'C1', 'B3', 'B4', 'D3']) {
    expect(valuesOf(document)).not.toHaveProperty(covered)
  }
  // AND: the formula that read a cleared cell is computed again, in the same change
  expect(sheet.cells['E3']).toEqual({ v: 0, f: '=B3*2' })
  // AND: the answer carries the cells the merges emptied
  const answer = (await merged.json()) as { cells: Record<string, Record<string, unknown>> }
  expect(answer.cells['sheet1']?.['B1']).toBeNull()
  expect(answer.cells['sheet1']?.['E3']).toEqual({ v: 0, f: '=B3*2' })

  // WHEN: she unmerges a range touching every merge
  await stored(request, id, 2, [{ op: 'unmergeCells', sheet: 'sheet1', range: 'A1:D4' }])

  // THEN: no merge is left, each top-left cell keeps its value and the cells it covered stay empty
  const unmerged = await readDocument(request, id)
  expect(sheetOf(unmerged).merges ?? []).toEqual([])
  expect(valuesOf(unmerged)).toMatchObject({ A1: 'Budget 2027', A3: 10, D2: 'Q1' })
  expect(valuesOf(unmerged)).not.toHaveProperty('B1')
  expect(valuesOf(unmerged)).not.toHaveProperty('D3')
}

/** APP-PAGES-SHEET-083. */
async function expectMergeRefusals({ request }: BudgetDesk) {
  // GIVEN: a budget whose title is merged over A1:B1, with four lines below
  const id = await seedBudget(
    request,
    values({ A1: 'Title', A2: 'Rent', B2: 1200, A3: 'Rent', B3: 1200, A4: 'Fees', B4: 80 })
  )
  const version = await stored(request, id, 1, [
    { op: 'mergeCells', sheet: 'sheet1', range: 'A1:B1', how: 'all' },
  ])
  const before = await readDocument(request, id)

  // WHEN: she merges a single cell, and a one-column range horizontally
  // THEN: each refuses the change whole with sheet-merge-single, naming the range
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'mergeCells', sheet: 'sheet1', range: 'C5', how: 'all' }],
      'sheet-merge-single'
    )
  ).toContain('Range C5 merged all leaves a single cell to merge')
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'mergeCells', sheet: 'sheet1', range: 'C1:C3', how: 'horizontally' }],
      'sheet-merge-single'
    )
  ).toContain('Range C1:C3 merged horizontally leaves a single cell to merge')

  // WHEN: she merges a range cutting through the title's merge
  // THEN: sheet-merge-overlap names the merge it would cut
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'mergeCells', sheet: 'sheet1', range: 'B1:C2', how: 'all' }],
      'sheet-merge-overlap'
    )
  ).toContain('Range B1:C2 cuts through the merged cells A1:B1')

  // WHEN: a change writes the covered cell B1, after a write to A9 in the same change
  // THEN: sheet-merged-cell names the anchor to write to, and A9 is not written either
  expect(
    await refused(
      { request, id: id, version: version },
      [
        { op: 'setCells', sheet: 'sheet1', cells: { A9: { value: 'kept?' } } },
        { op: 'setCells', sheet: 'sheet1', cells: { B1: { value: 'subtitle' } } },
      ],
      'sheet-merged-cell'
    )
  ).toContain('Cell B1 is covered by the merged cells A1:B1: write to A1')

  // WHEN: she removes duplicates from, or shuffles, a range holding the merge
  // THEN: each is refused with sheet-range-holds-merge
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'removeDuplicates', sheet: 'sheet1', range: 'A1:B4' }],
      'sheet-range-holds-merge'
    )
  ).toContain('Range A1:B4 holds merged cells (A1:B1)')
  await refused(
    { request, id: id, version: version },
    [{ op: 'randomizeRange', sheet: 'sheet1', range: 'A1:B4', seed: 7 }],
    'sheet-range-holds-merge'
  )

  // AND: the document is as it was before the refusals
  expect(await readDocument(request, id)).toEqual(before)

  // AND: the same tools below the merge apply
  await stored(request, id, version, [{ op: 'removeDuplicates', sheet: 'sheet1', range: 'A2:B4' }])
  expect(valuesOf(await readDocument(request, id))).toMatchObject({ A2: 'Rent', A3: 'Fees' })
}

/** APP-PAGES-SHEET-084. */
async function expectLayoutOutsideTheHolds({ request }: BudgetDesk) {
  // GIVEN: a budget holding a total formula and a named range over its figures
  const id = await seedBudget(request, {
    ...values({
      A1: 'Costs 2027',
      A2: 'Rent',
      B2: 1200,
      A3: 'Fees',
      B3: 80,
      A4: 'Travel',
      B4: 340,
    }),
    B5: { formula: '=SUM(amounts)' },
  })
  const named = await stored(request, id, 1, [
    {
      op: 'setSettings',
      settings: { names: [{ name: 'amounts', sheet: 'sheet1', range: 'B2:B4' }] },
    },
  ])
  expect(valuesOf(await readDocument(request, id))['B5']).toBe(1620)

  // WHEN: she merges the title, freezes the first row, hides a row, groups the lines and widens A
  const laidOut = await stored(request, id, named, [
    { op: 'mergeCells', sheet: 'sheet1', range: 'A1:B1', how: 'all' },
    { op: 'setFrozen', sheet: 'sheet1', rows: 1 },
    { op: 'hideRows', sheet: 'sheet1', at: 7, count: 1 },
    { op: 'groupRows', sheet: 'sheet1', at: 2, count: 3 },
    { op: 'resizeColumns', sheet: 'sheet1', at: 'A', count: 1, size: 200 },
  ])

  // THEN: every layout change applies, in a document holding a formula and a named range
  const sheet = sheetOf(await readDocument(request, id))
  expect(sheet.merges).toEqual(['A1:B1'])
  expect(sheet.frozen).toEqual({ rows: 1 })
  expect(sheet.hiddenRows).toEqual([{ from: 7, count: 1 }])
  expect(sheet.rowGroups).toEqual([{ from: 2, count: 3 }])
  expect(sheet.columnWidths).toEqual([{ from: 'A', count: 1, size: 200 }])
  expect(sheet.cells['B5']).toEqual({ v: 1620, f: '=SUM(amounts)' })

  // WHEN: she inserts a row in the same document
  // THEN: the move is still refused while the formula and the name exist
  await refused(
    { request, id: id, version: laidOut },
    [{ op: 'insertRows', sheet: 'sheet1', at: 3, count: 1 }],
    'sheet-formula-references'
  )
}

/** APP-PAGES-SHEET-085. */
async function expectRowsAndColumnsFrozen({ page, request }: BudgetDesk) {
  // GIVEN: a budget of fifty lines under a header row, its first column naming each line,
  // and a merge over rows 10 and 11
  const cells = Object.fromEntries(
    Array.from({ length: 50 }, (_, index) => [
      [`A${index + 1}`, { value: index === 0 ? 'Line' : `Line ${index + 1}` }],
      [`H${index + 1}`, { value: index === 0 ? 'Amount' : (index + 1) * 10 }],
    ]).flat()
  ) as Record<string, CellInput>
  const id = await seedBudget(request, cells)
  const shrunk = await stored(request, id, 1, [
    { op: 'deleteRows', sheet: 'sheet1', at: 51, count: 950 },
    { op: 'mergeCells', sheet: 'sheet1', range: 'J10:K11', how: 'all' },
  ])

  // WHEN: Inès freezes the header row and the first column
  const frozen = await stored(request, id, shrunk, [
    { op: 'setFrozen', sheet: 'sheet1', rows: 1, columns: 1 },
  ])

  // THEN: the freeze is kept with the document
  expect(sheetOf(await readDocument(request, id)).frozen).toEqual({ rows: 1, columns: 1 })

  // AND: the header row and the first column stay in view while the grid scrolls
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A1')).toHaveText('Line')
  await gridOn(page).evaluate((grid) => grid.scrollTo({ top: 1200, left: 900 }))
  await expect(gridCell(page, 'A1')).toBeInViewport()
  await expect(gridCell(page, 'A40')).toBeInViewport()
  await expect(gridCell(page, 'A3')).not.toBeInViewport()

  // WHEN: she freezes past the sheet's 50 rows
  // THEN: sheet-outside refuses it
  await refused(
    { request, id: id, version: frozen },
    [{ op: 'setFrozen', sheet: 'sheet1', rows: 60 }],
    'sheet-outside'
  )

  // WHEN: she freezes the first ten rows, whose edge cuts the merge J10:K11
  // THEN: sheet-freeze-cuts-merge names the merge and the edge
  expect(
    await refused(
      { request, id: id, version: frozen },
      [{ op: 'setFrozen', sheet: 'sheet1', rows: 10 }],
      'sheet-freeze-cuts-merge'
    )
  ).toContain("The merged cells J10:K11 would be cut by the frozen rows' edge after row 10")
  expect(sheetOf(await readDocument(request, id)).frozen).toEqual({ rows: 1, columns: 1 })
}

/** APP-PAGES-SHEET-086. */
async function expectRowsAndColumnsHidden(desk: BudgetDesk) {
  const { page, request, as } = desk
  // GIVEN: a budget of six lines, a working column B between the labels and the amounts
  const id = await seedBudget(
    request,
    values({
      A1: 'Row 1',
      A2: 'Row 2',
      A3: 'Row 3',
      A4: 'Row 4',
      A5: 'Row 5',
      A6: 'Row 6',
      B1: 'scratch',
      C1: 'Amount',
    })
  )

  // WHEN: Inès hides rows 3 and 4 and column B
  const hidden = await stored(request, id, 1, [
    { op: 'hideRows', sheet: 'sheet1', at: 3, count: 2 },
    { op: 'hideColumns', sheet: 'sheet1', at: 'B', count: 1 },
  ])

  // THEN: the hidden spans are kept with the document, the cells still held
  const sheet = sheetOf(await readDocument(request, id))
  expect(sheet.hiddenRows).toEqual([{ from: 3, count: 2 }])
  expect(sheet.hiddenColumns).toEqual([{ from: 'B', count: 1 }])
  expect(sheet.cells['A3']).toEqual({ v: 'Row 3' })

  // AND: the grid leaves them out, and row 5's header follows row 2's
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A5')).toHaveText('Row 5')
  await expect(gridCell(page, 'A3')).toHaveCount(0)
  await expect(gridCell(page, 'B1')).toHaveCount(0)
  await expect(rowHeader(page, 3)).toHaveCount(0)
  await expect(columnHeader(page, 'B')).toHaveCount(0)
  const headers = await gridOn(page).getByRole('rowheader').allTextContents()
  expect(headers.slice(0, 4)).toEqual(['1', '2', '5', '6'])

  // AND: the page's table, drawn without JavaScript, leaves them out too
  const plain = await openWithoutJavaScript(desk, id)
  await expect(plain.table).toContainText('Row 5')
  await expect(plain.table).not.toContainText('Row 3')
  await expect(plain.table).not.toContainText('scratch')
  await plain.close()

  // WHEN: she shows rows 3 and 4 again from the edge between the headers
  const saved = nextStoredBatch(page)
  await gridOn(page).getByRole('button', { name: 'Show rows 3–4' }).click()
  expect(operationsOf(await saved)).toEqual([{ op: 'showRows', sheet: 'sheet1', at: 3, count: 2 }])

  // THEN: the rows are drawn again and the document no longer hides them
  await expect(gridCell(page, 'A3')).toHaveText('Row 3')
  expect(sheetOf(await readDocument(request, id)).hiddenRows ?? []).toEqual([])

  // WHEN: Hugo, who may read but not change the budget, opens it with column B still hidden
  await as('member')
  await page.reload()
  await expect(gridCell(page, 'A1')).toHaveText('Row 1')

  // THEN: column B is hidden for him too, and he has no button to show it
  await expect(columnHeader(page, 'B')).toHaveCount(0)
  await expect(gridOn(page).getByRole('button', { name: /^Show column/ })).toHaveCount(0)
  await as('admin')

  // WHEN: Inès hides every row of the sheet
  // THEN: sheet-hide-all refuses it
  expect(
    await refused(
      { request, id: id, version: hidden + 1 },
      [{ op: 'hideRows', sheet: 'sheet1', at: 1, count: 1000 }],
      'sheet-hide-all'
    )
  ).toContain('A sheet keeps at least one row and one column shown')
}

/** APP-PAGES-SHEET-087. */
async function expectGroupsNestedAndCollapsed({ page, request }: BudgetDesk) {
  // GIVEN: a budget of forty lines, a quarter's detail under rows 4 to 6
  const cells = Object.fromEntries(
    Array.from({ length: 40 }, (_, index) => [`A${index + 1}`, { value: `Line ${index + 1}` }])
  ) as Record<string, CellInput>
  const id = await seedBudget(request, cells)

  // WHEN: Inès groups rows 2 to 11 and, inside, rows 4 to 6, and columns C and D
  let version = await stored(request, id, 1, [
    { op: 'groupRows', sheet: 'sheet1', at: 2, count: 10 },
    { op: 'groupRows', sheet: 'sheet1', at: 4, count: 3 },
    { op: 'groupColumns', sheet: 'sheet1', at: 'C', count: 2 },
  ])

  // AND: eight levels nested over rows 20 to 35
  version = await stored(
    request,
    id,
    version,
    [16, 14, 12, 10, 8, 6, 4, 2].map((count, level) => ({
      op: 'groupRows',
      sheet: 'sheet1',
      at: 20 + level,
      count,
    }))
  )

  // THEN: the groups are kept with the document, expanded
  const sheet = sheetOf(await readDocument(request, id))
  expect(sheet.rowGroups).toHaveLength(10)
  expect(sheet.rowGroups).toContainEqual({ from: 4, count: 3 })
  expect(sheet.columnGroups).toEqual([{ from: 'C', count: 2 }])

  // WHEN: she adds a ninth level, a group cutting through rows 2 to 11, and ungroups rows that are no group
  // THEN: each is refused with its code
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'groupRows', sheet: 'sheet1', at: 27, count: 1 }],
      'sheet-group-depth'
    )
  ).toContain('Rows 27–27 would be a ninth level of groups; groups nest at most 8 levels')
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'groupRows', sheet: 'sheet1', at: 8, count: 10 }],
      'sheet-group-overlap'
    )
  ).toContain('Rows 8–17 cut through the group of rows 2–11')
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'ungroupRows', sheet: 'sheet1', at: 3, count: 2 }],
      'sheet-group-not-found'
    )
  ).toContain('No group of rows 3–4 on sheet sheet1')

  // WHEN: she collapses rows 4 to 6 through a change
  await stored(request, id, version, [
    {
      op: 'setGroupCollapsed',
      sheet: 'sheet1',
      dimension: 'rows',
      at: 4,
      count: 3,
      collapsed: true,
    },
  ])

  // THEN: the collapsed state is kept, and the grid draws the group collapsed in its gutter
  expect(sheetOf(await readDocument(request, id)).rowGroups).toContainEqual({
    from: 4,
    count: 3,
    collapsed: true,
  })
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A3')).toHaveText('Line 3')
  await expect(gridCell(page, 'A5')).toHaveCount(0)
  const expand = gridOn(page).getByRole('button', { name: 'Expand rows 4–6' })
  await expect(expand).toHaveAttribute('aria-expanded', 'false')

  // WHEN: she expands it from the gutter
  const saved = nextStoredBatch(page)
  await expand.click()
  expect(operationsOf(await saved)).toEqual([
    {
      op: 'setGroupCollapsed',
      sheet: 'sheet1',
      dimension: 'rows',
      at: 4,
      count: 3,
      collapsed: false,
    },
  ])

  // THEN: the rows are drawn, the toggle now collapses them, and the column group has its own toggle
  await expect(gridCell(page, 'A5')).toHaveText('Line 5')
  await expect(gridOn(page).getByRole('button', { name: 'Collapse rows 4–6' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  await expect(gridOn(page).getByRole('button', { name: 'Collapse columns C–D' })).toBeVisible()
}

/** APP-PAGES-SHEET-088. */
async function expectReaderCollapsesForHerself({ page, request, as }: BudgetDesk) {
  // GIVEN: a budget whose rows 4 to 6 are a collapsed group
  const id = await seedBudget(
    request,
    values({ A3: 'Q1 total', A4: 'January', A5: 'February', A6: 'March', A7: 'Q2 total' })
  )
  await stored(request, id, 1, [
    { op: 'groupRows', sheet: 'sheet1', at: 4, count: 3 },
    {
      op: 'setGroupCollapsed',
      sheet: 'sheet1',
      dimension: 'rows',
      at: 4,
      count: 3,
      collapsed: true,
    },
  ])

  // WHEN: Hugo, who may read but not change the budget, expands the group
  await as('member')
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A7')).toHaveText('Q2 total')
  await expect(gridCell(page, 'A5')).toHaveCount(0)
  const sent = countBatches(page)
  await gridOn(page).getByRole('button', { name: 'Expand rows 4–6' }).click()

  // THEN: the months are drawn for him, and nothing is sent
  await expect(gridCell(page, 'A5')).toHaveText('February')
  await gridOn(page).getByRole('button', { name: 'Collapse rows 4–6' }).click()
  await expect(gridCell(page, 'A5')).toHaveCount(0)
  await gridOn(page).getByRole('button', { name: 'Expand rows 4–6' }).click()
  await expect(gridCell(page, 'A5')).toHaveText('February')
  expect(sent).toEqual([])
  expect(sheetOf(await readDocument(request, id)).rowGroups).toEqual([
    { from: 4, count: 3, collapsed: true },
  ])

  // WHEN: he reloads the page
  await page.reload()

  // THEN: the group is collapsed again, as the document keeps it
  await expect(gridCell(page, 'A7')).toHaveText('Q2 total')
  await expect(gridCell(page, 'A5')).toHaveCount(0)
  await as('admin')
}

/** APP-PAGES-SHEET-089. */
async function expectLinesResized({ page, request }: BudgetDesk) {
  // GIVEN: a budget whose labels in column A are long, a header row above the figures
  const id = await seedBudget(
    request,
    values({ A1: 'Line', B1: 'Amount', A2: 'Office rent, Lyon, twelve months', B2: 14_400 })
  )

  // WHEN: Inès widens column A to 220 pixels and makes row 2 64 pixels high
  const version = await stored(request, id, 1, [
    { op: 'resizeColumns', sheet: 'sheet1', at: 'A', count: 1, size: 220 },
    { op: 'resizeRows', sheet: 'sheet1', at: 2, count: 1, size: 64 },
  ])

  // THEN: the sizes are kept with the document and the grid draws them, the others at the default
  const sheet = sheetOf(await readDocument(request, id))
  expect(sheet.columnWidths).toEqual([{ from: 'A', count: 1, size: 220 }])
  expect(sheet.rowHeights).toEqual([{ from: 2, count: 1, size: 64 }])
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A2')).toHaveText('Office rent, Lyon, twelve months')
  expect((await gridCell(page, 'A1').boundingBox())?.width).toBeCloseTo(220, 0)
  expect((await gridCell(page, 'B1').boundingBox())?.width).toBeCloseTo(112, 0)
  expect((await gridCell(page, 'B2').boundingBox())?.height).toBeCloseTo(64, 0)
  expect((await gridCell(page, 'B1').boundingBox())?.height).toBeCloseTo(32, 0)

  // WHEN: she opens Resize from column B's header menu and types a width out of bounds
  await columnHeader(page, 'B').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Resize column B…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Resize' })
  const width = dialog.getByRole('spinbutton', { name: 'Column width in pixels' })
  await width.fill('15')
  const sent = countBatches(page)
  await dialog.getByRole('button', { name: 'Resize' }).click()

  // THEN: the dialog says what it takes, and sends nothing
  await expect(dialog.getByText('Type a whole number from 20 to 1000.')).toBeVisible()
  await expect(width).toHaveAttribute('aria-invalid', 'true')
  expect(sent).toEqual([])

  // WHEN: she types 180
  await width.fill('180')
  const saved = nextStoredBatch(page)
  await dialog.getByRole('button', { name: 'Resize' }).click()
  expect(operationsOf(await saved)).toEqual([
    { op: 'resizeColumns', sheet: 'sheet1', at: 'B', count: 1, size: 180 },
  ])

  // THEN: column B is drawn 180 pixels wide
  await expect(dialog).toBeHidden()
  await expect
    .poll(async () => Math.round((await gridCell(page, 'B1').boundingBox())?.width ?? 0))
    .toBe(180)

  // WHEN: she leaves the width empty
  await columnHeader(page, 'B').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Resize column B…' }).click()
  await width.fill('')
  const reset = nextStoredBatch(page)
  await dialog.getByRole('button', { name: 'Resize' }).click()
  expect(operationsOf(await reset)).toEqual([
    { op: 'resizeColumns', sheet: 'sheet1', at: 'B', count: 1, size: null },
  ])

  // THEN: column B is back at the default, and only column A keeps a width of its own
  expect(sheetOf(await readDocument(request, id)).columnWidths).toEqual([
    { from: 'A', count: 1, size: 220 },
  ])

  // WHEN: a change gives a row a height past 500 pixels
  const tall = await sendBatch(request, id, version + 2, [
    { op: 'resizeRows', sheet: 'sheet1', at: 2, count: 1, size: 600 },
  ])

  // THEN: the request is refused, and the row keeps its height
  expect(tall.status()).toBe(400)
  expect(sheetOf(await readDocument(request, id)).rowHeights).toEqual([
    { from: 2, count: 1, size: 64 },
  ])
}

/** APP-PAGES-SHEET-090. */
async function expectLayoutCarriedByStructure({ request }: BudgetDesk) {
  // GIVEN: a budget without formulas, laid out: merges over A3:A5 and C6:D6, rows 8 and 9
  // hidden, rows 10 to 12 grouped, row 4 48 pixels high, two rows frozen and column C 200 wide
  // (the merge A3:A5 starts below the frozen rows' edge, which a merge may not cross)
  const id = await seedBudget(
    request,
    values({ A1: 'Region', A3: 'North', C6: 'Subtotal', A8: 'hidden', A10: 'detail', A14: 'end' })
  )
  let version = await stored(request, id, 1, [
    { op: 'mergeCells', sheet: 'sheet1', range: 'A3:A5', how: 'all' },
    { op: 'mergeCells', sheet: 'sheet1', range: 'C6:D6', how: 'all' },
    { op: 'hideRows', sheet: 'sheet1', at: 8, count: 2 },
    { op: 'groupRows', sheet: 'sheet1', at: 10, count: 3 },
    { op: 'resizeRows', sheet: 'sheet1', at: 4, count: 1, size: 48 },
    { op: 'setFrozen', sheet: 'sheet1', rows: 2 },
    { op: 'resizeColumns', sheet: 'sheet1', at: 'C', count: 1, size: 200 },
  ])

  // WHEN: Inès inserts two rows above row 4, inside the merge A3:A5
  version = await stored(request, id, version, [
    { op: 'insertRows', sheet: 'sheet1', at: 4, count: 2 },
  ])

  // THEN: the merge holding row 4 grows, everything below moves down (row 4's height
  // with it), and the two frozen rows above the insert stay frozen
  let sheet = sheetOf(await readDocument(request, id))
  expect([...(sheet.merges ?? [])].sort()).toEqual(['A3:A7', 'C8:D8'])
  expect(sheet.hiddenRows).toEqual([{ from: 10, count: 2 }])
  expect(sheet.rowGroups).toEqual([{ from: 12, count: 3 }])
  expect(sheet.rowHeights).toEqual([{ from: 6, count: 1, size: 48 }])
  expect(sheet.frozen).toEqual({ rows: 2 })

  // WHEN: she deletes rows 2 to 7, the whole merge and a frozen row
  version = await stored(request, id, version, [
    { op: 'deleteRows', sheet: 'sheet1', at: 2, count: 6 },
  ])

  // THEN: the merge goes with its rows, the rest moves up, and one row stays frozen
  sheet = sheetOf(await readDocument(request, id))
  expect(sheet.merges).toEqual(['C2:D2'])
  expect(sheet.hiddenRows).toEqual([{ from: 4, count: 2 }])
  expect(sheet.rowGroups).toEqual([{ from: 6, count: 3 }])
  expect(sheet.rowHeights ?? []).toEqual([])
  expect(sheet.frozen).toEqual({ rows: 1 })
  expect(sheet.cells['C2']).toEqual({ v: 'Subtotal' })

  // WHEN: she inserts a column left of column C
  version = await stored(request, id, version, [
    { op: 'insertColumns', sheet: 'sheet1', at: 'C', count: 1 },
  ])

  // THEN: the merge and the width move right with their column
  sheet = sheetOf(await readDocument(request, id))
  expect(sheet.merges).toEqual(['D2:E2'])
  expect(sheet.columnWidths).toEqual([{ from: 'D', count: 1, size: 200 }])

  // WHEN: she moves row 2 above row 10
  version = await stored(request, id, version, [
    { op: 'moveRows', sheet: 'sheet1', from: 2, count: 1, to: 10 },
  ])

  // THEN: the one-row merge inside it moves with it
  sheet = sheetOf(await readDocument(request, id))
  expect(sheet.merges).toEqual(['D9:E9'])
  expect(sheet.cells['D9']).toEqual({ v: 'Subtotal' })

  // AND: the rows it passed moved up one, the group of rows 6 to 8 now holding rows 5 to 7
  expect(sheet.rowGroups).toEqual([{ from: 5, count: 3 }])

  // WHEN: she moves one row of a two-row merge, and one row of the group of rows 5 to 7
  version = await stored(request, id, version, [
    { op: 'mergeCells', sheet: 'sheet1', range: 'A12:A13', how: 'all' },
  ])
  // THEN: each move is refused, naming what it would cut
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'moveRows', sheet: 'sheet1', from: 12, count: 1, to: 20 }],
      'sheet-move-cuts-merge'
    )
  ).toContain('This change would cut through the merged cells A12:A13')
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'moveRows', sheet: 'sheet1', from: 6, count: 1, to: 20 }],
      'sheet-move-cuts-group'
    )
  ).toContain('This change would cut through the group of rows 5–7')
}

/** APP-PAGES-SHEET-091. */
async function expectLayoutRebased({ request }: BudgetDesk) {
  // GIVEN: a budget at version 1, then a change of C2 by another editor (version 2)
  const id = await seedBudget(request, values({ A1: 'Budget', A3: 'Rent', B1: 'draft' }))
  await stored(request, id, 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { C2: { value: 'note' } } },
  ])

  // WHEN: Inès's grid, still on version 1, hides row 3
  const hidden = await sendBatch(request, id, 1, [
    { op: 'hideRows', sheet: 'sheet1', at: 3, count: 1 },
  ])

  // THEN: the hide lands on the newer version, the other editor's change kept
  expect(hidden.status()).toBe(200)
  const landed = (await hidden.json()) as { version: number }
  expect(landed.version).toBe(3)
  const document = await readDocument(request, id)
  expect(sheetOf(document).hiddenRows).toEqual([{ from: 3, count: 1 }])
  expect(valuesOf(document)['C2']).toBe('note')

  // WHEN: the other editor merges A1:C1 (version 4), and Inès's grid, on version 3, writes B1
  await stored(request, id, 3, [{ op: 'mergeCells', sheet: 'sheet1', range: 'A1:C1', how: 'all' }])
  const late = await sendBatch(request, id, 3, [
    { op: 'setCells', sheet: 'sheet1', cells: { B1: { value: 'final' } } },
  ])

  // THEN: the write is answered with a conflict and the current version, never written into the merge
  expect(late.status()).toBe(409)
  expect(((await late.json()) as { version: number }).version).toBe(4)
  expect(valuesOf(await readDocument(request, id))).not.toHaveProperty('B1')
}

/** APP-PAGES-SHEET-092. */
async function expectLayoutCharged({ request }: BudgetDesk) {
  // GIVEN: a budget of two hundred labelled lines, each label merged over A and B (200 merges)
  const cells = Object.fromEntries(
    Array.from({ length: 200 }, (_, index) => [`A${index + 1}`, { value: `Line ${index + 1}` }])
  ) as Record<string, CellInput>
  const id = await seedBudget(request, cells)
  const merged = await stored(request, id, 1, [
    { op: 'mergeCells', sheet: 'sheet1', range: 'A1:B200', how: 'horizontally' },
  ])
  expect(sheetOf(await readDocument(request, id)).merges).toHaveLength(200)

  // WHEN: a change sets the frozen rows 2488 times, each counting one cell and the 200 merges
  const text = await refused({ request, id, version: merged }, freezes(2488), 'sheet-max-work')

  // THEN: it is refused whole before any of it applies, its sentence counting the layout
  expect(text).toContain('this one would reach 500088')
  expect(text).toContain('2488 that lay out rows, columns or merged cells')
  expect(text).toContain('in a document of 200 cells and 200 merged ranges and spans')
  expect(sheetOf(await readDocument(request, id)).frozen).toBeUndefined()

  // WHEN: the same change holds 2487 of them
  await stored(request, id, merged, freezes(2487))

  // THEN: it is stored, its last freeze kept
  expect(sheetOf(await readDocument(request, id)).frozen ?? {}).toEqual({})
}

/** APP-PAGES-SHEET-093. */
async function expectTextReplaced({ request }: BudgetDesk) {
  // GIVEN: a budget whose first sheet names Lyon three ways, holds a figure, a switch and a
  // total, and whose second sheet names Lyon once
  const id = await seedBudget(request, {
    ...values({
      A1: 'Lyon',
      A2: 'LYON 2e',
      A3: 'Lyonnais',
      B1: 42,
      B2: true,
      B4: 4,
      B5: 40,
    }),
    C1: { formula: '=SUM(B4:B5)' },
  })
  let version = await stored(request, id, 1, [
    { op: 'addSheet', id: 'travel', name: 'Travel' },
    { op: 'setCells', sheet: 'travel', cells: { A1: { value: 'Lyon' } } },
  ])

  // WHEN: Inès replaces lyon with Paris in the first sheet, letter case ignored
  version = await stored(request, id, version, [
    { op: 'findReplace', sheet: 'sheet1', find: 'lyon', replacement: 'Paris' },
  ])

  // THEN: every match of the first sheet is replaced, and the second sheet is left as it was
  let document = await readDocument(request, id)
  expect(valuesOf(document)).toMatchObject({ A1: 'Paris', A2: 'Paris 2e', A3: 'Parisnais' })
  expect(valuesOf(document, 'travel')).toEqual({ A1: 'Lyon' })

  // WHEN: she replaces exactly Lyon, letter case kept and the whole cell matched, in every sheet
  version = await stored(request, id, version, [
    {
      op: 'findReplace',
      allSheets: true,
      find: 'Lyon',
      replacement: 'Marseille',
      matchCase: true,
      matchEntireCell: true,
    },
  ])

  // THEN: only the second sheet's cell matched
  document = await readDocument(request, id)
  expect(valuesOf(document, 'travel')).toEqual({ A1: 'Marseille' })
  expect(valuesOf(document)['A3']).toBe('Parisnais')

  // WHEN: she replaces 4 with 5 in B1 and TRUE with yes in B2
  version = await stored(request, id, version, [
    { op: 'findReplace', sheet: 'sheet1', range: 'B1', find: '4', replacement: '5' },
    { op: 'findReplace', sheet: 'sheet1', range: 'B2', find: 'TRUE', replacement: 'yes' },
  ])

  // THEN: the number stays a number, the switch becomes a text, and B4 outside the range is kept
  document = await readDocument(request, id)
  expect(valuesOf(document)).toMatchObject({ B1: 52, B2: 'yes', B4: 4 })

  // WHEN: she replaces the total's value 44 without searching formulas
  version = await stored(request, id, version, [
    { op: 'findReplace', sheet: 'sheet1', range: 'C1', find: '44', replacement: '0' },
  ])

  // THEN: the formula's value is found but never replaced
  expect(sheetOf(await readDocument(request, id)).cells['C1']).toEqual({ v: 44, f: '=SUM(B4:B5)' })

  // WHEN: she replaces SUM with MAX, searching within formulas
  await stored(request, id, version, [
    {
      op: 'findReplace',
      sheet: 'sheet1',
      find: 'SUM',
      replacement: 'MAX',
      includeFormulas: true,
    },
  ])

  // THEN: the formula is rewritten and computed again
  expect(sheetOf(await readDocument(request, id)).cells['C1']).toEqual({ v: 40, f: '=MAX(B4:B5)' })
}

/** APP-PAGES-SHEET-094. */
async function expectPatternsReplaced({ request }: BudgetDesk) {
  // GIVEN: a list of addresses moving from an old domain to a new one
  const id = await seedBudget(
    request,
    values({ A1: 'ana@old.example', A2: 'BOB@OLD.EXAMPLE', A3: 'carl@new.example' })
  )

  // WHEN: Inès replaces the old domain with a pattern keeping the name in a capture group
  let version = await stored(request, id, 1, [
    {
      op: 'findReplace',
      sheet: 'sheet1',
      find: '(\\w+)@old\\.example',
      replacement: '$1@new.example',
      searchByRegex: true,
    },
  ])

  // THEN: each name is kept, and the pattern matched without letter case
  expect(valuesOf(await readDocument(request, id))).toMatchObject({
    A1: 'ana@new.example',
    A2: 'BOB@new.example',
    A3: 'carl@new.example',
  })

  // WHEN: she replaces @NEW in capitals only, then writes $1 as plain text
  version = await stored(request, id, version, [
    { op: 'setCells', sheet: 'sheet1', cells: { A4: { value: 'eve@NEW.example' } } },
    {
      op: 'findReplace',
      sheet: 'sheet1',
      find: '@NEW',
      replacement: '@team',
      searchByRegex: true,
      matchCase: true,
    },
    { op: 'findReplace', sheet: 'sheet1', range: 'A3', find: 'carl', replacement: '$1' },
  ])

  // THEN: only the capital match is replaced, and a plain replacement is written as typed
  expect(valuesOf(await readDocument(request, id))).toMatchObject({
    A1: 'ana@new.example',
    A3: '$1@new.example',
    A4: 'eve@team.example',
  })

  // GIVEN: a long text in the sheet, so that forty trims would cross what a change may reach
  version = await stored(request, id, version, [
    { op: 'setCells', sheet: 'sheet1', cells: { B1: { value: 'x'.repeat(400_000) } } },
  ])
  const trims = Array.from({ length: 41 }, () => ({
    op: 'trimWhitespace',
    sheet: 'sheet1',
    range: 'B1',
  }))

  // WHEN: a change ends with a pattern holding a back-reference, after the trims
  // THEN: it is refused for its pattern before anything is read or counted
  expect(
    await refused(
      { request, id: id, version: version },
      [
        ...trims,
        {
          op: 'findReplace',
          sheet: 'sheet1',
          find: '(a)\\1',
          replacement: 'b',
          searchByRegex: true,
        },
      ],
      'sheet-find-pattern'
    )
  ).toContain('cannot be used: back-references and look-around are not allowed')

  // WHEN: the pattern can match without reading a character
  // THEN: it is refused with the same code, saying why
  expect(
    await refused(
      { request, id: id, version: version },
      [{ op: 'findReplace', sheet: 'sheet1', find: 'a*', replacement: '-', searchByRegex: true }],
      'sheet-find-pattern'
    )
  ).toContain('Pattern a* can match without reading a character')
  expect((await readDocument(request, id)).version).toBe(version)
}

/** APP-PAGES-SHEET-095. */
async function expectReplaceCharged({ request }: BudgetDesk) {
  // GIVEN: a budget holding four notes of 100000 characters (400000 characters of text)
  const id = await seedBudget(
    request,
    values({
      A1: 'a'.repeat(100_000),
      A2: 'b'.repeat(100_000),
      A3: 'c'.repeat(100_000),
      A4: 'd'.repeat(100_000),
    })
  )
  // WHEN: a change replaces forty times over the sheet, each counting 4 cells and 12500 units of text
  const text = await refused({ request, id, version: 1 }, searchesFor('zzz', 40), 'sheet-max-work')

  // THEN: it is refused whole before any search, its sentence naming the text counted
  expect(text).toContain('this one would reach 500160')
  expect(text).toContain('400000 characters of text')

  // WHEN: the same change holds thirty-nine
  const version = await stored(request, id, 1, searchesFor('zzz', 39))

  // THEN: it is stored
  expect((await readDocument(request, id)).version).toBe(version)

  // GIVEN: another budget holding one text of 20000 letters a, and one of 1000
  const long = await seedBudget(
    request,
    values({ A1: 'a'.repeat(20_000), B1: 'a'.repeat(1000) }),
    'Atelier 2028'
  )

  // WHEN: a replace would write 1000 characters for each a of A1, twenty million in all
  const tooMuch = await refused(
    { request, id: long, version: 1 },
    [{ op: 'findReplace', sheet: 'sheet1', range: 'A1', find: 'a', replacement: 'x'.repeat(1000) }],
    'sheet-max-work'
  )

  // THEN: it is refused at the cell where it passes what a change may reach, and nothing is stored
  expect(tooMuch).toContain('the replacements of this one would pass it at cell sheet1!A1')
  expect(valuesOf(await readDocument(request, long))['A1']).toBe('a'.repeat(20_000))

  // WHEN: a replace writes 32 characters for each a of B1, 32000 in all
  await stored(request, long, 1, [
    { op: 'findReplace', sheet: 'sheet1', range: 'B1', find: 'a', replacement: 'x'.repeat(32) },
  ])

  // THEN: it is stored
  expect(valuesOf(await readDocument(request, long))['B1']).toBe('x'.repeat(32_000))
}

/** APP-PAGES-SHEET-096. */
async function expectFoundInTheGrid({ page, request, as }: BudgetDesk) {
  // GIVEN: a budget naming Lyon in four cells, one of them in a hidden row
  const id = await seedBudget(
    request,
    values({ A1: 'Lyon', A2: 'Paris', B2: 'Lyon', A3: 'lyon office', A5: 'Lyon', A6: 'Nantes' })
  )
  await stored(request, id, 1, [{ op: 'hideRows', sheet: 'sheet1', at: 5, count: 1 }])

  // WHEN: Hugo, who may read but not change the budget, opens Find and types lyon
  await as('member')
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A1')).toHaveText('Lyon')
  const sent = countBatches(page)
  await sheetOn(page).locator('[data-slot="spreadsheet-find"]').click()
  const bar = sheetOn(page).getByRole('search')
  const box = bar.getByRole('textbox', { name: 'Find in sheet' })
  await box.fill('lyon')

  // THEN: the matches are counted, those in hidden rows apart, each shown one marked, the first selected
  await expect(bar).toContainText('1 of 3')
  await expect(bar).toContainText('· 1 in hidden rows or columns')
  await expect(gridCell(page, 'A1')).toHaveAttribute('aria-selected', 'true')
  await expect(gridCell(page, 'B2')).toHaveAttribute('data-match', '')
  await expect(gridCell(page, 'A3')).toHaveAttribute('data-match', '')
  await expect(gridCell(page, 'A2')).not.toHaveAttribute('data-match', '')

  // WHEN: he presses Enter twice, then once more, then Shift+Enter
  await box.press('Enter')
  await expect(gridCell(page, 'B2')).toHaveAttribute('aria-selected', 'true')
  await expect(bar).toContainText('2 of 3')
  await box.press('Enter')
  await expect(gridCell(page, 'A3')).toHaveAttribute('aria-selected', 'true')
  await box.press('Enter')

  // THEN: the matches are walked in reading order and wrap around, backwards too
  await expect(gridCell(page, 'A1')).toHaveAttribute('aria-selected', 'true')
  await box.press('Shift+Enter')
  await expect(gridCell(page, 'A3')).toHaveAttribute('aria-selected', 'true')
  await expect(bar).toContainText('3 of 3')

  // AND: a reader who may not write has no Replace
  await expect(bar.getByRole('button', { name: 'Replace…' })).toHaveCount(0)

  // WHEN: he closes the find bar with Escape
  await box.press('Escape')

  // THEN: the marks go, the keyboard is back on the selected cell, and nothing was sent
  await expect(bar).toBeHidden()
  await expect(gridCell(page, 'A3')).toBeFocused()
  await expect(gridOn(page).locator('[data-match]')).toHaveCount(0)
  expect(sent).toEqual([])

  // WHEN: he opens Find again with the keyboard, from the grid
  await page.keyboard.press('ControlOrMeta+f')

  // THEN: the find bar opens with its box ready
  await expect(sheetOn(page).getByRole('textbox', { name: 'Find in sheet' })).toBeFocused()
  await page.keyboard.press('Escape')
  await as('admin')
}

/** APP-PAGES-SHEET-097. */
async function expectReplacedFromTheDialog({ page, request, as }: BudgetDesk) {
  // GIVEN: a budget naming Lyon in three cells, on a phone-sized screen
  const id = await seedBudget(
    request,
    values({ A1: 'Lyon', A2: 'Lyon', B1: 'Lyon centre', B2: 'Nantes' })
  )
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A1')).toHaveText('Lyon')

  // WHEN: Inès finds Lyon, then opens Replace… from the find bar
  await sheetOn(page).locator('[data-slot="spreadsheet-find"]').click()
  const bar = sheetOn(page).getByRole('search')
  await bar.getByRole('textbox', { name: 'Find in sheet' }).fill('Lyon')
  const opener = bar.getByRole('button', { name: 'Replace…' })
  await opener.click()

  // THEN: the dialog takes the text found, and fits the screen
  const dialog = page.getByRole('dialog', { name: 'Find and replace' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Find', exact: true })).toHaveValue('Lyon')
  const frame = await dialog.boundingBox()
  expect(frame?.x).toBeGreaterThanOrEqual(16)
  expect((frame?.x ?? 0) + (frame?.width ?? 0)).toBeLessThanOrEqual(359)

  // WHEN: she types an empty-matching pattern with regular expressions on
  await dialog.getByRole('checkbox', { name: 'Search using regular expressions' }).check()
  await dialog.getByRole('textbox', { name: 'Find', exact: true }).fill('a*')
  const sent = countBatches(page)
  await dialog.getByRole('button', { name: 'Replace all' }).click()

  // THEN: the dialog says the pattern cannot be used, and sends nothing
  await expect(dialog.getByText('This pattern cannot be used.', { exact: false })).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Find', exact: true })).toHaveAttribute(
    'aria-invalid',
    'true'
  )
  expect(sent).toEqual([])

  // WHEN: she searches Lyon in this sheet, replaces the current match with Paris
  await dialog.getByRole('checkbox', { name: 'Search using regular expressions' }).uncheck()
  await dialog.getByRole('textbox', { name: 'Find', exact: true }).fill('Lyon')
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('Paris')
  await dialog.getByRole('combobox', { name: 'Search' }).selectOption({ label: 'This sheet' })
  await dialog.getByRole('button', { name: 'Find', exact: true }).click()
  await expect(gridCell(page, 'A1')).toHaveAttribute('aria-selected', 'true')
  const one = nextStoredBatch(page)
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click()

  // THEN: one change replaces that cell alone
  const single = operationsOf(await one)
  expect(single).toEqual([
    expect.objectContaining({
      op: 'findReplace',
      sheet: 'sheet1',
      range: 'A1',
      find: 'Lyon',
      replacement: 'Paris',
    }),
  ])
  expect(single[0]).not.toHaveProperty('allSheets')
  await expect(saveStatus(page)).toHaveText('Saved. Occurrences replaced: 1. Cells changed: 1.')

  // WHEN: she replaces every match left
  const all = nextStoredBatch(page)
  await dialog.getByRole('button', { name: 'Replace all' }).click()
  await all

  // THEN: the status line counts the occurrences and the cells, and the document holds no Lyon
  await expect(saveStatus(page)).toHaveText('Saved. Occurrences replaced: 2. Cells changed: 2.')
  expect(valuesOf(await readDocument(request, id))).toEqual({
    A1: 'Paris',
    A2: 'Paris',
    B1: 'Paris centre',
    B2: 'Nantes',
  })

  // WHEN: she replaces all again
  const again = countBatches(page)
  await dialog.getByRole('button', { name: 'Replace all' }).click()

  // THEN: nothing is sent, and the dialog says so
  await expect(dialog.getByText('No matches found.')).toBeVisible()
  expect(again).toEqual([])

  // WHEN: she closes the dialog
  await dialog.getByRole('button', { name: 'Done' }).click()

  // THEN: the keyboard is back on Replace…
  await expect(dialog).toBeHidden()
  await expect(opener).toBeFocused()

  // WHEN: Hugo, who may not write, opens Find and presses Ctrl+H
  await page.setViewportSize({ width: 1280, height: 800 })
  await as('member')
  await page.reload()
  await sheetOn(page).locator('[data-slot="spreadsheet-find"]').click()

  // THEN: he has no Replace…, and no dialog opens
  await expect(
    sheetOn(page).getByRole('search').getByRole('button', { name: 'Replace…' })
  ).toHaveCount(0)
  await gridCell(page, 'A1').click()
  await page.keyboard.press('ControlOrMeta+h')
  await expect(page.getByRole('dialog', { name: 'Find and replace' })).toHaveCount(0)
  await as('admin')
}

/** APP-PAGES-SHEET-098. */
async function expectRangesSelected({ page, request }: BudgetDesk) {
  // GIVEN: a budget filled over A1:D5, with E2:F3 merged
  const filled = Object.fromEntries(
    ['A', 'B', 'C', 'D'].flatMap((column) =>
      [1, 2, 3, 4, 5].map((row) => [`${column}${row}`, { value: ` ${column}${row} ` }])
    )
  ) as Record<string, CellInput>
  const id = await seedBudget(request, { ...filled, E2: { value: 'merged' } })
  await stored(request, id, 1, [{ op: 'mergeCells', sheet: 'sheet1', range: 'E2:F3', how: 'all' }])
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'B2')).toHaveText(' B2 ')
  const grid = gridOn(page)
  await expect(grid).toHaveAttribute('aria-multiselectable', 'true')

  // WHEN: Inès drags from B2 to D4
  const from = await gridCell(page, 'B2').boundingBox()
  const to = await gridCell(page, 'D4').boundingBox()
  if (from === null || to === null) throw new Error('the cells are not drawn')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 })
  await page.mouse.up()

  // THEN: the nine cells are selected, and the Name box shows the range
  await expect(nameBox(page)).toHaveValue('B2:D4')
  await expect(grid.locator('[role="gridcell"][aria-selected="true"]')).toHaveCount(9)

  // WHEN: she extends it with Shift and the down arrow
  await page.keyboard.press('Shift+ArrowDown')

  // THEN: it reaches row 5
  await expect(nameBox(page)).toHaveValue('B2:D5')

  // WHEN: she clicks A1 and Shift+clicks C3
  await gridCell(page, 'A1').click()
  await gridCell(page, 'C3').click({ modifiers: ['Shift'] })

  // THEN: A1:C3 is selected
  await expect(nameBox(page)).toHaveValue('A1:C3')

  // WHEN: she clicks D2 and extends one column right, into part of the merge E2:F3
  await gridCell(page, 'D2').click()
  await page.keyboard.press('Shift+ArrowRight')

  // THEN: the range grows to hold the whole merge
  await expect(nameBox(page)).toHaveValue('D2:F3')

  // WHEN: she presses Ctrl+A
  await page.keyboard.press('ControlOrMeta+a')

  // THEN: the whole sheet is selected
  await expect(nameBox(page)).toHaveValue('A1:Z1000')

  // WHEN: she clicks row header 2 and Shift+clicks row header 4
  await rowHeader(page, 2).click()
  await rowHeader(page, 4).click({ modifiers: ['Shift'] })

  // THEN: rows 2 to 4 are selected
  await expect(nameBox(page)).toHaveValue('A2:Z4')
  await expect(rowHeader(page, 3)).toHaveAttribute('aria-selected', 'true')

  // WHEN: she types B2:C3 in the Name box, then presses Delete
  await nameBox(page).fill('B2:C3')
  await nameBox(page).press('Enter')
  await expect(grid.locator('[role="gridcell"][aria-selected="true"]')).toHaveCount(4)
  const cleared = nextStoredBatch(page)
  await page.keyboard.press('Delete')

  // THEN: one change clears the range
  expect(operationsOf(await cleared)).toEqual([
    { op: 'clearRange', sheet: 'sheet1', range: 'B2:C3' },
  ])
  const after = valuesOf(await readDocument(request, id))
  for (const address of ['B2', 'C2', 'B3', 'C3']) expect(after).not.toHaveProperty(address)
  expect(after['D3']).toBe(' D3 ')

  // WHEN: she opens Trim whitespace from the Data menu, the range still selected
  await sheetOn(page).getByRole('button', { name: 'Data', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Trim whitespace…' }).click()

  // THEN: the Range box proposes the selection
  const dialog = page.getByRole('dialog', { name: 'Trim whitespace' })
  await expect(dialog.getByRole('textbox', { name: 'Range' })).toHaveValue('B2:C3')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
}

/** APP-PAGES-SHEET-099. */
async function expectMergedFromTheFormatMenu(desk: BudgetDesk) {
  const { page, request, as } = desk
  // GIVEN: a budget whose title sits in A1 beside a stray note in B1
  const id = await seedBudget(request, values({ A1: 'Q1 budget', B1: 'note', A3: 'Rent' }))
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A1')).toHaveText('Q1 budget')
  const format = sheetOn(page).locator('[data-slot="spreadsheet-format-menu"]')

  // WHEN: Inès selects one cell and opens the Format menu
  await gridCell(page, 'A3').click()
  await format.click()

  // THEN: the merges are unavailable, and the menu says why
  await expect(page.getByRole('menuitem', { name: 'Merge all' })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await expect(page.getByRole('menu')).toContainText('Select more than one cell to merge them.')
  await page.keyboard.press('Escape')

  // WHEN: she selects A1:C1 and chooses Merge all
  await gridCell(page, 'A1').click()
  await gridCell(page, 'C1').click({ modifiers: ['Shift'] })
  await format.click()
  await page.getByRole('menuitem', { name: 'Merge all' }).click()

  // THEN: she is warned first, since B1 holds a value
  const warning = page.getByRole('dialog', { name: 'Merge cells' })
  await expect(warning).toContainText(
    'Merging keeps only the top-left value. The other values of the range are cleared.'
  )

  // WHEN: she merges anyway
  const merged = nextStoredBatch(page)
  await warning.getByRole('button', { name: 'Merge anyway' }).click()
  expect(operationsOf(await merged)).toEqual([
    { op: 'mergeCells', sheet: 'sheet1', range: 'A1:C1', how: 'all' },
  ])

  // THEN: the merged cell spans three columns, its covered cells are not drawn
  await expect(gridCell(page, 'A1')).toHaveAttribute('aria-colspan', '3')
  await expect(gridCell(page, 'B1')).toHaveCount(0)
  expect(sheetOf(await readDocument(request, id)).merges).toEqual(['A1:C1'])

  // AND: the keyboard leaves the merge past its far edge
  await gridCell(page, 'A1').click()
  await page.keyboard.press('ArrowRight')
  await expect(nameBox(page)).toHaveValue('D1')

  // WHEN: she merges two empty cells horizontally
  await gridCell(page, 'A5').click()
  await gridCell(page, 'B5').click({ modifiers: ['Shift'] })
  await format.click()
  const quiet = nextStoredBatch(page)
  await page.getByRole('menuitem', { name: 'Merge horizontally' }).click()

  // THEN: no warning is shown, since nothing would be cleared
  await quiet
  await expect(page.getByRole('dialog', { name: 'Merge cells' })).toHaveCount(0)

  // AND: the page's table, drawn without JavaScript, spans the title over three columns
  const plain = await openWithoutJavaScript(desk, id)
  await expect(plain.table.locator('td', { hasText: 'Q1 budget' })).toHaveAttribute('colspan', '3')
  await plain.close()

  // WHEN: she selects the title and unmerges it
  await gridCell(page, 'A1').click()
  await format.click()
  const unmerged = nextStoredBatch(page)
  await page.getByRole('menuitem', { name: 'Unmerge' }).click()
  expect(operationsOf(await unmerged)).toEqual([
    { op: 'unmergeCells', sheet: 'sheet1', range: 'A1:C1' },
  ])

  // THEN: only the merge of row 5 is left
  expect(sheetOf(await readDocument(request, id)).merges).toEqual(['A5:B5'])

  // WHEN: Hugo, who may not write, opens the budget
  await as('member')
  await page.reload()
  await expect(gridCell(page, 'A1')).toHaveText('Q1 budget')

  // THEN: he has no Format menu
  await expect(format).toHaveCount(0)
  await as('admin')
}

/** APP-PAGES-SHEET-100. */
async function expectHeaderMenusLayOutRows({ page, request }: BudgetDesk) {
  // GIVEN: a budget holding a formula, so the row and column insertions are held
  const id = await seedBudget(request, {
    ...values({ A1: 'Month', A2: 'Jan', A3: 'Feb', A4: 'Mar', A5: 'Apr', A6: 'May' }),
    C1: { formula: '=1+1' },
  })
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A3')).toHaveText('Feb')

  // WHEN: Inès selects rows 3 to 5 and opens the menu of row 5
  await rowHeader(page, 3).click()
  await rowHeader(page, 5).click({ modifiers: ['Shift'] })
  await rowHeader(page, 5).click({ button: 'right' })

  // THEN: the menu acts on the run, its layout items available while the insertions are held
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'Insert 1 row above' })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  for (const item of [
    'Hide rows 3–5',
    'Group rows 3–5',
    'Resize rows 3–5…',
    'Freeze up to row 5',
  ]) {
    await expect(menu.getByRole('menuitem', { name: item })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    )
  }

  // WHEN: she groups the run
  const grouped = nextStoredBatch(page)
  await menu.getByRole('menuitem', { name: 'Group rows 3–5' }).click()
  expect(operationsOf(await grouped)).toEqual([
    { op: 'groupRows', sheet: 'sheet1', at: 3, count: 3 },
  ])

  // THEN: the same menu now offers to ungroup it
  await rowHeader(page, 5).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Ungroup rows 3–5' })).toBeVisible()

  // WHEN: she hides the run
  const hidden = nextStoredBatch(page)
  await page.getByRole('menuitem', { name: 'Hide rows 3–5' }).click()
  expect(operationsOf(await hidden)).toEqual([{ op: 'hideRows', sheet: 'sheet1', at: 3, count: 3 }])

  // THEN: the rows are left out, and a button shows them again
  await expect(gridCell(page, 'A4')).toHaveCount(0)
  await expect(gridOn(page).getByRole('button', { name: 'Show rows 3–5' })).toBeVisible()

  // WHEN: she freezes the sheet up to row 2 from its header
  await rowHeader(page, 2).click({ button: 'right' })
  const frozen = nextStoredBatch(page)
  await page.getByRole('menuitem', { name: 'Freeze up to row 2' }).click()
  expect(operationsOf(await frozen)).toEqual([{ op: 'setFrozen', sheet: 'sheet1', rows: 2 }])

  // THEN: the menu then offers to unfreeze, and the document keeps the layout
  await rowHeader(page, 2).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Unfreeze rows' })).toBeVisible()
  await page.keyboard.press('Escape')
  const sheet = sheetOf(await readDocument(request, id))
  expect(sheet.rowGroups).toEqual([{ from: 3, count: 3 }])
  expect(sheet.hiddenRows).toEqual([{ from: 3, count: 3 }])
  expect(sheet.frozen).toEqual({ rows: 2 })
}

async function expectStructureKeepsTheLayoutWhole({ request }: BudgetDesk) {
  // GIVEN: a budget whose two header rows are frozen and whose region label is merged over A3:A4
  const frozen = await seedBudget(request, values({ A1: 'Region', A2: 'Quarter', A3: 'North' }))
  const version = await stored(request, frozen, 1, [
    { op: 'setFrozen', sheet: 'sheet1', rows: 2 },
    { op: 'mergeCells', sheet: 'sheet1', range: 'A3:A4', how: 'all' },
  ])

  // WHEN: Inès moves rows 3 and 4 above row 2, which would carry the merge across the frozen edge
  // THEN: the move is refused, naming the merge where it would land, and nothing is stored
  expect(
    await refused(
      { request, id: frozen, version },
      [{ op: 'moveRows', sheet: 'sheet1', from: 3, count: 2, to: 2 }],
      'sheet-freeze-cuts-merge'
    )
  ).toContain("The merged cells A2:A3 would be cut by the frozen rows' edge after row 2")
  let sheet = sheetOf(await readDocument(request, frozen))
  expect(sheet.merges).toEqual(['A3:A4'])
  expect(sheet.cells['A3']).toEqual({ v: 'North' })

  // GIVEN: a second budget whose rows 1 to 999 are hidden, row 1,000 alone shown
  const hidden = await seedBudget(request, values({ A1: 'Draft', A1000: 'Total' }), 'Atelier 2028')
  const hiddenVersion = await stored(request, hidden, 1, [
    { op: 'hideRows', sheet: 'sheet1', at: 1, count: 999 },
  ])

  // WHEN: she deletes row 1,000, the one row still shown
  // THEN: the delete is refused, since a sheet keeps one row shown, and the row stays
  expect(
    await refused(
      { request, id: hidden, version: hiddenVersion },
      [{ op: 'deleteRows', sheet: 'sheet1', at: 1000, count: 1 }],
      'sheet-hide-all'
    )
  ).toContain('A sheet keeps at least one row and one column shown')
  sheet = sheetOf(await readDocument(request, hidden))
  expect(sheet.rowCount).toBe(1000)
  expect(sheet.cells['A1000']).toEqual({ v: 'Total' })

  // GIVEN: a third budget whose rows 2 to 1,000 are one collapsed group, row 1 alone shown
  const grouped = await seedBudget(request, values({ A1: 'Year', A2: 'January' }), 'Atelier 2029')
  const groupedVersion = await stored(request, grouped, 1, [
    { op: 'groupRows', sheet: 'sheet1', at: 2, count: 999 },
    {
      ...{ op: 'setGroupCollapsed', sheet: 'sheet1', dimension: 'rows' },
      ...{ at: 2, count: 999, collapsed: true },
    },
  ])

  // WHEN: she deletes row 1
  // THEN: every row left would be folded away, so the delete is refused too
  expect(
    await refused(
      { request, id: grouped, version: groupedVersion },
      [{ op: 'deleteRows', sheet: 'sheet1', at: 1, count: 1 }],
      'sheet-hide-all'
    )
  ).toContain('A sheet keeps at least one row and one column shown')
  expect(sheetOf(await readDocument(request, grouped)).cells['A1']).toEqual({ v: 'Year' })

  // GIVEN: a fourth budget whose last two rows are merged over A999:B1000, empty
  const tail = await seedBudget(request, values({ A1: 'Notes' }), 'Atelier 2030')
  const tailVersion = await stored(request, tail, 1, [
    { op: 'mergeCells', sheet: 'sheet1', range: 'A999:B1000', how: 'all' },
  ])

  // WHEN: she inserts cells over A1:B5, shifting columns A and B down by five rows
  await stored(request, tail, tailVersion, [
    { op: 'insertCells', sheet: 'sheet1', range: 'A1:B5', shift: 'down' },
  ])

  // THEN: the sheet grows to hold the merge it pushed past row 1,000, as it grows for a cell
  sheet = sheetOf(await readDocument(request, tail))
  expect(sheet.rowCount).toBe(1005)
  expect(sheet.merges).toEqual(['A1004:B1005'])
  expect(sheet.cells['A6']).toEqual({ v: 'Notes' })
}

async function expectStructureHeldToTheLayoutCeilings({ request }: BudgetDesk) {
  // GIVEN: a budget of 3,000 rows sized in 1,000 runs of three rows, 40 and 60 pixels in turn
  // (built in four changes, each within what a change may reach)
  const id = await seedBudget(request, values({ A1: 'Line 1', A2: 'Line 2' }))
  let version = await stored(request, id, 1, [
    { op: 'insertRows', sheet: 'sheet1', at: 1000, count: 2000 },
  ])
  for (const batch of [0, 1, 2, 3]) {
    const resizes = Array.from({ length: 250 }, (_, index) => {
      const run = batch * 250 + index
      const size = run % 2 === 0 ? 40 : 60
      return { op: 'resizeRows', sheet: 'sheet1', at: 1 + 3 * run, count: 3, size }
    })
    version = await stored(request, id, version, resizes)
  }
  let sheet = sheetOf(await readDocument(request, id))
  expect(sheet.rowCount).toBe(3000)
  expect(sheet.rowHeights).toHaveLength(1000)

  // WHEN: Inès moves row 2 out of the first run, below the last row
  // THEN: the move would leave 1,001 runs of sizes, so it is refused before anything is stored
  expect(
    await refused(
      { request, id, version },
      [{ op: 'moveRows', sheet: 'sheet1', from: 2, count: 1, to: 3001 }],
      'sheet-max-spans'
    )
  ).toContain(
    'A sheet holds at most 1000 spans of row heights; this change would give sheet sheet1 1001'
  )

  // AND: the document is read as it was, and still takes her next change
  sheet = sheetOf(await readDocument(request, id))
  expect(sheet.rowHeights).toHaveLength(1000)
  expect(sheet.rowHeights?.[0]).toEqual({ from: 1, count: 3, size: 40 })
  await stored(request, id, version, [
    { op: 'setCells', sheet: 'sheet1', cells: values({ A2: 'Line 2, checked' }) },
  ])
  expect(valuesOf(await readDocument(request, id))['A2']).toBe('Line 2, checked')
}

async function expectGrownTextChargedWhenReadAgain({ request }: BudgetDesk) {
  // GIVEN: a budget whose cell A1 holds one letter
  const id = await seedBudget(request, values({ A1: 'a' }))
  const grow = { op: 'findReplace', sheet: 'sheet1', find: 'a', replacement: 'a'.repeat(1000) }
  const search = {
    ...{ op: 'findReplace', sheet: 'sheet1', find: 'b', replacement: 'c' },
    searchByRegex: true,
  }

  // WHEN: one change grows A1 to 1,000,000 letters with two replaces, then searches it twice
  // with a regular expression
  // THEN: the second search would read the grown text past what a change may reach, so the
  // change is refused whole, naming the operation, and A1 still holds its letter
  expect(
    await refused({ request, id, version: 1 }, [grow, grow, search, search], 'sheet-max-work')
  ).toContain(
    'A batch may reach at most 500000 cells; operation 4 of this one would pass it reading again the text earlier replacements of the batch wrote'
  )
  expect(valuesOf(await readDocument(request, id))).toEqual({ A1: 'a' })

  // WHEN: the same change searches the grown text once
  await stored(request, id, 1, [grow, grow, search])

  // THEN: it is stored, A1 holding the million letters
  const text = sheetOf(await readDocument(request, id)).cells['A1']?.v
  expect(typeof text === 'string' ? text.length : 0).toBe(1_000_000)
}

test.describe('US-PAGES-DATA-COMPONENTS-SHEET-LAYOUT-AND-FIND: a sheet’s layout, range selection, find and replace', () => {
  test(
    "APP-PAGES-SHEET-082: merging a range all at once, horizontally or vertically keeps each merge's top-left value, clears the other cells and computes again a formula that read one, and unmerging keeps the value and leaves the other cells empty",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget with a title row, figures, quarters and a formula reading a figure
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: ranges are merged all at once, horizontally and vertically, then unmerged
      // THEN: each merge keeps its top-left value, clears the rest, and the formula follows
      await expectRangesMerged(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-083: a merge of a single cell, a range cutting through a merge, a write into a covered cell, and removing duplicates or shuffling a range holding a merge each refuse the change whole with its code, and the document stays as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose title is merged over A1:B1
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: changes merge one cell, cut the merge, write a covered cell or move rows over it
      // THEN: each is refused with its code and nothing is stored
      await expectMergeRefusals(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-084: merging, freezing, hiding, grouping and resizing apply while the document holds a formula and a named range, while inserting a row is still refused there',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget holding a total formula and a named range
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: it is laid out, then a row is inserted
      // THEN: the layout applies and the insertion is still held
      await expectLayoutOutsideTheHolds(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-085: freezing rows and columns is kept with the document and keeps them in place while the grid scrolls, while a freeze past the sheet's rows or through a merge is refused",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget of fifty lines under a header row
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the header row and the first column are frozen and the grid scrolls
      // THEN: they stay in view, and freezes past the sheet or through a merge are refused
      await expectRowsAndColumnsFrozen(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-086: hidden rows and columns are kept with the document and left out of the grid and of the page's table, a writer shows them again from the edge between headers, a reader has no such button, and hiding every row is refused",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget of six lines and a working column
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: rows and a column are hidden, then shown again by the writer
      // THEN: the grid and the page's table leave them out, and only a writer shows them
      await expectRowsAndColumnsHidden(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-087: groups of rows and columns nest up to eight levels and collapse and expand from the gutter, the collapsed state kept with the document, while a group cutting through another, a ninth level or a missing group is refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget of forty lines
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: rows and columns are grouped, nested and collapsed
      // THEN: the groups are kept and drawn, and the wrong groups are refused
      await expectGroupsNestedAndCollapsed(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-088: a person who may only read the sheet collapses and expands a group for herself, nothing is sent, and a reload shows the groups as the document keeps them',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose quarter's months are a collapsed group
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a reader who may not write expands it, then reloads
      // THEN: it opens for him alone, nothing is sent, and the reload shows it collapsed
      await expectReaderCollapsesForHerself(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-089: rows and columns resized through a change or the header menu's dialog are drawn at their size and kept with the document, an empty size returns a line to the default, and a size out of bounds is refused by the dialog and the request",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget with long labels in column A
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: lines are resized by a change and from the Resize dialog
      // THEN: they are drawn at their size, reset when emptied, and bounded
      await expectLinesResized(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-090: inserting, deleting and moving rows and columns carry merges, frozen panes, hidden lines, groups and sizes with the lines they belong to, while a move cutting through a merge or a group is refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a laid-out budget without formulas
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: rows and columns are inserted, deleted and moved
      // THEN: the layout follows its lines, and moves cutting a merge or a group are refused
      await expectLayoutCarriedByStructure(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-091: a layout change made on an older version lands over a later change of other cells, while a write into a cell a later merge covers is answered with a conflict',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget changed by another editor since the grid loaded it
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a hide and then a write of a merged-over cell are sent on older versions
      // THEN: the hide lands, the write gets a conflict
      await expectLayoutRebased(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-092: every layout change counts one cell and the merged ranges and spans of its sheet in what a change may reach, so a change laying out a sheet of two hundred merges too many times is refused whole before any of it applies',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget of two hundred merged labels
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a change sets the frozen rows 2488 times, then 2487 times
      // THEN: the first is refused with sheet-max-work, the second stored
      await expectLayoutCharged(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-093: replacing across every sheet, one sheet or a range changes text, numbers and booleans by their text, finds a formula's value without replacing it, replaces inside formulas when asked and computes them again, with match case and whole cell honoured",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget of two sheets naming Lyon, with a figure, a switch and a total
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: texts, figures and formulas are replaced over each scope
      // THEN: each replace reaches what its scope and switches say
      await expectTextReplaced(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-094: a regular expression replaces with its capture groups and matches without letter case unless asked, and a pattern with a back-reference or one matching an empty text is refused before anything is read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a list of addresses on an old domain
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: patterns replace them, and patterns that cannot run are sent
      // THEN: capture groups are kept, and the bad patterns are refused first
      await expectPatternsReplaced(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-095: a replace counts the cells of its scope and the document's text before it runs and every 32 characters it writes as it writes them, so a replace that would write too much is refused whole and nothing is stored",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: budgets holding long texts
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: replaces read and write too much, and just enough
      // THEN: the costly ones are refused with sheet-max-work, the others stored
      await expectReplaceCharged(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-096: find in the grid, for every reader, counts the matches of the sheet shown, marks them, moves through them with Enter and Shift+Enter, counts apart the matches in hidden rows, and gives the keyboard back when closed',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget naming Lyon four times, once in a hidden row
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a reader who may not write finds lyon and walks the matches
      // THEN: they are counted, marked and walked, and nothing is sent
      await expectFoundInTheGrid(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-097: a writer replaces from the find and replace dialog, the current match alone and then every match, the status line saying how many occurrences in how many cells, the dialog fitting a 375 px screen, and a reader who may not write has no Replace',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget naming Lyon three times, on a phone-sized screen
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the writer replaces one match, then all, from the dialog
      // THEN: the status line counts them, and a reader has no Replace
      await expectReplacedFromTheDialog(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-098: a range is selected by dragging, by Shift with a click or an arrow, by a header and Shift with another, by Ctrl+A and by typing it in the Name box, grows to hold a merge it reaches, is cleared by Delete in one change and prefills the Data dialogs',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget filled over A1:D5 beside a merge
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: ranges are selected every way the grid offers, then one is cleared
      // THEN: the Name box shows each range, Delete clears it, and a Data dialog proposes it
      await expectRangesSelected(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-099: a writer merges from the Format menu, warned first when a value would be cleared, the merged cell spanning its columns for the keyboard and the page's table, and a reader who may not write has no Format menu",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose title sits beside a stray note
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the writer merges and unmerges from the Format menu
      // THEN: she is warned first, the merge spans its cells, and a reader has no menu
      await expectMergedFromTheFormatMenu(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-100: a writer hides, groups, resizes and freezes rows from the header menu of a run of rows, the items staying available while the document holds a formula',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget of months holding a formula
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the writer lays out a run of rows from its header menu
      // THEN: the layout items act on the run, available under the formula lock
      await expectHeaderMenusLayOutRows(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-130: inserting, deleting and moving rows and cells keep the layout whole, so a move carrying a merge across the frozen edge or a delete leaving no row shown is refused, and a merge pushed past the sheet's last row grows the sheet",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: four budgets laid out with a frozen merge, hidden rows, a collapsed group and a
      // merge over the last rows
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: rows are moved and deleted, and cells inserted, on each
      // THEN: what would break the layout is refused, and the merge pushed down grows the sheet
      await expectStructureKeepsTheLayoutWhole(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-131: a move of rows that would leave a sheet more runs of hidden or sized lines than it may hold is refused before anything is stored, and the document stays readable and editable',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose rows are sized in a thousand runs, the most a sheet may hold
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a row is moved out of the first run
      // THEN: the move is refused with sheet-max-spans, and the document is read and changed as before
      await expectStructureHeldToTheLayoutCeilings(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-132: text a replace grew is counted again when a later operation of the same change reads it, so a change searching a grown text too often is refused whole and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose cell A1 holds one letter
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: one change grows the text with two replaces, then searches it with a pattern
      // THEN: searching it twice is refused with sheet-max-work, searching it once is stored
      await expectGrownTextChargedWhenReadAgain(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-LAYOUT-AND-FIND-REGRESSION: a team’s budget sheet is merged, frozen, grouped, hidden, resized, searched and replaced, carried by its rows and columns and held to what a change may reach',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one boot of the budget desk serves every step
      const desk = await openBudgetDesk({
        ...{ page, request, browser, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })

      await test.step('APP-PAGES-SHEET-082: ranges are merged three ways, and unmerged', async () => {
        await expectRangesMerged(desk)
      })

      await test.step('APP-PAGES-SHEET-083: merges that cannot apply are refused with their codes', async () => {
        await expectMergeRefusals(desk)
      })

      await test.step('APP-PAGES-SHEET-084: the layout applies while a formula and a named range exist', async () => {
        await expectLayoutOutsideTheHolds(desk)
      })

      await test.step('APP-PAGES-SHEET-085: frozen rows and columns stay in view', async () => {
        await expectRowsAndColumnsFrozen(desk)
      })

      await test.step('APP-PAGES-SHEET-086: hidden rows and columns are left out and shown again', async () => {
        await expectRowsAndColumnsHidden(desk)
      })

      await test.step('APP-PAGES-SHEET-087: groups nest, collapse and expand', async () => {
        await expectGroupsNestedAndCollapsed(desk)
      })

      await test.step('APP-PAGES-SHEET-088: a reader collapses a group for herself only', async () => {
        await expectReaderCollapsesForHerself(desk)
      })

      await test.step('APP-PAGES-SHEET-089: rows and columns are resized', async () => {
        await expectLinesResized(desk)
      })

      await test.step('APP-PAGES-SHEET-090: inserts, deletes and moves carry the layout', async () => {
        await expectLayoutCarriedByStructure(desk)
      })

      await test.step('APP-PAGES-SHEET-091: a layout change rebases, a write into a merge conflicts', async () => {
        await expectLayoutRebased(desk)
      })

      await test.step('APP-PAGES-SHEET-092: layout changes count in what a change may reach', async () => {
        await expectLayoutCharged(desk)
      })

      await test.step('APP-PAGES-SHEET-093: text, numbers and formulas are replaced over each scope', async () => {
        await expectTextReplaced(desk)
      })

      await test.step('APP-PAGES-SHEET-094: patterns replace with capture groups, bad ones are refused first', async () => {
        await expectPatternsReplaced(desk)
      })

      await test.step('APP-PAGES-SHEET-095: a replace is charged for what it reads and writes', async () => {
        await expectReplaceCharged(desk)
      })

      await test.step('APP-PAGES-SHEET-096: find in the grid counts, marks and walks the matches', async () => {
        await expectFoundInTheGrid(desk)
      })

      await test.step('APP-PAGES-SHEET-097: a writer replaces from the find and replace dialog', async () => {
        await expectReplacedFromTheDialog(desk)
      })

      await test.step('APP-PAGES-SHEET-098: ranges are selected, cleared and proposed to the Data dialogs', async () => {
        await expectRangesSelected(desk)
      })

      await test.step('APP-PAGES-SHEET-099: a writer merges from the Format menu', async () => {
        await expectMergedFromTheFormatMenu(desk)
      })

      await test.step('APP-PAGES-SHEET-100: the header menu lays out a run of rows', async () => {
        await expectHeaderMenusLayOutRows(desk)
      })

      await test.step('APP-PAGES-SHEET-130: inserting, deleting and moving keep the layout whole', async () => {
        await expectStructureKeepsTheLayoutWhole(desk)
      })

      await test.step('APP-PAGES-SHEET-131: a move is held to the layout ceilings before anything is stored', async () => {
        await expectStructureHeldToTheLayoutCeilings(desk)
      })

      await test.step('APP-PAGES-SHEET-132: text a replace grew is counted again when read again', async () => {
        await expectGrownTextChargedWhenReadAgain(desk)
      })
    }
  )
})
