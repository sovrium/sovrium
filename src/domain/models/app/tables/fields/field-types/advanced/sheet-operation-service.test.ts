/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { applySheetBatch, keepFormulasAsStored, sheetBatchWork } from './sheet-batch-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import { SheetDocumentSchema } from './sheet-field-document'
import { applyOperation } from './sheet-operation-service'
import { closeWorkingCopy, openWorkingCopy } from './sheet-working-copy-service'
import type { SheetOperation } from './sheet-field-operations'

const ledger = () =>
  openWorkingCopy([
    {
      id: 'sheet1',
      name: 'Sheet1',
      rowCount: 1000,
      columnCount: 26,
      cells: { A1: { v: 'Rent' }, A2: { v: 'Internet' }, A3: { v: 'Coffee' } },
    },
  ])

describe('applyOperation', () => {
  test('changes the working copy in place, operation after operation', () => {
    const copy = ledger()
    expect(
      applyOperation(copy, { op: 'moveRows', sheet: 'sheet1', from: 1, count: 1, to: 4 })
    ).toBe(undefined)
    expect(
      applyOperation(copy, { op: 'setCells', sheet: 'sheet1', cells: { B3: { value: 120 } } })
    ).toBe(undefined)
    expect(closeWorkingCopy(copy).sheets[0]!.cells).toEqual({
      A1: { v: 'Internet' },
      A2: { v: 'Coffee' },
      A3: { v: 'Rent' },
      B3: { v: 120 },
    })
  })

  test('a clear walks the smaller of the range and the cells held', () => {
    const copy = ledger()
    expect(applyOperation(copy, { op: 'clearRange', sheet: 'sheet1', range: 'A1:Z1000' })).toBe(
      undefined
    )
    expect(applyOperation(copy, { op: 'clearRange', sheet: 'sheet1', range: 'A1' })).toBe(undefined)
    expect(closeWorkingCopy(copy).sheets[0]!.cells).toEqual({})
  })

  test('answers the refusal of the whole batch for an unknown sheet or a cell outside', () => {
    const copy = ledger()
    expect(applyOperation(copy, { op: 'clearRange', sheet: 'other', range: 'A1' })).toMatchObject({
      kind: 'refused',
    })
    expect(
      applyOperation(copy, { op: 'setCells', sheet: 'sheet1', cells: { AA1: { value: 1 } } })
    ).toMatchObject({ kind: 'refused' })
  })
})

describe('the layout check after every structural operation', () => {
  type Sheet = Parameters<typeof openWorkingCopy>[0][number]
  const LIMITS = { maxCells: 50_000, maxBytes: 50 * 1024 * 1024 }
  const decode = Schema.decodeUnknownSync(SheetDocumentSchema)

  /** A batch applied on one sheet: the stored sheet (decoded again), or the refusal's code and sentence. */
  const applied = (sheet: Partial<Sheet>, operations: readonly SheetOperation[]) => {
    const stored = {
      version: 1,
      edits: [],
      sheets: [
        { id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells: {}, ...sheet },
      ],
    }
    const result = applySheetBatch(stored, operations, LIMITS, keepFormulasAsStored, SHEET_ENGINES)
    if (result.kind !== 'applied') return { code: result.code, message: result.message }
    const { version, sheets } = result.document
    return decode({ version, sheets }).sheets[0]!
  }
  const cutAtRow2 = {
    code: 'sheet-freeze-cuts-merge',
    message: "The merged cells A2:A3 would be cut by the frozen rows' edge after row 2",
  } as const
  const on = { sheet: 'sheet1' } as const

  test('b, i: a move bringing a merge across the frozen edge is refused', () => {
    expect(
      applied({ frozen: { rows: 2 }, merges: ['A3:A4'] }, [
        { op: 'moveRows', ...on, from: 3, count: 2, to: 2 },
      ])
    ).toEqual(cutAtRow2)
    expect(
      applied({ frozen: { columns: 2 }, merges: ['C1:D1'] }, [
        { op: 'moveColumns', ...on, from: 'C', count: 2, to: 'B' },
      ])
    ).toMatchObject({ code: 'sheet-freeze-cuts-merge' })
  })

  test('c, e, f: cells inserted, deleted or moved across the frozen edge are refused', () => {
    expect(
      applied({ frozen: { rows: 2 }, merges: ['A1:A2'] }, [
        { op: 'insertCells', ...on, range: 'A1', shift: 'down' },
      ])
    ).toEqual(cutAtRow2)
    expect(
      applied({ frozen: { rows: 2 }, merges: ['A3:A4'] }, [
        { op: 'deleteCells', ...on, range: 'A1', shift: 'up' },
      ])
    ).toEqual(cutAtRow2)
    expect(
      applied({ frozen: { rows: 2 }, merges: ['A5:A6'] }, [
        { op: 'moveRange', ...on, range: 'A5:A6', to: 'A2' },
      ])
    ).toEqual(cutAtRow2)
  })

  test('c2: a merge pushed down grows the sheet to hold it', () => {
    expect(
      applied({ merges: ['A999:B1000'] }, [
        { op: 'insertCells', ...on, range: 'A1:B5', shift: 'down' },
      ])
    ).toMatchObject({ rowCount: 1005, merges: ['A1004:B1005'] })
  })

  test('c3: a merge pushed wholly past the grid is dropped', () => {
    const last = applied({ rowCount: 1_048_576, merges: ['A1048575:B1048576'] }, [
      { op: 'insertCells', ...on, range: 'A1:B5', shift: 'down' },
    ])
    expect(last).toMatchObject({ rowCount: 1_048_576 })
    expect(last).not.toHaveProperty('merges')
  })

  test('d, h, d2, g: no operation leaves every row hidden, and their column twins', () => {
    const allHidden = {
      code: 'sheet-hide-all',
      message: 'A sheet keeps at least one row and one column shown',
    } as const
    expect(
      applied({ hiddenRows: [{ from: 1, count: 999 }] }, [
        { op: 'deleteRows', ...on, at: 1000, count: 1 },
      ])
    ).toEqual(allHidden)
    expect(
      applied({ rowGroups: [{ from: 2, count: 999, collapsed: true }] }, [
        { op: 'deleteRows', ...on, at: 1, count: 1 },
      ])
    ).toEqual(allHidden)
    expect(
      applied({ rowCount: 1_048_576, hiddenRows: [{ from: 1, count: 1_048_575 }] }, [
        { op: 'insertRows', ...on, at: 2, count: 1 },
      ])
    ).toEqual(allHidden)
    expect(
      applied({ hiddenColumns: [{ from: 'A', count: 25 }] }, [
        { op: 'deleteColumns', ...on, at: 'Z', count: 1 },
      ])
    ).toEqual(allHidden)
    expect(
      applied({ columnCount: 16_384, hiddenColumns: [{ from: 'A', count: 16_383 }] }, [
        { op: 'insertColumns', ...on, at: 'B', count: 1 },
      ])
    ).toEqual(allHidden)
  })

  test('a move splitting the 1000th span of a kind is refused naming 1001', () => {
    const heights = Array.from({ length: 1000 }, (_span, k) => ({
      from: 1 + 3 * k,
      count: 3,
      size: k % 2 === 0 ? 40 : 60,
    }))
    expect(
      applied({ rowCount: 3000, rowHeights: heights }, [
        { op: 'moveRows', ...on, from: 2, count: 1, to: 3001 },
      ])
    ).toEqual({
      code: 'sheet-max-spans',
      message:
        'A sheet holds at most 1000 spans of row heights; this change would give sheet sheet1 1001',
    })
    const hidden = Array.from({ length: 1000 }, (_span, k) => ({ from: 1 + 3 * k, count: 2 }))
    expect(
      applied({ rowCount: 3000, hiddenRows: hidden }, [
        { op: 'moveRows', ...on, from: 2, count: 1, to: 3001 },
      ])
    ).toMatchObject({ code: 'sheet-max-spans', message: expect.stringContaining('hidden rows') })
  })

  test('a move counts 6 spans it may add for what follows: moveRows then setFrozen is 19', () => {
    const document = {
      version: 1,
      edits: [],
      sheets: [
        {
          id: 'sheet1',
          name: 'Sheet1',
          rowCount: 1000,
          columnCount: 26,
          merges: ['A1:B1'],
          cells: Object.fromEntries(
            Array.from({ length: 10 }, (_cell, row) => [`A${row + 2}`, { v: row }])
          ),
        },
      ],
    }
    expect(
      sheetBatchWork(
        document,
        [
          { op: 'moveRows', ...on, from: 2, count: 1, to: 5 },
          { op: 'setFrozen', ...on, rows: 1 },
        ],
        SHEET_ENGINES
      )
    ).toBe(19)
  })
})
