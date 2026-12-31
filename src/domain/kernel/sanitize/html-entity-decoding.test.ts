/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeHtmlEntities } from './html-entity-decoding'
import { escapeHtmlText } from './html-escaping'

describe('decodeHtmlEntities', () => {
  test('reads the named entities back into their characters', () => {
    expect(decodeHtmlEntities('a &amp; b &lt;i&gt; &quot;q&quot; &apos;s&#39;')).toBe(
      `a & b <i> "q" 's'`
    )
  })

  test('reads a non-breaking space as an ordinary space', () => {
    expect(decodeHtmlEntities('one&nbsp;two')).toBe('one two')
  })

  test('decodes in one pass, so an escaped entity stays an entity', () => {
    expect(decodeHtmlEntities('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;')
  })

  test('leaves every other entity as written', () => {
    expect(decodeHtmlEntities('&copy; &#169; &unknown; & alone')).toBe(
      '&copy; &#169; &unknown; & alone'
    )
  })

  test('undoes the canonical text escaper', () => {
    const text = `Tom & "Jerry" <3 'n' &amp;`
    expect(decodeHtmlEntities(escapeHtmlText(text))).toBe(text)
  })
})
