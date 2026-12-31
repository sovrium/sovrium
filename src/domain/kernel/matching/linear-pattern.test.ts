/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { matchAll, matchFirst } from './linear-pattern'
import {
  compilePattern,
  isProgram,
  patternProgramSize,
  type PatternProgram,
} from './linear-pattern-program'

/** A pattern's program; a test fails when it is none. */
const programOf = (source: string, ignoreCase = false): PatternProgram => {
  const compiled = compilePattern(source, ignoreCase)
  if (!isProgram(compiled)) throw new TypeError(`${source} did not compile`)
  return compiled
}

/** A step counter with no ceiling, recording how many steps were taken. */
const counted = () => {
  const counter = { steps: 0 }
  return { counter, take: (steps: number) => ((counter.steps += steps), true) }
}

/** The matches as JavaScript's own engine gives them, for the patterns both read. */
const native = (source: string, flags: string, text: string) =>
  [...text.matchAll(new RegExp(source, flags))].map((match) => ({
    index: match.index,
    end: match.index + match[0].length,
    captures: [...match],
  }))

const linear = (source: string, ignoreCase: boolean, text: string) => {
  const program = programOf(source, ignoreCase)
  const found = matchAll(program, text, () => true)
  if (found === 'over') throw new TypeError('out of steps')
  return found.map(({ index, end, captures }) => ({ index, end, captures }))
}

/** The case pairs Unicode 18 adds to the plane, each letter written as its code point. */
const UNICODE_18_PAIRS = [
  [0x02_77, 0xa7_dd],
  [0x02_7c, 0xa7_e2],
  [0xab_4b, 0xab_6c],
  [0xab_4c, 0xab_6d],
] as const

const codePointName = (cp: number): string => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`

/** Whether this host's case mapping turns the code point into another one. */
const changesCase = (cp: number): boolean => {
  const char = String.fromCodePoint(cp)
  return char.toUpperCase() !== char || char.toLowerCase() !== char
}

/**
 * The code points whose folded form reads apart from /…/iu, in order (the dotless ı is
 * none of them: it maps to itself, as there). The fold follows the host's case mapping,
 * whose Unicode version is the system's own, while the runtime's /iu does not pair the
 * letters of {@link UNICODE_18_PAIRS} yet. So a host on Unicode 18 lists all eight, one
 * on Unicode 17, where they have no case, lists none, and any other code point is a
 * defect on both. Once /iu pairs them, this list is empty everywhere.
 */
const BMP_DISAGREEMENTS: readonly string[] = UNICODE_18_PAIRS.flat()
  .filter(changesCase)
  .toSorted((a, b) => a - b)
  .map(codePointName)

describe('matchAll finds what JavaScript finds, leftmost-first', () => {
  test.each([
    [String.raw`(\w+)@old\.example`, 'ana@old.example, bob@old.example'],
    ['a|ab', 'abab'],
    ['a+?b', 'aaab'],
    ['(?<year>\\d{4})-(\\d{2})', '2027-03 and 1999-12'],
    ['[a-c]+', 'xxabcabd'],
    ['^Lyon$', 'Lyon'],
    ['\\bcat\\b', 'cat concat cat'],
    ['x{2,3}', 'xxxxxxx'],
    ['(a|b)*c', 'ababc abc'],
    ['[^\\s,]+', 'one, two  three'],
    ['é', 'café é'],
  ])('%s over %s', (source, text) => {
    expect(linear(source, false, text)).toEqual(native(source, 'gu', text))
  })

  test('folds letter case when asked', () => {
    expect(linear('lyon', true, 'Lyon LYON lyon')).toEqual(native('lyon', 'giu', 'Lyon LYON lyon'))
    expect(linear('[a-z]+', true, 'ABC')).toEqual(native('[a-z]+', 'giu', 'ABC'))
  })

  test('reads named groups', () => {
    const program = programOf('(?<name>\\w+)@x')
    const found = matchAll(program, 'ana@x', () => true)
    expect(found !== 'over' && found[0]?.named).toEqual({ name: 'ana' })
  })

  test('reads nothing outside its syntax, and names the construct it did not read', () => {
    for (const source of ['(?=a)', '(a)\\1', '\\k<x>', '\\q', '(?<!a)b']) {
      expect(isProgram(compilePattern(source, false))).toBe(false)
    }
    expect(compilePattern('\\p{L}+', false)).toEqual({ unread: '\\p{L}' })
    expect(compilePattern('a\\cJb', false)).toEqual({ unread: '\\cJ' })
  })

  test.each([
    [String.raw`user\@example`, 'user@example'],
    [String.raw`a\:b`, 'a:b'],
    [String.raw`\_x`, '_x'],
    [String.raw`a\ b`, 'a b'],
    [String.raw`\-1`, '-1'],
    ['a{', 'a{'],
    ['a{,5}', 'a{,5}'],
    ['}', '}'],
    ['x]', 'x]'],
    [String.raw`\{\}`, '{}'],
    ['x{2}', 'xx x'],
  ])('reads %s as JavaScript does without the u flag, over %s', (source, text) => {
    expect(linear(source, false, text)).toEqual(native(source, 'g', text))
  })

  test.each([
    [String.raw`\q`, String.raw`\q`],
    ['(?i:a)', '(?i'],
    [String.raw`\cJ`, String.raw`\cJ`],
    [String.raw`[\d-z]`, String.raw`\d-`],
  ])('still refuses %s, naming %s', (source, construct) => {
    expect(compilePattern(source, false)).toEqual({ unread: construct })
  })

  test('folds case as upper case then lower case: s takes ſ, k takes the Kelvin sign', () => {
    for (const [source, text] of [
      ['s', 'ſ S s'],
      ['k', '\u212A K k'],
      ['\\w+', 'ſ\u212A'],
      ['[a-z]+', 'ſ\u212A'],
      ['\\bk', 'a \u212A'],
    ] as const) {
      expect(linear(source, true, text)).toEqual(native(source, 'giu', text))
    }
  })

  test('the walk over the Basic Multilingual Plane lists the code points the fold reads apart from /…/iu', () => {
    const disagreeing: string[] = []
    for (let cp = 0; cp <= 0xff_ff; cp++) {
      if (cp >= 0xd8_00 && cp <= 0xdf_ff) continue
      const char = String.fromCodePoint(cp)
      const source = `\\u{${cp.toString(16)}}`
      const program = programOf(source, true)
      const others = new Set([char.toUpperCase(), char.toLowerCase(), char])
      for (const other of others) {
        if ([...other].length !== 1) continue
        const ours = matchAll(program, other, () => true)
        const read = ours !== 'over' && ours.length === 1 && ours[0]?.end === other.length
        const theirs = new RegExp(`^${source}$`, 'iu').test(other)
        if (read !== theirs) disagreeing.push(codePointName(cp))
      }
    }
    expect([...new Set(disagreeing)]).toEqual([...BMP_DISAGREEMENTS])
  })
})

describe('what a search costs', () => {
  test.each([
    ['.*a.*a.*a.*b', 'a'.repeat(600)],
    ['(a|a)*$', `${'a'.repeat(22)}b`],
    ['\\d*\\d*x', '7'.repeat(20_000)],
    ['a+', 'a'.repeat(50_000)],
  ])('%s over its text takes no more than (L + 1) × P steps', (source, text) => {
    const program = programOf(source)
    const { counter, take } = counted()
    expect(matchAll(program, text, take)).not.toBe('over')
    expect(counter.steps).toBeLessThanOrEqual((text.length + 1) * patternProgramSize(program))
  })

  test('stops at the match limit, spending fewer steps than the whole search', () => {
    const program = programOf('[0-9]+')
    const text = `1${'a'.repeat(500)}2`
    const all = counted()
    const first = counted()
    expect(matchAll(program, text, all.take)).toHaveLength(2)
    const one = matchFirst(program, text, first.take, 1)
    expect(one === 'over' ? one : one.map((match) => match.captures[0])).toEqual(['1'])
    expect(first.counter.steps).toBeLessThan(all.counter.steps)
  })

  test('stops once the steps given run out, with no match built', () => {
    const program = programOf('.*a.*a.*a.*b')
    let left = 100
    const take = (steps: number) => {
      if (steps > left) return false
      left -= steps
      return true
    }
    expect(matchAll(program, 'a'.repeat(600), take)).toBe('over')
  })

  test('a class of 84 ranges weighs 8 in P kept and 22 folded; its comparisons stay under steps times that', () => {
    const ranges = Array.from({ length: 84 }, (_range, index) => {
      const low = 0x4e_00 + index * 3
      return `\\u{${low.toString(16)}}-\\u{${(low + 1).toString(16)}}`
    }).join('')
    const visit = 2
    for (const [ignoreCase, weight] of [
      [false, 8],
      [true, 22],
    ] as const) {
      const extra =
        patternProgramSize(programOf(`[${ranges}]`, ignoreCase)) -
        patternProgramSize(programOf('a', ignoreCase))
      expect(extra).toBe((weight - 1) * visit)
      const program = programOf(`[${ranges}]+`, ignoreCase)
      const text = `${'\u4e00\u4e04'.repeat(500)}x`
      const counter = { comparisons: 0, mappings: 0 }
      let steps = 0
      matchAll(program, text, (taken) => ((steps += taken), true), counter)
      expect(counter.comparisons).toBeLessThanOrEqual(steps * weight)
      expect(counter.mappings).toBeLessThanOrEqual(2 * (text.length + 1))
    }
  })
})

describe('a group repeating around a repeat records what JavaScript records', () => {
  // The captures feed the formula's extract and replace functions and the
  // helpers' first group, so an empty iteration must leave what JavaScript leaves.
  test.each([
    ['(a*)*', ''],
    ['(a*)*', 'b'],
    ['(a*)*', 'aa'],
    ['(a|)+', ''],
    ['(a|)+', 'b'],
    ['(a|)+', 'aa'],
    ['(a*)+', ''],
    ['(a*)+', 'b'],
    ['(a*)+', 'aa'],
  ])('%s on %j', (source, text) => {
    expect(linear(source, false, text)).toEqual(native(source, 'g', text))
  })
})

describe('a group repeating around a repeat costs no more than the text times the program', () => {
  test.each([
    ['(a*)*', `${'a'.repeat(40)}b`],
    ['(a|a)*$', `${'a'.repeat(40)}b`],
    ['(a+)+$', `${'a'.repeat(40)}b`],
  ])('%s over a modest text takes no more than (L + 1) × P steps', (source, text) => {
    const program = programOf(source)
    const bound = (text.length + 1) * patternProgramSize(program)
    // The counter refuses past the bound, so a matcher that looped would answer
    // `over` at once rather than run until the test times out.
    const spent = { steps: 0 }
    const take = (steps: number) => {
      if (spent.steps + steps > bound) return false
      spent.steps += steps
      return true
    }
    expect(matchAll(program, text, take)).not.toBe('over')
    expect(spent.steps).toBeLessThanOrEqual(bound)
  })
})
