/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shapeCodeBlockCode, shapeCodeBlockPre } from './code-block-lines'

/** The text a reader copies: the `<code>`'s text content, tags removed. */
const copiedText = (html: string): string => html.split(/<[^>]+>/).join('')

const variants = (html: string): readonly string[] =>
  [...html.matchAll(/data-slot="code-block-line" data-variant="([a-z]+)"/g)].map((m) => m[1] ?? '')

const shiki = (lines: readonly string[]): string =>
  `<code>${lines.map((line) => `<span class="line">${line}</span>`).join('\n')}</code>`

describe('shapeCodeBlockCode', () => {
  test('should draw one line part per Shiki line, keeping the tokens inside its content', () => {
    const html = shapeCodeBlockCode(
      shiki(['<span class="tok-D73A49">const</span> a', '<span class="tok-6F42C1">b</span>()'])
    )
    expect(html.startsWith('<code data-slot="code-block-code"')).toBe(true)
    expect(variants(html)).toEqual(['default', 'default'])
    expect(html).toContain(
      '<span data-slot="code-block-line-content" class="min-w-0"><span class="tok-D73A49">const</span> a</span>'
    )
    expect(copiedText(html)).toBe('const a\nb()')
  })

  test('should highlight by the number the reader sees, counted from startLine', () => {
    const html = shapeCodeBlockCode(shiki(['a', 'b', 'c']), { startLine: 40, highlightLines: [41] })
    expect(variants(html)).toEqual(['default', 'highlighted', 'default'])
  })

  test('should ignore a highlighted line past the end', () => {
    const html = shapeCodeBlockCode(shiki(['a', 'b']), { highlightLines: [2, 9] })
    expect(variants(html)).toEqual(['default', 'highlighted'])
  })

  test('should draw a diff line by its sign and keep the sign in the copied text only', () => {
    const source = [' keep', '-old', '+new']
    const html = shapeCodeBlockCode(
      shiki(source.map((line) => `<span class="tok-24292E">${line}</span>`)),
      { language: 'diff' }
    )
    expect(variants(html)).toEqual(['default', 'removed', 'added'])
    expect(html).toContain(
      '<span data-slot="code-block-line-content" class="min-w-0"><span class="tok-24292E">new</span></span>'
    )
    expect(copiedText(html)).toBe(source.join('\n'))
  })

  test('should leave a diff file header as written', () => {
    const html = shapeCodeBlockCode(shiki(['--- a/app.yaml', '+++ b/app.yaml']), {
      language: 'diff',
    })
    expect(variants(html)).toEqual(['default', 'default'])
    expect(html).not.toContain('hidden')
  })

  test('should leave a diff file header as written when its tokens split the marker', () => {
    const html = shapeCodeBlockCode(
      shiki([
        '<span class="tok-1">-</span><span class="tok-2">-- a/app.yaml</span>',
        '<span class="tok-1">++</span><span class="tok-2">+ b/app.yaml</span>',
        '<span class="tok-1">+</span><span class="tok-2">++x</span>',
      ]),
      { language: 'diff' }
    )
    expect(variants(html)).toEqual(['default', 'default', 'added'])
  })

  test('should read signs only in a diff block', () => {
    const html = shapeCodeBlockCode(shiki(['-1']), { language: 'typescript' })
    expect(variants(html)).toEqual(['default'])
  })

  test('should split the un-highlighted fallback on its newlines and keep its class', () => {
    const html = shapeCodeBlockCode('<code class="language-zzz">a &lt; b\nc</code>')
    expect(html).toContain('class="language-zzz grid')
    expect(variants(html)).toEqual(['default', 'default'])
    expect(copiedText(html)).toBe('a &lt; b\nc')
  })

  test('should let a wrapped block shrink to its surface', () => {
    expect(shapeCodeBlockCode(shiki(['a']), { wrap: true })).toContain('min-w-0 grid-cols-1')
    expect(shapeCodeBlockCode(shiki(['a']))).toContain('min-w-max')
  })

  test('should return markup that is not one code element untouched', () => {
    expect(shapeCodeBlockCode('<span>a</span>')).toBe('<span>a</span>')
  })
})

describe('shapeCodeBlockPre', () => {
  test('should shape the code inside a whole pre and keep the pre itself', () => {
    const html = shapeCodeBlockPre(`<pre class="shiki sv-md-code-0">${shiki(['a'])}</pre>`)
    expect(
      html.startsWith('<pre class="shiki sv-md-code-0"><code data-slot="code-block-code"')
    ).toBe(true)
    expect(html.endsWith('</code></pre>')).toBe(true)
  })
})
