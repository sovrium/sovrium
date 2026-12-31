/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '..'
import { BadgeSchema, isBadgeEnabled } from './badge'

describe('BadgeSchema', () => {
  describe('Valid values - booleans', () => {
    test('should accept true (badge shown)', () => {
      // GIVEN: The explicit badge-shown value
      const badge = true

      // WHEN: The value is validated against the schema
      const result = Schema.decodeSync(BadgeSchema)(badge)

      // THEN: The value should be accepted
      expect(result).toBe(true)
    })

    test('should accept false (badge removed)', () => {
      // GIVEN: The badge-removed value
      const badge = false

      // WHEN: The value is validated against the schema
      const result = Schema.decodeSync(BadgeSchema)(badge)

      // THEN: The value should be accepted
      expect(result).toBe(false)
    })
  })

  describe('Valid values - object form', () => {
    test('should accept { placement: "footer" }', () => {
      // GIVEN: The footer placement
      const badge = { placement: 'footer' }

      // WHEN: The value is validated against the schema
      const result = Schema.decodeUnknownSync(BadgeSchema)(badge)

      // THEN: The placement is kept
      expect(result).toEqual({ placement: 'footer' })
    })

    test('should accept { placement: "floating" }', () => {
      // GIVEN: The explicit default placement
      const badge = { placement: 'floating' }

      // WHEN: The value is validated against the schema
      const result = Schema.decodeUnknownSync(BadgeSchema)(badge)

      // THEN: The placement is kept
      expect(result).toEqual({ placement: 'floating' })
    })

    test('should accept an empty object (shown, default placement)', () => {
      // GIVEN: The object form with no placement
      const badge = {}

      // WHEN: The value is validated against the schema
      const result = Schema.decodeSync(BadgeSchema)(badge)

      // THEN: The object is accepted and the badge counts as shown
      expect(result).toEqual({})
      expect(isBadgeEnabled(result)).toBe(true)
    })
  })

  describe('Invalid values - non-booleans', () => {
    test('should reject string values', () => {
      // GIVEN: A string instead of a boolean
      const badge = 'false'

      // WHEN/THEN: Validation should fail
      expect(() => Schema.decodeUnknownSync(BadgeSchema)(badge)).toThrow()
    })

    test('should reject numeric values', () => {
      // GIVEN: A number instead of a boolean
      const badge = 0

      // WHEN/THEN: Validation should fail
      expect(() => Schema.decodeUnknownSync(BadgeSchema)(badge)).toThrow()
    })

    test('should reject an unknown placement', () => {
      // GIVEN: A placement outside the two supported values
      const badge = { placement: 'sidebar' }

      // WHEN/THEN: Validation should fail
      expect(() => Schema.decodeUnknownSync(BadgeSchema)(badge)).toThrow()
    })

    test('should reject null', () => {
      // GIVEN: A null value
      const badge = null

      // WHEN/THEN: Validation should fail
      expect(() => Schema.decodeUnknownSync(BadgeSchema)(badge)).toThrow()
    })
  })

  describe('AppSchema integration - optional positive-polarity property', () => {
    test('should accept an app config without a badge property (default ON)', () => {
      // GIVEN: A minimal app config omitting `badge`
      const app = { name: 'my-app' }

      // WHEN: The config is validated against AppSchema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The config is valid and badge is undefined (renderer shows it: badge !== false)
      expect(result.badge).toBeUndefined()
    })

    test('should accept an app config with badge: false (removal)', () => {
      // GIVEN: An app config removing the badge
      const app = { name: 'my-app', badge: false }

      // WHEN: The config is validated against AppSchema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The config is valid with badge disabled
      expect(result.badge).toBe(false)
    })

    test('should accept an app config with badge: true (explicit ON)', () => {
      // GIVEN: An app config explicitly keeping the badge
      const app = { name: 'my-app', badge: true }

      // WHEN: The config is validated against AppSchema
      const result = Schema.decodeSync(AppSchema)(app)

      // THEN: The config is valid with badge enabled
      expect(result.badge).toBe(true)
    })
  })

  describe('isBadgeEnabled - positive-polarity predicate', () => {
    test('should show the badge when the property is omitted (undefined)', () => {
      // GIVEN: No badge property in the app config

      // WHEN: Visibility is resolved through the shared predicate
      const enabled = isBadgeEnabled(undefined)

      // THEN: The badge is shown by default (positive polarity)
      expect(enabled).toBe(true)
    })

    test('should show the badge for an explicit true', () => {
      // GIVEN: badge: true

      // WHEN: Visibility is resolved
      const enabled = isBadgeEnabled(true)

      // THEN: The badge is shown
      expect(enabled).toBe(true)
    })

    test('should hide the badge only for an explicit false', () => {
      // GIVEN: badge: false (the one-line free removal)

      // WHEN: Visibility is resolved
      const enabled = isBadgeEnabled(false)

      // THEN: The badge is hidden
      expect(enabled).toBe(false)
    })
  })
})
