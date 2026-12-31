/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TableCalendarFeedSchema } from './calendar-feed'

const decode = Schema.decodeUnknownSync(TableCalendarFeedSchema)

describe('TableCalendarFeedSchema', () => {
  test('accepts a start, an end, a title and a description', () => {
    const feed = { start: 'starts_at', end: 'ends_at', title: 'title', description: 'notes' }
    expect(decode(feed)).toEqual(feed)
  })

  test('accepts a feed with only a start and a title', () => {
    expect(decode({ start: 'day', title: 'title' })).toEqual({ start: 'day', title: 'title' })
  })

  test('refuses a feed without a start or without a title', () => {
    expect(() => decode({ title: 'title' })).toThrow()
    expect(() => decode({ start: 'starts_at' })).toThrow()
  })

  test('refuses an empty field name', () => {
    expect(() => decode({ start: '', title: 'title' })).toThrow()
    expect(() => decode({ start: 'starts_at', title: 'title', end: '' })).toThrow()
  })
})
