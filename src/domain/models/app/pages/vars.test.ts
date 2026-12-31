/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageVarsSchema } from './vars'

describe('PageVarsSchema', () => {
  test('should accept string, number, and boolean values', () => {
    const result = Schema.decodeSync(PageVarsSchema)({
      siteName: 'Sovrium',
      maxItems: 10,
      isEnabled: true,
    })
    expect(result.siteName).toBe('Sovrium')
    expect(result.maxItems).toBe(10)
    expect(result.isEnabled).toBe(true)
  })

  test('should accept an empty record', () => {
    const result = Schema.decodeSync(PageVarsSchema)({})
    expect(result).toEqual({})
  })

  test('should reject null input', () => {
    expect(() => Schema.decodeUnknownSync(PageVarsSchema)(null)).toThrow()
  })
})
