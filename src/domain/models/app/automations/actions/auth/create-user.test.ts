/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthCreateUserActionSchema } from './create-user'

describe('AuthCreateUserActionSchema', () => {
  test('should accept valid create user action', () => {
    const input = {
      name: 'createUser',
      type: 'auth',
      operator: 'createUser',
      props: { email: '{{trigger.data.email}}', name: '{{trigger.data.name}}' },
    }
    const result = Schema.decodeUnknownSync(AuthCreateUserActionSchema)(input)
    expect(result.type).toBe('auth')
    expect(result.operator).toBe('createUser')
    expect(result.props.email).toBe('{{trigger.data.email}}')
  })

  test('should accept with optional password and role', () => {
    const input = {
      name: 'createAdmin',
      type: 'auth',
      operator: 'createUser',
      props: {
        email: 'admin@example.com',
        name: 'Admin User',
        password: '$env.DEFAULT_PASSWORD',
        role: 'admin',
      },
    }
    const result = Schema.decodeUnknownSync(AuthCreateUserActionSchema)(input)
    expect(result.props.password).toBe('$env.DEFAULT_PASSWORD')
    expect(result.props.role).toBe('admin')
  })

  test('should reject missing email', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'createUser',
      props: { name: 'Test' },
    }
    expect(() => Schema.decodeUnknownSync(AuthCreateUserActionSchema)(input)).toThrow()
  })

  test('should reject missing name', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'createUser',
      props: { email: 'test@example.com' },
    }
    expect(() => Schema.decodeUnknownSync(AuthCreateUserActionSchema)(input)).toThrow()
  })
})
