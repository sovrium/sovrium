/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { parseEcoPageCacheMaxMb, DEFAULT_ECO_PAGE_CACHE_MAX_MB } from './eco-page-cache-max-mb'

describe('parseEcoPageCacheMaxMb', () => {
  test('default is 64 MB when unset or empty', () => {
    expect(DEFAULT_ECO_PAGE_CACHE_MAX_MB).toBe(64)
    expect(parseEcoPageCacheMaxMb({})).toBe(64)
    expect(parseEcoPageCacheMaxMb({ ECO_PAGE_CACHE_MAX_MB: '' })).toBe(64)
    expect(parseEcoPageCacheMaxMb({ ECO_PAGE_CACHE_MAX_MB: '   ' })).toBe(64)
  })

  test('parses a positive integer verbatim', () => {
    expect(parseEcoPageCacheMaxMb({ ECO_PAGE_CACHE_MAX_MB: '1' })).toBe(1)
    expect(parseEcoPageCacheMaxMb({ ECO_PAGE_CACHE_MAX_MB: '256' })).toBe(256)
    expect(parseEcoPageCacheMaxMb({ ECO_PAGE_CACHE_MAX_MB: ' 128 ' })).toBe(128)
  })

  // Falling back to 64 would keep the cache bounded, but at the cost of running
  // a budget the operator never chose. The prefix read is the trap: `512MB`
  // would resolve to 512 only by luck of notation, and `5 12` to 5 on a host
  // provisioned for far more.
  test('throws on a malformed budget instead of running one nobody chose', () => {
    expect(() => parseEcoPageCacheMaxMb({ ECO_PAGE_CACHE_MAX_MB: 'lots' })).toThrow(
      /Invalid ECO_PAGE_CACHE_MAX_MB: expected a whole number, got "lots"/
    )
    // A unit suffix is the most plausible mistake, and a bare parseInt would
    // accept its numeric prefix silently.
    expect(() => parseEcoPageCacheMaxMb({ ECO_PAGE_CACHE_MAX_MB: '512MB' })).toThrow(
      /ECO_PAGE_CACHE_MAX_MB/
    )
  })

  test('zero and negative budgets throw — a cache with no room is not a setting', () => {
    expect(() => parseEcoPageCacheMaxMb({ ECO_PAGE_CACHE_MAX_MB: '0' })).toThrow(
      /expected an integer >= 1/
    )
    expect(() => parseEcoPageCacheMaxMb({ ECO_PAGE_CACHE_MAX_MB: '-8' })).toThrow(
      /expected an integer >= 1/
    )
  })
})
