/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthAddToGroupActionSchema } from './add-to-group'

describe('AuthAddToGroupActionSchema', () => {
  test('should accept a literal group name', () => {
    const input = {
      name: 'membership',
      type: 'auth',
      operator: 'addToGroup',
      props: { userId: 'user-123', group: 'facilitation' },
    }
    const result = Schema.decodeUnknownSync(AuthAddToGroupActionSchema)(input)
    expect(result.operator).toBe('addToGroup')
    expect(result.props.group).toBe('facilitation')
  })

  test('should accept templated userId and group', () => {
    const input = {
      name: 'membership',
      type: 'auth',
      operator: 'addToGroup',
      props: { userId: '{{trigger.data.userId}}', group: '{{trigger.data.group}}' },
    }
    const result = Schema.decodeUnknownSync(AuthAddToGroupActionSchema)(input)
    expect(result.props.userId).toBe('{{trigger.data.userId}}')
    expect(result.props.group).toBe('{{trigger.data.group}}')
  })

  test('should reject a missing group', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'addToGroup',
      props: { userId: 'user-123' },
    }
    expect(() => Schema.decodeUnknownSync(AuthAddToGroupActionSchema)(input)).toThrow()
  })

  test('should reject a missing userId', () => {
    const input = {
      name: 'bad',
      type: 'auth',
      operator: 'addToGroup',
      props: { group: 'facilitation' },
    }
    expect(() => Schema.decodeUnknownSync(AuthAddToGroupActionSchema)(input)).toThrow()
  })
})
