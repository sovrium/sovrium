/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { arityText, fitsArity, parameterType } from './catalogue-signature'

describe('arityText', () => {
  test('reads an arity as sentence S2 writes it', () => {
    expect(arityText({ min: 1, max: 1 })).toBe('1')
    expect(arityText({ min: 1, max: 2 })).toBe('1 or 2')
    expect(arityText({ min: 2, max: 4 })).toBe('2 to 4')
    expect(arityText({ min: 1, max: Number.POSITIVE_INFINITY })).toBe('at least 1')
  })
})

describe('fitsArity and parameterType', () => {
  test('a count fits between the bounds, and the last parameter repeats', () => {
    expect(fitsArity({ min: 1, max: 2 }, 0)).toBe(false)
    expect(fitsArity({ min: 1, max: 2 }, 2)).toBe(true)
    const signature = {
      name: 'TEXTJOIN',
      aliases: [],
      family: 'text' as const,
      arity: { min: 3, max: Number.POSITIVE_INFINITY },
      params: ['text', 'boolean', 'any'] as const,
      result: 'text' as const,
    }
    expect(parameterType(signature, 1)).toBe('boolean')
    expect(parameterType(signature, 9)).toBe('any')
  })
})
