/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  escapeHtmlAttribute,
  escapeHtmlDoubleQuotedAttribute,
  escapeHtmlText,
} from './html-escaping'

/** The chained-replace spelling of the escaper, kept as the oracle. */
const chained = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const SAMPLE = `Tom & "Jerry" <b>it's</b> a > b`

describe('escapeHtmlText', () => {
  test('escapes & < > and leaves quotes alone', () => {
    expect(escapeHtmlText(SAMPLE)).toBe(`Tom &amp; "Jerry" &lt;b&gt;it's&lt;/b&gt; a &gt; b`)
  })

  test('escapes a lone >', () => {
    expect(escapeHtmlText('>')).toBe('&gt;')
  })
})

describe('escapeHtmlDoubleQuotedAttribute', () => {
  test('escapes & < > " and leaves the apostrophe alone', () => {
    expect(escapeHtmlDoubleQuotedAttribute(SAMPLE)).toBe(
      `Tom &amp; &quot;Jerry&quot; &lt;b&gt;it's&lt;/b&gt; a &gt; b`
    )
  })
})

describe('escapeHtmlAttribute', () => {
  test('escapes all five characters, the apostrophe as &#39;', () => {
    expect(escapeHtmlAttribute(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;')
  })

  test('does not escape an entity it produced a second time', () => {
    expect(escapeHtmlAttribute('&amp;')).toBe('&amp;amp;')
    expect(escapeHtmlAttribute('<')).toBe('&lt;')
  })

  test('matches the chained-replace escaper it replaces, on every printable ASCII character', () => {
    const ascii = Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index)).join('')
    expect(escapeHtmlAttribute(ascii)).toBe(chained(ascii))
    expect(escapeHtmlAttribute(SAMPLE)).toBe(chained(SAMPLE))
  })
})
