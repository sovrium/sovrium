/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  searcherOf,
  sheetFindRefusalOf,
  sheetPatternProgramSize,
} from './sheet-find-pattern-service'

const pattern = (find: string) => ({ find, searchByRegex: true as const })

describe('sheetFindRefusalOf', () => {
  test.each([String.raw`(a)\1`, '(?=a)b'])('%s cannot be used', (find) => {
    expect(sheetFindRefusalOf(pattern(find))?.message).toContain('cannot be used: back-references')
  })

  test.each(['a*', String.raw`\b`, String.raw`a|\B`, '^'])(
    '%s can match without reading a character: refused, saying so',
    (find) => {
      expect(sheetFindRefusalOf(pattern(find))?.message).toBe(
        `Pattern ${find} can match without reading a character, so it would match between characters`
      )
    }
  )

  test.each([
    [String.raw`\p{L}+`, String.raw`\p{L}`],
    [String.raw`a\cJ`, String.raw`\cJ`],
  ])('%s names the construct the search does not read', (find, construct) => {
    expect(sheetFindRefusalOf(pattern(find))?.message).toBe(
      `Pattern ${find} cannot be used: ${construct} is not read by the search`
    )
  })

  test('a pattern compiling to more than 2048 steps is refused, saying it repeats too much', () => {
    expect(sheetFindRefusalOf(pattern('a{1000}b{1000}c{1000}'))?.message).toBe(
      'Pattern a{1000}b{1000}c{1000} cannot be used: it repeats too much to be searched; a pattern compiles to at most 2048 steps'
    )
  })

  test.each([String.raw`\d+`, '(a|b)*c', String.raw`\d*\d*x`])(
    '%s is taken: the shared shape check takes it, and the matcher reads it in time proportional to the text',
    (find) => {
      expect(sheetFindRefusalOf(pattern(find))).toBeUndefined()
    }
  )

  test('takes a group that repeats around a repeat, and never names nested repeats', () => {
    expect(sheetFindRefusalOf(pattern(String.raw`\d{1,3}(,\d{3})*`))).toBeUndefined()
    expect(sheetFindRefusalOf(pattern(String.raw`(a)\1`))?.message).not.toContain('nested repeats')
  })

  test('a literal text is never refused, and costs no compiled steps', () => {
    expect(sheetFindRefusalOf({ find: 'a*' })).toBeUndefined()
    expect(sheetPatternProgramSize({ find: 'a*' })).toBe(0)
  })
})

describe('searcherOf', () => {
  test('a literal text is found as typed, without letter case unless asked', () => {
    const found = searcherOf({ find: 'lyon' })!.find('Lyon, LYON', () => true)
    expect(found === 'over' ? 'over' : found.map((match) => match.index)).toEqual([0, 6])
  })

  test('a pattern is run on the linear matcher, its captures read', () => {
    const found = searcherOf(pattern(String.raw`(\w+)@old`))!.find('ana@old', () => true)
    expect(found === 'over' ? 'over' : found[0]?.captures).toEqual(['ana@old', 'ana'])
  })
})
