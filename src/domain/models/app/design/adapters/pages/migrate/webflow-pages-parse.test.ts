/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_HTML_DEPTH } from '@/domain/kernel/sanitize/html-element-tree'
import { readWebflowExport, type WebflowExportEntry } from './webflow-pages-parse'

const encoder = new TextEncoder()
const entry = (path: string, text: string): WebflowExportEntry => ({
  path,
  bytes: encoder.encode(text),
})

const PAGE = (title: string, body: string) =>
  `<!DOCTYPE html><html><head><title>${title}</title><link href="css/site.webflow.css" rel="stylesheet"></head><body>${body}</body></html>`

const read = (entries: readonly WebflowExportEntry[]) => {
  const result = readWebflowExport(entries)
  if (!result.ok) throw new Error(result.reason)
  return result
}

describe('readWebflowExport', () => {
  test('reads each .html file as a page, in export order, its title and its body', () => {
    const result = read([
      entry('index.html', PAGE('Harbour', '<h1>Harbour</h1>')),
      entry('about.html', PAGE('About', '<p>Since 1987</p>')),
      entry('js/webflow.js', '/* runtime */'),
    ])
    expect(result.pages.map((page) => [page.file, page.title])).toEqual([
      ['index.html', 'Harbour'],
      ['about.html', 'About'],
    ])
    expect(result.pages[0]?.body).toEqual([
      { kind: 'element', tag: 'h1', attributes: {}, children: [{ kind: 'text', text: 'Harbour' }] },
    ])
  })

  test('names a page by its file when it has no title, and reads a fragment with no body', () => {
    const result = read([entry('blog/post.html', '<p>Hello</p>')])
    expect(result.pages[0]).toMatchObject({ file: 'blog/post.html', title: 'post' })
    expect(result.pages[0]?.body).toHaveLength(1)
  })

  test('reads only the site stylesheet, never Webflow’s own two', () => {
    const result = read([
      entry('index.html', PAGE('Home', '')),
      entry('css/normalize.css', '.a{gap:1px}'),
      entry('css/webflow.css', '.w-container{max-width:940px}'),
      entry('css/harbour-studio.webflow.css', ':root{--colors--text:#000}.hero{padding:3rem}'),
    ])
    expect(result.stylesheet).toBe('css/harbour-studio.webflow.css')
    expect(result.rules.map((rule) => rule.classes)).toEqual([['hero']])
    expect(result.declaresVariables).toBe(true)
  })

  test('reads no rule and no Variables from an export without a site stylesheet', () => {
    const result = read([entry('index.html', PAGE('Home', ''))])
    expect(result).toMatchObject({ stylesheet: undefined, rules: [], declaresVariables: false })
  })

  test('never reads an .html file kept in an asset folder as a page', () => {
    expect(readWebflowExport([entry('images/preview.html', '<p>x</p>')])).toEqual({
      ok: false,
      reason: 'holds no Webflow page (no `.html` file)',
    })
  })

  test('refuses a page nested deeper than the inert tree reads', () => {
    const deep = '<div>'.repeat(MAX_HTML_DEPTH + 2)
    expect(readWebflowExport([entry('index.html', deep)])).toEqual({
      ok: false,
      reason: expect.stringContaining('nested deeper'),
    })
  })

  test('keeps a script empty: its text is never read', () => {
    const result = read([entry('index.html', PAGE('Home', '<script>alert(1)</script>'))])
    expect(result.pages[0]?.body).toEqual([
      { kind: 'element', tag: 'script', attributes: {}, children: [] },
    ])
  })
})
