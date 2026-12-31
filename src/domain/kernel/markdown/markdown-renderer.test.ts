/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  filterTocHeadings,
  parseDirectiveHeader,
  scanDirectives,
  splitFrontmatter,
  type MarkdownHeading,
} from './markdown-renderer'

describe('splitFrontmatter', () => {
  test('parses YAML frontmatter into a flat record', () => {
    const result = splitFrontmatter(
      '---\ntitle: Privacy Policy\ndescription: How we handle your data\n---\n\n# Content'
    )
    expect(result.frontmatter).toEqual({
      title: 'Privacy Policy',
      description: 'How we handle your data',
    })
    expect(result.body).toContain('# Content')
  })

  test('treats unterminated frontmatter as plain content', () => {
    const result = splitFrontmatter('---\nno-fence\n# Heading')
    expect(result.frontmatter).toEqual({})
    expect(result.body).toContain('---')
  })

  test('returns empty frontmatter when source has no leading fence', () => {
    const result = splitFrontmatter('# Heading\n\nBody')
    expect(result.frontmatter).toEqual({})
    expect(result.body).toBe('# Heading\n\nBody')
  })

  test('strips surrounding quotes from frontmatter values', () => {
    const result = splitFrontmatter('---\ntitle: \'Hello\'\nname: "World"\n---\n')
    expect(result.frontmatter).toEqual({ title: 'Hello', name: 'World' })
  })

  test('skips comment and blank lines inside the frontmatter block', () => {
    const result = splitFrontmatter('---\n# comment\n\nkey: value\n---\n')
    expect(result.frontmatter).toEqual({ key: 'value' })
  })
})

describe('parseDirectiveHeader', () => {
  test('extracts kebab-case directive name with no attributes', () => {
    const result = parseDirectiveHeader('callout')
    expect(result).toEqual({ name: 'callout', attrs: {} })
  })

  test('extracts key="value" attributes after the directive name', () => {
    const result = parseDirectiveHeader('icon name="check" size="24"')
    expect(result?.name).toBe('icon')
    expect(result?.attrs).toEqual({ name: 'check', size: '24' })
  })

  test('returns undefined when header is empty', () => {
    expect(parseDirectiveHeader('')).toBeUndefined()
  })
})

describe('scanDirectives', () => {
  test('captures one entry per `::: name ... :::` block', () => {
    const directives = scanDirectives('::: callout\nA note.\n:::\n\n::: cta\nGo!\n:::\n')
    expect(directives).toHaveLength(2)
    expect(directives[0]?.name).toBe('callout')
    expect(directives[0]?.innerMarkdown).toContain('A note.')
    expect(directives[1]?.name).toBe('cta')
    expect(directives[1]?.innerMarkdown).toContain('Go!')
  })

  test('captures raw inner markdown verbatim (preserves nested fences)', () => {
    const directives = scanDirectives('::: code-block\n```ts\nconst x = 1\n```\n:::\n')
    expect(directives).toHaveLength(1)
    expect(directives[0]?.innerMarkdown).toContain('```ts')
    expect(directives[0]?.innerMarkdown).toContain('const x = 1')
  })

  test('returns an empty list when no directives are present', () => {
    expect(scanDirectives('# Heading\n\nBody')).toEqual([])
  })

  test('carries the opening line remainder verbatim as headerText', () => {
    const [details] = scanDirectives(':::details Set "lang" first\nBody.\n:::\n')
    expect(details?.name).toBe('details')
    expect(details?.headerText).toBe('Set "lang" first')
    expect(details?.attrs).toEqual({})
    expect(details?.innerMarkdown).toBe('Body.')
  })

  test('leaves headerText empty when the line names nothing after the directive', () => {
    expect(scanDirectives(':::details\nBody.\n:::\n')[0]?.headerText).toBe('')
    expect(scanDirectives('::: icon name="check"\n:::\n')[0]?.headerText).toBe('name="check"')
  })
})

describe('filterTocHeadings', () => {
  const headings: readonly MarkdownHeading[] = [
    { level: 1, id: 'h1', text: 'One' },
    { level: 2, id: 'h2', text: 'Two' },
    { level: 3, id: 'h3', text: 'Three' },
    { level: 4, id: 'h4', text: 'Four' },
  ]

  test('keeps headings at or above the max depth', () => {
    expect(filterTocHeadings(headings, 3)).toHaveLength(3)
    expect(filterTocHeadings(headings, 2).map((h) => h.level)).toEqual([1, 2])
  })

  test('returns an empty list when max depth is 0', () => {
    expect(filterTocHeadings(headings, 0)).toEqual([])
  })
})
