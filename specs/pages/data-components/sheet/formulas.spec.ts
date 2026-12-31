/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the formulas a sheet computes
 *
 * Source: docs/user-stories/as-developer/pages/data-components/sheet/formulas.md
 * User Story: US-PAGES-DATA-COMPONENTS-SHEET-FORMULAS
 * Schema: src/domain/models/app/tables/fields/field-types/advanced/sheet-field-document.ts
 * Wire: src/domain/models/api/tables/operations.ts
 *
 * One app, one table: Inès keeps the office's quarterly budget in a `workbook` sheet field, writes
 * its cells through the operations endpoint, the one road the story gives a document, and reads
 * them back through the records API and on the record's page.
 *
 * Every budget starts with an item column and an amount column: rent 2400,
 * internet 89.9 and coffee 120 in B2:B4. B9 stays empty.
 */

const ADMIN = { email: 'ines.morel@budget-desk.example', password: 'BudgetDesk-Ines-2026!' }

const FORMULA_APP = {
  name: 'budget-desk',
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
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
  ],
  pages: [
    {
      id: 'budgets',
      name: 'budgets',
      path: '/budgets/:id',
      meta: { lang: 'en-US', title: 'Budget desk', description: 'A budgets sheet' },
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
interface StoredDocument {
  readonly version: number
  readonly sheets: readonly {
    readonly id: string
    readonly cells: Readonly<Record<string, StoredCell>>
  }[]
}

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

const OPERATIONS = '/sheets/workbook/operations'

/** Sends one batch of operations made on `version` to a budget's workbook. */
const sendBatch = (
  request: APIRequestContext,
  id: string,
  version: number,
  operations: readonly Record<string, unknown>[]
): Promise<APIResponse> =>
  request.post(`/api/tables/budgets/records/${id}${OPERATIONS}`, {
    data: { version, operations },
  })

/** One `setCells` writing formulas into a sheet: each entry an address and its formula. */
const formulas = (sheet: string, cells: Readonly<Record<string, string>>) => ({
  op: 'setCells',
  sheet,
  cells: Object.fromEntries(
    Object.entries(cells).map(([address, formula]) => [address, { formula }])
  ),
})

/** Creates a budget titled `title` and writes its first cells (version 1). */
async function seedBudget(request: APIRequestContext, title = 'Q4 office') {
  const created = await request.post('/api/tables/budgets/records', {
    data: { fields: { title } },
  })
  if (created.status() !== 201) throw new Error(`creating a budget: ${created.status()}`)
  const id = String(((await created.json()) as { id: string | number }).id)
  const seeded = await sendBatch(request, id, 0, [
    { op: 'setCells', sheet: 'sheet1', cells: BUDGET_CELLS },
  ])
  if (seeded.status() !== 200) throw new Error(`seeding the budget: ${seeded.status()}`)
  return id
}

/** Reads a budget's document through the records API. */
async function readDocument(request: APIRequestContext, id: string) {
  const read = await request.get(`/api/tables/budgets/records/${id}`)
  if (read.status() !== 200) throw new Error(`reading the budget: ${read.status()}`)
  return ((await read.json()) as { fields: { workbook: StoredDocument } }).fields.workbook
}

/** The cells of one sheet of a stored document. */
const cellsOf = (document: StoredDocument, sheetId = 'sheet1') => {
  const sheet = document.sheets.find((candidate) => candidate.id === sheetId)
  if (sheet === undefined) throw new Error(`no sheet ${sheetId} in the document`)
  return sheet.cells
}

/** The cells a batch's answer carries for one sheet, by address. */
const answered = async (response: APIResponse, sheetId = 'sheet1') =>
  ((await response.json()) as { cells: Record<string, Record<string, StoredCell | null>> }).cells[
    sheetId
  ] ?? {}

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

/** A cell of the grid on the page, by address. */
const gridCell = (page: Page, address: string) =>
  page.locator(`[data-component-type="spreadsheet"] [role="gridcell"][data-address="${address}"]`)

interface FormulaDesk {
  readonly page: Page
  readonly request: APIRequestContext
}

interface DeskFixtures extends FormulaDesk {
  readonly startServerWithSchema: (app: typeof FORMULA_APP) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: {
    email: string
    password: string
    name: string
  }) => Promise<unknown>
}

/** Boots the budget desk and signs Inès in. */
async function openFormulaDesk(fixtures: DeskFixtures): Promise<FormulaDesk> {
  await fixtures.startServerWithSchema(FORMULA_APP)
  await fixtures.createAuthenticatedAdmin({ ...ADMIN, name: 'Inès Morel' })
  return { page: fixtures.page, request: fixtures.request }
}

/** APP-PAGES-SHEET-050. */
async function expectErrorValuesStored({ page, request }: FormulaDesk) {
  // GIVEN: a budget whose cell B9 is empty
  const id = await seedBudget(request)

  // WHEN: Inès writes formulas that cannot give a value, one guarded by IFERROR, and one that can
  const written = await sendBatch(request, id, 1, [
    formulas('sheet1', {
      C2: '=B2/B9',
      C3: '=IFERROR(B2/B9, 0)',
      C4: '=A2+1',
      C5: '=FOO(1)',
      C6: '=1 +',
      C7: '=ERROR()',
      C8: '=B2*2',
    }),
    { op: 'setCells', sheet: 'sheet1', cells: { D2: { value: '#N/A' } } },
  ])

  // THEN: the change is saved, and each formula stores its error value with the error's code
  expect(written.status()).toBe(200)
  const cells = await answered(written)
  expect(cells['C2']).toEqual({ v: '#DIV/0!', f: '=B2/B9', e: 'div0' })
  expect(cells['C3']).toEqual({ v: 0, f: '=IFERROR(B2/B9, 0)' })
  expect(cells['C4']).toEqual({ v: '#VALUE!', f: '=A2+1', e: 'value' })
  expect(cells['C5']).toEqual({ v: '#NAME?', f: '=FOO(1)', e: 'name' })
  expect(cells['C6']).toEqual({ v: '#ERROR!', f: '=1 +', e: 'parse' })
  expect(cells['C7']).toEqual({ v: '#N/A', f: '=ERROR()', e: 'na' })
  expect(cells['C8']).toEqual({ v: 4800, f: '=B2*2' })
  // AND: text typed as an error value is text, with no error code
  expect(cells['D2']).toEqual({ v: '#N/A' })

  // AND: the record holds the same
  const stored = cellsOf(await readDocument(request, id))
  expect(stored['C2']).toEqual({ v: '#DIV/0!', f: '=B2/B9', e: 'div0' })
  expect(stored['C8']).toEqual({ v: 4800, f: '=B2*2' })

  // WHEN: Inès opens the budget's page
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A2')).toHaveText('Rent')

  // THEN: the grid shows the error value, its reason in words, and the formula in the formula bar
  await expect(gridCell(page, 'C2')).toHaveText('#DIV/0!')
  await expect(gridCell(page, 'C2')).toHaveAttribute('data-error', 'div0')
  await expect(gridCell(page, 'C2')).toHaveAttribute(
    'aria-description',
    'This formula divides by zero.'
  )
  await expect(gridCell(page, 'C8')).toHaveText('4800')
  await expect(gridCell(page, 'C8')).not.toHaveAttribute('data-error', /.*/)
  await gridCell(page, 'C2').click()
  await expect(
    page
      .locator('[data-component-type="spreadsheet"]')
      .getByRole('textbox', { name: 'Formula bar' })
  ).toHaveValue('=B2/B9')
}

/** APP-PAGES-SHEET-051. */
async function expectCircleShownAsCircle({ request }: FormulaDesk) {
  // GIVEN: a budget
  const id = await seedBudget(request)

  // WHEN: C1 and C2 read each other, D1 reads C1, E2 reads itself, and E1 reads the rent
  const circled = await sendBatch(request, id, 1, [
    formulas('sheet1', { C1: '=C2', C2: '=C1+1', D1: '=C1', E1: '=B2', E2: '=E2' }),
  ])

  // THEN: every cell of a circle, and the cell reading one, shows #REF! as a circle
  expect(circled.status()).toBe(200)
  const cells = await answered(circled)
  expect(cells['C1']).toEqual({ v: '#REF!', f: '=C2', e: 'cycle' })
  expect(cells['C2']).toEqual({ v: '#REF!', f: '=C1+1', e: 'cycle' })
  expect(cells['D1']).toEqual({ v: '#REF!', f: '=C1', e: 'cycle' })
  expect(cells['E2']).toEqual({ v: '#REF!', f: '=E2', e: 'cycle' })
  // AND: a formula outside the circle is computed
  expect(cells['E1']).toEqual({ v: 2400, f: '=B2' })

  // WHEN: C2 is cleared, which breaks the circle
  const cleared = await sendBatch(request, id, 2, [
    { op: 'clearRange', sheet: 'sheet1', range: 'C2' },
  ])

  // THEN: C1 reads an empty cell, and D1 reads C1 again
  expect(cleared.status()).toBe(200)
  const after = await answered(cleared)
  expect(after['C1']).toEqual({ v: null, f: '=C2' })
  expect(after['D1']).toEqual({ v: null, f: '=C1' })
  const stored = cellsOf(await readDocument(request, id))
  expect(stored['C2']).toBeUndefined()
  expect(stored['C1']).toEqual({ v: null, f: '=C2' })
}

/** APP-PAGES-SHEET-052. */
async function expectOtherSheetsRead({ request }: FormulaDesk) {
  // GIVEN: a budget with a second sheet, Costs, holding 50 in B2
  const id = await seedBudget(request)
  const costs = await sendBatch(request, id, 1, [
    { op: 'addSheet', id: 'costs', name: 'Costs' },
    { op: 'setCells', sheet: 'costs', cells: { B2: { value: 50 } } },
  ])
  expect(costs.status()).toBe(200)

  // WHEN: formulas on the first sheet read Costs by its name, quoted or not, and cells that do not exist
  const read = await sendBatch(request, id, 2, [
    formulas('sheet1', {
      C1: '=Costs!B2*2',
      C2: "='costs'!B2+B2",
      C3: "=SUM('Costs'!B1:B3)",
      C4: '=Missing!A1',
      C5: '=AA1',
      C6: '=B1001',
    }),
  ])

  // THEN: Costs is read in any letter case, and a missing sheet or a cell outside the sheet is #REF!
  expect(read.status()).toBe(200)
  const cells = await answered(read)
  expect(cells['C1']).toEqual({ v: 100, f: '=Costs!B2*2' })
  expect(cells['C2']).toEqual({ v: 2450, f: "='costs'!B2+B2" })
  expect(cells['C3']).toEqual({ v: 50, f: "=SUM('Costs'!B1:B3)" })
  expect(cells['C4']).toEqual({ v: '#REF!', f: '=Missing!A1', e: 'ref' })
  expect(cells['C5']).toEqual({ v: '#REF!', f: '=AA1', e: 'ref' })
  expect(cells['C6']).toEqual({ v: '#REF!', f: '=B1001', e: 'ref' })

  // WHEN: a sheet named Missing is added
  const added = await sendBatch(request, id, 3, [
    { op: 'addSheet', id: 'missing', name: 'Missing' },
  ])

  // THEN: the formula naming it reads its empty cell
  expect(added.status()).toBe(200)
  expect((await answered(added))['C4']).toEqual({ v: null, f: '=Missing!A1' })

  // WHEN: a value is written on Missing
  const filled = await sendBatch(request, id, 4, [
    { op: 'setCells', sheet: 'missing', cells: { A1: { value: 7 } } },
  ])

  // THEN: the formula on the first sheet that reads it is recomputed and stored
  expect(filled.status()).toBe(200)
  expect((await answered(filled))['C4']).toEqual({ v: 7, f: '=Missing!A1' })
  expect(cellsOf(await readDocument(request, id))['C4']).toEqual({ v: 7, f: '=Missing!A1' })
}

/** `-(-(…1…))`, nested `levels` deep: one level per prefix minus. */
const nestedMinus = (levels: number) => `=${'-('.repeat(levels)}1${')'.repeat(levels)}`

/** A sheet `totals` and `count` cells each summing the whole first sheet (26,000 cells each). */
const totalsBatch = (count: number) => [
  { op: 'addSheet', id: 'totals', name: 'Totals' },
  formulas(
    'totals',
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`A${index + 1}`, '=SUM(Sheet1!A1:Z1000)'])
    )
  ),
]

/** APP-PAGES-SHEET-053. */
async function expectFormulaCeilingsRefuse({ request }: FormulaDesk) {
  // GIVEN: a budget at version 1
  const id = await seedBudget(request)

  // WHEN: a formula of 8193 characters after its = is written
  const long = await sendBatch(request, id, 1, [
    formulas('sheet1', { C1: `=${'1+'.repeat(4096)}1` }),
  ])

  // THEN: the batch is refused whole, naming the cell and the length
  expect(long.status()).toBe(400)
  const longRefusal = await refusal(long)
  expect(longRefusal.codes).toEqual(['sheet-formula-length'])
  expect(longRefusal.text).toContain('Sheet1!C1')
  expect(longRefusal.text).toContain('8193')

  // WHEN: a formula nested 65 levels deep is written
  const deep = await sendBatch(request, id, 1, [formulas('sheet1', { C2: nestedMinus(65) })])

  // THEN: it is refused, naming the depth
  expect(deep.status()).toBe(400)
  expect((await refusal(deep)).codes).toEqual(['sheet-formula-depth'])

  // WHEN: a formula reads a range of 104000 cells
  const wide = await sendBatch(request, id, 1, [formulas('sheet1', { C3: '=SUM(A1:Z4000)' })])

  // THEN: it is refused, naming the range and its size
  expect(wide.status()).toBe(400)
  const wideRefusal = await refusal(wide)
  expect(wideRefusal.codes).toEqual(['sheet-formula-range'])
  expect(wideRefusal.text).toContain('A1:Z4000')
  expect(wideRefusal.text).toContain('104000')

  // WHEN: one change writes 40 formulas summing 26,000 cells each
  const heavy = await sendBatch(request, id, 1, totalsBatch(40))

  // THEN: it would compute more than 1,000,000 steps, and is refused before it is stored
  expect(heavy.status()).toBe(400)
  const heavyRefusal = await refusal(heavy)
  expect(heavyRefusal.codes).toEqual(['sheet-max-steps'])
  expect(heavyRefusal.text).toContain('1000000')

  // AND: nothing of the four refused changes was stored
  const untouched = await readDocument(request, id)
  expect(untouched.version).toBe(1)
  expect(cellsOf(untouched)['C1']).toBeUndefined()
  expect(untouched.sheets.map((sheet) => sheet.id)).toEqual(['sheet1'])

  // WHEN: the same change with 30 formulas is sent
  const bearable = await sendBatch(request, id, 1, totalsBatch(30))

  // THEN: it is stored, each total computed
  expect(bearable.status()).toBe(200)
  const totals = await answered(bearable, 'totals')
  expect(totals['A1']).toEqual({ v: 2609.9, f: '=SUM(Sheet1!A1:Z1000)' })
  expect(totals['A30']).toEqual({ v: 2609.9, f: '=SUM(Sheet1!A1:Z1000)' })

  // WHEN: formulas just inside the ceilings are written: 8192 characters, 64 levels, 100000 cells
  const inside = await sendBatch(request, id, 2, [
    formulas('sheet1', {
      C1: `=${'1+'.repeat(4095)}11`,
      C2: nestedMinus(64),
      C3: '=SUM(A1:J10000)',
    }),
  ])

  // THEN: each is stored; the range lies past the sheet's 1000 rows, so it reads #REF!
  expect(inside.status()).toBe(200)
  const cells = await answered(inside)
  expect(cells['C1']?.v).toBe(4106)
  expect(cells['C2']?.v).toBe(1)
  expect(cells['C3']).toEqual({ v: '#REF!', f: '=SUM(A1:J10000)', e: 'ref' })
}

/** APP-PAGES-SHEET-054. */
async function expectFormulaReadsOnlyItsDocument({ request }: FormulaDesk) {
  // GIVEN: a budget titled Q4 office, whose record has a title field and an id
  const id = await seedBudget(request, 'Q4 office')

  // WHEN: formulas try to read the record's field, its id, the clock, SQL forms and the database
  const reaching = await sendBatch(request, id, 1, [
    formulas('sheet1', {
      C1: '=title',
      C2: '={title}',
      C3: '=prop("title")',
      C4: '=RECORD_ID()',
      C5: '=CASE WHEN TRUE THEN title END',
      C6: "=to_char(B2, '9999')",
      C7: '=TODAY()',
      C8: '=A2',
    }),
  ])

  // THEN: each gives an error value, and a formula reading a cell reads it
  expect(reaching.status()).toBe(200)
  const cells = await answered(reaching)
  expect(cells['C1']).toEqual({ v: '#NAME?', f: '=title', e: 'name' })
  expect(cells['C2']).toEqual({ v: '#ERROR!', f: '={title}', e: 'parse' })
  expect(cells['C3']).toEqual({ v: '#NAME?', f: '=prop("title")', e: 'name' })
  expect(cells['C4']).toEqual({ v: '#NAME?', f: '=RECORD_ID()', e: 'name' })
  expect(cells['C5']).toEqual({ v: '#ERROR!', f: '=CASE WHEN TRUE THEN title END', e: 'parse' })
  expect(cells['C6']).toEqual({ v: '#NAME?', f: "=to_char(B2, '9999')", e: 'name' })
  expect(cells['C7']).toEqual({ v: '#NAME?', f: '=TODAY()', e: 'name' })
  expect(cells['C8']).toEqual({ v: 'Rent', f: '=A2' })

  // AND: no stored value is the record's title or its id
  const stored = Object.values(cellsOf(await readDocument(request, id))).map((cell) => cell.v)
  expect(stored).toContain('Rent')
  expect(stored).not.toContain('Q4 office')
  expect(stored).not.toContain(id)
  expect(stored).not.toContain(Number(id))
}

/** `count` cells of column D, each measuring a text of 32,000 characters it builds. */
const longTextCells = (count: number) =>
  formulas(
    'sheet1',
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`D${index + 1}`, '=LEN(REPT("abcdefgh", 4000))'])
    )
  )

/** APP-PAGES-SHEET-055. */
async function expectTextCountsInSteps({ request }: FormulaDesk) {
  // GIVEN: a budget at version 1
  const id = await seedBudget(request)

  // WHEN: one change writes 600 formulas, each building a text of 32,000 characters and measuring it
  const heavy = await sendBatch(request, id, 1, [longTextCells(600)])

  // THEN: the texts they build and read count in its steps, so it is refused whole
  expect(heavy.status()).toBe(400)
  const heavyRefusal = await refusal(heavy)
  expect(heavyRefusal.codes).toEqual(['sheet-max-steps'])
  expect(heavyRefusal.text).toContain('1000000')
  const untouched = await readDocument(request, id)
  expect(untouched.version).toBe(1)
  expect(cellsOf(untouched)['D1']).toBeUndefined()

  // WHEN: the same formulas are written into 400 cells
  const bearable = await sendBatch(request, id, 1, [longTextCells(400)])

  // THEN: the change is stored, each formula measuring its 32,000 characters
  expect(bearable.status()).toBe(200)
  const cells = await answered(bearable)
  expect(cells['D1']).toEqual({ v: 32_000, f: '=LEN(REPT("abcdefgh", 4000))' })
  expect(cells['D400']).toEqual({ v: 32_000, f: '=LEN(REPT("abcdefgh", 4000))' })
}

/** APP-PAGES-SHEET-056. */
async function expectFunctionBoundsGiveValueErrors({ request }: FormulaDesk) {
  // GIVEN: a budget at version 1
  const id = await seedBudget(request)

  // WHEN: Inès writes functions asked for texts past 32,768 characters and codes no character has
  const written = await sendBatch(request, id, 1, [
    formulas('sheet1', {
      C1: '=PADSTART("a", 1E300, "x")',
      C2: '=LPAD("42", 1E300, "*")',
      C3: '=BASE(1, 2, 1E300)',
      C4: '=CHR(1114112)',
      C5: '=CHR(55296)',
      C6: '=PADEND("a", 40000, "x")',
      C7: '=REPT("a", 32769)',
      C8: '=LEN(REPT("a", 32768))',
      C9: '=BASE(255, 16, 8)',
    }),
  ])

  // THEN: the change is saved, and each such function gives #VALUE! with its code, never #ERROR!
  expect(written.status()).toBe(200)
  const cells = await answered(written)
  expect(cells['C1']).toEqual({ v: '#VALUE!', f: '=PADSTART("a", 1E300, "x")', e: 'value' })
  expect(cells['C2']).toEqual({ v: '#VALUE!', f: '=LPAD("42", 1E300, "*")', e: 'value' })
  expect(cells['C3']).toEqual({ v: '#VALUE!', f: '=BASE(1, 2, 1E300)', e: 'value' })
  expect(cells['C4']).toEqual({ v: '#VALUE!', f: '=CHR(1114112)', e: 'value' })
  expect(cells['C5']).toEqual({ v: '#VALUE!', f: '=CHR(55296)', e: 'value' })
  expect(cells['C6']).toEqual({ v: '#VALUE!', f: '=PADEND("a", 40000, "x")', e: 'value' })
  expect(cells['C7']).toEqual({ v: '#VALUE!', f: '=REPT("a", 32769)', e: 'value' })
  // AND: a text of exactly 32,768 characters is computed, and a function within its bounds gives its value
  expect(cells['C8']).toEqual({ v: 32_768, f: '=LEN(REPT("a", 32768))' })
  expect(cells['C9']).toEqual({ v: '000000FF', f: '=BASE(255, 16, 8)' })

  // AND: the record holds the same
  const stored = cellsOf(await readDocument(request, id))
  expect(stored['C1']).toEqual({ v: '#VALUE!', f: '=PADSTART("a", 1E300, "x")', e: 'value' })
  expect(stored['C5']).toEqual({ v: '#VALUE!', f: '=CHR(55296)', e: 'value' })
}

/** Twenty distinct long formulas in column E, rows from `first`: each 3,999 additions then its own number. */
const longFormulaCells = (first: number) =>
  formulas(
    'sheet1',
    Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [
        `E${first + index}`,
        `=${'1+'.repeat(3999)}${1000 + first + index}`,
      ])
    )
  )

/** APP-PAGES-SHEET-057. */
async function expectEveryFormulaReadByEveryChange({ request }: FormulaDesk) {
  // GIVEN: a budget at version 1
  const id = await seedBudget(request)

  // WHEN: Inès adds twenty long formulas per change, five changes in a row
  for (const [index, first] of [1, 21, 41, 61, 81].entries()) {
    const added = await sendBatch(request, id, index + 1, [longFormulaCells(first)])
    // THEN: each change is stored, though every one reads every formula already held
    expect(added.status()).toBe(200)
  }
  const five = cellsOf(await readDocument(request, id))
  expect(five['E100']?.v).toBe(3999 + 1100)

  // WHEN: a sixth change adds twenty more
  const sixth = await sendBatch(request, id, 6, [longFormulaCells(101)])

  // THEN: reading the formulas the document would hold takes more than the ceiling, so it is refused whole
  expect(sixth.status()).toBe(400)
  expect((await refusal(sixth)).codes).toEqual(['sheet-max-steps'])
  const after = await readDocument(request, id)
  expect(after.version).toBe(6)
  expect(cellsOf(after)['E101']).toBeUndefined()

  // WHEN: a change writes one value no formula reads
  const plain = await sendBatch(request, id, 6, [
    { op: 'setCells', sheet: 'sheet1', cells: { G1: { value: 'note' } } },
  ])

  // THEN: it is stored
  expect(plain.status()).toBe(200)

  // WHEN: a change clears twenty of the formulas and writes twenty others in their place
  const replaced = await sendBatch(request, id, 7, [
    { op: 'clearRange', sheet: 'sheet1', range: 'E1:E20' },
    longFormulaCells(101),
  ])

  // THEN: what the document holds fits again, and the change is stored
  expect(replaced.status()).toBe(200)
  const stored = cellsOf(await readDocument(request, id))
  expect(stored['E1']).toBeUndefined()
  expect(stored['E120']?.v).toBe(3999 + 1120)
}

/** APP-PAGES-SHEET-058. */
async function expectIndexCountsFromOne({ request }: FormulaDesk) {
  // GIVEN: a budget whose amounts are 2400, 89.9 and 120 in B2:B4
  const id = await seedBudget(request)

  // WHEN: Inès reads cells of the budget through INDEX
  const read = await sendBatch(request, id, 1, [
    formulas('sheet1', {
      D1: '=INDEX(B2:B4, 1)',
      D2: '=INDEX(B2:B4, 3)',
      D3: '=INDEX(A1:B4, 3, 2)',
      D4: '=INDEX(A2:B2, 2)',
      D5: '=INDEX(B2:B4, 4)',
      D6: '=INDEX(A1:B4, 2)',
      D7: '=INDEX(B2:B4, 0)',
      D8: '=INDEX(SPLIT("rent,internet,coffee"), 2)',
      D9: '=AT(SPLIT("rent,internet,coffee"), 1)',
      D10: '=INDEX(B2:B4, 1)+INDEX(B2:B4, 3)',
    }),
  ])

  // THEN: rows and columns count from 1, past the range is #REF!, and a whole row or column is #VALUE!
  expect(read.status()).toBe(200)
  const cells = await answered(read)
  expect(cells['D1']).toEqual({ v: 2400, f: '=INDEX(B2:B4, 1)' })
  expect(cells['D2']).toEqual({ v: 120, f: '=INDEX(B2:B4, 3)' })
  expect(cells['D3']).toEqual({ v: 89.9, f: '=INDEX(A1:B4, 3, 2)' })
  expect(cells['D4']).toEqual({ v: 2400, f: '=INDEX(A2:B2, 2)' })
  expect(cells['D5']).toEqual({ v: '#REF!', f: '=INDEX(B2:B4, 4)', e: 'ref' })
  expect(cells['D6']).toEqual({ v: '#VALUE!', f: '=INDEX(A1:B4, 2)', e: 'value' })
  expect(cells['D7']).toEqual({ v: '#VALUE!', f: '=INDEX(B2:B4, 0)', e: 'value' })
  expect(cells['D8']).toEqual({ v: 'internet', f: '=INDEX(SPLIT("rent,internet,coffee"), 2)' })
  // AND: AT keeps counting from 0
  expect(cells['D9']).toEqual({ v: 'internet', f: '=AT(SPLIT("rent,internet,coffee"), 1)' })
  expect(cells['D10']).toEqual({ v: 2520, f: '=INDEX(B2:B4, 1)+INDEX(B2:B4, 3)' })
}

/** APP-PAGES-SHEET-059. */
async function expectKindsOrderedAndArgumentsCounted({ page, request }: FormulaDesk) {
  // GIVEN: a budget whose B6 holds the text 12 and B7 the boolean TRUE
  const id = await seedBudget(request)
  const seeded = await sendBatch(request, id, 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { B6: { value: '12' }, B7: { value: true } } },
  ])
  expect(seeded.status()).toBe(200)

  // WHEN: formulas compare texts, numbers and booleans, and call functions with too many or too few arguments
  const written = await sendBatch(request, id, 2, [
    formulas('sheet1', {
      C1: '=A2=B2',
      C2: '=A2<>B2',
      C3: '=A2>B2',
      C4: '=B6=12',
      C5: '=B6+0=12',
      C6: '=B7=1',
      C7: '=B7>A2',
      C8: '=IF(A2=0, "none", A2)',
      C9: '=LEN("rent", "x")',
      C10: '=ROUND()',
      C11: '=FOO(1)',
    }),
  ])

  // THEN: a number comes before any text and a text before any boolean, values of two kinds are never equal
  expect(written.status()).toBe(200)
  const cells = await answered(written)
  expect(cells['C1']).toEqual({ v: false, f: '=A2=B2' })
  expect(cells['C2']).toEqual({ v: true, f: '=A2<>B2' })
  expect(cells['C3']).toEqual({ v: true, f: '=A2>B2' })
  expect(cells['C4']).toEqual({ v: false, f: '=B6=12' })
  // AND: arithmetic still reads a text that is a number, and a boolean is not the number 1 in a comparison
  expect(cells['C5']).toEqual({ v: true, f: '=B6+0=12' })
  expect(cells['C6']).toEqual({ v: false, f: '=B7=1' })
  expect(cells['C7']).toEqual({ v: true, f: '=B7>A2' })
  expect(cells['C8']).toEqual({ v: 'Rent', f: '=IF(A2=0, "none", A2)' })
  // AND: a wrong number of arguments gives #N/A, and an unknown function stays #NAME?
  expect(cells['C9']).toEqual({ v: '#N/A', f: '=LEN("rent", "x")', e: 'na' })
  expect(cells['C10']).toEqual({ v: '#N/A', f: '=ROUND()', e: 'na' })
  expect(cells['C11']).toEqual({ v: '#NAME?', f: '=FOO(1)', e: 'name' })

  // WHEN: Inès opens the budget's page
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A2')).toHaveText('Rent')

  // THEN: the cell shows #N/A and says why
  await expect(gridCell(page, 'C9')).toHaveText('#N/A')
  await expect(gridCell(page, 'C9')).toHaveAttribute('data-error', 'na')
  await expect(gridCell(page, 'C9')).toHaveAttribute(
    'aria-description',
    'This formula has no value: it calls ERROR(), or a function with the wrong number of arguments.'
  )
}

/** One `setSettings` writing the document's named ranges and named functions whole. */
const definitions = (settings: {
  readonly names?: readonly { name: string; sheet: string; range: string }[]
  readonly functions?: readonly { name: string; params: readonly string[]; formula: string }[]
}) => ({ op: 'setSettings', settings })

/** The settings a stored document holds. */
interface StoredSettings {
  readonly names?: readonly { name: string; sheet: string; range: string }[]
  readonly functions?: readonly { name: string; params: readonly string[]; formula: string }[]
}

/** Reads a budget's settings through the records API. */
async function readSettings(request: APIRequestContext, id: string) {
  const document = (await readDocument(request, id)) as StoredDocument & {
    readonly settings?: StoredSettings
  }
  return document.settings
}

/** APP-PAGES-SHEET-075. */
async function expectNamedRangesRead({ page, request }: FormulaDesk) {
  // GIVEN: a budget whose amounts are 2400, 89.9 and 120 in B2:B4, with a VAT rate of 0.2 in E1
  const id = await seedBudget(request)

  // WHEN: Inès names the amounts, the rate and the rent, and writes formulas reading the names
  const named = await sendBatch(request, id, 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { E1: { value: 0.2 } } },
    definitions({
      names: [
        { name: 'amounts', sheet: 'sheet1', range: 'B2:B4' },
        { name: 'vat_rate', sheet: 'sheet1', range: 'E1' },
        { name: 'Rent', sheet: 'sheet1', range: 'B2' },
      ],
    }),
    formulas('sheet1', {
      C1: '=SUM(amounts)',
      C2: '=vat_rate*100',
      C3: '=SUM(AMOUNTS)',
      C4: '=rent*12',
      C5: '=amounts',
      C6: '=budget_total',
    }),
  ])

  // THEN: a name reads as its range, in any letter case, and a name the document does not hold is #NAME?
  expect(named.status()).toBe(200)
  const cells = await answered(named)
  expect(cells['C1']).toEqual({ v: 2609.9, f: '=SUM(amounts)' })
  expect(cells['C2']).toEqual({ v: 20, f: '=vat_rate*100' })
  expect(cells['C3']).toEqual({ v: 2609.9, f: '=SUM(AMOUNTS)' })
  expect(cells['C4']).toEqual({ v: 28_800, f: '=rent*12' })
  // AND: a name of several cells as a cell's whole result is #VALUE!, as its range would be
  expect(cells['C5']).toEqual({ v: '#VALUE!', f: '=amounts', e: 'value' })
  expect(cells['C6']).toEqual({ v: '#NAME?', f: '=budget_total', e: 'name' })
  // AND: the document keeps the names as written
  expect((await readSettings(request, id))?.names).toEqual([
    { name: 'amounts', sheet: 'sheet1', range: 'B2:B4' },
    { name: 'vat_rate', sheet: 'sheet1', range: 'E1' },
    { name: 'Rent', sheet: 'sheet1', range: 'B2' },
  ])

  // WHEN: the coffee line changes to 200
  const changed = await sendBatch(request, id, 2, [
    { op: 'setCells', sheet: 'sheet1', cells: { B4: { value: 200 } } },
  ])

  // THEN: the formulas reading the name of its range are computed again
  expect(changed.status()).toBe(200)
  const after = await answered(changed)
  expect(after['C1']).toEqual({ v: 2689.9, f: '=SUM(amounts)' })
  expect(after['C3']).toEqual({ v: 2689.9, f: '=SUM(AMOUNTS)' })

  // WHEN: the amounts are narrowed to the rent and internet, and the rent's name is removed
  const renamed = await sendBatch(request, id, 3, [
    definitions({
      names: [
        { name: 'amounts', sheet: 'sheet1', range: 'B2:B3' },
        { name: 'vat_rate', sheet: 'sheet1', range: 'E1' },
      ],
    }),
  ])

  // THEN: the formulas reading the changed name are computed again, and the removed name is #NAME?
  expect(renamed.status()).toBe(200)
  const narrowed = await answered(renamed)
  expect(narrowed['C1']).toEqual({ v: 2489.9, f: '=SUM(amounts)' })
  expect(narrowed['C4']).toEqual({ v: '#NAME?', f: '=rent*12', e: 'name' })
  const stored = cellsOf(await readDocument(request, id))
  expect(stored['C1']).toEqual({ v: 2489.9, f: '=SUM(amounts)' })
  expect(stored['C2']).toEqual({ v: 20, f: '=vat_rate*100' })

  // WHEN: Inès opens the budget's page
  await page.goto(`/budgets/${id}`)
  await expect(gridCell(page, 'A2')).toHaveText('Rent')

  // THEN: the grid shows the value the server computed, and the formula as typed
  await expect(gridCell(page, 'C1')).toHaveText('2489.9')
  await gridCell(page, 'C1').click()
  await expect(
    page
      .locator('[data-component-type="spreadsheet"]')
      .getByRole('textbox', { name: 'Formula bar' })
  ).toHaveValue('=SUM(amounts)')
}

/** The VAT functions of the budget: a rate, a function adding it, one calling it twice, a total and a recursion. */
const VAT_FUNCTIONS = [
  { name: 'WITH_VAT', params: ['amount'], formula: '=amount*(1+vat_rate)' },
  { name: 'DOUBLE_VAT', params: ['amount'], formula: '=WITH_VAT(WITH_VAT(amount))' },
  { name: 'MY_TOTAL', params: ['values'], formula: '=SUM(values)' },
  {
    name: 'COMPOUND',
    params: ['amount', 'years'],
    formula: '=IF(years<=0, amount, COMPOUND(amount*1.1, years-1))',
  },
  { name: 'ROUND_TO', params: ['x', 'digits'], formula: '=ROUND(x, digits)' },
] as const

/** APP-PAGES-SHEET-076. */
async function expectNamedFunctionsCalled({ request }: FormulaDesk) {
  // GIVEN: a budget with a VAT rate of 0.2 named vat_rate
  const id = await seedBudget(request)

  // WHEN: Inès defines her VAT functions and calls them
  const called = await sendBatch(request, id, 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { E1: { value: 0.2 } } },
    definitions({
      names: [{ name: 'vat_rate', sheet: 'sheet1', range: 'E1' }],
      functions: VAT_FUNCTIONS,
    }),
    formulas('sheet1', {
      C1: '=WITH_VAT(B2)',
      C2: '=with_vat(B4)',
      C3: '=DOUBLE_VAT(100)',
      C4: '=MY_TOTAL(B2:B4)',
      C5: '=COMPOUND(100, 2)',
      C6: '=WITH_VAT(B2, 1)',
      C7: '=ROUND_TO(1,5)',
      C8: '=WITH_VAT(1,5)',
      C9: '=TAX(B2)',
    }),
  ])

  // THEN: each call computes its function over its arguments, in any letter case
  expect(called.status()).toBe(200)
  const cells = await answered(called)
  expect(cells['C1']).toEqual({ v: 2880, f: '=WITH_VAT(B2)' })
  expect(cells['C2']).toEqual({ v: 144, f: '=with_vat(B4)' })
  // AND: a function calls another, takes a range, and calls itself until its condition ends it
  expect(cells['C3']).toEqual({ v: 144, f: '=DOUBLE_VAT(100)' })
  expect(cells['C4']).toEqual({ v: 2609.9, f: '=MY_TOTAL(B2:B4)' })
  expect(cells['C5']).toEqual({ v: 121, f: '=COMPOUND(100, 2)' })
  // AND: a comma always separates arguments, so a wrong count of them is #N/A in every locale
  expect(cells['C6']).toEqual({ v: '#N/A', f: '=WITH_VAT(B2, 1)', e: 'na' })
  expect(cells['C7']).toEqual({ v: 1, f: '=ROUND_TO(1,5)' })
  expect(cells['C8']).toEqual({ v: '#N/A', f: '=WITH_VAT(1,5)', e: 'na' })
  // AND: a function the document does not hold is #NAME?
  expect(cells['C9']).toEqual({ v: '#NAME?', f: '=TAX(B2)', e: 'name' })
  expect((await readSettings(request, id))?.functions).toEqual(VAT_FUNCTIONS)

  // WHEN: the VAT rate changes to 0.1
  const changed = await sendBatch(request, id, 2, [
    { op: 'setCells', sheet: 'sheet1', cells: { E1: { value: 0.1 } } },
  ])

  // THEN: every call reading the rate, directly or through another function, is computed again, and only those
  expect(changed.status()).toBe(200)
  const after = await answered(changed)
  expect(after['C1']).toEqual({ v: 2640, f: '=WITH_VAT(B2)' })
  expect(after['C2']).toEqual({ v: 132, f: '=with_vat(B4)' })
  expect(after['C3']).toEqual({ v: 121, f: '=DOUBLE_VAT(100)' })
  expect(after['C4']).toBeUndefined()
  expect(after['C5']).toBeUndefined()
  expect(cellsOf(await readDocument(request, id))['C1']).toEqual({ v: 2640, f: '=WITH_VAT(B2)' })
}

/** APP-PAGES-SHEET-077. */
async function expectFunctionErrorsAndDepth({ request }: FormulaDesk) {
  // GIVEN: a budget titled Q4 office, whose cell B9 is empty
  const id = await seedBudget(request, 'Q4 office')

  // WHEN: Inès defines functions that divide, catch, recurse, and try to reach the record and the clock
  const written = await sendBatch(request, id, 1, [
    definitions({
      functions: [
        { name: 'TWICE', params: ['x'], formula: '=x*2' },
        { name: 'SAFE_RATIO', params: ['a', 'b'], formula: '=IFERROR(a/b, 0)' },
        { name: 'DEPTH', params: ['n'], formula: '=IF(n<=0, 0, 1+DEPTH(n-1))' },
        { name: 'TITLE_OF', params: ['x'], formula: '=title' },
        { name: 'THIS_RECORD', params: [], formula: '=RECORD_ID()' },
        { name: 'CLOCK', params: [], formula: '=TODAY()' },
      ],
    }),
    formulas('sheet1', {
      C1: '=TWICE(B2/B9)',
      C2: '=SAFE_RATIO(B2, B9)',
      C3: '=SAFE_RATIO(B2, B4)',
      C4: '=TWICE(A2)',
      C5: '=DEPTH(31)',
      C6: '=DEPTH(32)',
      C7: '=TITLE_OF(1)',
      C8: '=THIS_RECORD()',
      C9: '=CLOCK()',
    }),
  ])

  // THEN: an error given as an argument passes through, and a function catching it gives its fallback
  expect(written.status()).toBe(200)
  const cells = await answered(written)
  expect(cells['C1']).toEqual({ v: '#DIV/0!', f: '=TWICE(B2/B9)', e: 'div0' })
  expect(cells['C2']).toEqual({ v: 0, f: '=SAFE_RATIO(B2, B9)' })
  expect(cells['C3']).toEqual({ v: 20, f: '=SAFE_RATIO(B2, B4)' })
  expect(cells['C4']).toEqual({ v: '#VALUE!', f: '=TWICE(A2)', e: 'value' })
  // AND: 32 calls open at once are computed, and the 33rd is #NUM!
  expect(cells['C5']).toEqual({ v: 31, f: '=DEPTH(31)' })
  expect(cells['C6']).toEqual({ v: '#NUM!', f: '=DEPTH(32)', e: 'num' })
  // AND: a function reaches neither the record's field, nor its id, nor the clock
  expect(cells['C7']).toEqual({ v: '#NAME?', f: '=TITLE_OF(1)', e: 'name' })
  expect(cells['C8']).toEqual({ v: '#NAME?', f: '=THIS_RECORD()', e: 'name' })
  expect(cells['C9']).toEqual({ v: '#NAME?', f: '=CLOCK()', e: 'name' })
  const stored = Object.values(cellsOf(await readDocument(request, id))).map((cell) => cell.v)
  expect(stored).toContain(20)
  expect(stored).not.toContain('Q4 office')
  expect(stored).not.toContain(id)
  expect(stored).not.toContain(Number(id))
}

/** The definitions each refused for one reason, with the code it gets. */
const REFUSED_DEFINITIONS = [
  [{ names: [{ name: 'B2', sheet: 'sheet1', range: 'C1' }] }, 'sheet-definition-name'],
  [{ names: [{ name: 'r1c1', sheet: 'sheet1', range: 'C1' }] }, 'sheet-definition-name'],
  [{ names: [{ name: 'true', sheet: 'sheet1', range: 'C1' }] }, 'sheet-definition-name'],
  [{ functions: [{ name: 'sum', params: ['x'], formula: '=x' }] }, 'sheet-definition-name'],
  [{ functions: [{ name: 'TODAY', params: [], formula: '=1' }] }, 'sheet-definition-name'],
  [{ functions: [{ name: 'F', params: ['A1'], formula: '=A1' }] }, 'sheet-definition-name'],
  [
    {
      names: [
        { name: 'Rent', sheet: 'sheet1', range: 'B2' },
        { name: 'RENT', sheet: 'sheet1', range: 'B3' },
      ],
    },
    'sheet-definition-taken',
  ],
  [
    {
      names: [{ name: 'total', sheet: 'sheet1', range: 'B2:B4' }],
      functions: [{ name: 'TOTAL', params: [], formula: '=1' }],
    },
    'sheet-definition-taken',
  ],
  [{ functions: [{ name: 'F', params: ['x', 'X'], formula: '=x' }] }, 'sheet-definition-taken'],
  [{ functions: [{ name: 'F', params: ['x'], formula: '=x*B2' }] }, 'sheet-function-reference'],
  [
    { functions: [{ name: 'F', params: [], formula: "=SUM('Costs'!A1:A9)" }] },
    'sheet-function-reference',
  ],
  [{ functions: [{ name: 'F', params: [], formula: '=1 +' }] }, 'sheet-function-parse'],
  [{ names: [{ name: 'rent', sheet: 'gone', range: 'B2' }] }, 'sheet-not-found'],
  [{ names: [{ name: 'rent', sheet: 'sheet1', range: 'B1001' }] }, 'sheet-outside'],
] as const

/** APP-PAGES-SHEET-078. */
async function expectDefinitionsRefused({ request }: FormulaDesk) {
  // GIVEN: a budget at version 1
  const id = await seedBudget(request)

  for (const [settings, code] of REFUSED_DEFINITIONS) {
    // WHEN: a change writes a definition named like a cell, TRUE or a built-in, a shared name, or a function reading a cell
    const refused = await sendBatch(request, id, 1, [definitions(settings)])

    // THEN: it is refused whole, with its code
    expect(refused.status()).toBe(400)
    expect((await refusal(refused)).codes).toEqual([code])
  }

  // AND: the sentence names the definition refused
  const named = await sendBatch(request, id, 1, [definitions(REFUSED_DEFINITIONS[0][0])])
  expect((await refusal(named)).text).toContain('B2')

  // AND: nothing of the refused changes was stored
  const untouched = await readDocument(request, id)
  expect(untouched.version).toBe(1)
  expect(await readSettings(request, id)).toBeUndefined()

  // WHEN: a name that only looks like an address past the last column, and a function over a name, are written
  const kept = await sendBatch(request, id, 1, [
    definitions({
      names: [{ name: 'AAAA1', sheet: 'sheet1', range: 'B2:B4' }],
      functions: [{ name: 'XFE1', params: [], formula: '=SUM(AAAA1)' }],
    }),
    formulas('sheet1', { C1: '=XFE1()' }),
  ])

  // THEN: they are kept, and computed
  expect(kept.status()).toBe(200)
  expect((await answered(kept))['C1']).toEqual({ v: 2609.9, f: '=XFE1()' })
}

/** APP-PAGES-SHEET-079. */
async function expectDefinitionCeilings({ request }: FormulaDesk) {
  // GIVEN: a budget whose first sheet is grown to 10,000 rows
  const id = await seedBudget(request)
  const grown = await sendBatch(request, id, 1, [
    { op: 'insertRows', sheet: 'sheet1', at: 1000, count: 9000 },
  ])
  expect(grown.status()).toBe(200)

  // WHEN: a name covers 100,000 cells
  const atBound = await sendBatch(request, id, 2, [
    definitions({ names: [{ name: 'history', sheet: 'sheet1', range: 'A1:J10000' }] }),
  ])

  // THEN: it is kept
  expect(atBound.status()).toBe(200)

  // WHEN: another name covers 100,001 cells
  const pastBound = await sendBatch(request, id, 3, [
    definitions({
      names: [
        { name: 'history', sheet: 'sheet1', range: 'A1:J10000' },
        { name: 'archive', sheet: 'sheet1', range: 'A1:K9091' },
      ],
    }),
  ])

  // THEN: the change is refused whole, naming the range and its size
  expect(pastBound.status()).toBe(400)
  const rangeRefusal = await refusal(pastBound)
  expect(rangeRefusal.codes).toEqual(['sheet-formula-range'])
  expect(rangeRefusal.text).toContain('A1:K9091')
  expect(rangeRefusal.text).toContain('100001')

  // WHEN: a function's formula holds 8,193 characters after its =
  const long = await sendBatch(request, id, 3, [
    definitions({ functions: [{ name: 'LONG', params: [], formula: `=${'1+'.repeat(4096)}1` }] }),
  ])

  // THEN: it is refused for its length
  expect(long.status()).toBe(400)
  const longRefusal = await refusal(long)
  expect(longRefusal.codes).toEqual(['sheet-formula-length'])
  expect(longRefusal.text).toContain('8193')

  // WHEN: a function that calls itself twice at each level is defined, and called on 10
  const fib = { name: 'FIB', params: ['n'], formula: '=IF(n<2, n, FIB(n-1)+FIB(n-2))' }
  const small = await sendBatch(request, id, 3, [
    definitions({ functions: [fib] }),
    formulas('sheet1', { M1: '=FIB(10)' }),
  ])

  // THEN: it is computed
  expect(small.status()).toBe(200)
  expect((await answered(small))['M1']).toEqual({ v: 55, f: '=FIB(10)' })

  // WHEN: it is called on 25, which would compute far more than a change may
  const heavy = await sendBatch(request, id, 4, [formulas('sheet1', { M2: '=FIB(25)' })])

  // THEN: the change is refused whole with sheet-max-steps, and nothing of it is stored
  expect(heavy.status()).toBe(400)
  const heavyRefusal = await refusal(heavy)
  expect(heavyRefusal.codes).toEqual(['sheet-max-steps'])
  expect(heavyRefusal.text).toContain('1000000')
  const untouched = await readDocument(request, id)
  expect(untouched.version).toBe(4)
  expect(cellsOf(untouched)['M2']).toBeUndefined()
}

/** APP-PAGES-SHEET-081. */
async function expectNameDefinedAfterItsFunction({ request }: FormulaDesk) {
  // GIVEN: a budget holding a function that mentions a rate no name defines yet, and a cell calling it
  const id = await seedBudget(request)
  const stored = await sendBatch(request, id, 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { E1: { value: 0.5 } } },
    definitions({
      functions: [{ name: 'WITH_RATE', params: ['amount'], formula: '=amount*(1+rate)' }],
    }),
    formulas('sheet1', { C1: '=WITH_RATE(100)' }),
  ])

  // THEN: the call gives #NAME?, since rate names nothing
  expect(stored.status()).toBe(200)
  expect((await answered(stored))['C1']).toEqual({ v: '#NAME?', f: '=WITH_RATE(100)', e: 'name' })

  // WHEN: Inès names E1 rate, without touching the function or the cell
  const named = await sendBatch(request, id, 2, [
    definitions({ names: [{ name: 'rate', sheet: 'sheet1', range: 'E1' }] }),
  ])

  // THEN: the cell calling the function is computed again and reads the new name
  expect(named.status()).toBe(200)
  expect((await answered(named))['C1']).toEqual({ v: 150, f: '=WITH_RATE(100)' })

  // WHEN: the rate changes to 0.25
  const changed = await sendBatch(request, id, 3, [
    { op: 'setCells', sheet: 'sheet1', cells: { E1: { value: 0.25 } } },
  ])

  // THEN: the function now depends on the name, so the cell is computed again
  expect(changed.status()).toBe(200)
  expect((await answered(changed))['C1']).toEqual({ v: 125, f: '=WITH_RATE(100)' })

  // WHEN: the name is removed again
  const removed = await sendBatch(request, id, 4, [definitions({ names: [] })])

  // THEN: the call gives #NAME? once more, and the stored function is unchanged
  expect(removed.status()).toBe(200)
  expect((await answered(removed))['C1']).toEqual({ v: '#NAME?', f: '=WITH_RATE(100)', e: 'name' })
  expect((await readSettings(request, id))?.functions).toEqual([
    { name: 'WITH_RATE', params: ['amount'], formula: '=amount*(1+rate)' },
  ])
}

/** APP-PAGES-SHEET-080. */
async function expectNamesHoldStructure({ request }: FormulaDesk) {
  // GIVEN: a budget holding only a named function
  const id = await seedBudget(request)
  const defined = await sendBatch(request, id, 1, [
    definitions({ functions: [{ name: 'TWICE', params: ['x'], formula: '=x*2' }] }),
  ])
  expect(defined.status()).toBe(200)

  // WHEN: a row is inserted
  const inserted = await sendBatch(request, id, 2, [
    { op: 'insertRows', sheet: 'sheet1', at: 2, count: 1 },
  ])

  // THEN: a named function alone blocks nothing
  expect(inserted.status()).toBe(200)

  // WHEN: the amounts are named, then a row is inserted and the sheet renamed
  const named = await sendBatch(request, id, 3, [
    definitions({ names: [{ name: 'amounts', sheet: 'sheet1', range: 'B3:B5' }] }),
  ])
  expect(named.status()).toBe(200)
  const blockedRow = await sendBatch(request, id, 4, [
    { op: 'insertRows', sheet: 'sheet1', at: 2, count: 1 },
  ])
  const blockedRename = await sendBatch(request, id, 4, [
    { op: 'renameSheet', sheet: 'sheet1', name: 'Budget' },
  ])

  // THEN: both are refused while the document holds a named range
  expect(blockedRow.status()).toBe(400)
  expect((await refusal(blockedRow)).codes).toEqual(['sheet-formula-references'])
  expect(blockedRename.status()).toBe(400)
  expect((await refusal(blockedRename)).codes).toEqual(['sheet-formula-references'])

  // WHEN: a change to the definitions made on version 3 is sent while the document is at version 4
  const late = await sendBatch(request, id, 3, [definitions({ names: [] })])

  // THEN: it is refused with the current version, since lists are written whole
  expect(late.status()).toBe(409)
  expect(await late.json()).toMatchObject({ code: 'CONFLICT', version: 4 })
  expect((await readSettings(request, id))?.names).toEqual([
    { name: 'amounts', sheet: 'sheet1', range: 'B3:B5' },
  ])

  // WHEN: a change to a cell made on version 3 is sent
  const note = await sendBatch(request, id, 3, [
    { op: 'setCells', sheet: 'sheet1', cells: { G1: { value: 'checked' } } },
  ])

  // THEN: it lands on the newer version, as a change of content does
  expect(note.status()).toBe(200)

  // WHEN: the names are removed, then a row is inserted
  const cleared = await sendBatch(request, id, 5, [definitions({ names: [] })])
  expect(cleared.status()).toBe(200)
  const freed = await sendBatch(request, id, 6, [
    { op: 'insertRows', sheet: 'sheet1', at: 2, count: 1 },
  ])

  // THEN: the row is inserted
  expect(freed.status()).toBe(200)
  expect((await readDocument(request, id)).version).toBe(7)
}

test.describe('US-PAGES-DATA-COMPONENTS-SHEET-FORMULAS: formulas a sheet computes', () => {
  test(
    'APP-PAGES-SHEET-050: a formula that cannot give a value stores its error value with the error’s code, the change is still saved, IFERROR gives another value instead, and the grid shows the error value with its reason in words',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget whose cell B9 is empty
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: formulas that cannot give a value are written, and the page is opened
      // THEN: each stores its error value and code, and the grid shows it with its reason
      await expectErrorValuesStored(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-051: formulas that read each other in a circle each show #REF! as a circle, a formula reading one shows it too, and clearing one cell of the circle computes the others again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: C1 and C2 read each other, then C2 is cleared
      // THEN: the circle shows #REF! as a circle, then the cells read the empty cell
      await expectCircleShownAsCircle(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-052: a formula reads a cell of another sheet by its name, quoted or not, and a cell outside its sheet or on a sheet that does not exist gives #REF! until that sheet is added',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget with a second sheet named Costs
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: formulas read Costs, a missing sheet and cells outside the sheet, then Missing is added and filled
      // THEN: Costs is read, the rest is #REF!, then the formula naming Missing reads it
      await expectOtherSheetsRead(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-053: a formula over 8192 characters, nested over 64 levels or reading a range over 100000 cells, and a change whose formulas would compute more than 1000000 steps, are refused whole with their code and the document stays as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget at version 1
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: changes past each ceiling are sent, then changes just inside them
      // THEN: the first are refused with their code and nothing is stored, the others are stored
      await expectFormulaCeilingsRefuse(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-054: a formula reads only cells of its own document: a field of the record, the record’s id, a function outside what a sheet computes and the table language’s SQL forms each give an error value and never the field’s value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget titled Q4 office
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: formulas try to read the record, the clock and the database
      // THEN: each gives an error value and no stored value is the title or the id
      await expectFormulaReadsOnlyItsDocument(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-055: the texts a formula reads and writes count in a change’s steps: a change whose formulas build and measure long texts is refused whole with sheet-max-steps, and the same formulas in fewer cells are stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget at version 1
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: 600 formulas building texts of 32,000 characters are written, then 400
      // THEN: the first change is refused with sheet-max-steps and nothing stored, the second is stored
      await expectTextCountsInSteps(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-056: a function given arguments it cannot compute, or asked for a text longer than 32768 characters, gives #VALUE! with the code value, never #ERROR!, and a text of exactly 32768 characters is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget at version 1
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: padding, digits and repeats past the text cap and codes no character has are written
      // THEN: each gives #VALUE! with the code value, and the text at the cap is computed
      await expectFunctionBoundsGiveValueErrors(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-057: every change reads every formula of the document and their reading counts in its steps: once the formulas held are too long to read within the ceiling, a change adding more is refused whole, while a change clearing some is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget at version 1
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: five changes add twenty long formulas each, then a sixth, then one clearing twenty
      // THEN: the five are stored, the sixth is refused with sheet-max-steps, the clearing one is stored
      await expectEveryFormulaReadByEveryChange(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-058: INDEX counts rows and columns from 1: it reads a cell of a range by its row, and by its row and column, gives #REF! past the range and #VALUE! for a whole row or column, while AT keeps counting from 0',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget with its amounts in B2:B4
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: formulas read the budget through INDEX and AT
      // THEN: INDEX counts from 1, AT from 0
      await expectIndexCountsFromOne(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-059: a comparison between a number, a text and a boolean orders them instead of failing and never finds them equal, and a function called with the wrong number of arguments gives #N/A, shown on the grid with its reason',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget holding texts, numbers and a boolean
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: formulas compare them and call functions with the wrong number of arguments
      // THEN: the comparisons are ordered, the calls give #N/A, and the grid says why
      await expectKindsOrderedAndArgumentsCounted(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-075: a named range is read in place of its range in any letter case, its formulas are computed again when one of its cells or its range changes, and a removed name gives #NAME?, through the operations endpoint and on the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget whose amounts, rate and rent Inès names
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: the names are read, a cell of them changes, then a name is narrowed and another removed
      // THEN: each formula reads the range, is computed again, and a removed name is #NAME? on the record and the grid
      await expectNamedRangesRead(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-076: a named function is called with one argument per placeholder, reads named ranges, calls other functions and itself, is computed again when a range it reads changes, and gives #N/A for a wrong count of arguments',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget with a VAT rate named vat_rate
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: VAT functions are defined and called, then the rate changes
      // THEN: each call is computed, a wrong count is #N/A, and the calls reading the rate are computed again
      await expectNamedFunctionsCalled(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-077: an error given to a named function passes through to its result unless the function catches it, calls nested past 32 give #NUM!, and a function can reach neither a field of the record nor anything outside its document',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget titled Q4 office
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: functions dividing, catching, recursing and reaching for the record are called
      // THEN: errors pass through or are caught, the 33rd open call is #NUM!, and nothing reads the record
      await expectFunctionErrorsAndDepth(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-078: a definition named like a cell, like TRUE, or like a built-in function, two definitions sharing a name, and a function reading a cell or that cannot be read are each refused whole with their code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget at version 1
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: each refused kind of definition is written, then two allowed ones
      // THEN: each is refused with its code and nothing is stored, and the allowed ones are kept and computed
      await expectDefinitionsRefused(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-079: a named range of 100000 cells is kept and one of 100001 refused, a function over 8192 characters is refused for its length, and a change whose functions would compute more than 1000000 steps is refused whole',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget grown to 10,000 rows
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: names at and past the range ceiling, a long function and a doubling recursion are written
      // THEN: the name at the bound is kept, the others are refused with their code, and nothing of them is stored
      await expectDefinitionCeilings(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-080: while a document holds a named range its rows, columns and sheets cannot be moved, a named function alone blocks nothing, and a change to the definitions made on an older version is answered 409',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget holding a named function, then a named range
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: rows are inserted, the sheet renamed, and definitions sent on an older version
      // THEN: moves are refused while a name is held, a late change to the definitions is 409, and removing the names frees the rows
      await expectNamesHoldStructure(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-081: a function mentioning a name defined after it reads that name from then on: the cells calling it are computed again when the name is added, when its cells change and when it is removed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a budget holding a function that mentions a rate no name defines yet
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })
      // WHEN: the rate is named, its cell changes, then the name is removed
      // THEN: the cell calling the function follows each change
      await expectNameDefinedAfterItsFunction(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-FORMULAS-REGRESSION: a developer’s budget computes its totals, shows its mistakes and its circles, reads another sheet, is held to its ceilings and reads nothing outside its document',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: one boot of the budget desk serves every step
      const desk = await openFormulaDesk({
        ...{ page, request, startServerWithSchema, createAuthenticatedAdmin },
      })

      await test.step('APP-PAGES-SHEET-050: errors are stored as error values and shown with their reason', async () => {
        await expectErrorValuesStored(desk)
      })

      await test.step('APP-PAGES-SHEET-051: a circle shows #REF! as a circle until it is broken', async () => {
        await expectCircleShownAsCircle(desk)
      })

      await test.step('APP-PAGES-SHEET-052: another sheet is read by its name, a missing one is #REF!', async () => {
        await expectOtherSheetsRead(desk)
      })

      await test.step('APP-PAGES-SHEET-053: the formula ceilings and the step ceiling refuse a change whole', async () => {
        await expectFormulaCeilingsRefuse(desk)
      })

      await test.step('APP-PAGES-SHEET-054: a formula reads nothing outside its document', async () => {
        await expectFormulaReadsOnlyItsDocument(desk)
      })

      await test.step('APP-PAGES-SHEET-055: the texts a formula builds and reads count in a change’s steps', async () => {
        await expectTextCountsInSteps(desk)
      })

      await test.step('APP-PAGES-SHEET-056: a function it cannot compute gives #VALUE!, never #ERROR!', async () => {
        await expectFunctionBoundsGiveValueErrors(desk)
      })

      await test.step('APP-PAGES-SHEET-057: every change reads every formula the document holds', async () => {
        await expectEveryFormulaReadByEveryChange(desk)
      })

      await test.step('APP-PAGES-SHEET-058: INDEX counts from 1, AT from 0', async () => {
        await expectIndexCountsFromOne(desk)
      })

      await test.step('APP-PAGES-SHEET-059: values of two kinds are ordered, a wrong count of arguments is #N/A', async () => {
        await expectKindsOrderedAndArgumentsCounted(desk)
      })

      await test.step('APP-PAGES-SHEET-075: a named range is read in place of its range and computed again', async () => {
        await expectNamedRangesRead(desk)
      })

      await test.step('APP-PAGES-SHEET-076: a named function is called with its arguments and computed again', async () => {
        await expectNamedFunctionsCalled(desk)
      })

      await test.step('APP-PAGES-SHEET-077: an error passes through a function, the 33rd open call is #NUM!', async () => {
        await expectFunctionErrorsAndDepth(desk)
      })

      await test.step('APP-PAGES-SHEET-078: a definition named like a cell or a built-in is refused whole', async () => {
        await expectDefinitionsRefused(desk)
      })

      await test.step('APP-PAGES-SHEET-079: the range, length and step ceilings hold the definitions', async () => {
        await expectDefinitionCeilings(desk)
      })

      await test.step('APP-PAGES-SHEET-080: a named range holds moves, a late change to the definitions is 409', async () => {
        await expectNamesHoldStructure(desk)
      })

      await test.step('APP-PAGES-SHEET-081: a function reads a name defined after it from then on', async () => {
        await expectNameDefinedAfterItsFunction(desk)
      })
    }
  )
})
