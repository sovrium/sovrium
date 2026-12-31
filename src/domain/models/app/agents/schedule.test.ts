/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentScheduleSchema } from './schedule'

describe('AgentScheduleSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentScheduleSchema)

  test('accepts valid schedule', () => {
    const result = decode({
      cron: '*/15 * * * *',
      taskPrompt: 'Check for new support tickets',
    })
    expect(result.cron).toBe('*/15 * * * *')
    expect(result.taskPrompt).toBe('Check for new support tickets')
  })

  test('accepts schedule with timezone', () => {
    const result = decode({
      cron: '0 9 * * MON',
      timezone: 'Europe/Paris',
      taskPrompt: 'Generate weekly report',
    })
    expect(result.timezone).toBe('Europe/Paris')
  })

  test('rejects empty cron', () => {
    expect(() => decode({ cron: '', taskPrompt: 'test' })).toThrow()
  })

  test('rejects empty taskPrompt', () => {
    expect(() => decode({ cron: '* * * * *', taskPrompt: '' })).toThrow()
  })
})
