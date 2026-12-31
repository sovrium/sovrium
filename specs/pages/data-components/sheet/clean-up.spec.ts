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
 * E2E Tests for a sheet's data clean-up, goal seek and spelling
 *
 * Source: docs/user-stories/as-developer/pages/data-components/sheet/clean-up.md
 * User Story: US-PAGES-DATA-COMPONENTS-SHEET-CLEAN-UP
 * Schema: src/domain/models/app/tables/fields/field-types/advanced/sheet-field-operations.ts
 * Wire: src/domain/models/api/tables/operations.ts
 *
 * One app, one table: Camille keeps each event's guest list in a `guests` sheet field and cleans
 * what she imports into it, through the operations endpoint and from the grid's Data menu. Théo, a
 * member, may read the lists but not change them. Goal seek works a meetup's ticket price back from
 * the profit Camille wants.
 */

const ADMIN = { email: 'camille.roux@guest-desk.example', password: 'GuestDesk-Camille-2026!' }
const MEMBER = { email: 'theo.martin@guest-desk.example', password: 'GuestDesk-Theo-2026!' }

const GUEST_APP = {
  name: 'guest-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'guests', type: 'sheet' as const },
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
      id: 'events',
      name: 'events',
      path: '/events/:id',
      meta: { lang: 'en-US', title: 'Guest desk', description: 'An event’s guest list' },
      components: [
        {
          type: 'spreadsheet' as const,
          table: 'events',
          record: '$param.id',
          field: 'guests',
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
  readonly settings?: { readonly spellcheck?: boolean }
  readonly sheets: readonly {
    readonly id: string
    readonly cells: Readonly<Record<string, StoredCell>>
  }[]
}

/** A cell as a batch writes it: a value, or a formula. */
type CellInput = { readonly value: CellValue } | { readonly formula: string }

const OPERATIONS = '/sheets/guests/operations'

/** Sends one batch of operations made on `version` to an event's guest list. */
const sendBatch = (
  request: APIRequestContext,
  id: string,
  version: number,
  operations: readonly Record<string, unknown>[]
): Promise<APIResponse> =>
  request.post(`/api/tables/events/records/${id}${OPERATIONS}`, {
    data: { version, operations },
  })

/** Creates an event titled `title` and writes its first cells (version 1). */
async function seedEvent(
  request: APIRequestContext,
  cells: Readonly<Record<string, CellInput>>,
  title = 'Lyon meetup'
) {
  const created = await request.post('/api/tables/events/records', {
    data: { fields: { title } },
  })
  if (created.status() !== 201) throw new Error(`creating an event: ${created.status()}`)
  const id = String(((await created.json()) as { id: string | number }).id)
  const seeded = await sendBatch(request, id, 0, [{ op: 'setCells', sheet: 'sheet1', cells }])
  if (seeded.status() !== 200) throw new Error(`seeding the guest list: ${seeded.status()}`)
  return id
}

/** Text values, keyed by address, as a batch writes them. */
const texts = (cells: Readonly<Record<string, CellValue>>): Record<string, CellInput> =>
  Object.fromEntries(Object.entries(cells).map(([address, value]) => [address, { value }]))

/** Reads an event's guest list through the records API. */
async function readDocument(request: APIRequestContext, id: string) {
  const read = await request.get(`/api/tables/events/records/${id}`)
  if (read.status() !== 200) throw new Error(`reading the event: ${read.status()}`)
  return ((await read.json()) as { fields: { guests: StoredDocument } }).fields.guests
}

/** The cells of the first sheet of a stored document. */
const cellsOf = (document: StoredDocument) => {
  const sheet = document.sheets.find((candidate) => candidate.id === 'sheet1')
  if (sheet === undefined) throw new Error('no sheet1 in the document')
  return sheet.cells
}

/** The values of the first sheet, by address: what a reader of the list sees. */
const valuesOf = (document: StoredDocument) =>
  Object.fromEntries(Object.entries(cellsOf(document)).map(([address, cell]) => [address, cell.v]))

/** The cells a batch's answer carries for the first sheet, by address. */
const answered = async (response: APIResponse) =>
  ((await response.json()) as { cells: Record<string, Record<string, StoredCell | null>> }).cells[
    'sheet1'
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

/** The spreadsheet component on the page. */
const sheetOn = (page: Page) => page.locator('[data-component-type="spreadsheet"]')

/** A cell of the grid on the page, by address. */
const gridCell = (page: Page, address: string) =>
  sheetOn(page).locator(`[role="gridcell"][data-address="${address}"]`)

/** The next batch the page stores. */
const nextStoredBatch = (page: Page) =>
  page.waitForResponse(
    (response) =>
      response.url().includes(OPERATIONS) &&
      response.request().method() === 'POST' &&
      response.status() === 200
  )

interface GuestDesk {
  readonly page: Page
  readonly request: APIRequestContext
  readonly as: (who: 'admin' | 'member') => Promise<void>
}

interface DeskFixtures {
  readonly page: Page
  readonly request: APIRequestContext
  readonly startServerWithSchema: (
    app: typeof GUEST_APP,
    options: { readonly env: Readonly<Record<string, string>> }
  ) => Promise<unknown>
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
 * Boots the guest desk, enrols Théo (member) then Camille (admin), and answers
 * a switch between them: a sign-in per switch would run into the sign-in rate
 * limit. Ends as Camille.
 */
async function openGuestDesk(fixtures: DeskFixtures): Promise<GuestDesk> {
  const { page } = fixtures
  // Every criterion runs in the regression's one boot, past the default write budget of a window
  await fixtures.startServerWithSchema(GUEST_APP, { env: { RATE_LIMIT_WRITES: '1000' } })
  await fixtures.createAuthenticatedMember({ ...MEMBER, name: 'Théo Martin' })
  const memberCookies = await page.context().cookies()
  await fixtures.createAuthenticatedAdmin({ ...ADMIN, name: 'Camille Roux' })
  const adminCookies = await page.context().cookies()
  const as = async (who: 'admin' | 'member') => {
    await page.context().clearCookies()
    await page.context().addCookies(who === 'admin' ? adminCookies : memberCookies)
  }
  return { page, request: fixtures.request, as }
}

/** APP-PAGES-SHEET-060. */
async function expectSplitAtSemicolon({ request }: GuestDesk) {
  // GIVEN: a guest list imported as one text per guest in column A, with notes beside some
  const id = await seedEvent(request, {
    ...texts({
      A1: 'Imported',
      A2: 'Lefèvre;Camille;Lyon;2026',
      B2: 'old',
      A3: 'Okafor;Ngozi;Lagos;TRUE',
      A4: 'Haddad;Omar',
      C4: 'kept',
      A5: 'No separator here',
      B5: 'note',
      A6: 42,
      B7: 'beside formula',
      A8: 'Ito;;Osaka;-3.5',
      B8: 'old',
      A9: 'Silva; Ana',
    }),
    A7: { formula: '=1+1' },
  })

  // WHEN: Camille splits A2:A9 at the semicolon into four columns
  const split = await sendBatch(request, id, 1, [
    { op: 'splitText', sheet: 'sheet1', range: 'A2:A9', separator: 'semicolon', columns: 4 },
  ])

  // THEN: the change is stored, and each text's pieces fill its cell and the cells to its right
  expect(split.status()).toBe(200)
  const document = await readDocument(request, id)
  expect(document.version).toBe(2)
  expect(valuesOf(document)).toEqual({
    A1: 'Imported',
    // a number and a boolean are typed, every other piece stays text
    A2: 'Lefèvre',
    B2: 'Camille',
    C2: 'Lyon',
    D2: 2026,
    A3: 'Okafor',
    B3: 'Ngozi',
    C3: 'Lagos',
    D3: true,
    // two pieces leave the cells they do not reach as they were
    A4: 'Haddad',
    B4: 'Omar',
    C4: 'kept',
    // a text without the separator, a number and a formula cell are left as they are
    A5: 'No separator here',
    B5: 'note',
    A6: 42,
    A7: 2,
    B7: 'beside formula',
    // an empty piece empties its cell
    A8: 'Ito',
    C8: 'Osaka',
    D8: -3.5,
    // a piece keeps its spaces
    A9: 'Silva',
    B9: ' Ana',
  })
  expect(cellsOf(document)['A7']).toEqual({ v: 2, f: '=1+1' })

  // AND: the answer carries the cell the empty piece emptied
  expect((await answered(split))['B8']).toBeNull()
}

/** APP-PAGES-SHEET-061. */
async function expectDetectedAndCustomSeparators({ request }: GuestDesk) {
  // GIVEN: a list holding colours, a route and a text of three comma-separated pieces
  const id = await seedEvent(
    request,
    texts({
      A2: 'Ana',
      B2: 'Silva',
      F2: 'red,green;blue',
      F3: 'one,two',
      F4: 'solo',
      H2: 'Paris - Lyon - Nice',
      K2: 'a,b,c',
    })
  )

  // WHEN: Camille splits F2:F4 at a detected separator and H2 at " - ", in one change
  const split = await sendBatch(request, id, 1, [
    { op: 'splitText', sheet: 'sheet1', range: 'F2:F4', separator: 'detect', columns: 2 },
    {
      op: 'splitText',
      sheet: 'sheet1',
      range: 'H2',
      separator: 'custom',
      custom: ' - ',
      columns: 3,
    },
  ])

  // THEN: the comma, found in the most cells, is detected, and the custom separator is cut at
  expect(split.status()).toBe(200)
  const values = valuesOf(await readDocument(request, id))
  expect(values).toMatchObject({
    F2: 'red',
    G2: 'green;blue',
    F3: 'one',
    G3: 'two',
    F4: 'solo',
    H2: 'Paris',
    I2: 'Lyon',
    J2: 'Nice',
  })
  expect(values).not.toHaveProperty('G4')

  // WHEN: she splits a range two columns wide
  const wide = await sendBatch(request, id, 2, [
    { op: 'splitText', sheet: 'sheet1', range: 'A2:B3', separator: 'comma', columns: 2 },
  ])

  // THEN: the change is refused whole with its code, naming the range
  expect(wide.status()).toBe(400)
  const wideRefusal = await refusal(wide)
  expect(wideRefusal.codes).toEqual(['sheet-split-one-column'])
  expect(wideRefusal.text).toContain('Text is split one column at a time; A2:B3 spans 2 columns')

  // WHEN: she splits K2, which holds three pieces, into two columns
  const narrow = await sendBatch(request, id, 2, [
    { op: 'splitText', sheet: 'sheet1', range: 'K2', separator: 'comma', columns: 2 },
  ])

  // THEN: the change is refused whole with its code, naming the cell
  expect(narrow.status()).toBe(400)
  const narrowRefusal = await refusal(narrow)
  expect(narrowRefusal.codes).toEqual(['sheet-split-columns'])
  expect(narrowRefusal.text).toContain(
    'Cell K2 splits into more than 2 pieces, the columns the operation names'
  )

  // AND: the document stays as it was
  const after = await readDocument(request, id)
  expect(after.version).toBe(2)
  expect(valuesOf(after)['K2']).toBe('a,b,c')
  expect(valuesOf(after)).not.toHaveProperty('L2')
}

/** APP-PAGES-SHEET-062. */
async function expectDuplicatesRemoved({ request }: GuestDesk) {
  // GIVEN: a list of attendees under a header row, two of them twice under another spelling,
  // an empty row, notes in column E and a total in D9 reading the amounts
  const id = await seedEvent(request, {
    ...texts({
      A1: 'Name',
      B1: 'Email',
      C1: 'Amount',
      A2: 'Ana Silva',
      B2: 'ana@silva.example',
      C2: 120,
      A3: 'Omar Haddad',
      B3: 'omar@haddad.example',
      C3: 80,
      A4: 'Ana S.',
      B4: 'ANA@silva.example',
      C4: 120,
      E4: 'paid by card',
      A6: 'Ngozi Okafor',
      B6: 'ngozi@okafor.example',
      C6: 95,
      A7: 'Omar H.',
      B7: 'omar@haddad.example',
      C7: 80,
      E7: 'late',
    }),
    D9: { formula: '=SUM(C2:C7)' },
  })
  expect(cellsOf(await readDocument(request, id))['D9']).toEqual({ v: 495, f: '=SUM(C2:C7)' })

  // WHEN: Camille removes the duplicates of A1:C7 under its header row, comparing the emails
  const removed = await sendBatch(request, id, 1, [
    {
      op: 'removeDuplicates',
      sheet: 'sheet1',
      range: 'A1:C7',
      header: true,
      columns: ['B'],
    },
  ])

  // THEN: the rows repeating an email above them, letter case ignored, are removed, the rows
  // kept move up in their order, the empty row is kept, and the rows left at the bottom empty
  expect(removed.status()).toBe(200)
  expect(valuesOf(await readDocument(request, id))).toEqual({
    A1: 'Name',
    B1: 'Email',
    C1: 'Amount',
    A2: 'Ana Silva',
    B2: 'ana@silva.example',
    C2: 120,
    A3: 'Omar Haddad',
    B3: 'omar@haddad.example',
    C3: 80,
    A5: 'Ngozi Okafor',
    B5: 'ngozi@okafor.example',
    C5: 95,
    // the notes outside the range's columns stay on their rows
    E4: 'paid by card',
    E7: 'late',
    // the total reading the range is computed again
    D9: 295,
  })

  // AND: the answer carries the total and the emptied cells
  const cells = await answered(removed)
  expect(cells['D9']).toEqual({ v: 295, f: '=SUM(C2:C7)' })
  expect(cells['A7']).toBeNull()
}

/** APP-PAGES-SHEET-063. */
async function expectFormulaRangesRefused({ request }: GuestDesk) {
  // GIVEN: a team list whose column C holds two budgets and their total in C5
  const id = await seedEvent(request, {
    ...texts({
      A1: 'Team',
      B1: 'Lead',
      A2: 'Ops',
      B2: 'Ines',
      C2: 10,
      A3: 'Ops',
      B3: 'Ines',
      C3: 20,
      A4: 'Sales',
      B4: 'Omar',
      A6: '  padded  ',
    }),
    C5: { formula: '=C2+C3' },
  })

  // WHEN: Camille removes the duplicates of A1:C6, then randomizes it, a range holding C5
  const dedupe = await sendBatch(request, id, 1, [
    { op: 'removeDuplicates', sheet: 'sheet1', range: 'A1:C6', header: true },
  ])
  const shuffle = await sendBatch(request, id, 1, [
    { op: 'randomizeRange', sheet: 'sheet1', range: 'A1:C6', seed: 1 },
  ])

  // THEN: both are refused whole with the code, naming the formula's cell
  for (const response of [dedupe, shuffle]) {
    expect(response.status()).toBe(400)
    const refused = await refusal(response)
    expect(refused.codes).toEqual(['sheet-range-holds-formula'])
    expect(refused.text).toContain('Range A1:C6 holds a formula (C5)')
  }
  expect((await readDocument(request, id)).version).toBe(1)

  // WHEN: she removes the duplicates of A1:B6 beside the formula and trims A1:C6 over it
  const beside = await sendBatch(request, id, 1, [
    { op: 'removeDuplicates', sheet: 'sheet1', range: 'A1:B6', header: true },
    { op: 'trimWhitespace', sheet: 'sheet1', range: 'A1:C6' },
  ])

  // THEN: both apply, and the formula and the cells of column C stay where they are
  expect(beside.status()).toBe(200)
  const document = await readDocument(request, id)
  expect(valuesOf(document)).toEqual({
    A1: 'Team',
    B1: 'Lead',
    A2: 'Ops',
    B2: 'Ines',
    A3: 'Sales',
    B3: 'Omar',
    A5: 'padded',
    C2: 10,
    C3: 20,
    C5: 30,
  })
  expect(cellsOf(document)['C5']).toEqual({ v: 30, f: '=C2+C3' })
}

/** APP-PAGES-SHEET-064. */
async function expectWhitespaceTrimmed({ request }: GuestDesk) {
  // GIVEN: guests typed with stray spaces, a no-break space, a line break and a tab,
  // a text of spaces alone, a number and a formula measuring the first name
  const id = await seedEvent(request, {
    ...texts({
      A1: 'Guests',
      A2: '  Camille   Lefèvre ',
      A3: ' Lyon ',
      A4: 'Line one  \n   line two',
      A5: '   ',
      A6: 42,
      A8: 'Tab\t\there',
      B2: '  outside  ',
    }),
    A7: { formula: '=LEN(A2)' },
  })
  expect(cellsOf(await readDocument(request, id))['A7']).toEqual({ v: 20, f: '=LEN(A2)' })

  // WHEN: Camille trims the whitespace of A1:A8
  const trimmed = await sendBatch(request, id, 1, [
    { op: 'trimWhitespace', sheet: 'sheet1', range: 'A1:A8' },
  ])

  // THEN: each text loses its spaces at both ends and keeps one space, or one line break, inside
  expect(trimmed.status()).toBe(200)
  const document = await readDocument(request, id)
  expect(valuesOf(document)).toEqual({
    A1: 'Guests',
    A2: 'Camille Lefèvre',
    A3: 'Lyon',
    A4: 'Line one\nline two',
    // the number is left as it is, the formula too, computed again from the trimmed name
    A6: 42,
    A7: 15,
    A8: 'Tab here',
    // a cell outside the range keeps its spaces
    B2: '  outside  ',
  })
  expect(cellsOf(document)['A7']).toEqual({ v: 15, f: '=LEN(A2)' })

  // AND: the text of spaces alone emptied its cell
  expect((await answered(trimmed))['A5']).toBeNull()
}

/** Six speakers in A2:B7, each with a slot number, and their rooms in column C. */
const SPEAKERS = texts({
  A1: 'Speaker',
  B1: 'Slot',
  C1: 'Room',
  ...Object.fromEntries(
    [1, 2, 3, 4, 5, 6].flatMap((n) => [
      [`A${n + 1}`, `Speaker ${n}`],
      [`B${n + 1}`, n],
      [`C${n + 1}`, `Room ${n}`],
    ])
  ),
})

/** The speaker and slot of each row of A2:B7, top to bottom. */
const orderOf = (values: Readonly<Record<string, unknown>>) =>
  [2, 3, 4, 5, 6, 7].map((row) => [values[`A${row}`], values[`B${row}`]])

/** APP-PAGES-SHEET-065. */
async function expectRangeRandomizedBySeed({ request }: GuestDesk) {
  // GIVEN: two events with the same six speakers
  const first = await seedEvent(request, SPEAKERS, 'Lyon meetup')
  const second = await seedEvent(request, SPEAKERS, 'Lyon meetup, second day')

  // WHEN: Camille randomizes A2:B7 of each with the seed 20261116
  for (const id of [first, second]) {
    const shuffled = await sendBatch(request, id, 1, [
      { op: 'randomizeRange', sheet: 'sheet1', range: 'A2:B7', seed: 20_261_116 },
    ])
    expect(shuffled.status()).toBe(200)
  }

  // THEN: the rows come out as rows 5, 3, 4, 6, 1 and 2, each speaker keeping its slot
  const values = valuesOf(await readDocument(request, first))
  expect(orderOf(values)).toEqual([
    ['Speaker 5', 5],
    ['Speaker 3', 3],
    ['Speaker 4', 4],
    ['Speaker 6', 6],
    ['Speaker 1', 1],
    ['Speaker 2', 2],
  ])
  // AND: the header and the rooms, outside the range, do not move
  expect(values['A1']).toBe('Speaker')
  expect([2, 3, 4, 5, 6, 7].map((row) => values[`C${row}`])).toEqual([
    'Room 1',
    'Room 2',
    'Room 3',
    'Room 4',
    'Room 5',
    'Room 6',
  ])

  // AND: the same seed gave the same order on the other event
  expect(orderOf(valuesOf(await readDocument(request, second)))).toEqual(orderOf(values))

  // WHEN: a third event is randomized with the seed 7
  const third = await seedEvent(request, SPEAKERS, 'Lyon meetup, third day')
  const other = await sendBatch(request, third, 1, [
    { op: 'randomizeRange', sheet: 'sheet1', range: 'A2:B7', seed: 7 },
  ])

  // THEN: its rows come out in that seed's order: 5, 2, 3, 4, 6, 1
  expect(other.status()).toBe(200)
  expect(orderOf(valuesOf(await readDocument(request, third)))).toEqual([
    ['Speaker 5', 5],
    ['Speaker 2', 2],
    ['Speaker 3', 3],
    ['Speaker 4', 4],
    ['Speaker 6', 6],
    ['Speaker 1', 1],
  ])
}

/** Ten thousand cells, A1:J1000, each holding its own address in words. */
const TEN_THOUSAND_CELLS = texts(
  Object.fromEntries(
    Array.from({ length: 1000 }, (_row, r) =>
      'ABCDEFGHIJ'.split('').map((column) => [`${column}${r + 1}`, `row ${r + 1} ${column}`])
    ).flat()
  )
)

/** `count` trims of the whole attendance sheet. */
const trims = (count: number) =>
  Array.from({ length: count }, () => ({
    op: 'trimWhitespace',
    sheet: 'sheet1',
    range: 'A1:J1000',
  }))

/** APP-PAGES-SHEET-066. */
async function expectCleanUpCharged({ request }: GuestDesk) {
  // GIVEN: an attendance sheet of 10000 cells, A1:J1000, holding 88930 characters of text
  const id = await seedEvent(request, TEN_THOUSAND_CELLS, 'Annual conference')

  // WHEN: Camille sends 40 trims of the whole sheet in one change, each charged
  // 10000 cells and one more for every 32 of its characters (2780): 12780
  const tooMuch = await sendBatch(request, id, 1, trims(40))

  // THEN: it is refused whole with sheet-max-work, the sentence counting the cells and the text
  expect(tooMuch.status()).toBe(400)
  const refused = await refusal(tooMuch)
  expect(refused.codes).toEqual(['sheet-max-work'])
  expect(refused.text).toContain(
    "A batch may reach at most 500000 cells; this one would reach 511200 (0 operations that move cells and 40 that clear or clean them, in a document of 10000 cells; each that splits, trims or removes duplicates also counts one cell for every 32 of the document's 88930 characters of text)"
  )
  expect((await readDocument(request, id)).version).toBe(1)

  // WHEN: she sends 39, charged 498420
  const enough = await sendBatch(request, id, 1, trims(39))

  // THEN: the change is stored
  expect(enough.status()).toBe(200)
  expect((await readDocument(request, id)).version).toBe(2)

  // WHEN: she splits A1:A1000 into 1000 columns, pieces that could write 999000 cells
  const wide = await sendBatch(request, id, 2, [
    { op: 'splitText', sheet: 'sheet1', range: 'A1:A1000', separator: 'space', columns: 1000 },
  ])

  // THEN: it is refused with sheet-max-cells before a cell is read, and nothing is stored
  expect(wide.status()).toBe(400)
  const tooManyCells = await refusal(wide)
  expect(tooManyCells.codes).toEqual(['sheet-max-cells'])
  expect(tooManyCells.text).toContain(
    "A batch writes at most 50000 cells, the field's maxCells; this one writes 999000"
  )
  const after = await readDocument(request, id)
  expect(after.version).toBe(2)
  expect(valuesOf(after)['A1']).toBe('row 1 A')
}

/** APP-PAGES-SHEET-067. */
async function expectSpellingSwitched({ page, request, as }: GuestDesk) {
  // GIVEN: Camille on a new guest list's page
  const id = await seedEvent(request, texts({ A1: 'Guests', A2: 'Camille Roux' }))
  await page.goto(`/events/${id}`)
  const component = sheetOn(page)
  const formulaBar = component.getByRole('textbox', { name: 'Formula bar' })
  await expect(gridCell(page, 'A2')).toHaveText('Camille Roux')

  // WHEN: she types a text into the Formula bar for A3
  await gridCell(page, 'A3').click()
  await formulaBar.fill('Ngozi Okafr')

  // THEN: the browser's spell checker marks it, and never a formula or the Name box
  await expect(formulaBar).toHaveAttribute('spellcheck', 'true')
  await formulaBar.fill('=LEN(A2)')
  await expect(formulaBar).toHaveAttribute('spellcheck', 'false')
  await expect(component.getByRole('textbox', { name: 'Name box' })).toHaveAttribute(
    'spellcheck',
    'false'
  )
  await page.keyboard.press('Escape')

  // WHEN: she switches Spelling suggestions off from the Data menu
  await component.getByRole('button', { name: 'Data', exact: true }).click()
  const spelling = page.getByRole('menuitemcheckbox', { name: 'Spelling suggestions' })
  await expect(spelling).toHaveAttribute('aria-checked', 'true')
  const saved = nextStoredBatch(page)
  await spelling.click()
  await saved

  // THEN: the switch shows off, the change is saved, and the document keeps the setting
  await expect(spelling).toHaveAttribute('aria-checked', 'false')
  await expect(component.locator('[data-slot="spreadsheet-save-status"]')).toHaveText('Saved.')
  const document = await readDocument(request, id)
  expect(document.version).toBe(2)
  expect(document.settings).toEqual({ spellcheck: false })

  // AND: after a reload, text typed into the Formula bar is not checked
  await page.reload()
  await gridCell(page, 'A3').click()
  await formulaBar.fill('Ngozi Okafr')
  await expect(formulaBar).toHaveAttribute('spellcheck', 'false')
  await page.keyboard.press('Escape')

  // WHEN: she switches them on again through the API
  const on = await sendBatch(request, id, 2, [
    { op: 'setSettings', settings: { spellcheck: true } },
  ])
  expect(on.status()).toBe(200)

  // AND: Théo, who may read the list but not change it, tries to switch them off
  await as('member')
  const fromMember = await sendBatch(request, id, 3, [
    { op: 'setSettings', settings: { spellcheck: false } },
  ])

  // THEN: the endpoint answers 404, and the setting stays on
  expect(fromMember.status()).toBe(404)
  const kept = await readDocument(request, id)
  expect(kept.version).toBe(3)
  expect(kept.settings).toEqual({ spellcheck: true })
  await as('admin')
}

/** APP-PAGES-SHEET-068. */
async function expectDuplicatesRemovedFromTheGrid({ page, request, as }: GuestDesk) {
  // GIVEN: a list of six attendees under a header, two of them twice
  const id = await seedEvent(
    request,
    texts({
      A1: 'Name',
      B1: 'Email',
      A2: 'Ana Silva',
      B2: 'ana@silva.example',
      A3: 'Omar Haddad',
      B3: 'omar@haddad.example',
      A4: 'Ana S.',
      B4: 'ANA@silva.example',
      A5: 'Ngozi Okafor',
      B5: 'ngozi@okafor.example',
      A6: 'Omar H.',
      B6: 'omar@haddad.example',
      A7: 'Inès Morel',
      B7: 'ines@morel.example',
    })
  )
  await page.goto(`/events/${id}`)
  const component = sheetOn(page)
  await expect(gridCell(page, 'A2')).toHaveText('Ana Silva')

  // WHEN: Camille selects A2 and opens Remove duplicates from the Data menu with the keyboard
  await gridCell(page, 'A2').click()
  const data = component.getByRole('button', { name: 'Data', exact: true })
  await data.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.getByRole('menuitem', { name: 'Remove duplicates…' }).click()

  // THEN: the dialog proposes the cells in use, and every column of the range to compare
  const dialog = page.getByRole('dialog', { name: 'Remove duplicates' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Range' })).toHaveValue('A1:B7')
  await expect(dialog.getByRole('checkbox', { name: 'Column A' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: 'Column B' })).toBeChecked()

  // WHEN: she compares the emails alone, under the header row, and removes the duplicates
  await dialog.getByRole('checkbox', { name: 'The range has a header row' }).check()
  await dialog.getByRole('checkbox', { name: 'Column A' }).uncheck()
  const saved = nextStoredBatch(page)
  await dialog.getByRole('button', { name: 'Remove duplicates' }).click()
  await saved

  // THEN: the status line says how many rows were removed and how many are left
  await expect(component.locator('[data-slot="spreadsheet-save-status"]')).toHaveText(
    'Saved. Duplicate rows removed: 2. Rows left: 4.'
  )
  // AND: the grid shows the rows kept, moved up, and the keyboard is back on the Data button
  await expect(dialog).toBeHidden()
  await expect(data).toBeFocused()
  await expect(gridCell(page, 'A3')).toHaveText('Omar Haddad')
  await expect(gridCell(page, 'A4')).toHaveText('Ngozi Okafor')
  await expect(gridCell(page, 'A5')).toHaveText('Inès Morel')
  await expect(gridCell(page, 'A6')).toHaveText('')
  const values = valuesOf(await readDocument(request, id))
  expect(values).not.toHaveProperty('A6')
  expect(values).not.toHaveProperty('A7')

  // WHEN: on a phone, she opens the dialog again, then presses Escape
  await page.setViewportSize({ width: 375, height: 800 })
  await data.click()
  await page.getByRole('menuitem', { name: 'Remove duplicates…' }).click()

  // THEN: the dialog fits the screen, and Escape closes it, giving the keyboard back to Data
  await expect(dialog).toBeInViewport({ ratio: 1 })
  const box = await dialog.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(375)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(data).toBeFocused()
  await page.setViewportSize({ width: 1280, height: 800 })

  // WHEN: Théo, who may read the list but not change it, opens it
  await as('member')
  await page.goto(`/events/${id}`)

  // THEN: he reads the list, and there is no Data menu
  await expect(gridCell(page, 'A2')).toHaveText('Ana Silva')
  await expect(component.getByRole('button', { name: 'Data', exact: true })).toHaveCount(0)
  await as('admin')
}

/** A transcript of 400000 characters: one cell's text. */
const TRANSCRIPT = 'x '.repeat(200_000)

/**
 * Creates the archive of four transcripts in A1:A4 (1600000 characters, charged
 * 50000 cells), one cell per batch since a request body holds at most about a
 * megabyte, and `last` beside the fourth: the document is at version 4.
 */
async function seedTranscripts(
  request: APIRequestContext,
  last: Readonly<Record<string, CellInput>> = {}
) {
  const id = await seedEvent(request, { A1: { value: TRANSCRIPT } }, 'Transcripts')
  for (const row of [2, 3, 4]) {
    const cells = { [`A${row}`]: { value: TRANSCRIPT }, ...(row === 4 ? last : {}) }
    const written = await sendBatch(request, id, row - 1, [
      { op: 'setCells', sheet: 'sheet1', cells },
    ])
    if (written.status() !== 200) throw new Error(`writing transcript ${row}: ${written.status()}`)
  }
  return id
}

/** `count` copies of one operation. */
const repeated = (count: number, operation: Record<string, unknown>) =>
  Array.from({ length: count }, () => operation)

/** The text clause of the work sentence, for a document holding `characters` characters. */
const textClause = (characters: number) =>
  `each that splits, trims or removes duplicates also counts one cell for every 32 of the document's ${characters} characters of text)`

/** APP-PAGES-SHEET-069. */
async function expectCleanUpTextCharged({ request }: GuestDesk) {
  // GIVEN: an archive of four pasted transcripts, 400000 characters each, in A1:A4
  const id = await seedTranscripts(request)
  const trim = { op: 'trimWhitespace', sheet: 'sheet1', range: 'A1:A4' }
  const dedupe = { op: 'removeDuplicates', sheet: 'sheet1', range: 'A1:A4' }

  // WHEN: Camille sends ten trims of A1:A4, each charged 4 cells and 50000 for the text
  const tenTrims = await sendBatch(request, id, 4, repeated(10, trim))

  // THEN: the change is refused whole with sheet-max-work, charged 500040 before any trim runs
  expect(tenTrims.status()).toBe(400)
  const refused = await refusal(tenTrims)
  expect(refused.codes).toEqual(['sheet-max-work'])
  expect(refused.text).toContain(
    `A batch may reach at most 500000 cells; this one would reach 500040 (0 operations that move cells and 10 that clear or clean them, in a document of 4 cells; ${textClause(1_600_000)}`
  )

  // WHEN: she sends ten removals of duplicates of the same range
  const dedupes = await sendBatch(request, id, 4, repeated(10, dedupe))

  // THEN: they are charged the same and refused the same way
  expect(dedupes.status()).toBe(400)
  const dedupeRefusal = await refusal(dedupes)
  expect(dedupeRefusal.codes).toEqual(['sheet-max-work'])
  expect(dedupeRefusal.text).toContain('this one would reach 500040')
  expect((await readDocument(request, id)).version).toBe(4)

  // WHEN: she sends nine trims, charged 450036
  const nine = await sendBatch(request, id, 4, repeated(9, trim))

  // THEN: the change is stored, each transcript without its trailing space
  expect(nine.status()).toBe(200)
  const trimmed = await readDocument(request, id)
  expect(trimmed.version).toBe(5)
  expect(valuesOf(trimmed)['A1']).toBe('x '.repeat(200_000).trimEnd())

  // WHEN: she shuffles A1:A4 a hundred times, a shuffle reading no text
  const shuffles = await sendBatch(
    request,
    id,
    5,
    Array.from({ length: 100 }, (_each, seed) => ({
      op: 'randomizeRange',
      sheet: 'sheet1',
      range: 'A1:A4',
      seed,
    }))
  )

  // THEN: the change, charged 8 per shuffle, is stored
  expect(shuffles.status()).toBe(200)
  expect((await readDocument(request, id)).version).toBe(6)
}

/** APP-PAGES-SHEET-070. */
async function expectRequestRefusalsBeforeCharges({ request }: GuestDesk) {
  // GIVEN: the four transcripts, and B1 measuring the first one
  const id = await seedTranscripts(request, { B1: { formula: '=LEN(A1)' } })
  const trim = { op: 'trimWhitespace', sheet: 'sheet1', range: 'A1:A4' }

  // WHEN: Camille sends ten trims of the transcripts, then a split over two columns
  const wide = await sendBatch(request, id, 4, [
    ...repeated(10, trim),
    { op: 'splitText', sheet: 'sheet1', range: 'A1:B4', separator: 'space', columns: 2 },
  ])

  // THEN: the split's shape refuses the change first, before its 500040 of work is counted
  expect(wide.status()).toBe(400)
  const shape = await refusal(wide)
  expect(shape.codes).toEqual(['sheet-split-one-column'])
  expect(shape.text).toContain('Text is split one column at a time; A1:B4 spans 2 columns')

  // WHEN: she sends nine trims, then a removal of duplicates over A1:B4, which holds B1's formula
  const last = await sendBatch(request, id, 4, [
    ...repeated(9, trim),
    { op: 'removeDuplicates', sheet: 'sheet1', range: 'A1:B4' },
  ])

  // THEN: the change is charged before any of it runs (450036 for the trims, 50005 for the
  // removal) and refused with sheet-max-work, not after the trims with the formula's refusal
  expect(last.status()).toBe(400)
  const charged = await refusal(last)
  expect(charged.codes).toEqual(['sheet-max-work'])
  expect(charged.text).toContain('this one would reach 500041')

  // AND (control): the removal alone is refused for the formula its range holds
  const alone = await sendBatch(request, id, 4, [
    { op: 'removeDuplicates', sheet: 'sheet1', range: 'A1:B4' },
  ])
  expect((await refusal(alone)).codes).toEqual(['sheet-range-holds-formula'])

  // AND: nothing was stored
  const document = await readDocument(request, id)
  expect(document.version).toBe(4)
  expect(cellsOf(document)['B1']).toEqual({ v: 400_000, f: '=LEN(A1)' })
}

/** APP-PAGES-SHEET-071. */
async function expectPiecesTypedWithoutLoss({ request }: GuestDesk) {
  // GIVEN: an export of customer records whose codes, phones and flags arrived in one cell
  const line =
    '0123;00;0;0.5;.5;1.;1e5;-0;-12.50;123456789012345;1234567890123456;TRUE;true;False;1.0;0.0;-3.25'
  const id = await seedEvent(request, texts({ A2: line, A3: line }), 'Customer import')

  // WHEN: Camille splits A2 at the semicolon, and A3 keeping every piece as text
  const split = await sendBatch(request, id, 1, [
    { op: 'splitText', sheet: 'sheet1', range: 'A2', separator: 'semicolon', columns: 17 },
    {
      op: 'splitText',
      sheet: 'sheet1',
      range: 'A3',
      separator: 'semicolon',
      columns: 17,
      asText: true,
    },
  ])

  // THEN: a piece becomes a number only when the number, written back, is the piece itself,
  // with at most 15 significant digits; only TRUE and FALSE become booleans; a leading zero,
  // a trailing zero in the fraction, a lone point, an exponent, a negative zero and a 16th
  // digit keep the piece as text
  expect(split.status()).toBe(200)
  const values = valuesOf(await readDocument(request, id))
  const row = (n: number) => 'ABCDEFGHIJKLMNOPQ'.split('').map((column) => values[`${column}${n}`])
  expect(row(2)).toEqual([
    '0123',
    '00',
    0,
    0.5,
    '.5',
    '1.',
    '1e5',
    '-0',
    '-12.50',
    123_456_789_012_345,
    '1234567890123456',
    true,
    'true',
    'False',
    '1.0',
    '0.0',
    -3.25,
  ])
  // AND: kept as text, every piece is the text it was
  expect(row(3)).toEqual(line.split(';'))
}

/** APP-PAGES-SHEET-072. */
async function expectSplitNeverReplacesFormula({ request }: GuestDesk) {
  // GIVEN: two guests to split, B2 holding a formula C5 reads, and B3 an old value
  const id = await seedEvent(request, {
    ...texts({ A2: 'Haddad;Omar', A3: 'Ito;Ken', B3: 'old' }),
    B2: { formula: '=1+1' },
    C5: { formula: '=B2*2' },
  })

  // WHEN: Camille splits A2:A3 at the semicolon into two columns
  const over = await sendBatch(request, id, 1, [
    { op: 'splitText', sheet: 'sheet1', range: 'A2:A3', separator: 'semicolon', columns: 2 },
  ])

  // THEN: the change is refused whole, naming the formula's cell and the text that would replace it
  expect(over.status()).toBe(400)
  const refused = await refusal(over)
  expect(refused.codes).toEqual(['sheet-split-over-formula'])
  expect(refused.text).toContain('Cell B2 holds a formula, which the pieces of A2 would replace')
  const kept = cellsOf(await readDocument(request, id))
  expect(kept['B2']).toEqual({ v: 2, f: '=1+1' })
  expect(kept['B3']).toEqual({ v: 'old' })

  // WHEN: she splits A3 alone, whose piece replaces a value
  const beside = await sendBatch(request, id, 1, [
    { op: 'splitText', sheet: 'sheet1', range: 'A3', separator: 'semicolon', columns: 2 },
  ])

  // THEN: it is stored, and the formula reading B2 still reads it
  expect(beside.status()).toBe(200)
  const after = cellsOf(await readDocument(request, id))
  expect(after['A3']).toEqual({ v: 'Ito' })
  expect(after['B3']).toEqual({ v: 'Ken' })
  expect(after['C5']).toEqual({ v: 4, f: '=B2*2' })
}

/** APP-PAGES-SHEET-073. */
async function expectUnicodeCompared({ request }: GuestDesk) {
  // GIVEN: streets, files and words pasted from several sources, and places with invisible ends
  const id = await seedEvent(request, {
    ...texts({
      A1: 'Street',
      A2: 'Straße',
      A3: 'STRASSE',
      A4: 'café',
      A5: 'café',
      A6: 'ﬁle',
      A7: 'file',
      A8: 'ẞ',
      A9: 'ß',
      A10: 'Οδός',
      A11: 'ΟΔΌΣ',
      B1: '​Lyon﻿',
      B2: 'Ly​on',
      B3: '⁠ Paris',
    }),
  })

  // WHEN: Camille splits A2 at half an emoji
  const half = await sendBatch(request, id, 1, [
    {
      op: 'splitText',
      sheet: 'sheet1',
      range: 'A2',
      separator: 'custom',
      custom: '\uD83D',
      columns: 2,
    },
  ])

  // THEN: the change is refused, and nothing is stored
  expect(half.status()).toBe(400)
  expect((await readDocument(request, id)).version).toBe(1)

  // WHEN: she removes the duplicates of A1:A11 under its header, then trims B1:B3
  const cleaned = await sendBatch(request, id, 1, [
    { op: 'removeDuplicates', sheet: 'sheet1', range: 'A1:A11', header: true },
    { op: 'trimWhitespace', sheet: 'sheet1', range: 'B1:B3' },
  ])

  // THEN: texts differing only by letter case, letter for letter, or by how an accent is
  // encoded are one text (café twice, ẞ and ß, ΟΔΌΣ and Οδός); a letter that is another
  // letter's spelled-out form is not (Straße and STRASSE, ﬁle and file); the zero-width
  // characters at the ends of a text go, and the one inside stays
  expect(cleaned.status()).toBe(200)
  expect(valuesOf(await readDocument(request, id))).toEqual({
    A1: 'Street',
    A2: 'Straße',
    A3: 'STRASSE',
    A4: 'café',
    A5: 'ﬁle',
    A6: 'file',
    A7: 'ẞ',
    A8: 'Οδός',
    B1: 'Lyon',
    B2: 'Ly​on',
    B3: 'Paris',
  })
}

/** APP-PAGES-SHEET-074. */
async function expectSplitDialogSaysWhatItReplaces({ page, request }: GuestDesk) {
  // GIVEN: names and a pair of figures to split, two of them beside an old note
  const id = await seedEvent(
    request,
    texts({
      A1: 'Name',
      A2: 'Okafor,Ngozi',
      B2: 'old',
      A3: 'Haddad,Omar',
      B3: 'kept',
      A4: '42,7',
    })
  )
  await page.goto(`/events/${id}`)
  const component = sheetOn(page)
  await expect(gridCell(page, 'A2')).toHaveText('Okafor,Ngozi')
  await gridCell(page, 'A2').click()

  // WHEN: Camille opens the Data menu and clicks the Data button again
  const data = component.getByRole('button', { name: 'Data', exact: true })
  await data.click()
  await expect(page.getByRole('menu')).toBeVisible()
  await data.click()

  // THEN: the menu closes, and the keyboard stays on the button
  await expect(page.getByRole('menu')).toBeHidden()
  await expect(data).toHaveAttribute('aria-expanded', 'false')
  await expect(data).toBeFocused()

  // WHEN: she opens Split text to columns for A2:A4 at the comma
  await data.click()
  await page.getByRole('menuitem', { name: 'Split text to columns…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Split text to columns' })
  await dialog.getByRole('textbox', { name: 'Range' }).fill('A2:A4')
  await dialog.getByLabel('Separator').selectOption({ label: 'Comma' })

  // THEN: the dialog says how many cells to the right hold something and will be replaced
  await expect(dialog).toContainText(
    '2 cells to the right already hold something and will be replaced.'
  )

  // WHEN: she keeps every piece as text and splits
  await dialog.getByRole('checkbox', { name: 'Keep every piece as text' }).check()
  const saved = nextStoredBatch(page)
  await dialog.getByRole('button', { name: 'Split' }).click()
  await saved

  // THEN: the pieces replace the two old values, and the figures are stored as text
  await expect(gridCell(page, 'B2')).toHaveText('Ngozi')
  await expect(gridCell(page, 'B3')).toHaveText('Omar')
  const values = valuesOf(await readDocument(request, id))
  expect(values['A4']).toBe('42')
  expect(values['B4']).toBe('7')
}

/**
 * The ticket-price model of a meetup: 120 guests, 3000 of costs, a ticket at
 * 25 in B2, and the profit `=B2*B3-B4` in B5 (0 for now). Goal seek works the
 * ticket price back from the profit Camille wants.
 */
const PROFIT_MODEL: Readonly<Record<string, CellInput>> = {
  ...texts({
    A1: 'Meetup budget',
    A2: 'Ticket price',
    B2: 25,
    A3: 'Guests',
    B3: 120,
    A4: 'Costs',
    B4: 3000,
    A5: 'Profit',
  }),
  B5: { formula: '=B2*B3-B4' },
}

/** A goal seek of the profit in B5, changing the ticket price in B2. */
const seekProfit = (to: number, more: Readonly<Record<string, unknown>> = {}) => ({
  op: 'goalSeek',
  sheet: 'sheet1',
  set: 'B5',
  to,
  changing: 'B2',
  ...more,
})

/** APP-PAGES-SHEET-101. */
async function expectLinearModelSolved({ request }: GuestDesk) {
  // GIVEN: the meetup's budget, the profit at 0 with a ticket at 25
  const id = await seedEvent(request, PROFIT_MODEL, 'Lyon meetup budget')
  expect(valuesOf(await readDocument(request, id))['B5']).toBe(0)

  // WHEN: Camille seeks a profit of 1200 by changing the ticket price, allowing two tries
  const tooFew = await sendBatch(request, id, 1, [seekProfit(1200, { tries: 2 })])

  // THEN: two computations do not reach it, the change is refused whole, and nothing is stored
  expect(tooFew.status()).toBe(400)
  const refused = await refusal(tooFew)
  expect(refused.codes).toEqual(['sheet-goal-not-found'])
  expect(refused.text).toContain(
    'Goal seek found no value of B2 for which B5 gives 1200, in 2 tries'
  )
  const unchanged = await readDocument(request, id)
  expect(unchanged.version).toBe(1)
  expect(valuesOf(unchanged)['B2']).toBe(25)

  // WHEN: she allows three tries, which a linear model needs
  const solved = await sendBatch(request, id, 1, [seekProfit(1200, { tries: 3 })])

  // THEN: the change is stored, the ticket price is 35 and the profit 1200
  expect(solved.status()).toBe(200)
  const document = await readDocument(request, id)
  expect(document.version).toBe(2)
  expect(cellsOf(document)['B2']).toEqual({ v: 35 })
  expect(cellsOf(document)['B5']).toEqual({ v: 1200, f: '=B2*B3-B4' })
  expect(valuesOf(document)).toMatchObject({ B3: 120, B4: 3000 })

  // AND: the answer carries the changing cell and the formula computed again
  const cells = await answered(solved)
  expect(cells['B2']).toMatchObject({ v: 35 })
  expect(cells['B5']).toMatchObject({ v: 1200 })
}

/** APP-PAGES-SHEET-102. */
async function expectSquareRootAndEmptyStart({ request }: GuestDesk) {
  // GIVEN: a square of B2 in C2, B2 holding 1, and four times D2 in E2, D2 empty
  const id = await seedEvent(
    request,
    {
      ...texts({ A2: 'Side', B2: 1, A3: 'Quantity' }),
      C2: { formula: '=B2*B2' },
      E2: { formula: '=D2*4' },
    },
    'Room plan'
  )

  // WHEN: Camille seeks an area of 2 by changing the side
  const square = await sendBatch(request, id, 1, [
    { op: 'goalSeek', sheet: 'sheet1', set: 'C2', to: 2, changing: 'B2' },
  ])

  // THEN: the side found is the square root of 2, the area within one ten-millionth of 2
  expect(square.status()).toBe(200)
  const after = valuesOf(await readDocument(request, id))
  expect(after['B2'] as number).toBeCloseTo(Math.SQRT2, 6)
  expect(Math.abs((after['C2'] as number) - 2)).toBeLessThanOrEqual(2e-7)

  // WHEN: she seeks 100 in E2 by changing D2, which is empty
  const fromEmpty = await sendBatch(request, id, 2, [
    { op: 'goalSeek', sheet: 'sheet1', set: 'E2', to: 100, changing: 'D2' },
  ])

  // THEN: the search starts from 0 and writes 25 into D2
  expect(fromEmpty.status()).toBe(200)
  const document = await readDocument(request, id)
  expect(document.version).toBe(3)
  expect(valuesOf(document)).toMatchObject({ D2: 25, E2: 100 })
}

/** APP-PAGES-SHEET-103. */
async function expectFlatOrFailingModelNotFound({ request }: GuestDesk) {
  // GIVEN: the budget, with B6 counting ten per guest (it does not read the ticket price)
  // and B7 dividing the ticket price by the empty B9
  const id = await seedEvent(
    request,
    { ...PROFIT_MODEL, B6: { formula: '=B3*10' }, B7: { formula: '=B2/B9' } },
    'Lyon meetup budget'
  )

  // WHEN: Camille seeks 5000 in B6 by changing B2
  const flat = await sendBatch(request, id, 1, [
    { op: 'goalSeek', sheet: 'sheet1', set: 'B6', to: 5000, changing: 'B2', tries: 100 },
  ])

  // THEN: two computations give the same value, so the change is refused after two tries
  expect(flat.status()).toBe(400)
  const flatRefusal = await refusal(flat)
  expect(flatRefusal.codes).toEqual(['sheet-goal-not-found'])
  expect(flatRefusal.text).toContain(
    'Goal seek found no value of B2 for which B6 gives 5000, in 2 tries'
  )

  // WHEN: she seeks 10 in B7, whose formula gives an error
  const failing = await sendBatch(request, id, 1, [
    { op: 'goalSeek', sheet: 'sheet1', set: 'B7', to: 10, changing: 'B2' },
  ])

  // THEN: its first value is not a number, so the change is refused after one try
  expect(failing.status()).toBe(400)
  const failingRefusal = await refusal(failing)
  expect(failingRefusal.codes).toEqual(['sheet-goal-not-found'])
  expect(failingRefusal.text).toContain(
    'Goal seek found no value of B2 for which B7 gives 10, in 1 tries'
  )

  // AND: the document stays as it was
  const document = await readDocument(request, id)
  expect(document.version).toBe(1)
  expect(valuesOf(document)).toMatchObject({ B2: 25, B5: 0, B6: 1200 })
}

/** APP-PAGES-SHEET-104. */
async function expectGoalCellsRefused({ request }: GuestDesk) {
  // GIVEN: the budget, with a TRUE in C1 for the tickets on sale
  const id = await seedEvent(
    request,
    { ...PROFIT_MODEL, ...texts({ C1: true }) },
    'Lyon meetup budget'
  )

  // WHEN: Camille names B3, which holds a number, or C9, which is empty, as the formula's cell
  for (const set of ['B3', 'C9']) {
    const noFormula = await sendBatch(request, id, 1, [
      { op: 'goalSeek', sheet: 'sheet1', set, to: 1200, changing: 'B2' },
    ])

    // THEN: the change is refused with sheet-goal-set, naming the cell
    expect(noFormula.status()).toBe(400)
    const refused = await refusal(noFormula)
    expect(refused.codes).toEqual(['sheet-goal-set'])
    expect(refused.text).toContain(
      `Cell ${set} holds no formula: goal seek needs the formula whose value it sets`
    )
  }

  // WHEN: she names as the cell to change B5 (a formula), A2 (a text) or C1 (a boolean)
  for (const changing of ['B5', 'A2', 'C1']) {
    const notANumber = await sendBatch(request, id, 1, [
      { op: 'goalSeek', sheet: 'sheet1', set: 'B5', to: 1200, changing },
    ])

    // THEN: the change is refused with sheet-goal-changing, naming the cell
    expect(notANumber.status()).toBe(400)
    const refused = await refusal(notANumber)
    expect(refused.codes).toEqual(['sheet-goal-changing'])
    expect(refused.text).toContain(
      `Cell ${changing} holds a formula or a text: goal seek changes a cell holding a number, or an empty one`
    )
  }

  // AND: nothing was stored
  const document = await readDocument(request, id)
  expect(document.version).toBe(1)
  expect(valuesOf(document)).toMatchObject({ A2: 'Ticket price', B2: 25, B5: 0, C1: true })
}

/** APP-PAGES-SHEET-105. */
async function expectGoalSeekAloneAndBounded({ request }: GuestDesk) {
  // GIVEN: the budget
  const id = await seedEvent(request, PROFIT_MODEL, 'Lyon meetup budget')

  // WHEN: Camille sends a goal seek with a note written beside it, then two goal seeks
  const withNote = await sendBatch(request, id, 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { D1: { value: 'Target agreed' } } },
    seekProfit(1200),
  ])
  const twice = await sendBatch(request, id, 1, [seekProfit(1200), seekProfit(1800)])

  // THEN: each is refused whole with sheet-goal-alone
  for (const response of [withNote, twice]) {
    expect(response.status()).toBe(400)
    const refused = await refusal(response)
    expect(refused.codes).toEqual(['sheet-goal-alone'])
    expect(refused.text).toContain('A goal seek is sent in a batch of its own')
  }

  // WHEN: she allows 0 tries, 101 tries or 2.5 tries, or seeks a text or nothing
  const { to: _to, ...withoutTarget } = seekProfit(1200)
  for (const operation of [
    seekProfit(1200, { tries: 0 }),
    seekProfit(1200, { tries: 101 }),
    seekProfit(1200, { tries: 2.5 }),
    { ...withoutTarget, to: '1200' },
    withoutTarget,
  ]) {
    const malformed = await sendBatch(request, id, 1, [operation])

    // THEN: the request is refused
    expect(malformed.status()).toBe(400)
  }

  // AND: nothing was stored, the note included
  const document = await readDocument(request, id)
  expect(document.version).toBe(1)
  expect(valuesOf(document)['B2']).toBe(25)
  expect(valuesOf(document)).not.toHaveProperty('D1')
}

/**
 * A square of B2 in E2 that also reads two ranges of 100000 cells, so each
 * computation of E2 costs about 200000 steps; seeded at version 3 (the rows
 * are inserted before any formula exists, since no row moves while one does).
 */
async function seedCostlySquare(request: APIRequestContext) {
  const id = await seedEvent(request, texts({ A2: 'Side', B2: 1 }), 'Hall plan')
  const rows = await sendBatch(request, id, 1, [
    { op: 'insertRows', sheet: 'sheet1', at: 1000, count: 99_000 },
  ])
  if (rows.status() !== 200) throw new Error(`growing the sheet: ${rows.status()}`)
  const formula = await sendBatch(request, id, 2, [
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: { E2: { formula: '=B2*B2+SUM(C1:C100000)*0+SUM(D1:D100000)*0' } },
    },
  ])
  if (formula.status() !== 200) throw new Error(`writing the square: ${formula.status()}`)
  return id
}

/** APP-PAGES-SHEET-106. */
async function expectGoalSeekCharged({ request }: GuestDesk) {
  // GIVEN: a square whose every computation reads 200000 cells
  const id = await seedCostlySquare(request)
  const square = { op: 'goalSeek', sheet: 'sheet1', set: 'E2', to: 2, changing: 'B2' }

  // WHEN: Camille seeks 2 with four tries, about 800000 steps, under the ceiling
  const fourTries = await sendBatch(request, id, 3, [{ ...square, tries: 4 }])

  // THEN: four computations are made and none reaches 2: sheet-goal-not-found
  expect(fourTries.status()).toBe(400)
  const notFound = await refusal(fourTries)
  expect(notFound.codes).toEqual(['sheet-goal-not-found'])
  expect(notFound.text).toContain('in 4 tries')

  // WHEN: she allows the hundred tries, the fifth computation passing 1000000 steps
  const hundredTries = await sendBatch(request, id, 3, [square])

  // THEN: the change is refused with sheet-max-steps before the search would find the root
  expect(hundredTries.status()).toBe(400)
  const tooCostly = await refusal(hundredTries)
  expect(tooCostly.codes).toEqual(['sheet-max-steps'])
  expect(tooCostly.text).toContain('A batch may compute at most 1000000 steps of its formulas')

  // AND: nothing was stored
  const document = await readDocument(request, id)
  expect(document.version).toBe(3)
  expect(valuesOf(document)['B2']).toBe(1)
}

/** APP-PAGES-SHEET-107. */
async function expectGoalSeekThroughDefinitions({ request }: GuestDesk) {
  // GIVEN: the budget, a name for the ticket price and the guests, a PROFIT function,
  // C5 computing the profit through the names and D5 through the function
  const id = await seedEvent(request, PROFIT_MODEL, 'Lyon meetup budget')
  const defined = await sendBatch(request, id, 1, [
    {
      op: 'setSettings',
      settings: {
        names: [
          { name: 'ticket_price', sheet: 'sheet1', range: 'B2' },
          { name: 'guests', sheet: 'sheet1', range: 'B3' },
        ],
        functions: [
          { name: 'PROFIT', params: ['price', 'seats', 'costs'], formula: '=price*seats-costs' },
        ],
      },
    },
    {
      op: 'setCells',
      sheet: 'sheet1',
      cells: { C5: { formula: '=ticket_price*guests-B4' }, D5: { formula: '=PROFIT(B2,B3,B4)' } },
    },
  ])
  expect(defined.status()).toBe(200)

  // WHEN: Camille seeks a profit of 1200 in C5, which reads the ticket price through its name
  const throughName = await sendBatch(request, id, 2, [
    { op: 'goalSeek', sheet: 'sheet1', set: 'C5', to: 1200, changing: 'B2' },
  ])

  // THEN: the named range does not block it, and the ticket price is 35 in every model
  expect(throughName.status()).toBe(200)
  expect(valuesOf(await readDocument(request, id))).toMatchObject({
    B2: 35,
    B5: 1200,
    C5: 1200,
    D5: 1200,
  })

  // WHEN: she seeks 1800 in D5, which reads it through the function
  const throughFunction = await sendBatch(request, id, 3, [
    { op: 'goalSeek', sheet: 'sheet1', set: 'D5', to: 1800, changing: 'B2' },
  ])

  // THEN: the ticket price is 40, and the definitions are kept as they were
  expect(throughFunction.status()).toBe(200)
  const document = await readDocument(request, id)
  expect(document.version).toBe(4)
  const values = valuesOf(document)
  expect(values['B2'] as number).toBeCloseTo(40, 9)
  expect(Math.abs((values['D5'] as number) - 1800)).toBeLessThanOrEqual(1.8e-4)
  const settings = (document as { settings?: { names?: unknown[]; functions?: unknown[] } })
    .settings
  expect(settings?.names).toHaveLength(2)
  expect(settings?.functions).toHaveLength(1)
}

/** APP-PAGES-SHEET-108. */
async function expectGoalSeekRebased({ request }: GuestDesk) {
  // GIVEN: the budget at version 1, then a note in D9 (version 2), then 150 guests (version 3)
  const id = await seedEvent(request, PROFIT_MODEL, 'Lyon meetup budget')
  const note = await sendBatch(request, id, 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { D9: { value: 'Venue confirmed' } } },
  ])
  expect(note.status()).toBe(200)
  const guests = await sendBatch(request, id, 2, [
    { op: 'setCells', sheet: 'sheet1', cells: { B3: { value: 150 } } },
  ])
  expect(guests.status()).toBe(200)

  // WHEN: Camille's goal seek, made on version 1, arrives
  const late = await sendBatch(request, id, 1, [seekProfit(1200)])

  // THEN: nobody wrote the ticket price since, so it lands, solved for 150 guests
  expect(late.status()).toBe(200)
  const landed = await readDocument(request, id)
  expect(landed.version).toBe(4)
  expect(valuesOf(landed)).toMatchObject({ B2: 28, B3: 150, B5: 1200, D9: 'Venue confirmed' })

  // WHEN: a colleague writes the ticket price (version 5), then a goal seek made on version 4 arrives
  const price = await sendBatch(request, id, 4, [
    { op: 'setCells', sheet: 'sheet1', cells: { B2: { value: 30 } } },
  ])
  expect(price.status()).toBe(200)
  const stale = await sendBatch(request, id, 4, [seekProfit(1800)])

  // THEN: it is answered 409, and the colleague's price stays
  expect(stale.status()).toBe(409)
  const document = await readDocument(request, id)
  expect(document.version).toBe(5)
  expect(valuesOf(document)).toMatchObject({ B2: 30, B5: 1500 })
}

/** APP-PAGES-SHEET-109. */
async function expectReaderCannotSeek({ request, as }: GuestDesk) {
  // GIVEN: the budget, which Théo may read but not change
  const id = await seedEvent(request, PROFIT_MODEL, 'Lyon meetup budget')

  // WHEN: Théo sends a goal seek
  await as('member')
  const fromMember = await sendBatch(request, id, 1, [seekProfit(1200)])

  // THEN: the endpoint answers 404, and the ticket price stays
  expect(fromMember.status()).toBe(404)
  await as('admin')
  const document = await readDocument(request, id)
  expect(document.version).toBe(1)
  expect(valuesOf(document)['B2']).toBe(25)
}

/** Whether a URL is the guest list's operations endpoint. */
const isOperations = (url: URL) => url.pathname.endsWith(OPERATIONS)

/** APP-PAGES-SHEET-110. */
async function expectGoalSeekFromTheGrid({ page, request }: GuestDesk) {
  // GIVEN: the budget, with B6 counting ten per guest, on its page
  const id = await seedEvent(
    request,
    { ...PROFIT_MODEL, B6: { formula: '=B3*10' } },
    'Lyon meetup budget'
  )
  const posted: string[] = []
  page.on('request', (sent) => {
    if (sent.url().includes(OPERATIONS) && sent.method() === 'POST') posted.push(sent.url())
  })
  await page.goto(`/events/${id}`)
  const component = sheetOn(page)
  const data = component.getByRole('button', { name: 'Data', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Goal seek' })
  const setCell = dialog.getByRole('textbox', { name: 'Set cell' })
  const toValue = dialog.getByRole('textbox', { name: 'To value' })
  const changingCell = dialog.getByRole('textbox', { name: 'By changing cell' })
  await expect(gridCell(page, 'B5')).toHaveText('0')

  // WHEN: Camille selects B3, a number, and opens Goal seek from the Data menu
  await gridCell(page, 'B3').click()
  await data.click()
  await page.getByRole('menuitem', { name: 'Goal seek…' }).click()

  // THEN: the dialog's three boxes are empty: B3 holds no formula
  await expect(dialog).toBeVisible()
  await expect(setCell).toHaveValue('')
  await expect(toValue).toHaveValue('')
  await expect(changingCell).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // WHEN: she selects B5, the profit, and opens Goal seek again
  await gridCell(page, 'B5').click()
  await data.click()
  await page.getByRole('menuitem', { name: 'Goal seek…' }).click()

  // THEN: the formula's cell is proposed
  await expect(setCell).toHaveValue('B5')

  // WHEN: she types 1200 and a cell box that is not an address, and solves
  await toValue.fill('1200')
  await changingCell.fill('B')
  await dialog.getByRole('button', { name: 'Solve' }).click()

  // THEN: the box says what it needs
  await expect(dialog).toContainText('Type a cell such as B2.')
  await expect(changingCell).toHaveAttribute('aria-invalid', 'true')

  // WHEN: she types XFE1, one column past the last a sheet may have, and solves
  await changingCell.fill('XFE1')
  await dialog.getByRole('button', { name: 'Solve' }).click()

  // THEN: the box says the same, and nothing is sent
  await expect(dialog).toContainText('Type a cell such as B2.')
  await expect(changingCell).toHaveAttribute('aria-invalid', 'true')

  // WHEN: she types B2 and solves
  await changingCell.fill('B2')
  const saved = nextStoredBatch(page)
  await dialog.getByRole('button', { name: 'Solve' }).click()
  await saved

  // THEN: only this solve was sent, the address that was not one never left the page
  expect(posted).toHaveLength(1)
  // AND: the status line says the value found, the grid shows it, and the keyboard is back on Data
  await expect(component.locator('[data-slot="spreadsheet-save-status"]')).toHaveText(
    'Saved. B2 is now 35.'
  )
  await expect(dialog).toBeHidden()
  await expect(data).toBeFocused()
  await expect(gridCell(page, 'B2')).toHaveText('35')
  await expect(gridCell(page, 'B5')).toHaveText('1200')

  // WHEN: she seeks 5000 in B6, which does not read the ticket price
  await gridCell(page, 'B6').click()
  await data.click()
  await page.getByRole('menuitem', { name: 'Goal seek…' }).click()
  await expect(setCell).toHaveValue('B6')
  await toValue.fill('5000')
  await changingCell.fill('B2')
  const refused = page.waitForResponse(
    (response) =>
      response.url().includes(OPERATIONS) &&
      response.request().method() === 'POST' &&
      response.status() === 400
  )
  await dialog.getByRole('button', { name: 'Solve' }).click()
  await refused

  // THEN: the dialog stays open, says why inside it, and keeps what she typed
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveText(
    'No value of the changing cell gives the formula that result. Try another starting value, or check that the formula reads that cell.'
  )
  await expect(dialog.getByRole('button', { name: 'Solve' })).toBeEnabled()
  await expect(toValue).toHaveValue('5000')
  expect((await readDocument(request, id)).version).toBe(2)

  // WHEN: on a phone, the dialog is still open, then she presses Escape
  await page.setViewportSize({ width: 375, height: 800 })

  // THEN: the dialog fits the screen, and Escape gives the keyboard back to Data
  await expect(dialog).toBeInViewport({ ratio: 1 })
  const box = await dialog.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(375)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(data).toBeFocused()
  await page.setViewportSize({ width: 1280, height: 800 })

  // WHEN: she solves the same again, and closes the dialog before the answer comes back
  const held = Promise.withResolvers<void>()
  const reached = Promise.withResolvers<void>()
  await page.route(isOperations, async (route) => {
    reached.resolve()
    await held.promise
    await route.continue()
  })
  await gridCell(page, 'B6').click()
  await data.click()
  await page.getByRole('menuitem', { name: 'Goal seek…' }).click()
  await toValue.fill('5000')
  await changingCell.fill('B2')
  const answered = page.waitForResponse(
    (response) => response.url().includes(OPERATIONS) && response.status() === 400
  )
  await dialog.getByRole('button', { name: 'Solve' }).click()
  await reached.promise
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  held.resolve()
  await answered
  await page.unroute(isOperations)

  // THEN: the grid's alert says the change was not saved, and nothing was stored
  await expect(component.getByRole('alert')).toHaveText(
    'This change could not be saved. Try it again, or reload the page.'
  )
  expect((await readDocument(request, id)).version).toBe(2)
}

/** APP-PAGES-SHEET-111. */
async function expectGoalSeekConflictSaid({ page, request }: GuestDesk) {
  // GIVEN: the budget (version 1) open on Camille's page
  const id = await seedEvent(request, PROFIT_MODEL, 'Lyon meetup budget')
  const versionsSent: number[] = []
  page.on('request', (sent) => {
    if (!sent.url().includes(OPERATIONS) || sent.method() !== 'POST') return
    const body = sent.postDataJSON() as { version: number; operations: { op: string }[] }
    if (body.operations.some((operation) => operation.op === 'goalSeek')) {
      versionsSent.push(body.version)
    }
  })
  await page.goto(`/events/${id}`)
  const component = sheetOn(page)
  const data = component.getByRole('button', { name: 'Data', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Goal seek' })
  const toValue = dialog.getByRole('textbox', { name: 'To value' })
  const changingCell = dialog.getByRole('textbox', { name: 'By changing cell' })
  await expect(gridCell(page, 'B5')).toHaveText('0')

  // AND: a colleague, from another screen, sets the ticket price to 50 (version 2)
  const price = await sendBatch(request, id, 1, [
    { op: 'setCells', sheet: 'sheet1', cells: { B2: { value: 50 } } },
  ])
  expect(price.status()).toBe(200)

  // WHEN: Camille, whose page still shows version 1, seeks a profit of 1200 by changing B2
  await gridCell(page, 'B5').click()
  await data.click()
  await page.getByRole('menuitem', { name: 'Goal seek…' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Set cell' })).toHaveValue('B5')
  await toValue.fill('1200')
  await changingCell.fill('B2')
  await dialog.getByRole('button', { name: 'Solve' }).click()

  // THEN: the dialog stays open and says that the cell changed meanwhile, keeping what she typed
  await expect(dialog.getByRole('alert')).toHaveText(
    'Someone else changed B2 in the meantime. Solve again to start from its new value.'
  )
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Solve' })).toBeEnabled()
  await expect(toValue).toHaveValue('1200')
  await expect(changingCell).toHaveValue('B2')

  // AND: the grid shows the colleague's price, and the goal seek was never sent on the reloaded version
  await expect(gridCell(page, 'B2')).toHaveText('50')
  await expect(gridCell(page, 'B5')).toHaveText('3000')
  expect(versionsSent.length).toBeGreaterThanOrEqual(1)
  expect(versionsSent.every((version) => version === 1)).toBe(true)
  const kept = await readDocument(request, id)
  expect(kept.version).toBe(2)
  expect(valuesOf(kept)).toMatchObject({ B2: 50, B5: 3000 })

  // WHEN: she solves again
  const saved = nextStoredBatch(page)
  await dialog.getByRole('button', { name: 'Solve' }).click()
  await saved

  // THEN: the search starts from 50 on version 2 and finds 35, said in the status line
  expect(versionsSent.at(-1)).toBe(2)
  await expect(component.locator('[data-slot="spreadsheet-save-status"]')).toHaveText(
    'Saved. B2 is now 35.'
  )
  await expect(dialog).toBeHidden()
  await expect(data).toBeFocused()
  const solved = await readDocument(request, id)
  expect(solved.version).toBe(3)
  expect(valuesOf(solved)).toMatchObject({ B2: 35, B5: 1200 })
}

test.describe('US-PAGES-DATA-COMPONENTS-SHEET-CLEAN-UP: data clean-up, goal seek and spelling in a sheet', () => {
  test(
    'APP-PAGES-SHEET-060: a split at a semicolon writes the pieces of each text into the cells to its right, numbers and booleans typed and spaces kept, while a text without the separator, a number and a formula cell are left as they are and cells the pieces do not reach are kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a guest list imported as one text per guest
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: A2:A9 is split at the semicolon into four columns
      // THEN: the pieces fill the cells to the right, typed, and the rest is left as it was
      await expectSplitAtSemicolon(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-061: a detected or a custom separator splits each text, while a split over two columns or a cell giving more pieces than the columns named refuses the change whole with its code and the document stays as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a list holding colours, a route and three comma-separated pieces
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: texts are split at a detected and a custom separator, then two splits that cannot apply
      // THEN: the first are stored, the last two refused with their code and nothing stored
      await expectDetectedAndCustomSeparators(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-062: removing duplicates under a header row compares the chosen column without letter case, keeps an empty row, moves the rows kept up within the range, empties the rows left at its bottom and computes again the formula that reads the range',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: attendees under a header, two of them twice, and a total reading the amounts
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the duplicates of A1:C7 are removed, comparing the emails
      // THEN: the repeated rows go, the others move up, and the total is computed again
      await expectDuplicatesRemoved(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-063: removing duplicates or randomizing a range that holds a formula refuses the change whole with sheet-range-holds-formula, while the same tools beside the formula, and a trim over it, apply in the document holding it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a team list whose column C holds a total formula
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: rows of a range holding the formula are removed and shuffled, then the range beside it
      // THEN: the first two are refused with the code, the last applies and the formula stays
      await expectFormulaRangesRefused(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-064: trimming whitespace removes the spaces at both ends of each text, no-break spaces included, turns repeated spaces into one and a run holding a line break into one line break, empties a text of spaces, and leaves numbers and formulas as they are',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: guests typed with stray spaces, a number and a formula
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: A1:A8 is trimmed
      // THEN: each text is trimmed, the number and the formula are left as they are
      await expectWhitespaceTrimmed(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-065: randomizing a range puts its rows in the order its seed decides, each row keeping its cells, the same seed giving the same order on another document and another seed another order, while cells outside the range do not move',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: events with the same six speakers
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: their speakers are randomized with the seeds 20261116 and 7
      // THEN: each seed gives its order, every time, and the rooms do not move
      await expectRangeRandomizedBySeed(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-066: the clean-up operations count in what a change may reach, the text they read included: forty trims of a 10000-cell sheet are refused whole with sheet-max-work, thirty-nine are stored, and a split whose pieces could write more cells than the field holds is refused with sheet-max-cells',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an attendance sheet of 10000 cells
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: changes at and past the work ceiling are sent, then a split too wide for the field
      // THEN: the change past the ceiling and the split are refused, the other is stored
      await expectCleanUpCharged(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-067: spelling suggestions mark text typed into the Formula bar and never a formula, switching them off is kept with the document and turns them off on the page, and a person who may read but not change the sheet cannot switch them and gets 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Camille on a guest list's page, and Théo who may only read it
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: she types text and a formula, switches suggestions off and on, and Théo tries
      // THEN: text is checked while suggestions are on, the setting is kept, and Théo gets 404
      await expectSpellingSwitched(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-068: a writer removes duplicate rows from the grid’s Data menu: the dialog proposes the range in use, the status line says how many rows were removed and how many are left, the keyboard returns to the Data button, the dialog fits a 375 px screen, and a reader who may not write has no Data menu',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a list of six attendees, two of them twice
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille removes the duplicates from the Data menu, and Théo opens the list
      // THEN: the rows are removed and counted, focus returns, and Théo has no Data menu
      await expectDuplicatesRemovedFromTheGrid(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-069: the text a clean-up reads is charged before it runs: ten trims or ten removals of duplicates over four texts of 400000 characters are refused whole with sheet-max-work, nine trims are stored, and a hundred shuffles, which read no text, are stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an archive of four long transcripts
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: ten trims, ten removals of duplicates, nine trims, then a hundred shuffles
      // THEN: the tens are refused with their charge, the nine and the hundred are stored
      await expectCleanUpTextCharged(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-070: a split over two columns refuses a change before its work is charged, and a change is charged whole before any of its operations runs, so a costly change whose last operation would be refused answers sheet-max-work and stores nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four transcripts and a formula measuring the first
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: changes ending with a split over two columns and with a removal over the formula
      // THEN: the shape is refused first, then the charge, and nothing is stored
      await expectRequestRefusalsBeforeCharges(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-071: a split stores a piece as a number only when the number written back is the piece itself, with at most 15 significant digits, and as a boolean only when it is TRUE or FALSE, and keeps every piece as text when asked',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a customer export whose codes and flags arrived in one cell
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the cell is split, then split again keeping the pieces as text
      // THEN: only lossless decimals and TRUE and FALSE are typed, the rest stays text
      await expectPiecesTypedWithoutLoss(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-072: a split whose pieces would replace a formula refuses the change whole with sheet-split-over-formula naming the cell, while a split replacing a value is stored and the formula is still read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: two guests to split beside a formula and an old value
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the split over the formula, then the split beside it
      // THEN: the first is refused naming the formula's cell, the second stored
      await expectSplitNeverReplacesFormula(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-073: a custom separator that is half a character is refused, duplicates are the same text letter for letter but for letter case and how an accent is encoded, and a trim removes zero-width characters at the ends of a text but not inside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: streets and places pasted from several sources
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: a split at half an emoji, then a removal of duplicates and a trim
      // THEN: the split is refused, case and accent encoding alone merge texts, and the ends are cleaned
      await expectUnicodeCompared(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-074: the Split dialog says how many cells to the right already hold something and will be replaced, keeps every piece as text when asked, and a second click on the Data button closes its menu',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: names and figures beside old notes
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille toggles the Data menu, then splits from the dialog keeping text
      // THEN: the menu closes, the dialog counts the cells replaced, the pieces are stored as text
      await expectSplitDialogSaysWhatItReplaces(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-101: goal seek writes into the changing cell the value that makes a linear formula give the target, found in three computations, the answer carrying the changing cell and the formula, while the same goal seek allowed two tries is refused with sheet-goal-not-found and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the meetup's budget, its profit at 0
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille seeks a profit of 1200 with two tries, then three
      // THEN: two tries are refused and nothing stored, three find a ticket price of 35
      await expectLinearModelSolved(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-102: goal seek finds a square root within the tolerance from a number, and an empty changing cell starts from zero',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a square of a side and four times an empty cell
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille seeks an area of 2, then 100 from the empty cell
      // THEN: the side is the square root of 2, and the empty cell becomes 25
      await expectSquareRootAndEmptyStart(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-103: a formula that does not read the changing cell, or that gives an error, is refused with sheet-goal-not-found naming the tries made, and the document stays as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a formula that ignores the ticket price and one that divides by an empty cell
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille seeks a value in each
      // THEN: both are refused after the tries made, and nothing is stored
      await expectFlatOrFailingModelNotFound(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-104: a set cell holding no formula is refused with sheet-goal-set, and a changing cell holding a formula, a text or a boolean with sheet-goal-changing, before any computation',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the budget, a boolean beside it
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille names cells that cannot take part in a goal seek
      // THEN: each change is refused with its code, naming the cell, and nothing is stored
      await expectGoalCellsRefused(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-105: a goal seek sent with another operation is refused with sheet-goal-alone, and tries outside 1 to 100 or a target that is not a number are refused, nothing stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the budget
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille sends a goal seek beside another operation, then malformed ones
      // THEN: each is refused, and nothing is stored
      await expectGoalSeekAloneAndBounded(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-106: each computation of a goal seek counts in the steps a change may compute: four tries of a costly model are refused with sheet-goal-not-found, a hundred with sheet-max-steps, and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a square whose every computation reads 200000 cells
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille seeks its root with four tries, then a hundred
      // THEN: four are not enough, a hundred pass the step ceiling, and nothing is stored
      await expectGoalSeekCharged(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-107: a formula reading the changing cell through a named range or a named function is solved, and the named range does not block the goal seek',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the budget computed through named ranges and a named function
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille seeks a profit through each
      // THEN: the ticket price is found, and the definitions are kept
      await expectGoalSeekThroughDefinitions(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-108: a goal seek made on an older version lands when a later change wrote another cell and is solved on the model it lands on, and is answered 409 when a later change wrote the changing cell',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the budget changed twice by others since a goal seek was made
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: the goal seek arrives late, then another after the ticket price was written
      // THEN: the first lands solved for the new guests, the second is answered 409
      await expectGoalSeekRebased(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-109: a person who may read the sheet but not change it gets 404 for a goal seek, and the document stays as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the budget, which Théo may only read
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Théo sends a goal seek
      // THEN: the endpoint answers 404, and nothing changes
      await expectReaderCannotSeek(desk)
    }
  )

  test(
    "APP-PAGES-SHEET-110: a writer solves a goal seek from the grid's Data menu: the dialog proposes the selected formula cell, the status line says the value found, a value not found is said inside the dialog, a cell that is not an address is refused before sending, a cell past the last column is refused, a refusal answered after the dialog closed is said by the grid, and the dialog fits a 375 px screen",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the budget on its page
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille opens Goal seek from the Data menu, solves, then seeks a value no ticket price gives
      // THEN: the dialog proposes the formula, says what it needs, the value found is said, and a value not found is said inside it
      await expectGoalSeekFromTheGrid(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-111: a goal seek from the grid whose changing cell someone else wrote meanwhile is not sent again after its 409: the dialog says so and keeps what was typed, the grid shows the new value, and solving again starts from it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the budget on Camille's page, then a colleague's new ticket price
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Camille solves a goal seek made on the version before the colleague's
      // THEN: the dialog says the cell changed meanwhile, nothing is replayed, and solving again finds 35 from 50
      await expectGoalSeekConflictSaid(desk)
    }
  )

  test(
    'APP-PAGES-SHEET-CLEAN-UP-REGRESSION: a team’s guest list is split, deduplicated, trimmed and shuffled in place, held to the cells a change may reach, and checked for spelling as it is typed',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one boot of the guest desk serves every step
      const desk = await openGuestDesk({
        ...{ page, request, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })

      await test.step('APP-PAGES-SHEET-060: a split at a semicolon fills the cells to the right, typed', async () => {
        await expectSplitAtSemicolon(desk)
      })

      await test.step('APP-PAGES-SHEET-061: a detected or custom separator splits, a split that cannot apply is refused', async () => {
        await expectDetectedAndCustomSeparators(desk)
      })

      await test.step('APP-PAGES-SHEET-062: duplicates are removed by the chosen column, without letter case', async () => {
        await expectDuplicatesRemoved(desk)
      })

      await test.step('APP-PAGES-SHEET-063: rows of a range holding a formula are neither removed nor shuffled', async () => {
        await expectFormulaRangesRefused(desk)
      })

      await test.step('APP-PAGES-SHEET-064: whitespace is trimmed, numbers and formulas left as they are', async () => {
        await expectWhitespaceTrimmed(desk)
      })

      await test.step('APP-PAGES-SHEET-065: a seed decides the order of a randomized range', async () => {
        await expectRangeRandomizedBySeed(desk)
      })

      await test.step('APP-PAGES-SHEET-066: the clean-up counts in the work and cell ceilings', async () => {
        await expectCleanUpCharged(desk)
      })

      await test.step('APP-PAGES-SHEET-067: spelling suggestions follow the document’s setting', async () => {
        await expectSpellingSwitched(desk)
      })

      await test.step('APP-PAGES-SHEET-068: duplicates are removed from the grid’s Data menu', async () => {
        await expectDuplicatesRemovedFromTheGrid(desk)
      })

      await test.step('APP-PAGES-SHEET-069: the text a clean-up reads is charged before it runs', async () => {
        await expectCleanUpTextCharged(desk)
      })

      await test.step('APP-PAGES-SHEET-070: a split’s shape is refused before any charge, and a batch is charged whole', async () => {
        await expectRequestRefusalsBeforeCharges(desk)
      })

      await test.step('APP-PAGES-SHEET-071: a split types a piece only when nothing of it is lost', async () => {
        await expectPiecesTypedWithoutLoss(desk)
      })

      await test.step('APP-PAGES-SHEET-072: a split never replaces a formula', async () => {
        await expectSplitNeverReplacesFormula(desk)
      })

      await test.step('APP-PAGES-SHEET-073: duplicates differ only by letter case, a trim removes zero-width ends', async () => {
        await expectUnicodeCompared(desk)
      })

      await test.step('APP-PAGES-SHEET-074: the Split dialog says what it replaces, and the Data button toggles its menu', async () => {
        await expectSplitDialogSaysWhatItReplaces(desk)
      })

      await test.step('APP-PAGES-SHEET-101: a linear model is solved in three computations, two tries are not enough', async () => {
        await expectLinearModelSolved(desk)
      })

      await test.step('APP-PAGES-SHEET-102: a square root is found within the tolerance, an empty cell starts from zero', async () => {
        await expectSquareRootAndEmptyStart(desk)
      })

      await test.step('APP-PAGES-SHEET-103: a flat model or a failing formula is refused, naming the tries made', async () => {
        await expectFlatOrFailingModelNotFound(desk)
      })

      await test.step('APP-PAGES-SHEET-104: the set cell must hold a formula, the changing cell a number or nothing', async () => {
        await expectGoalCellsRefused(desk)
      })

      await test.step('APP-PAGES-SHEET-105: a goal seek is sent alone, its tries and target bounded', async () => {
        await expectGoalSeekAloneAndBounded(desk)
      })

      await test.step('APP-PAGES-SHEET-106: each computation counts in the steps a change may compute', async () => {
        await expectGoalSeekCharged(desk)
      })

      await test.step('APP-PAGES-SHEET-107: a goal seek reads through a named range and a named function', async () => {
        await expectGoalSeekThroughDefinitions(desk)
      })

      await test.step('APP-PAGES-SHEET-108: a late goal seek is solved on the model it lands on, or answered 409', async () => {
        await expectGoalSeekRebased(desk)
      })

      await test.step('APP-PAGES-SHEET-109: a reader gets 404 for a goal seek', async () => {
        await expectReaderCannotSeek(desk)
      })

      await test.step('APP-PAGES-SHEET-110: goal seek is solved from the grid’s Data menu', async () => {
        await expectGoalSeekFromTheGrid(desk)
      })

      await test.step('APP-PAGES-SHEET-111: a goal seek answered 409 is said in its dialog, not replayed', async () => {
        await expectGoalSeekConflictSaid(desk)
      })
    }
  )
})
