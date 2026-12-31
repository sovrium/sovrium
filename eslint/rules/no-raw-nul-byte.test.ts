/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { countNulBytes, findFirstNulOffset } from './no-raw-nul-byte'

/**
 * Behavioural contract for `sovrium/no-raw-nul-byte`.
 *
 * EVERY NUL AND EVERY BACKSLASH IN THIS FILE IS BUILT NUMERICALLY, and that is
 * a hard requirement rather than a style choice. Typing a backslash-zero escape
 * through an editing tool can put a RAW NUL on disk — including inside prose —
 * which would contaminate this very file with the defect it tests for, and
 * would then hide itself: `rg` treats a NUL-bearing file as binary and silently
 * reports no matches in it.
 *
 * The NEGATIVE half is load-bearing. The two-character ESCAPE sequence is
 * ordinary, reviewable source text that legitimately produces a NUL at runtime;
 * only the raw byte is banned. A rule that confused the two would be unusable.
 *
 * The config carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise yields "No
 * matching configuration found" and lints NOTHING, which reads as "the rule
 * stayed silent" and would make every silence assertion below pass vacuously.
 * It carries the TypeScript parser for the same reason at the syntax level.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-raw-nul-byte': rule } } },
    rules: { 'sovrium/no-raw-nul-byte': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/infrastructure/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')

/** The raw NUL byte — never written as an escape. See the file comment. */
const NUL = String.fromCharCode(0)
/** A literal backslash, so a fixture can contain an ESCAPE without this file doing so. */
const BACKSLASH = String.fromCharCode(92)

describe('the fixtures themselves', () => {
  test('NUL is one character and is not a backslash', () => {
    // Guards the whole suite: if these constants were ever mis-built, every
    // positive case below would silently stop testing a NUL.
    expect(NUL.length).toBe(1)
    expect(NUL.charCodeAt(0)).toBe(0)
    expect(BACKSLASH.charCodeAt(0)).toBe(92)
  })
})

describe('source text containing a raw NUL byte', () => {
  test('flags a NUL inside a string literal', () => {
    expect(idsOf(`const s = 'a${NUL}b'`)).toEqual(['rawNulByte'])
  })

  test('flags a NUL inside a line comment', () => {
    expect(idsOf(`// note${NUL}here\nconst x = 1`)).toEqual(['rawNulByte'])
  })

  test('flags a NUL inside a block comment, including doc prose', () => {
    expect(idsOf(`/** doc ${NUL} prose */\nexport const x = 1`)).toEqual(['rawNulByte'])
  })

  test('a NUL in CODE position surfaces as a fatal parse error, not as this rule', () => {
    // Scope boundary, asserted rather than assumed. Outside a string or a
    // comment a NUL is not valid TypeScript, so the parser rejects the file and
    // no rule ever runs on it. That is still a loud lint failure — just a
    // different message — so the byte cannot slip through either way. The cases
    // this rule uniquely catches are the ones that PARSE: inside string
    // literals and inside comments, which is where all five real occurrences
    // lived.
    const fatal = linter
      .verify(`const x = 1${NUL}\n`, config, 'src/infrastructure/probe.ts')
      .filter((m) => m.fatal)
    expect(fatal).toHaveLength(1)
    expect(fatal[0]?.message).toContain('Invalid character')
  })

  test('reports once per file, not once per byte', () => {
    expect(idsOf(`const a = '${NUL}'\nconst b = '${NUL}'\nconst c = '${NUL}'`)).toEqual([
      'rawNulByte',
    ])
  })

  test('the message carries the total count and the first location', () => {
    const [message] = lint(`const a = 1\nconst b = 'x${NUL}y'\nconst c = '${NUL}'`)
    expect(message?.message).toContain('2 raw NUL byte(s)')
    expect(message?.message).toContain('line 2')
    // `const b = 'x` is 12 characters, so the NUL sits at 1-based column 13.
    expect(message?.message).toContain('column 13')
  })
})

describe('source text that is clean', () => {
  test('ordinary source is silent', () => {
    expect(idsOf(`export const add = (a: number, b: number): number => a + b\n`)).toEqual([])
  })

  test('the two-character ESCAPE sequence is NOT flagged', () => {
    // Teeth: the escape is readable, reviewable source that produces a NUL at
    // runtime. Only the invisible raw byte is the defect.
    const source = `const terminator = '${BACKSLASH}0'`
    expect(source).not.toContain(NUL)
    expect(idsOf(source)).toEqual([])
  })

  test('a string that merely mentions NUL is silent', () => {
    expect(idsOf(`const label = 'NUL byte U+0000 handling'`)).toEqual([])
  })

  test('String.fromCharCode(0) is the sanctioned spelling and is silent', () => {
    expect(idsOf(`const nul = String.fromCharCode(0)`)).toEqual([])
  })

  test('other control characters are out of scope', () => {
    // The rule bans U+0000 specifically, because that is the byte that makes a
    // search tool go quiet. A tab or a form feed does not.
    expect(idsOf(`const s = 'a${String.fromCharCode(9)}b'`)).toEqual([])
  })
})

describe('findFirstNulOffset / countNulBytes', () => {
  test('finds the first offset', () => {
    expect(findFirstNulOffset(`ab${NUL}cd${NUL}`)).toBe(2)
  })

  test('returns -1 for clean text', () => {
    expect(findFirstNulOffset('abcd')).toBe(-1)
    expect(findFirstNulOffset(`${BACKSLASH}0`)).toBe(-1)
  })

  test('counts every occurrence, including adjacent ones', () => {
    expect(countNulBytes('abcd')).toBe(0)
    expect(countNulBytes(`${NUL}`)).toBe(1)
    expect(countNulBytes(`a${NUL}${NUL}b${NUL}`)).toBe(3)
  })
})
