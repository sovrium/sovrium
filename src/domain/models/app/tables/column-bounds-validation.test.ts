/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findColumnBoundRefusal } from './column-bounds-validation'

const columns = [
  { name: 'places', type: 'integer', min: 1, max: 12 },
  { name: 'room', type: 'single-select', options: ['north', { value: 'south', label: 'South' }] },
  { name: 'note', type: 'single-line-text' },
]

describe('findColumnBoundRefusal', () => {
  test('names a number above its maximum, and the maximum', () => {
    expect(findColumnBoundRefusal(columns, { places: 40 })).toEqual({
      field: 'places',
      key: 'form.aboveMaxNamed',
      values: { max: 12 },
    })
  })

  test('names a number below its minimum, read from text too', () => {
    expect(findColumnBoundRefusal(columns, { places: '0' })).toEqual({
      field: 'places',
      key: 'form.belowMinNamed',
      values: { min: 1 },
    })
  })

  test('names a number column holding no number', () => {
    expect(findColumnBoundRefusal(columns, { places: 'many' })?.key).toBe('form.invalidNumberNamed')
  })

  test('names a fraction for a whole-number column, a rating included', () => {
    expect(findColumnBoundRefusal(columns, { places: '2.5' })?.key).toBe('form.wholeNumberNamed')
    expect(findColumnBoundRefusal([{ name: 'stars', type: 'rating' }], { stars: 3.5 })?.key).toBe(
      'form.wholeNumberNamed'
    )
    expect(findColumnBoundRefusal(columns, { places: '3' })).toBeUndefined()
  })

  test('names a choice the column does not offer', () => {
    expect(findColumnBoundRefusal(columns, { room: 'attic' })?.key).toBe(
      'form.optionNotOfferedNamed'
    )
    expect(findColumnBoundRefusal(columns, { room: 'south' })).toBeUndefined()
  })

  test('names a link to more records than its column allows', () => {
    const links = [{ name: 'programmes', type: 'relationship', maxLinked: 2 }]
    expect(findColumnBoundRefusal(links, { programmes: ['1', '2', '3'] })).toEqual({
      field: 'programmes',
      key: 'form.aboveMaxNamed',
      values: { max: 2 },
    })
    expect(findColumnBoundRefusal(links, { programmes: ['1', '2'] })).toBeUndefined()
    expect(findColumnBoundRefusal(links, { programmes: '1' })).toBeUndefined()
  })

  test('judges nothing absent, empty or unbounded', () => {
    expect(findColumnBoundRefusal(columns, { places: '', room: '', note: 'x' })).toBeUndefined()
    expect(findColumnBoundRefusal(columns, {})).toBeUndefined()
  })
})
