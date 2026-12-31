/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CANVAS_GAP, canvasLayoutOf } from './claude-design-canvas-layout'

describe('canvasLayoutOf', () => {
  const layout = canvasLayoutOf(
    [
      { sectionAt: 0, pageAt: 0, width: 1280, height: 500 },
      { sectionAt: 0, pageAt: 0, width: 390, height: 700 },
      { sectionAt: 0, pageAt: 1, width: 1280, height: 300 },
      { sectionAt: 1, pageAt: 2, width: 1280, height: 200 },
    ],
    2
  )

  test('the pages of a section share a row, 80 px apart', () => {
    expect(layout.boards[0]?.y).toBe(layout.boards[2]?.y)
    expect((layout.boards[2]?.x ?? 0) - 1280).toBe(CANVAS_GAP)
  })

  test("a page's other board sits under its default board", () => {
    expect(layout.boards[1]).toEqual({ x: 0, y: (layout.boards[0]?.y ?? 0) + 500 + CANVAS_GAP })
  })

  test('each section is a row under the tallest column of the last, under its note', () => {
    const second = layout.boards[3]?.y ?? 0
    expect(second).toBeGreaterThan((layout.boards[1]?.y ?? 0) + 700)
    expect(layout.notes[1]?.y).toBeLessThan(second)
    expect(layout.notes[1]?.y).toBeGreaterThan(second - 200)
  })
})
