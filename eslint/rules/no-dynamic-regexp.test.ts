/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule, { isEscapingExpression } from './no-dynamic-regexp'

/**
 * Behavioural contract for `sovrium/no-dynamic-regexp`.
 *
 * The negative half carries the weight again, for a specific reason: this
 * rule's design problem is that the obvious version — "flag every non-literal
 * RegExp" — reports ~70 sites in this repo and would be disabled repo-wide
 * within a week. Every silent case below is a real shape from `src/` or
 * `scripts/` that the rule must tolerate for it to survive at `error`.
 *
 * Two fixture hazards, both of which produce a test that passes while asserting
 * nothing:
 *
 *   - `${` interpolates even inside `String.raw`, and the escape class the rule
 *     recognises CONTAINS `${}`. The class is therefore assembled from two
 *     fragments split at that boundary.
 *   - The replacement must be spelled as SOURCE, not as the value it denotes:
 *     the literal `'\$&'` has the value `$&`, so the shipped idiom is `'\\$&'`.
 *     Getting this wrong makes the escaping invisible to the rule and turns a
 *     negative control into a false pass.
 *
 * The config carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default; without it a `.ts` filename lints NOTHING.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-dynamic-regexp': rule } } },
    rules: { 'sovrium/no-dynamic-regexp': 'error' },
  },
] as unknown as Linter.Config[]

/** Source text of the canonical escape class, split around its `${` sequence. */
const ESCAPE_CLASS = String.raw`[.*+?^$` + String.raw`{}()|[\]\\]`
/** The same class as `analyze-criterion-drift.ts` spells it (no `*` — it globs). */
const GLOB_ESCAPE_CLASS = String.raw`[.+?^$` + String.raw`{}()|[\]\\]`
/** Source text of the escape-all replacement. Its VALUE is a backslash, `$`, `&`. */
const ESCAPE_REPLACEMENT = String.raw`'\\$` + `&'`

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 't.js')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')

describe('the regex-injection shape', () => {
  test('flags a RegExp built from a function parameter', () => {
    expect(idsOf('function f(pattern) { return new RegExp(pattern) }')).toEqual(['dynamicRegExp'])
  })

  test('flags the ensure-binary shape — a RegExp straight off argv', () => {
    expect(idsOf('const r = new RegExp(process.argv[2])')).toEqual(['dynamicRegExp'])
  })

  test('flags a bare RegExp call, not only `new`', () => {
    expect(idsOf('function f(p) { return RegExp(p) }')).toEqual(['dynamicRegExp'])
  })

  test('a flags argument does not excuse the pattern', () => {
    expect(idsOf('function f(p, fl) { return new RegExp(p, fl) }')).toEqual(['dynamicRegExp'])
  })

  test('flags an identifier whose initializer is itself unproven', () => {
    expect(idsOf('function f(raw) { const p = raw.trim(); return new RegExp(p) }')).toEqual([
      'dynamicRegExp',
    ])
  })

  test('a `let` rebound after escaping is NOT trusted', () => {
    // Resolution requires a single `const` definition. A mutable binding could
    // hold anything by the time the constructor runs, so proving the
    // initializer says nothing about the value that reaches it.
    const source = [
      'function f(raw, other) {',
      '  let p = escapeRegExp(raw)',
      '  p = other',
      '  return new RegExp(p)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual(['dynamicRegExp'])
  })
})

describe('negative controls — inert patterns that must stay silent', () => {
  test('a string literal', () => {
    expect(idsOf("const r = new RegExp('^a+$')")).toEqual([])
  })

  test('an empty construction has no pattern to inject', () => {
    expect(idsOf('const r = new RegExp()')).toEqual([])
  })

  test('a template literal — the ~60-site concession, stated on purpose', () => {
    const source =
      'function f(field) { return new RegExp(`\\\\b' + '${field.name}' + '\\\\b`, "i") }'
    expect(idsOf(source)).toEqual([])
  })

  test('a `.source` member — a compiled RegExp’s own pattern text', () => {
    // src/application/use-cases/admin/config/redact-app-config.ts:130
    expect(idsOf('const r = new RegExp(ENV_REFERENCE_PATTERN.source)')).toEqual([])
  })

  test('a tagged template concatenated with a const', () => {
    const source = [
      'const SECTION = String.raw`(?:[ \\t]*)?`',
      'const r = new RegExp(String.raw`scripts/` + SECTION, "g")',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('an identifier resolving to the canonical escaper', () => {
    expect(idsOf('function f(raw) { const p = escapeRegExp(raw); return new RegExp(p) }')).toEqual(
      []
    )
  })

  test('the escaper called inline', () => {
    expect(idsOf('function f(raw) { return new RegExp(escapeRegExp(raw)) }')).toEqual([])
  })

  test('the escape-all replace idiom — check-progress.ts:8776', () => {
    const source = [
      'function f(filterPattern) {',
      `  const escapedPattern = filterPattern.replace(/${ESCAPE_CLASS}/g, ${ESCAPE_REPLACEMENT})`,
      '  return new RegExp(escapedPattern)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('escape-then-translate — analyze-criterion-drift.ts:272', () => {
    // The escaping link is NOT the outermost one: this escapes, then appends a
    // deliberate glob translation. A one-level check would report it.
    const source = [
      'function f(pattern) {',
      `  const escaped = pattern.replace(/${GLOB_ESCAPE_CLASS}/g, ${ESCAPE_REPLACEMENT}).replace(/\\*/g, '.*')`,
      '  return new RegExp(escaped)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })
})

/**
 * Direct tests for the shape predicate, over hand-built ESTree nodes.
 *
 * Building the nodes by hand rather than parsing keeps the assertion on the
 * predicate itself: these cases pin that escaping is recognised by SHAPE and
 * not only by helper NAME, which is what keeps the not-yet-collapsed
 * `scripts/**` escaper copies covered.
 */
describe('isEscapingExpression', () => {
  const identifier = (name: string) => ({ type: 'Identifier', name })
  const helperCall = (name: string) => ({
    type: 'CallExpression',
    callee: identifier(name),
    arguments: [identifier('value')],
  })
  const replaceCall = (object: unknown, replacement: unknown) => ({
    type: 'CallExpression',
    callee: {
      type: 'MemberExpression',
      computed: false,
      object,
      property: identifier('replace'),
    },
    arguments: [{ type: 'Literal', regex: { pattern: 'x', flags: 'g' } }, replacement],
  })
  const stringLiteral = (value: string) => ({ type: 'Literal', value })
  /** The escape-all replacement's VALUE: backslash, `$`, `&`. */
  const ESCAPE_ALL = '\\$&'

  test('recognises the canonical helper by name, case-insensitively', () => {
    expect(isEscapingExpression(helperCall('escapeRegExp'))).toBe(true)
    expect(isEscapingExpression(helperCall('escapeRegex'))).toBe(true)
  })

  test('recognises the escape-all replace idiom by SHAPE, not by name', () => {
    expect(isEscapingExpression(replaceCall(identifier('value'), stringLiteral(ESCAPE_ALL)))).toBe(
      true
    )
  })

  test('walks left through a chain to find the escaping link', () => {
    const escaped = replaceCall(identifier('value'), stringLiteral(ESCAPE_ALL))
    expect(isEscapingExpression(replaceCall(escaped, stringLiteral('.*')))).toBe(true)
  })

  test('an ordinary replace is not escaping', () => {
    expect(isEscapingExpression(replaceCall(identifier('value'), stringLiteral('b')))).toBe(false)
  })

  test('a replacement of bare `$&` keeps every match UNescaped', () => {
    // `'$&'` re-inserts the match as-is. Only the backslash makes it an escape,
    // so the one-character difference must decide the verdict.
    expect(isEscapingExpression(replaceCall(identifier('value'), stringLiteral('$&')))).toBe(false)
  })

  test('a similarly-named function that is not a regex escaper is not trusted', () => {
    expect(isEscapingExpression(helperCall('escapeHtml'))).toBe(false)
    expect(isEscapingExpression(helperCall('escapeSqlString'))).toBe(false)
  })

  test('a non-call expression is never escaping', () => {
    expect(isEscapingExpression(identifier('value'))).toBe(false)
    expect(isEscapingExpression(undefined)).toBe(false)
  })
})
