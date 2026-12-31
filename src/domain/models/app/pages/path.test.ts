/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PagePathSchema } from './path'

describe('PagePathSchema', () => {
  describe('valid paths', () => {
    test('should accept root path', () => {
      const result = Schema.decodeSync(PagePathSchema)('/')
      expect(result).toBe('/')
    })

    test('should accept simple path', () => {
      const result = Schema.decodeSync(PagePathSchema)('/about')
      expect(result).toBe('/about')
    })

    test('should accept nested path', () => {
      const result = Schema.decodeSync(PagePathSchema)('/products/inventory')
      expect(result).toBe('/products/inventory')
    })

    test('should accept kebab-case path', () => {
      const result = Schema.decodeSync(PagePathSchema)('/our-team')
      expect(result).toBe('/our-team')
    })

    test('should accept dynamic path parameter', () => {
      const result = Schema.decodeSync(PagePathSchema)('/blog/:slug')
      expect(result).toBe('/blog/:slug')
    })

    test('should accept multiple dynamic parameters', () => {
      const result = Schema.decodeSync(PagePathSchema)('/users/:user_id/posts/:post_id')
      expect(result).toBe('/users/:user_id/posts/:post_id')
    })

    test('should accept path with underscore', () => {
      const result = Schema.decodeSync(PagePathSchema)('/api_v2/users')
      expect(result).toBe('/api_v2/users')
    })
  })

  describe('invalid paths', () => {
    test('should reject empty string', () => {
      expect(() => Schema.decodeSync(PagePathSchema)('')).toThrow()
    })

    test('should reject path without leading slash', () => {
      expect(() => Schema.decodeSync(PagePathSchema)('about')).toThrow()
    })

    test('should reject path with uppercase letters', () => {
      expect(() => Schema.decodeSync(PagePathSchema)('/About')).toThrow()
    })

    test('should reject path with spaces', () => {
      expect(() => Schema.decodeSync(PagePathSchema)('/about us')).toThrow()
    })

    test('should reject path with special characters', () => {
      expect(() => Schema.decodeSync(PagePathSchema)('/about@us')).toThrow()
    })
  })
})

describe('PagePathSchema — a path per language', () => {
  test('accepts a map of language codes to paths, keeping each value', () => {
    const result = Schema.decodeSync(PagePathSchema)({ en: '/manifesto', fr: '/manifeste' })
    expect(result).toEqual({ en: '/manifesto', fr: '/manifeste' })
  })

  test('accepts dynamic segments in each language', () => {
    const result = Schema.decodeSync(PagePathSchema)({ en: '/blog/:slug', fr: '/articles/:slug' })
    expect(result).toEqual({ en: '/blog/:slug', fr: '/articles/:slug' })
  })

  test('refuses an empty map', () => {
    expect(() => Schema.decodeSync(PagePathSchema)({})).toThrow()
  })

  test('refuses a value that is not a valid path', () => {
    expect(() => Schema.decodeSync(PagePathSchema)({ en: '/manifesto', fr: 'manifeste' })).toThrow()
  })

  test('keeps a key it cannot judge alone instead of dropping it', () => {
    const result = Schema.decodeSync(PagePathSchema)({ en: '/manifesto', DE: '/manifest' })
    expect(result).toEqual({ en: '/manifesto', DE: '/manifest' })
  })
})
