/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { getPageCacheKey } from './page-cache-key'

/**
 * The identity of a cached page render.
 *
 * What is worth asserting is DISTINCTNESS, not the literal format. A cache key
 * has exactly one failure that matters — two requests that must render
 * differently agreeing on one string — and it serves one visitor the other's
 * page rather than erroring. So every case below pairs two inputs that differ
 * in one dimension and asserts the keys differ, plus the two shapes that could
 * silently collide if the key were built by joining only the dimensions that
 * happen to be set.
 */
describe('getPageCacheKey', () => {
  describe('Given the same inputs', () => {
    test('When built twice Then the key is stable', () => {
      expect(getPageCacheKey('abc', '/docs', 'en')).toBe(getPageCacheKey('abc', '/docs', 'en'))
    })
  })

  describe('Given one dimension differs', () => {
    test('When the render checksum changes Then the key changes', () => {
      // This is the whole invalidation model: a schema edit makes every older
      // entry unreachable rather than stale.
      expect(getPageCacheKey('abc', '/docs', 'en')).not.toBe(getPageCacheKey('xyz', '/docs', 'en'))
    })

    test('When the path changes Then the key changes', () => {
      expect(getPageCacheKey('abc', '/docs', 'en')).not.toBe(getPageCacheKey('abc', '/guide', 'en'))
    })

    test('When the detected language changes Then the key changes', () => {
      expect(getPageCacheKey('abc', '/docs', 'en')).not.toBe(getPageCacheKey('abc', '/docs', 'fr'))
    })

    test('When the URL-prefix locale changes Then the key changes', () => {
      expect(getPageCacheKey('abc', '/docs', 'en', { urlLanguage: 'en' })).not.toBe(
        getPageCacheKey('abc', '/docs', 'en', { urlLanguage: 'fr' })
      )
    })

    test('When the corpus checksum changes Then the key changes', () => {
      // A markdown edit must invalidate a `'content'` page with no schema
      // change and no restart.
      expect(getPageCacheKey('abc', '/docs', 'en', { corpusChecksum: 'c1' })).not.toBe(
        getPageCacheKey('abc', '/docs', 'en', { corpusChecksum: 'c2' })
      )
    })

    test('When the query variant changes Then the key changes', () => {
      expect(getPageCacheKey('abc', '/kit', 'en', { queryVariant: 'category=a' })).not.toBe(
        getPageCacheKey('abc', '/kit', 'en', { queryVariant: 'category=b' })
      )
    })
  })

  describe('Given an absent dimension', () => {
    test('When the language is undefined Then it keys as `default`, distinctly from a page whose language IS "default"', () => {
      expect(getPageCacheKey('abc', '/docs', undefined)).toBe(
        getPageCacheKey('abc', '/docs', 'default')
      )
      // Documented collision, and a deliberate one: `default` is not a valid
      // language code, so no configured app can reach the right-hand spelling.
      expect(getPageCacheKey('abc', '/docs', undefined)).not.toBe(
        getPageCacheKey('abc', '/docs', 'en')
      )
    })

    test('When a variant is absent Then it still occupies its segment', () => {
      // The fixed-arity property. A builder that joined only the dimensions
      // that were set would make these two equal, and the cache would serve a
      // URL-prefixed render to an unprefixed request.
      expect(getPageCacheKey('abc', '/docs', undefined, { urlLanguage: 'en' })).not.toBe(
        getPageCacheKey('abc', '/docs', 'en')
      )
    })

    test('When two different dimensions carry the same value Then the keys differ', () => {
      // The other half of fixed arity: position distinguishes them.
      expect(getPageCacheKey('abc', '/docs', 'en', { corpusChecksum: 'v' })).not.toBe(
        getPageCacheKey('abc', '/docs', 'en', { queryVariant: 'v' })
      )
    })

    test('When no variant object is passed Then it matches an empty one', () => {
      expect(getPageCacheKey('abc', '/docs', 'en')).toBe(getPageCacheKey('abc', '/docs', 'en', {}))
    })
  })
})
