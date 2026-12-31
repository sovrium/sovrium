/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { cutOf, entriesOf, kindHeld, numberText, plainNumber } from './held-value-service'

describe('kindHeld()', () => {
  test.each([
    ['integer', '42'],
    ['integer', '42.0'],
    ['numeric', '19.9900'],
    ['boolean', '1'],
    ['boolean', '0.0'],
    ['boolean', 'false'],
    ['date', '2026-01-02'],
    ['datetime', '2026-01-02T03:04:05.123456Z'],
    ['time', '08:05:00'],
    ['choices', '["New","Won"]'],
    ['choices', '[]'],
    ['choice', 'No longer offered'],
    ['choice', '[1]'],
    ['choice', '["New"]'],
    ['text', '["New"]'],
  ] as const)('reads as %s what that kind can read: %s', (kind, held) => {
    expect(kindHeld(held, kind)).toBe(kind)
  })

  test.each([
    ['integer', '2.5'],
    ['integer', 'soon'],
    ['numeric', 'NaN'],
    ['boolean', '42'],
    ['boolean', 'yes'],
    ['date', 'soon'],
    ['date', '2026-01-02T03:04:05Z'],
    ['datetime', '08:05'],
    ['time', '2026-01-02T03:04:05Z'],
    ['choices', 'New'],
    ['choices', '12'],
    ['choices', '[{"door":"back"}]'],
    ['date', '["New","Won"]'],
    ['boolean', '[1]'],
    ['time', '[]'],
  ] as const)('reads as a text what %s cannot read: %s', (kind, held) => {
    expect(kindHeld(held, kind)).toBe('text')
  })
})

describe('cutOf()', () => {
  test('tells the values a change keeps only in part from those it keeps whole', () => {
    expect(cutOf('numeric', 'integer')?.('19.99')).toBe(true)
    expect(cutOf('numeric', 'integer')?.('19.00')).toBe(false)
    expect(cutOf('text', 'date')?.('2026-01-02T03:04Z')).toBe(true)
    expect(cutOf('text', 'date')?.('2026-01-02')).toBe(false)
    expect(cutOf('choice', 'time')?.('08:05:30.1234')).toBe(true)
  })

  test('answers nothing for a change that keeps no part, or an unknown kind', () => {
    expect(cutOf('text', 'integer')).toBeUndefined()
    expect(cutOf('date', 'datetime')).toBeUndefined()
    expect(cutOf(undefined, 'date')).toBeUndefined()
  })
})

describe('the texts numbers and lists are held as', () => {
  test('a number loses the zeros it is padded with, and is none when it is not finite', () => {
    expect(['42.0000', '19.990', '100', 'soon'].map(plainNumber)).toEqual([
      ...['42', '19.99', '100', 'soon'],
    ])
    expect([' 7 ', '1e3', 'Infinity', 'NaN', ''].map(numberText)).toEqual([
      ...['7', '1e3'],
      ...[undefined, undefined, undefined],
    ])
  })

  test('a list gives its entries, any other text none', () => {
    expect(entriesOf('["New",2]')).toEqual(['New', '2'])
    expect(entriesOf('New')).toEqual([])
  })
})
