/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { expandedLength, replaceMatches, runFormulaPattern } from './formula-pattern-service'
import { UNMETERED } from './formula-text-service'

const replaced = (text: string, pattern: string, template: string): string => {
  const matches = runFormulaPattern(text, pattern, UNMETERED)
  if (typeof matches === 'string') throw new TypeError(`not run: ${matches}`)
  const result = replaceMatches(text, matches, template, UNMETERED)
  if (typeof result === 'string') throw new TypeError(`not replaced: ${result}`)
  return result.text
}

describe('runFormulaPattern', () => {
  test('gives every match, left to right', () => {
    const matches = runFormulaPattern('a1b22', '[0-9]+', UNMETERED)
    expect(typeof matches === 'string' ? matches : matches.map((m) => m.captures[0])).toEqual([
      '1',
      '22',
    ])
  })

  test('refuses a pattern the shape check refuses, one the matcher does not read, and one too large', () => {
    expect(runFormulaPattern('aa', String.raw`(a)\1`, UNMETERED)).toBe('refused')
    expect(runFormulaPattern('é', String.raw`\p{L}`, UNMETERED)).toBe('refused')
    expect(runFormulaPattern('a', 'a{1000}a{1000}a{100}', UNMETERED)).toBe('refused')
  })

  test('refuses a text past the cap without matching it', () => {
    const asked: number[] = []
    const meter = { take: (steps: number) => (asked.push(steps), true) }
    expect(runFormulaPattern('a'.repeat(32 * 1024 + 1), 'a', meter)).toBe('refused')
    expect(asked).toEqual([])
  })

  test('asks the meter for one step per started 32 matcher steps, and stops when it refuses', () => {
    const asked: number[] = []
    const granting = { take: (steps: number) => (asked.push(steps), true) }
    expect(runFormulaPattern('abc', 'c', granting)).not.toBe('over')
    expect(asked.length).toBeGreaterThan(0)
    expect(runFormulaPattern('abc', 'c', { take: () => false })).toBe('over')
  })
})

describe('replaceMatches expands a replacement as JavaScript does', () => {
  test('numbered captures, two digits only when they name a group', () => {
    expect(replaced('ab', '(a)(b)', '$2$1|$12|$0|$3')).toBe('ba|a2|$0|$3')
  })

  test('the text before and after the match, the whole match and a dollar', () => {
    expect(replaced('xay', 'a', "[$`|$'|$&|$$|$]")).toBe('x[x|y|a|$|$]y')
  })

  test('named captures, and $< as written when the pattern names none', () => {
    expect(replaced('ab', '(?<first>a)b', '$<first>!$<none>')).toBe('a!')
    expect(replaced('ab', '(a)b', '$<first>')).toBe('$<first>')
  })

  test('an unmatched capture is empty', () => {
    expect(replaced('b', '(a)?b', '[$1]')).toBe('[]')
  })

  test('a name the pattern does not define reads nothing, even one every object inherits', () => {
    expect(replaced('ab', '(?<x>a)b', '[$<toString>|$<constructor>|$<x>]')).toBe('[||a]')
    expect(
      expandedLength('[$<toString>|$<x>]', firstMatch('ab', '(?<x>a)b'), 'ab', { hasNames: true })
    ).toBe('[|a]'.length)
  })
})

/** The first match of `pattern` in `text`. */
const firstMatch = (text: string, pattern: string) => {
  const matches = runFormulaPattern(text, pattern, UNMETERED)
  if (typeof matches === 'string' || matches[0] === undefined) {
    throw new TypeError(`no match of ${pattern}`)
  }
  return matches[0]
}

describe('expandedLength measures an expansion without building it', () => {
  test('gives the code points the expansion holds, for every kind of reference', () => {
    const cases: readonly (readonly [string, string, string, boolean])[] = [
      ['xay', 'a', "[$`|$'|$&|$$|$]", false],
      ['ab', '(a)(b)', '$2$1|$12|$0|$3', false],
      ['ab', '(?<first>a)b', '$<first>!$<none>', true],
      ['ab', '(a)b', '$<first>', false],
      ['😀a😀', 'a', "$`é$'", false],
    ]
    for (const [text, pattern, template, hasNames] of cases) {
      expect(expandedLength(template, firstMatch(text, pattern), text, { hasNames })).toBe(
        [...replaced(text, pattern, template)].length -
          [...text].length +
          [...firstMatch(text, pattern).captures[0]!].length
      )
    }
  })

  test('stops once past its limit, answering a total over it', () => {
    const text = 'a'.repeat(200)
    const measured = expandedLength("$'".repeat(200), firstMatch(text, '^a'), text, {
      hasNames: false,
      limit: 500,
    })
    expect(measured).toBeGreaterThan(500)
    expect(measured).toBeLessThan(200 * 199)
  })
})
