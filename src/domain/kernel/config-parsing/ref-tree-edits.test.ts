/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { editsBetween } from './ref-tree-edits'

describe('editsBetween', () => {
  test('answers nothing to do for the same tree, whatever the order of its keys', () => {
    expect(editsBetween({ a: 1, b: [2] }, { b: [2], a: 1 })).toEqual([])
  })

  test('sets, adds and removes keys where they stand', () => {
    expect(editsBetween({ a: { b: 1, c: 2 } }, { a: { b: 3, d: 4 } })).toEqual([
      { kind: 'set', at: ['a'], step: 'b', value: 3 },
      { kind: 'add', at: ['a'], key: 'd', value: 4 },
      { kind: 'remove', at: ['a'], step: 'c' },
    ])
  })

  test('edits a list in place, then removes from its end, then inserts in order', () => {
    const old = [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }]
    const next = [{ name: 'a', x: 1 }, { name: 'n' }, { name: 'd' }]
    expect(editsBetween(old, next)?.map(({ kind }) => kind)).toEqual(['add', 'set', 'remove'])
    expect(editsBetween([1, 2], [1, 5, 2, 6])).toEqual([
      { kind: 'insert', at: [], index: 1, value: 5 },
      { kind: 'insert', at: [], index: 3, value: 6 },
    ])
  })

  test('replaces a list whose items changed places', () => {
    expect(editsBetween({ a: [1, 2] }, { a: [2, 1] })).toEqual([
      { kind: 'set', at: [], step: 'a', value: [2, 1] },
    ])
  })

  test('answers nothing when the document itself becomes something else', () => {
    expect(editsBetween({ a: 1 }, 'a')).toBeUndefined()
    expect(editsBetween({ a: 1 }, { b: 1 })).toBeUndefined()
  })
})
