/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { lastUsedOf } from './sheet-edits'
import { movedBy } from './sheet-navigation'

const bounds = { rows: 1000, columns: 26, pageRows: 10, lastUsed: { row: 4, column: 2 } }

describe('Ctrl+End', () => {
  test('goes to the last filled cell, or the first cell of an empty sheet', () => {
    expect(movedBy('End', { row: 2, column: 2 }, bounds, true)).toEqual({ row: 4, column: 2 })
    expect(movedBy('End', { row: 2, column: 2 }, { ...bounds, lastUsed: undefined }, true)).toEqual(
      { row: 1, column: 1 }
    )
  })

  test('End without Ctrl still goes to the row’s last column', () => {
    expect(movedBy('End', { row: 2, column: 2 }, bounds, false)).toEqual({ row: 2, column: 26 })
  })

  test('the last filled place is the largest row and the largest column holding a cell', () => {
    const sheet = {
      id: 'sheet1',
      name: 'Sheet1',
      rowCount: 1000,
      columnCount: 26,
      cells: { B2: { v: 1 }, A4: { v: 'Rent' } },
    }
    expect(lastUsedOf(sheet)).toEqual({ row: 4, column: 2 })
    expect(lastUsedOf({ ...sheet, cells: {} })).toBeUndefined()
  })
})
