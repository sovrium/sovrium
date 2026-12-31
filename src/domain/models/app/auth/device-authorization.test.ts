/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthDeviceAuthorizationConfigSchema } from './device-authorization'
import { AuthSchema } from '.'

describe('AuthDeviceAuthorizationConfigSchema', () => {
  test('should accept true and false', () => {
    expect(Schema.decodeSync(AuthDeviceAuthorizationConfigSchema)(true)).toBe(true)
    expect(Schema.decodeSync(AuthDeviceAuthorizationConfigSchema)(false)).toBe(false)
  })

  test('should reject an object, a string and a number', () => {
    const decode = Schema.decodeUnknownSync(AuthDeviceAuthorizationConfigSchema)
    expect(() => decode({ enabled: true })).toThrow()
    expect(() => decode('true')).toThrow()
    expect(() => decode(1)).toThrow()
  })

  describe('integration with AuthSchema', () => {
    test('should be optional — an auth config without it stays valid', () => {
      const result = Schema.decodeSync(AuthSchema)({ strategies: [{ type: 'emailAndPassword' }] })
      expect(result.deviceAuthorization).toBeUndefined()
    })

    test('should be accepted beside apiKeys: true', () => {
      const result = Schema.decodeSync(AuthSchema)({
        strategies: [{ type: 'emailAndPassword' }],
        apiKeys: true,
        deviceAuthorization: true,
      })
      expect(result.deviceAuthorization).toBe(true)
    })

    test('should refuse deviceAuthorization: true without apiKeys, naming apiKeys', () => {
      expect(() =>
        Schema.decodeSync(AuthSchema)({
          strategies: [{ type: 'emailAndPassword' }],
          deviceAuthorization: true,
        })
      ).toThrow(/apiKeys/)
    })

    test('should refuse deviceAuthorization: true with apiKeys: false', () => {
      expect(() =>
        Schema.decodeSync(AuthSchema)({
          strategies: [{ type: 'emailAndPassword' }],
          apiKeys: false,
          deviceAuthorization: true,
        })
      ).toThrow(/apiKeys/)
    })

    test('should accept deviceAuthorization: false without apiKeys', () => {
      const result = Schema.decodeSync(AuthSchema)({
        strategies: [{ type: 'emailAndPassword' }],
        deviceAuthorization: false,
      })
      expect(result.deviceAuthorization).toBe(false)
    })
  })
})
