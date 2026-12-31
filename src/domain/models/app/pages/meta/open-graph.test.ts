/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { OpenGraphSchema, OpenGraphLocaleSchema, OpenGraphTypeSchema } from './open-graph'

describe('OpenGraphSchema', () => {
  const decode = Schema.decodeUnknownSync(OpenGraphSchema)

  test('should accept valid Open Graph metadata', () => {
    const result = decode({
      title: 'My Page',
      description: 'Page description',
      type: 'website',
      image: 'https://example.com/image.png',
    })
    expect(result.title).toBe('My Page')
    expect(result.type).toBe('website')
  })

  test('should accept empty object (all fields optional)', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('should reject title exceeding 90 characters', () => {
    expect(() => decode({ title: 'x'.repeat(91) })).toThrow()
  })

  test('should reject description exceeding 200 characters', () => {
    expect(() => decode({ description: 'x'.repeat(201) })).toThrow()
  })

  test('should reject invalid URL for image', () => {
    expect(() => decode({ image: 'not-a-url' })).toThrow()
  })
})

describe('OpenGraphLocaleSchema', () => {
  const decode = Schema.decodeUnknownSync(OpenGraphLocaleSchema)

  test('should accept valid locale format', () => {
    expect(decode('en_US')).toBe('en_US')
    expect(decode('fr_FR')).toBe('fr_FR')
  })

  test('should accept a $t: key resolved per language', () => {
    expect(decode('$t:og.locale')).toBe('$t:og.locale')
  })

  test('should reject a $t: prefix with no key or a malformed key', () => {
    expect(() => decode('$t:')).toThrow()
    expect(() => decode('$t:og locale')).toThrow()
  })

  test('should reject invalid locale format', () => {
    expect(() => decode('en-US')).toThrow()
    expect(() => decode('EN_US')).toThrow()
    expect(() => decode('english')).toThrow()
  })
})

describe('OpenGraphTypeSchema', () => {
  const decode = Schema.decodeUnknownSync(OpenGraphTypeSchema)

  test('should accept valid types', () => {
    expect(decode('website')).toBe('website')
    expect(decode('article')).toBe('article')
    expect(decode('profile')).toBe('profile')
  })

  test('should reject invalid type', () => {
    expect(() => decode('invalid')).toThrow()
  })
})
