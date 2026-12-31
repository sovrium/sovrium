/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isWrittenInPieces, plainLetters } from './plain-letters'

describe('plainLetters', () => {
  test('sets the accents and the capitals aside, whatever the alphabet', () => {
    expect(plainLetters('ÉLODIE Trédier')).toBe('elodie tredier')
    expect(plainLetters('Zdeněk')).toBe('zdenek')
    expect(plainLetters('Việt Nam')).toBe('viet nam')
    expect(plainLetters('Άννα')).toBe('αννα')
    expect(plainLetters('ДМИТРИЙ')).toBe(plainLetters('дмитрий'))
  })

  test('reads a letter typed with a separate accent as the letter in one character', () => {
    expect(plainLetters('e\u0301')).toBe('e')
    expect(plainLetters('x\u0302')).toBe('x')
  })

  test('keeps a letter that is no letter with an accent', () => {
    expect(plainLetters('Œuf Straße Ærø Łódź')).toBe('œuf straße ærø łodz')
  })

  test('reads the final sigma as the sigma of a capital', () => {
    expect(plainLetters('ΟΔΟΣ')).toBe(plainLetters('οδος'))
    expect(plainLetters('ΟΔΟΣ')).toBe('οδοσ')
  })

  test('keeps the marks that are part of a word, and the signs', () => {
    expect(plainLetters('कि')).toBe('कि')
    expect(plainLetters('ガ')).toBe('ガ')
    expect(plainLetters('한')).toBe('한')
    expect(plainLetters('a ≠ b')).toBe('a ≠ b')
  })
})

describe('isWrittenInPieces', () => {
  test('tells a letter followed by its accent from the letter in one character', () => {
    expect(isWrittenInPieces('e\u0301lodie')).toBe(true)
    expect(isWrittenInPieces('x\u0302')).toBe(true)
    expect(isWrittenInPieces('\u00e9lodie')).toBe(false)
    expect(isWrittenInPieces('elodie')).toBe(false)
  })
})
