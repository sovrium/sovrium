/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shouldInjectAnalytics } from './analytics-helpers'

const excluding = (...excludedPaths: string[]) => ({ excludedPaths })

describe('shouldInjectAnalytics', () => {
  test('follows the enabled flag when no path is excluded', () => {
    expect(shouldInjectAnalytics(undefined, '/')).toBe(false)
    expect(shouldInjectAnalytics(false, '/')).toBe(false)
    expect(shouldInjectAnalytics(true, '/')).toBe(true)
    expect(shouldInjectAnalytics({}, '/')).toBe(true)
  })

  test('a wildcard excludes everything beneath its prefix, as the collector does', () => {
    const analytics = excluding('/admin/*')
    expect(shouldInjectAnalytics(analytics, '/admin/users')).toBe(false)
    expect(shouldInjectAnalytics(analytics, '/admin/users/42')).toBe(false)
    expect(shouldInjectAnalytics(analytics, '/about')).toBe(true)
  })

  test('a dot in a pattern is a literal dot, not "any character"', () => {
    const analytics = excluding('/feed.xml')
    expect(shouldInjectAnalytics(analytics, '/feed.xml')).toBe(false)
    expect(shouldInjectAnalytics(analytics, '/feedXxml')).toBe(true)
  })

  test('a parenthesis in a pattern is a literal parenthesis, never regex syntax', () => {
    const analytics = excluding('/docs/(draft)/*')
    expect(shouldInjectAnalytics(analytics, '/docs/(draft)/intro')).toBe(false)
    expect(shouldInjectAnalytics(analytics, '/docs/draft/intro')).toBe(true)
    // An unbalanced one is matched literally too, never compiled as syntax.
    expect(shouldInjectAnalytics(excluding('/a(b'), '/a(b')).toBe(false)
  })
})
