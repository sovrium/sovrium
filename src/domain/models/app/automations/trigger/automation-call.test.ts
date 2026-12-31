/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AutomationCallTriggerSchema } from './automation-call'

describe('AutomationCallTriggerSchema', () => {
  test('should accept minimal automation-call trigger', () => {
    const input = { type: 'automation-call' }
    const result = Schema.decodeUnknownSync(AutomationCallTriggerSchema)(input)
    expect(result.type).toBe('automation-call')
  })

  test('should accept with inputSchema', () => {
    const input = {
      type: 'automation-call',
      inputSchema: {
        orderId: { type: 'string' },
        amount: { type: 'number' },
      },
    }
    const result = Schema.decodeUnknownSync(AutomationCallTriggerSchema)(input)
    expect(result.inputSchema).toEqual({
      orderId: { type: 'string' },
      amount: { type: 'number' },
    })
  })

  test('should accept empty inputSchema', () => {
    const input = { type: 'automation-call', inputSchema: {} }
    const result = Schema.decodeUnknownSync(AutomationCallTriggerSchema)(input)
    expect(result.inputSchema).toEqual({})
  })

  test('should reject wrong type literal', () => {
    const input = { type: 'webhook' }
    expect(() => Schema.decodeUnknownSync(AutomationCallTriggerSchema)(input)).toThrow()
  })
})
