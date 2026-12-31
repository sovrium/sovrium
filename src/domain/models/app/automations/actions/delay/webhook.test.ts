/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DelayWebhookActionSchema } from './webhook'

describe('DelayWebhookActionSchema', () => {
  test('should accept minimal input (all props optional)', () => {
    const input = {
      name: 'waitCb',
      type: 'delay',
      operator: 'webhook',
      props: {},
    }
    const result = Schema.decodeUnknownSync(DelayWebhookActionSchema)(input)
    expect(result.props.callbackId).toBeUndefined()
    expect(result.props.timeout).toBeUndefined()
  })

  test('should accept with all props', () => {
    const input = {
      name: 'waitCb',
      type: 'delay',
      operator: 'webhook',
      props: {
        callbackId: '{{trigger.data.requestId}}',
        timeout: '7d',
        onTimeout: 'continue',
        expectedData: { approved: true },
      },
    }
    const result = Schema.decodeUnknownSync(DelayWebhookActionSchema)(input)
    expect(result.props.timeout).toBe('7d')
    expect(result.props.onTimeout).toBe('continue')
  })

  test('should reject invalid timeout pattern', () => {
    const input = {
      name: 'waitCb',
      type: 'delay',
      operator: 'webhook',
      props: { timeout: 'forever' },
    }
    expect(() => Schema.decodeUnknownSync(DelayWebhookActionSchema)(input)).toThrow()
  })
})
