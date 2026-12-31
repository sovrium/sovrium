/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addressOf,
  boundingRectangleOf,
  columnLettersOf,
  columnNumberOf,
  isInside,
  positionOf,
  rangeOf,
  rectangleOf,
  rectanglesOverlap,
} from './sheet-address-service'

describe('A1 notation', () => {
  test('column letters and numbers convert both ways', () => {
    expect(columnNumberOf('A')).toBe(1)
    expect(columnNumberOf('Z')).toBe(26)
    expect(columnNumberOf('AA')).toBe(27)
    expect(columnNumberOf('XFD')).toBe(16_384)
    expect(columnLettersOf(1)).toBe('A')
    expect(columnLettersOf(28)).toBe('AB')
    expect(columnLettersOf(16_384)).toBe('XFD')
  })

  test('an address reads as its position and back', () => {
    expect(positionOf('B12')).toEqual({ column: 2, row: 12 })
    expect(positionOf('b12')).toBeUndefined()
    expect(positionOf('B0')).toBeUndefined()
    expect(addressOf({ column: 27, row: 3 })).toBe('AA3')
  })

  test('a range reads as its rectangle, corners in any order', () => {
    expect(rectangleOf('D9:B2')).toEqual({ top: 2, bottom: 9, left: 2, right: 4 })
    expect(rectangleOf('C3')).toEqual({ top: 3, bottom: 3, left: 3, right: 3 })
    expect(rectangleOf('nope')).toBeUndefined()
    expect(rangeOf({ top: 2, bottom: 9, left: 2, right: 4 })).toBe('B2:D9')
    expect(rangeOf({ top: 3, bottom: 3, left: 3, right: 3 })).toBe('C3')
  })

  test('rectangles hold positions and overlap one another', () => {
    const box = { top: 2, bottom: 4, left: 2, right: 3 }
    expect(isInside({ column: 3, row: 4 }, box)).toBe(true)
    expect(isInside({ column: 4, row: 4 }, box)).toBe(false)
    expect(rectanglesOverlap(box, { top: 4, bottom: 9, left: 1, right: 2 })).toBe(true)
    expect(rectanglesOverlap(box, { top: 5, bottom: 9, left: 1, right: 2 })).toBe(false)
    expect(
      boundingRectangleOf([
        { column: 2, row: 7 },
        { column: 5, row: 1 },
      ])
    ).toEqual({ top: 1, bottom: 7, left: 2, right: 5 })
    expect(boundingRectangleOf([])).toBeUndefined()
  })
})
