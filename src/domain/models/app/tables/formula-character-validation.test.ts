/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { characterSentence, firstForeignCharacter } from './formula-character-validation'

describe('firstForeignCharacter', () => {
  test('finds nothing in a formula written in the language', () => {
    expect(firstForeignCharacter("ROUND(price * 1.2, 2) || ' €'")).toBeUndefined()
    expect(firstForeignCharacter('{Unit Price} * `qty` + [total] ^ 2 % 3')).toBeUndefined()
    expect(firstForeignCharacter('"title" || \'a;b@c#d$e\\f\'')).toBeUndefined()
  })

  test('refuses a character one reading leaves outside quoted text', () => {
    // PostgreSQL closes the escape string at the third quote; the plain reading reads on.
    expect(firstForeignCharacter("E'\\'' || x || '\\''")).toEqual({
      what: "the character '\\'",
      position: 16,
    })
  })

  test('never reads a backtick, a bracket, a comment or a dollar quote as quoted text', () => {
    expect(firstForeignCharacter('`é`')?.position).toBe(2)
    expect(firstForeignCharacter('[é]')?.position).toBe(2)
    expect(firstForeignCharacter('x -- é')?.position).toBe(6)
    expect(firstForeignCharacter('x /* é */')?.position).toBe(6)
  })

  test('names a printable character and a non-printing one', () => {
    expect(firstForeignCharacter('x # 1')?.what).toBe("the character '#'")
    expect(firstForeignCharacter('x\u0000')?.what).toBe('a non-printing character (U+0000)')
    expect(firstForeignCharacter('x\u000B')?.what).toBe('a non-printing character (U+000B)')
    expect(firstForeignCharacter('x\u{E0001}')?.what).toBe('a non-printing character (U+E0001)')
  })
})

describe('characterSentence', () => {
  test('tells the field, the table and the position', () => {
    expect(characterSentence('notes', 'total', 'price;')).toBe(
      "Formula field 'total' of table 'notes' holds the character ';' at position 6, which a formula cannot use outside text between single quotes: outside it, a formula is written in ASCII letters, digits, underscores, plain spaces, tabs, line breaks and the formula's operators."
    )
    expect(characterSentence('notes', 'total', 'price')).toBeUndefined()
  })
})
