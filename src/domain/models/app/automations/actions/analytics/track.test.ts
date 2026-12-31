/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AnalyticsTrackActionSchema } from './track'

describe('AnalyticsTrackActionSchema', () => {
  test('should accept valid analytics track action', () => {
    const input = {
      name: 'trackSignup',
      type: 'analytics',
      operator: 'track',
      props: { event: 'user_signed_up' },
    }
    const result = Schema.decodeUnknownSync(AnalyticsTrackActionSchema)(input)
    expect(result.type).toBe('analytics')
    expect(result.operator).toBe('track')
    expect(result.props.event).toBe('user_signed_up')
  })

  test('should accept with properties', () => {
    const input = {
      name: 'trackPurchase',
      type: 'analytics',
      operator: 'track',
      props: {
        event: 'purchase_completed',
        properties: { amount: 99.99, currency: 'USD' },
      },
    }
    const result = Schema.decodeUnknownSync(AnalyticsTrackActionSchema)(input)
    expect(result.props.properties).toEqual({ amount: 99.99, currency: 'USD' })
  })

  test('should reject empty event name', () => {
    const input = {
      name: 'bad',
      type: 'analytics',
      operator: 'track',
      props: { event: '' },
    }
    expect(() => Schema.decodeUnknownSync(AnalyticsTrackActionSchema)(input)).toThrow()
  })

  test('should reject missing event', () => {
    const input = {
      name: 'bad',
      type: 'analytics',
      operator: 'track',
      props: {},
    }
    expect(() => Schema.decodeUnknownSync(AnalyticsTrackActionSchema)(input)).toThrow()
  })
})
