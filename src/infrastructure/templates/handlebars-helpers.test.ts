/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import Handlebars from 'handlebars'
import { registerHelpers } from './handlebars-helpers'

/**
 * Build a fresh Handlebars instance with all helpers registered. Each test
 * builds its own instance so registration order / global state can't leak
 * between cases.
 */
const makeHbs = (): typeof Handlebars => {
  const hbs = Handlebars.create()
  registerHelpers(hbs)
  return hbs
}

/**
 * Compile + render a template against a context. Centralized so the test
 * call sites read like input → output assertions.
 */
const render = (template: string, context: Record<string, unknown> = {}): string => {
  const hbs = makeHbs()
  return hbs.compile(template, { noEscape: true })(context)
}

// ─── hash helpers ────────────────────────────────────────────────────────

describe('hash helpers', () => {
  test('md5 returns 32-char hex of input', () => {
    // md5("hello") = 5d41402abc4b2a76b9719d911017c592
    expect(render('{{md5 "hello"}}')).toBe('5d41402abc4b2a76b9719d911017c592')
  })

  test('md5 of null/undefined renders empty string', () => {
    expect(render('{{md5 missing}}')).toBe('')
    expect(render('{{md5 nothing}}', { nothing: null })).toBe('')
  })

  test('sha256 returns 64-char hex of input', () => {
    // sha256("hello") = 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824
    expect(render('{{sha256 "hello"}}')).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
    )
  })

  test('sha256 of null/undefined renders empty string', () => {
    expect(render('{{sha256 missing}}')).toBe('')
  })
})

// ─── encoding helpers ────────────────────────────────────────────────────

describe('encoding helpers', () => {
  test('base64Encode round-trips with base64Decode (ASCII)', () => {
    expect(render('{{base64Encode "hello"}}')).toBe('aGVsbG8=')
    expect(render('{{base64Decode "aGVsbG8="}}')).toBe('hello')
  })

  test('base64Encode handles Unicode', () => {
    // "héllo" UTF-8 bytes encode to "aMOpbGxv"
    const encoded = render('{{base64Encode "héllo"}}')
    expect(render('{{base64Decode val}}', { val: encoded })).toBe('héllo')
  })

  test('encodeUri / urlEncode encode special chars', () => {
    expect(render('{{encodeUri "hello world"}}')).toBe('hello%20world')
    expect(render('{{urlEncode "a&b=c"}}')).toBe('a%26b%3Dc')
  })

  test('decodeUri round-trips encodeUri', () => {
    expect(render('{{decodeUri "hello%20world"}}')).toBe('hello world')
  })

  test('decodeUri tolerates malformed input (does not throw)', () => {
    // %ZZ is not a valid percent-encoded sequence — helper must fail closed,
    // not raise an exception that breaks the entire template render.
    expect(() => render('{{decodeUri "%ZZ"}}')).not.toThrow()
  })
})

// ─── case helpers ────────────────────────────────────────────────────────

describe('case helpers', () => {
  test('camelCase tokenises whitespace + hyphens + underscores + camelCase boundaries', () => {
    expect(render('{{camelCase "hello world"}}')).toBe('helloWorld')
    expect(render('{{camelCase "Foo-bar"}}')).toBe('fooBar')
    expect(render('{{camelCase "snake_case_input"}}')).toBe('snakeCaseInput')
    expect(render('{{camelCase "alreadyCamelCase"}}')).toBe('alreadyCamelCase')
  })

  test('snakeCase joins lowered tokens with underscores', () => {
    expect(render('{{snakeCase "hello world"}}')).toBe('hello_world')
    expect(render('{{snakeCase "FooBarBaz"}}')).toBe('foo_bar_baz')
  })

  test('kebabCase joins lowered tokens with hyphens', () => {
    expect(render('{{kebabCase "hello world"}}')).toBe('hello-world')
    expect(render('{{kebabCase "FooBarBaz"}}')).toBe('foo-bar-baz')
  })

  test('pascalCase capitalises every token, no separator', () => {
    expect(render('{{pascalCase "hello world"}}')).toBe('HelloWorld')
    expect(render('{{pascalCase "foo_bar"}}')).toBe('FooBar')
  })

  test('titleCase capitalises every token, space-joined', () => {
    expect(render('{{titleCase "the quick brown FOX"}}')).toBe('The Quick Brown Fox')
  })

  test('case helpers tolerate empty input', () => {
    expect(render('{{camelCase ""}}')).toBe('')
    expect(render('{{snakeCase ""}}')).toBe('')
    expect(render('{{kebabCase ""}}')).toBe('')
    expect(render('{{pascalCase ""}}')).toBe('')
  })

  test('uppercase / lowercase / capitalize basic behaviour', () => {
    expect(render('{{uppercase "hello"}}')).toBe('HELLO')
    expect(render('{{lowercase "Hello"}}')).toBe('hello')
    expect(render('{{capitalize "hello world"}}')).toBe('Hello World')
  })
})

// ─── date helpers ────────────────────────────────────────────────────────

describe('date helpers', () => {
  test('formatDate respects YYYY-MM-DD format string', () => {
    const out = render('{{formatDate "2025-06-15T10:30:00Z" "YYYY-MM-DD"}}')
    expect(out).toBe('2025-06-15')
  })

  test('formatDate supports HH:mm:ss tokens', () => {
    // The helper formats in UTC since the input is Z-suffixed
    const out = render('{{formatDate "2025-06-15T10:30:45Z" "HH:mm:ss"}}')
    // Implementation may render local TZ — check the digits are 2-padded
    expect(out).toMatch(/^\d{2}:\d{2}:\d{2}$/)
  })

  test('addDays increments the date by N days', () => {
    const out = render('{{formatDate (addDays "2025-06-15T00:00:00Z" 5) "YYYY-MM-DD"}}')
    expect(out).toBe('2025-06-20')
  })

  test('subtractDays decrements the date by N days', () => {
    const out = render('{{formatDate (subtractDays "2025-06-15T00:00:00Z" 5) "YYYY-MM-DD"}}')
    expect(out).toBe('2025-06-10')
  })

  test('dateDiff returns the day delta between two ISO strings', () => {
    expect(render('{{dateDiff "2025-06-20T00:00:00Z" "2025-06-15T00:00:00Z"}}')).toBe('5')
  })
})

// ─── extraction helpers ──────────────────────────────────────────────────

describe('extraction helpers', () => {
  test('extractEmail finds the first email in a string', () => {
    expect(render('{{extractEmail "Contact me at alice@example.com please"}}')).toBe(
      'alice@example.com'
    )
  })

  test('extractEmail returns empty when no match', () => {
    expect(render('{{extractEmail "no email here"}}')).toBe('')
  })

  test('extractUrl finds the first URL', () => {
    expect(render('{{extractUrl "Visit https://sovrium.com today"}}')).toBe('https://sovrium.com')
  })

  test('extractDomain returns the host of a URL', () => {
    expect(render('{{extractDomain "https://sovrium.com/about"}}')).toBe('sovrium.com')
  })

  test('extractDomain returns empty for non-URL input', () => {
    expect(render('{{extractDomain "not a url"}}')).toBe('')
  })

  test('extractPath returns the URL pathname', () => {
    expect(render('{{extractPath "https://sovrium.com/about/team"}}')).toBe('/about/team')
  })

  test('extractNumber returns the first number found', () => {
    expect(render('{{extractNumber "Order #1234 has 5 items"}}')).toBe('1234')
  })
})

// ─── collection helpers ──────────────────────────────────────────────────

describe('collection helpers', () => {
  test('first returns the first array element', () => {
    expect(render('{{first items}}', { items: [10, 20, 30] })).toBe('10')
  })

  test('last returns the last array element', () => {
    expect(render('{{last items}}', { items: [10, 20, 30] })).toBe('30')
  })

  test('length returns the count of array items', () => {
    expect(render('{{length items}}', { items: [1, 2, 3, 4] })).toBe('4')
  })

  test('length of string returns char count', () => {
    expect(render('{{length value}}', { value: 'hello' })).toBe('5')
  })

  test('join concatenates array with separator', () => {
    expect(render('{{join items ", "}}', { items: ['a', 'b', 'c'] })).toBe('a, b, c')
  })

  test('unique removes duplicates preserving order', () => {
    const out = render('{{join (unique items) ","}}', { items: [1, 2, 1, 3, 2] })
    expect(out).toBe('1,2,3')
  })

  test('contains returns true when needle in haystack', () => {
    expect(render('{{contains items 2}}', { items: [1, 2, 3] })).toBe('true')
    expect(render('{{contains items 99}}', { items: [1, 2, 3] })).toBe('false')
  })
})

// ─── reading by name ─────────────────────────────────────────────────────

describe('get', () => {
  const permit = { reference: 'PC-1', site: { city: 'Nantes' }, lots: [{ label: 'Walls' }] }

  test('reads a field, a nested field and a list position', () => {
    expect(render('{{get permit "reference"}}', { permit })).toBe('PC-1')
    expect(render('{{get permit "site.city"}}', { permit })).toBe('Nantes')
    expect(render('{{get permit "lots.0.label"}}', { permit })).toBe('Walls')
  })

  test('reads a field the value holds whatever its name', () => {
    const named = { constructor: 'Atelier Bois', site: { toString: 'Sogea' } }
    expect(render('{{get permit "constructor"}}', { permit: named })).toBe('Atelier Bois')
    expect(render('{{get permit "site.toString"}}', { permit: named })).toBe('Sogea')
  })

  test('renders empty for a name the value does not hold, at any depth', () => {
    for (const path of [
      'constructor',
      'site.toString',
      'lots.map',
      'lots.0.valueOf',
      '__proto__',
    ]) {
      expect(render(`[{{get permit "${path}"}}]`, { permit }), path).toBe('[]')
      expect(render('[{{get permit path}}]', { permit, path }), path).toBe('[]')
    }
  })
})

describe('a template reads data, never a function', () => {
  /** Every function found in a value, however deep; `seen` stops a cycle. */
  const holdsFunction = (value: unknown, seen: readonly unknown[] = []): boolean => {
    if (typeof value === 'function') return true
    if (value === null || typeof value !== 'object' || seen.includes(value)) return false
    return Object.values(value).some((child) => holdsFunction(child, [...seen, value]))
  }

  /** What the expression evaluates to, as another helper receives it. */
  const valueOf = (expression: string): unknown => {
    const hbs = makeHbs()
    const received: unknown[] = []
    hbs.registerHelper('receive', (value: unknown) => {
      received.push(value)
    })
    hbs.compile(`{{receive (${expression})}}`)({ rec: { a: 'x', list: [1] }, name: 'constructor' })
    return received[0]
  }

  // Handlebars' own block and meta helpers refuse a call without their operand.
  const blockHelpers = new Set([
    'each',
    'with',
    'unless',
    'log',
    'blockHelperMissing',
    'helperMissing',
  ])
  const names = Object.keys(makeHbs().helpers).filter((name) => !blockHelpers.has(name))
  const operands = ['', 'rec', 'name', '"a"', 'rec "constructor"', 'rec name', 'rec.list "map"']

  test('no helper returns one, whatever it is given or not given', () => {
    const found = names.flatMap((name) =>
      operands
        .map((given) => `${name} ${given}`.trim())
        .filter((call) => {
          try {
            return holdsFunction(valueOf(call))
          } catch {
            // Refused outright: nothing was obtained.
            return false
          }
        })
    )
    expect(names).toContain('get')
    expect(names).toContain('lookup')
    expect(found).toEqual([])
  })

  test('a name the value does not hold gives nothing to call', () => {
    const rec = { a: 'x' }
    for (const read of [
      'get rec "constructor"',
      'lookup rec "constructor"',
      'get rec "toString"',
    ]) {
      const template = `{{#with (${read}) as |found|}}{{found "return 1"}}{{else}}nothing{{/with}}`
      expect(render(template, { rec }), read).toBe('nothing')
    }
  })
})

// ─── logic helpers ───────────────────────────────────────────────────────

describe('logic helpers', () => {
  test('eq compares string-coerced values', () => {
    expect(render('{{eq "5" 5}}')).toBe('true')
    expect(render('{{eq "a" "b"}}')).toBe('false')
  })

  test('ne is the negation of eq', () => {
    expect(render('{{ne "5" 5}}')).toBe('false')
    expect(render('{{ne "a" "b"}}')).toBe('true')
  })

  test('gt / lt compare numerically', () => {
    expect(render('{{gt 10 5}}')).toBe('true')
    expect(render('{{gt 5 10}}')).toBe('false')
    expect(render('{{lt 5 10}}')).toBe('true')
  })

  test('and / or return boolean true/false', () => {
    expect(render('{{and 1 2 3}}')).toBe('true')
    expect(render('{{and 1 0 3}}')).toBe('false')
    expect(render('{{or 0 "" 1}}')).toBe('true')
    expect(render('{{or 0 ""}}')).toBe('false')
  })

  test('not flips truthiness', () => {
    expect(render('{{not 0}}')).toBe('true')
    expect(render('{{not 1}}')).toBe('false')
  })

  test('ifValue picks branch based on first arg', () => {
    expect(render('{{ifValue 1 "yes" "no"}}')).toBe('yes')
    expect(render('{{ifValue 0 "yes" "no"}}')).toBe('no')
  })

  test('default returns fallback when value is empty', () => {
    expect(render('{{default missing "fallback"}}')).toBe('fallback')
    expect(render('{{default "set" "fallback"}}')).toBe('set')
  })

  test('coalesce returns first non-null / non-empty argument (0 is non-empty)', () => {
    expect(render('{{coalesce "" 0 "found" "later"}}')).toBe('0')
    expect(render('{{coalesce "" "" "found" "later"}}')).toBe('found')
  })
})

// ─── coercion helpers ────────────────────────────────────────────────────

describe('coercion helpers', () => {
  test('json stringifies its argument', () => {
    expect(render('{{json obj}}', { obj: { a: 1 } })).toBe('{"a":1}')
  })

  test('number coerces a numeric string', () => {
    expect(render('{{number "42"}}')).toBe('42')
  })

  test('number coerces to NaN for non-numeric input', () => {
    expect(render('{{number "abc"}}')).toBe('NaN')
  })

  test('boolean coerces truthy/falsy values', () => {
    expect(render('{{boolean 1}}')).toBe('true')
    expect(render('{{boolean ""}}')).toBe('false')
    expect(render('{{boolean "any"}}')).toBe('true')
  })

  test('string coerces numbers and booleans to their string form', () => {
    expect(render('{{string 42}}')).toBe('42')
    expect(render('{{string true}}')).toBe('true')
  })

  test('typeof returns the JS type label', () => {
    expect(render('{{typeof 42}}')).toBe('number')
    expect(render('{{typeof "x"}}')).toBe('string')
    expect(render('{{typeof items}}', { items: [1, 2] })).toBe('array')
    expect(render('{{typeof obj}}', { obj: {} })).toBe('object')
    expect(render('{{typeof missing}}')).toBe('undefined')
    expect(render('{{typeof nothing}}', { nothing: null })).toBe('null')
  })
})

/** The fastest of three runs of `work`, in milliseconds (one slow run is load, not cost). */
const fastestOfThree = (work: () => unknown): number =>
  Math.min(
    ...[0, 1, 2].map(() => {
      const started = performance.now()
      work()
      return performance.now() - started
    })
  )

describe('email extraction on a 1 MiB value', () => {
  for (const v of ['a'.repeat(1 << 20), `a@${'.'.repeat(1 << 20)}@`]) {
    test(`extractEmail and extractEmails answer within the one-second separation budget (${v.slice(0, 3)}…)`, () => {
      const hbs = makeHbs()
      const first = hbs.compile('{{extractEmail v}}', { noEscape: true })
      const all = hbs.compile('[{{join (extractEmails v) ","}}]', { noEscape: true })
      expect(first({ v })).toBe('')
      expect(all({ v })).toBe('[]')
      expect(fastestOfThree(() => first({ v }))).toBeLessThan(1000)
      expect(fastestOfThree(() => all({ v }))).toBeLessThan(1000)
    })
  }

  test('extractEmail finds an address with letters beyond ASCII', () => {
    expect(render('{{extractEmail "écrire à élodie@exemple.example."}}')).toBe(
      'élodie@exemple.example'
    )
  })
})
