/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CronTriggerSchema } from './cron'

describe('CronTriggerSchema', () => {
  test('should accept valid cron expression', () => {
    const input = { type: 'cron', expression: '0 9 * * 1-5' }
    const result = Schema.decodeUnknownSync(CronTriggerSchema)(input)
    expect(result.type).toBe('cron')
    expect(result.expression).toBe('0 9 * * 1-5')
  })

  test('should accept with timezone', () => {
    const input = { type: 'cron', expression: '0 0 * * *', timezone: 'America/New_York' }
    const result = Schema.decodeUnknownSync(CronTriggerSchema)(input)
    expect(result.timezone).toBe('America/New_York')
  })

  test('should accept every-minute cron', () => {
    const input = { type: 'cron', expression: '* * * * *' }
    const result = Schema.decodeUnknownSync(CronTriggerSchema)(input)
    expect(result.expression).toBe('* * * * *')
  })

  test('should reject invalid cron expression', () => {
    const input = { type: 'cron', expression: 'every blue moon' }
    expect(() => Schema.decodeUnknownSync(CronTriggerSchema)(input)).toThrow(/every blue moon/)
    expect(() =>
      Schema.decodeSync(CronTriggerSchema)({ type: 'cron', expression: '0 9 * * 8' })
    ).toThrow(/Invalid cron expression/)
  })

  test('should accept a schedule in plain English', () => {
    const input = { type: 'cron', expression: 'every 5 minutes' }
    expect(() => Schema.decodeUnknownSync(CronTriggerSchema)(input)).not.toThrow()
    const refused = { type: 'cron', expression: 'every 61 minutes' }
    expect(() => Schema.decodeUnknownSync(CronTriggerSchema)(refused)).toThrow(/every 61 minutes/)
  })

  test('should reject missing expression', () => {
    const input = { type: 'cron' }
    expect(() => Schema.decodeUnknownSync(CronTriggerSchema)(input)).toThrow()
  })
})
