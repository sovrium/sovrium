/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  expectOperator,
  expectWord,
  isFail,
  isOperator,
  isWord,
  lower,
  tokenAt,
  unexpected,
  type Reader,
} from './formula-reader'
import { tokenize } from './formula-tokenizer'

const readerOf = (text: string): Reader => ({
  tokens: tokenize(text),
  fieldNames: new Set(),
  end: text.length + 1,
})

describe('the formula reader', () => {
  test('looks at tokens by position', () => {
    const reader = readerOf('Not ( x')
    expect(lower(tokenAt(reader, 0))).toBe('not')
    expect(isWord(tokenAt(reader, 0), 'not')).toBe(true)
    expect(isOperator(tokenAt(reader, 1), '(')).toBe(true)
    expect(tokenAt(reader, 9)).toBeUndefined()
  })

  test('expects a token, or fails where it is not', () => {
    const reader = readerOf('a , b')
    expect(expectOperator(reader, 1, ',')).toEqual({ value: true, next: 2 })
    expect(expectWord(reader, 0, 'a')).toEqual({ value: true, next: 1 })
    const failed = expectOperator(reader, 0, ')')
    expect(isFail(failed) && failed.failure).toEqual({
      kind: 'unreadable',
      at: 1,
      what: 'unexpected a',
    })
  })

  test('a missing token past the end is a missing operand', () => {
    expect(unexpected(readerOf('a'), 1).failure).toEqual({
      kind: 'unreadable',
      at: 2,
      what: 'an operator is missing its operand',
    })
  })
})
