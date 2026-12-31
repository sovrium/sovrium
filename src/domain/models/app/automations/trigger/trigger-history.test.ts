/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TriggerSchema } from './trigger'
import { TriggerHistorySchema } from './trigger-history'

const decode = Schema.decodeUnknownSync(TriggerHistorySchema)
const decodeTrigger = Schema.decodeUnknownSync(TriggerSchema)

describe('TriggerHistorySchema', () => {
  test('accepts the three levels', () => {
    expect(decode('full')).toBe('full')
    expect(decode('minimal')).toBe('minimal')
    expect(decode('none')).toBe('none')
  })

  test('refuses any other level', () => {
    expect(() => decode('aggregated')).toThrow()
    expect(() => decode('')).toThrow()
  })

  test('is accepted on every trigger type', () => {
    const triggers = [
      { type: 'webhook', method: 'POST', history: 'minimal' },
      { type: 'cron', expression: '* * * * *', history: 'none' },
      { type: 'cron', expression: '0 3 * * *', history: 'minimal' },
      { type: 'record', table: 'events', events: ['create'], history: 'minimal' },
      { type: 'manual', history: 'full' },
    ]
    for (const trigger of triggers) {
      expect(decodeTrigger(trigger)).toMatchObject({ history: trigger.history })
    }
  })

  test('is optional on a trigger', () => {
    expect(decodeTrigger({ type: 'manual' })).not.toHaveProperty('history')
  })
})
