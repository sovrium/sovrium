/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { constantTimeEqual, presentsSecret } from './constant-time-equal'

describe('constantTimeEqual', () => {
  test('equal strings match', () => {
    expect(constantTimeEqual('abc123', 'abc123')).toBe(true)
  })

  test('different strings of equal length do not match', () => {
    expect(constantTimeEqual('abc123', 'abc124')).toBe(false)
  })

  test('different lengths do not match and do not throw', () => {
    expect(constantTimeEqual('abc', 'abcd')).toBe(false)
    expect(constantTimeEqual('', 'a')).toBe(false)
  })

  test('multi-byte input of equal code-unit length but unequal byte length does not throw', () => {
    expect(constantTimeEqual('é', 'e')).toBe(false)
  })
})

describe('presentsSecret', () => {
  test('the configured secret, presented, opens', () => {
    expect(presentsSecret('s3cret-value', 's3cret-value')).toBe(true)
  })

  test('another value, or a missing or empty side, never opens', () => {
    expect(presentsSecret('s3cret-value', 's3cret-valuE')).toBe(false)
    expect(presentsSecret('s3cret-value', undefined)).toBe(false)
    expect(presentsSecret('s3cret-value', '')).toBe(false)
    expect(presentsSecret(undefined, 's3cret-value')).toBe(false)
    expect(presentsSecret('', '')).toBe(false)
    expect(presentsSecret(undefined, undefined)).toBe(false)
  })
})
