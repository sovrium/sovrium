/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyLocally,
  columnBatch,
  contentOf,
  holdsFormula,
  nextSheetOf,
  rangePrefillOf,
  rowBatch,
  spellcheckOf,
  storedAfter,
  typedCellBatch,
  valueTextOf,
  type Batch,
} from './sheet-edits'
import { editorActionOf, keyActionOf, menuItemAfter, type KeyPress } from './sheet-navigation'
import { conflictPlan, SHEET_RESENDS } from './use-sheet-document'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'

const LIMITS = { maxCells: 50_000, maxBytes: 5 * 1024 * 1024 }

const documentOf = (cells: Record<string, { v: string | number }>): SheetDocument => ({
  version: 3,
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells }],
})

/** A ledger of `rows` rows over columns A to T: 20 cells a row. */
const ledgerOf = (rows: number): SheetDocument =>
  documentOf(
    Object.fromEntries(
      Array.from({ length: rows * 20 }, (_unused, index) => [
        `${String.fromCharCode(65 + (index % 20))}${Math.floor(index / 20) + 1}`,
        { v: index },
      ])
    )
  )

describe('what a cell shows', () => {
  test('a formula with no value shows as typed; a stored value, even null, is shown instead', () => {
    expect(valueTextOf({ f: '=B2+B4' })).toBe('=B2+B4')
    expect(valueTextOf({ v: 2520, f: '=B2+B4' })).toBe('2520')
    expect(valueTextOf({ v: null, f: '=A9' })).toBe('')
    expect(valueTextOf({ v: 'Rent' })).toBe('Rent')
    expect(contentOf({ f: '=B2+B4' })).toBe('=B2+B4')
  })
})

describe('a typed cell', () => {
  test('is a formula only when it begins with =, a number when it reads as one, text otherwise', () => {
    expect(typedCellBatch('sheet1', 'C5', '=B2+B4')).toEqual([
      { op: 'setCells', sheet: 'sheet1', cells: { C5: { formula: '=B2+B4' } } },
    ])
    expect(typedCellBatch('sheet1', 'B2', '2400')).toEqual([
      { op: 'setCells', sheet: 'sheet1', cells: { B2: { value: 2400 } } },
    ])
    expect(typedCellBatch('sheet1', 'A1', '<b>Approved</b>')).toEqual([
      { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: '<b>Approved</b>' } } },
    ])
    expect(typedCellBatch('sheet1', 'A1', '=')).toEqual([
      { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: '=' } } },
    ])
    expect(typedCellBatch('sheet1', 'A1', '1e999')).toEqual([
      { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: '1e999' } } },
    ])
  })

  test('emptied, it clears the cell', () => {
    expect(typedCellBatch('sheet1', 'C2', '')).toEqual([
      { op: 'clearRange', sheet: 'sheet1', range: 'C2' },
    ])
  })
})

describe('a batch applied in the browser', () => {
  test('hundreds of line moves on a few thousand cells are refused before any work, nothing applied', () => {
    const ledger = ledgerOf(150)
    const moves: Batch = Array.from({ length: 300 }, () => ({
      op: 'moveRows' as const,
      sheet: 'sheet1',
      from: 1,
      count: 1,
      to: 151,
    }))
    // The work refusal is charged from the batch's shape before any move runs,
    // so the refusal and an unchanged ledger are the whole proof.
    const before = JSON.stringify(ledger)
    const outcome = applyLocally(ledger, moves, LIMITS)
    expect(outcome).toMatchObject({ kind: 'refused', code: 'sheet-max-work' })
    expect(JSON.stringify(ledger)).toBe(before)
  })

  test('a batch past the field ceilings is refused; one within them is shown', () => {
    const outcome = applyLocally(ledgerOf(1), typedCellBatch('sheet1', 'Z9', 'Note'), {
      maxCells: 20,
      maxBytes: LIMITS.maxBytes,
    })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'sheet-max-cells' })
    const shown = applyLocally(ledgerOf(1), typedCellBatch('sheet1', 'Z9', 'Note'), LIMITS)
    expect(shown.kind).toBe('applied')
    if (shown.kind === 'applied') {
      expect(shown.document.sheets[0]?.cells['Z9']).toEqual({ v: 'Note' })
      expect(shown.document).not.toHaveProperty('edits')
    }
  })

  test("a header's menu moves rows and columns with their cells", () => {
    const budget = documentOf({ A3: { v: 'Internet' }, B1: { v: 'Amount' } })
    const inserted = applyLocally(budget, rowBatch('sheet1', 3, 'above'), LIMITS)
    expect(inserted.kind === 'applied' && inserted.document.sheets[0]?.cells['A4']).toEqual({
      v: 'Internet',
    })
    const deleted = applyLocally(budget, columnBatch('sheet1', 2, 'delete'), LIMITS)
    expect(deleted.kind === 'applied' && deleted.document.sheets[0]?.cells).toEqual({
      A3: { v: 'Internet' },
    })
    expect(columnBatch('sheet1', 2, 'right')).toEqual([
      { op: 'insertColumns', sheet: 'sheet1', at: 'C', count: 1 },
    ])
  })
})

describe('the workbook', () => {
  test('a new sheet takes the next free id and name', () => {
    const document: SheetDocument = {
      version: 1,
      sheets: [
        { id: 'sheet1', name: 'Sheet1', rowCount: 10, columnCount: 5, cells: {} },
        { id: 'notes', name: 'SHEET3', rowCount: 10, columnCount: 5, cells: {} },
      ],
    }
    expect(nextSheetOf(document)).toEqual({ id: 'sheet4', name: 'Sheet4' })
  })

  test('the stored document carries what the server computed, a cell it emptied gone', () => {
    const applied = documentOf({ A1: { v: 'x' }, B1: { v: 1 } })
    const stored = storedAfter(applied, 9, { sheet1: { B1: { v: 2 }, A1: null } })
    expect(stored).toEqual({ ...documentOf({ B1: { v: 2 } }), version: 9 })
  })
})

describe('a 409', () => {
  test('to a content batch sends it again after 50 to 250 ms, five times, then reloads', () => {
    const content = typedCellBatch('sheet1', 'A1', 'x')
    expect(conflictPlan(content, 0, () => 0)).toEqual({ kind: 'resend', waitMs: 50 })
    expect(conflictPlan(content, 4, () => 0.9999)).toEqual({ kind: 'resend', waitMs: 250 })
    expect(conflictPlan(content, SHEET_RESENDS)).toEqual({ kind: 'reload' })
  })

  test('to a batch that moves cells reloads at once', () => {
    expect(conflictPlan(rowBatch('sheet1', 2, 'delete'), 0)).toEqual({ kind: 'reload' })
  })
})

/** A key press, no modifier unless `extra` names one. */
const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  ...{ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false },
  ...extra,
})

describe('the keys', () => {
  const bounds = { rows: 1000, columns: 26, pageRows: 10 }
  const on = (row: number, column: number, writable = true) => ({
    selection: { row, column },
    bounds,
    writable,
    stored: 'Rent',
  })

  test('a writer types into a cell, edits it with Enter or F2, and empties it with Delete', () => {
    expect(keyActionOf(press('P'), on(2, 3))).toEqual({ kind: 'edit', text: 'P' })
    expect(keyActionOf(press('F2'), on(2, 3))).toEqual({ kind: 'edit', text: 'Rent' })
    expect(keyActionOf(press('Delete'), on(2, 3))).toEqual({ kind: 'clear' })
    expect(keyActionOf(press('c', { ctrlKey: true }), on(2, 3))).toBeUndefined()
  })

  test('a reader types nothing: Enter only goes down', () => {
    expect(keyActionOf(press('9'), on(2, 2, false))).toBeUndefined()
    expect(keyActionOf(press('Enter'), on(2, 2, false))).toEqual({
      kind: 'move',
      to: { row: 3, column: 2 },
    })
  })

  test('the arrows reach the headers, never the corner, and Tab is left to the browser', () => {
    expect(keyActionOf(press('ArrowUp'), on(1, 2))).toEqual({
      kind: 'move',
      to: { row: 0, column: 2 },
    })
    expect(keyActionOf(press('ArrowLeft'), on(0, 1))).toEqual({
      kind: 'move',
      to: { row: 0, column: 1 },
    })
    expect(keyActionOf(press('Home', { ctrlKey: true }), on(9, 9))).toEqual({
      kind: 'move',
      to: { row: 1, column: 1 },
    })
    expect(keyActionOf(press('Tab'), on(2, 2))).toBeUndefined()
  })

  test("a header's menu opens from the keyboard for a writer only", () => {
    expect(keyActionOf(press('Enter'), on(3, 0))).toEqual({ kind: 'menu' })
    expect(keyActionOf(press('F10', { shiftKey: true }), on(0, 2))).toEqual({ kind: 'menu' })
    expect(keyActionOf(press('Enter'), on(3, 0, false))).toBeUndefined()
  })

  test('in a cell editor, Enter and Tab save and move, Escape cancels', () => {
    expect(editorActionOf(press('Enter'))).toEqual({ kind: 'save', down: 1, right: 0 })
    expect(editorActionOf(press('Tab', { shiftKey: true }))).toEqual({
      kind: 'save',
      down: 0,
      right: -1,
    })
    expect(editorActionOf(press('Escape'))).toEqual({ kind: 'cancel' })
    expect(editorActionOf(press('a'))).toBeUndefined()
  })
})

describe('a header’s menu, from the keyboard', () => {
  const bounds = { rows: 1000, columns: 26, pageRows: 10 }
  const header = (writable: boolean) => ({
    selection: { row: 0, column: 2 },
    bounds,
    writable,
    stored: '',
  })

  test.each([
    press('Enter'),
    press(' '),
    press('ArrowDown'),
    press('ContextMenu'),
    press('F10', { shiftKey: true }),
  ])('a writer opens it with %o', (key) => {
    expect(keyActionOf(key, header(true))).toEqual({ kind: 'menu' })
    expect(keyActionOf(key, { ...header(true), selection: { row: 4, column: 0 } })).toEqual({
      kind: 'menu',
    })
  })

  test('a reader opens none, and F10 alone opens none', () => {
    expect(keyActionOf(press('Enter'), header(false))).toBeUndefined()
    expect(keyActionOf(press('F10'), header(true))).toBeUndefined()
  })

  test('ArrowUp and ArrowDown move between the items and wrap; Home and End go to either end', () => {
    expect(menuItemAfter('ArrowDown', 0, 3)).toBe(1)
    expect(menuItemAfter('ArrowDown', 2, 3)).toBe(0)
    expect(menuItemAfter('ArrowUp', 0, 3)).toBe(2)
    expect(menuItemAfter('ArrowUp', 2, 3)).toBe(1)
    expect(menuItemAfter('Home', 2, 3)).toBe(0)
    expect(menuItemAfter('End', 0, 3)).toBe(2)
    expect(menuItemAfter('a', 0, 3)).toBeUndefined()
  })
})

describe('the answer to a stored batch', () => {
  test('is read by its own keys: a sheet named __proto__ gets its cell, nothing else changes', () => {
    const sheetOf = (id: string): SheetDocument['sheets'][number] => ({
      id,
      name: id,
      rowCount: 1000,
      columnCount: 26,
      cells: {},
    })
    const document: SheetDocument = {
      version: 4,
      sheets: [sheetOf('__proto__'), sheetOf('constructor')],
    }
    const answer = JSON.parse(
      '{"version":5,"rebased":false,"cells":{"__proto__":{"A1":{"v":"Kept"}}}}'
    ) as { readonly cells: Parameters<typeof storedAfter>[2] }
    const after = storedAfter(document, 5, answer.cells)
    expect(after.version).toBe(5)
    expect(after.sheets[0]?.cells).toEqual({ A1: { v: 'Kept' } })
    expect(after.sheets[1]).toEqual(sheetOf('constructor'))
    expect(({} as Record<string, unknown>)['A1']).toBeUndefined()
  })
})

const formulaSheetOf = (id: string, cells: SheetDocument['sheets'][number]['cells']) => ({
  id,
  name: id,
  rowCount: 1000,
  columnCount: 26,
  cells,
})
const documentOfSheets = (...sheets: SheetDocument['sheets']): SheetDocument => ({
  version: 2,
  sheets,
})

describe('whether a document holds a formula', () => {
  test('a formula with or without a value counts, values alone do not', () => {
    expect(holdsFormula(documentOfSheets(formulaSheetOf('sheet1', { C5: { f: '=B2+B4' } })))).toBe(
      true
    )
    expect(
      holdsFormula(documentOfSheets(formulaSheetOf('sheet1', { C5: { v: 2520, f: '=B2+B4' } })))
    ).toBe(true)
    expect(
      holdsFormula(
        documentOfSheets(formulaSheetOf('sheet1', { A1: { v: 'Rent' }, B1: { v: 2400 } }))
      )
    ).toBe(false)
  })

  test('on a sheet whose id every object inherits, by its own keys; never on an empty document', () => {
    expect(
      holdsFormula(
        documentOfSheets(
          formulaSheetOf('sheet1', {}),
          formulaSheetOf('__proto__', { A1: { f: '=1' } })
        )
      )
    ).toBe(true)
    expect(holdsFormula(documentOfSheets(formulaSheetOf('sheet1', {})))).toBe(false)
  })
})

describe('the clean-up tools in the editor', () => {
  /** A guest list of A1:F12: a column B to row 12, a row 3 to column F. */
  const guests = documentOf({ A1: { v: 'Name' }, B12: { v: 'last' }, F3: { v: 'far' } })
  const sheet = guests.sheets[0]!

  test.each([
    ['a column header', { row: 0, column: 2 }, 'B1:B12'],
    ['a row header', { row: 3, column: 0 }, 'A3:F3'],
    ['a cell', { row: 2, column: 2 }, 'A1:F12'],
  ])('the Range box proposes, for %s, %p', (_what, at, range) => {
    expect(rangePrefillOf(sheet, at)).toBe(range)
  })

  test('an empty sheet proposes A1', () => {
    expect(rangePrefillOf(documentOf({}).sheets[0]!, { row: 4, column: 4 })).toBe('A1')
  })

  test('text is checked for spelling while the setting is on, and never a formula', () => {
    expect(spellcheckOf(guests, 'Ngozi Okafr')).toBe(true)
    expect(spellcheckOf(guests, '=LEN(A2)')).toBe(false)
    expect(spellcheckOf({ ...guests, settings: { spellcheck: false } }, 'Ngozi Okafr')).toBe(false)
  })

  test('a batch applied locally, and the document stored after it, keep the settings', () => {
    const outcome = applyLocally(
      guests,
      [{ op: 'setSettings', settings: { spellcheck: false } }],
      LIMITS
    )
    if (outcome.kind !== 'applied') throw new Error(outcome.message)
    expect(outcome.document.settings).toEqual({ spellcheck: false })
    expect(storedAfter(outcome.document, 4, {}).settings).toEqual({ spellcheck: false })
  })
})
