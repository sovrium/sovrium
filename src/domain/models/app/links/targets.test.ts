/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { LinkTargetSchema } from './targets'

const decode = Schema.decodeUnknownSync(LinkTargetSchema)

describe('LinkTargetSchema', () => {
  describe('Valid targets', () => {
    test('should accept a bare destination with no weight', () => {
      // GIVEN: the common case — one candidate, no rotation
      const target = { to: 'https://example.com/a' }
      // WHEN: validated
      const result = decode(target)
      // THEN: no default weight is materialized into the config. The default
      // lives in the resolver, so `AppEncoded` stays identical to what was written.
      expect(result).toEqual({ to: 'https://example.com/a' })
      expect(result.weight).toBeUndefined()
    })

    test('should accept an explicit weight', () => {
      expect(decode({ to: '/a', weight: 3 })).toEqual({ to: '/a', weight: 3 })
    })
  })

  describe('when — targeting predicates', () => {
    test('should accept a device-and-os predicate, which is the deep-link case', () => {
      expect(decode({ to: '/a', when: { device: ['mobile'], os: ['ios'] } })).toEqual({
        to: '/a',
        when: { device: ['mobile'], os: ['ios'] },
      })
    })

    test.each(['country', 'os', 'language'])('should accept a %s predicate alone', (key) => {
      expect(decode({ to: '/a', when: { [key]: ['x'] } })).toBeDefined()
    })

    test('should reject an EMPTY when, which matches nobody more narrowly than omitting it', () => {
      expect(() => decode({ to: '/a', when: {} })).toThrow()
    })

    test.each(['country', 'device', 'os', 'language'])('should reject an empty %s list', (key) => {
      // GIVEN: an empty list is a predicate nothing can satisfy, so the target
      // would be declared and unreachable — the state validation exists to stop
      expect(() => decode({ to: '/a', when: { [key]: [] } })).toThrow()
    })

    test('should reject a device class the user-agent parser never reports', () => {
      // GIVEN: `watch` would silently match nobody, forever
      expect(() => decode({ to: '/a', when: { device: ['watch'] } })).toThrow()
    })
  })

  describe('Invalid targets', () => {
    test('should reject a target with no destination', () => {
      expect(() => decode({ weight: 1 })).toThrow()
    })

    test.each([0, -1])('should reject the non-positive weight %p', (weight) => {
      // GIVEN: a weight of zero or below. Zero would silently remove the target
      // from the rotation while still appearing to declare it.
      expect(() => decode({ to: '/a', weight })).toThrow()
    })

    test('should reject a fractional weight', () => {
      expect(() => decode({ to: '/a', weight: 1.5 })).toThrow()
    })
  })
})
