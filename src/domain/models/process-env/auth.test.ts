/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { AuthEnvSchema } from './auth'

describe('AuthEnvSchema', () => {
  test('should accept valid auth configuration', () => {
    const config = {
      authSecret: 'a-very-long-secret-key-at-least-16-chars',
      adminEmail: 'admin@example.com',
      adminPassword: 'securepassword',
      adminName: 'Admin',
    }
    const result = Schema.decodeSync(AuthEnvSchema)(config)
    expect(result.authSecret).toBe(config.authSecret)
    expect(result.adminEmail).toBe('admin@example.com')
  })

  test('should accept empty config (all optional)', () => {
    const result = Schema.decodeSync(AuthEnvSchema)({})
    expect(result.authSecret).toBeUndefined()
  })

  test('should reject auth secret shorter than 16 chars', () => {
    expect(() => Schema.decodeSync(AuthEnvSchema)({ authSecret: 'short' })).toThrow()
  })

  test('should reject admin password shorter than 8 chars', () => {
    expect(() => Schema.decodeSync(AuthEnvSchema)({ adminPassword: 'short' })).toThrow()
  })

  test('should reject invalid email format', () => {
    expect(() => Schema.decodeSync(AuthEnvSchema)({ adminEmail: 'not-an-email' })).toThrow()
  })
})
