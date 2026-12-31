/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { LinkLifecycleSchema } from './lifecycle'

const decode = Schema.decodeUnknownSync(LinkLifecycleSchema)

describe('LinkLifecycleSchema', () => {
  describe('Valid lifecycles', () => {
    test('should accept an empty block — every field is optional', () => {
      // GIVEN: by default a link is live forever and uncapped
      expect(decode({})).toEqual({})
    })

    test('should accept a closing bound alone', () => {
      expect(decode({ validUntil: '2026-08-31T23:59:59Z' })).toEqual({
        validUntil: '2026-08-31T23:59:59Z',
      })
    })

    test('should accept an opening bound alone', () => {
      expect(decode({ validFrom: '2026-06-01T00:00:00Z' })).toEqual({
        validFrom: '2026-06-01T00:00:00Z',
      })
    })

    test('should accept a correctly ordered window with a cap', () => {
      const lifecycle = {
        validFrom: '2026-06-01T00:00:00Z',
        validUntil: '2026-08-31T23:59:59Z',
        maxClicks: 5000,
        enabled: true,
      }
      expect(decode(lifecycle)).toEqual(lifecycle)
    })

    test('should accept expiredTo for a printed link that cannot be recalled', () => {
      // GIVEN: a flyer is already in the world, so a dead end is worse than a
      // "this campaign has ended" page
      expect(decode({ expiredTo: 'https://example.com/campaign-ended' })).toEqual({
        expiredTo: 'https://example.com/campaign-ended',
      })
    })
  })

  describe('Invalid lifecycles', () => {
    test('should reject an inverted window, which is never live', () => {
      // GIVEN: validFrom after validUntil describes a link that can never resolve
      expect(() =>
        decode({ validFrom: '2026-09-01T00:00:00Z', validUntil: '2026-08-01T00:00:00Z' })
      ).toThrow(/must be strictly before/)
    })

    test('should reject an equal window, which is never live either', () => {
      const at = '2026-08-01T00:00:00Z'
      expect(() => decode({ validFrom: at, validUntil: at })).toThrow(/must be strictly before/)
    })

    test.each(['not-a-date', '2026-13-45', ''])(
      'should reject the unparseable validFrom %p',
      (validFrom) => {
        expect(() => decode({ validFrom })).toThrow(/valid ISO 8601/)
      }
    )

    test('should reject an unparseable validUntil', () => {
      expect(() => decode({ validUntil: 'soon' })).toThrow(/valid ISO 8601/)
    })

    test.each([0, -5])('should reject the non-positive maxClicks %p', (maxClicks) => {
      // GIVEN: a cap of zero would mean "never resolves", which `enabled: false`
      // already says more clearly
      expect(() => decode({ maxClicks })).toThrow()
    })

    test('should reject a fractional maxClicks', () => {
      expect(() => decode({ maxClicks: 10.5 })).toThrow()
    })

    test('should reject an expiredTo that points back into the link namespace', () => {
      // GIVEN: the destination guard applies to the expired target too
      expect(() => decode({ expiredTo: '/l/other' })).toThrow(/points at another short link/)
    })
  })
})
