/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderInlineMarkdown } from './inline-markdown'

describe('renderInlineMarkdown', () => {
  test('renders a link that always opens in a new tab', () => {
    expect(renderInlineMarkdown('See [Channels](/channels)')).toBe(
      'See <a href="/channels" target="_blank" rel="noopener noreferrer">Channels</a>'
    )
  })

  test('renders bold, italic, strikethrough, inline code and a line break', () => {
    const html = renderInlineMarkdown('**a** _b_ ~~c~~ `d`\ne')
    expect(html).toContain('<strong>a</strong>')
    expect(html).toContain('<em>b</em>')
    expect(html).toContain('<s>c</s>')
    expect(html).toContain('<code>d</code>')
    expect(html).toContain('<br>')
  })

  test('leaves headings as literal text and never draws an image', () => {
    const html = renderInlineMarkdown('# Title\n![logo](/logo.png)')
    expect(html).toContain('# Title')
    expect(html).not.toMatch(/<(h1|img|p)\b/)
  })

  test('draws flat bulleted and numbered lists, items keeping their inline markup', () => {
    expect(
      renderInlineMarkdown('Bring:\n- your **passport**\n- two photos\n3. arrive\n4. wait')
    ).toBe(
      '<p>Bring:</p><ul><li>your <strong>passport</strong></li><li>two photos</li></ul>' +
        '<ol start="3"><li>arrive</li><li>wait</li></ol>'
    )
  })

  test('underlines ++text++ on one line and leaves an unclosed ++ or C++ as written', () => {
    expect(renderInlineMarkdown('arrive ++early++')).toBe('arrive <u>early</u>')
    expect(renderInlineMarkdown('open ++ hours')).toBe('open ++ hours')
    expect(renderInlineMarkdown('C++ and C++')).toBe('C++ and C++')
  })

  test('a text with no list renders as it did, with no paragraph', () => {
    expect(renderInlineMarkdown('one\ntwo')).toBe('one<br>\ntwo')
  })

  test('the escapes keep the characters', () => {
    expect(renderInlineMarkdown('\\- not a list\nOpen \\+\\+ hours \\+\\+ apply')).toBe(
      '- not a list<br>\nOpen ++ hours ++ apply'
    )
  })

  test('raw HTML in a list stays text: script, handler, javascript: link, list attributes', () => {
    const html = renderInlineMarkdown(
      [
        '- <script>alert(1)</script>',
        '- <img src=x onerror="alert(1)">',
        '- [a](javascript:alert(1))',
        '- <ol start="9" style="color:red">',
      ].join('\n')
    )
    // Every tag left is one the renderer drew: the author's are escaped to text.
    expect(html.match(/<[a-z]+\b[^>]*>/g)).toEqual([
      '<ul>',
      '<li>',
      '<li>',
      '<li>',
      '<a href="#" target="_blank" rel="noopener noreferrer">',
      '<li>',
    ])
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('&lt;ol start="9" style="color:red"&gt;')
    expect(html.match(/<li>/g)).toHaveLength(4)
  })

  test('a 10,000-item list renders every item, in time linear in its length', () => {
    const source = Array.from({ length: 10_000 }, (_, i) => `- item ${String(i)}`).join('\n')
    const started = performance.now()
    const html = renderInlineMarkdown(source)
    expect(performance.now() - started).toBeLessThan(5000)
    expect(html.match(/<li>/g)).toHaveLength(10_000)
  })

  test('escapes raw HTML to visible text and keeps no handler or script', () => {
    const html = renderInlineMarkdown('<script>x()</script> <b onmouseover="y()">hover</b>')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<b ')
    expect(html).toContain('&lt;script&gt;')
  })

  test('neutralises javascript: and protocol-relative targets, keeps mailto:', () => {
    const html = renderInlineMarkdown(
      '[a](javascript:alert(1)) [b](//evil.example/x) [c](mailto:x@y.z) [d](https://ok.example)'
    )
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('//evil.example')
    expect(html).toContain('href="mailto:x@y.z"')
    expect(html).toContain('href="https://ok.example"')
  })

  test('is empty for nothing to show', () => {
    expect(renderInlineMarkdown(undefined)).toBe('')
    expect(renderInlineMarkdown('   ')).toBe('')
  })
})
