/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { StateGetActionSchema } from './get'

describe('StateGetActionSchema', () => {
  test('should accept minimal input (key only)', () => {
    const input = {
      name: 'getVal',
      type: 'state',
      operator: 'get',
      props: { key: 'my-key' },
    }
    const result = Schema.decodeUnknownSync(StateGetActionSchema)(input)
    expect(result.props.key).toBe('my-key')
  })

  test('should accept with namespace', () => {
    const input = {
      name: 'getVal',
      type: 'state',
      operator: 'get',
      props: { key: '{{trigger.data.id}}', namespace: 'tenant-a' },
    }
    const result = Schema.decodeUnknownSync(StateGetActionSchema)(input)
    expect(result.props.namespace).toBe('tenant-a')
  })

  test('should reject missing key', () => {
    const input = {
      name: 'getVal',
      type: 'state',
      operator: 'get',
      props: {},
    }
    expect(() => Schema.decodeUnknownSync(StateGetActionSchema)(input)).toThrow()
  })
})
