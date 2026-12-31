/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { spellingClassOf } from './letter-spellings'
import { plainLetters } from './plain-letters'

const spelledBy = (letter: string, character: string): boolean =>
  new RegExp(`^[${spellingClassOf(letter)}]$`, 'u').test(character)

describe('spellingClassOf', () => {
  test('holds the letter with every accent, in both cases', () => {
    const missed = [...'eEéÉèÈêÊëËēĒęĘěĚȩệỆ'].filter((each) => !spelledBy('e', each))
    expect(missed).toEqual([])
    expect([...'иИйЙ'].filter((each) => !spelledBy('и', each))).toEqual([])
    expect([...'σΣς'].filter((each) => !spelledBy('σ', each))).toEqual([])
  })

  test('holds no other letter', () => {
    expect([...'aæœfdεе'].filter((each) => spelledBy('e', each))).toEqual([])
    expect(spellingClassOf('œ')).toBe('Œœ')
    expect(spellingClassOf('ß')).toBe('ßẞ')
  })

  test('agrees with the plain letter of every letter of the blocks it is made for', () => {
    const codes = [
      ...Array.from({ length: 0x5_30 - 0x41 }, (_, index) => 0x41 + index),
      ...Array.from({ length: 0x20_00 - 0x1e_00 }, (_, index) => 0x1e_00 + index),
    ]
    const letters = codes
      .map((code) => String.fromCodePoint(code))
      .filter((each) => /\p{L}/u.test(each) && !/[\u00aa\u00b5\u00ba\u0250-\u036f]/u.test(each))
    const strangers = letters.filter((each) => !spelledBy(plainLetters(each), each))
    expect(letters.length).toBeGreaterThan(1000)
    expect(strangers).toEqual([])
  })

  test('spells a letter of another alphabet in its two cases', () => {
    expect(spellingClassOf('ա')).toBe('աԱ')
    expect(spellingClassOf('字')).toBe('字')
  })

  test('is absent for a character that is no letter', () => {
    expect(['1', ' ', '*', '[', '\u0301'].map(spellingClassOf)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  test('never holds a sign a pattern gives a meaning to, but the hyphen of a range', () => {
    const classes = [...'abcdefghijklmnopqrstuvwxyzœßøłαωи'].map(spellingClassOf)
    expect(classes.filter((each) => /[^\p{L}-]|^-|-$/u.test(each ?? ''))).toEqual([])
  })
})
