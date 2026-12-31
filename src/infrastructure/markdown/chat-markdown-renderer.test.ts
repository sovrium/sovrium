/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderChatMarkdown } from './chat-markdown-renderer'

const renderChatMarkdownToHtml = (source: string): string => renderChatMarkdown(source).html

describe('renderChatMarkdownToHtml', () => {
  test('renders emphasis, lists and links', () => {
    const html = renderChatMarkdownToHtml(
      '**Two invoices** are unpaid:\n\n- F-2026-041\n- F-2026-042\n\nSee [the ledger](https://example.com/ledger).'
    )
    expect(html).toContain('<strong>Two invoices</strong>')
    expect(html).toContain('<li>F-2026-041</li>')
    expect(html).toContain(
      '<a href="https://example.com/ledger" target="_blank" rel="noopener noreferrer">the ledger</a>'
    )
  })

  test('escapes raw HTML instead of parsing it', () => {
    const html = renderChatMarkdownToHtml(
      '<img src="x" onerror="alert(1)"><script>alert(1)</script>'
    )
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).toContain('&lt;script&gt;')
  })

  test('never draws an image a reply names', () => {
    const html = renderChatMarkdownToHtml('![pixel](https://tracker.example/p.png?d=secret)')
    expect(html).not.toContain('<img')
  })

  test('drops a javascript: link target', () => {
    const html = renderChatMarkdownToHtml('[click](javascript:alert(1))')
    expect(html).not.toContain('href="javascript:')
  })

  test('turns a single newline into a line break', () => {
    expect(renderChatMarkdownToHtml('one\ntwo')).toContain('one<br>\ntwo')
  })

  test('turns each fence into a placeholder carrying its ordinal, its source out of band', () => {
    const { html, codeBlocks } = renderChatMarkdown(
      'Run:\n\n```sql\nSELECT 1 < 2\n```\n\nThen:\n\n```\nF-1\n```\n'
    )
    expect(html).toContain(
      '<pre class="sv-md-code-0 shiki"><code class="language-sql">SELECT 1 &lt; 2</code></pre>'
    )
    expect(html).toContain('<pre class="sv-md-code-1 shiki"><code>F-1</code></pre>')
    expect(codeBlocks).toEqual([
      { lang: 'sql', code: 'SELECT 1 < 2', closed: true },
      { lang: '', code: 'F-1', closed: true },
    ])
  })

  test('tells a fence still being written from a closed one', () => {
    expect(renderChatMarkdown('```sql\nSELECT 1\n').codeBlocks).toEqual([
      { lang: 'sql', code: 'SELECT 1', closed: false },
    ])
    expect(renderChatMarkdown('```sql\nSELECT 1\nFROM x').codeBlocks[0]?.closed).toBe(false)
    expect(renderChatMarkdown('````md\n```\n').codeBlocks[0]?.closed).toBe(false)
    expect(renderChatMarkdown('- step\n\n  ```js\n  x\n  ```\n').codeBlocks[0]?.closed).toBe(true)
    expect(renderChatMarkdown('~~~\na\n~~~').codeBlocks[0]?.closed).toBe(true)
  })

  test('frames an indented block like a closed fence naming no language', () => {
    const { html, codeBlocks } = renderChatMarkdown('Text\n\n    indented\n')
    expect(html).toContain('<pre class="sv-md-code-0 shiki"><code>indented</code></pre>')
    expect(codeBlocks).toEqual([{ lang: '', code: 'indented', closed: true }])
  })
})
