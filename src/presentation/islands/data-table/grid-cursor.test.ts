/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  GRID_NAV_KEYS,
  PAGE_STEP_ROWS,
  isGridNavKey,
  nextCellPosition,
  type CellPosition,
  type GridBounds,
} from './grid-cursor'

/** A twelve-row, four-column grid — the shape the E2E specs drive. */
const BOUNDS: GridBounds = { rowCount: 12, colCount: 4 }

const at = (row: number, col: number): CellPosition => ({ row, col })

describe('isGridNavKey', () => {
  test('recognises every navigation key', () => {
    expect(GRID_NAV_KEYS.every((key) => isGridNavKey(key))).toBe(true)
  })

  test('rejects the keys the grid must leave alone', () => {
    // Enter / F2 open the editor, Escape closes it, Tab commits and advances,
    // and a printable character types. If any of these were treated as a
    // navigation key the grid would swallow it and the cell would never edit.
    const notNavigation = ['Enter', 'Escape', 'Tab', 'F2', 'a', ' ', 'Delete']
    expect(notNavigation.filter((key) => isGridNavKey(key))).toEqual([])
  })
})

describe('nextCellPosition — movement', () => {
  test('arrows move exactly one cell along their own axis', () => {
    expect(nextCellPosition('ArrowDown', at(3, 2), BOUNDS)).toEqual(at(4, 2))
    expect(nextCellPosition('ArrowUp', at(3, 2), BOUNDS)).toEqual(at(2, 2))
    expect(nextCellPosition('ArrowRight', at(3, 2), BOUNDS)).toEqual(at(3, 3))
    expect(nextCellPosition('ArrowLeft', at(3, 2), BOUNDS)).toEqual(at(3, 1))
  })

  test('a vertical move holds its column and a horizontal move holds its row', () => {
    // The property that makes a column readable top-to-bottom without drift.
    expect(nextCellPosition('ArrowDown', at(0, 1), BOUNDS).col).toBe(1)
    expect(nextCellPosition('ArrowRight', at(5, 0), BOUNDS).row).toBe(5)
  })

  test('Home and End stay on the row they started on', () => {
    // The distinguishing property against "go to the start / end of the grid".
    expect(nextCellPosition('End', at(7, 1), BOUNDS)).toEqual(at(7, 3))
    expect(nextCellPosition('Home', at(7, 1), BOUNDS)).toEqual(at(7, 0))
  })

  test('PageDown and PageUp move further than one row, and keep their column', () => {
    const down = nextCellPosition('PageDown', at(0, 2), BOUNDS)
    expect(down.row).toBeGreaterThan(1)
    expect(down.col).toBe(2)
    expect(nextCellPosition('PageUp', at(11, 2), BOUNDS).row).toBeLessThan(10)
  })
})

describe('nextCellPosition — the cursor stops at the edges', () => {
  test('ArrowUp at the top row holds position rather than wrapping to the bottom', () => {
    expect(nextCellPosition('ArrowUp', at(0, 1), BOUNDS)).toEqual(at(0, 1))
  })

  test('ArrowLeft in the first column holds position rather than wrapping to the previous row', () => {
    // A wrap here would silently change RECORD while the reader believes they
    // are still moving within one.
    expect(nextCellPosition('ArrowLeft', at(4, 0), BOUNDS)).toEqual(at(4, 0))
  })

  test('ArrowDown on the last row and ArrowRight in the last column both hold', () => {
    expect(nextCellPosition('ArrowDown', at(11, 3), BOUNDS)).toEqual(at(11, 3))
    expect(nextCellPosition('ArrowRight', at(11, 3), BOUNDS)).toEqual(at(11, 3))
  })

  test('PageDown past the end clamps on the last row instead of losing the cursor', () => {
    const afterFour = [0, 1, 2, 3].reduce(
      (pos) => nextCellPosition('PageDown', pos, BOUNDS),
      at(0, 0)
    )
    expect(afterFour).toEqual(at(11, 0))
  })

  test('PageUp past the start clamps on the first row', () => {
    const afterFive = [0, 1, 2, 3, 4].reduce(
      (pos) => nextCellPosition('PageUp', pos, BOUNDS),
      at(11, 0)
    )
    expect(afterFive).toEqual(at(0, 0))
  })

  test('a single-cell grid is a fixed point for every navigation key', () => {
    // The degenerate case that would otherwise produce an index of -1 and a
    // cursor pointing at no cell at all.
    const tiny: GridBounds = { rowCount: 1, colCount: 1 }
    const moved = GRID_NAV_KEYS.map((key) => nextCellPosition(key, at(0, 0), tiny))
    expect(moved.every((pos) => pos.row === 0 && pos.col === 0)).toBe(true)
  })
})

describe('nextCellPosition — the page step', () => {
  test('PageDown travels PAGE_STEP_ROWS when there is room', () => {
    const roomy: GridBounds = { rowCount: PAGE_STEP_ROWS * 3, colCount: 2 }
    expect(nextCellPosition('PageDown', at(0, 0), roomy).row).toBe(PAGE_STEP_ROWS)
  })

  test('PageUp is the exact inverse of PageDown away from the edges', () => {
    const roomy: GridBounds = { rowCount: PAGE_STEP_ROWS * 3, colCount: 2 }
    const there = nextCellPosition('PageDown', at(PAGE_STEP_ROWS, 1), roomy)
    expect(nextCellPosition('PageUp', there, roomy)).toEqual(at(PAGE_STEP_ROWS, 1))
  })
})
