/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatJsonLogRecord, isJsonLogFormat } from './log-format'

const at = new Date('2026-10-08T09:41:07.412Z')

describe('formatJsonLogRecord', () => {
  test('writes time, a lower-case level and the message, in that order', () => {
    expect(formatJsonLogRecord('INFO', '[server] listening on http://127.0.0.1:3000', at)).toBe(
      '{"time":"2026-10-08T09:41:07.412Z","level":"info","message":"[server] listening on http://127.0.0.1:3000"}'
    )
  })

  test('attributes become top-level keys', () => {
    const record = JSON.parse(
      formatJsonLogRecord('DEBUG', '<-- GET /api/health 200 1ms', at, { 'request.id': 'r-1' })
    ) as Record<string, unknown>
    expect(record['request.id']).toBe('r-1')
    expect(record['level']).toBe('debug')
  })

  test('an attribute cannot forge the time, level or message', () => {
    const record = JSON.parse(
      formatJsonLogRecord('WARN', 'real', at, { level: 'info', message: 'forged', time: 'x' })
    ) as Record<string, unknown>
    expect(record).toEqual({ time: at.toISOString(), level: 'warn', message: 'real' })
  })

  test('a multi-line message stays one line of JSON', () => {
    expect(formatJsonLogRecord('ERROR', 'first\nsecond', at)).not.toContain('\n')
  })
})

describe('isJsonLogFormat', () => {
  test('text until a JSON format is activated', () => {
    expect(isJsonLogFormat()).toBe(false)
  })
})
