/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from './action'
import { CalendarFeedActionSchema } from './action-calendar-feed'

describe('CalendarFeedActionSchema', () => {
  const decode = Schema.decodeUnknownSync(CalendarFeedActionSchema)

  test('accepts a table with a success toast', () => {
    const action = decode({
      type: 'calendarFeed',
      table: 'events',
      onSuccess: { toast: { message: 'Address copied' } },
    })
    expect(action.table).toBe('events')
  })

  test('refuses an empty table name', () => {
    expect(() => decode({ type: 'calendarFeed', table: '' })).toThrow()
  })

  test('refuses a missing table', () => {
    expect(() => decode({ type: 'calendarFeed' })).toThrow()
  })

  test('is a member of the Action union', () => {
    const action = Schema.decodeSync(ActionSchema)({ type: 'calendarFeed', table: 'events' })
    expect(action).toEqual({ type: 'calendarFeed', table: 'events' })
  })
})
