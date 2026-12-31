/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SHEET_DEFAULT_COLUMNS,
  SHEET_DEFAULT_MAX_BYTES,
  SHEET_DEFAULT_MAX_CELLS,
  SHEET_DEFAULT_ROWS,
  SHEET_EDIT_LOG_SIZE,
  SHEET_MAX_COLUMN_WIDTH,
  SHEET_MAX_COLUMNS,
  SHEET_MAX_FROZEN_COLUMNS,
  SHEET_MAX_FROZEN_ROWS,
  SHEET_MAX_GROUP_DEPTH,
  SHEET_MAX_MERGES,
  SHEET_MAX_OPERATIONS,
  SHEET_MAX_ROW_HEIGHT,
  SHEET_MAX_ROWS,
  SHEET_MAX_SHEETS,
  SHEET_MAX_SPANS,
  SHEET_MIN_LINE_SIZE,
} from './sheet-ceilings'

describe('the sheet ceilings', () => {
  test('hold the numbers the manual promises', () => {
    expect(SHEET_MAX_SHEETS).toBe(200)
    expect(SHEET_DEFAULT_ROWS).toBe(1000)
    expect(SHEET_DEFAULT_COLUMNS).toBe(26)
    expect(SHEET_MAX_ROWS).toBe(1_048_576)
    expect(SHEET_MAX_COLUMNS).toBe(16_384)
    expect(SHEET_MAX_OPERATIONS).toBe(5000)
    expect(SHEET_EDIT_LOG_SIZE).toBe(32)
    expect(SHEET_DEFAULT_MAX_CELLS).toBe(50_000)
    expect(SHEET_DEFAULT_MAX_BYTES).toBe(5_242_880)
  })

  test('hold the layout bounds a sheet keeps', () => {
    expect(SHEET_MAX_MERGES).toBe(5000)
    expect(SHEET_MAX_SPANS).toBe(1000)
    expect(SHEET_MAX_GROUP_DEPTH).toBe(8)
    expect(SHEET_MAX_FROZEN_ROWS).toBe(100)
    expect(SHEET_MAX_FROZEN_COLUMNS).toBe(26)
    expect(SHEET_MIN_LINE_SIZE).toBe(20)
    expect(SHEET_MAX_ROW_HEIGHT).toBe(500)
    expect(SHEET_MAX_COLUMN_WIDTH).toBe(1000)
  })

  test('the module imports nothing, so the editor in the browser can read it alone', async () => {
    const source = await Bun.file(new URL('./sheet-ceilings.ts', import.meta.url)).text()
    expect(source).not.toMatch(/^import /m)
  })
})
