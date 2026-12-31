/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CACHE_CAPACITY, rememberBounded } from './webhook-project-key'

const filled = (count: number): Map<string, number> => {
  const map = new Map<string, number>()
  Array.from({ length: count }, (_, index) => rememberBounded(map, `key-${index}`, index))
  return map
}

describe('rememberBounded', () => {
  test('holds every key up to the capacity', () => {
    const map = filled(CACHE_CAPACITY)
    expect(map.size).toBe(CACHE_CAPACITY)
    expect(map.has('key-0')).toBe(true)
  })

  test('never grows past the capacity, however many keys arrive', () => {
    const map = filled(CACHE_CAPACITY * 3)
    expect(map.size).toBe(CACHE_CAPACITY)
  })

  test('forgets the oldest key first', () => {
    const map = filled(CACHE_CAPACITY + 2)
    expect(map.has('key-0')).toBe(false)
    expect(map.has('key-1')).toBe(false)
    expect(map.has('key-2')).toBe(true)
    expect(map.has(`key-${CACHE_CAPACITY + 1}`)).toBe(true)
  })

  test('a key stored again becomes the newest, so it outlives older ones', () => {
    const map = filled(CACHE_CAPACITY)
    rememberBounded(map, 'key-0', 42)
    rememberBounded(map, 'fresh', -1)
    expect(map.get('key-0')).toBe(42)
    expect(map.has('key-1')).toBe(false)
    expect(map.size).toBe(CACHE_CAPACITY)
  })
})
