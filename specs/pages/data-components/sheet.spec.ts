/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse, Browser, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the sheet: a `sheet` field edited by a `spreadsheet` component
 *
 * Source: docs/user-stories/as-developer/pages/data-components/sheet.md
 * User Story: US-PAGES-DATA-COMPONENTS-SHEET
 * Schema: src/domain/models/app/tables/fields/field-types/advanced/sheet-field.ts
 * Wire: src/domain/models/api/tables/sheets.ts
 *
 * One app holds five tables with a `workbook` sheet field, and a log:
 *
 *   budgets         the ordinary case: admin and member read and write it
 *   drafts          small ceilings (12 cells, 2048 bytes), so a ceiling is cheap to reach
 *   ledgers         the field is readable by the admin only
 *   forecasts       the field is readable by both, writable by the admin only
 *   journals        an automation runs on each of their updates, so its payload can be read;
 *                   each names who kept it, so it is in that person's account export
 *   journal_events  what that automation writes
 *
 * Inès is the admin, Théo the member. Records are created through the records
 * API and their documents written through the operations endpoint, the one
 * road the story gives a document. Two criteria (033, 034) write a column by
 * hand, on purpose: they break a stored document the way only a hand outside
 * the engine can, to see what the engine does with it.
 *
 * The criteria marked (formula) in the story (010, 011, 027) compute
 * formulas: 010 and 027 with the pass that computes a sheet's cells, 011
 * with the one that rewrites references. What else a computed formula does
 * is specs/pages/data-components/sheet/formulas.spec.ts.
 */

const ADMIN = { email: 'ines.morel@budget-desk.example', password: 'BudgetDesk-Ines-2026!' }
const MEMBER = { email: 'theo.martin@budget-desk.example', password: 'BudgetDesk-Theo-2026!' }

const TITLE = { id: 1, name: 'title', type: 'single-line-text' as const, required: true }
const SHARED = {
  read: ['admin', 'member'],
  create: ['admin', 'member'],
  update: ['admin', 'member'],
}

const pageFor = (table: string) => ({
  id: table,
  name: table,
  path: `/${table}/:id`,
  meta: { lang: 'en-US', title: 'Budget desk', description: `A ${table} sheet` },
  components: [{ type: 'spreadsheet' as const, table, record: '$param.id', field: 'workbook' }],
})

const SHEET_APP = {
  name: 'budget-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'budgets',
      fields: [TITLE, { id: 2, name: 'workbook', type: 'sheet' as const }],
      permissions: SHARED,
    },
    {
      id: 2,
      name: 'drafts',
      fields: [
        TITLE,
        { id: 2, name: 'workbook', type: 'sheet' as const, maxCells: 12, maxBytes: 2048 },
      ],
      permissions: SHARED,
    },
    {
      id: 3,
      name: 'ledgers',
      fields: [TITLE, { id: 2, name: 'workbook', type: 'sheet' as const }],
      permissions: { ...SHARED, fields: [{ field: 'workbook', read: ['admin'] }] },
    },
    {
      id: 4,
      name: 'forecasts',
      fields: [TITLE, { id: 2, name: 'workbook', type: 'sheet' as const }],
      permissions: { ...SHARED, fields: [{ field: 'workbook', write: ['admin'] }] },
    },
    {
      id: 5,
      name: 'journals',
      fields: [
        TITLE,
        { id: 2, name: 'workbook', type: 'sheet' as const },
        // Who wrote it: the account export carries the records a person authored.
        { id: 3, name: 'kept_by', type: 'created-by' as const },
      ],
      permissions: SHARED,
    },
    {
      id: 6,
      name: 'journal_events',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
      permissions: SHARED,
    },
    {
      id: 7,
      name: 'projects',
      fields: [
        TITLE,
        { id: 2, name: 'workbook', type: 'sheet' as const },
        { id: 3, name: 'stage', type: 'single-select' as const, options: ['planned', 'done'] },
        // A JSON value may happen to look like a sheet's summary; it is still JSON.
        { id: 4, name: 'brief', type: 'json' as const },
      ],
      permissions: SHARED,
    },
  ],
  automations: [
    {
      name: 'note-journal-edit',
      trigger: { type: 'record' as const, table: 'journals', events: ['update' as const] },
      actions: [
        {
          name: 'noteEdit',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'journal_events',
            data: { note: 'edited {{trigger.data.record.title}}' },
          },
        },
      ],
    },
  ],
  pages: [
    pageFor('budgets'),
    pageFor('ledgers'),
    pageFor('forecasts'),
    {
      id: 'budget-list',
      name: 'budget-list',
      path: '/budgets',
      meta: { lang: 'en-US', title: 'Budget desk', description: 'Every budget' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'budgets' },
          columns: [{ field: 'title' }, { field: 'workbook', label: 'Sheets' }],
        },
      ],
    },
    {
      id: 'project-board',
      name: 'project-board',
      path: '/projects',
      meta: { lang: 'en-US', title: 'Budget desk', description: 'Every project by stage' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'projects' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [
              { type: 'text' as const, element: 'h3', content: '$record.title' },
              { type: 'text' as const, element: 'p', content: '$record.workbook' },
            ],
            footer: [{ field: 'workbook' }, { field: 'brief' }],
          },
        },
      ],
    },
  ],
} as const

/** The regression writes many batches; the budgets are raised so a 429 never answers for one. */
const BOOT_ENV = { env: { RATE_LIMIT_WRITES: '2000', RATE_LIMIT_READS: '5000' } }

type CellValue = string | number | boolean | null
interface StoredCell {
  readonly v?: CellValue
  readonly f?: string
  /** Why a formula's value is an error value. */
  readonly e?: string
}
interface StoredSheet {
  readonly id: string
  readonly name: string
  readonly rowCount: number
  readonly columnCount: number
  readonly cells: Readonly<Record<string, StoredCell>>
}
interface StoredDocument {
  readonly version: number
  readonly sheets: readonly StoredSheet[]
}

/** The cells a budget starts with: an item column and an amount column. */
const BUDGET_CELLS = {
  A1: { value: 'Item' },
  B1: { value: 'Amount' },
  A2: { value: 'Rent' },
  B2: { value: 2400 },
  A3: { value: 'Internet' },
  B3: { value: 89.9 },
  A4: { value: 'Coffee' },
  B4: { value: 120 },
} as const

const operationsUrl = (table: string, id: string, field = 'workbook') =>
  `/api/tables/${table}/records/${id}/sheets/${field}/operations`

/** Sends one batch of operations made on `version`. */
const sendBatch = (
  request: APIRequestContext,
  [table, id]: readonly [string, string],
  version: number,
  operations: readonly Record<string, unknown>[]
): Promise<APIResponse> => request.post(operationsUrl(table, id), { data: { version, operations } })

/** Creates a record through the records API and answers its id. */
async function createRecord(request: APIRequestContext, table: string, title: string) {
  const created = await request.post(`/api/tables/${table}/records`, {
    data: { fields: { title } },
  })
  if (created.status() !== 201) throw new Error(`creating a ${table} record: ${created.status()}`)
  return String(((await created.json()) as { id: string | number }).id)
}

/** Creates a budget and writes its first cells (version 1). */
async function seedBudget(request: APIRequestContext, table = 'budgets', title = 'Q4 office') {
  const id = await createRecord(request, table, title)
  const seeded = await sendBatch(request, [table, id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: BUDGET_CELLS },
  ])
  if (seeded.status() !== 200) throw new Error(`seeding the ${table} sheet: ${seeded.status()}`)
  return id
}

/** A note of about 700 characters, one word repeated. */
const note = (word: string) => `${word} `.repeat(100).trim()

/** Reads a record's document through the records API. */
async function readDocument(request: APIRequestContext, table: string, id: string) {
  const read = await request.get(`/api/tables/${table}/records/${id}`)
  if (read.status() !== 200) throw new Error(`reading the ${table} record: ${read.status()}`)
  return ((await read.json()) as { fields: { workbook: StoredDocument } }).fields.workbook
}

const sheetOf = (document: StoredDocument, sheetId = 'sheet1') => {
  const sheet = document.sheets.find((candidate) => candidate.id === sheetId)
  if (sheet === undefined) throw new Error(`no sheet ${sheetId} in the document`)
  return sheet
}

/** Values of a sheet's cells, by address: what a reader of the sheet sees. */
const valuesOf = (document: StoredDocument, sheetId = 'sheet1') =>
  Object.fromEntries(
    Object.entries(sheetOf(document, sheetId).cells).map(([address, cell]) => [address, cell.v])
  )

interface PeopleFixtures {
  readonly page: Page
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
 * Enrols Inès (admin) and Théo (member) and answers a switch between them:
 * a sign-in per switch would run into the sign-in rate limit. Ends as Inès.
 */
async function enrolPeople(fixtures: PeopleFixtures) {
  const { page } = fixtures
  await fixtures.createAuthenticatedMember({ ...MEMBER, name: 'Théo Martin' })
  const memberCookies = await page.context().cookies()
  await fixtures.createAuthenticatedAdmin({ ...ADMIN, name: 'Inès Morel' })
  const adminCookies = await page.context().cookies()
  return async (who: 'admin' | 'member') => {
    await page.context().clearCookies()
    await page.context().addCookies(who === 'admin' ? adminCookies : memberCookies)
  }
}

/** The booted app, signed in as Inès, and the switch to Théo and back. */
interface SheetDesk {
  readonly page: Page
  readonly request: APIRequestContext
  readonly as: (who: 'admin' | 'member') => Promise<void>
}

interface DeskFixtures extends PeopleFixtures {
  readonly request: APIRequestContext
  readonly startServerWithSchema: (
    app: typeof SHEET_APP,
    options: typeof BOOT_ENV
  ) => Promise<unknown>
}

/** Boots the budget desk, enrols both people, and ends signed in as Inès. */
async function openSheetDesk(fixtures: DeskFixtures): Promise<SheetDesk> {
  await fixtures.startServerWithSchema(SHEET_APP, BOOT_ENV)
  const as = await enrolPeople(fixtures)
  return { page: fixtures.page, request: fixtures.request, as }
}

/** A cell of the grid on the page, by address. */
const gridCell = (page: Page, address: string) =>
  page.locator(`[data-component-type="spreadsheet"] [role="gridcell"][data-address="${address}"]`)

/** Waits for the next stored batch of the page's editor. */
const nextStoredBatch = (page: Page) =>
  page.waitForResponse(
    (response) =>
      response.url().includes('/sheets/workbook/operations') &&
      response.request().method() === 'POST' &&
      response.status() === 200
  )

/** The budget page with its component bound to another table or field. */
const boundTo = (table: string, field: string) => ({
  ...SHEET_APP,
  pages: [
    {
      ...pageFor('budgets'),
      components: [{ type: 'spreadsheet' as const, table, record: '$param.id', field }],
    },
  ],
})

/** APP-PAGES-SHEET-001. */
async function expectSheetBindingRefused(
  startServerWithSchema: (app: ReturnType<typeof boundTo>) => Promise<unknown>
) {
  // GIVEN: the budget page bound to `title`, a text field, and then to a
  // table the app does not declare
  // WHEN: each is booted
  // THEN: both are refused before any port is bound, naming what is wrong
  await expect(startServerWithSchema(boundTo('budgets', 'title'))).rejects.toThrow(/title/)
  await expect(startServerWithSchema(boundTo('invoices', 'workbook'))).rejects.toThrow(/invoices/)
}

/** APP-PAGES-SHEET-002. */
async function expectNewDocumentIsOneEmptySheet({ request }: SheetDesk) {
  // GIVEN: Inès creates a budget, saying nothing of its sheet
  const id = await createRecord(request, 'budgets', 'Q1 travel')

  // WHEN: she reads the record
  const document = await readDocument(request, 'budgets', id)

  // THEN: the field holds one empty sheet at version 0
  expect(document).toEqual({
    version: 0,
    sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells: {} }],
  })
}

/** APP-PAGES-SHEET-003. */
async function expectBatchStoredAcrossTwoSheets({ request }: SheetDesk) {
  // GIVEN: a new budget
  const id = await createRecord(request, 'budgets', 'Q4 payroll')

  // WHEN: one batch writes the first sheet, adds a Payroll sheet and writes it
  const stored = await sendBatch(request, ['budgets', id], 0, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: {
        A1: { value: 'Quarter' },
        B1: { value: 'Q4' },
        B2: { value: 2400.5 },
        C2: { value: true },
      },
    },
    { op: 'addSheet', id: 'payroll', name: 'Payroll' },
    {
      op: 'setCells',
      sheet: 'payroll',
      cells: { A1: { value: 'Alex Martin' }, B1: { value: 4200 }, C1: { value: null } },
    },
  ])

  // THEN: the answer gives version 1, not rebased, and the cells it reached
  expect(stored.status()).toBe(200)
  const answer = (await stored.json()) as {
    version: number
    rebased: boolean
    cells: Record<string, Record<string, StoredCell | null>>
  }
  expect(answer.version).toBe(1)
  expect(answer.rebased).toBe(false)
  expect(answer.cells['sheet1']?.['B2']).toEqual({ v: 2400.5 })
  expect(answer.cells['payroll']?.['A1']).toEqual({ v: 'Alex Martin' })

  // AND: the record reads back both sheets, in tab order, each value with its type
  const document = await readDocument(request, 'budgets', id)
  expect(document.version).toBe(1)
  expect(document.sheets.map((sheet) => sheet.name)).toEqual(['Sheet1', 'Payroll'])
  expect(valuesOf(document, 'sheet1')).toEqual({
    A1: 'Quarter',
    B1: 'Q4',
    B2: 2400.5,
    C2: true,
  })
  expect(valuesOf(document, 'payroll')).toEqual({ A1: 'Alex Martin', B1: 4200, C1: null })
}

/** APP-PAGES-SHEET-004. */
async function expectApiValueIsNeverAFormula({ request }: SheetDesk) {
  // GIVEN: a new budget
  const id = await createRecord(request, 'budgets', 'Imported notes')

  // WHEN: a batch writes the text "=1+1" as a value into A1, and the
  // formula =1+1 into A2
  const stored = await sendBatch(request, ['budgets', id], 0, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: { A1: { value: '=1+1' }, A2: { formula: '=1+1' } },
    },
  ])
  expect(stored.status()).toBe(200)

  // THEN: A1 is the text, with no formula; A2 holds the formula
  const cells = sheetOf(await readDocument(request, 'budgets', id)).cells
  expect(cells['A1']).toEqual({ v: '=1+1' })
  expect(cells['A2']?.f).toBe('=1+1')
}

/** APP-PAGES-SHEET-005. */
async function expectRecordsApiRefusesTheDocument({ request }: SheetDesk) {
  // GIVEN: a seeded budget, and a whole document an API client wants to write
  const id = await seedBudget(request)
  const budgetCount = async () =>
    (
      (await (await request.get('/api/tables/budgets/records?limit=100')).json()) as {
        records: unknown[]
      }
    ).records.length
  const before = await budgetCount()
  const forged = {
    version: 40,
    sheets: [
      {
        id: 'sheet1',
        name: 'Sheet1',
        rowCount: 1000,
        columnCount: 26,
        cells: { A1: { v: 'Forged' } },
      },
    ],
  }

  // WHEN: the client creates a record carrying the document
  const created = await request.post('/api/tables/budgets/records', {
    data: { fields: { title: 'Forged budget', workbook: forged } },
  })

  // THEN: the create is refused, naming the field, and no record is added
  expect(created.status()).toBe(400)
  expect(await created.text()).toContain('workbook')
  expect(await budgetCount()).toBe(before)

  // WHEN: the client updates the seeded budget with the document
  const updated = await request.patch(`/api/tables/budgets/records/${id}`, {
    data: { fields: { workbook: forged } },
  })

  // THEN: the update is refused, naming the field, and the document is the seeded one
  expect(updated.status()).toBe(400)
  expect(await updated.text()).toContain('workbook')
  const document = await readDocument(request, 'budgets', id)
  expect(document.version).toBe(1)
  expect(valuesOf(document)['A1']).toBe('Item')
}

/** APP-PAGES-SHEET-006. */
async function expectRowsCarryTheirCells({ request }: SheetDesk) {
  // GIVEN: a budget whose rows are Item, Rent, Internet, Coffee
  const id = await seedBudget(request)

  // WHEN: one batch inserts a row above row 3, deletes row 2, then moves
  // row 4 (Coffee) above row 2
  const moved = await sendBatch(request, ['budgets', id], 1, [
    { op: 'insertRows', sheet: 'sheet1', at: 3, count: 1 },
    { op: 'deleteRows', sheet: 'sheet1', at: 2, count: 1 },
    { op: 'moveRows', sheet: 'sheet1', from: 4, count: 1, to: 2 },
  ])
  expect(moved.status()).toBe(200)

  // THEN: the rows read Item, Coffee, (empty), Internet, each with its amount,
  // Rent is gone and the sheet has its 1000 rows again
  const document = await readDocument(request, 'budgets', id)
  expect(valuesOf(document)).toEqual({
    A1: 'Item',
    B1: 'Amount',
    A2: 'Coffee',
    B2: 120,
    A4: 'Internet',
    B4: 89.9,
  })
  expect(sheetOf(document).rowCount).toBe(1000)
}

/** APP-PAGES-SHEET-007. */
async function expectColumnsCarryTheirCells({ request }: SheetDesk) {
  // GIVEN: a budget whose columns are Item (A) and Amount (B)
  const id = await seedBudget(request)

  // WHEN: one batch inserts a column left of B, deletes column A, then
  // moves column B (Amount, after the two shifts) left of A
  const moved = await sendBatch(request, ['budgets', id], 1, [
    { op: 'insertColumns', sheet: 'sheet1', at: 'B', count: 1 },
    { op: 'deleteColumns', sheet: 'sheet1', at: 'A', count: 1 },
    { op: 'moveColumns', sheet: 'sheet1', from: 'B', count: 1, to: 'A' },
  ])
  expect(moved.status()).toBe(200)

  // THEN: the Amount column is first, the Item column is gone, and the
  // sheet has its 26 columns again
  const document = await readDocument(request, 'budgets', id)
  expect(valuesOf(document)).toEqual({ A1: 'Amount', A2: 2400, A3: 89.9, A4: 120 })
  expect(sheetOf(document).columnCount).toBe(26)
}

/** APP-PAGES-SHEET-008. */
async function expectCellsShiftAsTold({ request }: SheetDesk) {
  // GIVEN: a seeded budget
  const id = await seedBudget(request)

  // WHEN: one batch inserts a cell at B2 shifting down, deletes A3 shifting
  // left, and moves A1:A2 to D1
  const moved = await sendBatch(request, ['budgets', id], 1, [
    { op: 'insertCells', sheet: 'sheet1', range: 'B2', shift: 'down' },
    { op: 'deleteCells', sheet: 'sheet1', range: 'A3', shift: 'left' },
    { op: 'moveRange', sheet: 'sheet1', range: 'A1:A2', to: 'D1' },
  ])
  expect(moved.status()).toBe(200)

  // THEN: the amounts moved one row down in B, the old B3 moved left into
  // A3, and Item and Rent are in D1 and D2
  const document = await readDocument(request, 'budgets', id)
  expect(valuesOf(document)).toEqual({
    B1: 'Amount',
    A3: 2400,
    A4: 'Coffee',
    B4: 89.9,
    B5: 120,
    D1: 'Item',
    D2: 'Rent',
  })
}

/** APP-PAGES-SHEET-009. */
async function expectSheetsRenamedAndDeleted({ request }: SheetDesk) {
  // GIVEN: a seeded budget with a Notes sheet
  const id = await seedBudget(request)
  const noted = await sendBatch(request, ['budgets', id], 1, [
    { op: 'addSheet', id: 'notes', name: 'Notes' },
    { op: 'setCells', sheet: 'notes', cells: { A1: { value: 'Call the landlord' } } },
  ])
  expect(noted.status()).toBe(200)

  // WHEN: the first sheet is renamed Costs, then the Notes sheet is deleted
  const renamed = await sendBatch(request, ['budgets', id], 2, [
    { op: 'renameSheet', sheet: 'sheet1', name: 'Costs' },
  ])
  const deleted = await sendBatch(request, ['budgets', id], 3, [
    { op: 'deleteSheet', sheet: 'notes' },
  ])

  // THEN: one sheet is left, named Costs, its cells in place
  expect(renamed.status()).toBe(200)
  expect(deleted.status()).toBe(200)
  const document = await readDocument(request, 'budgets', id)
  expect(document.sheets.map((sheet) => sheet.name)).toEqual(['Costs'])
  expect(valuesOf(document)['A2']).toBe('Rent')

  // WHEN: the last sheet is deleted
  const lastOne = await sendBatch(request, ['budgets', id], 4, [
    { op: 'deleteSheet', sheet: 'sheet1' },
  ])

  // THEN: the batch is refused and the document is unchanged
  expect(lastOne.status()).toBe(400)
  const after = await readDocument(request, 'budgets', id)
  expect(after.version).toBe(4)
  expect(after.sheets.map((sheet) => sheet.name)).toEqual(['Costs'])
}

/** The cells a batch's answer carries, by sheet id then address. */
const answeredCells = async (response: APIResponse) =>
  ((await response.json()) as { cells: Record<string, Record<string, StoredCell | null>> }).cells

/** APP-PAGES-SHEET-010. */
async function expectFormulaComputedAtSave({ request }: SheetDesk) {
  // GIVEN: a budget whose amounts are 2400, 89.9 and 120
  const id = await seedBudget(request)

  // WHEN: B5 is given the formula =SUM(B2:B4), C1 doubles it, and D1 reads the internet line
  const summed = await sendBatch(request, ['budgets', id], 1, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: {
        B5: { formula: '=SUM(B2:B4)' },
        C1: { formula: '=B5*2' },
        D1: { formula: '=B3' },
      },
    },
  ])

  // THEN: the answer carries each value computed at save, beside its formula
  expect(summed.status()).toBe(200)
  const first = (await answeredCells(summed))['sheet1']
  expect(first?.['B5']).toEqual({ v: 2609.9, f: '=SUM(B2:B4)' })
  expect(first?.['C1']).toEqual({ v: 5219.8, f: '=B5*2' })
  expect(first?.['D1']).toEqual({ v: 89.9, f: '=B3' })

  // WHEN: the coffee line becomes 200
  const changed = await sendBatch(request, ['budgets', id], 2, [
    { op: 'setCells', sheet: 'sheet1', cells: { B4: { value: 200 } } },
  ])

  // THEN: the answer carries the total and the formula reading it, both recomputed
  expect(changed.status()).toBe(200)
  const second = (await answeredCells(changed))['sheet1']
  expect(second?.['B4']).toEqual({ v: 200 })
  expect(second?.['B5']).toEqual({ v: 2689.9, f: '=SUM(B2:B4)' })
  expect(second?.['C1']).toEqual({ v: 5379.8, f: '=B5*2' })
  // AND: a formula reading nothing the change wrote is not part of the answer
  expect(second?.['D1']).toBeUndefined()

  // AND: the record holds every value as computed
  const cells = sheetOf(await readDocument(request, 'budgets', id)).cells
  expect(cells['B5']).toEqual({ v: 2689.9, f: '=SUM(B2:B4)' })
  expect(cells['C1']).toEqual({ v: 5379.8, f: '=B5*2' })
  expect(cells['D1']).toEqual({ v: 89.9, f: '=B3' })
}

/** APP-PAGES-SHEET-011. */
async function expectInsertedRowRewritesReferences({ request }: SheetDesk) {
  // GIVEN: a budget where C1 reads the coffee amount, =B4
  const id = await seedBudget(request)
  const linked = await sendBatch(request, ['budgets', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { C1: { formula: '=B4' } } },
  ])
  expect(linked.status()).toBe(200)

  // WHEN: a row is inserted above row 3
  const inserted = await sendBatch(request, ['budgets', id], 2, [
    { op: 'insertRows', sheet: 'sheet1', at: 3, count: 1 },
  ])
  expect(inserted.status()).toBe(200)

  // THEN: C1 reads B5, where the coffee amount moved, and still shows 120
  const moved = sheetOf(await readDocument(request, 'budgets', id)).cells
  expect(moved['B5']).toEqual({ v: 120 })
  expect(moved['C1']).toEqual({ v: 120, f: '=B5' })

  // WHEN: the coffee row is deleted
  const deleted = await sendBatch(request, ['budgets', id], 3, [
    { op: 'deleteRows', sheet: 'sheet1', at: 5, count: 1 },
  ])
  expect(deleted.status()).toBe(200)

  // THEN: C1's reference names a cell that no longer exists, and C1 shows #REF!
  const cells = sheetOf(await readDocument(request, 'budgets', id)).cells
  expect(cells['B5']).toBeUndefined()
  expect(cells['C1']).toEqual({ v: '#REF!', f: '=#REF!', e: 'ref' })
}

/** APP-PAGES-SHEET-012. */
async function expectUntouchedBatchIsRebased({ request }: SheetDesk) {
  // GIVEN: a budget at version 1, and a first edit of the rent to 2500
  // that takes it to version 2
  const id = await seedBudget(request)
  const first = await sendBatch(request, ['budgets', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { B2: { value: 2500 } } },
  ])
  expect(first.status()).toBe(200)

  // WHEN: a second edit, made on version 1, changes the internet line only
  const second = await sendBatch(request, ['budgets', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { B3: { value: 95 } } },
  ])

  // THEN: it is stored on top, answered as rebased at version 3, and both
  // edits are in the document
  expect(second.status()).toBe(200)
  expect(await second.json()).toMatchObject({ version: 3, rebased: true })
  const document = await readDocument(request, 'budgets', id)
  expect(document.version).toBe(3)
  expect(valuesOf(document)).toMatchObject({ B2: 2500, B3: 95 })
}

/** APP-PAGES-SHEET-013. */
async function expectTouchedCellBatchConflicts({ request }: SheetDesk) {
  // GIVEN: a budget whose rent was changed to 2500 on version 1
  const id = await seedBudget(request)
  const first = await sendBatch(request, ['budgets', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { B2: { value: 2500 } } },
  ])
  expect(first.status()).toBe(200)

  // WHEN: another edit made on version 1 sets the rent to 2600 and a note in C2
  const late = await sendBatch(request, ['budgets', id], 1, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: { B2: { value: 2600 }, C2: { value: 'negotiated' } },
    },
  ])

  // THEN: it is refused with the current version
  expect(late.status()).toBe(409)
  expect(await late.json()).toMatchObject({ success: false, code: 'CONFLICT', version: 2 })

  // AND: neither of its cells is stored
  const document = await readDocument(request, 'budgets', id)
  expect(document.version).toBe(2)
  expect(valuesOf(document)['B2']).toBe(2500)
  expect(valuesOf(document)).not.toHaveProperty('C2')
}

/** APP-PAGES-SHEET-014. */
async function expectStructuralBatchConflicts({ request }: SheetDesk) {
  // GIVEN: a budget where a note was written in D9 on version 1
  const id = await seedBudget(request)
  const noted = await sendBatch(request, ['budgets', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { D9: { value: 'checked by Inès' } } },
  ])
  expect(noted.status()).toBe(200)

  // WHEN: a batch made on version 1 inserts two rows above row 20, where nothing changed
  const late = await sendBatch(request, ['budgets', id], 1, [
    { op: 'insertRows', sheet: 'sheet1', at: 20, count: 2 },
  ])

  // THEN: it is refused at once with the current version, and the sheet keeps its size
  expect(late.status()).toBe(409)
  expect(await late.json()).toMatchObject({ code: 'CONFLICT', version: 2 })
  const document = await readDocument(request, 'budgets', id)
  expect(document.version).toBe(2)
  expect(sheetOf(document).rowCount).toBe(1000)
}

/** APP-PAGES-SHEET-015. */
async function expectConcurrentBatchesBothKept({ request }: SheetDesk) {
  // GIVEN: a budget at version 1
  const id = await seedBudget(request)

  // WHEN: two batches made on version 1 are sent together, one marking the
  // rent paid, the other the internet pending
  const [paid, pending] = await Promise.all([
    sendBatch(request, ['budgets', id], 1, [
      { op: 'setCells', sheet: 'sheet1', cells: { C2: { value: 'paid' } } },
    ]),
    sendBatch(request, ['budgets', id], 1, [
      { op: 'setCells', sheet: 'sheet1', cells: { C3: { value: 'pending' } } },
    ]),
  ])

  // THEN: both are stored, one of them on top of the other
  expect(paid.status()).toBe(200)
  expect(pending.status()).toBe(200)
  const answers = [
    (await paid.json()) as { version: number; rebased: boolean },
    (await pending.json()) as { version: number; rebased: boolean },
  ]
  expect(answers.map((answer) => answer.version).toSorted()).toEqual([2, 3])
  expect(answers.filter((answer) => answer.rebased)).toHaveLength(1)

  // AND: the document holds both edits at version 3
  const document = await readDocument(request, 'budgets', id)
  expect(document.version).toBe(3)
  expect(valuesOf(document)).toMatchObject({ C2: 'paid', C3: 'pending' })
}

/** APP-PAGES-SHEET-016. */
async function expectMaxCellsRefusesTheBatch({ request }: SheetDesk) {
  // GIVEN: a draft whose field allows 12 cells, holding 12 (control: they fit)
  const id = await createRecord(request, 'drafts', 'Stock count, aisle 4')
  const twelve = Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => [`A${index + 1}`, { value: `Shelf ${index + 1}` }])
  )
  const fits = await sendBatch(request, ['drafts', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: twelve },
  ])
  expect(fits.status()).toBe(200)

  // WHEN: a batch writes two more cells, B1 and A13
  const over = await sendBatch(request, ['drafts', id], 1, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: { B1: { value: 14 }, A13: { value: 'Shelf 13' } },
    },
  ])

  // THEN: it is refused whole, naming the ceiling
  expect(over.status()).toBe(400)
  const refusal = (await over.json()) as { errors: { code?: string }[] }
  expect(refusal.errors.map((error) => error.code)).toContain('sheet-max-cells')

  // AND: nothing of it is stored, not even the cell that would have fitted
  const document = await readDocument(request, 'drafts', id)
  expect(document.version).toBe(1)
  expect(Object.keys(sheetOf(document).cells)).toHaveLength(12)
  expect(valuesOf(document)).not.toHaveProperty('B1')
}

/** APP-PAGES-SHEET-017. */
async function expectMaxBytesRefusesTheBatch({ request }: SheetDesk) {
  // GIVEN: a draft whose field allows 2048 bytes, holding one note of about 700 characters
  // (control: it fits)
  const id = await createRecord(request, 'drafts', 'Supplier notes')
  const fits = await sendBatch(request, ['drafts', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: note('pallet') } } },
  ])
  expect(fits.status()).toBe(200)

  // WHEN: a batch adds three more notes of about 700 characters each,
  // four cells in all, well under the 12-cell ceiling
  const over = await sendBatch(request, ['drafts', id], 1, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: {
        A2: { value: note('carton') },
        A3: { value: note('crates') },
        A4: { value: note('barrel') },
      },
    },
  ])

  // THEN: it is refused whole, naming the ceiling, and the draft keeps its one note
  expect(over.status()).toBe(400)
  const refusal = (await over.json()) as { errors: { code?: string }[] }
  expect(refusal.errors.map((error) => error.code)).toContain('sheet-max-bytes')
  const document = await readDocument(request, 'drafts', id)
  expect(document.version).toBe(1)
  expect(Object.keys(sheetOf(document).cells)).toEqual(['A1'])
}

/** APP-PAGES-SHEET-018. */
async function expectBatchCeilingsRefuse({ request }: SheetDesk) {
  // GIVEN: a new budget
  const id = await createRecord(request, 'budgets', 'Regional plan')
  const addSheets = (count: number, from: number) =>
    Array.from({ length: count }, (_, index) => ({
      op: 'addSheet',
      id: `region-${from + index}`,
      name: `Region ${from + index}`,
    }))

  // WHEN: a batch of 5001 operations is sent
  const tooMany = await sendBatch(
    request,
    ['budgets', id],
    0,
    Array.from({ length: 5001 }, () => ({ op: 'clearRange', sheet: 'sheet1', range: 'A1' }))
  )

  // THEN: it is refused, naming the operations ceiling
  expect(tooMany.status()).toBe(400)
  const operationsRefusal = (await tooMany.json()) as { errors: { code?: string }[] }
  expect(operationsRefusal.errors.map((error) => error.code)).toContain('sheet-max-operations')

  // AND (control): 199 sheets added to the first one make 200, and are stored
  const twoHundred = await sendBatch(request, ['budgets', id], 0, addSheets(199, 2))
  expect(twoHundred.status()).toBe(200)

  // WHEN: one more sheet is added
  const oneMore = await sendBatch(request, ['budgets', id], 1, addSheets(1, 201))

  // THEN: it is refused, naming the sheets ceiling, and the document keeps 200 sheets
  expect(oneMore.status()).toBe(400)
  const sheetsRefusal = (await oneMore.json()) as { errors: { code?: string }[] }
  expect(sheetsRefusal.errors.map((error) => error.code)).toContain('sheet-max-sheets')
  const document = await readDocument(request, 'budgets', id)
  expect(document.version).toBe(1)
  expect(document.sheets).toHaveLength(200)
}

/** APP-PAGES-SHEET-019. */
async function expectListShowsTheSummary({ request }: SheetDesk) {
  // GIVEN: a budget of two sheets holding a value no other text carries
  const id = await seedBudget(request)
  const noted = await sendBatch(request, ['budgets', id], 1, [
    { op: 'addSheet', id: 'notes', name: 'Notes' },
    {
      op: 'setCells',
      sheet: 'notes',
      cells: { A1: { value: 'Landlord 7731 rings Tuesdays' } },
    },
  ])
  expect(noted.status()).toBe(200)

  // AND (control): reading the record itself shows that value
  const single = await request.get(`/api/tables/budgets/records/${id}`)
  expect(await single.text()).toContain('Landlord 7731 rings Tuesdays')

  // WHEN: the budgets are listed
  const list = await request.get('/api/tables/budgets/records?limit=100')

  // THEN: the field is its summary
  expect(list.status()).toBe(200)
  const records = (
    (await list.json()) as { records: { id: string; fields: Record<string, unknown> }[] }
  ).records
  expect(records.find((record) => record.id === id)?.fields['workbook']).toEqual({
    version: 2,
    cells: 9,
    bytes: expect.any(Number),
    sheets: [
      { id: 'sheet1', name: 'Sheet1', cells: 8 },
      { id: 'notes', name: 'Notes', cells: 1 },
    ],
  })

  // AND: no cell value is in the answer
  const text = await list.text()
  expect(text).not.toContain('Landlord 7731 rings Tuesdays')
  expect(text).not.toContain('Internet')
}

/** APP-PAGES-SHEET-020. */
async function expectHistoryHoldsTheBatch({ request }: SheetDesk) {
  // GIVEN: a budget seeded with a rent line no later batch touches
  const id = await createRecord(request, 'budgets', 'Lease review')
  const seeded = await sendBatch(request, ['budgets', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: { A2: { value: 'Lease 4410 Paper Boat Street' } } },
  ])
  expect(seeded.status()).toBe(200)

  // WHEN: a second batch adds an insurance line
  const added = await sendBatch(request, ['budgets', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { A5: { value: 'Insurance' } } },
  ])
  expect(added.status()).toBe(200)

  // THEN: the history holds the creation and one entry per batch
  const history = await request.get(`/api/tables/budgets/records/${id}/history`)
  expect(history.status()).toBe(200)
  const entries = (
    (await history.json()) as {
      history: { action: string; changes: { after?: Record<string, unknown> } | null }[]
    }
  ).history
  expect(entries.map((entry) => entry.action)).toEqual(['create', 'update', 'update'])

  // AND: the second batch's entry carries its operation and its versions
  const latest = entries[2]?.changes?.after?.['workbook'] as {
    fromVersion: number
    toVersion: number
    operations: unknown[]
  }
  expect(latest.fromVersion).toBe(1)
  expect(latest.toVersion).toBe(2)
  expect(JSON.stringify(latest.operations)).toContain('Insurance')

  // AND: not the document: the rent line it did not touch is not in it
  expect(JSON.stringify(entries[2])).not.toContain('Lease 4410 Paper Boat Street')
}

/** APP-PAGES-SHEET-021. */
async function expectUnreadableFieldStaysHidden({ page, request, as }: SheetDesk) {
  // GIVEN: a ledger whose sheet only the admin may read, holding a salary
  const id = await createRecord(request, 'ledgers', 'Payroll November')
  const seeded = await sendBatch(request, ['ledgers', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 'Salary 5512 for Alex' } } },
  ])
  expect(seeded.status()).toBe(200)

  // AND (control): Inès sees the salary on the page
  await page.goto(`/ledgers/${id}`)
  await expect(gridCell(page, 'A1')).toHaveText('Salary 5512 for Alex')

  // WHEN: Théo reads the record and the list
  await as('member')
  const single = await request.get(`/api/tables/ledgers/records/${id}`)
  const list = await request.get('/api/tables/ledgers/records')

  // THEN: he gets the record and the list without the field
  expect(single.status()).toBe(200)
  const record = (await single.json()) as { fields: Record<string, unknown> }
  expect(record.fields['title']).toBe('Payroll November')
  expect(record.fields).not.toHaveProperty('workbook')
  expect(list.status()).toBe(200)
  const rows = ((await list.json()) as { records: { fields: Record<string, unknown> }[] }).records
  expect(rows[0]?.fields['title']).toBe('Payroll November')
  expect(rows[0]?.fields).not.toHaveProperty('workbook')

  // WHEN: he sends a batch to the field
  const batch = await sendBatch(request, ['ledgers', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { A2: { value: 'Bonus' } } },
  ])

  // THEN: the endpoint answers 404, and no answer carries the salary
  expect(batch.status()).toBe(404)
  for (const text of [await single.text(), await list.text(), await batch.text()]) {
    expect(text).not.toContain('Salary 5512')
  }

  // WHEN: he opens the ledger's page
  await page.goto(`/ledgers/${id}`)

  // THEN: the component says the sheet is not available to him and whom to ask,
  // and the salary is nowhere
  const component = page.locator('[data-component-type="spreadsheet"]')
  await expect(component).toContainText('This sheet is not available to you.')
  await expect(component).toContainText("If you need it, ask the app's administrator for access.")
  await expect(component.getByRole('grid')).toHaveCount(0)
  expect(await page.content()).not.toContain('Salary 5512')

  // AND: the admin's document never took his batch
  await as('admin')
  const document = await readDocument(request, 'ledgers', id)
  expect(document.version).toBe(1)
  expect(valuesOf(document)).toEqual({ A1: 'Salary 5512 for Alex' })
}

/** APP-PAGES-SHEET-022. */
async function expectUnwritableFieldRefusesBatches({ request, as }: SheetDesk) {
  // GIVEN: a forecast whose sheet the member may read but only the admin may write
  const id = await seedBudget(request, 'forecasts', 'Forecast 2027')

  // AND (control): Théo reads the forecast's cells
  await as('member')
  const read = await request.get(`/api/tables/forecasts/records/${id}`)
  expect(read.status()).toBe(200)
  expect(await read.text()).toContain('Internet')

  // WHEN: he sends a batch raising the rent
  const batch = await sendBatch(request, ['forecasts', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { B2: { value: 9999 } } },
  ])

  // THEN: the endpoint answers 404 and nothing is stored
  expect(batch.status()).toBe(404)
  await as('admin')
  const document = await readDocument(request, 'forecasts', id)
  expect(document.version).toBe(1)
  expect(valuesOf(document)['B2']).toBe(2400)

  // AND (control): the same batch from Inès is stored
  const fromAdmin = await sendBatch(request, ['forecasts', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { B2: { value: 9999 } } },
  ])
  expect(fromAdmin.status()).toBe(200)
}

/** APP-PAGES-SHEET-023. */
async function expectWrongTargetsAnswerAlike({ page, request, as }: SheetDesk) {
  // GIVEN: a seeded budget and a batch that its own field would take
  const id = await seedBudget(request)
  const batch = {
    version: 1,
    operations: [{ op: 'setCells', sheet: 'sheet1', cells: { C1: { value: 'Paid' } } }],
  }

  // WHEN: the batch is sent to a missing record, to the text field and to
  // a field the table does not have
  const missing = await request.post(operationsUrl('budgets', '999999'), { data: batch })
  const textField = await request.post(operationsUrl('budgets', id, 'title'), { data: batch })
  const undeclared = await request.post(operationsUrl('budgets', id, 'forecast'), {
    data: batch,
  })

  // THEN: each answers 404, with the same body
  expect(missing.status()).toBe(404)
  expect(textField.status()).toBe(404)
  expect(undeclared.status()).toBe(404)
  const missingBody = await missing.json()
  expect(await textField.json()).toEqual(missingBody)
  expect(await undeclared.json()).toEqual(missingBody)

  // AND (control): the same batch on the sheet field is stored
  const stored = await request.post(operationsUrl('budgets', id), { data: batch })
  expect(stored.status()).toBe(200)

  // WHEN: a visitor who is not signed in sends a batch
  await page.context().clearCookies()
  const anonymous = await request.post(operationsUrl('budgets', id), {
    data: { ...batch, version: 2 },
  })

  // THEN: the answer is 401
  expect(anonymous.status()).toBe(401)
  await as('admin')
}

/** APP-PAGES-SHEET-024. */
async function expectCellTextIsNeverMarkup({ page, request }: SheetDesk) {
  // GIVEN: a budget whose cells hold an image tag with a handler and a bold tag
  const id = await createRecord(request, 'budgets', 'Pasted from an email')
  const imageTag = '<img src="x" onerror="window.__sheetPwned=1">'
  const stored = await sendBatch(request, ['budgets', id], 0, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: { A1: { value: imageTag }, A2: { value: '<b>Approved</b>' } },
    },
  ])
  expect(stored.status()).toBe(200)

  // WHEN: Inès opens the budget's page
  await page.goto(`/budgets/${id}`)

  // THEN: each cell shows its characters as they were written
  await expect(gridCell(page, 'A1')).toHaveText(imageTag)
  await expect(gridCell(page, 'A2')).toHaveText('<b>Approved</b>')

  // AND: no image or bold element is drawn in the sheet, and no handler ran
  const component = page.locator('[data-component-type="spreadsheet"]')
  await expect(component.locator('img')).toHaveCount(0)
  await expect(component.locator('b')).toHaveCount(0)
  expect(
    await page.evaluate(() => (window as { __sheetPwned?: number }).__sheetPwned)
  ).toBeUndefined()
}

/** APP-PAGES-SHEET-025. */
async function expectGridShowsTheSheets({ page, request }: SheetDesk) {
  // GIVEN: a seeded budget with a Notes sheet
  const id = await seedBudget(request)
  const noted = await sendBatch(request, ['budgets', id], 1, [
    { op: 'addSheet', id: 'notes', name: 'Notes' },
    { op: 'setCells', sheet: 'notes', cells: { A1: { value: 'Call the landlord' } } },
  ])
  expect(noted.status()).toBe(200)

  // WHEN: Inès opens the budget's page
  await page.goto(`/budgets/${id}`)

  // THEN: the first sheet is drawn as a grid with its headers and cells
  const component = page.locator('[data-component-type="spreadsheet"]')
  const grid = component.getByRole('grid', { name: 'Sheet1' })
  await expect(grid).toBeVisible()
  await expect(grid.getByRole('columnheader', { name: 'A', exact: true })).toBeVisible()
  await expect(grid.getByRole('columnheader', { name: 'B', exact: true })).toBeVisible()
  await expect(grid.getByRole('rowheader', { name: '2', exact: true })).toBeVisible()
  await expect(gridCell(page, 'A2')).toHaveText('Rent')
  await expect(gridCell(page, 'A3')).toHaveText('Internet')

  // AND: the sheets are tabs, the first one selected
  const tabs = component.getByRole('tablist', { name: 'Sheets' })
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1', 'Notes'])
  await expect(tabs.getByRole('tab', { name: 'Sheet1' })).toHaveAttribute('aria-selected', 'true')

  // WHEN: she chooses the Notes tab
  await tabs.getByRole('tab', { name: 'Notes' }).click()

  // THEN: the grid shows the Notes sheet
  await expect(component.getByRole('grid', { name: 'Notes' })).toBeVisible()
  await expect(gridCell(page, 'A1')).toHaveText('Call the landlord')
}

/** APP-PAGES-SHEET-026. */
async function expectTypedValueIsSaved({ page, request }: SheetDesk) {
  // GIVEN: Inès on a seeded budget's page
  const id = await seedBudget(request)
  await page.goto(`/budgets/${id}`)
  const component = page.locator('[data-component-type="spreadsheet"]')
  await expect(gridCell(page, 'A2')).toHaveText('Rent')

  // WHEN: she selects C2, types a note and presses Enter
  await gridCell(page, 'C2').click()
  await expect(component.getByRole('textbox', { name: 'Name box' })).toHaveValue('C2')
  const saved = nextStoredBatch(page)
  await page.keyboard.type('Paid on 3 Nov')
  await page.keyboard.press('Enter')
  await saved

  // THEN: the cell shows the note, the cell below is selected, and the record holds it
  await expect(gridCell(page, 'C2')).toHaveText('Paid on 3 Nov')
  await expect(component.getByRole('textbox', { name: 'Name box' })).toHaveValue('C3')
  expect(valuesOf(await readDocument(request, 'budgets', id))['C2']).toBe('Paid on 3 Nov')

  // AND: selecting it again shows its content in the formula bar
  await gridCell(page, 'C2').click()
  await expect(component.getByRole('textbox', { name: 'Formula bar' })).toHaveValue('Paid on 3 Nov')

  // AND: the note is there after a reload
  await page.reload()
  await expect(gridCell(page, 'C2')).toHaveText('Paid on 3 Nov')
}

/** APP-PAGES-SHEET-027. */
async function expectTypedFormulaIsComputed({ page, request }: SheetDesk) {
  // GIVEN: Inès on a budget whose rent is 2400 and coffee 120
  const id = await seedBudget(request)
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A2')).toHaveText('Rent')
  // The next batch is held until the page has been read while it is being saved.
  const answerHeld = Promise.withResolvers<void>()
  await page.route('**/sheets/workbook/operations', async (route) => {
    await answerHeld.promise
    await route.continue()
  })

  // WHEN: she types =B2+B4 into C5 and presses Enter
  await gridCell(page, 'C5').click()
  const saved = nextStoredBatch(page)
  await page.keyboard.type('=B2+B4')
  await page.keyboard.press('Enter')

  // THEN: until the server answers, the cell shows the formula as typed: the page computes nothing
  await expect(gridCell(page, 'C5')).toHaveText('=B2+B4')

  // WHEN: the server answers
  answerHeld.resolve()
  await saved
  await page.unroute('**/sheets/workbook/operations')

  // THEN: the cell shows 2520 and the record holds the formula with its value
  await expect(gridCell(page, 'C5')).toHaveText(/^2,?520$/)
  expect(sheetOf(await readDocument(request, 'budgets', id)).cells['C5']).toEqual({
    v: 2520,
    f: '=B2+B4',
  })

  // AND: the formula bar shows the formula, not the value
  await gridCell(page, 'C5').click()
  await expect(
    page
      .locator('[data-component-type="spreadsheet"]')
      .getByRole('textbox', { name: 'Formula bar' })
  ).toHaveValue('=B2+B4')

  // WHEN: she types 200 over the coffee amount
  await gridCell(page, 'B4').click()
  const changed = nextStoredBatch(page)
  await page.keyboard.type('200')
  await page.keyboard.press('Enter')
  await changed

  // THEN: C5 shows the total the server recomputed, without a reload
  await expect(gridCell(page, 'C5')).toHaveText(/^2,?600$/)
}

/** APP-PAGES-SHEET-028. */
async function expectHeaderMenusMoveCells({ page, request }: SheetDesk) {
  // GIVEN: Inès on a seeded budget's page
  const id = await seedBudget(request)
  await page.goto(`/budgets/${id}`)
  const grid = page.locator('[data-component-type="spreadsheet"]').getByRole('grid')
  await expect(gridCell(page, 'A3')).toHaveText('Internet')

  // WHEN: she inserts a row above row 3 from its header's menu
  await grid.getByRole('rowheader', { name: '3', exact: true }).click({ button: 'right' })
  const rowSaved = nextStoredBatch(page)
  await page.getByRole('menuitem', { name: 'Insert 1 row above' }).click()
  await rowSaved

  // THEN: Internet moved down to row 4 and row 3 is empty
  await expect(gridCell(page, 'A4')).toHaveText('Internet')
  await expect(gridCell(page, 'A3')).toHaveText('')

  // WHEN: she deletes column B from its header's menu
  await grid.getByRole('columnheader', { name: 'B', exact: true }).click({ button: 'right' })
  const columnSaved = nextStoredBatch(page)
  await page.getByRole('menuitem', { name: 'Delete column' }).click()
  await columnSaved

  // THEN: the amounts are gone from the page and from the record
  await expect(gridCell(page, 'B1')).toHaveText('')
  expect(valuesOf(await readDocument(request, 'budgets', id))).toEqual({
    A1: 'Item',
    A2: 'Rent',
    A4: 'Internet',
    A5: 'Coffee',
  })
}

/** APP-PAGES-SHEET-029. */
async function expectSheetAddedAndRenamed({ page, request }: SheetDesk) {
  // GIVEN: Inès on a seeded budget's page
  const id = await seedBudget(request)
  await page.goto(`/budgets/${id}`)
  const component = page.locator('[data-component-type="spreadsheet"]')
  const tabs = component.getByRole('tablist', { name: 'Sheets' })
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1'])

  // WHEN: she adds a sheet
  const added = nextStoredBatch(page)
  await component.getByRole('button', { name: 'Add sheet' }).click()
  await added

  // THEN: a Sheet2 tab is there
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1', 'Sheet2'])

  // WHEN: she renames it Suppliers from its tab
  await tabs.getByRole('tab', { name: 'Sheet2' }).dblclick()
  const renamed = nextStoredBatch(page)
  await component.getByRole('textbox', { name: 'Sheet name' }).fill('Suppliers')
  await page.keyboard.press('Enter')
  await renamed

  // THEN: the tab and the record carry the new name
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1', 'Suppliers'])
  const document = await readDocument(request, 'budgets', id)
  expect(document.sheets.map((sheet) => sheet.name)).toEqual(['Sheet1', 'Suppliers'])
}

type ExecuteQuery = (
  query: string,
  params?: unknown[]
) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>

/** The codes of a refused batch's entries. */
const refusalCodes = async (response: APIResponse) =>
  ((await response.json()) as { errors: { code?: string }[] }).errors.map((error) => error.code)

/** The messages of a refused batch's entries, joined. */
const refusalText = async (response: APIResponse) =>
  ((await response.json()) as { errors: { message: string }[] }).errors
    .map((error) => error.message)
    .join(' ')

/**
 * A year's ledger: 1000 lines of ten amounts each, A1:J1000, 10,000 cells,
 * line n holding the amounts 10n-9 to 10n from column A to column J.
 */
const yearLedgerCells = Object.fromEntries(
  Array.from({ length: 1000 }, (_, line) =>
    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map(
      (column, index) => [`${column}${line + 1}`, { value: line * 10 + index + 1 }] as const
    )
  ).flat()
)

/** `count` moves of the ledger's top line below its last one, as a person cycling through it. */
const topLineToBottom = (count: number) =>
  Array.from({ length: count }, () => ({
    op: 'moveRows',
    sheet: 'sheet1',
    from: 1,
    count: 1,
    to: 1001,
  }))

/** APP-PAGES-SHEET-030. */
async function expectWorkCeilingRefusesBeforeWork({ request }: SheetDesk) {
  // GIVEN: a budget holding a year's ledger of 10,000 cells
  const id = await createRecord(request, 'budgets', 'Ledger 2026')
  const seeded = await sendBatch(request, ['budgets', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: yearLedgerCells },
  ])
  expect(seeded.status()).toBe(200)

  // AND (control): 50 moves over 10,000 cells, 500,000 cells moved, the ceiling itself, are stored
  const atCeiling = await sendBatch(request, ['budgets', id], 1, topLineToBottom(50))
  expect(atCeiling.status()).toBe(200)
  // line 51 (amounts 501 to 510) is now on top
  expect(valuesOf(await readDocument(request, 'budgets', id))['A1']).toBe(501)

  // WHEN: 51 moves are sent, 510,000 cells moved
  const over = await sendBatch(request, ['budgets', id], 2, topLineToBottom(51))

  // THEN: the batch is refused whole, naming the work ceiling and the work it would have done
  expect(over.status()).toBe(400)
  expect(await refusalCodes(over)).toContain('sheet-max-work')
  expect(await refusalText(over)).toContain('500000')

  // AND: nothing of it is stored: line 51 is still on top, at version 2
  const document = await readDocument(request, 'budgets', id)
  expect(document.version).toBe(2)
  expect(valuesOf(document)['A1']).toBe(501)
  expect(Object.keys(sheetOf(document).cells)).toHaveLength(10_000)

  // WHEN: 5,000 clears of the empty columns K to Z are sent, each a range of 16,000 cells
  // that reaches the ledger's 10,000 cells though it empties none
  const clears = Array.from({ length: 5000 }, () => ({
    op: 'clearRange',
    sheet: 'sheet1',
    range: 'K1:Z1000',
  }))
  const cleared = await sendBatch(request, ['budgets', id], 2, clears)

  // THEN: clearing counts like moving: the batch is refused whole by the work ceiling,
  // naming the 50,000,000 cells it would reach
  expect(cleared.status()).toBe(400)
  expect(await refusalCodes(cleared)).toContain('sheet-max-work')
  expect(await refusalText(cleared)).toContain('this one would reach 50000000')

  // AND: nothing of it is stored: the ledger is still at version 2
  expect((await readDocument(request, 'budgets', id)).version).toBe(2)
}

/** Shelf labels for A1 to A`count`. */
const shelfLabels = (count: number, prefix: string) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      `A${index + 1}`,
      { value: `${prefix} ${index + 1}` },
    ])
  )

/** APP-PAGES-SHEET-031. */
async function expectWrittenCellsBoundedBeforeWork({ request }: SheetDesk) {
  // GIVEN: a draft whose field allows 12 cells, holding 12 shelf labels (control: they fit)
  const id = await createRecord(request, 'drafts', 'Aisle 7 labels')
  const fits = await sendBatch(request, ['drafts', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: shelfLabels(12, 'Shelf') },
  ])
  expect(fits.status()).toBe(200)

  // WHEN: a batch relabels the first seven shelves twice, 14 cells written,
  // though the document would still hold 12 cells after it
  const twice = await sendBatch(request, ['drafts', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: shelfLabels(7, 'Bay') },
    { op: 'setCells', sheet: 'sheet1', cells: shelfLabels(7, 'Rack') },
  ])

  // THEN: it is refused whole, naming the field's maxCells
  expect(twice.status()).toBe(400)
  expect(await refusalCodes(twice)).toContain('sheet-max-cells')
  expect(await refusalText(twice)).toContain('this one writes 14')

  // AND: nothing of it is stored
  const document = await readDocument(request, 'drafts', id)
  expect(document.version).toBe(1)
  expect(valuesOf(document)['A1']).toBe('Shelf 1')
}

/** APP-PAGES-SHEET-032. */
async function expectNothingPushedOffTheGrid({ request }: SheetDesk) {
  // GIVEN: a budget grown to the last row and the last column a sheet may have
  const id = await createRecord(request, 'budgets', 'Ten-year ledger')
  const grown = await sendBatch(request, ['budgets', id], 0, [
    { op: 'insertRows', sheet: 'sheet1', at: 1001, count: 1_047_576 },
    { op: 'insertColumns', sheet: 'sheet1', at: 'AA', count: 16_358 },
  ])
  expect(grown.status()).toBe(200)
  const edges = sheetOf(await readDocument(request, 'budgets', id))
  expect([edges.rowCount, edges.columnCount]).toEqual([1_048_576, 16_384])

  // AND (control): an empty row and an empty column pushed past the edge go
  const emptyEdge = await sendBatch(request, ['budgets', id], 1, [
    { op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 },
    { op: 'insertColumns', sheet: 'sheet1', at: 'A', count: 1 },
  ])
  expect(emptyEdge.status()).toBe(200)

  // AND: the last row and the last column hold a closing balance and a total
  const closing = await sendBatch(request, ['budgets', id], 2, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: { A1048576: { value: 'Closing balance' }, XFD1: { value: 'Total' } },
    },
  ])
  expect(closing.status()).toBe(200)

  // WHEN: cells are inserted with a shift down above the closing balance
  const shiftDown = await sendBatch(request, ['budgets', id], 3, [
    { op: 'insertCells', sheet: 'sheet1', range: 'A1', shift: 'down' },
  ])
  // THEN: it is refused whole, naming the cell it would have pushed off
  expect(shiftDown.status()).toBe(400)
  expect(await refusalText(shiftDown)).toContain(
    'Cell A1048576 would be pushed past the last row a sheet may have (1048576)'
  )

  // WHEN: a row is inserted above it
  const rowAbove = await sendBatch(request, ['budgets', id], 3, [
    { op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 },
  ])
  // THEN: it is refused the same way, rather than dropping the closing balance
  expect(rowAbove.status()).toBe(400)
  expect(await refusalText(rowAbove)).toContain('Cell A1048576 would be pushed past the last row')

  // WHEN: a column is inserted left of the total
  const columnLeft = await sendBatch(request, ['budgets', id], 3, [
    { op: 'insertColumns', sheet: 'sheet1', at: 'B', count: 1 },
  ])
  // THEN: it is refused, naming the last column
  expect(columnLeft.status()).toBe(400)
  expect(await refusalText(columnLeft)).toContain(
    'Cell XFD1 would be pushed past the last column a sheet may have (XFD)'
  )

  // AND: the document is as it was, and still reads back
  const document = await readDocument(request, 'budgets', id)
  expect(document.version).toBe(3)
  expect(valuesOf(document)).toEqual({ A1048576: 'Closing balance', XFD1: 'Total' })
}

/** Breaks a record's stored document the way only a hand outside the engine can. */
const breakStoredDocument = (executeQuery: ExecuteQuery, id: string) =>
  executeQuery(
    `UPDATE budgets SET workbook = '{"version":1,"sheets":"lost in a restore"}' WHERE id = ${id}`
  )

/** APP-PAGES-SHEET-033. */
async function expectUnreadableDocumentFailsClosed(
  { page, request }: SheetDesk,
  executeQuery: ExecuteQuery
) {
  // GIVEN: a seeded budget whose stored document was then broken outside the engine
  const id = await seedBudget(request, 'budgets', 'Restored from tape')
  await breakStoredDocument(executeQuery, id)

  // WHEN: the record is read
  const read = await request.get(`/api/tables/budgets/records/${id}`)

  // THEN: the field reads as null, never as an empty sheet at version 0,
  // and the record's other fields are still served
  expect(read.status()).toBe(200)
  const fields = ((await read.json()) as { fields: Record<string, unknown> }).fields
  expect(fields['title']).toBe('Restored from tape')
  expect(fields['workbook']).toBeNull()

  // WHEN: a batch is sent on the version the document claimed, then on version 0
  const onClaimed = await sendBatch(request, ['budgets', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { C2: { value: 'Paid' } } },
  ])
  const onEmpty = await sendBatch(request, ['budgets', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: { C2: { value: 'Paid' } } },
  ])

  // THEN: each answers 500, never a 409 to replay against, and nothing is stored
  expect(onClaimed.status()).toBe(500)
  expect(onEmpty.status()).toBe(500)
  const stored = await executeQuery(`SELECT workbook FROM budgets WHERE id = ${id}`)
  const column = stored.rows[0]?.['workbook']
  expect(typeof column === 'string' ? column : JSON.stringify(column)).toContain(
    'lost in a restore'
  )

  // WHEN: Inès opens the budget's page
  await page.goto(`/budgets/${id}`)

  // THEN: the component says the sheet could not be opened and whom to ask, and draws no grid
  const component = page.locator('[data-component-type="spreadsheet"]')
  await expect(component).toContainText('This sheet could not be opened.')
  await expect(component).toContainText("Ask the app's administrator to check it.")
  await expect(component.getByRole('grid')).toHaveCount(0)
}

/** The list's answer for the budget `id`'s sheet field. */
async function listedSheet(request: APIRequestContext, id: string) {
  const list = await request.get('/api/tables/budgets/records?limit=100')
  expect(list.status()).toBe(200)
  const records = (
    (await list.json()) as { records: { id: string; fields: Record<string, unknown> }[] }
  ).records
  return records.find((record) => record.id === id)?.fields['workbook']
}

/** APP-PAGES-SHEET-034. */
async function expectListReadsTheRecordedSummary(
  { request }: SheetDesk,
  executeQuery: ExecuteQuery
) {
  // GIVEN: a budget never written, and a seeded budget whose stored document
  // was then broken outside the engine
  const unopened = await createRecord(request, 'budgets', 'Unopened plan')
  const id = await seedBudget(request, 'budgets', 'Archived plan')
  await breakStoredDocument(executeQuery, id)

  // WHEN: the budgets are listed
  // THEN (control): the budget never written lists as the empty document's summary
  expect(await listedSheet(request, unopened)).toEqual({
    version: 0,
    cells: 0,
    bytes: 0,
    sheets: [{ id: 'sheet1', name: 'Sheet1', cells: 0 }],
  })

  // AND: the broken one lists as the summary recorded at its last batch,
  // which the list read without reading the document
  const summary = (await listedSheet(request, id)) as { bytes: number }
  expect(summary).toEqual({
    version: 1,
    cells: 8,
    bytes: expect.any(Number),
    sheets: [{ id: 'sheet1', name: 'Sheet1', cells: 8 }],
  })
  expect(summary.bytes).toBeGreaterThan(0)
}

/** Every value held under `key`, at any depth of `value`. */
const valuesUnder = (value: unknown, key: string): unknown[] => {
  if (Array.isArray(value)) return value.flatMap((item) => valuesUnder(item, key))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, inner]) =>
    name === key ? [inner, ...valuesUnder(inner, key)] : valuesUnder(inner, key)
  )
}

/** The budget `id`'s history entries that are not a batch's own. */
async function historyOutsideBatches(executeQuery: ExecuteQuery, id: string) {
  const logged = await executeQuery(
    `SELECT action, user_id, created_at, CAST(changes AS TEXT) AS changes
     FROM system.activity_logs WHERE table_name = 'budgets' AND record_id = $1`,
    [id]
  )
  return logged.rows
    .map((row) => ({
      action: String(row['action']),
      userId: row['user_id'],
      createdAt: row['created_at'],
      changes: String(row['changes'] ?? ''),
    }))
    .filter((entry) => !entry.changes.includes('"operations"'))
}

/** No entry holds the sheet field, a cell of it or its edits log. */
const expectNoSheetIn = (entries: readonly { changes: string }[]) => {
  expect(entries.flatMap((entry) => valuesUnder(JSON.parse(entry.changes), 'workbook'))).toEqual([])
  for (const entry of entries) {
    expect(entry.changes).not.toContain('Escrow 6620 for Dana')
    expect(entry.changes).not.toContain('"edits"')
  }
}

/** APP-PAGES-SHEET-035. */
async function expectHistoryOutsideBatchesHoldsNoSheet(
  { request }: SheetDesk,
  executeQuery: ExecuteQuery
) {
  // GIVEN: a budget whose sheet holds an escrow line, at version 1
  const id = await createRecord(request, 'budgets', 'Escrow review')
  const seeded = await sendBatch(request, ['budgets', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 'Escrow 6620 for Dana' } } },
  ])
  expect(seeded.status()).toBe(200)

  // WHEN: its title is renamed through the records API, then it is deleted and restored
  const renamed = await request.patch(`/api/tables/budgets/records/${id}`, {
    data: { fields: { title: 'Escrow review, signed' } },
  })
  expect(renamed.status()).toBe(200)
  expect((await request.delete(`/api/tables/budgets/records/${id}`)).ok()).toBe(true)
  expect((await request.post(`/api/tables/budgets/records/${id}/restore`)).ok()).toBe(true)

  // THEN: no history entry that is not the batch's own holds the sheet: the
  // rename changed the title alone, and a creation, a deletion or a restoration
  // copies no value
  const kept = await historyOutsideBatches(executeQuery, id)
  // (control) the creation, the rename, the deletion and the restoration are there
  expect(kept.length).toBeGreaterThanOrEqual(4)
  // AND (control): the rename is there and names the title it changed
  expect(kept.find((entry) => entry.action === 'update')?.changes).toContain(
    'Escrow review, signed'
  )
  expectNoSheetIn(kept)

  // WHEN: the budget is deleted for good
  expect((await request.delete(`/api/tables/budgets/records/${id}?permanent=true`)).ok()).toBe(true)

  // THEN: every entry stays, with its action, its author and its time, and holds
  // no value of the budget at all, the rename's title included
  const remaining = await historyOutsideBatches(executeQuery, id)
  expect(remaining.length).toBeGreaterThanOrEqual(5)
  const update = remaining.find((entry) => entry.action === 'update')
  expect(update?.userId).toEqual(expect.any(String))
  expect(update?.createdAt).toBeTruthy()
  for (const entry of remaining) {
    expect(entry.changes).not.toContain('Escrow review, signed')
    expect(entry.changes).not.toContain('"before"')
    expect(entry.changes).not.toContain('"after"')
  }
  expectNoSheetIn(remaining)
}

/** Sheet ids that are also the names of what every object inherits. */
const INHERITED_NAMES = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'] as const

/** One cell written into each of the inherited-name sheets. */
const intoEachBranch = (address: string, what: string) =>
  INHERITED_NAMES.map((sheet, index) => ({
    op: 'setCells',
    sheet,
    cells: { [address]: { value: `Branch ${index + 1} ${what}` } },
  }))

/** APP-PAGES-SHEET-036. */
async function expectInheritedNamesAreSheetIds({ request }: SheetDesk) {
  // GIVEN: a budget
  const id = await createRecord(request, 'budgets', 'Branch floats')

  // WHEN: a batch adds four sheets whose ids are names every object inherits,
  // and writes a float into each
  const added = await sendBatch(request, ['budgets', id], 0, [
    ...INHERITED_NAMES.map((sheet, index) => ({
      op: 'addSheet',
      id: sheet,
      name: `Branch ${index + 1}`,
    })),
    ...intoEachBranch('A1', 'float'),
  ])

  // THEN: it is stored
  expect(added.status()).toBe(200)

  // WHEN: a second batch writes a count into each, and a third made on the
  // same version writes a signature into each
  const counted = await sendBatch(request, ['budgets', id], 1, intoEachBranch('B1', 'count'))
  const signed = await sendBatch(request, ['budgets', id], 1, intoEachBranch('C1', 'signed'))

  // THEN: the second is stored, and the third is rebased on it
  expect(counted.status()).toBe(200)
  expect(signed.status()).toBe(200)
  expect(((await signed.json()) as { rebased: boolean }).rebased).toBe(true)

  // AND: each sheet holds its three cells
  const document = await readDocument(request, 'budgets', id)
  INHERITED_NAMES.forEach((sheet, index) => {
    expect(valuesOf(document, sheet)).toEqual({
      A1: `Branch ${index + 1} float`,
      B1: `Branch ${index + 1} count`,
      C1: `Branch ${index + 1} signed`,
    })
  })
}

/** The trigger payload of each run of the journal automation. */
async function journalRunPayloads(request: APIRequestContext) {
  const listed = (await (
    await request.get('/api/automations/runs?automationName=note-journal-edit')
  ).json()) as { readonly runs?: readonly { readonly id: string }[] }
  return Promise.all(
    (listed.runs ?? []).map(async ({ id }) => {
      const run = (await (await request.get(`/api/automations/runs/${id}`)).json()) as {
        readonly triggerData?: Record<string, unknown>
      }
      return run.triggerData ?? {}
    })
  )
}

/** APP-PAGES-SHEET-037. */
async function expectEditsLogNeverLeaves({ request }: SheetDesk) {
  // GIVEN: a journal written by two batches, each starting the journal automation
  const id = await createRecord(request, 'journals', 'Harbour journal')
  const first = await sendBatch(request, ['journals', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 'Harbour fees 3381' } } },
  ])
  const second = await sendBatch(request, ['journals', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { A2: { value: 'Pilotage 1270' } } },
  ])
  expect([first.status(), second.status()]).toEqual([200, 200])

  // WHEN: the automation's runs are read
  await expect.poll(async () => (await journalRunPayloads(request)).length).toBe(2)
  const payloads = await journalRunPayloads(request)

  // THEN: each payload is the journal's (control), and carries its sheet as the
  // summary: no cell, no edits log
  for (const payload of payloads) {
    const text = JSON.stringify(payload)
    expect(text).toContain('Harbour journal')
    expect(text).not.toContain('Harbour fees 3381')
    expect(text).not.toContain('"edits"')
    for (const sheet of valuesUnder(payload, 'workbook')) {
      expect(sheet).toEqual({
        version: expect.any(Number),
        cells: expect.any(Number),
        bytes: expect.any(Number),
        sheets: [{ id: 'sheet1', name: 'Sheet1', cells: expect.any(Number) }],
      })
    }
  }

  // WHEN: Inès exports her account
  const exported = await request.get('/api/account/export')
  expect(exported.status()).toBe(200)
  const text = await exported.text()

  // THEN: the export carries the journal's cells (control), and not the edits log
  expect(text).toContain('Harbour fees 3381')
  expect(text).not.toContain('"edits"')

  // AND: neither does the record's own read
  expect(await (await request.get(`/api/tables/journals/records/${id}`)).text()).not.toContain(
    '"edits"'
  )
}

/** The budget-desk app with a form for new budgets asking for `columns`. */
const withBudgetForm = (columns: readonly string[]) => ({
  ...SHEET_APP,
  forms: [
    {
      id: 1,
      name: 'new-budget',
      title: 'New budget',
      submitTo: { table: 'budgets' },
      fields: columns.map((column) => ({ kind: 'table-field' as const, column })),
    },
  ],
})

/** APP-PAGES-SHEET-038. */
async function expectFormNamingASheetRefused(
  startServerWithSchema: (app: ReturnType<typeof withBudgetForm>) => Promise<unknown>
) {
  // GIVEN: a form for new budgets asking for the title and the workbook
  // WHEN: it is booted
  // THEN: it is refused before any port is bound, naming the form and the sheet field
  await expect(startServerWithSchema(withBudgetForm(['title', 'workbook']))).rejects.toThrow(
    /new-budget[\s\S]*workbook|workbook[\s\S]*new-budget/
  )

  // AND (control): the same form asking for the title alone boots
  await startServerWithSchema(withBudgetForm(['title']))
}

/** APP-PAGES-SHEET-039. */
async function expectTableCellShowsSheetNames({ page, request }: SheetDesk) {
  // GIVEN: a budget of two sheets, Sheet1 and Notes
  const id = await seedBudget(request, 'budgets', 'Office move')
  const noted = await sendBatch(request, ['budgets', id], 1, [
    { op: 'addSheet', id: 'notes', name: 'Notes' },
    { op: 'setCells', sheet: 'notes', cells: { A1: { value: 'Movers booked 14 Dec' } } },
  ])
  expect(noted.status()).toBe(200)

  // WHEN: Inès opens the list of budgets
  await page.goto('/budgets')

  // THEN: the budget's row shows its title (control) and its sheets' names, one badge each
  const row = page.getByRole('row').filter({ hasText: 'Office move' })
  await expect(row).toBeVisible()
  const cell = row.locator('td[data-field="workbook"]')
  await expect(cell).toHaveCount(1)
  await expect(cell.locator('[data-slot="badge"]')).toHaveText(['Sheet1', 'Notes'])

  // AND: no cell value and no input
  await expect(cell).not.toContainText('Rent')
  await expect(cell).not.toContainText('Movers booked')
  await expect(cell.locator('input, textarea, [contenteditable="true"]')).toHaveCount(0)
}

/** APP-PAGES-SHEET-040. */
async function expectSheetServedOnce({ request }: SheetDesk) {
  // GIVEN: a seeded budget
  const id = await seedBudget(request, 'budgets', 'Kitchen refit')

  // WHEN: the record is read
  const read = await request.get(`/api/tables/budgets/records/${id}`)
  expect(read.status()).toBe(200)
  const text = await read.text()
  const body = JSON.parse(text) as Record<string, unknown> & { fields: Record<string, unknown> }

  // THEN: the document is under fields, once
  expect(body.fields['workbook']).toMatchObject({ version: 1 })
  expect(text.split('Coffee')).toHaveLength(2)

  // AND: the top-level copy keeps the other fields (control) and leaves the sheet out
  expect(body['title']).toBe('Kitchen refit')
  expect(body).not.toHaveProperty('workbook')

  // WHEN: the record's title is updated
  const updated = await request.patch(`/api/tables/budgets/records/${id}`, {
    data: { fields: { title: 'Kitchen refit, phase 2' } },
  })
  expect(updated.status()).toBe(200)
  const answer = await updated.text()

  // THEN: the update's answer carries the new title and the document at most once
  expect(answer).toContain('Kitchen refit, phase 2')
  expect(answer.split('Coffee').length).toBeLessThanOrEqual(2)
}

/** APP-PAGES-SHEET-041. */
async function expectReadOnlyGridHasNoEditing({ page, request, as }: SheetDesk) {
  // GIVEN: a forecast Inès seeded, whose sheet Théo may read but not write
  const id = await seedBudget(request, 'forecasts', 'Spring forecast')
  const posted: string[] = []
  page.on('request', (sent) => {
    if (sent.method() !== 'GET' && sent.url().includes('/api/tables/')) {
      posted.push(`${sent.method()} ${sent.url()}`)
    }
  })

  // WHEN: Théo opens the forecast's page
  await as('member')
  const response = await page.goto(`/forecasts/${id}`)

  // THEN: the page is private to him, never a shared cache's
  expect(response?.headers()['cache-control']).toMatch(/private/)
  expect(response?.headers()['cache-control']).not.toMatch(/public/)

  // AND: he sees the grid and its formula bar, which he cannot edit
  const component = page.locator('[data-component-type="spreadsheet"]')
  await expect(gridCell(page, 'B2')).toHaveText(/^2,?400$/)
  await gridCell(page, 'B2').click()
  const formulaBar = component.getByRole('textbox', { name: 'Formula bar' })
  await expect(formulaBar).toHaveValue('2400')
  await expect(formulaBar).not.toBeEditable()

  // AND: no control to add a sheet
  await expect(component.getByRole('button', { name: 'Add sheet' })).toHaveCount(0)

  // AND: a line tells him he may view the sheet but not change it, and the
  // headers are plain labels, never buttons that would open nothing
  await expect(component).toContainText('You can view this sheet but not change it.')
  const grid = component.getByRole('grid')
  await expect(grid.getByRole('columnheader', { name: 'B', exact: true })).toBeVisible()
  await expect(
    grid.getByRole('columnheader', { name: 'B', exact: true }).getByRole('button')
  ).toHaveCount(0)
  await expect(
    grid.getByRole('rowheader', { name: '2', exact: true }).getByRole('button')
  ).toHaveCount(0)
  await expect(grid.locator('[aria-haspopup]')).toHaveCount(0)

  // WHEN: he selects B2 again and types on it, then presses Enter
  await gridCell(page, 'B2').click()
  await page.keyboard.type('9999')
  await page.keyboard.press('Enter')

  // THEN: nothing is sent, the cell is unchanged, and so is the record
  await expect(gridCell(page, 'B2')).toHaveText(/^2,?400$/)
  expect(posted).toEqual([])
  await as('admin')
  expect(valuesOf(await readDocument(request, 'forecasts', id))['B2']).toBe(2400)
}

/** APP-PAGES-SHEET-042. */
async function expectBoardPrintsSheetNamesByType({ page, request }: SheetDesk) {
  // GIVEN: a planned project whose brief is a JSON value shaped like a sheet's summary
  const created = await request.post('/api/tables/projects/records', {
    data: {
      fields: {
        title: 'Warehouse move',
        stage: 'planned',
        brief: { version: 4, sheets: [{ id: 'decoy', name: 'Decoy', cells: 1 }] },
      },
    },
  })
  expect(created.status()).toBe(201)
  const id = String(((await created.json()) as { id: string | number }).id)

  // AND: its workbook holds a value on Sheet1 and a second sheet named Risks
  const written = await sendBatch(request, ['projects', id], 0, [
    { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 'Forklift hire' } } },
    { op: 'addSheet', id: 'risks', name: 'Risks' },
  ])
  expect(written.status()).toBe(200)

  // WHEN: Inès opens the board of projects
  await page.goto('/projects')
  const board = page.locator('[data-component-type="kanban"]')
  await expect(board.getByRole('heading', { name: 'Warehouse move' })).toBeVisible()

  // THEN: the card's text naming the workbook prints its sheets' names, never the token
  // or a cell value
  await expect(board.getByRole('paragraph')).toHaveText('Sheet1, Risks')
  await expect(board).not.toContainText('$record.workbook')
  await expect(board).not.toContainText('Forklift hire')

  // AND: the footer draws one badge per sheet of the sheet field, and none for the JSON
  // brief, whatever its shape
  await expect(board.locator('[data-footer-format="badge"]')).toHaveText(['Sheet1', 'Risks'])
}

/** The spreadsheet's own controls: the component, its Name box, Formula bar, tabs and lines. */
const controlsOf = (page: Page) => {
  const component = page.locator('[data-component-type="spreadsheet"]')
  return {
    component,
    nameBox: component.getByRole('textbox', { name: 'Name box' }),
    formulaBar: component.getByRole('textbox', { name: 'Formula bar' }),
    tabs: component.getByRole('tablist', { name: 'Sheets' }),
    alert: component.getByRole('alert'),
    status: component.getByRole('status'),
  }
}

/** An element's box; an element the page does not draw has none, and fails here. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('the element is not drawn, so it has no box')
  return box
}

/** APP-PAGES-SHEET-043. */
async function expectControlsFitEveryWidth({ page, request, as }: SheetDesk) {
  // GIVEN: a seeded budget
  const id = await seedBudget(request)
  const { component, nameBox, formulaBar, tabs } = controlsOf(page)

  for (const width of [1280, 768, 375]) {
    // WHEN: Inès opens it at this width and selects B3
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`/budgets/${id}`)
    await gridCell(page, 'B3').click()
    await expect(nameBox).toHaveValue('B3')

    // THEN: the Name box is 96 px wide and the Formula bar takes the rest of its
    // line, both drawn whole inside the window
    const name = await boxOf(nameBox)
    const bar = await boxOf(formulaBar)
    expect(Math.round(name.width)).toBe(96)
    expect(Math.abs(bar.y - name.y)).toBeLessThanOrEqual(1)
    expect(bar.x).toBeGreaterThanOrEqual(name.x + name.width)
    expect(bar.width).toBeGreaterThanOrEqual(width === 375 ? 160 : 400)
    expect(name.x).toBeGreaterThanOrEqual(0)
    expect(bar.x + bar.width).toBeLessThanOrEqual(width)
    await expect(formulaBar).toBeInViewport({ ratio: 1 })
    await expect(formulaBar).toHaveValue('89.9')

    // WHEN: she starts renaming the sheet from its tab
    await tabs.getByRole('tab', { name: 'Sheet1' }).dblclick()

    // THEN: the rename box is 144 px wide and inside the window
    const rename = await boxOf(component.getByRole('textbox', { name: 'Sheet name' }))
    expect(Math.round(rename.width)).toBe(144)
    expect(rename.x + rename.width).toBeLessThanOrEqual(width)
    await page.keyboard.press('Escape')
  }

  // WHEN: on the phone-sized window, she selects A3 and retypes it in the Formula bar
  await gridCell(page, 'A3').click()
  await expect(formulaBar).toHaveValue('Internet')
  const saved = nextStoredBatch(page)
  await formulaBar.click()
  await formulaBar.fill('Fibre internet')
  await page.keyboard.press('Enter')
  await saved

  // THEN: the cell and the record hold the new text
  await expect(gridCell(page, 'A3')).toHaveText('Fibre internet')
  expect(valuesOf(await readDocument(request, 'budgets', id))['A3']).toBe('Fibre internet')

  // WHEN: she opens the menu of column B, whose header is near the window's right edge
  await component
    .getByRole('grid')
    .getByRole('columnheader', { name: 'B', exact: true })
    .click({ button: 'right' })

  // THEN: the whole menu is drawn inside the window
  const menu = page.getByRole('menu', { name: 'Column B' })
  const menuBox = await boxOf(menu)
  expect(menuBox.x).toBeGreaterThanOrEqual(0)
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(375)
  await expect(menu).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')

  // WHEN: the budget gains sheets with long names, and she opens it again on the phone
  const grown = await sendBatch(request, ['budgets', id], 2, [
    { op: 'addSheet', id: 'suppliers', name: 'Suppliers and subcontractors' },
    { op: 'addSheet', id: 'quarterly', name: 'Quarterly forecast for the board' },
    { op: 'addSheet', id: 'archive', name: 'Archive of last year' },
  ])
  expect(grown.status()).toBe(200)
  await page.goto(`/budgets/${id}`)
  await expect(tabs.getByRole('tab')).toHaveCount(4)

  // THEN: each tab is at least 48 px wide, or the tab strip scrolls
  const tabWidths = await tabs
    .getByRole('tab')
    .evaluateAll((all) => all.map((tab) => tab.getBoundingClientRect().width))
  const scrolls = await tabs.evaluate((list) => list.scrollWidth > list.clientWidth)
  expect(tabWidths.every((tabWidth) => tabWidth >= 48) || scrolls).toBe(true)

  // WHEN: Théo, who may read a forecast of three sheets but not change it, opens it on the phone
  const forecast = await seedBudget(request, 'forecasts', 'Phone forecast')
  const forecastSheets = await sendBatch(request, ['forecasts', forecast], 1, [
    { op: 'addSheet', id: 'spring', name: 'Spring' },
    { op: 'addSheet', id: 'summer', name: 'Summer' },
  ])
  expect(forecastSheets.status()).toBe(200)
  await as('member')
  await page.goto(`/forecasts/${forecast}`)

  // THEN: the line saying he may only view it is shown, and the tab strip keeps at least 120 px
  await expect(component.locator('[data-slot="spreadsheet-read-only"]')).toBeVisible()
  expect((await boxOf(tabs)).width).toBeGreaterThanOrEqual(120)
  await as('admin')
  await page.setViewportSize({ width: 1280, height: 720 })
}

/** APP-PAGES-SHEET-044. */
async function expectRenameGivesTheKeyboardBack({ page, request }: SheetDesk) {
  // GIVEN: a seeded budget with a Suppliers sheet and a Notes sheet
  const id = await seedBudget(request)
  const added = await sendBatch(request, ['budgets', id], 1, [
    { op: 'addSheet', id: 'suppliers', name: 'Suppliers' },
    { op: 'addSheet', id: 'notes', name: 'Notes' },
  ])
  expect(added.status()).toBe(200)
  await page.goto(`/budgets/${id}`)
  const { component, tabs, alert } = controlsOf(page)
  const renameBox = component.getByRole('textbox', { name: 'Sheet name' })
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1', 'Suppliers', 'Notes'])

  // WHEN: Inès renames Suppliers to Vendors and presses Enter
  await tabs.getByRole('tab', { name: 'Suppliers' }).dblclick()
  const renamed = nextStoredBatch(page)
  await renameBox.fill('Vendors')
  await page.keyboard.press('Enter')
  await renamed

  // THEN: the keyboard is back on the Vendors tab
  await expect(tabs.getByRole('tab', { name: 'Vendors' })).toBeFocused()

  // WHEN: she presses F2 on it, types another name and presses Escape
  await page.keyboard.press('F2')
  await renameBox.fill('Contractors')
  await page.keyboard.press('Escape')

  // THEN: the name is unchanged and the keyboard is back on the Vendors tab
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1', 'Vendors', 'Notes'])
  await expect(tabs.getByRole('tab', { name: 'Vendors' })).toBeFocused()

  // WHEN: she renames it to the name another sheet has, in capitals
  await page.keyboard.press('F2')
  await renameBox.fill('NOTES')
  await page.keyboard.press('Enter')

  // THEN: the change is refused with its reason, the tab keeps its name, and
  // the keyboard is back on it
  await expect(alert).toContainText('Another sheet already has this name. Choose another name.')
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1', 'Vendors', 'Notes'])
  await expect(tabs.getByRole('tab', { name: 'Vendors' })).toBeFocused()

  // AND: the record holds the one rename that was saved
  const document = await readDocument(request, 'budgets', id)
  expect(document.sheets.map((sheet) => sheet.name)).toEqual(['Sheet1', 'Vendors', 'Notes'])
}

/** APP-PAGES-SHEET-045. */
async function expectSavingIsSaidAndLeavingAsks({ page, request }: SheetDesk) {
  // GIVEN: Inès on a seeded budget, with nothing changed yet
  const id = await seedBudget(request)
  await page.goto(`/budgets/${id}`)
  const { status } = controlsOf(page)
  await expect(gridCell(page, 'A2')).toHaveText('Rent')
  await expect(status).toHaveText('')

  // AND: the operations endpoint answers only once it is released
  const gate = Promise.withResolvers<void>()
  const release = gate.resolve
  await page.route('**/sheets/workbook/operations', async (route) => {
    await gate.promise
    await route.continue()
  })

  // WHEN: she types a deposit into C2 and presses Enter
  await gridCell(page, 'C2').click()
  await page.keyboard.type('Deposit paid')
  await page.keyboard.press('Enter')

  // THEN: a polite status line says the change is being saved
  await expect(status).toHaveText('Saving…')

  // WHEN: she closes the page while the change is being saved, and chooses to stay
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type())
    void dialog.dismiss()
  })
  await page.close({ runBeforeUnload: true })

  // THEN: the browser asked her first, and the page is still open
  await expect.poll(() => dialogs).toEqual(['beforeunload'])
  expect(page.isClosed()).toBe(false)

  // WHEN: the server answers
  const saved = nextStoredBatch(page)
  release()
  await saved

  // THEN: the status line says the change is saved, and the record holds it
  await expect(status).toHaveText('Saved.')
  expect(valuesOf(await readDocument(request, 'budgets', id))['C2']).toBe('Deposit paid')

  // WHEN: she reloads with nothing left to save
  await page.unroute('**/sheets/workbook/operations')
  await page.reload()

  // THEN: the browser does not ask again
  await expect(gridCell(page, 'C2')).toHaveText('Deposit paid')
  expect(dialogs).toEqual(['beforeunload'])
}

/** A column's letters, for the first 702 columns (A to ZZ). */
const lettersOf = (column: number): string =>
  column <= 26
    ? String.fromCharCode(64 + column)
    : `${String.fromCharCode(64 + Math.floor((column - 1) / 26))}${String.fromCharCode(65 + ((column - 1) % 26))}`

/** A stock count of `rows` by `columns` cells, each naming its own place (`R3C7`). */
const stockCountCells = (rows: number, columns: number) =>
  Object.fromEntries(
    Array.from({ length: rows * columns }, (_unused, index) => {
      const row = Math.floor(index / columns) + 1
      const column = (index % columns) + 1
      return [`${lettersOf(column)}${row}`, { value: `R${row}C${column}` }]
    })
  )

/** APP-PAGES-SHEET-046. */
async function expectFirstPaintHoldsTheGridBox({ page, request }: SheetDesk, browser: Browser) {
  // GIVEN: a stock count of 60 rows and 30 columns (the sheet grown past Z),
  // every cell naming its place
  const id = await createRecord(request, 'budgets', 'Stock count')
  const counted = await sendBatch(request, ['budgets', id], 0, [
    { op: 'insertColumns', sheet: 'sheet1', at: 'AA', count: 4 },
    { op: 'setCells', sheet: 'sheet1', cells: stockCountCells(60, 30) },
  ])
  expect(counted.status()).toBe(200)

  // AND: the boxes the editor takes once it is mounted
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`/budgets/${id}`)
  const { component } = controlsOf(page)
  await expect(gridCell(page, 'A1')).toHaveText('R1C1')
  const mounted = await boxOf(component)
  const grid = await boxOf(component.getByRole('grid'))

  // WHEN: a reader without JavaScript opens the same page, signed in as Inès
  const plain = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1280, height: 800 },
  })
  await plain.addCookies(await page.context().cookies())
  const reader = await plain.newPage()
  await reader.goto(new URL(`/budgets/${id}`, page.url()).toString())
  const served = reader.locator('[data-component-type="spreadsheet"]')
  const table = served.locator('table[data-slot="spreadsheet-table"]')

  // THEN: the server's table holds the first 30 rows and 26 columns, and says so
  await expect(table.locator('thead th[scope="col"]')).toHaveCount(26)
  await expect(table.locator('thead th[scope="col"]').last()).toHaveText('Z')
  await expect(table.locator('tbody tr')).toHaveCount(30)
  await expect(table).toContainText('R30C26')
  await expect(table).not.toContainText('R31C1')
  await expect(table).not.toContainText('R1C27')
  await expect(served).toContainText('Only the first 30 rows and 26 columns are shown.')

  // AND: it scrolls inside a box the size and place of the grid, in a component
  // the size of the mounted editor, so nothing moves when the editor mounts
  const scroller = await boxOf(served.locator('[data-slot="spreadsheet-table-scroll"]'))
  expect(Math.abs(scroller.height - grid.height)).toBeLessThanOrEqual(2)
  expect(Math.abs(scroller.y - grid.y)).toBeLessThanOrEqual(2)
  expect((await boxOf(table)).height).toBeGreaterThan(scroller.height)
  const first = await boxOf(served)
  expect(Math.abs(first.height - mounted.height)).toBeLessThanOrEqual(2)
  await plain.close()
  await page.setViewportSize({ width: 1280, height: 720 })
}

/** A refusal of a batch, as the server's validation envelope carries it. */
const refusedWith = (code: string) => ({
  status: 400,
  contentType: 'application/json',
  body: JSON.stringify({
    success: false,
    message: 'Validation failed',
    code: 'VALIDATION_ERROR',
    errors: [{ path: 'operations', code, message: `refused with ${code}` }],
  }),
})

/** APP-PAGES-SHEET-047. */
async function expectRefusalsSayWhatToDo({ page, request }: SheetDesk) {
  // GIVEN: Inès on a seeded budget, whose next batch the server refuses as reaching too many cells
  const id = await seedBudget(request)
  await page.goto(`/budgets/${id}`)
  const { component, tabs, alert } = controlsOf(page)
  await expect(gridCell(page, 'A2')).toHaveText('Rent')
  await page.route('**/sheets/workbook/operations', (route) =>
    route.fulfill(refusedWith('sheet-max-work'))
  )

  // WHEN: she types into C2 and presses Enter
  await gridCell(page, 'C2').click()
  await page.keyboard.type('Deposit')
  await page.keyboard.press('Enter')

  // THEN: the alert says the change was not saved, why, and what to do instead,
  // and the cell is back as the server holds it
  await expect(alert).toHaveText(
    'This change was not saved. It moves or clears too many cells at once. Work on a smaller range.'
  )
  await expect(gridCell(page, 'C2')).toHaveText('')

  // WHEN: she selects another cell
  await gridCell(page, 'A3').click()

  // THEN: the alert is cleared
  await expect(alert).toHaveText('')

  // WHEN: the server refuses her next change with a code naming a fault of the editor itself
  await page.unroute('**/sheets/workbook/operations')
  await page.route('**/sheets/workbook/operations', (route) =>
    route.fulfill(refusedWith('sheet-id-taken'))
  )
  await gridCell(page, 'C3').click()
  await page.keyboard.type('Deposit')
  await page.keyboard.press('Enter')

  // THEN: she is told the change could not be saved and what to try, never the fault
  await expect(alert).toHaveText(
    'This change could not be saved. Try it again, or reload the page.'
  )
  await page.unroute('**/sheets/workbook/operations')

  // GIVEN: the budget now holds a formula in C5
  const withFormula = await sendBatch(request, ['budgets', id], 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { C5: { formula: '=B2+B4' } } },
  ])
  expect(withFormula.status()).toBe(200)
  await page.reload()
  await expect(gridCell(page, 'A3')).toHaveText('Internet')
  const posted: string[] = []
  page.on('request', (sent) => {
    if (sent.method() === 'POST' && sent.url().includes('/operations')) posted.push(sent.url())
  })

  // WHEN: she opens row 3's menu
  await component
    .getByRole('grid')
    .getByRole('rowheader', { name: '3', exact: true })
    .click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Row 3' })

  // THEN: its items are offered disabled, the menu says why, and Delete row is
  // marked as the destructive one
  for (const name of ['Insert 1 row above', 'Insert 1 row below', 'Delete row']) {
    await expect(menu.getByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true')
  }
  await expect(menu).toContainText(
    'Rows and columns cannot be inserted or deleted while this document holds a formula.'
  )
  await expect(menu.getByRole('menuitem', { name: 'Delete row' })).toHaveAttribute(
    'data-variant',
    'destructive'
  )

  // WHEN: she goes to Delete row and presses Enter, then closes the menu
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')

  // THEN: nothing is sent and row 3 is still there
  await expect(menu).toHaveCount(0)
  await expect(gridCell(page, 'A3')).toHaveText('Internet')

  // WHEN: she tries to rename the sheet from its tab
  await tabs.getByRole('tab', { name: 'Sheet1' }).dblclick()

  // THEN: no rename box opens, and the alert says why and how to lift it
  await expect(component.getByRole('textbox', { name: 'Sheet name' })).toHaveCount(0)
  await expect(alert).toHaveText(
    'While this document holds a formula, rows, columns and cells cannot be inserted, deleted or moved, and sheets cannot be renamed or deleted. Clear every formula to lift this.'
  )
  expect(posted).toEqual([])
}

/** APP-PAGES-SHEET-048. */
async function expectTextKeepsItsDirection({ page, request }: SheetDesk) {
  // GIVEN: a budget kept in three scripts: a Hebrew label, an Arabic note holding
  // a figure, an amount, and a sheet named in Hebrew
  const id = await createRecord(request, 'budgets', 'Tel Aviv office')
  const written = await sendBatch(request, ['budgets', id], 0, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: {
        A1: { value: 'שכר דירה' },
        A2: { value: 'إيجار 2400 شهرياً' },
        B1: { value: 2400 },
        B2: { value: 'Rent' },
      },
    },
    { op: 'addSheet', id: 'plan', name: 'תקציב 2027' },
  ])
  expect(written.status()).toBe(200)

  // WHEN: Inès opens it
  await page.goto(`/budgets/${id}`)
  const { component, formulaBar, tabs } = controlsOf(page)

  // THEN: each cell's text takes its own direction
  await expect(gridCell(page, 'A1').locator('[dir="auto"]')).toHaveText('שכר דירה')
  await expect(gridCell(page, 'A2').locator('[dir="auto"]')).toHaveText('إيجار 2400 شهرياً')

  // AND: the amount is right-aligned in figures of one width, and the text is not
  await expect(gridCell(page, 'B1')).toHaveCSS('text-align', 'right')
  await expect(gridCell(page, 'B1')).toHaveCSS('font-variant-numeric', 'tabular-nums')
  await expect(gridCell(page, 'B2')).not.toHaveCSS('text-align', 'right')

  // AND: the tab named in Hebrew takes its own direction
  await expect(tabs.getByRole('tab', { name: 'תקציב 2027' })).toHaveAttribute('dir', 'auto')

  // WHEN: she selects the Arabic note
  await gridCell(page, 'A2').click()

  // THEN: the Formula bar shows it in its own direction
  await expect(formulaBar).toHaveValue('إيجار 2400 شهرياً')
  await expect(formulaBar).toHaveAttribute('dir', 'auto')

  // WHEN: she opens the cell to edit it
  await page.keyboard.press('Enter')

  // THEN: the cell's editor takes the text's direction too
  await expect(component.getByRole('textbox', { name: 'Cell A2' })).toHaveAttribute('dir', 'auto')
  await page.keyboard.press('Escape')

  // AND: the table the server drew before the editor mounted does the same
  const served = await (await request.get(`/budgets/${id}`)).text()
  expect(served).toMatch(/<td[^>]*\bdir="auto"[^>]*>إيجار 2400 شهرياً<\/td>/)
}

const frenchPageFor = (table: string) => ({
  ...pageFor(table),
  meta: { lang: 'fr-FR', title: 'Bureau des budgets', description: `Une feuille ${table}` },
})

/** The budget desk again, in French: the same tables and people, its pages in French. */
const FRENCH_SHEET_APP = {
  ...SHEET_APP,
  name: 'budget-desk-fr',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
  },
  pages: [frenchPageFor('budgets'), frenchPageFor('ledgers'), frenchPageFor('forecasts')],
} as const

interface FrenchDeskFixtures extends PeopleFixtures {
  readonly request: APIRequestContext
  readonly startServerWithSchema: (
    app: typeof FRENCH_SHEET_APP,
    options: typeof BOOT_ENV & { readonly freshDatabase?: boolean }
  ) => Promise<unknown>
}

/**
 * Boots the budget desk in French, enrols both people, and ends signed in as
 * Inès. `freshDatabase` when it reboots a regression that already enrolled them.
 */
async function openFrenchSheetDesk(
  fixtures: FrenchDeskFixtures,
  freshDatabase = false
): Promise<SheetDesk> {
  await fixtures.startServerWithSchema(FRENCH_SHEET_APP, {
    ...BOOT_ENV,
    ...(freshDatabase ? { freshDatabase: true } : {}),
  })
  const as = await enrolPeople(fixtures)
  return { page: fixtures.page, request: fixtures.request, as }
}

/** APP-PAGES-SHEET-049. */
async function expectFrenchPageSpeaksFrench({ page, request, as }: SheetDesk) {
  // GIVEN: a budget, a forecast and a ledger, on the French desk
  const budget = await seedBudget(request, 'budgets', 'Bureaux T4')
  const forecast = await seedBudget(request, 'forecasts', 'Prévisions 2027')
  const ledger = await seedBudget(request, 'ledgers', 'Paie novembre')

  // WHEN: Inès types a deposit into C2 and presses Enter
  await page.goto(`/budgets/${budget}`)
  const { component, alert, status } = controlsOf(page)
  await expect(gridCell(page, 'A2')).toHaveText('Rent')
  await gridCell(page, 'C2').click()
  const saved = nextStoredBatch(page)
  await page.keyboard.type('Caution versée')
  await page.keyboard.press('Enter')
  await saved

  // THEN: the status line says it is saved, in French
  await expect(status).toHaveText('Enregistré.')

  // WHEN: the server refuses her next change as reaching too many cells
  await page.route('**/sheets/workbook/operations', (route) =>
    route.fulfill(refusedWith('sheet-max-work'))
  )
  await gridCell(page, 'C3').click()
  await page.keyboard.type('Caution')
  await page.keyboard.press('Enter')

  // THEN: the alert says so, and what to do, in French
  await expect(alert).toHaveText(
    'Cette modification n’a pas été enregistrée. Elle déplace ou efface trop de cellules à la fois. Travaillez sur une plage plus petite.'
  )
  await page.unroute('**/sheets/workbook/operations')

  // WHEN: Théo opens the forecast he may read but not change
  await as('member')
  await page.goto(`/forecasts/${forecast}`)

  // THEN: a line tells him so, in French
  await expect(gridCell(page, 'A2')).toHaveText('Rent')
  await expect(component).toContainText(
    'Vous pouvez consulter cette feuille, mais pas la modifier.'
  )

  // WHEN: he opens the ledger whose sheet he may not read
  await page.goto(`/ledgers/${ledger}`)

  // THEN: the component says it is not available to him and whom to ask, in French
  await expect(component).toContainText('Cette feuille ne vous est pas accessible.')
  await expect(component).toContainText(
    'Si vous en avez besoin, demandez l’accès à l’administrateur de l’application.'
  )
  await expect(component).not.toContainText('This sheet')
  await as('admin')
}

test.describe('US-PAGES-DATA-COMPONENTS-SHEET: a sheet field edited by a spreadsheet component', () => {
  test(
    'APP-PAGES-SHEET-001: a spreadsheet component whose field is not a sheet field of its table, or whose table is not declared, is refused at boot naming the field or the table, and the same page bound to a sheet field boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the budget page bound to `title`, a text field, and then to a
      // table the app does not declare
      // WHEN: each is booted
      // THEN: both are refused before any port is bound, naming what is wrong
      await expectSheetBindingRefused(startServerWithSchema)

      // AND (control): the same page bound to the sheet field boots
      await startServerWithSchema(SHEET_APP)
    }
  )

  test(
    "APP-PAGES-SHEET-002: a new record's sheet field reads back as a document of one empty sheet named Sheet1, of 1000 rows and 26 columns, at version 0",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Inès creates a budget, saying nothing of its sheet
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: she reads the record
      // THEN: the field holds one empty sheet at version 0
      await expectNewDocumentIsOneEmptySheet(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-003: a batch writing values into two sheets, one of them added by the batch, is stored whole at version 1, and the record reads back each value with its type',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a new budget
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: one batch writes the first sheet, adds a Payroll sheet and writes it
      // THEN: the answer gives version 1, not rebased, and the cells it reached
      await expectBatchStoredAcrossTwoSheets(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-004: a value written through the API is stored as a value even when its text begins with =, and only a cell the batch marks as a formula holds a formula',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a new budget
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a batch writes the text "=1+1" as a value into A1, and the
      // formula =1+1 into A2
      // THEN: A1 is the text, with no formula; A2 holds the formula
      await expectApiValueIsNeverAFormula(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-005: the records API refuses a sheet field value on create and on update, naming the field, and the document stays as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a seeded budget, and a whole document an API client wants to write
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the client creates a record carrying the document
      // THEN: the create is refused, naming the field, and no record is added
      await expectRecordsApiRefusesTheDocument(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-006: rows inserted, deleted and moved carry their cells with them',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose rows are Item, Rent, Internet, Coffee
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: one batch inserts a row above row 3, deletes row 2, then moves
      // row 4 (Coffee) above row 2
      // THEN: the rows read Item, Coffee, (empty), Internet, each with its amount,
      // Rent is gone and the sheet has its 1000 rows again
      await expectRowsCarryTheirCells(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-007: columns inserted, deleted and moved carry their cells with them',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose columns are Item (A) and Amount (B)
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: one batch inserts a column left of B, deletes column A, then
      // moves column B (Amount, after the two shifts) left of A
      // THEN: the Amount column is first, the Item column is gone, and the
      // sheet has its 26 columns again
      await expectColumnsCarryTheirCells(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-008: cells inserted with a shift down, cells deleted with a shift left and a range moved carry the other cells as the shift says',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a seeded budget
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: one batch inserts a cell at B2 shifting down, deletes A3 shifting
      // left, and moves A1:A2 to D1
      // THEN: the amounts moved one row down in B, the old B3 moved left into
      // A3, and Item and Rent are in D1 and D2
      await expectCellsShiftAsTold(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-009: a sheet renamed and a sheet deleted leave the other sheets' cells in place, and deleting the last sheet of a document is refused, leaving it as it was",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a seeded budget with a Notes sheet
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the first sheet is renamed Costs, then the Notes sheet is deleted
      // THEN: one sheet is left, named Costs, its cells in place
      await expectSheetsRenamedAndDeleted(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-010: a formula cell stores the value computed when the batch is saved, and a later batch changing a cell it reads recomputes it and every formula that reads it, the answer carrying each',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose amounts are 2400, 89.9 and 120
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: B5 is given =SUM(B2:B4), C1 doubles it, then the coffee line changes
      // THEN: the answers and the record carry each value computed at save, the dependents recomputed
      await expectFormulaComputedAtSave(desk)
    }
  )

  test.fixme(
    'APP-PAGES-SHEET-011: a row inserted above a cell a formula reads rewrites the formula to read that cell where it moved, and deleting the row it reads turns the reference into #REF!',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget where C1 reads the coffee amount, =B4
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a row is inserted above row 3, then the coffee row is deleted
      // THEN: C1 reads B5 and shows 120, then reads #REF! and shows it
      await expectInsertedRowRewritesReferences(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-012: a content batch made on an older version whose cells nobody changed since is rebased on the newer version, answered as rebased, and both edits are kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget at version 1, and a first edit of the rent to 2500
      // that takes it to version 2
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a second edit, made on version 1, changes the internet line only
      // THEN: it is stored on top, answered as rebased at version 3, and both
      // edits are in the document
      await expectUntouchedBatchIsRebased(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-013: a content batch made on an older version that touches a cell changed since is refused with 409 and the current version, and nothing of it is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose rent was changed to 2500 on version 1
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: another edit made on version 1 sets the rent to 2600 and a note in C2
      // THEN: it is refused with the current version
      await expectTouchedCellBatchConflicts(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-014: a structural batch made on an older version is refused with 409 and the current version, even when no cell it moves has changed, and nothing of it is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget where a note was written in D9 on version 1
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a batch made on version 1 inserts two rows above row 20, where nothing changed
      // THEN: it is refused at once with the current version, and the sheet keeps its size
      await expectStructuralBatchConflicts(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-015: two batches sent at the same moment from the same version, as by two people editing different cells, are both stored: one is answered as rebased, the version moves by two, and no edit is lost',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget at version 1
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: two batches made on version 1 are sent together, one marking the
      // rent paid, the other the internet pending
      // THEN: both are stored, one of them on top of the other
      await expectConcurrentBatchesBothKept(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-016: a batch that would take the document over its field's maxCells is refused whole with sheet-max-cells, and nothing of it is stored",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a draft whose field allows 12 cells, holding 12 (control: they fit)
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a batch writes two more cells, B1 and A13
      // THEN: it is refused whole, naming the ceiling
      await expectMaxCellsRefusesTheBatch(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-017: a batch that would make the stored document heavier than its field's maxBytes is refused whole with sheet-max-bytes, and nothing of it is stored",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a draft whose field allows 2048 bytes, holding one note of about 700 characters
      // (control: it fits)
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a batch adds three more notes of about 700 characters each,
      // four cells in all, well under the 12-cell ceiling
      // THEN: it is refused whole, naming the ceiling, and the draft keeps its one note
      await expectMaxBytesRefusesTheBatch(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-018: a batch of more than 5000 operations and a batch that would make the document hold more than 200 sheets are refused whole, each naming its ceiling',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a new budget
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a batch of 5001 operations is sent
      // THEN: it is refused, naming the operations ceiling
      await expectBatchCeilingsRefuse(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-019: a list of records shows a sheet field as its summary, the version, the cell counts and the sheet names, and never a cell's value",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget of two sheets holding a value no other text carries
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the budgets are listed
      // THEN: the field is its summary
      await expectListShowsTheSummary(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-020: each batch writes one history entry holding its operations and the versions before and after, never the whole document',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget seeded with a rent line no later batch touches
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a second batch adds an insurance line
      // THEN: the history holds the creation and one entry per batch
      await expectHistoryHoldsTheBatch(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-021: a reader who may not read the sheet field gets the record without it, no summary in the list, 404 from the operations endpoint, and no cell value in any answer or on the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a ledger whose sheet only the admin may read, holding a salary
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Théo reads the record and the list
      // THEN: he gets the record and the list without the field
      await expectUnreadableFieldStaysHidden(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-022: a reader who may read the sheet field but not write it gets 404 from the operations endpoint, and nothing of the batch is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a forecast whose sheet the member may read but only the admin may write
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he sends a batch raising the rent
      // THEN: the endpoint answers 404 and nothing is stored
      await expectUnwritableFieldRefusesBatches(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-023: operations on a record that does not exist, on a field that is not a sheet field and on a field the table does not declare are answered 404 alike, and a visitor who is not signed in gets 401',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a seeded budget and a batch that its own field would take
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the batch is sent to a missing record, to the text field and to
      // a field the table does not have
      // THEN: each answers 404, with the same body
      await expectWrongTargetsAnswerAlike(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-024: cell text is drawn as text, never as markup: a cell holding an image tag shows the tag's characters, and no element or script from it reaches the page",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget whose cells hold an image tag with a handler and a bold tag
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès opens the budget's page
      // THEN: each cell shows its characters as they were written
      await expectCellTextIsNeverMarkup(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-025: the page shows the record's sheet as a grid with its sheet tabs, its column and row headers and each value in its cell, and a tab shows its own sheet",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a seeded budget with a Notes sheet
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès opens the budget's page
      // THEN: the first sheet is drawn as a grid with its headers and cells
      await expectGridShowsTheSheets(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-026: typing into a selected cell and pressing Enter saves the value to the record, the formula bar shows the selected cell's content, and the value is there after a reload",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Inès on a seeded budget's page
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: she selects C2, types a note and presses Enter
      // THEN: the cell shows the note, the cell below is selected, and the record holds it
      await expectTypedValueIsSaved(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-027: typing text beginning with = into a cell saves a formula, shown as typed until the server answers with its value, and typing into a cell it reads redraws it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Inès on a budget whose rent is 2400 and coffee 120
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: she types =B2+B4 into C5, then 200 over the coffee amount
      // THEN: C5 shows the formula until the answer, then 2520, then 2600
      await expectTypedFormulaIsComputed(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-028: inserting a row above from a row header's menu and deleting a column from a column header's menu move the cells on the page and in the record",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Inès on a seeded budget's page
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: she inserts a row above row 3 from its header's menu
      // THEN: Internet moved down to row 4 and row 3 is empty
      await expectHeaderMenusMoveCells(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-029: adding a sheet with the Add sheet button and renaming it from its tab saves both to the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Inès on a seeded budget's page
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: she adds a sheet
      // THEN: a Sheet2 tab is there
      await expectSheetAddedAndRenamed(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-030: a batch whose operations that move or clear cells would reach more than 500000 cells is refused whole with sheet-max-work before any operation applies, and a batch at the ceiling is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget holding a year's ledger of 10,000 cells
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: 50 line moves are sent, then 51, then 5,000 clears of an empty column
      // THEN: the first is stored, the other two refused with sheet-max-work and not stored
      await expectWorkCeilingRefusesBeforeWork(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-031: a batch writing more cells than the field's maxCells, a cell written twice counting twice, is refused whole with sheet-max-cells, even when the document would hold fewer after it",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a draft allowing 12 cells, holding 12 shelf labels
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a batch relabels seven shelves twice, 14 cells written
      // THEN: it is refused with sheet-max-cells and nothing is stored
      await expectWrittenCellsBoundedBeforeWork(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-032: an operation that would push a cell holding something past the last row or column a sheet may have is refused whole, naming the cell, while empty rows and columns pushed past the edge still go',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget grown to the last row and column, holding a closing balance and a total there
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: cells, a row and a column are inserted before them
      // THEN: each batch is refused naming the cell, and the document reads back as it was
      await expectNothingPushedOffTheGrid(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-033: a stored document that does not read as a document fails closed: the record reads the field as null, a batch answers 500 and stores nothing, and the page says the sheet could not be opened and whom to ask',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: a seeded budget whose stored document was broken outside the engine
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the record is read, batches are sent and the page is opened
      // THEN: the field is null, each batch answers 500, and the page draws no grid
      await expectUnreadableDocumentFailsClosed(desk, executeQuery)
    }
  )

  test(
    'APP-PAGES-SHEET-034: a list shows the summary recorded at the last batch, read without reading the document, and a record never written lists as the empty document',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: a budget never written and a seeded budget whose document was then broken
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the budgets are listed
      // THEN: each lists the summary of its last batch, the unwritten one the empty document's
      await expectListReadsTheRecordedSummary(desk, executeQuery)
    }
  )

  test(
    'APP-PAGES-SHEET-035: a history entry other than a batch, of a creation, an update that leaves the sheet alone, a deletion or a restoration, holds no sheet field, cell or document, and once the record is deleted for good every entry stays and holds no value',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: a budget whose sheet holds an escrow line
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: its title is renamed, then it is deleted, restored and deleted for good
      // THEN: no entry other than a batch's holds the sheet, and after the
      // permanent deletion every entry stays without any value
      await expectHistoryOutsideBatchesHoldsNoSheet(desk, executeQuery)
    }
  )

  test(
    'APP-PAGES-SHEET-036: sheets whose ids are names every object inherits, such as __proto__, constructor, toString and hasOwnProperty, are written, rebased and read back like any other',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: four such sheets are added and written by three batches, the last made on an older version
      // THEN: every batch is stored, the last rebased, and each sheet holds its cells
      await expectInheritedNamesAreSheetIds(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-037: an automation's trigger payload carries a sheet field as its summary, and neither it, the account export nor the record's read carries the server's log of recent edits",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a journal written by two batches, each starting the journal automation
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the runs and the account export are read
      // THEN: the payloads carry the summary, and nothing carries the edits log
      await expectEditsLogNeverLeaves(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-038: a form naming a sheet field is refused at boot, naming the form and the field, and the same form without it boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a form for new budgets asking for the title and the workbook
      // WHEN: it is booted
      // THEN: it is refused naming both, and the form without the workbook boots
      await expectFormNamingASheetRefused(startServerWithSchema)
    }
  )

  test(
    "APP-PAGES-SHEET-039: a data table shows a sheet field as its sheets' names, one badge each, never a cell value or an input",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget of two sheets, Sheet1 and Notes
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès opens the list of budgets
      // THEN: the workbook cell shows a Sheet1 badge and a Notes badge, and no cell value
      await expectTableCellShowsSheetNames(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-040: a record's read and its update's answer carry its sheet document once, under fields, and the top-level copy of the record's fields leaves the sheet out",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a seeded budget
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the record is read, then its title updated
      // THEN: the read and the update's answer carry the document once, never at the top level
      await expectSheetServedOnce(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-041: a reader who may read the sheet but not write it sees the grid on a page private to her, with a formula bar she cannot edit, no Add sheet button, a line saying she may view it but not change it, headers that are not buttons, and typing that sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a forecast Inès seeded, whose sheet Théo may read but not write
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Théo opens it and types on a cell
      // THEN: nothing is editable and nothing is sent
      await expectReadOnlyGridHasNoEditing(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-042: a kanban card prints a sheet field it names as its sheets' names and draws them as badges, decided by the field's type: a JSON field shaped like a sheet's summary draws no badge",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a planned project of two sheets, whose JSON brief looks like a sheet's summary
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès opens the board of projects
      // THEN: the card prints "Sheet1, Risks" and draws two badges, none for the brief
      await expectBoardPrintsSheetNamesByType(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-043: the Name box, the Formula bar and the rename box are drawn whole and at their size at 1280, 768 and 375 pixels wide, where a writer edits a cell through the Formula bar and a header menu stays inside the window',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a seeded budget
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès opens it at three widths, edits a cell on the narrowest and opens a menu
      // THEN: every control is drawn whole, at its size, inside the window
      await expectControlsFitEveryWidth(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-044: after renaming a sheet, whether the name is saved, the rename is cancelled with Escape or the name is refused, the keyboard is back on that sheet's tab",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget with a Suppliers sheet and a Notes sheet
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès renames Suppliers, cancels a rename, then tries a name already taken
      // THEN: each time the Vendors tab has the keyboard
      await expectRenameGivesTheKeyboardBack(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-045: a status line says Saving… while a change is being saved and Saved. once it is, and closing the page while a change is being saved asks first',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a seeded budget whose operations endpoint answers late
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès saves a cell and closes the page before the answer
      // THEN: the line says Saving…, the browser asks before leaving, then the line says Saved.
      await expectSavingIsSaidAndLeavingAsks(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-046: before the editor mounts, the server draws at most the first 30 rows and 26 columns in a scrolling box the size of the grid, says so, and the component keeps its size when the editor mounts',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a stock count of 60 rows and 30 columns
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: it is opened with JavaScript, then without
      // THEN: the server's table is 30 by 26 cells, in a box the size of the grid
      await expectFirstPaintHoldsTheGridBox(desk, browser)
    }
  )

  test(
    'APP-PAGES-SHEET-047: a refused change says why and what to do and clears when another cell is selected, a fault of the editor itself reads as a change that could not be saved, and while the document holds a formula the row and column menus offer their items disabled and say why',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a seeded budget whose batches the server refuses, then a formula in it
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès's changes are refused, and she opens a row's menu and a tab's rename
      // THEN: each refusal says what to do, and the formula lock is shown before it is met
      await expectRefusalsSayWhatToDo(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-048: text in a cell, its editor, the Formula bar, a tab and the server-drawn table takes its own direction, and a number is right-aligned in figures of one width',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a budget in Hebrew, Arabic and figures
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès opens it and edits the Arabic note
      // THEN: every piece of text has dir="auto", and the amount is right-aligned
      await expectTextKeepsItsDirection(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-049: on a French page, the save status, a refusal, the reader's line and the sentence for a sheet the reader may not read are in French",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the budget desk with its pages in French
      const desk = await openFrenchSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Inès saves and is refused a change, and Théo opens a forecast and a ledger
      // THEN: every sentence the spreadsheet says is in French
      await expectFrenchPageSpeaksFrench(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-REGRESSION: a developer's budget sheet is written, moved, merged against a concurrent edit, bounded, listed and shown, and kept from the people who may not read or write it",
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      await test.step('APP-PAGES-SHEET-001: a component bound to a field that is not a sheet, or to an undeclared table, is refused at boot', async () => {
        await expectSheetBindingRefused(startServerWithSchema)
      })

      // One boot serves every other step: each step works on records it creates.
      const desk = await openSheetDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })

      await test.step("APP-PAGES-SHEET-002: a new record's sheet field reads back as one empty sheet at version 0", async () => {
        await expectNewDocumentIsOneEmptySheet(desk)
      })

      await test.step('APP-PAGES-SHEET-003: a batch across two sheets is stored whole, each value with its type', async () => {
        await expectBatchStoredAcrossTwoSheets(desk)
      })

      await test.step('APP-PAGES-SHEET-004: a value beginning with = stays a value', async () => {
        await expectApiValueIsNeverAFormula(desk)
      })

      await test.step('APP-PAGES-SHEET-005: the records API refuses a sheet value on create and update', async () => {
        await expectRecordsApiRefusesTheDocument(desk)
      })

      await test.step('APP-PAGES-SHEET-006: rows inserted, deleted and moved carry their cells', async () => {
        await expectRowsCarryTheirCells(desk)
      })

      await test.step('APP-PAGES-SHEET-007: columns inserted, deleted and moved carry their cells', async () => {
        await expectColumnsCarryTheirCells(desk)
      })

      await test.step('APP-PAGES-SHEET-008: cells inserted, deleted and moved shift the others as told', async () => {
        await expectCellsShiftAsTold(desk)
      })

      await test.step('APP-PAGES-SHEET-009: sheets renamed and deleted, the last one kept', async () => {
        await expectSheetsRenamedAndDeleted(desk)
      })

      await test.step('APP-PAGES-SHEET-010: a formula is computed at save, and so is every formula reading a changed cell', async () => {
        await expectFormulaComputedAtSave(desk)
      })

      await test.step('APP-PAGES-SHEET-012: a content batch on an older version is rebased', async () => {
        await expectUntouchedBatchIsRebased(desk)
      })

      await test.step('APP-PAGES-SHEET-013: a batch touching a changed cell is refused with 409', async () => {
        await expectTouchedCellBatchConflicts(desk)
      })

      await test.step('APP-PAGES-SHEET-014: a structural batch on an older version is refused with 409', async () => {
        await expectStructuralBatchConflicts(desk)
      })

      await test.step('APP-PAGES-SHEET-015: two batches sent at once are both kept', async () => {
        await expectConcurrentBatchesBothKept(desk)
      })

      await test.step('APP-PAGES-SHEET-016: maxCells refuses the batch whole', async () => {
        await expectMaxCellsRefusesTheBatch(desk)
      })

      await test.step('APP-PAGES-SHEET-017: maxBytes refuses the batch whole', async () => {
        await expectMaxBytesRefusesTheBatch(desk)
      })

      await test.step('APP-PAGES-SHEET-018: the operations and sheets ceilings refuse the batch whole', async () => {
        await expectBatchCeilingsRefuse(desk)
      })

      await test.step('APP-PAGES-SHEET-019: a list shows the summary, never a cell', async () => {
        await expectListShowsTheSummary(desk)
      })

      await test.step('APP-PAGES-SHEET-020: history holds each batch, never the document', async () => {
        await expectHistoryHoldsTheBatch(desk)
      })

      await test.step('APP-PAGES-SHEET-021: a reader of the record who may not read the field sees none of it', async () => {
        await expectUnreadableFieldStaysHidden(desk)
      })

      await test.step('APP-PAGES-SHEET-022: a reader who may not write the field gets 404', async () => {
        await expectUnwritableFieldRefusesBatches(desk)
      })

      await test.step('APP-PAGES-SHEET-023: wrong targets answer 404 alike, a visitor 401', async () => {
        await expectWrongTargetsAnswerAlike(desk)
      })

      await test.step('APP-PAGES-SHEET-024: cell text is drawn as text', async () => {
        await expectCellTextIsNeverMarkup(desk)
      })

      await test.step('APP-PAGES-SHEET-030: the work ceiling refuses a batch before any of it applies', async () => {
        await expectWorkCeilingRefusesBeforeWork(desk)
      })

      await test.step('APP-PAGES-SHEET-031: a batch writing more cells than maxCells is refused', async () => {
        await expectWrittenCellsBoundedBeforeWork(desk)
      })

      await test.step('APP-PAGES-SHEET-032: nothing is pushed off the grid', async () => {
        await expectNothingPushedOffTheGrid(desk)
      })

      await test.step('APP-PAGES-SHEET-035: history other than a batch holds no sheet', async () => {
        await expectHistoryOutsideBatchesHoldsNoSheet(desk, executeQuery)
      })

      await test.step('APP-PAGES-SHEET-036: inherited names are sheet ids like any other', async () => {
        await expectInheritedNamesAreSheetIds(desk)
      })

      await test.step("APP-PAGES-SHEET-037: the server's log of edits never leaves it", async () => {
        await expectEditsLogNeverLeaves(desk)
      })

      await test.step("APP-PAGES-SHEET-039: a data table shows a sheet as its sheets' names", async () => {
        await expectTableCellShowsSheetNames(desk)
      })

      await test.step('APP-PAGES-SHEET-040: a record read serves the document once', async () => {
        await expectSheetServedOnce(desk)
      })

      await test.step("APP-PAGES-SHEET-042: a board prints a sheet field as its sheets' names, by its type", async () => {
        await expectBoardPrintsSheetNamesByType(desk)
      })

      await test.step("APP-PAGES-SHEET-025: the page shows the record's sheet as a grid with its tabs", async () => {
        await expectGridShowsTheSheets(desk)
      })

      await test.step('APP-PAGES-SHEET-026: a value typed into a cell is saved and survives a reload', async () => {
        await expectTypedValueIsSaved(desk)
      })

      await test.step('APP-PAGES-SHEET-027: a typed formula shows as typed until the server answers with its value', async () => {
        await expectTypedFormulaIsComputed(desk)
      })

      await test.step("APP-PAGES-SHEET-028: a header's menu inserts a row and deletes a column", async () => {
        await expectHeaderMenusMoveCells(desk)
      })

      await test.step('APP-PAGES-SHEET-029: a sheet is added and renamed from its tab', async () => {
        await expectSheetAddedAndRenamed(desk)
      })

      await test.step('APP-PAGES-SHEET-043: the boxes and menus fit at 1280, 768 and 375 pixels', async () => {
        await expectControlsFitEveryWidth(desk)
      })

      await test.step('APP-PAGES-SHEET-045: saving is said, and leaving during a save asks first', async () => {
        await expectSavingIsSaidAndLeavingAsks(desk)
      })

      await test.step('APP-PAGES-SHEET-044: a rename gives the keyboard back to its tab', async () => {
        await expectRenameGivesTheKeyboardBack(desk)
      })

      await test.step('APP-PAGES-SHEET-047: refusals say what to do, and the formula lock is shown', async () => {
        await expectRefusalsSayWhatToDo(desk)
      })

      await test.step('APP-PAGES-SHEET-046: the server draws the grid’s box and its first 30 rows and 26 columns', async () => {
        await expectFirstPaintHoldsTheGridBox(desk, browser)
      })

      await test.step('APP-PAGES-SHEET-048: text takes its own direction, numbers align right', async () => {
        await expectTextKeepsItsDirection(desk)
      })

      await test.step('APP-PAGES-SHEET-041: a reader who may not write the sheet edits nothing', async () => {
        await expectReadOnlyGridHasNoEditing(desk)
      })

      // These two break a stored document by hand, each on a record of its own,
      // after every step that lists or draws the budgets.
      await test.step('APP-PAGES-SHEET-033: a broken stored document fails closed', async () => {
        await expectUnreadableDocumentFailsClosed(desk, executeQuery)
      })

      await test.step('APP-PAGES-SHEET-034: a list reads the summary recorded at the last batch', async () => {
        await expectListReadsTheRecordedSummary(desk, executeQuery)
      })

      // Reboots the desk in French: after every step that works on the English desk.
      await test.step('APP-PAGES-SHEET-049: a French page says every sentence in French', async () => {
        const french = await openFrenchSheetDesk(
          {
            ...{ page, request, startServerWithSchema },
            ...{ createAuthenticatedAdmin, createAuthenticatedMember },
          },
          true
        )
        await expectFrenchPageSpeaksFrench(french)
      })

      // Reboots the app with a form: last, so no step above loses its boot.
      await test.step('APP-PAGES-SHEET-038: a form naming a sheet field is refused at boot', async () => {
        await expectFormNamingASheetRefused(startServerWithSchema)
      })
    }
  )
})
