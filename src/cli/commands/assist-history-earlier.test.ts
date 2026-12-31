/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { earlierHistory } from './assist-history-earlier'
import type { SavedCheckpoint } from './assist-checkpoints'
import type { StoredLine } from './assist-transcript'

const at = (minute: number): string => `2026-12-18T17:${String(minute).padStart(2, '0')}:00Z`

const card = (minute: number, text: string, names: Partial<StoredLine>): StoredLine => ({
  at: at(minute),
  type: 'change',
  turnId: 't',
  text,
  ...names,
})

/** A point an earlier version kept before a whole request: the root file alone, no kind. */
const REQUEST: SavedCheckpoint = {
  id: 'request',
  at: at(1),
  text: 'Track my suppliers',
  configText: 'name: atelier',
  counts: { clients: 2 },
}

/** A point kept before one change. */
const CHANGE: SavedCheckpoint = {
  id: 'change',
  at: at(5),
  kind: 'change',
  text: 'Added a due date.',
  configText: 'name: atelier',
  files: { 'app.yaml': 'name: atelier', 'config/a.yaml': 'a' },
  made: { 'config/a.yaml': '1' },
  counts: {},
}

describe('earlierHistory', () => {
  test('lists each change once, with the way back kept for it', () => {
    const { entries, points } = earlierHistory(
      [CHANGE, { ...CHANGE, id: 'back', at: at(6), kind: 'restore', touchedData: true }],
      [card(5, 'Added a due date.', { changeId: 'change' })],
      'app.yaml'
    )
    expect(entries.map(({ id, kind, canGoBack }) => [id, kind, canGoBack])).toEqual([
      ['change', 'change', true],
      ['back', 'restore', true],
    ])
    expect(entries[1]?.touchedData).toBe(true)
    expect(points.get('change')).toEqual({
      files: CHANGE.files ?? {},
      made: { 'config/a.yaml': '1' },
      counts: {},
    })
  })

  test("gives a request's point to its first change, and none to the others", () => {
    const { entries, points } = earlierHistory(
      [REQUEST],
      [
        card(2, 'Added Suppliers.', { checkpointId: 'request' }),
        card(3, 'Added the page Suppliers.', { checkpointId: 'request' }),
      ],
      'app.yaml'
    )
    expect(entries.map(({ text, kind, canGoBack }) => [text, kind, canGoBack])).toEqual([
      ['Added Suppliers.', 'change', true],
      ['Added the page Suppliers.', 'change', false],
    ])
    expect(points.get(entries[0]?.id ?? '')).toEqual({
      files: { 'app.yaml': 'name: atelier' },
      made: {},
      counts: { clients: 2 },
    })
  })

  test('lists a change whose point is lost with no way back, and a point no change is known for not at all', () => {
    const { entries, points } = earlierHistory(
      [REQUEST],
      [
        card(2, 'Added Clients.', {}),
        card(3, 'Added a due date.', { changeId: 'gone' }),
        { at: at(4), type: 'content', turnId: 't', text: 'Done.' },
      ],
      'app.yaml'
    )
    expect(entries.map(({ text, canGoBack }) => [text, canGoBack])).toEqual([
      ['Added Clients.', false],
      ['Added a due date.', false],
    ])
    expect(points.size).toBe(0)
  })

  test('keeps the newest 50 lines, and drops the points of the others', () => {
    const saved = Array.from({ length: 55 }, (_, index) => ({
      ...CHANGE,
      id: `change-${String(index)}`,
      at: at(index),
    }))
    const { entries, points } = earlierHistory(saved, [], 'app.yaml')
    expect(entries).toHaveLength(50)
    expect(entries[0]?.id).toBe('change-5')
    expect(points.has('change-4')).toBe(false)
  })
})
