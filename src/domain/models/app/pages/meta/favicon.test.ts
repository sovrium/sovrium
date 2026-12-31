/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FaviconSchema, FaviconRelSchema, FaviconItemSchema, FaviconsConfigSchema } from './favicon'

describe('FaviconSchema', () => {
  const decode = Schema.decodeUnknownSync(FaviconSchema)

  test('should accept valid favicon paths', () => {
    expect(decode('./public/favicon.ico')).toBe('./public/favicon.ico')
    expect(decode('./favicon.png')).toBe('./favicon.png')
    expect(decode('./icons/logo.svg')).toBe('./icons/logo.svg')
  })

  test('should reject paths not starting with ./', () => {
    expect(() => decode('/favicon.ico')).toThrow()
    expect(() => decode('favicon.ico')).toThrow()
  })

  test('should reject unsupported file extensions', () => {
    expect(() => decode('./favicon.jpg')).toThrow()
    expect(() => decode('./favicon.gif')).toThrow()
  })
})

describe('FaviconRelSchema', () => {
  const decode = Schema.decodeUnknownSync(FaviconRelSchema)

  test('should accept valid relationship types', () => {
    expect(decode('icon')).toBe('icon')
    expect(decode('apple-touch-icon')).toBe('apple-touch-icon')
    expect(decode('manifest')).toBe('manifest')
    expect(decode('mask-icon')).toBe('mask-icon')
  })

  test('should reject invalid relationship type', () => {
    expect(() => decode('stylesheet')).toThrow()
  })
})

describe('FaviconItemSchema', () => {
  const decode = Schema.decodeUnknownSync(FaviconItemSchema)

  test('should accept minimal favicon item', () => {
    const result = decode({ rel: 'icon', href: './favicon.ico' })
    expect(result.rel).toBe('icon')
    expect(result.href).toBe('./favicon.ico')
  })

  test('should accept favicon item with all fields', () => {
    const result = decode({
      rel: 'icon',
      type: 'image/png',
      sizes: '32x32',
      href: './icons/favicon-32x32.png',
    })
    expect(result.sizes).toBe('32x32')
  })

  test('should reject invalid sizes format', () => {
    expect(() => decode({ rel: 'icon', href: './f.ico', sizes: 'large' })).toThrow()
  })

  test('should reject invalid MIME type', () => {
    expect(() => decode({ rel: 'icon', href: './f.ico', type: 'text/html' })).toThrow()
  })

  test('should reject href not starting with ./', () => {
    expect(() => decode({ rel: 'icon', href: '/absolute/path.ico' })).toThrow()
  })
})

describe('FaviconsConfigSchema', () => {
  const decode = Schema.decodeUnknownSync(FaviconsConfigSchema)

  test('should accept empty config', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('should accept config with icon and sizes', () => {
    const result = decode({
      icon: './favicon.svg',
      appleTouchIcon: './apple-touch-icon.png',
      sizes: [{ size: '32x32', href: './icons/32.png' }],
    })
    expect(result.icon).toBe('./favicon.svg')
    expect(result.sizes).toHaveLength(1)
  })
})
