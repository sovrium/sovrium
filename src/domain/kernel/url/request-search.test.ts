/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { requestSearch } from './request-search'

/**
 * The verbatim query string every redirect-emitting route appends.
 *
 * The helper sits in `domain/kernel/url/` beside `request-base-url` and
 * `client-ip`, the two other pure readers of a structural request context.
 *
 * What is worth asserting is the BYTE-FOR-BYTE property, because the helper's
 * whole reason to exist is that the obvious implementation is plausible and
 * wrong. `c.req.query()` round-tripped through `URLSearchParams` returns a
 * string that looks correct for the cases anyone writes by hand and silently
 * reorders keys and rewrites `%20` to `+` for the cases that matter: campaign
 * attribution and signature-covered URLs. Every case below is one a re-serialised
 * implementation would fail while still returning something query-shaped, so the
 * suite fails rather than looking right.
 */

/** A request context built from a literal — the structural shape the helper reads. */
const ctx = (url: string) => ({ req: { url } })

describe('requestSearch', () => {
  describe('Given a URL with no query string', () => {
    test('When read Then return the empty string', () => {
      expect(requestSearch(ctx('https://example.com/pricing'))).toBe('')
    })

    test('When the path itself is bare Then return the empty string', () => {
      expect(requestSearch(ctx('https://example.com/'))).toBe('')
    })
  })

  describe('Given a URL with a query string', () => {
    test('When read Then return it including the leading question mark', () => {
      expect(requestSearch(ctx('https://example.com/docs?page=2'))).toBe('?page=2')
    })

    test('When the query is empty Then return the bare question mark', () => {
      // A trailing `?` is part of what the visitor sent; dropping it would make
      // the redirect target differ from the request for a caller comparing raw.
      expect(requestSearch(ctx('https://example.com/docs?'))).toBe('?')
    })
  })

  describe('Given a query string a re-serialising implementation would corrupt', () => {
    test('When keys are out of alphabetical order Then preserve the sent order', () => {
      // Campaign attribution: rebuilding from a parsed object reorders keys.
      expect(requestSearch(ctx('https://example.com/?utm_source=x&utm_campaign=y&a=1'))).toBe(
        '?utm_source=x&utm_campaign=y&a=1'
      )
    })

    test('When a space is percent-encoded Then keep %20 rather than +', () => {
      // `URLSearchParams` normalises `%20` to `+`, which breaks any signature
      // computed over the exact query string.
      expect(requestSearch(ctx('https://example.com/?q=hello%20world'))).toBe('?q=hello%20world')
    })

    test('When a key repeats Then keep every occurrence', () => {
      expect(requestSearch(ctx('https://example.com/?tag=a&tag=b'))).toBe('?tag=a&tag=b')
    })

    test('When a value is empty Then keep the bare key', () => {
      expect(requestSearch(ctx('https://example.com/?debug&v=1'))).toBe('?debug&v=1')
    })
  })

  describe('Given a URL carrying a fragment', () => {
    test('When read Then the query ends at the first #', () => {
      // A fragment is never part of the query: a redirect target's own fragment
      // must stay the only one in the address the query is appended to.
      expect(requestSearch(ctx('https://example.com/docs?page=2#section'))).toBe('?page=2')
      expect(requestSearch(ctx('https://example.com/?a=1#x?b=2'))).toBe('?a=1')
    })

    test('When the # comes before any ? Then there is no query', () => {
      expect(requestSearch(ctx('https://example.com/docs#top?page=2'))).toBe('')
    })
  })

  describe('Given a query value that itself contains a question mark', () => {
    test('When read Then slice at the first one only', () => {
      expect(requestSearch(ctx('https://example.com/?next=/a?b=c'))).toBe('?next=/a?b=c')
    })
  })
})
