/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sanitizeRecordRichText, sanitizeRichTextHTML } from './html-sanitization'
import { RECORD_LINK_REL, recordLinkOnly } from './record-content-profile'

describe('the record profile: links', () => {
  test('a link is served with the fixed relation, whatever was stored', () => {
    expect(
      sanitizeRecordRichText('<a href="https://supplier.example/faq" rel="opener">faq</a>')
    ).toBe(`<a href="https://supplier.example/faq" rel="${RECORD_LINK_REL}">faq</a>`)
  })

  test('a target other than _blank is dropped, and _blank is kept', () => {
    expect(sanitizeRecordRichText('<a href="https://a.example" target="_top">top</a>')).toBe(
      `<a href="https://a.example" rel="${RECORD_LINK_REL}">top</a>`
    )
    expect(sanitizeRecordRichText('<a href="https://a.example" target="_blank">new</a>')).toBe(
      `<a href="https://a.example" target="_blank" rel="${RECORD_LINK_REL}">new</a>`
    )
  })

  test('the attributes keep their written order', () => {
    const editor = `<a target="_blank" rel="${RECORD_LINK_REL}" href="https://studio.example/brief">brief</a>`
    expect(sanitizeRecordRichText(editor)).toBe(editor)
  })

  test('a script link loses its address and still gets the relation', () => {
    expect(sanitizeRecordRichText('<a href="javascript:alert(1)">x</a>')).toBe(
      `<a rel="${RECORD_LINK_REL}">x</a>`
    )
  })

  test('the transform touches only target and rel', () => {
    expect(recordLinkOnly('a', { href: 'https://a.example', title: 'A', target: 'frame' })).toEqual(
      { tagName: 'a', attribs: { href: 'https://a.example', title: 'A', rel: RECORD_LINK_REL } }
    )
  })

  test("customHTML's profile keeps target and rel as written", () => {
    const operator = '<a href="https://a.example" target="_top" rel="me">me</a>'
    expect(sanitizeRichTextHTML(operator)).toBe(operator)
  })

  test('a numbered list keeps its numeric start', () => {
    expect(sanitizeRecordRichText('<ol start="3"><li>c</li></ol>')).toBe(
      '<ol start="3"><li>c</li></ol>'
    )
  })

  test('cleaning twice is cleaning once', () => {
    const stored = '<p><a href="https://a.example" target="_self" rel="opener">a</a></p>'
    const once = sanitizeRecordRichText(stored)
    expect(sanitizeRecordRichText(once)).toBe(once)
  })
})

describe('the record profile: classes and ids', () => {
  test('classes and ids are dropped on nested tags, the tags and text kept', () => {
    expect(
      sanitizeRecordRichText(
        '<h2 id="main-content" class="sr-only">Hours</h2><div class="fixed inset-0"><p id="p1" class="z-50">Open <strong class="x">daily</strong></p></div>'
      )
    ).toBe('<h2>Hours</h2><div><p>Open <strong>daily</strong></p></div>')
  })

  test("a code block's language class is dropped and the block kept", () => {
    expect(sanitizeRecordRichText('<pre><code class="language-js">const a = 1</code></pre>')).toBe(
      '<pre><code>const a = 1</code></pre>'
    )
  })

  test('style, data attributes and event attributes stay dropped', () => {
    expect(sanitizeRecordRichText('<p style="color:red" data-note="x" onclick="x()">a</p>')).toBe(
      '<p>a</p>'
    )
  })

  test("customHTML's profile keeps classes and ids", () => {
    const operator = '<div id="sandbox-target" class="custom"><p class="lead">a</p></div>'
    expect(sanitizeRichTextHTML(operator)).toBe(operator)
  })

  test('cleaning twice is cleaning once', () => {
    const stored = '<p class="x" id="y"><a href="https://a.example" target="_top">a</a></p>'
    const once = sanitizeRecordRichText(stored)
    expect(sanitizeRecordRichText(once)).toBe(once)
  })
})
