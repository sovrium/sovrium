/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConsentSchema } from './consent'

const decode = Schema.decodeUnknownSync(ConsentSchema)

const analytics = {
  id: 'analytics',
  label: '$t:consent.analytics.label',
  description: '$t:consent.analytics.description',
}

describe('ConsentSchema', () => {
  test('decodes purposes, a policy page and an expiry', () => {
    expect(
      decode({ purposes: [analytics], policyHref: '/privacy-policy', expiresAfterDays: 90 })
    ).toEqual({ purposes: [analytics], policyHref: '/privacy-policy', expiresAfterDays: 90 })
  })

  test('leaves expiresAfterDays optional', () => {
    expect(
      decode({ purposes: [analytics], policyHref: '/privacy' }).expiresAfterDays
    ).toBeUndefined()
  })

  test('accepts an https policy page', () => {
    expect(
      decode({ purposes: [analytics], policyHref: 'https://example.com/privacy' }).policyHref
    ).toBe('https://example.com/privacy')
  })

  test('refuses a policy address that is not a site path or an http(s) URL', () => {
    expect(() => decode({ purposes: [analytics], policyHref: 'javascript:alert(1)' })).toThrow()
    expect(() => decode({ purposes: [analytics], policyHref: '//evil.example.com' })).toThrow()
    expect(() => decode({ purposes: [analytics], policyHref: 'privacy' })).toThrow()
  })

  test('refuses an expiry outside 1-730 whole days', () => {
    expect(() => decode({ purposes: [analytics], policyHref: '/p', expiresAfterDays: 0 })).toThrow()
    expect(() =>
      decode({ purposes: [analytics], policyHref: '/p', expiresAfterDays: 731 })
    ).toThrow()
    expect(() =>
      decode({ purposes: [analytics], policyHref: '/p', expiresAfterDays: 1.5 })
    ).toThrow()
  })

  test('requires purposes and a policy page', () => {
    expect(() => decode({ policyHref: '/privacy' })).toThrow()
    expect(() => decode({ purposes: [analytics] })).toThrow()
  })
})
