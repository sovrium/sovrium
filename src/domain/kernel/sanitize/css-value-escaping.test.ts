/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { escapeCssValue } from './css-value-escaping'

/** Every value a valid design config writes, which must come back unchanged. */
const VALID_VALUES = [
  'Inter',
  '"Inter Tight", system-ui, sans-serif',
  "'Geist Mono Variable', monospace",
  '"O\'Brien Sans", serif',
  '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  '0 0 0 1px oklch(0.5 0.1 200 / 10%), 0 4px 8px -2px #00000014',
  'cubic-bezier(0.4, 0, 0.2, 1)',
  'steps(4, jump-end)',
  'ease-in-out',
  '0.625rem',
  '-0.02em',
  'calc(var(--radius) - 2px)',
  'clamp(2rem, 1.5rem + 2vw, 3rem)',
  '#c45d3f',
  'oklch(0.7 0.15 30)',
  'var(--font-title)',
  'fade-in 1s ease',
  'url("/fonts/a.woff2")',
  'uppercase',
]

describe('escapeCssValue', () => {
  test('leaves every value a valid config writes byte-identical', () => {
    expect(VALID_VALUES.map(escapeCssValue)).toEqual(VALID_VALUES)
  })

  test('escapes the characters that end a declaration or a block', () => {
    expect(escapeCssValue('Inter; } body { display: none } :root { --x: 1')).toBe(
      'Inter\\3b  \\7d  body \\7b  display: none \\7d  :root \\7b  --x: 1'
    )
  })

  test('never leaves a raw `;`, `{`, `}`, `<` or line break', () => {
    const hostile = 'a;b{c}d</style><script>e\nf\rg\fh'
    expect(escapeCssValue(hostile)).not.toMatch(/[;{}<\r\n\f]/)
  })

  test('escapes `</style>` so an inlined sheet cannot end early', () => {
    expect(escapeCssValue('x</style>')).toBe('x\\3c /style>')
  })

  test('escapes a comment opener', () => {
    expect(escapeCssValue('1px /* swallow')).toBe('1px /\\2a  swallow')
  })

  test('escapes a trailing backslash so it cannot escape the closing `;`', () => {
    expect(escapeCssValue('Inter\\')).toBe('Inter\\5c ')
    expect(escapeCssValue('Inter\\\\')).toBe('Inter\\\\')
  })

  test('a backslash before an escaped character cannot rebuild it', () => {
    expect(escapeCssValue('a\\;b')).not.toMatch(/(?<!\\)(?:\\\\)*;/)
  })

  test('closes a function or bracket the value leaves open', () => {
    expect(escapeCssValue('url(x')).toBe('url(x)')
    expect(escapeCssValue('rgb(0 0 calc(1')).toBe('rgb(0 0 calc(1))')
    expect(escapeCssValue('[a')).toBe('[a]')
    expect(escapeCssValue('"(" a')).toBe('"(" a')
  })

  test('escapes an unpaired quote so no string runs past the value', () => {
    expect(escapeCssValue('"Inter')).toBe('\\22 Inter')
    expect(escapeCssValue("it's")).toBe('it\\27 s')
    expect(escapeCssValue('"a\\"')).toBe('\\22 a\\"')
  })
})
