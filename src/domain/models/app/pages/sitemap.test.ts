/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SitemapChangefreqSchema, SitemapConfigSchema } from './sitemap'

// ---------------------------------------------------------------------------
// SitemapChangefreqSchema
// ---------------------------------------------------------------------------

describe('SitemapChangefreqSchema', () => {
  const decode = Schema.decodeUnknownSync(SitemapChangefreqSchema)

  test('should accept all valid change frequencies', () => {
    const freqs = ['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never'] as const
    for (const freq of freqs) {
      expect(decode(freq)).toBe(freq)
    }
  })

  test('should reject invalid frequency', () => {
    expect(() => decode('biweekly')).toThrow()
  })
})

// ---------------------------------------------------------------------------
// SitemapConfigSchema
// ---------------------------------------------------------------------------

describe('SitemapConfigSchema', () => {
  const decode = Schema.decodeUnknownSync(SitemapConfigSchema)

  test('should accept false to exclude page', () => {
    expect(decode(false)).toBe(false)
  })

  test('should accept config with priority only', () => {
    const result = decode({ priority: 0.8 })
    expect(result).toEqual({ priority: 0.8 })
  })

  test('should accept config with changefreq only', () => {
    const result = decode({ changefreq: 'weekly' })
    expect(result).toEqual({ changefreq: 'weekly' })
  })

  test('should accept config with both priority and changefreq', () => {
    const result = decode({ priority: 1.0, changefreq: 'daily' })
    expect(result).toEqual({ priority: 1.0, changefreq: 'daily' })
  })

  test('should accept empty object (all optional)', () => {
    const result = decode({})
    expect(result).toEqual({})
  })

  test('should reject priority below 0', () => {
    expect(() => decode({ priority: -0.1 })).toThrow()
  })

  test('should reject priority above 1', () => {
    expect(() => decode({ priority: 1.1 })).toThrow()
  })

  test('should reject true (only false is valid literal)', () => {
    expect(() => decode(true)).toThrow()
  })
})
