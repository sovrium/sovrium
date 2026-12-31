/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { cleanText, linkedPageOf, resolveExportPath } from './notion-export-blocks'

describe('resolveExportPath', () => {
  test('resolves a percent-encoded reference from a page’s folder', () => {
    expect(resolveExportPath('Handbook 1', 'Sub%20page.html')).toBe('Handbook 1/Sub page.html')
  })

  test('climbs a folder with `..`, and drops `.`, a fragment and a query', () => {
    expect(resolveExportPath('a/b', '../c/./d.html#top?x=1')).toBe('a/c/d.html')
  })

  test.each([
    ['', '../outside.html'],
    ['a', '../../outside.html'],
    ['a', '/etc/passwd'],
    ['a', 'https://example.org/page.html'],
    ['a', 'mailto:office@example.org'],
    ['a', '#anchor'],
    ['a', ''],
  ])('from %p, %p names no file of the export', (folder, href) => {
    expect(resolveExportPath(folder, href)).toBeUndefined()
  })

  test('keeps a malformed escape as written', () => {
    expect(resolveExportPath('', '100%.html')).toBe('100%.html')
  })
})

describe('linkedPageOf', () => {
  const context = { folder: 'a', pageFiles: new Set(['a/b.html']) }

  test('names a page of the export', () => {
    expect(linkedPageOf('b.html', context)).toBe('a/b.html')
  })

  test('names nothing for a file that is not a page', () => {
    expect(linkedPageOf('c.png', context)).toBeUndefined()
  })
})

describe('cleanText', () => {
  test('collapses a source file’s layout whitespace and keeps line breaks', () => {
    expect(cleanText('  one \t two \n   three  ')).toBe('one two\nthree')
  })
})
