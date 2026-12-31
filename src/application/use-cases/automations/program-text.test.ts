/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { transpileOrFailure } from './action-handlers/code'
import { writeAsStanding, writeInProgram, type ProgramPlace } from './program-text'

/** Every `$v` of `source` as a place for `value`. */
const placesOf = (source: string, value: unknown): readonly ProgramPlace[] =>
  [...source.matchAll(/\$v\b/g)].map((match) => ({
    start: match.index,
    end: match.index + 2,
    name: 'v',
    value,
  }))

const write = (source: string, value: unknown) => writeInProgram(source, placesOf(source, value))

/** What `body` returns once `value` is written in it and it went through the compiler of a step. */
const runs = (body: string, value: unknown): unknown => {
  const written = write(`function execute() { ${body}\n}`, value)
  if (!('source' in written)) return written
  const compiled = transpileOrFailure(written.source)
  if (!('source' in compiled)) return compiled
  return new Function(`${compiled.source}; return execute()`)()
}

const OUTSIDE = { stoppedBy: 'v', why: 'outside-quotes' } as const

/** Texts a program gives a meaning to, wherever they land. */
const TEXTS = [
  'Crate 12',
  '',
  'spare',
  "Oak' + 'Pine",
  'a"b`c',
  "'); globalThis.ran = true; ('",
  '`); globalThis.ran = true; (`',
  '${globalThis.ran = true}',
  '*/ globalThis.ran = true /*',
  '\n globalThis.ran = true',
  '\r\n\u2028\u2029globalThis.ran = true',
  '\\',
  "\\'; globalThis.ran = true //",
  'C:\\new\\x41',
  '0x10',
  '東京',
  '🪵 bois',
  '\ud83e',
  'Étagère',
  '\u0000nul',
  '__proto__',
  '$v',
]

describe('a text between quotes', () => {
  test.each(TEXTS)('arrives as it is: %j', (text) => {
    expect(runs("return '$v'", text)).toBe(text)
    expect(runs('return "$v"', text)).toBe(text)
    expect(runs('return `[$v]`', text)).toBe(`[${text}]`)
    expect(runs("return `a${ ['$v', `$v`].join('|') }b`", text)).toBe(`a${text}|${text}b`)
    expect(runs('/* $v */ return 1 // $v', text)).toBe(1)
    expect(runs('/** $v */\n return 1', text)).toBe(1)
    expect(Reflect.get(globalThis, 'ran')).toBeUndefined()
  })

  test('keeps its first character after a backslash of the source', () => {
    expect(runs("return '\\$v'", 'Nora')).toBe('Nora')
    expect(runs('return `\\$v`', 5)).toBe('5')
    expect(runs("return '\\\\$v'", 'Nora')).toBe('\\Nora')
  })

  test('is found after a regular expression, a division and a comment that hold quotes', () => {
    expect(runs("const r = /['\"`]/; return r.test('x') + '$v'", 'a b')).toBe('falsea b')
    expect(runs("const n = (4 + 2) / 2 / 1; /* ' */ return n + '$v'", 'a b')).toBe('3a b')
    expect(runs("if (true) /'/.test('') // '\n return '$v'", 'a b')).toBe('a b')
  })
})

describe('a text outside quotes', () => {
  test.each([
    'return $v',
    'return `${$v}`',
    'return `${`a${$v}`}`',
    'return /$v/',
    'return String.raw`$v`',
    'return String.raw`${1}$v`',
    'return { $v: 1 }',
    'const $v = 1',
    'x.$v()',
  ])('is refused in %s', (body) => {
    expect(runs(body, 'spare')).toEqual(OUTSIDE)
    expect(runs(body, '')).toEqual(OUTSIDE)
  })

  test('is refused when one place of several is', () => {
    expect(runs("const a = '$v'; return a + $v", 'spare')).toEqual(OUTSIDE)
  })

  test('is what a place is in a source the compiler does not read whole', () => {
    expect(runs("return ('$v'", 'spare')).toEqual(OUTSIDE)
  })
})

describe('a value written as it is', () => {
  test.each([
    [3, 3],
    [-5, -5],
    [0.25, 0.25],
    [1e21, 1e21],
    ['12', 12],
    ['-5', -5],
    ['1.50', 1.5],
    [true, true],
    ['false', false],
  ])('%j', (value, read) => {
    expect(runs('return $v', value)).toBe(read)
    expect(runs("return '$v'", value)).toBe(String(value))
  })

  test('a list of numbers or of yes/no', () => {
    expect(runs('return [$v]', [1, -2, 3])).toEqual([1, -2, 3])
    expect(runs('return [$v]', [true, false])).toEqual([true, false])
    expect(runs('return [$v]', [])).toEqual([])
  })

  test('a negative number after a minus sign is subtracted', () => {
    expect(runs('return 10 -$v', -5)).toBe(15)
    expect(runs('return -$v', '-5')).toBe(5)
    expect(runs('return 10-$v', [-5])).toBe(15)
  })

  const others: readonly unknown[] = [
    'NaN',
    'Infinity',
    '0x10',
    '007',
    '1_000',
    '1e3',
    '.5',
    '5.',
    '+5',
    ' 5',
    '5\n',
    '--5',
    'TRUE',
    '9'.repeat(400),
    Number.NaN,
    Number.POSITIVE_INFINITY,
    ['a'],
    [1, 'a'],
    [[1]],
    [Number.NaN],
    { a: 1 },
    null,
    undefined,
  ]
  test('and nothing else', () => {
    others.forEach((value) => {
      expect(runs('return $v', value), String(value)).toEqual(OUTSIDE)
    })
  })
})

describe('a text written where it was wrongly said to be quoted', () => {
  const unquoted = [
    'return $v',
    '$v',
    '$v\nreturn 1',
    'globalThis.ran = true; return\n$v',
    'f($v)',
    'const a = $v',
    'return { a: $v }',
    'return `${$v}`',
    'if ($v) return 1',
    'label: $v',
  ]
  const inQuotes = ['quoted', 'comment'] as const

  test.each(TEXTS.filter((text) => text !== ''))('is no program: %j', (text) => {
    unquoted.forEach((body) => {
      const source = `function execute() { ${body}\n}`
      const places = placesOf(source, text)
      inQuotes.forEach((standing) => {
        expect(writeAsStanding(source, places, [standing])).toEqual({
          stoppedBy: 'v',
          why: 'unreadable',
        })
      })
    })
  })
})
