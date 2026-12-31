/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mapStringsDeep } from './map-strings-deep'

const upper = (s: string) => s.toUpperCase()

describe('mapStringsDeep', () => {
  test('transforms a bare string', () => {
    expect(mapStringsDeep('hello', upper)).toBe('HELLO')
  })

  test('walks nested arrays and objects', () => {
    expect(mapStringsDeep({ a: ['x', { b: 'y' }], c: 'z' }, upper)).toEqual({
      a: ['X', { b: 'Y' }],
      c: 'Z',
    })
  })

  test('passes non-string leaves through unchanged', () => {
    expect(mapStringsDeep({ n: 42, b: true, u: null }, upper)).toEqual({ n: 42, b: true, u: null })
    expect(mapStringsDeep(7, upper)).toBe(7)
  })

  test('lets a transform replace a string leaf with a non-string value', () => {
    expect(mapStringsDeep({ groups: '$list' }, (s) => (s === '$list' ? ['a', 'b'] : s))).toEqual({
      groups: ['a', 'b'],
    })
  })

  test('passes a Date and every other non-plain object through as the same object', () => {
    const day = new Date('2026-11-02T00:00:00.000Z')
    const bytes = new Uint8Array([1, 2])
    const mapped = mapStringsDeep(
      { next_followup_at: day, raw: bytes, name: 'x' },
      upper
    ) as Record<string, unknown>
    expect(mapped['next_followup_at']).toBe(day)
    expect(mapped['raw']).toBe(bytes)
    expect(mapped['name']).toBe('X')
    expect(mapStringsDeep([day], upper)).toEqual([day])
  })

  test('walks into a prototype-less object as into an object literal', () => {
    const bare = Object.assign(Object.create(null) as Record<string, unknown>, { a: 'x' })
    expect(mapStringsDeep(bare, upper)).toEqual({ a: 'X' })
  })
})
