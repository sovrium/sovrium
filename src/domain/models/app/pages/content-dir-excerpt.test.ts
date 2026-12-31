/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { stripMarkdownToPlainText, extractMatchExcerpt } from './content-dir-excerpt'

describe('stripMarkdownToPlainText', () => {
  test('strips heading hashes', () => {
    expect(stripMarkdownToPlainText('# Getting Started')).toBe('Getting Started')
    expect(stripMarkdownToPlainText('### Deep heading')).toBe('Deep heading')
  })

  test('keeps link labels, drops urls', () => {
    expect(stripMarkdownToPlainText('See [the docs](https://x.com/y) now')).toBe('See the docs now')
  })

  test('keeps image alt text', () => {
    expect(stripMarkdownToPlainText('![A diagram](/img.png) below')).toBe('A diagram below')
  })

  test('unwraps inline code and emphasis', () => {
    expect(stripMarkdownToPlainText('Use `app.ts` and **bold** and _italic_')).toBe(
      'Use app.ts and bold and italic'
    )
  })

  test('keeps underscores inside identifiers', () => {
    expect(stripMarkdownToPlainText('SOVRIUM_PREVIEW_TOKEN')).toBe('SOVRIUM_PREVIEW_TOKEN')
    expect(stripMarkdownToPlainText('| `site_name` | string |')).toBe('| site_name | string |')
    expect(stripMarkdownToPlainText('a_b_c')).toBe('a_b_c')
    expect(stripMarkdownToPlainText('og:site_name')).toBe('og:site_name')
    expect(stripMarkdownToPlainText('foo _bar_ baz')).toBe('foo bar baz')
    expect(stripMarkdownToPlainText('x _y_z_ w')).toBe('x y_z w')
  })

  test('drops double-underscore emphasis', () => {
    expect(stripMarkdownToPlainText('a __bold__ word')).toBe('a bold word')
    expect(stripMarkdownToPlainText('__bold__')).toBe('bold')
  })

  test('keeps fenced code block text without fences', () => {
    const md = 'Intro\n\n```ts\nconst x = 1\n```\n\nOutro'
    expect(stripMarkdownToPlainText(md)).toBe('Intro const x = 1 Outro')
  })

  test('drops blockquote and list markers', () => {
    expect(stripMarkdownToPlainText('> quoted line')).toBe('quoted line')
    expect(stripMarkdownToPlainText('- item one\n- item two')).toBe('item one item two')
    expect(stripMarkdownToPlainText('1. first\n2. second')).toBe('first second')
  })

  test('strips html tags', () => {
    expect(stripMarkdownToPlainText('Text <span class="x">inside</span> tag')).toBe(
      'Text inside tag'
    )
  })

  test('collapses whitespace and newlines to single spaces', () => {
    expect(stripMarkdownToPlainText('line one\n\n\nline   two')).toBe('line one line two')
  })
})

describe('extractMatchExcerpt', () => {
  test('centres the window on the match and locates the span', () => {
    const plain = 'The configuration file lives at app.ts in the project root directory.'
    const result = extractMatchExcerpt(plain, 'app.ts', 10)

    // The matched slice within the excerpt must equal the query (case preserved).
    expect(result.matchStart).toBeGreaterThanOrEqual(0)
    expect(result.excerpt.slice(result.matchStart, result.matchEnd)).toBe('app.ts')
  })

  test('is case-insensitive in matching but preserves source casing in excerpt', () => {
    const plain = 'Configure the App via app.ts'
    const result = extractMatchExcerpt(plain, 'CONFIG', 40)
    expect(result.matchStart).toBeGreaterThanOrEqual(0)
    // The original casing ("Configure") is preserved.
    expect(result.excerpt.slice(result.matchStart, result.matchEnd)).toBe('Config')
  })

  test('adds leading ellipsis when clipped at the start', () => {
    const plain =
      'A very long preamble of words before the keyword and a long tail after the keyword too'
    const result = extractMatchExcerpt(plain, 'keyword', 5)
    expect(result.excerpt.startsWith('…')).toBe(true)
    // matchStart accounts for the leading ellipsis (1 char).
    expect(result.excerpt.slice(result.matchStart, result.matchEnd)).toBe('keyword')
  })

  test('adds trailing ellipsis when clipped at the end', () => {
    const plain = 'keyword right at the very start then a long trailing body of additional words'
    const result = extractMatchExcerpt(plain, 'keyword', 5)
    expect(result.excerpt.endsWith('…')).toBe(true)
    expect(result.excerpt.slice(result.matchStart, result.matchEnd)).toBe('keyword')
  })

  test('returns matchStart -1 and a fallback snippet when query is absent', () => {
    const plain = 'no relevant words here at all'
    const result = extractMatchExcerpt(plain, 'missing', 80)
    expect(result.matchStart).toBe(-1)
    expect(result.matchEnd).toBe(-1)
    expect(result.excerpt).toBe(plain)
  })

  test('returns matchStart -1 and a leading slice for an empty query', () => {
    const plain = 'x'.repeat(300)
    const result = extractMatchExcerpt(plain, '   ', 80)
    expect(result.matchStart).toBe(-1)
    expect(result.excerpt.endsWith('…')).toBe(true)
    expect(result.excerpt.length).toBe(161) // 160 chars + ellipsis
  })

  test('does not clip a short body', () => {
    const plain = 'short body with keyword inside'
    const result = extractMatchExcerpt(plain, 'keyword', 80)
    expect(result.excerpt).toBe(plain)
    expect(result.excerpt.startsWith('…')).toBe(false)
    expect(result.excerpt.endsWith('…')).toBe(false)
  })
})
