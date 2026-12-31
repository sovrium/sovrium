/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { firstOfEachKey } from './deduplicate-service'

const idOf = (item: unknown): unknown => (item as { readonly id?: unknown }).id

describe('firstOfEachKey', () => {
  test('keeps the first item of each key, in order, the items without it as one', () => {
    const items = [{ id: 2, at: 'a' }, { id: 1 }, { at: 'b' }, { id: 2, at: 'c' }, { at: 'd' }]
    expect(firstOfEachKey(items, idOf)).toEqual([{ id: 2, at: 'a' }, { id: 1 }, { at: 'b' }])
  })

  test('tells a text key from a number, and gives an empty list for none', () => {
    expect(firstOfEachKey([{ id: 1 }, { id: '1' }], idOf)).toEqual([{ id: 1 }, { id: '1' }])
    expect(firstOfEachKey([], idOf)).toEqual([])
  })

  test('takes time with the size of the list', () => {
    const items = Array.from({ length: 300_000 }, (_, id) => ({ id }))
    expect(firstOfEachKey(items, idOf).length).toBe(items.length)
  }, 20_000)
})
