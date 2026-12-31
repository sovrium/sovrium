/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthBanUserActionSchema } from './ban-user'

describe('AuthBanUserActionSchema', () => {
  test('should accept valid ban user action', () => {
    const input = {
      name: 'banSpammer',
      type: 'auth',
      operator: 'banUser',
      props: { userId: 'user-456' },
    }
    const result = Schema.decodeUnknownSync(AuthBanUserActionSchema)(input)
    expect(result.type).toBe('auth')
    expect(result.operator).toBe('banUser')
    expect(result.props.userId).toBe('user-456')
  })

  test('should accept with reason', () => {
    const input = {
      name: 'banSpammer',
      type: 'auth',
      operator: 'banUser',
      props: { userId: 'user-456', reason: 'Spam activity detected' },
    }
    const result = Schema.decodeUnknownSync(AuthBanUserActionSchema)(input)
    expect(result.props.reason).toBe('Spam activity detected')
  })

  test('should reject missing userId', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'banUser',
      props: {},
    }
    expect(() => Schema.decodeUnknownSync(AuthBanUserActionSchema)(input)).toThrow()
  })
})
