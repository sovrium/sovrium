/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ScrollAreaTypeLiteral, scrollAreaFields } from './scroll-area'

describe('ScrollAreaTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(ScrollAreaTypeLiteral)

  test('should accept "scroll-area"', () => {
    expect(decode('scroll-area')).toBe('scroll-area')
  })

  test('should reject other values', () => {
    expect(() => decode('scroll')).toThrow()
  })
})

describe('scrollAreaFields', () => {
  test('decodes scrollAreaHeight, scrollOrientation and refuses an invalid scrollOrientation', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(scrollAreaFields))
    expect(decode({ scrollAreaHeight: '20rem', scrollOrientation: 'both' })).toEqual({
      scrollAreaHeight: '20rem',
      scrollOrientation: 'both',
    })
    expect(() => decode({ scrollOrientation: 'diagonal' })).toThrow('at ["scrollOrientation"]')
  })

  test('should include scrollAreaHeight field', () => {
    expect(scrollAreaFields.scrollAreaHeight).toBeDefined()
  })

  test('should include scrollOrientation field', () => {
    expect(scrollAreaFields.scrollOrientation).toBeDefined()
  })
})
