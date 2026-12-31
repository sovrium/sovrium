/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  testSaid,
  testSaidWith,
  testWords,
  withPlainTests,
} from './edit-operation-test-words-service'

const read = (words: readonly string[]) => words.map(testSaid)

describe('testSaid', () => {
  test('reads a comparison in English, in French and as a symbol', () => {
    expect(read(['greater-than', 'more than', 'plus de', '>', 'after'])).toEqual(
      Array.from({ length: 5 }, () => 'after')
    )
    expect(read(['less-than', 'Less Than', 'moins de', '<', 'before'])).toEqual(
      Array.from({ length: 5 }, () => 'before')
    )
    expect(read(['at least', 'au-moins', '>=', 'greater_than_or_equal_to'])).toEqual(
      Array.from({ length: 4 }, () => 'at-least')
    )
    expect(read(['at most', 'au plus', '<=', 'on or before'])).toEqual(
      Array.from({ length: 4 }, () => 'at-most')
    )
  })

  test('reads nothing in a word that is no test', () => {
    expect(testSaid('contains')).toBeUndefined()
    expect(testSaid('late')).toBeUndefined()
  })
})

describe('testSaidWith', () => {
  test('tells a quantity and a symbol from the order of days, in English and in French', () => {
    for (const word of ['more-than', 'over', 'plus de', 'moins de', 'au moins', 'less than'])
      expect(testSaidWith(word)?.with).toBe('quantity')
    for (const word of ['>', '<', '>=', '<=']) expect(testSaidWith(word)?.with).toBe('symbol')
    for (const word of ['before', 'avant', 'apr\u00e8s', 'on or after', 'on-or-before'])
      expect(testSaidWith(word)?.with).toBeUndefined()
  })

  test('takes a listed test as itself, with a space or a dash', () => {
    expect(testSaidWith('at-least')).toEqual({ is: 'at-least' })
    expect(testSaidWith('At Most')).toEqual({ is: 'at-most' })
  })
})

describe('withPlainTests', () => {
  test('keeps an order of days apart from a quantity', () => {
    expect(withPlainTests('Due on or after today')).toBe('Due on-or-after today')
    expect(withPlainTests('Due less than or equal to 3')).toBe('Due at most 3')
  })

  test('leaves no "or" in a test, and every other "or" where it is', () => {
    expect(withPlainTests('Total greater than or equal to 10 or Status is Sent')).toBe(
      'Total at least 10 or Status is Sent'
    )
  })
})

describe('testWords', () => {
  test('says an order as a person does, on a number and on a date', () => {
    expect(testWords('after', true)).toBe('is more than')
    expect(testWords('after', false)).toBe('is after')
    expect(testWords('equal-to', true)).toBe('is')
  })
})
