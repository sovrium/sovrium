/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applyLocally } from './sheet-edits'
import { gridLayoutOf, layoutKeyOf } from './sheet-grid-layout'
import type { Sheet } from './sheet-edits'

const LIMITS = { maxCells: 50_000, maxBytes: 5 * 1024 * 1024 }

/**
 * A heavy sheet: 1,000 hidden rows and 1,000 collapsed groups over 1,048,576
 * rows.
 */
const AUDITED: Sheet = {
  id: 'sheet1',
  name: 'Sheet1',
  rowCount: 1_048_576,
  columnCount: 26,
  cells: {},
  hiddenRows: Array.from({ length: 1000 }, (_span, i) => ({ from: 10 + i * 4, count: 1 })),
  rowGroups: Array.from({ length: 1000 }, (_group, i) => ({
    from: 12 + i * 4,
    count: 1,
    collapsed: true,
  })),
}

describe('the grid layout of a sheet', () => {
  test('places its lines among 2,000 undrawn runs over 1,048,576 rows by halves (the visits are counted in sheet-drawn-window-service.test.ts)', () => {
    const rows = gridLayoutOf(AUDITED).rows
    expect(rows.count).toBe(1_048_576 - 2000)
    // Rows 10 and 12 of every block of four are undrawn from row 10 to row 4,008.
    expect(rows.indexOf(10)).toBeUndefined()
    expect(rows.indexOf(12)).toBeUndefined()
    expect(rows.lineAt(0)).toBe(1)
    expect(rows.lineAt(9)).toBe(11)
    expect(rows.indexOf(11)).toBe(9)
    expect(rows.lineAt(rows.count - 1)).toBe(1_048_576)
    expect(rows.indexOf(1_048_576)).toBe(rows.count - 1)
  })
})

describe('when the grid measures its axes again', () => {
  const sheet: Sheet = {
    ...AUDITED,
    rowCount: 1000,
    rowGroups: [],
    hiddenRows: [{ from: 3, count: 2 }],
  }
  const after = (operations: Parameters<typeof applyLocally>[1]) => {
    const outcome = applyLocally({ version: 1, sheets: [sheet] }, operations, LIMITS)
    if (outcome.kind !== 'applied') throw new TypeError(outcome.code)
    return outcome.document.sheets[0]!
  }

  test('a value written on a laid-out sheet keeps its layout key: the grid measures nothing again', () => {
    const written = after([{ op: 'setCells', sheet: 'sheet1', cells: { B9: { value: 'x' } } }])
    expect(written).not.toBe(sheet)
    expect(layoutKeyOf(written)).toBe(layoutKeyOf(sheet))
  })

  test('a resize or a hide changes the key: the grid measures again', () => {
    const resized = { ...sheet, rowHeights: [{ from: 5, count: 1, size: 60 }] }
    const hidden = { ...sheet, hiddenRows: [{ from: 3, count: 3 }] }
    expect(layoutKeyOf(resized)).not.toBe(layoutKeyOf(sheet))
    expect(layoutKeyOf(hidden)).not.toBe(layoutKeyOf(sheet))
  })
})
