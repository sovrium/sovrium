/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageRssSchema } from './rss'

const decode = Schema.decodeUnknownSync(PageRssSchema)

describe('PageRssSchema', () => {
  test('accepts the boolean form', () => {
    expect(decode(true)).toBe(true)
    expect(decode(false)).toBe(false)
  })

  test('accepts a feed served at an address of its own', () => {
    // GIVEN: a second feed, for a journal, beside the app's /feed.xml
    const rss = { path: '/journal/feed.xml', title: 'Journal', limit: 10 }

    // THEN: the address is kept as written
    expect(decode(rss)).toEqual(rss)
  })

  test('accepts a single-segment feed address', () => {
    expect(decode({ path: '/journal.xml' })).toEqual({ path: '/journal.xml' })
  })

  test.each([
    ['a relative address', 'journal/feed.xml'],
    ['a route parameter', '/journal/:slug/feed.xml'],
    ['a wildcard', '/journal/*'],
    ['a query string', '/feed.xml?lang=en'],
    ['a trailing slash', '/journal/'],
    ['the root address', '/'],
    ['an empty address', ''],
  ])('rejects %s', (_case, path) => {
    expect(() => decode({ path })).toThrow()
  })

  test('still rejects a non-positive limit', () => {
    expect(() => decode({ limit: 0 })).toThrow()
  })
})
