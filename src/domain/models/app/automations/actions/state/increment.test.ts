/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { StateIncrementActionSchema } from './increment'

describe('StateIncrementActionSchema', () => {
  test('should accept minimal input (key only, default amount)', () => {
    const input = {
      name: 'incr',
      type: 'state',
      operator: 'increment',
      props: { key: 'page-views' },
    }
    const result = Schema.decodeUnknownSync(StateIncrementActionSchema)(input)
    expect(result.props.key).toBe('page-views')
    expect(result.props.amount).toBeUndefined()
  })

  test('should accept with amount and namespace', () => {
    const input = {
      name: 'incr',
      type: 'state',
      operator: 'increment',
      props: { key: 'counter', amount: 5, namespace: 'metrics' },
    }
    const result = Schema.decodeUnknownSync(StateIncrementActionSchema)(input)
    expect(result.props.amount).toBe(5)
    expect(result.props.namespace).toBe('metrics')
  })

  test('should reject missing key', () => {
    const input = {
      name: 'incr',
      type: 'state',
      operator: 'increment',
      props: {},
    }
    expect(() => Schema.decodeUnknownSync(StateIncrementActionSchema)(input)).toThrow()
  })
})
