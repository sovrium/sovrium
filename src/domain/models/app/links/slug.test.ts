/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { LinkSlugSchema, RESERVED_LINK_SLUGS } from './slug'

const decode = Schema.decodeUnknownSync(LinkSlugSchema)

describe('LinkSlugSchema', () => {
  describe('Valid slugs', () => {
    test.each(['spring-promo', 'deck', 'q3_report', 'a', 'a1b2c3', 'a-b_c-d'])(
      'should accept %s',
      (slug) => {
        // GIVEN: a slug within the documented charset
        // WHEN: validated against the schema
        // THEN: it round-trips unchanged
        expect(decode(slug)).toBe(slug)
      }
    )

    test('should accept a slug of exactly 64 characters', () => {
      // GIVEN: the upper bound — long enough for a readable campaign name,
      // short enough to still fit on a business card
      const slug = 'a'.repeat(64)
      // WHEN / THEN: accepted at the boundary
      expect(decode(slug)).toBe(slug)
    })
  })

  describe('Invalid slugs', () => {
    test('should reject an uppercase slug so each link has ONE canonical address', () => {
      // GIVEN: a slug carrying uppercase, which would make /l/Spring and
      // /l/spring two different analytics join keys
      // WHEN / THEN: rejected at decode time rather than resolved case-sensitively
      expect(() => decode('Spring')).toThrow(/lowercase alphanumeric/)
    })

    test('should reject a slug containing a dot, which the .svg suffix split relies on', () => {
      // GIVEN: a dotted slug. The `/l/:token` handler discriminates the QR route
      // by `token.endsWith('.svg')`, which is only exact because no slug may
      // contain a dot — so this rejection is load-bearing, not cosmetic.
      expect(() => decode('deck.svg')).toThrow(/must not contain/)
    })

    test('should reject a slug containing a slash, which would not be one path segment', () => {
      expect(() => decode('a/b')).toThrow(/lowercase alphanumeric/)
    })

    test.each(['-lead', 'trail-', 'double--sep', '_lead', 'has space'])(
      'should reject the malformed slug %p',
      (slug) => {
        // GIVEN: a leading, trailing, doubled separator or whitespace
        // WHEN / THEN: rejected — separators must join alphanumeric runs
        expect(() => decode(slug)).toThrow()
      }
    )

    test('should reject an empty slug', () => {
      expect(() => decode('')).toThrow()
    })

    test('should reject a slug of 65 characters', () => {
      expect(() => decode('a'.repeat(65))).toThrow()
    })

    test.each([...RESERVED_LINK_SLUGS])(
      "should reject the reserved slug '%s' that its own console endpoint would shadow",
      (slug) => {
        // GIVEN: a slug the admin API already claims (/api/admin/links/overview
        // registers before /api/admin/links/:slug)
        // WHEN / THEN: rejected at decode time, because such a link would resolve
        // publicly while being invisible to the operator who owns it
        expect(() => decode(slug)).toThrow(/is reserved/)
      }
    )
  })
})
