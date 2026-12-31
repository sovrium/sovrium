/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { compilePattern, isProgram, patternProgramSize } from './linear-pattern-program'

describe('compilePattern', () => {
  test('reads a pattern into a program, and names a construct it does not read', () => {
    const compiled = compilePattern('(a|b)+c', false)
    expect(isProgram(compiled) && compiled.slots).toBe(4)
    expect(compilePattern('\\p{L}', false)).toEqual({ unread: '\\p{L}' })
  })

  test('a program that can match without reading a character says so', () => {
    for (const [source, readsNothing] of [
      ['a*', true],
      ['\\b', true],
      ['a|^', true],
      ['a+', false],
    ] as const) {
      const compiled = compilePattern(source, false)
      expect(isProgram(compiled) && compiled.readsNothing).toBe(readsNothing)
    }
  })

  test('a counted repeat compiles to every copy: a{1000}b{1000}c{1000} is too large', () => {
    expect(compilePattern('a{1000}b{1000}c{1000}', false)).toBe('tooLarge')
    const digits = compilePattern('\\d+', false)
    expect(isProgram(digits) && patternProgramSize(digits)).toBeLessThan(64)
  })

  test('every body copy counts, an empty one too: (?:(?:(?:){200}){200}){200} stops within 2049 emissions', () => {
    const counter = { emissions: 0 }
    expect(compilePattern('(?:(?:(?:){200}){200}){200}', false, counter)).toBe('tooLarge')
    expect(counter.emissions).toBeLessThanOrEqual(2049)
  })
})
