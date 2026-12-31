/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AutomationFailureTriggerSchema } from './automation-failure'

describe('AutomationFailureTriggerSchema', () => {
  test('should accept global failure handler (no filter)', () => {
    const input = { type: 'automation-failure' }
    const result = Schema.decodeUnknownSync(AutomationFailureTriggerSchema)(input)
    expect(result.type).toBe('automation-failure')
    expect(result.automations).toBeUndefined()
  })

  test('should accept with specific automations filter', () => {
    const input = {
      type: 'automation-failure',
      automations: ['welcome-email', 'process-payment'],
    }
    const result = Schema.decodeUnknownSync(AutomationFailureTriggerSchema)(input)
    expect(result.automations).toEqual(['welcome-email', 'process-payment'])
  })

  test('should accept single automation in filter', () => {
    const input = {
      type: 'automation-failure',
      automations: ['sync-external-data'],
    }
    const result = Schema.decodeUnknownSync(AutomationFailureTriggerSchema)(input)
    expect(result.automations).toEqual(['sync-external-data'])
  })

  test('should reject empty automations array', () => {
    const input = { type: 'automation-failure', automations: [] }
    expect(() => Schema.decodeUnknownSync(AutomationFailureTriggerSchema)(input)).toThrow()
  })

  test('should reject invalid automation name format', () => {
    const input = { type: 'automation-failure', automations: ['Invalid Name'] }
    expect(() => Schema.decodeUnknownSync(AutomationFailureTriggerSchema)(input)).toThrow()
  })

  test('should reject uppercase automation names', () => {
    const input = { type: 'automation-failure', automations: ['WelcomeEmail'] }
    expect(() => Schema.decodeUnknownSync(AutomationFailureTriggerSchema)(input)).toThrow()
  })

  test('should reject wrong type literal', () => {
    const input = { type: 'webhook' }
    expect(() => Schema.decodeUnknownSync(AutomationFailureTriggerSchema)(input)).toThrow()
  })
})
