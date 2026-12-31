/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MarkdownSchema } from './markdown'

describe('MarkdownSchema', () => {
  const decode = Schema.decodeUnknownSync(MarkdownSchema)

  test('decodes an empty config (all optional)', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('decodes inline content', () => {
    const result = decode({ content: '# Hello', layout: 'prose' })
    expect(result.content).toBe('# Hello')
    expect(result.layout).toBe('prose')
  })

  test('decodes file-based content', () => {
    const result = decode({ file: 'content/docs.md', layout: 'docs' })
    expect(result.file).toBe('content/docs.md')
    expect(result.layout).toBe('docs')
  })

  test('decodes with toc config', () => {
    const result = decode({
      file: 'content/docs.md',
      toc: { maxDepth: 3, position: 'sidebar' },
    })
    expect(result.toc?.maxDepth).toBe(3)
    expect(result.toc?.position).toBe('sidebar')
  })

  test('rejects invalid layout value', () => {
    expect(() => decode({ layout: 'narrow' })).toThrow()
  })

  test('rejects toc maxDepth out of range', () => {
    expect(() => decode({ toc: { maxDepth: 7 } })).toThrow()
    expect(() => decode({ toc: { maxDepth: 0 } })).toThrow()
  })
})

describe('MarkdownSchema — docs frame, outline floor and classes', () => {
  const decode = Schema.decodeUnknownSync(MarkdownSchema)

  test('decodes the frame measurements, toc.minDepth and part classes', () => {
    const decoded = decode({
      layout: 'docs',
      toc: { minDepth: 2, maxDepth: 3, position: 'sidebar' },
      frame: {
        sidebarWidth: '248px',
        tocWidth: '220px',
        contentMaxWidth: '653px',
        stickyOffset: '3.5rem',
        menuButton: 'header',
        articleActions: false,
      },
      classes: {
        parts: { navLink: 'px-2.5 py-1 text-[14px]', heading2: 'text-[24px]' },
        states: { current: { navLink: 'bg-primary-subtle' } },
      },
    })
    expect(decoded.toc?.minDepth).toBe(2)
    expect(decoded.frame?.menuButton).toBe('header')
    expect(decoded.classes?.states?.current?.['navLink']).toBe('bg-primary-subtle')
  })

  test('refuses a minDepth outside 1-6, a percentage width and an unknown menu placement', () => {
    expect(() => decode({ toc: { minDepth: 0 } })).toThrow()
    expect(() => decode({ frame: { sidebarWidth: '20%' } })).toThrow()
    expect(() => decode({ frame: { menuButton: 'footer' } })).toThrow()
  })

  test('decodes the frame and prose parts a docs frame is styled by, as written', () => {
    const markdown = {
      layout: 'docs' as const,
      frame: { contentMaxWidth: '653px', menuButton: 'header' as const },
      classes: {
        parts: {
          frame: 'lg:gap-0 lg:px-0',
          navGroup: 'pt-3.5 first:pt-0',
          menuButton: 'border-0 bg-transparent',
          articleLinks: 'hidden',
          articleActions: 'max-lg:hidden',
          lastUpdated: 'mt-5',
          list: 'my-3',
          table: 'my-3',
        },
      },
    }
    expect(Schema.decodeSync(MarkdownSchema)(markdown)).toEqual(markdown)
  })
})
