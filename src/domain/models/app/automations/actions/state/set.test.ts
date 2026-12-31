/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { StateSetActionSchema } from './set'

describe('StateSetActionSchema', () => {
  test('should accept minimal input (key + value)', () => {
    const input = {
      name: 'setVal',
      type: 'state',
      operator: 'set',
      props: { key: 'counter', value: '42' },
    }
    const result = Schema.decodeUnknownSync(StateSetActionSchema)(input)
    expect(result.props.key).toBe('counter')
    expect(result.props.value).toBe('42')
  })

  test('should accept with namespace and ttl', () => {
    const input = {
      name: 'setVal',
      type: 'state',
      operator: 'set',
      props: { key: 'session', value: '{{user.id}}', namespace: 'auth', ttl: '30s' },
    }
    const result = Schema.decodeUnknownSync(StateSetActionSchema)(input)
    expect(result.props.namespace).toBe('auth')
    expect(result.props.ttl).toBe('30s')
  })

  test('should accept a ttl in years', () => {
    const input = {
      name: 'setVal',
      type: 'state',
      operator: 'set',
      props: { key: 'k', value: 'v', ttl: '1y' },
    }
    expect(Schema.decodeUnknownSync(StateSetActionSchema)(input).props.ttl).toBe('1y')
  })

  test('should reject invalid ttl pattern', () => {
    const input = {
      name: 'setVal',
      type: 'state',
      operator: 'set',
      props: { key: 'k', value: 'v', ttl: 'abc' },
    }
    expect(() => Schema.decodeUnknownSync(StateSetActionSchema)(input)).toThrow()
  })
})
