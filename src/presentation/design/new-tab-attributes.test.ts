/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { describeNewTab, NEW_TAB_NOTICE_ID, newTabName } from './new-tab-attributes'

/** The island links that point at the page's announcement by a literal id. */
const ISLAND_LINKS = [
  'islands/ai-chat-island/attachment-chip.tsx',
  'islands/data-table/scalar-cell-renderers.tsx',
  'islands/overlays/menu-row-anchor.tsx',
  'islands/overlays/nav-menu-island.tsx',
  'islands/parts/attachment-links.tsx',
]

describe('new-tab attributes', () => {
  test('a link that opens a new tab is described by the announcement; any other is not', () => {
    expect(describeNewTab('_blank')).toEqual({ 'aria-describedby': NEW_TAB_NOTICE_ID })
    expect(describeNewTab('_self')).toEqual({})
    expect(describeNewTab(undefined)).toEqual({})
  })

  test('a known-word link is named by its words, then the announcement', () => {
    expect(newTabName('Our suppliers', '(opens in a new tab)')).toEqual({
      'aria-label': 'Our suppliers (opens in a new tab)',
    })
  })

  test.each(ISLAND_LINKS)('%s points at the id the page serves', (path) => {
    const source = readFileSync(join(import.meta.dir, '..', path), 'utf8')
    const literals = [...source.matchAll(/'(sovrium-[a-z-]*notice)'|"(sovrium-[a-z-]*notice)"/g)]
    expect(literals.length).toBeGreaterThan(0)
    literals.forEach((match) => expect(match[1] ?? match[2]).toBe(NEW_TAB_NOTICE_ID))
  })
})
