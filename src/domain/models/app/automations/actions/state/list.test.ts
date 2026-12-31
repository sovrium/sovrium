/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { StateListActionSchema } from './list'

describe('StateListActionSchema', () => {
  test('should accept minimal input (all props optional)', () => {
    const input = {
      name: 'listKeys',
      type: 'state',
      operator: 'list',
      props: {},
    }
    const result = Schema.decodeUnknownSync(StateListActionSchema)(input)
    expect(result.props.prefix).toBeUndefined()
  })

  test('should accept with prefix, namespace, and limit', () => {
    const input = {
      name: 'listKeys',
      type: 'state',
      operator: 'list',
      props: { prefix: 'user:', namespace: 'app-data', limit: 50 },
    }
    const result = Schema.decodeUnknownSync(StateListActionSchema)(input)
    expect(result.props.prefix).toBe('user:')
    expect(result.props.namespace).toBe('app-data')
    expect(result.props.limit).toBe(50)
  })

  test('should reject limit = 0', () => {
    const input = {
      name: 'listKeys',
      type: 'state',
      operator: 'list',
      props: { limit: 0 },
    }
    expect(() => Schema.decodeUnknownSync(StateListActionSchema)(input)).toThrow()
  })
})
