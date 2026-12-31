/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderRefFile } from './import-ref-render'
import type { RefFile } from './import-ref-owners'

const yamlFile = (text: string): RefFile => ({
  path: '/site/part.yaml',
  text,
  format: 'yaml',
  tree: Bun.YAML.parse(text),
  spelledAs: './part.yaml',
})

const PAGE = [
  '# The landing page',
  'name: home',
  'path: /',
  'components:',
  '  - type: text # the title',
  '    content: The Corner Bakery',
  '  - $ref: ../fragments/hours.yaml',
  '',
].join('\n')

describe('renderRefFile', () => {
  test('edits a value on its own line, comments kept', () => {
    const file = yamlFile(PAGE)
    const next = {
      name: 'home',
      path: '/',
      components: [{ type: 'text', content: 'The Bakery' }, { $ref: '../fragments/hours.yaml' }],
    }
    expect(renderRefFile(file, next, false)).toBe(PAGE.replace('The Corner Bakery', 'The Bakery'))
  })

  test('re-renders only the reshaped key, keeping the include and the leading comment', () => {
    const file = yamlFile(PAGE)
    const next = { name: 'home', path: '/', components: [{ $ref: '../fragments/hours.yaml' }] }
    expect(renderRefFile(file, next, false)).toBe(
      [
        '# The landing page',
        'name: home',
        'path: /',
        'components:',
        '  - $ref: ../fragments/hours.yaml',
        '',
      ].join('\n')
    )
  })

  test('appends a new key to a language file', () => {
    const file = yamlFile('# English copy\nhome.tagline: Bread\n')
    expect(
      renderRefFile(file, { 'home.tagline': 'Bread', 'home.hours': 'Open: daily' }, false)
    ).toBe('# English copy\nhome.tagline: Bread\nhome.hours: "Open: daily"\n')
  })

  test('lays a JSON file out in its own indentation and key order', () => {
    const text = '{\n    "primary": "#8a4b2a",\n    "background": "#fffaf3"\n}\n'
    const file: RefFile = { ...yamlFile('a: 1\n'), format: 'json', text, tree: JSON.parse(text) }
    expect(renderRefFile(file, { primary: '#6f3a1f', background: '#fffaf3' }, false)).toBe(
      text.replace('#8a4b2a', '#6f3a1f')
    )
  })

  test('returns the text itself when nothing changes', () => {
    const file = yamlFile(PAGE)
    expect(renderRefFile(file, file.tree, false)).toBe(PAGE)
  })
})
