/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applySheetBatch, keepFormulasAsStored } from './sheet-batch-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import type { SheetDocument } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const LIMITS = { maxCells: 50_000, maxBytes: 5 * 1024 * 1024 }

type Sheet = SheetDocument['sheets'][number]

const after = (sheet: Partial<Sheet>, operations: readonly SheetOperation[]) => {
  const stored = {
    version: 1,
    edits: [],
    sheets: [
      { id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells: {}, ...sheet },
    ],
  }
  const result = applySheetBatch(stored, operations, LIMITS, keepFormulasAsStored, SHEET_ENGINES)
  return result.kind === 'applied' ? result.document.sheets[0]! : result.code
}

const LAID_OUT = {
  merges: ['A2:A5', 'A6:B6'],
  hiddenRows: [{ from: 2, count: 2 }],
  rowGroups: [{ from: 4, count: 3 }],
  rowHeights: [{ from: 4, count: 1, size: 48 }],
  // One frozen row: the merge A2:A5 lies below its edge, as a stored layout keeps it.
  frozen: { rows: 1 },
}

describe('inserted rows', () => {
  test('grow what holds the insertion, move what follows, and keep the frozen rows', () => {
    expect(after(LAID_OUT, [{ op: 'insertRows', sheet: 'sheet1', at: 3, count: 2 }])).toMatchObject(
      {
        merges: ['A2:A7', 'A8:B8'],
        hiddenRows: [{ from: 2, count: 4 }],
        rowGroups: [{ from: 6, count: 3 }],
        rowHeights: [{ from: 6, count: 1, size: 48 }],
        frozen: { rows: 1 },
      }
    )
  })

  test('inserted among the frozen rows, grow them', () => {
    expect(
      after({ ...LAID_OUT, merges: ['A6:B6'], frozen: { rows: 2 } }, [
        { op: 'insertRows', sheet: 'sheet1', at: 2, count: 2 },
      ])
    ).toMatchObject({ frozen: { rows: 4 }, merges: ['A8:B8'] })
  })
})

describe('deleted rows', () => {
  test('take a merge wholly inside them, and shrink one they cut', () => {
    const gone = after({ merges: ['A2:A5'] }, [
      { op: 'deleteRows', sheet: 'sheet1', at: 2, count: 4 },
    ])
    expect(gone).not.toHaveProperty('merges')
    expect(
      after({ merges: ['A1:B6'] }, [{ op: 'deleteRows', sheet: 'sheet1', at: 2, count: 4 }])
    ).toMatchObject({ merges: ['A1:B2'] })
  })
})

describe('moved rows', () => {
  test('a move cutting a merge or a group is refused', () => {
    expect(
      after({ merges: ['A4:A6'] }, [{ op: 'moveRows', sheet: 'sheet1', from: 3, count: 2, to: 10 }])
    ).toBe('sheet-move-cuts-merge')
    expect(
      after({ rowGroups: [{ from: 5, count: 3 }] }, [
        { op: 'moveRows', sheet: 'sheet1', from: 6, count: 1, to: 20 },
      ])
    ).toBe('sheet-move-cuts-group')
  })

  test('the rows moved take their height', () => {
    expect(
      after({ rowHeights: [{ from: 3, count: 1, size: 48 }] }, [
        { op: 'moveRows', sheet: 'sheet1', from: 3, count: 2, to: 10 },
      ])
    ).toMatchObject({ rowHeights: [{ from: 8, count: 1, size: 48 }] })
  })
})

describe('shifted cells', () => {
  test('cells inserted down over part of a merge are refused', () => {
    expect(
      after({ merges: ['B3:C4'] }, [
        { op: 'insertCells', sheet: 'sheet1', range: 'B2:B3', shift: 'down' },
      ])
    ).toBe('sheet-move-cuts-merge')
  })

  test('a merge wholly inside the shifted cells moves with them', () => {
    expect(
      after({ merges: ['B3:C4'] }, [
        { op: 'insertCells', sheet: 'sheet1', range: 'B2:C3', shift: 'down' },
      ])
    ).toMatchObject({ merges: ['B5:C6'] })
  })
})

describe('a frozen edge an insertion caps', () => {
  test('is refused when it would cut through a merge', () => {
    expect(
      after({ frozen: { rows: 100 }, merges: ['A99:A100'], rowCount: 1000 }, [
        { op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 },
      ])
    ).toBe('sheet-freeze-cuts-merge')
  })

  test('is kept at 100 rows when it cuts nothing', () => {
    expect(
      after({ frozen: { rows: 100 } }, [{ op: 'insertRows', sheet: 'sheet1', at: 1, count: 5 }])
    ).toMatchObject({ frozen: { rows: 100 } })
  })
})
