/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { clearTransformCacheResponseSchema } from './transform-cache'

describe('clearTransformCacheResponseSchema', () => {
  test('accepts the body the endpoint returns after clearing a populated cache', () => {
    const input = {
      success: true,
      message: 'Transform cache cleared',
      clearedEntries: 12,
      clearedBytes: 348_112,
    }
    const result = decodeOrThrow(clearTransformCacheResponseSchema)(input)
    expect(result.success).toBe(true)
    expect(result.message).toBe('Transform cache cleared')
    expect(result.clearedEntries).toBe(12)
    expect(result.clearedBytes).toBe(348_112)
  })

  test('accepts zero counts — clearing an already-empty cache is a success', () => {
    const result = decodeOrThrow(clearTransformCacheResponseSchema)({
      success: true,
      message: 'Transform cache cleared',
      clearedEntries: 0,
      clearedBytes: 0,
    })
    expect(result.clearedEntries).toBe(0)
    expect(result.clearedBytes).toBe(0)
  })

  test('rejects success: false — the endpoint has no failure body', () => {
    expect(() =>
      decodeOrThrow(clearTransformCacheResponseSchema)({
        success: false,
        message: 'Transform cache cleared',
        clearedEntries: 0,
        clearedBytes: 0,
      })
    ).toThrow()
  })

  test('rejects negative counts', () => {
    expect(() =>
      decodeOrThrow(clearTransformCacheResponseSchema)({
        success: true,
        message: 'Transform cache cleared',
        clearedEntries: -1,
        clearedBytes: 0,
      })
    ).toThrow()
  })

  test('rejects fractional counts — both are whole units', () => {
    expect(() =>
      decodeOrThrow(clearTransformCacheResponseSchema)({
        success: true,
        message: 'Transform cache cleared',
        clearedEntries: 1.5,
        clearedBytes: 0,
      })
    ).toThrow()
  })

  test('rejects a body missing the counts', () => {
    expect(() =>
      decodeOrThrow(clearTransformCacheResponseSchema)({
        success: true,
        message: 'Transform cache cleared',
      })
    ).toThrow()
  })
})
