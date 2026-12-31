/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import Handlebars from 'handlebars'
import { ALL_HELPERS } from '@/domain/models/app/automations/template'
import { registerHelpers } from './handlebars-helpers'

/**
 * Behaviour coverage for the text, number, collection, logic, encoding and type
 * helpers, plus the options-hash suite.
 *
 * `Template Helper Drift` proves every declared name is REGISTERED. It says so
 * itself that it cannot prove any of them WORK — arity, argument order and
 * correctness are outside an AST census. That is this file's job.
 */
const render = (template: string, context: Record<string, unknown> = {}): string => {
  const hbs = Handlebars.create()
  registerHelpers(hbs)
  return hbs.compile(template, { noEscape: true })(context)
}

// ─── the options hash

describe('Handlebars options hash never leaks into output', () => {
  /**
   * Handlebars appends its own `options` object as the last argument of every
   * invocation. A helper with an OPTIONAL trailing parameter receives that
   * object in the parameter's place when the author omits it, and must not
   * render it. The marker below is the tell.
   */
  const INTERNALS = '"hash"'

  const omittedTrailingArg: readonly (readonly [string, string])[] = [
    ['truncate', '{{truncate "abcdefghij" 3}}'],
    ['replace', '{{replace "a-b" "-"}}'],
    ['replaceAll', '{{replaceAll "a-b" "-"}}'],
    ['formatCurrency', '{{formatCurrency 5}}'],
    ['padStart', '{{padStart "7" 3}}'],
    ['padEnd', '{{padEnd "7" 3}}'],
    ['matchAll', '{{matchAll "a1b2" "[a-z]"}}'],
    ['pluralize', '{{pluralize 2 "item"}}'],
    ['formatNumber', '{{formatNumber 1234}}'],
    ['today', '{{today}}'],
    ['startOf', '{{startOf "2026-03-15T00:00:00Z" "day"}}'],
    ['formatDate', '{{formatDate "2026-03-15T00:00:00Z" "yyyy"}}'],
    ['dayOfWeek', '{{dayOfWeek "2026-03-15T00:00:00Z"}}'],
    ['isWeekend', '{{isWeekend "2026-03-15T00:00:00Z"}}'],
    ['switch', '{{switch "a" "a" "Apple"}}'],
    ['pick', '{{json (pick obj "x")}}'],
  ]

  for (const [name, template] of omittedTrailingArg) {
    test(`${name} with its trailing argument omitted`, () => {
      expect(render(template, { obj: { x: 1, y: 2 } })).not.toContain(INTERNALS)
    })
  }

  test('the omitted argument is honoured, not merely hidden', () => {
    expect(render('{{truncate "abcdefghij" 3}}')).toBe('abc')
    expect(render('{{replace "a-b" "-"}}')).toBe('ab')
    expect(render('{{formatCurrency 5}}')).toBe('$5.00')
    expect(render('{{padStart "7" 3}}')).toBe('  7')
  })
})

// ─── text ────────────────────────────────────────────────────────────────

describe('case helpers', () => {
  test('sentenceCase capitalises only the first letter', () => {
    expect(render('{{sentenceCase "hello WORLD again"}}')).toBe('Hello world again')
  })

  test('sentenceCase is distinct from capitalize and titleCase', () => {
    expect(render('{{capitalize "hello world"}}')).toBe('Hello World')
    expect(render('{{titleCase "hello world"}}')).toBe('Hello World')
    expect(render('{{sentenceCase "hello world"}}')).toBe('Hello world')
  })

  test('sentenceCase skips leading punctuation to find the first letter', () => {
    expect(render('{{sentenceCase "  hello"}}')).toBe('  Hello')
  })

  test('pascalCase upper-cases the leading segment', () => {
    expect(render('{{pascalCase "user_first_name"}}')).toBe('UserFirstName')
  })
})

describe('trim and pad helpers', () => {
  test('trimStart and trimEnd trim one side only', () => {
    expect(render('[{{trimStart "  x  "}}]')).toBe('[x  ]')
    expect(render('[{{trimEnd "  x  "}}]')).toBe('[  x]')
  })

  test('padStart and padEnd honour an explicit fill character', () => {
    expect(render('{{padStart "7" 3 "0"}}')).toBe('007')
    expect(render('{{padEnd "7" 3 "-"}}')).toBe('7--')
  })

  test('padding shorter than the input leaves it unchanged', () => {
    expect(render('{{padStart "12345" 3 "0"}}')).toBe('12345')
  })
})

describe('string helpers', () => {
  test('replaceAll replaces every occurrence, matching replace', () => {
    expect(render('{{replaceAll "a-b-c" "-" "+"}}')).toBe('a+b+c')
    expect(render('{{replace "a-b-c" "-" "+"}}')).toBe('a+b+c')
  })

  test('wordCount counts whitespace-delimited words', () => {
    expect(render('{{wordCount "  a b   c "}}')).toBe('3')
  })

  test('wordCount of an empty or blank string is 0, not 1', () => {
    expect(render('{{wordCount ""}}')).toBe('0')
    expect(render('{{wordCount "   "}}')).toBe('0')
  })

  test('startsWith and endsWith test the respective ends', () => {
    expect(render('{{startsWith "hello" "he"}}')).toBe('true')
    expect(render('{{startsWith "hello" "lo"}}')).toBe('false')
    expect(render('{{endsWith "hello" "lo"}}')).toBe('true')
    expect(render('{{endsWith "hello" "he"}}')).toBe('false')
  })

  test('repeat concatenates n copies', () => {
    expect(render('{{repeat "ab" 3}}')).toBe('ababab')
  })

  test('repeat of a non-positive or non-numeric count is empty', () => {
    expect(render('[{{repeat "ab" 0}}]')).toBe('[]')
    expect(render('[{{repeat "ab" -2}}]')).toBe('[]')
    expect(render('[{{repeat "ab" "x"}}]')).toBe('[]')
  })

  test('repeat is capped so a runaway count cannot exhaust memory', () => {
    expect(render('{{length (repeat "a" 100000000)}}')).toBe('10000')
  })

  test('reverse reverses by code point, keeping astral characters intact', () => {
    expect(render('{{reverse "abc"}}')).toBe('cba')
    expect(render('{{reverse "ab🎉"}}')).toBe('🎉ba')
  })

  test('concat joins every operand without a separator', () => {
    expect(render('{{concat "a" "b" 3}}')).toBe('ab3')
  })
})

describe('pluralize', () => {
  test('selects the singular form for exactly 1', () => {
    expect(render('{{pluralize 1 "item"}}')).toBe('item')
  })

  test('appends "s" by default for any other count', () => {
    expect(render('{{pluralize 0 "item"}}')).toBe('items')
    expect(render('{{pluralize 2 "item"}}')).toBe('items')
  })

  test('an explicit plural form wins, so irregulars are expressible', () => {
    expect(render('{{pluralize 3 "person" "people"}}')).toBe('people')
    expect(render('{{pluralize 1 "person" "people"}}')).toBe('person')
  })
})

describe('unescapeHtml', () => {
  test('inverts escapeHtml for all five entities it produces', () => {
    const raw = `<a href="x">it's & more</a>`
    expect(render('{{unescapeHtml (escapeHtml v)}}', { v: raw })).toBe(raw)
  })

  test('decodes &amp; LAST so an escaped entity is not double-decoded', () => {
    expect(render('{{unescapeHtml "&amp;lt;"}}')).toBe('&lt;')
  })

  test('leaves entities outside its inverse set untouched', () => {
    expect(render('{{unescapeHtml "&copy;"}}')).toBe('&copy;')
  })
})

// ─── numbers ─────────────────────────────────────────────────────────────

describe('number helpers', () => {
  test('abs returns magnitude', () => {
    expect(render('{{abs -7}}')).toBe('7')
    expect(render('{{abs 7}}')).toBe('7')
  })

  test('min and max fold every operand, not just the first two', () => {
    // Passing `Math.min` straight to `reduce` would let the index and the array
    // itself become operands, poisoning the fold to NaN.
    expect(render('{{min 5 2 9}}')).toBe('2')
    expect(render('{{max 5 2 9}}')).toBe('9')
    expect(render('{{min 5 2 9 1 8}}')).toBe('1')
  })

  test('min and max with no operands render empty, not Infinity', () => {
    expect(render('[{{min}}]')).toBe('[]')
    expect(render('[{{max}}]')).toBe('[]')
  })

  test('min and max ignore non-numeric operands', () => {
    expect(render('{{min 5 "abc" 2}}')).toBe('2')
  })

  test('clamp bounds on both sides and passes through in range', () => {
    expect(render('{{clamp 15 0 10}}')).toBe('10')
    expect(render('{{clamp -5 0 10}}')).toBe('0')
    expect(render('{{clamp 5 0 10}}')).toBe('5')
  })

  test('percentage expresses part as a percentage of whole', () => {
    expect(render('{{percentage 25 200 1}}')).toBe('12.5')
    expect(render('{{percentage 1 3 2}}')).toBe('33.33')
  })

  test('percentage of a zero denominator renders empty, not Infinity', () => {
    expect(render('[{{percentage 5 0 2}}]')).toBe('[]')
  })

  test('formatNumber groups thousands and honours a digit count', () => {
    expect(render('{{formatNumber 1234567.891 2}}')).toBe('1,234,567.89')
  })

  test('formatNumber honours an explicit locale', () => {
    // fr-FR uses a narrow no-break space for grouping and a comma decimal.
    expect(render('{{formatNumber 1234.5 2 "fr-FR"}}')).toMatch(/^1\s?234,50$/u)
  })

  test('formatNumber of a non-number renders empty', () => {
    expect(render('[{{formatNumber "abc"}}]')).toBe('[]')
  })

  test('isEven and isOdd classify integers and reject non-integers', () => {
    expect(render('{{isEven 4}}')).toBe('true')
    expect(render('{{isOdd 4}}')).toBe('false')
    expect(render('{{isEven 3}}')).toBe('false')
    expect(render('{{isOdd 3}}')).toBe('true')
    expect(render('{{isEven -2}}')).toBe('true')
    expect(render('{{isOdd -3}}')).toBe('true')
    expect(render('{{isEven 2.5}}')).toBe('false')
    expect(render('{{isOdd 2.5}}')).toBe('false')
  })
})

// ─── extraction ──────────────────────────────────────────────────────────

describe('plural extraction helpers', () => {
  test('extractEmails returns every match, where extractEmail returns the first', () => {
    const text = 'a@b.example and c@d-org.example'
    expect(render('{{extractEmail v}}', { v: text })).toBe('a@b.example')
    expect(render('{{join (extractEmails v) ", "}}', { v: text })).toBe(
      'a@b.example, c@d-org.example'
    )
  })

  test('extractUrls returns every URL', () => {
    expect(
      render('{{join (extractUrls v) "|"}}', { v: 'see https://a.example and https://b.io/x' })
    ).toBe('https://a.example|https://b.io/x')
  })

  test('extractNumbers returns every number including negatives and decimals', () => {
    expect(render('{{join (extractNumbers v) "|"}}', { v: '1 and 2.5 and -3' })).toBe('1|2.5|-3')
  })

  test('the plural extractors return an empty list when nothing matches', () => {
    expect(render('[{{join (extractEmails "none here") ","}}]')).toBe('[]')
  })

  test('matchAll returns every match, and capture group 1 when present', () => {
    expect(render('{{join (matchAll "a1b2c3" "[a-z]") "|"}}')).toBe('a|b|c')
    expect(render('{{join (matchAll "a1b2c3" "[a-z](\\d)") "|"}}')).toBe('1|2|3')
  })

  test('matchAll works without the author supplying the g flag', () => {
    // `String.prototype.matchAll` throws on a non-global regex; a helper
    // called "matchAll" must not make that the author's problem.
    expect(render('{{join (matchAll "aAbB" "[a-z]" "i") "|"}}')).toBe('a|A|b|B')
  })

  test('matchAll on an invalid pattern renders empty rather than throwing', () => {
    expect(render('[{{join (matchAll "abc" "[") ","}}]')).toBe('[]')
  })

  test('matchAll and regex render empty for a construct the pattern matcher does not read, or a flag it does not', () => {
    expect(render('[{{join (matchAll "FR-1 FR-2" "(?<=FR-)\\d") ","}}]')).toBe('[]')
    expect(render('[{{regex "FR-2024" "(?<=FR-)\\d+"}}]')).toBe('[]')
    expect(render('[{{regex "a\nb" "^b" "m"}}]')).toBe('[]')
    expect(render('[{{regex "ABC" "b" "i"}}]')).toBe('[B]')
    expect(render('[{{regex "a1b2" "\\d" "gu"}}]')).toBe('[1]')
  })
})

// ─── collections ─────────────────────────────────────────────────────────

describe('collection helpers', () => {
  const ctx = { arr: [[1, 2], [3]], tags: ['a', 'b'], o: { x: 1, y: 2, z: 3 } }

  test('flatten flattens exactly one level', () => {
    expect(render('{{join (flatten arr) ","}}', ctx)).toBe('1,2,3')
    expect(render('{{length (flatten deep)}}', { deep: [[[1]], [2]] })).toBe('2')
  })

  test('includes matches members, mirroring contains', () => {
    expect(render('{{includes tags "b"}}', ctx)).toBe('true')
    expect(render('{{includes tags "z"}}', ctx)).toBe('false')
    expect(render('{{contains tags "b"}}', ctx)).toBe('true')
  })

  test('reverseArray reverses without mutating the source', () => {
    expect(render('{{join (reverseArray tags) ","}}{{join tags ","}}', ctx)).toBe('b,aa,b')
  })

  test('count matches length across arrays, objects and strings', () => {
    expect(render('{{count tags}}/{{length tags}}', ctx)).toBe('2/2')
    expect(render('{{count o}}/{{length o}}', ctx)).toBe('3/3')
    expect(render('{{count "abcd"}}/{{length "abcd"}}', ctx)).toBe('4/4')
  })

  test('pick keeps only the named keys', () => {
    expect(render('{{json (pick o "x" "z")}}', ctx)).toBe('{"x":1,"z":3}')
  })

  test('omit drops the named keys', () => {
    expect(render('{{json (omit o "x")}}', ctx)).toBe('{"y":2,"z":3}')
  })

  test('pick and omit on a non-object yield an empty object', () => {
    expect(render('{{json (pick "str" "x")}}')).toBe('{}')
    expect(render('{{json (omit 42 "x")}}')).toBe('{}')
  })

  test('get reads a dotted path, including array indices', () => {
    expect(render('{{get obj "a.b"}}', { obj: { a: { b: 'deep' } } })).toBe('deep')
    expect(render('{{get obj "a.1"}}', { obj: { a: ['x', 'y'] } })).toBe('y')
  })

  test('get resolves a path held in a VARIABLE, which native syntax cannot', () => {
    expect(render('{{get obj p}}', { obj: { a: { b: 'deep' } }, p: 'a.b' })).toBe('deep')
  })

  test('get of an unresolvable path renders empty', () => {
    expect(render('[{{get obj "a.nope.deeper"}}]', { obj: { a: {} } })).toBe('[]')
  })

  test('stringify matches json', () => {
    expect(render('{{stringify o}}', ctx)).toBe(render('{{json o}}', ctx))
  })
})

// ─── logic ───────────────────────────────────────────────────────────────

describe('logic helpers', () => {
  test('ifEmpty substitutes for blank values, matching default', () => {
    expect(render('{{ifEmpty "" "fallback"}}')).toBe('fallback')
    expect(render('{{ifEmpty missing "fallback"}}')).toBe('fallback')
    expect(render('{{ifEmpty "value" "fallback"}}')).toBe('value')
    expect(render('{{default "" "fallback"}}')).toBe('fallback')
  })

  test('ifEmpty treats 0 and false as present, not blank', () => {
    expect(render('{{ifEmpty v "fallback"}}', { v: 0 })).toBe('0')
    expect(render('{{ifEmpty v "fallback"}}', { v: false })).toBe('false')
  })

  test('switch maps a value through positional case pairs', () => {
    const tpl = '{{switch v "a" "Apple" "b" "Banana"}}'
    expect(render(tpl, { v: 'a' })).toBe('Apple')
    expect(render(tpl, { v: 'b' })).toBe('Banana')
  })

  test('switch falls back to a trailing odd operand', () => {
    expect(render('{{switch v "a" "Apple" "Other"}}', { v: 'zzz' })).toBe('Other')
  })

  test('switch with no match and no fallback renders empty', () => {
    expect(render('[{{switch v "a" "Apple"}}]', { v: 'zzz' })).toBe('[]')
  })

  test('switch compares by string, so numeric subjects match', () => {
    expect(render('{{switch v 1 "one" 2 "two"}}', { v: 1 })).toBe('one')
  })

  test('ifValue is the inline-only branch', () => {
    expect(render('{{ifValue v "yes" "no"}}', { v: true })).toBe('yes')
    expect(render('{{ifValue v "yes" "no"}}', { v: '' })).toBe('no')
  })
})

// ─── encoding + coercion ─────────────────────────────────────────────────

describe('encoding and coercion aliases', () => {
  test('encodeUriComponent escapes reserved characters', () => {
    expect(render('{{encodeUriComponent "a b&c"}}')).toBe('a%20b%26c')
  })

  test('decodeUriComponent round-trips', () => {
    expect(render('{{decodeUriComponent (encodeUriComponent "a b&c")}}')).toBe('a b&c')
  })

  test('decodeUriComponent renders empty on a malformed sequence', () => {
    expect(render('[{{decodeUriComponent "%E0%A4%A"}}]')).toBe('[]')
  })

  test('the three URI spellings agree, as documented aliases', () => {
    const value = { v: 'a b&c/d' }
    const encoded = render('{{encodeUriComponent v}}', value)
    expect(render('{{encodeUri v}}', value)).toBe(encoded)
    expect(render('{{urlEncode v}}', value)).toBe(encoded)
  })

  test('toString, toNumber and toBoolean match their bare-named siblings', () => {
    expect(render('{{toString 42}}')).toBe(render('{{string 42}}'))
    expect(render('{{toNumber "42"}}')).toBe(render('{{number "42"}}'))
    expect(render('{{toBoolean v}}', { v: 'x' })).toBe(render('{{boolean v}}', { v: 'x' }))
  })

  test('toNumber of a non-numeric string is NaN, not 0', () => {
    expect(render('{{toNumber "abc"}}')).toBe('NaN')
  })

  test('toBoolean follows JavaScript truthiness', () => {
    expect(render('{{toBoolean v}}', { v: 0 })).toBe('false')
    expect(render('{{toBoolean v}}', { v: 'x' })).toBe('true')
  })
})

// ─── the surface as a whole ──────────────────────────────────────────────

/** The helpers that draw in an email step's render only, and refuse any other render. */
const EMAIL_ONLY_HELPERS: ReadonlySet<string> = new Set(['formQuestion'])

describe('declared surface is callable end to end', () => {
  /**
   * A last backstop for the gap the drift check names in its own scope notes:
   * it proves a name is REGISTERED, not that invoking it produces anything.
   * Rendering every declared helper with no arguments catches a registration
   * that throws on entry or leaks the options hash — neither of which an AST
   * census can see.
   */
  test('every declared helper renders without throwing and without leaking internals', () => {
    const leaking = ALL_HELPERS.filter((name) => !EMAIL_ONLY_HELPERS.has(name)).filter((name) => {
      const out = render(`{{${name}}}`)
      return out.includes('"hash"') || out.includes('"loc"')
    })
    expect(leaking).toEqual([])
  })

  test('a helper that draws in an email step only refuses any other render, naming itself', () => {
    for (const name of EMAIL_ONLY_HELPERS) {
      expect(() => render(`{{${name} "nps-survey"}}`)).toThrow(name)
    }
  })

  test('ALL_HELPERS has no duplicate entries', () => {
    expect(new Set(ALL_HELPERS).size).toBe(ALL_HELPERS.length)
  })
})
