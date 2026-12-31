/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthRemoveFromGroupActionSchema } from './remove-from-group'

describe('AuthRemoveFromGroupActionSchema', () => {
  test('should accept a literal group name', () => {
    const input = {
      name: 'membership',
      type: 'auth',
      operator: 'removeFromGroup',
      props: { userId: 'user-123', group: 'facilitation' },
    }
    const result = Schema.decodeUnknownSync(AuthRemoveFromGroupActionSchema)(input)
    expect(result.operator).toBe('removeFromGroup')
    expect(result.props.group).toBe('facilitation')
  })

  test('should accept templated userId and group', () => {
    const input = {
      name: 'membership',
      type: 'auth',
      operator: 'removeFromGroup',
      props: { userId: '{{trigger.data.userId}}', group: '{{trigger.data.group}}' },
    }
    const result = Schema.decodeUnknownSync(AuthRemoveFromGroupActionSchema)(input)
    expect(result.props.userId).toBe('{{trigger.data.userId}}')
    expect(result.props.group).toBe('{{trigger.data.group}}')
  })

  test('should reject a missing group', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'removeFromGroup',
      props: { userId: 'user-123' },
    }
    expect(() => Schema.decodeUnknownSync(AuthRemoveFromGroupActionSchema)(input)).toThrow()
  })

  test('should reject a missing userId', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'removeFromGroup',
      props: { group: 'facilitation' },
    }
    expect(() => Schema.decodeUnknownSync(AuthRemoveFromGroupActionSchema)(input)).toThrow()
  })
})
