/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RetryConfigSchema } from './retry'

describe('RetryConfigSchema', () => {
  test('should accept minimal config', () => {
    const result = Schema.decodeSync(RetryConfigSchema)({ maxAttempts: 3 })
    expect(result.maxAttempts).toBe(3)
  })

  test('should reject maxAttempts over 10', () => {
    expect(() => Schema.decodeSync(RetryConfigSchema)({ maxAttempts: 20 })).toThrow()
  })

  test('should reject maxAttempts below 1', () => {
    expect(() => Schema.decodeSync(RetryConfigSchema)({ maxAttempts: 0 })).toThrow()
  })

  test.each(['delayMs', 'strategy'])('should refuse the removed key %s', (key) => {
    const input: unknown = { maxAttempts: 3, [key]: key === 'strategy' ? 'fixed' : 2000 }
    expect(() =>
      Schema.decodeUnknownSync(RetryConfigSchema)(input, { onExcessProperty: 'error' })
    ).toThrow(key)
  })
})
