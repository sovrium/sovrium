/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DelayWaitActionSchema } from './wait'

describe('DelayWaitActionSchema', () => {
  test('should accept delay with duration', () => {
    const input = {
      name: 'waitStep',
      type: 'delay',
      operator: 'wait',
      props: { duration: '24h' },
    }
    const result = Schema.decodeUnknownSync(DelayWaitActionSchema)(input)
    expect(result.props.duration).toBe('24h')
  })

  test('should accept delay with until', () => {
    const input = {
      name: 'waitUntil',
      type: 'delay',
      operator: 'wait',
      props: { until: '2025-12-01T09:00:00Z' },
    }
    const result = Schema.decodeUnknownSync(DelayWaitActionSchema)(input)
    expect(result.props.until).toBe('2025-12-01T09:00:00Z')
  })

  test('should accept various duration formats', () => {
    const formats = ['30s', '5m', '24h', '7d', '500ms']
    for (const duration of formats) {
      const input = {
        name: 'w',
        type: 'delay',
        operator: 'wait',
        props: { duration },
      }
      const result = Schema.decodeUnknownSync(DelayWaitActionSchema)(input)
      expect(result.props.duration).toBe(duration)
    }
  })

  test('should reject both duration and until', () => {
    const input = {
      name: 'bad',
      type: 'delay',
      operator: 'wait',
      props: { duration: '5m', until: '2025-12-01T00:00:00Z' },
    }
    expect(() => Schema.decodeUnknownSync(DelayWaitActionSchema)(input)).toThrow()
  })

  test('should reject neither duration nor until', () => {
    const input = {
      name: 'bad',
      type: 'delay',
      operator: 'wait',
      props: {},
    }
    expect(() => Schema.decodeUnknownSync(DelayWaitActionSchema)(input)).toThrow()
  })

  test('should reject invalid duration format', () => {
    const input = {
      name: 'bad',
      type: 'delay',
      operator: 'wait',
      props: { duration: '5 minutes' },
    }
    expect(() => Schema.decodeUnknownSync(DelayWaitActionSchema)(input)).toThrow()
  })
})
