/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readNotionMarkdownBlocks } from './notion-pages-markdown'

const context = { folder: 'Handbook', pageFiles: new Set(['Handbook/Sub.md']) }
const read = (lines: readonly string[]) => readNotionMarkdownBlocks(lines.join('\n'), context)

describe('readNotionMarkdownBlocks', () => {
  test('takes the title from the first heading', () => {
    expect(read(['# Handbook', '', 'Body']).title).toBe('Handbook')
  })

  test('reads headings, quotes, dividers and paragraphs, a paragraph spanning lines', () => {
    expect(read(['## Two', '### Three', '> Said', '---', 'One', 'line']).blocks).toEqual([
      { kind: 'text', block: 'heading_2', text: 'Two', mentions: [] },
      { kind: 'text', block: 'heading_3', text: 'Three', mentions: [] },
      { kind: 'text', block: 'quote', text: 'Said', mentions: [] },
      { kind: 'leaf', block: 'divider' },
      { kind: 'text', block: 'paragraph', text: 'One\nline', mentions: [] },
    ])
  })

  test('drops emphasis marks and reads a link as its label', () => {
    expect(
      read(['**Bold** and *soft* and `code` and [a link](https://example.org)']).blocks
    ).toEqual([
      { kind: 'text', block: 'paragraph', text: 'Bold and soft and code and a link', mentions: [] },
    ])
  })

  test('keeps a fenced code block verbatim, markdown inside it unread', () => {
    expect(read(['```js', '# not a heading', '  indented', '```']).blocks).toEqual([
      { kind: 'text', block: 'code', text: '# not a heading\n  indented', mentions: [] },
    ])
  })

  test('reads an <aside> as a callout, on one line or several', () => {
    expect(
      read(['<aside>Short</aside>', '', '<aside>', 'Long', 'note', '</aside>']).blocks
    ).toEqual([
      { kind: 'text', block: 'callout', text: 'Short', mentions: [] },
      { kind: 'text', block: 'callout', text: 'Long\nnote', mentions: [] },
    ])
  })

  test('names a list once per run, never as paragraphs', () => {
    expect(read(['- a', '  - nested', '- b', '1. one', '- [ ] todo']).blocks).toEqual([
      { kind: 'other', block: 'bulleted_list_item' },
      { kind: 'other', block: 'numbered_list_item' },
      { kind: 'other', block: 'to_do' },
    ])
  })

  test('names tables and equations', () => {
    expect(read(['| a | b |', '| - | - |', '', '$$', 'x^2', '$$']).blocks).toEqual([
      { kind: 'other', block: 'table' },
      { kind: 'other', block: 'equation' },
    ])
  })

  test('a lone link to a page of the export is a sub-page; to a CSV, an inline database', () => {
    expect(read(['[Sub](Sub.md)', '', '[Tasks](Tasks%20x.csv)']).blocks).toEqual([
      { kind: 'child_page', label: 'Sub', target: 'Handbook/Sub.md' },
      { kind: 'child_database', title: 'Tasks', file: 'Handbook/Tasks x.csv' },
    ])
  })

  test('a link to a page inside running text is a mention', () => {
    expect(read(['See [Sub](Sub.md) first']).blocks).toEqual([
      { kind: 'text', block: 'paragraph', text: 'See Sub first', mentions: ['[Sub](Sub.md)'] },
    ])
  })

  test('reads an image, its file resolved from the page’s folder', () => {
    expect(read(['![Quay](quay%201.png)', '![](https://example.org/x.png)']).blocks).toEqual([
      { kind: 'image', src: 'Handbook/quay 1.png', alt: 'Quay', file: 'Handbook/quay 1.png' },
      { kind: 'image', src: 'https://example.org/x.png', alt: undefined, file: undefined },
    ])
  })

  test('ignores a byte-order mark and Windows line endings', () => {
    expect(readNotionMarkdownBlocks('\uFEFF# T\r\n\r\nBody\r\n', context).blocks).toHaveLength(2)
  })
})

describe('readNotionMarkdownBlocks, long pages', () => {
  // Each of these would be quadratic, past Bun's test timeout at this size, if
  // a block list or a paragraph were copied per line, or an emphasis or a link
  // pattern rescanned the rest of the line from every `*` or `[`.
  test('reads a hundred thousand paragraphs, each its own block', () => {
    expect(
      read(Array.from({ length: 100_000 }, () => ['Para', ''] as const).flat()).blocks
    ).toHaveLength(100_000)
  })

  test('reads a paragraph of a hundred thousand lines as one block', () => {
    const [block] = read(Array.from({ length: 100_000 }, () => 'word')).blocks
    expect(block?.kind === 'text' ? block.text.length : 0).toBe(100_000 * 5 - 1)
  })

  test('reads a line of unclosed emphasis marks and brackets as its text', () => {
    const stars = ' *a'.repeat(100_000)
    const brackets = '['.repeat(300_000)
    expect(read([stars]).blocks).toHaveLength(1)
    expect(read([brackets]).blocks).toEqual([
      { kind: 'text', block: 'paragraph', text: brackets, mentions: [] },
    ])
  })

  test('still drops the marks of a closed emphasis and reads a link as its label', () => {
    expect(read(['*one* and *two words* and [[a link](https://example.org)']).blocks).toEqual([
      { kind: 'text', block: 'paragraph', text: 'one and two words and [a link', mentions: [] },
    ])
  })
})
