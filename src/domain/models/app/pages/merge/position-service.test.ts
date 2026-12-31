/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { placedDrawnNodes, type DrawnNode, type DrawnPage } from '../page-drawing'
import { matchByPosition, reshapedUnstamped, restampedDrawing, unstamped } from './position-service'
import type { CurrentNode } from './edits-service'

const text = (content: string): DrawnNode => ({ type: 'text', content, children: [] })

const drawing = (nodes: readonly DrawnNode[]): DrawnPage => ({ page: 'usage', nodes, stamp: [] })

/** The usage page's two texts, as the merge reads them. */
const CURRENT = [0, 1].map(
  (index) => ({ id: `usage:/components/${index}`, type: 'text' }) as unknown as CurrentNode
)

describe('unstamped', () => {
  test('holds for a drawing with no stamp and no node id, not for a stamped one', () => {
    const plain = drawing([text('A')])
    expect(unstamped(plain, placedDrawnNodes(plain.nodes))).toBe(true)
    const tagged = drawing([{ ...text('A'), id: 'usage:/components/0' }])
    expect(unstamped(tagged, placedDrawnNodes(tagged.nodes))).toBe(false)
  })
})

describe('matchByPosition', () => {
  test('matches each node at its place when the shape is the same, else nothing', () => {
    const same = placedDrawnNodes([text('A'), text('B')])
    expect(matchByPosition(same, CURRENT, 'usage').size).toBe(2)
    const longer = placedDrawnNodes([text('A'), text('B'), text('C')])
    expect(matchByPosition(longer, CURRENT, 'usage').size).toBe(0)
  })
})

describe('reshapedUnstamped', () => {
  test('a board in its page shape is not reshaped', () => {
    expect(reshapedUnstamped(drawing([text('A'), text('B')]), CURRENT, 'usage')).toBe(false)
  })

  test('a node added or removed reshapes it', () => {
    expect(reshapedUnstamped(drawing([text('A')]), CURRENT, 'usage')).toBe(true)
    expect(reshapedUnstamped(drawing([text('A'), text('B'), text('C')]), CURRENT, 'usage')).toBe(
      true
    )
  })

  test('an empty board of an empty page is not reshaped', () => {
    expect(reshapedUnstamped(drawing([]), [], 'usage')).toBe(false)
  })
})

/** The path id of the usage page's top-level node at `index`. */
const id = (index: number) => `usage:/components/${index}`

describe('restampedDrawing', () => {
  const hash = 'a'.repeat(64)
  const stamped = (nodes: readonly DrawnNode[], ids: readonly number[]): DrawnPage => ({
    page: 'usage',
    nodes,
    stamp: ids.map((index) => ({ id: id(index), contentHash: hash })),
  })
  /** What an unedited export of the written page draws: a note, then the heading. */
  const written = stamped(
    [
      { ...text('Note'), id: id(0) },
      { ...text('Seats'), id: id(1) },
    ],
    [0, 1]
  )
  const tree = [
    { id: id(0), type: 'text', content: 'Note', children: [] },
    { id: id(1), type: 'text', content: 'Seats', children: [] },
  ]

  test('reads a board drawn before a write with the places its nodes have now', () => {
    // The board stamped the heading at 0, then the note was drawn in front of it.
    const board = stamped([text('Note'), { ...text('Seats'), id: id(0) }], [0])
    const read = restampedDrawing(board, written, tree)
    expect(read.nodes.map((node) => node.id)).toEqual([id(0), id(1)])
    expect(read.stamp).toEqual(written.stamp)
  })

  test('keeps the stamps of a reorder, of an edit, and of a board that changed shape', () => {
    const reordered = stamped(
      [
        { ...text('Seats'), id: id(1) },
        { ...text('Note'), id: id(0) },
      ],
      [0, 1]
    )
    expect(restampedDrawing(reordered, written, tree)).toBe(reordered)
    const edited = stamped([text('A new note'), { ...text('Seats'), id: id(0) }], [0])
    expect(restampedDrawing(edited, written, tree)).toBe(edited)
    const longer = stamped([text('Note'), text('More'), { ...text('Seats'), id: id(0) }], [0])
    expect(restampedDrawing(longer, written, tree)).toBe(longer)
  })
})
