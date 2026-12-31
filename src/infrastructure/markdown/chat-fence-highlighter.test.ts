/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { highlightOrdinalFences } from './chat-fence-highlighter'
import { renderChatMarkdown } from './chat-markdown-renderer'

describe('highlightOrdinalFences', () => {
  test('colours a fence in a known language by class, keeping its ordinal', async () => {
    const { html, codeBlocks } = renderChatMarkdown('```sql\nSELECT 1\n```\n')
    const out = await highlightOrdinalFences(html, codeBlocks)
    expect(out).toMatch(/<pre class="sv-md-code-0 shiki[^"]*"/)
    expect(out).toContain('tok-')
    expect(out).not.toContain('style=')
  })

  test('leaves a fence naming no language plain, still carrying its ordinal', async () => {
    const { html, codeBlocks } = renderChatMarkdown('```\nF-1\n```\n')
    expect(await highlightOrdinalFences(html, codeBlocks)).toContain(
      '<pre class="sv-md-code-0 shiki"><code>F-1</code></pre>'
    )
  })

  test('gives an unknown grammar the chrome of every other block', async () => {
    const { html, codeBlocks } = renderChatMarkdown('```nolang\nx\n```\n')
    expect(await highlightOrdinalFences(html, codeBlocks)).toMatch(
      /<pre class="sv-md-code-0 shiki"><code class="language-nolang">x<\/code><\/pre>/
    )
  })

  test('returns the same highlighting for a fence seen before', async () => {
    const { html, codeBlocks } = renderChatMarkdown('```ts\nconst a = 1\n```\n')
    expect(await highlightOrdinalFences(html, codeBlocks)).toBe(
      await highlightOrdinalFences(html, codeBlocks)
    )
  })
})

describe('highlightOrdinalFences — role classes', () => {
  const fence = '```ts\n// due in thirty days\nexport const days = 30\n```\n'

  test('adds each token its syntax role beside its colour classes when asked', async () => {
    const { html, codeBlocks } = renderChatMarkdown(fence)
    const out = await highlightOrdinalFences(html, codeBlocks, { roleClasses: true })
    expect(out).toMatch(/class="tok-6A737D tok-dark-6A737D tok-comment"/)
    expect(out).toMatch(/class="tok-D73A49 tok-dark-F97583 tok-keyword"/)
    expect(out).toMatch(/class="tok-005CC5 tok-dark-79B8FF tok-constant"/)
  })

  test('writes no role class unless asked, and keeps the two modes apart in its memo', async () => {
    const { html, codeBlocks } = renderChatMarkdown(fence)
    const withRoles = await highlightOrdinalFences(html, codeBlocks, { roleClasses: true })
    const plain = await highlightOrdinalFences(html, codeBlocks)
    expect(plain).not.toMatch(/\btok-(?:comment|keyword|string|constant|function|tag|variable)\b/)
    expect(plain).toBe(withRoles.replaceAll(/ tok-[a-z]+(?=")/g, ''))
  })
})
