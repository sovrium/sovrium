/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applySheetBatch, keepFormulasAsStored } from './sheet-batch-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import { applyOperation } from './sheet-operation-service'
import { openWorkingCopy, workingSheetOf } from './sheet-working-copy-service'
import type { SheetDocument } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const LIMITS = { maxCells: 50_000, maxBytes: 50 * 1024 * 1024 }

type Sheet = SheetDocument['sheets'][number]

const documentOf = (sheet: Partial<Sheet>) => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells: {}, ...sheet }],
})

/** The sheet after a batch, or the code it was refused with. */
const after = (sheet: Partial<Sheet>, operations: readonly SheetOperation[]) => {
  const result = applySheetBatch(
    documentOf(sheet),
    operations,
    LIMITS,
    keepFormulasAsStored,
    SHEET_ENGINES
  )
  return result.kind === 'applied' ? result.document.sheets[0]! : result.code
}

describe('merged cells', () => {
  test('merging keeps each top-left value and empties the rest; unmerging keeps them empty', () => {
    const cells = { A1: { v: 'Title' }, B1: { v: 'x' }, A3: { v: 1 }, B3: { v: 2 }, B4: { v: 3 } }
    const merged = after({ cells }, [
      { op: 'mergeCells', sheet: 'sheet1', range: 'A1:C1', how: 'all' },
      { op: 'mergeCells', sheet: 'sheet1', range: 'A3:B4', how: 'horizontally' },
    ])
    if (typeof merged === 'string') throw new TypeError(merged)
    expect(merged.merges).toEqual(['A1:C1', 'A3:B3', 'A4:B4'])
    expect(merged.cells).toEqual({ A1: { v: 'Title' }, A3: { v: 1 } })
    const unmerged = after(merged, [{ op: 'unmergeCells', sheet: 'sheet1', range: 'A1:D4' }])
    if (typeof unmerged === 'string') throw new TypeError(unmerged)
    expect(unmerged.merges).toBeUndefined()
    expect(unmerged.cells).toEqual({ A1: { v: 'Title' }, A3: { v: 1 } })
  })

  test('a single cell, a range cutting a merge and a freeze edge through one are refused', () => {
    const sheet = { merges: ['A1:B1'], frozen: { rows: 2 } }
    const merge = (range: string, how: 'all' | 'vertically' = 'all') =>
      after(sheet, [{ op: 'mergeCells', sheet: 'sheet1', range, how }])
    expect(merge('C5')).toBe('sheet-merge-single')
    expect(merge('C1:D1', 'vertically')).toBe('sheet-merge-single')
    expect(merge('B1:C2')).toBe('sheet-merge-overlap')
    expect(merge('D2:D3')).toBe('sheet-freeze-cuts-merge')
    expect(after(sheet, [{ op: 'setFrozen', sheet: 'sheet1', columns: 1 }])).toBe(
      'sheet-freeze-cuts-merge'
    )
  })

  test('a write into a covered cell, a split into one, a removal or a shuffle over a merge are refused', () => {
    const sheet = { merges: ['B1:C2'], cells: { A2: { v: 'a,b' } } }
    expect(after(sheet, [{ op: 'setCells', sheet: 'sheet1', cells: { C2: { value: 1 } } }])).toBe(
      'sheet-merged-cell'
    )
    expect(
      after(sheet, [{ op: 'setCells', sheet: 'sheet1', cells: { B1: { value: 1 } } }])
    ).not.toBeTypeOf('string')
    expect(
      after(sheet, [
        { op: 'splitText', sheet: 'sheet1', range: 'A2', separator: 'comma', columns: 2 },
      ])
    ).toBe('sheet-merged-cell')
    expect(after(sheet, [{ op: 'removeDuplicates', sheet: 'sheet1', range: 'A1:D4' }])).toBe(
      'sheet-range-holds-merge'
    )
    expect(after(sheet, [{ op: 'randomizeRange', sheet: 'sheet1', range: 'C2:C9', seed: 1 }])).toBe(
      'sheet-range-holds-merge'
    )
  })

  test('a sheet at 5000 merges refuses a 5001st', () => {
    const merges = Array.from({ length: 5000 }, (_merge, row) => `A${row + 1}:B${row + 1}`)
    expect(
      after({ merges, rowCount: 6000 }, [
        { op: 'mergeCells', sheet: 'sheet1', range: 'A5001:B5001', how: 'all' },
      ])
    ).toBe('sheet-max-merges')
  })
})

describe('hidden lines and groups', () => {
  test('hiding every row, or collapsing a group of every row, is refused', () => {
    expect(after({}, [{ op: 'hideRows', sheet: 'sheet1', at: 1, count: 1000 }])).toBe(
      'sheet-hide-all'
    )
    expect(
      after({ rowGroups: [{ from: 1, count: 1000 }] }, [
        {
          op: 'setGroupCollapsed',
          sheet: 'sheet1',
          dimension: 'rows',
          at: 1,
          count: 1000,
          collapsed: true,
        },
      ])
    ).toBe('sheet-hide-all')
  })

  test('a 1001st hidden span is refused', () => {
    const hiddenRows = Array.from({ length: 1000 }, (_span, index) => ({
      from: index * 3 + 1,
      count: 1,
    }))
    expect(
      after({ hiddenRows, rowCount: 5000 }, [
        { op: 'hideRows', sheet: 'sheet1', at: 4000, count: 1 },
      ])
    ).toBe('sheet-max-spans')
  })

  test('groups nest up to 8 levels; a ninth, a cut and a missing group are refused', () => {
    const rowGroups = [16, 14, 12, 10, 8, 6, 4, 2].map((count, level) => ({
      from: 20 + level,
      count,
    }))
    const group = (at: number, count: number) =>
      after({ rowGroups }, [{ op: 'groupRows', sheet: 'sheet1', at, count }])
    expect(group(27, 1)).toBe('sheet-group-depth')
    expect(group(30, 10)).toBe('sheet-group-overlap')
    expect(
      after({ rowGroups: [{ from: 2, count: 19 }] }, [
        { op: 'groupRows', sheet: 'sheet1', at: 4, count: 22 },
      ])
    ).toBe('sheet-group-overlap')
    expect(after({ rowGroups }, [{ op: 'ungroupRows', sheet: 'sheet1', at: 3, count: 2 }])).toBe(
      'sheet-group-not-found'
    )
    expect(group(2, 50)).toBe('sheet-group-depth')
    const grouped = group(40, 5)
    if (typeof grouped === 'string') throw new TypeError(grouped)
    expect(grouped.rowGroups?.at(-1)).toEqual({ from: 40, count: 5 })
  })
})

describe('checks reading merges', () => {
  test('a write on a sheet of 1,000 spans and no merge reads its merges without opening its layout', () => {
    const hiddenRows = Array.from({ length: 1000 }, (_span, index) => ({
      from: index * 2 + 1,
      count: 1,
    }))
    const document = documentOf({ rowCount: 3000, hiddenRows })
    const copy = openWorkingCopy(document.sheets, undefined, 1_000_000, SHEET_ENGINES)
    const written = applyOperation(copy, {
      op: 'setCells',
      sheet: 'sheet1',
      cells: { A2: { value: 'kept' }, B4: { value: 7 } },
    })
    expect(written).toBeUndefined()
    expect(workingSheetOf(copy, 'sheet1')?.layout).toBeUndefined()
  })
})
