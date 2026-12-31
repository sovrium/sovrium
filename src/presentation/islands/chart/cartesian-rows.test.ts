/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { drawnKey, drawnRows, fieldOfDrawnKey, isStacked, valueAxisOver } from './cartesian-rows'

const ROWS = [
  { key: 'Q1', raw: { a: 10, b: 30 } },
  { key: 'Q2', raw: { a: 0, b: 50 } },
]

describe('isStacked', () => {
  test('only when every shown series names the same group', () => {
    expect(
      isStacked([
        { field: 'a', stack: 's' },
        { field: 'b', stack: 's' },
      ])
    ).toBe(true)
    expect(isStacked([{ field: 'a', stack: 's' }, { field: 'b' }])).toBe(false)
    expect(isStacked([])).toBe(false)
  })
})

describe('valueAxisOver', () => {
  test('spans the tallest mark, or the tallest column when stacked', () => {
    const shown = [{ field: 'a' }, { field: 'b' }]
    expect(valueAxisOver(ROWS, shown, { stacked: false, scale: undefined }).domain).toEqual([0, 50])
    expect(valueAxisOver(ROWS, shown, { stacked: true, scale: undefined }).domain).toEqual([0, 50])
    expect(
      valueAxisOver(ROWS, [{ field: 'a' }], { stacked: false, scale: undefined }).domain
    ).toEqual([0, 10])
  })
})

describe('drawnRows', () => {
  test('keeps the raw values and draws each shown series under its own key', () => {
    const axis = valueAxisOver(ROWS, [{ field: 'a' }], { stacked: false, scale: 'logarithmic' })
    const [, second] = drawnRows(ROWS, [{ field: 'a' }], axis)
    expect(second?.raw).toEqual({ a: 0, b: 50 })
    expect(second?.[drawnKey('a')]).toBe(axis.domain[0])
    expect(second?.[drawnKey('b')]).toBeUndefined()
  })

  test('a field named like a row property cannot overwrite it', () => {
    const rows = [{ key: 'Q1', raw: { key: 3 } }]
    const axis = valueAxisOver(rows, [{ field: 'key' }], { stacked: false, scale: undefined })
    expect(drawnRows(rows, [{ field: 'key' }], axis)[0]?.key).toBe('Q1')
    expect(fieldOfDrawnKey(drawnKey('key'))).toBe('key')
  })
})
