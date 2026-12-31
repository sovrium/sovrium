/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { headerMenuOf, sheetMenuPlacement } from './sheet-menus'
import { sheetWordsOf } from './sheet-words'

const words = sheetWordsOf(undefined)
const point = { x: 40, y: 120 }
const context = { sheet: 'sheet1', words, submit: () => true }

describe('a header’s menu', () => {
  test('with the formula lock on, every item is unavailable and the menu says why', () => {
    const menu = headerMenuOf({ row: 3, column: 0 }, point, { ...context, locked: true })
    expect(menu.items.map((item) => item.disabled)).toEqual([true, true, true])
    expect(menu.note).toBe(words('spreadsheet.formulaLock'))
  })

  test('with the lock off, no item is unavailable and there is no note', () => {
    const menu = headerMenuOf({ row: 3, column: 0 }, point, context)
    expect(menu.items.some((item) => item.disabled === true)).toBe(false)
    expect(menu.note).toBeUndefined()
  })

  test('Delete row and Delete column are destructive, the inserts are not', () => {
    for (const locked of [true, false]) {
      const row = headerMenuOf({ row: 3, column: 0 }, point, { ...context, locked })
      const column = headerMenuOf({ row: 0, column: 2 }, point, { ...context, locked })
      expect(row.items.map((item) => [item.label, item.variant])).toEqual([
        ['Insert 1 row above', undefined],
        ['Insert 1 row below', undefined],
        ['Delete row', 'destructive'],
      ])
      expect(column.items.map((item) => item.variant)).toEqual([
        undefined,
        undefined,
        'destructive',
      ])
      expect(column.items[2]?.label).toBe('Delete column')
    }
  })

  test('the layout items stand between the inserts and the delete, which stays last', () => {
    const layout = [
      { label: 'Hide row 3', run: () => undefined },
      { label: 'Freeze up to row 3', run: () => undefined },
    ]
    const menu = headerMenuOf({ row: 3, column: 0 }, point, { ...context, locked: true, layout })
    expect(menu.items.map((item) => [item.label, item.disabled === true])).toEqual([
      ['Insert 1 row above', true],
      ['Insert 1 row below', true],
      ['Hide row 3', false],
      ['Freeze up to row 3', false],
      ['Delete row', true],
    ])
  })
})

describe('where a header’s menu is drawn', () => {
  const size = { width: 192, height: 104 }
  const phone = { width: 375, height: 800 }

  test('inside the window, 8 px from each edge', () => {
    expect(sheetMenuPlacement({ x: 232, y: 120 }, size, phone)).toEqual({ x: 175, y: 120 })
    expect(sheetMenuPlacement({ x: 40, y: 120 }, size, phone)).toEqual({ x: 40, y: 120 })
    expect(sheetMenuPlacement({ x: 232, y: 760 }, size, phone)).toEqual({ x: 175, y: 688 })
    expect(sheetMenuPlacement({ x: 100, y: 120 }, { width: 400, height: 104 }, phone)).toEqual({
      x: 8,
      y: 120,
    })
  })
})
