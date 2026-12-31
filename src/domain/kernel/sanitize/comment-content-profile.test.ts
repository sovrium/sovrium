/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { COMMENT_LINK_REL, commentLinkOnly } from './comment-content-profile'
import { sanitizeRichTextHTML } from './html-sanitization'

const clean = (html: string): string => sanitizeRichTextHTML(html, { profile: 'comment' })

describe('the comment profile', () => {
  test('keeps the formatting a comment writes', () => {
    expect(clean('<p><strong>Friday</strong> and <em>fragile</em><br>next line</p>')).toBe(
      '<p><strong>Friday</strong> and <em>fragile</em><br>next line</p>'
    )
    expect(clean('<ul><li>bubble wrap</li></ul><ol start="3"><li>box</li></ol>')).toBe(
      '<ul><li>bubble wrap</li></ul><ol start="3"><li>box</li></ol>'
    )
  })

  test('serves every link as user content, without a target', () => {
    expect(
      clean('<a href="https://shop.example/packing" target="_top" rel="author">guide</a>')
    ).toBe(`<a href="https://shop.example/packing" rel="${COMMENT_LINK_REL}">guide</a>`)
    expect(commentLinkOnly('a', { href: '/x', target: '_blank' }).attribs).toEqual({
      href: '/x',
      rel: COMMENT_LINK_REL,
    })
  })

  test('keeps a mention span and nothing else a span carries', () => {
    expect(clean('<span data-comment-mention="" class="x" id="y" data-other="1">@Léa</span>')).toBe(
      '<span data-comment-mention>@Léa</span>'
    )
  })

  test('drops what loads or runs: scripts, handlers, images, javascript links', () => {
    const html = clean(
      '<p>Refund <script>alert(1)</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">form</a></p>'
    )
    expect(html).not.toMatch(/<script|<img|onerror|javascript:/i)
    expect(html).toContain('form')
  })

  test('drops headings and tables, keeping their text', () => {
    expect(clean('<h1>Title</h1><table><tr><td>cell</td></tr></table>')).toBe('Titlecell')
  })
})
