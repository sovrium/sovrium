/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { calendarFeedTokenMintedSchema, calendarFeedTokenStatusSchema } from './calendar-feed'

describe('calendarFeedTokenMintedSchema', () => {
  const decode = decodeSafe(calendarFeedTokenMintedSchema)
  const minted = {
    url: 'https://crm.example.com/api/tables/meetings/calendar-feed/9f2c4a7e1b.ics',
    createdAt: '2026-10-18T09:30:00.000Z',
  }

  test('accepts the absolute feed address and its creation time', () => {
    expect(decode(minted).success).toBe(true)
  })

  test('rejects a relative address', () => {
    expect(decode({ ...minted, url: '/api/tables/meetings/calendar-feed/9f2c.ics' }).success).toBe(
      false
    )
  })

  test('rejects a creation time that is not ISO 8601', () => {
    expect(decode({ ...minted, createdAt: '18/10/2026' }).success).toBe(false)
  })

  test('requires both keys', () => {
    expect(decode({ url: minted.url }).success).toBe(false)
    expect(decode({ createdAt: minted.createdAt }).success).toBe(false)
  })
})

describe('calendarFeedTokenStatusSchema', () => {
  const decode = decodeSafe(calendarFeedTokenStatusSchema)

  test('accepts an active address with its creation time', () => {
    expect(decode({ active: true, createdAt: '2026-10-18T09:30:00Z' }).success).toBe(true)
  })

  test('accepts an inactive status with no creation time', () => {
    expect(decode({ active: false }).success).toBe(true)
  })

  test('rejects a status carrying the feed address — the strictKeys gate', () => {
    expect(
      decode({
        active: true,
        createdAt: '2026-10-18T09:30:00Z',
        url: 'https://crm.example.com/api/tables/meetings/calendar-feed/9f2c4a7e1b.ics',
      }).success
    ).toBe(false)
  })

  test('rejects a status carrying the token', () => {
    expect(decode({ active: true, token: '9f2c4a7e1b' }).success).toBe(false)
  })
})
