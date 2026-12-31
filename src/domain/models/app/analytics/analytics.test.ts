/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { BuiltInAnalyticsSchema } from '.'

describe('BuiltInAnalyticsSchema', () => {
  describe('valid configurations', () => {
    test('should accept true (enable with all defaults)', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)(true)
      expect(result).toBe(true)
    })

    test('should accept false (explicitly disabled)', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)(false)
      expect(result).toBe(false)
    })

    test('should accept empty object (enable with all defaults)', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)({})
      expect(result).toEqual({})
    })

    test('should accept valid retentionDays within range', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)({ retentionDays: 90 })
      expect(result).toEqual({ retentionDays: 90 })
    })

    test('should accept minimum retentionDays (1)', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)({ retentionDays: 1 })
      expect(result).toEqual({ retentionDays: 1 })
    })

    test('should accept maximum retentionDays (730)', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)({ retentionDays: 730 })
      expect(result).toEqual({ retentionDays: 730 })
    })

    test('should accept excludedPaths array', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)({
        excludedPaths: ['/admin/*', '/api/**'],
      })
      expect(result).toEqual({ excludedPaths: ['/admin/*', '/api/**'] })
    })

    test('should accept empty excludedPaths array', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)({ excludedPaths: [] })
      expect(result).toEqual({ excludedPaths: [] })
    })

    test.each(['audience-only', 'full'] as const)('should accept profile %s', (profile) => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)({ profile })
      expect(result).toEqual({ profile })
    })

    test('should leave profile absent when omitted, so the consumer applies the audience-only default', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)({ retentionDays: 14 })
      expect(result).not.toHaveProperty('profile')
    })

    test('should accept full configuration with all fields', () => {
      const result = Schema.decodeSync(BuiltInAnalyticsSchema)({
        retentionDays: 90,
        excludedPaths: ['/admin/*'],
        profile: 'full',
      })
      expect(result).toEqual({
        retentionDays: 90,
        excludedPaths: ['/admin/*'],
        profile: 'full',
      })
    })
  })

  describe('invalid configurations', () => {
    test('should reject retentionDays below minimum (0)', () => {
      expect(() => Schema.decodeSync(BuiltInAnalyticsSchema)({ retentionDays: 0 })).toThrow()
    })

    test('should reject retentionDays above maximum (731)', () => {
      expect(() => Schema.decodeSync(BuiltInAnalyticsSchema)({ retentionDays: 731 })).toThrow()
    })

    test('should reject non-integer retentionDays', () => {
      expect(() => Schema.decodeSync(BuiltInAnalyticsSchema)({ retentionDays: 90.5 })).toThrow()
    })

    test('should reject non-array excludedPaths', () => {
      expect(() =>
        Schema.decodeUnknownSync(BuiltInAnalyticsSchema)({ excludedPaths: '/admin/*' })
      ).toThrow()
    })

    test.each([
      { respectDoNotTrack: false },
      { respectGlobalPrivacyControl: false },
      { sessionTimeout: 15 },
    ])('should refuse the removed key in %p', (removed) => {
      expect(() =>
        Schema.decodeUnknownSync(BuiltInAnalyticsSchema)(removed, { onExcessProperty: 'error' })
      ).toThrow()
    })

    test.each(['minimal', 'consent-exempt', 'Full', '', true])(
      'should reject a profile outside audience-only and full (%p)',
      (profile) => {
        expect(() => Schema.decodeUnknownSync(BuiltInAnalyticsSchema)({ profile })).toThrow()
      }
    )

    test('should reject non-boolean for boolean shorthand', () => {
      expect(() => Schema.decodeUnknownSync(BuiltInAnalyticsSchema)('yes')).toThrow()
    })
  })
})
