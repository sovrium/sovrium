/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatDateTimeInstant } from './date-time-instant'

describe('formatDateTimeInstant', () => {
  // The joint between date and time is the ICU build's (Bun's reads « at »).
  test('writes an instant at the wall clock of the zone it is given', () => {
    expect(
      formatDateTimeInstant('2026-09-23T09:49:36.062Z', 'en-US', { timeZone: 'America/New_York' })
    ).toMatch(/^Sep 23, 2026(,| at) 5:49\s?AM$/)
  })

  test('writes midnight UTC in Paris as 2 am the same day', () => {
    expect(
      formatDateTimeInstant('2026-09-24T00:00:00.000Z', 'en-US', { timeZone: 'Europe/Paris' })
    ).toMatch(/^Sep 24, 2026(,| at) 2:00\s?AM$/)
  })

  test('answers undefined for a value that names no instant', () => {
    expect(formatDateTimeInstant('not a date', 'en-US')).toBeUndefined()
    expect(formatDateTimeInstant(null, 'en-US')).toBeUndefined()
  })

  test('reads `local` and a zone Intl does not know as the runtime zone, never throwing', () => {
    const value = '2026-09-23T09:49:36.062Z'
    const own = formatDateTimeInstant(value, 'en-US')
    expect(formatDateTimeInstant(value, 'en-US', { timeZone: 'local' })).toBe(own)
    expect(formatDateTimeInstant(value, 'en-US', { timeZone: 'Mars/Olympus' })).toBe(own)
  })
})
