/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  CustomElementTypeSchema,
  CustomElementSchema,
  CustomElementsSchema,
} from './custom-elements'

describe('CustomElementTypeSchema', () => {
  const decode = Schema.decodeUnknownSync(CustomElementTypeSchema)

  test('should accept valid element types', () => {
    expect(decode('meta')).toBe('meta')
    expect(decode('link')).toBe('link')
    expect(decode('script')).toBe('script')
    expect(decode('style')).toBe('style')
    expect(decode('base')).toBe('base')
  })

  test('should reject invalid element type', () => {
    expect(() => decode('div')).toThrow()
    expect(() => decode('span')).toThrow()
  })
})

describe('CustomElementSchema', () => {
  const decode = Schema.decodeUnknownSync(CustomElementSchema)

  test('should accept element with type only', () => {
    const result = decode({ type: 'meta' })
    expect(result.type).toBe('meta')
  })

  test('should accept element with attrs', () => {
    const result = decode({
      type: 'meta',
      attrs: { charset: 'utf-8' },
    })
    expect(result.attrs).toEqual({ charset: 'utf-8' })
  })

  test('should accept script element with content', () => {
    const result = decode({
      type: 'script',
      content: 'console.log("hello")',
    })
    expect(result.content).toBe('console.log("hello")')
  })

  test('should accept element with attrs containing valid keys', () => {
    const result = decode({
      type: 'meta',
      attrs: { name: 'description', content: 'My page' },
    })
    expect(result.attrs?.name).toBe('description')
  })
})

describe('CustomElementsSchema', () => {
  const decode = Schema.decodeUnknownSync(CustomElementsSchema)

  test('should accept array of custom elements', () => {
    const result = decode([
      { type: 'meta', attrs: { name: 'viewport', content: 'width=device-width' } },
      { type: 'link', attrs: { rel: 'preconnect', href: 'https://fonts.googleapis.com' } },
    ])
    expect(result).toHaveLength(2)
  })

  test('should accept empty array', () => {
    const result = decode([])
    expect(result).toEqual([])
  })
})
