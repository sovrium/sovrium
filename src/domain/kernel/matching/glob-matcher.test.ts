/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { matchGlobPattern, matchesAnyGlobPattern, matchesGlob } from './glob-matcher'

describe('matchGlobPattern', () => {
  test('exact match', () => {
    expect(matchGlobPattern('/admin', '/admin')).toBe(true)
    expect(matchGlobPattern('/admin', '/admin/dashboard')).toBe(false)
    expect(matchGlobPattern('/admin', '/other')).toBe(false)
  })

  test('wildcard suffix', () => {
    expect(matchGlobPattern('/admin/*', '/admin/dashboard')).toBe(true)
    expect(matchGlobPattern('/admin/*', '/admin/users/123')).toBe(true)
    expect(matchGlobPattern('/admin/*', '/admin/')).toBe(true)
    expect(matchGlobPattern('/admin/*', '/admin')).toBe(false)
    expect(matchGlobPattern('/admin/*', '/other/dashboard')).toBe(false)
  })

  test('wildcard prefix', () => {
    expect(matchGlobPattern('*/api', '/v1/api')).toBe(true)
    expect(matchGlobPattern('*/api', '/public/api')).toBe(true)
    expect(matchGlobPattern('*/api', '/api')).toBe(true)
    expect(matchGlobPattern('*/api', '/api/users')).toBe(false)
  })

  test('wildcard in middle', () => {
    expect(matchGlobPattern('/admin/*/users', '/admin/123/users')).toBe(true)
    expect(matchGlobPattern('/admin/*/users', '/admin/abc/users')).toBe(true)
    expect(matchGlobPattern('/admin/*/users', '/admin/users')).toBe(false)
  })

  test('multiple wildcards', () => {
    expect(matchGlobPattern('/api/*/v*', '/api/users/v1')).toBe(true)
    expect(matchGlobPattern('/api/*/v*', '/api/posts/v2')).toBe(true)
    expect(matchGlobPattern('/api/*/v*', '/api/users/other')).toBe(false)
  })

  test('special regex characters are escaped', () => {
    expect(matchGlobPattern('/api/users.json', '/api/users.json')).toBe(true)
    expect(matchGlobPattern('/api/users.json', '/api/usersxjson')).toBe(false)
    expect(matchGlobPattern('/api/[users]', '/api/[users]')).toBe(true)
  })
})

describe('matchesAnyGlobPattern', () => {
  test('returns false for empty patterns array', () => {
    expect(matchesAnyGlobPattern([], '/admin/dashboard')).toBe(false)
  })

  test('returns false for undefined patterns', () => {
    expect(matchesAnyGlobPattern(undefined, '/admin/dashboard')).toBe(false)
  })

  test('returns true if any pattern matches', () => {
    const patterns = ['/api/*', '/admin/*', '/internal/*']
    expect(matchesAnyGlobPattern(patterns, '/admin/dashboard')).toBe(true)
    expect(matchesAnyGlobPattern(patterns, '/api/users')).toBe(true)
    expect(matchesAnyGlobPattern(patterns, '/internal/tools')).toBe(true)
  })

  test('returns false if no pattern matches', () => {
    const patterns = ['/api/*', '/admin/*']
    expect(matchesAnyGlobPattern(patterns, '/public/page')).toBe(false)
  })

  test('works with single pattern', () => {
    expect(matchesAnyGlobPattern(['/admin/*'], '/admin/dashboard')).toBe(true)
    expect(matchesAnyGlobPattern(['/admin/*'], '/other/page')).toBe(false)
  })
})

describe('matchesGlob', () => {
  test('a question mark is itself unless the option makes it any one character', () => {
    expect(matchesGlob('report-??.csv', 'report-??.csv')).toBe(true)
    expect(matchesGlob('report-??.csv', 'report-07.csv')).toBe(false)
    expect(
      matchesGlob('report-??.csv', 'report-07.csv', { questionMarkIsAnyCharacter: true })
    ).toBe(true)
    expect(matchesGlob('report-??.csv', 'report-7.csv', { questionMarkIsAnyCharacter: true })).toBe(
      false
    )
  })

  test('the first piece holds at the start, the last at the end, the middle ones in order', () => {
    expect(matchesGlob('a*b*c', 'axxbyyc')).toBe(true)
    expect(matchesGlob('a*b*c', 'axxcyyb')).toBe(false)
    expect(matchesGlob('*ab*ab*', 'xabyab')).toBe(true)
    expect(matchesGlob('a*a', 'a')).toBe(false)
    expect(matchesGlob('*', '')).toBe(true)
  })
})

/** The matcher's own source, read to check what it compiles. */
const source = (): Promise<string> => Bun.file(`${import.meta.dir}/glob-matcher.ts`).text()

describe('one glob matcher, in time proportional to the path', () => {
  test('a question mark is itself, and a double star is a single star', () => {
    expect(matchGlobPattern('/help?', '/help?')).toBe(true)
    expect(matchGlobPattern('/help?', '/helps')).toBe(false)
    expect(matchGlobPattern('/docs/**', '/docs/guides/start')).toBe(true)
    expect(matchGlobPattern('/docs/**/end', '/docs/a/b/end')).toBe(true)
  })

  test('compiles no pattern on the JavaScript engine', async () => {
    expect(await source()).not.toContain('new RegExp(')
  })

  test('answers a several-star glob over a 2,041-character path as the matcher reads it', async () => {
    // Checked first so a backtracking implementation never receives the long path.
    expect(await source()).not.toContain('new RegExp(')
    const path = `/${'a'.repeat(2040)}`
    expect(matchGlobPattern('/*a*a*a*a*b', path)).toBe(false)
    expect(matchGlobPattern('/*a*a*a*a*', path)).toBe(true)
  })
})
