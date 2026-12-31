/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  plainLikePatternOf,
  spellingGlobOf,
  spellingOpeningRegexOf,
  spellingRegexOf,
} from './spelling-pattern'

/** What SQLite allows a `GLOB` pattern, in bytes. */
const SQLITE_PATTERN_BYTES = 50_000

describe('spellingGlobOf', () => {
  test('writes one class per letter, and the wildcards as themselves', () => {
    expect(spellingGlobOf('ß*?[1]-^')).toBe('*[ßẞ][*][?][[]1]-^*')
    expect(spellingGlobOf('É')).toBe(spellingGlobOf('e'))
  })

  test('keeps the longest term under the size SQLite allows', () => {
    const sizes = [...'abcdefghijklmnopqrstuvwxyzαηιουωеиу'].map((letter) =>
      Buffer.byteLength(spellingGlobOf(letter.repeat(500)))
    )
    expect(Math.max(...sizes)).toBeLessThan(SQLITE_PATTERN_BYTES)
  })
})

describe('spellingRegexOf', () => {
  test('matches every sign of a pattern as written', () => {
    const signs = '.^$*+?()[]{}|\\-/ %_'
    expect(new RegExp(`^${spellingRegexOf(signs)}$`).test(signs)).toBe(true)
    expect(new RegExp(spellingRegexOf('a.b')).test('axb')).toBe(false)
  })

  test('reads a term typed with a separate accent as one letter', () => {
    expect(spellingRegexOf('e\u0301')).toBe(spellingRegexOf('é'))
  })
})

describe('spellingOpeningRegexOf', () => {
  test('is the first 32 letters of a longer term, and nothing for a shorter one', () => {
    expect(spellingOpeningRegexOf('É'.repeat(32))).toBeUndefined()
    expect(spellingOpeningRegexOf('É'.repeat(33))).toBe(spellingRegexOf('e'.repeat(32)))
  })

  test('never cuts a sign from its escape, nor a letter from its accent', () => {
    expect(spellingOpeningRegexOf('.'.repeat(33))).toBe(spellingRegexOf('.'.repeat(32)))
    expect(spellingOpeningRegexOf('e\u0301'.repeat(33))).toBe(spellingRegexOf('é'.repeat(32)))
  })
})

describe('plainLikePatternOf', () => {
  test('is the term without accents or capitals, its wildcards escaped', () => {
    expect(plainLikePatternOf('ÉTÉ 50%_')).toBe('%ete 50\\%\\_%')
  })
})
