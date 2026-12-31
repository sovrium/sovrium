/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addressOfKey,
  cellsOf,
  closeWorkingCopy,
  columnOfKey,
  holdsSomething,
  keyOf,
  openWorkingCopy,
  reach,
  relocate,
  rowOfKey,
  SHEET_LAST_COLUMN,
  SHEET_LAST_ROW,
} from './sheet-working-copy-service'

const sheet = {
  id: 'sheet1',
  name: 'Sheet1',
  rowCount: 1000,
  columnCount: 26,
  cells: { A1: { v: 'Item' }, B2: { v: 2400 } },
}

describe('cell keys', () => {
  test('round-trip a position, the last row and column included', () => {
    const key = keyOf(SHEET_LAST_ROW, SHEET_LAST_COLUMN)
    expect([rowOfKey(key), columnOfKey(key)]).toEqual([SHEET_LAST_ROW, SHEET_LAST_COLUMN])
    expect(addressOfKey(key)).toBe('XFD1048576')
    expect(addressOfKey(keyOf(2, 2))).toBe('B2')
  })
})

describe('the working copy', () => {
  test('copies a sheet once, leaves the stored cells untouched and writes them back', () => {
    const copy = openWorkingCopy([sheet])
    const [working] = copy.sheets
    const cells = cellsOf(working!)
    expect(cellsOf(working!)).toBe(cells)
    relocate(cells, (key) => (key === keyOf(1, 1) ? keyOf(3, 1) : key))
    reach(copy, 'sheet1', [keyOf(1, 1), keyOf(3, 1)])
    const closed = closeWorkingCopy(copy)
    expect(closed.sheets[0]!.cells).toEqual({ A3: { v: 'Item' }, B2: { v: 2400 } })
    expect(closed.reached).toEqual({ sheet1: { A1: null, A3: { v: 'Item' } } })
    expect(sheet.cells).toEqual({ A1: { v: 'Item' }, B2: { v: 2400 } })
  })

  test('a sheet never reached is written back as stored', () => {
    const closed = closeWorkingCopy(openWorkingCopy([sheet]))
    expect(closed.sheets[0]!.cells).toBe(sheet.cells)
    expect(closed.reached).toEqual({})
  })

  test('a cell holds something when it has a formula or a value that is not empty', () => {
    expect(holdsSomething({ v: 0 })).toBe(true)
    expect(holdsSomething({ f: '=1' })).toBe(true)
    expect(holdsSomething({ v: null })).toBe(false)
    expect(holdsSomething({ v: '' })).toBe(false)
  })
})
