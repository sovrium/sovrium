/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TextTypeLiteral, textFields } from './text'

describe('TextTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(TextTypeLiteral)

  test('should accept "text"', () => {
    expect(decode('text')).toBe('text')
  })

  test('should reject other values', () => {
    expect(() => decode('span')).toThrow()
  })
})

describe('textFields', () => {
  test('decodes element, content and refuses an invalid element', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(textFields))
    expect(decode({ element: 'h2', content: 'Pricing' })).toEqual({
      element: 'h2',
      content: 'Pricing',
    })
    expect(() => decode({ element: 'div' })).toThrow('at ["element"]')
  })
})
