/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AnalyticsProviderNameSchema, AnalyticsProviderSchema, AnalyticsSchema } from './analytics'

describe('AnalyticsProviderNameSchema', () => {
  const decode = Schema.decodeUnknownSync(AnalyticsProviderNameSchema)

  test('should accept valid provider names', () => {
    expect(decode('google')).toBe('google')
    expect(decode('plausible')).toBe('plausible')
    expect(decode('matomo')).toBe('matomo')
    expect(decode('fathom')).toBe('fathom')
    expect(decode('posthog')).toBe('posthog')
    expect(decode('mixpanel')).toBe('mixpanel')
  })

  test('should reject invalid provider name', () => {
    expect(() => decode('unknown')).toThrow()
  })
})

describe('AnalyticsProviderSchema', () => {
  const decode = Schema.decodeUnknownSync(AnalyticsProviderSchema)

  test('should accept minimal provider config', () => {
    const result = decode({ name: 'google' })
    expect(result.name).toBe('google')
  })

  test('should accept provider with scripts', () => {
    const result = decode({
      name: 'plausible',
      enabled: true,
      scripts: [{ src: 'https://plausible.io/js/script.js', async: true }],
    })
    expect(result.scripts).toHaveLength(1)
  })
})

describe('AnalyticsSchema', () => {
  const decode = Schema.decodeUnknownSync(AnalyticsSchema)

  test('should accept valid analytics config with providers', () => {
    const result = decode({
      providers: [{ name: 'google' }, { name: 'plausible' }],
    })
    expect(result.providers).toHaveLength(2)
  })

  test('should accept empty providers array', () => {
    const result = decode({ providers: [] })
    expect(result.providers).toEqual([])
  })
})
