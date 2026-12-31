/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MessageAlignSchema, MessageTypeLiteral, messageFields } from './message'

describe('message', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(messageFields))

  test('the literal is message', () => {
    expect(Schema.decodeSync(MessageTypeLiteral)('message')).toBe('message')
  })

  test('align is logical: start or end', () => {
    const align = Schema.decodeUnknownSync(MessageAlignSchema)
    expect(align('start')).toBe('start')
    expect(align('end')).toBe('end')
    expect(() => align('left')).toThrow()
  })

  test('every key is optional, and a turn decodes with its author, avatar and time', () => {
    expect(decode({})).toEqual({})
    expect(
      decode({
        author: 'Léa',
        avatar: { initials: 'LM' },
        timestamp: '2026-10-12T09:14:00Z',
        align: 'end',
      }).avatar
    ).toEqual({ initials: 'LM' })
  })

  test('refuses a timestamp that is not a date and initials past two letters', () => {
    expect(() => decode({ timestamp: 'yesterday' })).toThrow()
    expect(() => decode({ avatar: { initials: 'LMO' } })).toThrow()
  })

  test('a bound turn reads its time from a $record field', () => {
    expect(decode({ timestamp: '$record.created_at' }).timestamp).toBe('$record.created_at')
    expect(() => decode({ timestamp: '$record.' })).toThrow()
    expect(() => decode({ timestamp: '$parent.created_at' })).toThrow()
  })

  test('replies is an opt-in boolean', () => {
    expect(decode({ replies: true }).replies).toBe(true)
    expect(decode({}).replies).toBeUndefined()
    expect(() => decode({ replies: { count: 3 } })).toThrow()
  })
})
