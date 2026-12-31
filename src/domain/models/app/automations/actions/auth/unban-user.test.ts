/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthUnbanUserActionSchema } from './unban-user'

describe('AuthUnbanUserActionSchema', () => {
  test('should accept valid unban user action', () => {
    const input = {
      name: 'unbanUser',
      type: 'auth',
      operator: 'unbanUser',
      props: { userId: 'user-789' },
    }
    const result = Schema.decodeUnknownSync(AuthUnbanUserActionSchema)(input)
    expect(result.type).toBe('auth')
    expect(result.operator).toBe('unbanUser')
    expect(result.props.userId).toBe('user-789')
  })

  test('should accept with template variable', () => {
    const input = {
      name: 'unban',
      type: 'auth',
      operator: 'unbanUser',
      props: { userId: '{{trigger.data.userId}}' },
    }
    const result = Schema.decodeUnknownSync(AuthUnbanUserActionSchema)(input)
    expect(result.props.userId).toBe('{{trigger.data.userId}}')
  })

  test('should reject missing userId', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'unbanUser',
      props: {},
    }
    expect(() => Schema.decodeUnknownSync(AuthUnbanUserActionSchema)(input)).toThrow()
  })
})
