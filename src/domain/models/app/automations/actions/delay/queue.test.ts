/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DelayQueueActionSchema } from './queue'

describe('DelayQueueActionSchema', () => {
  const decode = Schema.decodeUnknownSync(DelayQueueActionSchema)

  const validAction = {
    name: 'throttle',
    type: 'delay' as const,
    operator: 'queue' as const,
    props: { interval: '2s' },
  }

  test('should accept valid delay queue action', () => {
    const result = decode(validAction)
    expect(result.type).toBe('delay')
    expect(result.operator).toBe('queue')
    expect(result.props.interval).toBe('2s')
  })

  test('should accept various interval formats', () => {
    for (const interval of ['100ms', '2s', '5m', '1h']) {
      expect(decode({ ...validAction, props: { interval } }).props.interval).toBe(interval)
    }
  })

  test('should reject invalid interval format', () => {
    expect(() => decode({ ...validAction, props: { interval: '2d' } })).toThrow()
  })

  test('should reject wrong type literal', () => {
    expect(() => decode({ ...validAction, type: 'wait' })).toThrow()
  })
})
