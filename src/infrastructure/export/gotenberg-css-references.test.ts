/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stripCssReferences } from './gotenberg-css-references'

describe('stripCssReferences', () => {
  test('removes @import rules, quoted or as url()', () => {
    expect(stripCssReferences('@import "a.css"; @import url(http://x/b.css) print; p{}')).toBe(
      '  p{}'
    )
  })

  test('replaces a remote url() with none and keeps a data: one', () => {
    expect(
      stripCssReferences(
        'a{background:url("http://x/y.png")} b{src:url(data:font/woff2;base64,AA)}'
      )
    ).toBe('a{background:none} b{src:url(data:font/woff2;base64,AA)}')
  })

  test('replaces image-set() naming remote files', () => {
    expect(stripCssReferences('a{background:image-set("http://x/y.png" 1x)}')).toBe(
      'a{background:none}'
    )
  })

  test('drops the whole text when a reference hides behind an escape', () => {
    expect(stripCssReferences('a{color:red} b{background:u\\72l(http://x/y)}')).toBe('')
    expect(stripCssReferences('@\\69mport "http://x/a.css";')).toBe('')
  })

  test('keeps an escaped character that loads nothing', () => {
    expect(stripCssReferences('q::before{content:"\\201C"}')).toBe('q::before{content:"\\201C"}')
  })

  test('never lets the text close its style element', () => {
    expect(stripCssReferences('</sty@import "x";le><script>')).not.toContain('</style')
  })
})
