/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isPathExcludedFromAnalytics } from './excluded-paths-service'

const languages = ['en', 'fr']

describe('isPathExcludedFromAnalytics', () => {
  test('a pattern naming a language excludes that language only', () => {
    expect(isPathExcludedFromAnalytics(['/en/diagnostic'], '/en/diagnostic', languages)).toBe(true)
    expect(isPathExcludedFromAnalytics(['/en/diagnostic'], '/fr/diagnostic', languages)).toBe(false)
  })

  test('a pattern naming no language excludes the page in every language', () => {
    expect(isPathExcludedFromAnalytics(['/diagnostic'], '/en/diagnostic', languages)).toBe(true)
    expect(isPathExcludedFromAnalytics(['/diagnostic'], '/fr/diagnostic', languages)).toBe(true)
    expect(isPathExcludedFromAnalytics(['/admin/*'], '/fr/admin/users', languages)).toBe(true)
    expect(isPathExcludedFromAnalytics(['/'], '/fr/', languages)).toBe(true)
  })

  test('only a supported language segment is removed', () => {
    expect(isPathExcludedFromAnalytics(['/diagnostic'], '/de/diagnostic', languages)).toBe(false)
    expect(isPathExcludedFromAnalytics(['/diagnostic'], '/en/diagnostic', [])).toBe(false)
  })

  test('a path no pattern names, or no pattern at all, is kept', () => {
    expect(isPathExcludedFromAnalytics(['/diagnostic'], '/fr/tarifs', languages)).toBe(false)
    expect(isPathExcludedFromAnalytics(undefined, '/admin', languages)).toBe(false)
    expect(isPathExcludedFromAnalytics([], '/admin', languages)).toBe(false)
  })
})
