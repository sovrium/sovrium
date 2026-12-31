/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { matchesContentDirFilter } from './content-dir-filter'

describe('matchesContentDirFilter', () => {
  test('returns true when the filter is undefined', () => {
    expect(matchesContentDirFilter(undefined, {})).toBe(true)
    expect(matchesContentDirFilter(undefined, { title: 'Anything' })).toBe(true)
  })

  test('boolean false excludes frontmatter where the field stringifies to "true"', () => {
    expect(matchesContentDirFilter({ draft: false }, { draft: 'true' })).toBe(false)
    expect(matchesContentDirFilter({ draft: false }, { draft: 'false' })).toBe(true)
    expect(matchesContentDirFilter({ draft: false }, {})).toBe(true)
  })

  test('boolean true includes only frontmatter where the field stringifies to "true"', () => {
    expect(matchesContentDirFilter({ published: true }, { published: 'true' })).toBe(true)
    expect(matchesContentDirFilter({ published: true }, { published: 'false' })).toBe(false)
    expect(matchesContentDirFilter({ published: true }, {})).toBe(false)
  })

  test('non-boolean filter values fall back to string equality', () => {
    expect(matchesContentDirFilter({ category: 'guide' }, { category: 'guide' })).toBe(true)
    expect(matchesContentDirFilter({ category: 'guide' }, { category: 'tutorial' })).toBe(false)
    expect(matchesContentDirFilter({ category: 'guide' }, {})).toBe(false)
  })

  test('all filter keys must match (AND semantics)', () => {
    const filter = { draft: false, category: 'guide' } as const
    expect(matchesContentDirFilter(filter, { draft: 'false', category: 'guide' })).toBe(true)
    expect(matchesContentDirFilter(filter, { draft: 'true', category: 'guide' })).toBe(false)
    expect(matchesContentDirFilter(filter, { draft: 'false', category: 'other' })).toBe(false)
  })
})
