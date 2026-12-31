/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AspectRatioTypeLiteral, AspectRatioValueSchema, aspectRatioFields } from './aspect-ratio'

describe('aspect-ratio', () => {
  const decodeRatio = Schema.decodeUnknownSync(AspectRatioValueSchema)
  const decodeFields = Schema.decodeUnknownSync(Schema.Struct(aspectRatioFields))

  test('the literal is aspect-ratio', () => {
    expect(Schema.decodeSync(AspectRatioTypeLiteral)('aspect-ratio')).toBe('aspect-ratio')
  })

  test('accepts a fraction and a positive number', () => {
    expect(decodeRatio('16/9')).toBe('16/9')
    expect(decodeRatio('4 / 3')).toBe('4 / 3')
    expect(decodeRatio('1.85/1')).toBe('1.85/1')
    expect(decodeRatio(1)).toBe(1)
    expect(decodeRatio(0.75)).toBe(0.75)
  })

  test('refuses a ratio with no shape', () => {
    expect(() => decodeRatio('16:9')).toThrow()
    expect(() => decodeRatio('0/9')).toThrow()
    expect(() => decodeRatio('wide')).toThrow()
    expect(() => decodeRatio(0)).toThrow()
    expect(() => decodeRatio(-1)).toThrow()
  })

  test('ratio is required', () => {
    expect(() => decodeFields({})).toThrow()
    expect(decodeFields({ ratio: '16/9' }).ratio).toBe('16/9')
  })
})
