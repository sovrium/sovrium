/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hasLayout,
  isLayoutOperation,
  mergesOf,
  rangeHoldsMergeRefusal,
} from './sheet-layout-reading-service'
import { openWorkingCopy, workingSheetOf } from './sheet-working-copy-service'

const sheetOf = (merges?: string[]) =>
  workingSheetOf(
    openWorkingCopy([
      { id: 'sheet1', name: 'Sheet1', rowCount: 100, columnCount: 26, cells: {}, merges },
    ]),
    'sheet1'
  )!

describe('reading a sheet layout', () => {
  test('tells the layout operations from the others', () => {
    expect(isLayoutOperation({ op: 'hideRows', sheet: 'sheet1', at: 1, count: 1 })).toBe(true)
    expect(isLayoutOperation({ op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 })).toBe(false)
  })

  test('reads merges without opening the layout, and refuses a removal over one', () => {
    const sheet = sheetOf(['B2:C3'])
    expect(hasLayout(sheet)).toBe(true)
    expect(mergesOf(sheet)).toEqual([{ top: 2, left: 2, bottom: 3, right: 3 }])
    expect(sheet.layout).toBeUndefined()
    expect(
      rangeHoldsMergeRefusal(sheet, { top: 1, left: 1, bottom: 2, right: 2 }, 'A1:B2')?.code
    ).toBe('sheet-range-holds-merge')
    expect(hasLayout(sheetOf())).toBe(false)
  })
})
