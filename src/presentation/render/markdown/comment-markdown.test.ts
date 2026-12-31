/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { commentContentHtml } from './comment-markdown'

/** A person whose name carries every character markup gives a meaning to. */
const QUOTED = [{ id: 'u1', name: `O"Brien <b>x</b> & 'q'` }]

describe('commentContentHtml', () => {
  test('draws a mention as text, whatever its name holds', () => {
    expect(commentContentHtml('hi @[u1]', QUOTED, '@unknown user')).toBe(
      `<p>hi <span data-comment-mention>@O"Brien &lt;b&gt;x&lt;/b&gt; &amp; 'q'</span></p>`
    )
  })

  test('a mention inside a link title leaves the link as written', () => {
    const html = commentContentHtml(
      '[the quote](https://a.example "see @[u1]")',
      QUOTED,
      '@unknown'
    )
    expect(html).toBe(
      '<p><a href="https://a.example" rel="nofollow ugc noopener">the quote</a></p>'
    )
  })

  test('a mention in a code fence info string leaves the code as written', () => {
    expect(commentContentHtml('```@[u1]\ncode\n```', QUOTED, '@unknown')).toBe(
      '<pre><code>code\n</code></pre>'
    )
  })

  test('a mention nobody may be named by reads as the unknown word', () => {
    expect(commentContentHtml('@[u9]', QUOTED, '@unknown user')).toBe(
      '<p><span data-comment-mention>@unknown user</span></p>'
    )
  })
})
