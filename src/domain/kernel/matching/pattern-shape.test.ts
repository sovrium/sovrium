/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hasNestedQuantifier, isRunnablePattern } from './pattern-shape'

describe('isRunnablePattern', () => {
  test('runs ordinary patterns', () => {
    expect(isRunnablePattern(String.raw`^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$`)).toBe(
      true
    )
    expect(isRunnablePattern(String.raw`(\d{3})-(\d{4})`)).toBe(true)
    expect(isRunnablePattern('(?:ab)+c')).toBe(true)
    expect(isRunnablePattern('[(+)]+')).toBe(true)
  })

  test('refuses a back-reference and a look-around', () => {
    expect(isRunnablePattern(String.raw`(a+)\1`)).toBe(false)
    expect(isRunnablePattern(String.raw`(?<x>a)\k<x>`)).toBe(false)
    expect(isRunnablePattern('a(?=b)')).toBe(false)
    expect(isRunnablePattern('(?<!a)b')).toBe(false)
  })

  test('names the nested repeat on its own, so a refusal can say which rule it broke', () => {
    expect(hasNestedQuantifier('(a+)+')).toBe(true)
    expect(hasNestedQuantifier('(ab)+')).toBe(false)
  })

  test('reads a brace that opens no count as a character, as the compiler does', () => {
    expect(hasNestedQuantifier('(a+){x}')).toBe(false)
    expect(isRunnablePattern('(a+){x}')).toBe(true)
    expect(hasNestedQuantifier('(a+){2}')).toBe(true)
    expect(hasNestedQuantifier(`(a+){${'0'.repeat(60)}2}`)).toBe(true)
  })

  test('refuses a pattern over 256 characters, and one that is not valid', () => {
    expect(isRunnablePattern('a'.repeat(257))).toBe(false)
    expect(isRunnablePattern('a'.repeat(256))).toBe(true)
    expect(isRunnablePattern('(a')).toBe(false)
  })
})

describe('isRunnablePattern — a group that repeats around a repeat is read', () => {
  // Every author pattern runs on the linear matcher, whose cost is bounded by the
  // text's length times the program's size; the compile's ceiling decides size.
  test('reads an optional group around a counted repeat', () => {
    expect(isRunnablePattern(String.raw`^\d+(\.\d{1,2})?$`)).toBe(true)
    expect(isRunnablePattern(String.raw`(\d+)?`)).toBe(true)
  })

  test('reads a repeated group holding a repeat, and a count inside a count', () => {
    expect(isRunnablePattern(String.raw`^\d{1,3}(,\d{3})*$`)).toBe(true)
    expect(isRunnablePattern(String.raw`(\w+\s)+`)).toBe(true)
    expect(isRunnablePattern(String.raw`(\d{1,3}){1,4}`)).toBe(true)
    expect(isRunnablePattern('(a+)+')).toBe(true)
  })

  test('still refuses a back-reference and look-around', () => {
    expect(isRunnablePattern(String.raw`(\w)\1`)).toBe(false)
    expect(isRunnablePattern('a(?=b)')).toBe(false)
  })
})
