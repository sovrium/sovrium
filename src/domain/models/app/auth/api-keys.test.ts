/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthApiKeysConfigSchema } from './api-keys'
import { AuthSchema } from '.'

describe('AuthApiKeysConfigSchema', () => {
  describe('valid configurations', () => {
    test('should accept boolean true', () => {
      expect(Schema.decodeSync(AuthApiKeysConfigSchema)(true)).toBe(true)
    })

    test('should accept boolean false', () => {
      expect(Schema.decodeSync(AuthApiKeysConfigSchema)(false)).toBe(false)
    })
  })

  describe('invalid configurations', () => {
    /**
     * The surface is deliberately a bare boolean. A struct is rejected so a
     * config author gets immediate feedback instead of silently ignored keys.
     * Widening to a union later is additive and will not break the boolean form
     * asserted above.
     */
    test('should reject an object config', () => {
      expect(() => Schema.decodeUnknownSync(AuthApiKeysConfigSchema)({ enabled: true })).toThrow()
    })

    test('should reject a string', () => {
      expect(() => Schema.decodeUnknownSync(AuthApiKeysConfigSchema)('true')).toThrow()
    })

    test('should reject a number', () => {
      expect(() => Schema.decodeUnknownSync(AuthApiKeysConfigSchema)(1)).toThrow()
    })
  })

  describe('integration with AuthSchema', () => {
    test('should be optional — auth config without apiKeys stays valid', () => {
      const result = Schema.decodeSync(AuthSchema)({
        strategies: [{ type: 'emailAndPassword' }],
      })
      expect(result.apiKeys).toBeUndefined()
    })

    test('should be readable from a decoded auth config when enabled', () => {
      const result = Schema.decodeSync(AuthSchema)({
        strategies: [{ type: 'emailAndPassword' }],
        apiKeys: true,
      })
      expect(result.apiKeys).toBe(true)
    })

    test('should reject a non-boolean apiKeys value on the auth config', () => {
      expect(() =>
        Schema.decodeUnknownSync(AuthSchema)({
          strategies: [{ type: 'emailAndPassword' }],
          apiKeys: 'yes',
        })
      ).toThrow()
    })
  })
})
