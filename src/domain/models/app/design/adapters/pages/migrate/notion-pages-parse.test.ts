/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readHtmlBlocks, readNotionExport, titleAndIdOf } from './notion-pages-parse'
import type { HtmlNode } from '@/domain/kernel/sanitize/html-element-tree'

const ID = '3f2a9c1e7b4d4e0a9f61c2b8d5e7a013'
const encoder = new TextEncoder()
const entry = (path: string, text: string) => ({ path, bytes: encoder.encode(text) })

const element = (tag: string, children: readonly HtmlNode[] = [], className = ''): HtmlNode => ({
  kind: 'element',
  tag,
  attributes: className === '' ? {} : { class: className },
  children,
})
const text = (value: string): HtmlNode => ({ kind: 'text', text: value })
const context = { folder: '', pageFiles: new Set<string>() }

describe('titleAndIdOf', () => {
  test('splits the 32-hex id Notion appends to a name', () => {
    expect(titleAndIdOf(`Team Handbook ${ID}`)).toEqual({ title: 'Team Handbook', id: ID })
  })

  test('keeps a name without an id whole', () => {
    expect(titleAndIdOf('Team Handbook')).toEqual({ title: 'Team Handbook' })
  })
})

describe('readHtmlBlocks', () => {
  test.each([
    ['h1', 'heading_1'],
    ['h2', 'heading_2'],
    ['h3', 'heading_3'],
    ['p', 'paragraph'],
    ['blockquote', 'quote'],
    ['aside', 'callout'],
    ['pre', 'code'],
  ] as const)('<%s> is the %s block', (tag, block) => {
    expect(readHtmlBlocks([element(tag, [text('Words')])], context)).toEqual([
      { kind: 'text', block, text: 'Words', mentions: [] },
    ])
  })

  test('a <br> is a line break inside the text', () => {
    expect(
      readHtmlBlocks([element('p', [text('one'), element('br'), text('two')])], context)
    ).toEqual([{ kind: 'text', block: 'paragraph', text: 'one\ntwo', mentions: [] }])
  })

  test('a wrapper element is read through', () => {
    expect(
      readHtmlBlocks([element('div', [element('section', [element('hr')])], 'indented')], context)
    ).toEqual([{ kind: 'leaf', block: 'divider' }])
  })

  test('a loose run of text is a paragraph; layout whitespace is nothing', () => {
    expect(readHtmlBlocks([text('\n  '), text('Loose')], context)).toEqual([
      { kind: 'text', block: 'paragraph', text: 'Loose', mentions: [] },
    ])
  })

  test('an element it does not know is named by its tag', () => {
    expect(readHtmlBlocks([element('marquee', [text('x')])], context)).toEqual([
      { kind: 'other', block: '<marquee>' },
    ])
  })
})

describe('readNotionExport', () => {
  test('prefers the HTML pages, and reads Markdown only when there is none', () => {
    const both = readNotionExport([entry('A.html', '<p>x</p>'), entry('A.md', 'x')])
    expect(both.ok && both.format).toBe('html')
    const markdown = readNotionExport([entry('A.md', '# A')])
    expect(markdown.ok && markdown.format).toBe('markdown')
  })

  test('takes a page’s title from its document, else from its file name', () => {
    const read = readNotionExport([
      entry(`Named ${ID}.html`, '<title>Titled</title><p>x</p>'),
      entry('Folder/Untitled.html', '<p>x</p>'),
    ])
    expect(read.ok && read.pages.map((page) => [page.title, page.id, page.folder])).toEqual([
      ['Untitled', undefined, 'Folder'],
      ['Titled', ID, ''],
    ])
  })

  test('reads the pages in path order, whatever order the archive lists them in', () => {
    const entries = [
      entry('Zeta.html', '<p>z</p>'),
      entry('Alpha/Beta.html', '<p>b</p>'),
      entry('Alpha.html', '<p>a</p>'),
      entry('Émile.html', '<p>e</p>'),
    ]
    const files = (read: ReturnType<typeof readNotionExport>) =>
      read.ok ? read.pages.map((page) => page.file) : []
    expect(files(readNotionExport(entries))).toEqual([
      'Alpha.html',
      'Alpha/Beta.html',
      'Zeta.html',
      'Émile.html',
    ])
    expect(files(readNotionExport(entries.toReversed()))).toEqual(files(readNotionExport(entries)))
  })

  test('marks a page that carries a properties table', () => {
    const read = readNotionExport([
      entry(
        'Row.html',
        '<header><table class="properties"></table></header><div class="page-body"></div>'
      ),
    ])
    expect(read.ok && read.pages[0]?.properties).toBe(true)
  })

  test('refuses an export holding no page', () => {
    expect(readNotionExport([entry('a.csv', 'x')]).ok).toBe(false)
  })
})
