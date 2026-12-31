/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mergedStateBoards } from './claude-design-canvas-boards'
import type { ParsedPageDrawing } from './page-drawing'

const drawingOf = (board: string, heading: string, extra = false): ParsedPageDrawing => ({
  board,
  tree: {
    format: 'sovrium.design-system.page-tree',
    version: 1,
    page: 'not-found',
    nodes: [
      { id: 'not-found:/components/0', type: 'text', content: heading, children: [] },
      ...(extra
        ? [{ id: 'not-found:/components/1', type: 'text', content: 'History', children: [] }]
        : []),
    ],
  },
  exported: [],
  stamped: true,
  offScale: [],
  notAKitComponent: [],
})

describe('mergedStateBoards', () => {
  test('an edit made on a state board is read as an edit of the page', () => {
    const read = mergedStateBoards([
      { drawing: drawingOf('a', 'No such berth'), state: undefined },
      { drawing: drawingOf('b', 'No berth by that name'), state: 'theme=dark' },
    ])
    expect(read.refused).toEqual([])
    expect(read.pages).toHaveLength(1)
    expect(read.pages[0]?.board).toBe('a')
    expect(read.pages[0]?.tree.nodes[0]?.content).toBe('No berth by that name')
  })

  test('a node only a state board draws is not added to the page', () => {
    const read = mergedStateBoards([
      { drawing: drawingOf('a', 'Same'), state: undefined },
      { drawing: drawingOf('b', 'Same', true), state: 'tab=history' },
    ])
    expect(read.pages[0]?.tree.nodes).toHaveLength(1)
  })

  test('two default boards of one page are both refused', () => {
    const read = mergedStateBoards([
      { drawing: drawingOf('a', 'One'), state: undefined },
      { drawing: drawingOf('b', 'Two'), state: undefined },
    ])
    expect(read.pages).toEqual([])
    expect(read.refused.map((finding) => finding.board)).toEqual(['a', 'b'])
  })
})
