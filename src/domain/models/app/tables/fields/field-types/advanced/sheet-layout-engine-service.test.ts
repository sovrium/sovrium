/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applySheetBatch, keepFormulasAsStored } from './sheet-batch-service'
import { SHEET_FIND_ENGINE } from './sheet-find-service'
import type { SheetDocument } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const LIMITS = { maxCells: 50_000, maxBytes: 5 * 1024 * 1024 }

const documentOf = (sheet: Partial<SheetDocument['sheets'][number]> = {}) => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 100, columnCount: 26, cells: {}, ...sheet }],
})

/** A batch applied with the find engine alone, as the editor does before its engine chunk loads. */
const withoutLayout = (
  sheet: Partial<SheetDocument['sheets'][number]>,
  operations: SheetOperation[]
) => {
  const result = applySheetBatch(documentOf(sheet), operations, LIMITS, keepFormulasAsStored, {
    find: SHEET_FIND_ENGINE,
  })
  return result.kind === 'applied' ? 'applied' : result.code
}

/** A write of `cells` on the sheet. */
const write = (cells: Record<string, { value: number }>): SheetOperation[] => [
  { op: 'setCells', sheet: 'sheet1', cells },
]

describe('the layout engine a batch is given', () => {
  test('a layout operation with no layout engine waits for it', () => {
    expect(
      withoutLayout({}, [{ op: 'mergeCells', sheet: 'sheet1', range: 'A1:B1', how: 'all' }])
    ).toBe('sheet-layout-not-loaded')
  })

  test('on a merged sheet with an engine that never loads, a write beside the merges applies at once; one in a merge waits', () => {
    const merged = { merges: ['A1:B1'], hiddenRows: [{ from: 5, count: 1 }] }
    expect(withoutLayout(merged, write({ C3: { value: 1 }, D9: { value: 2 } }))).toBe('applied')
    expect(withoutLayout(merged, write({ B1: { value: 1 } }))).toBe('sheet-layout-not-loaded')
    expect(withoutLayout(merged, write({ A1: { value: 1 } }))).toBe('sheet-layout-not-loaded')
    expect(withoutLayout(merged, write({ A2: { value: 1 }, C1: { value: 2 } }))).toBe(
      'sheet-layout-not-loaded'
    )
    expect(withoutLayout(merged, [{ op: 'clearRange', sheet: 'sheet1', range: 'C3' }])).toBe(
      'sheet-layout-not-loaded'
    )
  })

  test('a cell write, an insert and a move on a plain sheet need no layout engine', () => {
    expect(
      withoutLayout({}, [
        { op: 'setCells', sheet: 'sheet1', cells: { B2: { value: 'x' } } },
        { op: 'insertRows', sheet: 'sheet1', at: 1, count: 2 },
        { op: 'moveRows', sheet: 'sheet1', from: 1, count: 1, to: 5 },
      ])
    ).toBe('applied')
  })
})
