/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bookingAnswerOf, bookingAnswerVerdict } from './form-booking-answer-service'

describe('bookingAnswerVerdict', () => {
  test('reads a start in UTC, alone, as an object or as the picker writes it', () => {
    const start = Date.parse('2026-10-26T08:00:00Z')
    expect(bookingAnswerOf('2026-10-26T08:00:00Z')).toEqual({ start })
    expect(bookingAnswerOf({ start: '2026-10-26T08:00:00Z', timezone: 'Europe/Paris' })).toEqual({
      start,
      timezone: 'Europe/Paris',
    })
    expect(bookingAnswerOf('{"start":"2026-10-26T08:00:00Z","timezone":"Mars/Olympus"}')).toEqual({
      start,
    })
  })

  test('calls a present but malformed answer malformed, and only an absent one missing', () => {
    expect(bookingAnswerVerdict('2026-10-26T09:00:00+01:00')).toBe('malformed')
    expect(bookingAnswerVerdict(1_793_001_600_000)).toBe('malformed')
    expect(bookingAnswerVerdict({})).toBe('malformed')
    expect(bookingAnswerVerdict(undefined)).toBe('missing')
  })
})
