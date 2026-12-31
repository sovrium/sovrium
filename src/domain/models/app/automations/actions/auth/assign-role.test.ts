/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthAssignRoleActionSchema } from './assign-role'

describe('AuthAssignRoleActionSchema', () => {
  test('should accept valid assign role action', () => {
    const input = {
      name: 'assignAdmin',
      type: 'auth',
      operator: 'assignRole',
      props: { userId: '{{trigger.data.userId}}', role: 'admin' },
    }
    const result = Schema.decodeUnknownSync(AuthAssignRoleActionSchema)(input)
    expect(result.type).toBe('auth')
    expect(result.operator).toBe('assignRole')
    expect(result.props.role).toBe('admin')
  })

  test('should reject missing userId', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'assignRole',
      props: { role: 'admin' },
    }
    expect(() => Schema.decodeUnknownSync(AuthAssignRoleActionSchema)(input)).toThrow()
  })

  test('should reject missing role', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'assignRole',
      props: { userId: 'user-123' },
    }
    expect(() => Schema.decodeUnknownSync(AuthAssignRoleActionSchema)(input)).toThrow()
  })
})
