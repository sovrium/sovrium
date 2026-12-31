/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import {
  LinkDestinationSchema,
  isAbsoluteLinkDestination,
  isServableLinkDestination,
} from './destination'

const decode = Schema.decodeUnknownSync(LinkDestinationSchema)

describe('LinkDestinationSchema', () => {
  describe('Valid destinations', () => {
    test.each([
      'https://example.com/pricing',
      'http://example.com',
      'https://example.com/a?utm_source=x&b=2',
      '/pricing',
      '/',
      '/deeply/nested/path',
    ])('should accept %s', (to) => {
      expect(decode(to)).toBe(to)
    })

    test('should accept an off-origin destination — that is the product', () => {
      // GIVEN: a link shortener is an open redirect BY DESIGN; pointing off-site
      // is the whole point. What makes it safe is the write authority (config in
      // git, or an admin-authenticated write), not a same-origin check.
      expect(decode('https://unrelated-partner.example/landing')).toBe(
        'https://unrelated-partner.example/landing'
      )
    })
  })

  describe('Invalid destinations', () => {
    test('should reject a protocol-relative target that silently leaves the origin', () => {
      // GIVEN: `//evil.example.com` reads as a local path but a browser resolves
      // it as an absolute cross-origin URL
      expect(() => decode('//evil.example.com')).toThrow(/protocol-relative/)
    })

    test.each(['javascript:alert(1)', 'data:text/html,<script>', 'ftp://example.com'])(
      'should reject the non-http(s) scheme %p',
      (to) => {
        expect(() => decode(to)).toThrow()
      }
    )

    test('should reject a relative path with no leading slash', () => {
      expect(() => decode('pricing')).toThrow()
    })

    test('should reject a destination containing whitespace', () => {
      expect(() => decode('/a path')).toThrow()
    })

    test.each(['/l/other', '/l'])(
      'should reject %p because chaining links burns a click on the intermediate slug',
      (to) => {
        // GIVEN: a destination pointing back into the link namespace. Each hop is
        // browser-visible, records a click against the intermediate slug, and can
        // be arranged into a ring.
        expect(() => decode(to)).toThrow(/points at another short link/)
      }
    )

    test('should still accept a path that merely STARTS with the letter l', () => {
      // GIVEN: `/login` is not inside `/l/` — the guard must key on the segment
      // boundary, not on a bare prefix match
      expect(decode('/login')).toBe('/login')
    })
  })

  describe('isAbsoluteLinkDestination', () => {
    test.each([
      ['https://example.com', true],
      ['http://example.com', true],
      ['/pricing', false],
      ['/', false],
    ] as const)('should report %s as absolute=%p', (to, expected) => {
      expect(isAbsoluteLinkDestination(to)).toBe(expected)
    })
  })
})

const accepts = (to: string) => Schema.decodeResult(LinkDestinationSchema)(to)._tag

describe('a destination with a fragment', () => {
  test('a path or an absolute destination may end in a fragment; whitespace stays refused', () => {
    expect(accepts('/pricing#plans')).toBe('Success')
    expect(accepts('https://docs.example.com/guide#install')).toBe('Success')
    expect(accepts('/\tpricing#plans')).toBe('Failure')
    expect(accepts('//evil.example/#x')).toBe('Failure')
  })
})

describe('isServableLinkDestination', () => {
  test('follows an absolute URL and a path staying on this site, never one leaving it', () => {
    expect(isServableLinkDestination('https://example.com/p')).toBe(true)
    expect(isServableLinkDestination('/pricing#plans')).toBe(true)
    expect(isServableLinkDestination('/\\evil.example/pricing')).toBe(false)
  })
})
