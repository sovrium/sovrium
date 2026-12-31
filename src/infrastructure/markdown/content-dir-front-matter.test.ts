/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { accessOverlay, lastmodOverlay } from './content-dir-front-matter'

describe('lastmodOverlay', () => {
  test('reads updated, else lastmod, else dateModified from the front matter', () => {
    expect(lastmodOverlay({ title: 'A', updated: '2026-03-14', lastmod: '2020-01-01' })).toEqual({
      lastmod: '2026-03-14',
    })
    expect(
      lastmodOverlay({ title: 'B', lastmod: '2025-12-02', dateModified: '2020-01-01' })
    ).toEqual({ lastmod: '2025-12-02' })
    expect(lastmodOverlay({ title: 'C', dateModified: '2025-10-01' })).toEqual({
      lastmod: '2025-10-01',
    })
  })

  test('skips an empty key and is absent when no date is declared', () => {
    expect(lastmodOverlay({ updated: '', lastmod: '2025-12-02' })).toEqual({
      lastmod: '2025-12-02',
    })
    expect(lastmodOverlay({ title: 'D' })).toEqual({})
  })
})

describe('accessOverlay', () => {
  test('carries the declared access and is absent when none is declared', () => {
    expect(accessOverlay({ access: 'authenticated' })).toEqual({ access: 'authenticated' })
    expect(accessOverlay({ access: '[admin, member]' })).toEqual({ access: ['admin', 'member'] })
    expect(accessOverlay({ title: 'Open' })).toEqual({})
  })
})
