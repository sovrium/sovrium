/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  flattenTree,
  kebabSegment,
  lengthPx,
  mergeTrees,
  parseColor,
  parseLength,
  quoteFontName,
  resolveAliases,
  splitFontStack,
} from './canonical-tokens-service'

describe('flattenTree', () => {
  test('types a token from its group', () => {
    const tokens = flattenTree({ color: { $type: 'color', red: { $value: '#ff0000' } } }, 'dtcg')
    expect(tokens).toEqual([{ path: ['color', 'red'], type: 'color', value: '#ff0000' }])
  })

  test('reads the legacy value/type form', () => {
    const tokens = flattenTree({ size: { sm: { value: '4px', type: 'dimension' } } }, 'legacy')
    expect(tokens).toEqual([{ path: ['size', 'sm'], type: 'dimension', value: '4px' }])
  })
})

describe('resolveAliases', () => {
  test('follows a chain and carries the type over', () => {
    const { tokens, unresolved } = resolveAliases([
      { path: ['a'], type: 'color', value: '#112233' },
      { path: ['b'], type: undefined, value: '{a}' },
      { path: ['c'], type: undefined, value: '{b}' },
    ])
    expect(tokens.at(-1)).toEqual({ path: ['c'], type: 'color', value: '#112233' })
    expect(unresolved).toEqual([])
  })

  test('resolves an alias inside an expression', () => {
    const { tokens } = resolveAliases([
      { path: ['a'], type: 'color', value: '#FAFBFC' },
      { path: ['b'], type: 'color', value: 'rgba({a}, 0.5)' },
    ])
    expect(parseColor(tokens[1]?.value)).toBe('#fafbfc80')
  })

  test('returns an alias that names nothing apart', () => {
    const { tokens, unresolved } = resolveAliases([{ path: ['b'], type: 'color', value: '{a}' }])
    expect(tokens).toEqual([])
    expect(unresolved.map((token) => token.path)).toEqual([['b']])
  })
})

describe('parseColor', () => {
  test('lower-cases hex and reads DTCG colour objects', () => {
    expect(parseColor('#E32828')).toBe('#e32828')
    expect(parseColor({ colorSpace: 'srgb', components: [1, 1, 1], hex: '#FFFFFF' })).toBe(
      '#ffffff'
    )
    expect(parseColor({ colorSpace: 'srgb', components: [0, 0, 0] })).toBe('#000000')
    expect(parseColor({ colorSpace: 'oklch', components: [0.5, 0.1, 200] })).toBe(
      'oklch(0.5 0.1 200)'
    )
  })

  test('refuses what is not a colour', () => {
    expect(parseColor('16px')).toBeUndefined()
    expect(parseColor(4)).toBeUndefined()
  })
})

describe('lengths', () => {
  test('reads DTCG and string lengths, and a bare number only when told its unit', () => {
    expect(lengthPx(parseLength({ value: 0.625, unit: 'rem' }))).toBe(10)
    expect(lengthPx(parseLength('16px'))).toBe(16)
    expect(parseLength('10')).toBeUndefined()
    expect(lengthPx(parseLength('10', 'px'))).toBe(10)
  })
})

describe('names', () => {
  test('kebab-cases a camelCase segment and keeps digits joined', () => {
    expect(kebabSegment('backgroundSubtle')).toBe('background-subtle')
    expect(kebabSegment('100A')).toBe('100a')
  })

  test('splits a font stack and unquotes its names', () => {
    expect(splitFontStack('"Fraunces", Georgia, serif')).toEqual(['Fraunces', 'Georgia', 'serif'])
    expect(splitFontStack(['Inter'])).toEqual(['Inter'])
  })

  test('merges trees leaf by leaf', () => {
    expect(mergeTrees({ a: { b: 1, c: 2 } }, { a: { c: 3 } })).toEqual({ a: { b: 1, c: 3 } })
  })

  test('keeps a group named for an Object.prototype key, and never reads the prototype', () => {
    const base = JSON.parse('{"constructor":{"x":{"$value":"#000"}},"toString":{"$value":1}}')
    const next = JSON.parse('{"__proto__":{"y":{"$value":"#fff"}}}')
    const merged = mergeTrees(base, next)
    expect(Object.keys(merged)).toEqual(['constructor', 'toString', '__proto__'])
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>)['y']).toBeUndefined()
  })
})

describe('percentage channels', () => {
  // CSS Color 4 reference ranges: oklch/oklab 100% chroma or a/b = 0.4, lch 100% C = 150,
  // lab 100% a/b = 125. The import never rescales a channel: a colour function is kept
  // exactly as written, and only the comparison converts it, through the kernel.
  test.each([
    'oklch(62% 50% 259)',
    'oklab(62% 25% -40%)',
    'lch(54% 50% 263)',
    'lab(54% 20% -60%)',
    'rgb(50% 20% 10%)',
  ])('keeps %s as written', (value) => {
    expect(parseColor(value)).toBe(value)
  })
})

describe('a colour function is one call and nothing else', () => {
  test.each(['rgb(0 0 0) url(https://example.test/a.png)', 'oklch(var(--x) 0 0)', 'rgb(0 0 0'])(
    'refuses %s',
    (value) => {
      expect(parseColor(value)).toBeUndefined()
    }
  )
})

describe('quoteFontName', () => {
  test('quotes a name with a space, and leaves a one-word name bare', () => {
    expect(quoteFontName('Inter Tight')).toBe('"Inter Tight"')
    expect(quoteFontName('Inter')).toBe('Inter')
  })

  test('a quote inside the name cannot end the string early', () => {
    expect(quoteFontName('Evil", x')).toBe('"Evil\\", x"')
    expect(quoteFontName('a\\')).toBe('"a\\\\"')
  })
})
