/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { compareCursorValues, readItemField, selectNewItems } from './filter-new-service'

const a = { id: 'a', at: '2026-09-17T08:00:00Z' }
const b = { id: 'b', at: '2026-09-20T10:00:00Z' }
const c = { id: 'c', at: '2026-09-22T14:30:00Z' }
const options = { key: 'id', initial: 'skip', remember: 1000 } as const

describe('selectNewItems', () => {
  test('first run with skip returns nothing and remembers every key', () => {
    const result = selectNewItems([a, b], { seen: undefined, cursor: undefined }, options)
    expect(result.items).toEqual([])
    expect(result.seen).toEqual(['b', 'a'])
  })

  test('first run with emit returns every item in page order', () => {
    const result = selectNewItems(
      [a, b],
      { seen: undefined, cursor: undefined },
      { ...options, initial: 'emit' }
    )
    expect(result.items).toEqual([a, b])
  })

  test('drops keys already returned, even with changed fields', () => {
    const result = selectNewItems(
      [{ ...b, label: 'x' }, c],
      { seen: ['b'], cursor: undefined },
      options
    )
    expect(result.items).toEqual([c])
    expect(result.seen).toEqual(['c', 'b'])
  })

  test('drops items at or below the cursor and moves the cursor up', () => {
    const late = { id: 'late', at: '2026-09-19T00:00:00Z' }
    const result = selectNewItems(
      [late, c],
      { seen: ['b'], cursor: b.at },
      { ...options, cursorField: 'at' }
    )
    expect(result.items).toEqual([c])
    expect(result.cursor).toBe(c.at)
  })

  test('reports no cursor change when nothing is newer', () => {
    const result = selectNewItems(
      [b],
      { seen: ['b'], cursor: b.at },
      { ...options, cursorField: 'at' }
    )
    expect(result.cursor).toBeUndefined()
  })

  test('caps what it remembers', () => {
    const result = selectNewItems(
      [a, b, c],
      { seen: ['z'], cursor: undefined },
      { ...options, remember: 2 }
    )
    expect(result.seen).toEqual(['c', 'b'])
  })
})

describe('compareCursorValues', () => {
  test('compares ISO dates by instant and numbers numerically', () => {
    expect(compareCursorValues('2026-09-20T10:00:00Z', '2026-09-20T12:00:00+02:00')).toBe(0)
    expect(compareCursorValues(10, '9')).toBeGreaterThan(0)
  })
})

describe('readItemField', () => {
  test('sorts a page as long as a webhook carries in time with its length', () => {
    const page = Array.from({ length: 200_000 }, (_, id) => ({ id }))
    const seen = page.slice(0, 100_000).map(({ id }) => String(id))
    const result = selectNewItems(
      [...page, ...page],
      { seen, cursor: undefined },
      { ...options, remember: 300_000 }
    )
    expect(result.items).toEqual(page.slice(100_000))
    expect(result.seen.length).toBe(200_000)
  }, 5000)

  test('reads a dot path', () => {
    expect(readItemField({ meta: { id: 7 } }, 'meta.id')).toBe(7)
    expect(readItemField({ meta: null }, 'meta.id')).toBeUndefined()
  })

  test('reads the fields an item holds itself, whatever their name', () => {
    expect(readItemField({ constructor: 'Sogea' }, 'constructor')).toBe('Sogea')
    expect(readItemField({ id: 7 }, 'constructor')).toBeUndefined()
    expect(readItemField({ meta: {} }, 'meta.toString')).toBeUndefined()
  })
})
