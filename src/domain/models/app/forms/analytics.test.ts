/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormAnalyticsSchema } from './analytics'

describe('FormAnalyticsSchema', () => {
  test('accepts an empty struct (defaults apply at the runtime layer)', () => {
    const decoded = Schema.decodeSync(FormAnalyticsSchema)({})
    expect(decoded.enabled).toBeUndefined()
  })

  test('accepts enabled: true', () => {
    const decoded = Schema.decodeSync(FormAnalyticsSchema)({ enabled: true })
    expect(decoded.enabled).toBe(true)
  })

  test('accepts enabled: false (the opt-out path)', () => {
    const decoded = Schema.decodeSync(FormAnalyticsSchema)({ enabled: false })
    expect(decoded.enabled).toBe(false)
  })

  test('rejects non-boolean enabled values', () => {
    expect(() => Schema.decodeUnknownSync(FormAnalyticsSchema)({ enabled: 'yes' })).toThrow()
  })
})

describe('FormAnalyticsSchema trackers', () => {
  const decode = Schema.decodeUnknownSync(FormAnalyticsSchema)

  test('accepts one tracker per provider, each behind a consent purpose', () => {
    const analytics = decode({
      trackers: [
        { provider: 'google-analytics', id: 'G-XXXXXXXXXX', consent: 'marketing' },
        { provider: 'meta-pixel', id: '000000000000000', consent: 'marketing' },
        {
          provider: 'google-ads',
          id: 'AW-0000000000',
          conversionLabel: 'abcDEF123',
          consent: 'marketing',
        },
      ],
    })
    expect(analytics.trackers?.map((tracker) => tracker.provider)).toEqual([
      'google-analytics',
      'meta-pixel',
      'google-ads',
    ])
  })

  test("refuses an id that is not the provider's, so no script can ride in it", () => {
    for (const tracker of [
      { provider: 'google-analytics', id: "G-1');alert(1)//", consent: 'marketing' },
      { provider: 'google-ads', id: 'G-XXXXXXXXXX', consent: 'marketing' },
      { provider: 'meta-pixel', id: 'fb-123', consent: 'marketing' },
      { provider: 'google-ads', id: 'AW-0000000000', conversionLabel: '<b>', consent: 'marketing' },
    ]) {
      expect(() => decode({ trackers: [tracker] })).toThrow()
    }
  })

  test('refuses a tracker without a consent purpose, a provider outside the list, and a repeated provider', () => {
    expect(() =>
      decode({ trackers: [{ provider: 'meta-pixel', id: '000000000000000' }] })
    ).toThrow()
    expect(() =>
      decode({ trackers: [{ provider: 'hotjar', id: '0000000', consent: 'marketing' }] })
    ).toThrow()
    // A Tag Manager container runs code written elsewhere: it is not offered.
    expect(() =>
      decode({
        trackers: [{ provider: 'google-tag-manager', id: 'GTM-XXXXXXX', consent: 'marketing' }],
      })
    ).toThrow()
    expect(() =>
      decode({
        trackers: [
          { provider: 'meta-pixel', id: '000000000000000', consent: 'marketing' },
          { provider: 'meta-pixel', id: '0000000000', consent: 'marketing' },
        ],
      })
    ).toThrow(/listed twice/)
  })

  test('refuses a Google Ads tracker without its conversion label', () => {
    expect(() =>
      decode({ trackers: [{ provider: 'google-ads', id: 'AW-0000000000', consent: 'marketing' }] })
    ).toThrow()
  })
})
