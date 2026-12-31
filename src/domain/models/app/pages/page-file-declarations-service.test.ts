/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { heldPageFileWarning, pageFileDeclarations } from './page-file-declarations-service'

const html = (htmlSrc: string) => ({ type: 'customHTML', htmlSrc })

describe('pageFileDeclarations', () => {
  test('lists the four keys, a nested or templated htmlSrc included, each path once', () => {
    expect(
      pageFileDeclarations({
        pages: [
          { name: 'notes', markdown: { file: 'content/note.md' } },
          { name: 'about', source: { file: 'about.md' } },
          { name: 'docs', contentDir: { directory: 'docs' } },
          {
            name: 'visit',
            components: [{ type: 'flex', children: [html('hours.html'), html('hours.html')] }],
          },
        ],
        components: [{ name: 'badge', ...html('badge.html') } as { readonly name: string }],
      })
    ).toEqual([
      { reader: 'The page "notes"', key: 'markdown.file', path: 'content/note.md' },
      { reader: 'The page "about"', key: 'source.file', path: 'about.md' },
      { reader: 'The page "docs"', key: 'contentDir.directory', path: 'docs' },
      { reader: 'The page "visit"', key: 'htmlSrc', path: 'hours.html' },
      { reader: 'The component template "badge"', key: 'htmlSrc', path: 'badge.html' },
    ])
  })

  test('leaves out what no page reads, and a path filled when the page opens', () => {
    expect(
      pageFileDeclarations({
        pages: [
          { name: 'faq', markdown: { content: '# FAQ', file: 'faq.md' } },
          { name: 'booking', source: { file: 'booking.html' } },
          {
            name: 'widget',
            components: [{ type: 'customHTML', htmlSrc: 'widgets/$param.widget.html' }],
          },
        ],
      })
    ).toEqual([])
    expect(pageFileDeclarations({})).toEqual([])
  })
})

describe('heldPageFileWarning', () => {
  test('names the page, the path, the key and what holds it', () => {
    const warning = heldPageFileWarning(
      { reader: 'The page "notes"', key: 'markdown.file', path: 'content/.notes/a.md' },
      '.notes'
    )
    for (const words of ['The page "notes"', 'content/.notes/a.md', 'markdown.file', '.notes']) {
      expect(warning).toContain(words)
    }
    expect(warning).not.toContain('\n')
  })
})
