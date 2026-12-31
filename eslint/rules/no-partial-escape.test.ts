/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule, { singleMatchedCharacter } from './no-partial-escape'

/**
 * Behavioural contract for `sovrium/no-partial-escape`.
 *
 * The NEGATIVE half is the load-bearing one. Every silent case below is a real
 * line that exists in `src/` or `scripts/` today and is CORRECT: escaping the
 * backslash first, unescaping, a character class with a function replacement.
 * A draft that swept those in would have to be silenced with per-site disables
 * at exactly the sites that already got the escaping right — which is how a
 * security rule gets turned off wholesale.
 *
 * Fixtures are written with `String.raw` so each snippet is byte-identical to
 * the source line it represents — in a rule that is entirely ABOUT counting
 * backslashes, a fixture that loses one level is a test asserting the wrong
 * thing. Note the level that matters: the JS string literal `'\|'` has the
 * VALUE `|`, so the shipped source of a pipe escape is `'\\|'`, and that is
 * what the fixtures must contain.
 *
 * The config carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise yields "No
 * matching configuration found" and lints NOTHING, which reads as "the rule
 * stayed silent". The path-exemption cases below need `.ts` filenames, so
 * without the glob they would have passed vacuously.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-partial-escape': rule } } },
    rules: { 'sovrium/no-partial-escape': 'error' },
  },
] as unknown as Linter.Config[]

const lintAt = (body: string, filename: string): readonly Linter.LintMessage[] => {
  const source = `function f(text, inner, name, key) { return ${body} }`
  const messages = linter.verify(source, config, filename)

  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (body: string): readonly string[] =>
  lintAt(body, 't.js').map((m) => m.messageId ?? '?')

describe('the escape-one-character shape', () => {
  test('flags a markdown pipe escape', () => {
    expect(idsOf(String.raw`text.replace(/\|/g, '\\|')`)).toEqual(['partialEscape'])
  })

  test('flags a SQL LIKE underscore escape', () => {
    expect(idsOf(String.raw`text.replace(/_/g, '\\_')`)).toEqual(['partialEscape'])
  })

  test('flags the percent wildcard, the other LIKE metacharacter', () => {
    expect(idsOf(String.raw`text.replaceAll('%', '\\%')`)).toEqual(['partialEscape'])
  })

  test('flags a NON-GLOBAL string-literal escape', () => {
    // `name.replace(':', '\\:')` escapes only the FIRST occurrence, and `\:` is an
    // identity escape besides, so the rule does not wait for a /g flag.
    expect(idsOf(String.raw`name.replace(':', '\\:')`)).toEqual(['partialEscape'])
  })

  test('reports the offending character so the message is actionable', () => {
    const [message] = lintAt(String.raw`text.replace(/_/g, '\\_')`, 't.js')
    expect(message?.message).toContain('Escapes `_`')
  })
})

describe('negative controls — real lines that are already correct', () => {
  test('escaping the backslash ITSELF is the missing step, not the defect', () => {
    expect(idsOf(String.raw`text.replace(/\\/g, '\\\\')`)).toEqual([])
  })

  test('a chain that escapes the backslash FIRST is silent — the PDF literal-string escape', () => {
    // Inlined on purpose: the sample is the control, not the file it came from.
    expect(
      idsOf(String.raw`text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')`)
    ).toEqual([])
  })

  test('the third link is cleared by the FIRST, not by its neighbour', () => {
    // A one-level `callee.object` check would report the `\)` link, because the
    // link immediately left of it escapes `(`, not `\`. The walk must cover the
    // whole chain.
    const chain = String.raw`text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')`
    expect(lintAt(chain, 't.js')).toHaveLength(0)
  })

  test('a string-literal chain escaping the backslash first is silent', () => {
    expect(idsOf(String.raw`key.replaceAll('\\', '\\\\').replaceAll("'", "\\'")`)).toEqual([])
  })

  test('the live escape-first chain stays silent — generate-embedded-config-types.ts:186', () => {
    // A plain string, not String.raw: the sample contains `${`, which a template
    // literal would read as an interpolation.
    const line =
      "text.replaceAll('\\\\', '\\\\\\\\').replaceAll('`', '\\\\`').replaceAll('${', '\\\\${')"
    expect(idsOf(line)).toEqual([])
  })

  test('UNESCAPING is never matched — file-extract.ts:67', () => {
    expect(idsOf(String.raw`inner.replace(/\\\(/g, '(').replace(/\\\\/g, '\\')`)).toEqual([])
  })

  test('a character class with a function replacement — the canonical helper shape', () => {
    expect(idsOf(String.raw`text.replace(/[\\%_]/g, (c) => '\\' + c)`)).toEqual([])
  })

  test('a multi-character pattern is not a single-character escape', () => {
    expect(idsOf(String.raw`text.replace(/foo/g, '\\foo')`)).toEqual([])
  })

  test('a replacement that is not a backslash escape is ignored', () => {
    expect(idsOf(String.raw`text.replace(/\|/g, '||')`)).toEqual([])
  })

  test('a non-replace method with the same argument shape is ignored', () => {
    expect(idsOf(String.raw`text.split(/\|/g, '\\|')`)).toEqual([])
  })
})

describe('the canonical escaper modules define the escaping and are exempt', () => {
  // Three paths for three files, spelled as in `ESCAPER_MODULES`.
  //
  // `linter.verify` takes the filename as a string and never touches the disk,
  // so these paths PIN the exemption rather than reading a fixture. That is what
  // let the post-move spelling be asserted before the files existed — and it is
  // also why this test stays green against a path that has gone. Liveness of the
  // three pins is nobody's job: re-point them by hand when a file moves.
  test.each([
    'src/domain/kernel/markdown/markdown-escaping.ts',
    'src/domain/kernel/sanitize/escape-regexp.ts',
    'src/domain/kernel/sql/sql-formatting.ts',
  ])('%s may hold the shape it exists to provide', (filename) => {
    expect(lintAt(String.raw`text.replace(/\|/g, '\\|')`, filename)).toHaveLength(0)
  })

  test('a NEIGHBOUR of an escaper module is still checked', () => {
    // The exemption is a path suffix, not a directory — a sibling that merely
    // lives next to the canonical escaper gets no free pass.
    // `html-sanitization` is `escape-regexp`'s sibling in `kernel/sanitize/`
    // and is not an escaper module, which is exactly the shape this probe
    // needs.
    expect(
      lintAt(
        String.raw`text.replace(/\|/g, '\\|')`,
        'src/domain/kernel/sanitize/html-sanitization.ts'
      )
    ).toHaveLength(1)
  })
})

describe('singleMatchedCharacter — the decoding the rule’s precision rests on', () => {
  test('a bare one-character pattern is that character', () => {
    expect(singleMatchedCharacter('_')).toBe('_')
    expect(singleMatchedCharacter('%')).toBe('%')
  })

  test('an escaped metacharacter is the character it escapes', () => {
    expect(singleMatchedCharacter(String.raw`\|`)).toBe('|')
    expect(singleMatchedCharacter(String.raw`\(`)).toBe('(')
  })

  test('an escaped backslash matches exactly one backslash', () => {
    expect(singleMatchedCharacter(String.raw`\\`)).toBe('\\')
  })

  test('a lone backslash is not a valid one-character pattern', () => {
    expect(singleMatchedCharacter('\\')).toBeUndefined()
  })

  test('classes, alternations and sequences match more than one character', () => {
    expect(singleMatchedCharacter(String.raw`[\\%_]`)).toBeUndefined()
    expect(singleMatchedCharacter('a|b')).toBeUndefined()
    expect(singleMatchedCharacter('foo')).toBeUndefined()
  })

  test('a double-backslash-escape pattern is UNESCAPING, not escaping', () => {
    // `/\\\\/` matches two literal backslashes — the shape that collapses them
    // back to one. Four characters, so never a single-character escape.
    expect(singleMatchedCharacter(String.raw`\\\\`)).toBeUndefined()
  })
})
