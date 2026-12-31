/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { escapeRegExp } from './escape-regexp'

describe('escapeRegExp', () => {
  test('leaves text with no metacharacter untouched', () => {
    expect(escapeRegExp('formula-field')).toBe('formula-field')
  })

  test('escapes every ECMAScript metacharacter', () => {
    for (const character of [
      '.',
      '*',
      '+',
      '?',
      '^',
      '$',
      '{',
      '}',
      '(',
      ')',
      '|',
      '[',
      ']',
      '\\',
    ]) {
      expect(escapeRegExp(character)).toBe(`\\${character}`)
    }
  })

  test('escapes the backslash so it cannot consume the next character', () => {
    expect(escapeRegExp('a\\b')).toBe('a\\\\b')
  })

  test('the escaped value matches itself literally and nothing else', () => {
    const inputs = ['a.b', 'a*b', '(x)', 'a|b', '[abc]', 'C:\\Users', '$1', 'r:id', '.*']
    for (const input of inputs) {
      const pattern = new RegExp(`^${escapeRegExp(input)}$`)
      expect(pattern.test(input)).toBe(true)
    }
  })

  test('a wildcard-looking input matches itself and nothing else', () => {
    // The property the escape exists for: `.*` must match the two literal
    // characters, not every string.
    const pattern = new RegExp(`^${escapeRegExp('.*')}$`)
    expect(pattern.test('.*')).toBe(true)
    expect(pattern.test('anything')).toBe(false)
  })

  test('produces a compilable pattern for every metacharacter alone', () => {
    // An incomplete class is most visible here: an unescaped `(` or `[` throws.
    for (const character of ['(', ')', '[', ']', '{', '}', '*', '+', '?', '\\']) {
      expect(() => new RegExp(escapeRegExp(character))).not.toThrow()
    }
  })

  test('handles the empty string', () => {
    expect(escapeRegExp('')).toBe('')
  })
})
