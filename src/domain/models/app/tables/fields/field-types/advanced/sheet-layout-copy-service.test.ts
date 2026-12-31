/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  closedLayoutOf,
  groupLevelsOf,
  layoutUnitsOf,
  openLayout,
} from './sheet-layout-copy-service'

describe('groups', () => {
  test('groups 2–20, 4–9 and 5–6 nest at levels 1, 2 and 3', () => {
    expect(
      groupLevelsOf([
        { from: 2, count: 19 },
        { from: 4, count: 6 },
        { from: 5, count: 2 },
      ])
    ).toEqual([1, 2, 3])
  })
})

describe('the layout as the document keeps it', () => {
  test('opens with numbers, closes with letters, every empty key left out', () => {
    const stored = {
      merges: ['A1:D1'],
      frozen: { rows: 2 },
      hiddenColumns: [{ from: 'F', count: 1 }],
      rowGroups: [{ from: 8, count: 4, collapsed: true }],
      columnWidths: [{ from: 'A', count: 1, size: 220 }],
    }
    const layout = openLayout(stored)
    expect(layout.columns.hidden).toEqual([{ from: 6, count: 1 }])
    expect(layoutUnitsOf(stored)).toBe(4)
    expect(closedLayoutOf(layout)).toEqual(stored)
    expect(closedLayoutOf(openLayout({}))).toEqual({})
  })
})
