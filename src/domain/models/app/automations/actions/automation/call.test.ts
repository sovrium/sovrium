/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AutomationCallActionSchema } from './call'

describe('AutomationCallActionSchema', () => {
  test('should accept valid call with name only', () => {
    const input = {
      name: 'callPayment',
      type: 'automation',
      operator: 'call',
      props: { name: 'payment-processor' },
    }
    const result = Schema.decodeUnknownSync(AutomationCallActionSchema)(input)
    expect(result.props.name).toBe('payment-processor')
  })

  test('should accept call with all optional fields', () => {
    const input = {
      name: 'callSync',
      type: 'automation',
      operator: 'call',
      props: {
        name: 'data-sync',
        inputData: { userId: '{{trigger.data.id}}' },
        mode: 'async',
        maxDepth: 5,
      },
    }
    const result = Schema.decodeUnknownSync(AutomationCallActionSchema)(input)
    expect(result.props.mode).toBe('async')
    expect(result.props.maxDepth).toBe(5)
  })

  test('should reject non-kebab-case name', () => {
    const input = {
      name: 'callBad',
      type: 'automation',
      operator: 'call',
      props: { name: 'INVALID_NAME' },
    }
    expect(() => Schema.decodeUnknownSync(AutomationCallActionSchema)(input)).toThrow()
  })

  test('takes neither `waitForCompletion` nor `timeout` in its props', () => {
    for (const removed of [{ waitForCompletion: false }, { timeout: 30_000 }]) {
      const input = {
        name: 'callSync',
        type: 'automation',
        operator: 'call',
        props: { name: 'data-sync', ...removed },
      }
      expect(() =>
        Schema.decodeUnknownSync(AutomationCallActionSchema)(input, { onExcessProperty: 'error' })
      ).toThrow()
    }
  })
})
