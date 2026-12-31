/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { dayZoneOf, NOW_TOKEN, nowTokenColumnsOf, resolveNowToken } from './now-token'

const AT = new Date('2026-09-27T10:04:12.000Z')

/** 22:30 UTC on the 24th: already 10:30 on the 25th in Auckland, still 15:30 on the 24th in Los Angeles. */
const AUCKLAND_MORNING = new Date('2026-09-24T22:30:00.000Z')

describe('resolveNowToken', () => {
  test('the token is spelled $now', () => {
    expect(NOW_TOKEN).toBe('$now')
  })

  test('with no column, it is the full ISO instant', () => {
    expect(resolveNowToken(AT)).toBe('2026-09-27T10:04:12.000Z')
  })

  test('a text or datetime column reads the full instant, whatever the zone', () => {
    expect(resolveNowToken(AT, { type: 'single-line-text' })).toBe('2026-09-27T10:04:12.000Z')
    expect(resolveNowToken(AT, { type: 'datetime' }, 'Pacific/Auckland')).toBe(
      '2026-09-27T10:04:12.000Z'
    )
  })

  test('a date column reads the calendar day, in UTC when no zone is handed in', () => {
    expect(resolveNowToken(AT, { type: 'date' })).toBe('2026-09-27')
  })

  test('a date column reads the day of the instance zone', () => {
    expect(resolveNowToken(AUCKLAND_MORNING, { type: 'date' }, 'Pacific/Auckland')).toBe(
      '2026-09-25'
    )
    expect(resolveNowToken(AUCKLAND_MORNING, { type: 'date' }, 'America/Los_Angeles')).toBe(
      '2026-09-24'
    )
  })

  test('a date column that offers a time still reads the day, as its column stores it', () => {
    expect(
      resolveNowToken(AUCKLAND_MORNING, { type: 'date', includeTime: true }, 'Pacific/Auckland')
    ).toBe('2026-09-25')
  })

  test("the column's own timeZone wins over the instance zone", () => {
    expect(
      resolveNowToken(AUCKLAND_MORNING, { type: 'date', timeZone: 'Pacific/Auckland' }, 'UTC')
    ).toBe('2026-09-25')
  })
})

describe('dayZoneOf', () => {
  test('local, empty and unknown zones fall back to the instance zone', () => {
    expect(dayZoneOf({ type: 'date', timeZone: 'local' }, 'Europe/Paris')).toBe('Europe/Paris')
    expect(dayZoneOf({ type: 'date', timeZone: '' }, 'Europe/Paris')).toBe('Europe/Paris')
    expect(dayZoneOf({ type: 'date', timeZone: 'Europe/Pari' }, 'Europe/Paris')).toBe(
      'Europe/Paris'
    )
    expect(dayZoneOf({ type: 'date' }, 'Europe/Paris')).toBe('Europe/Paris')
  })

  test('a real zone is kept', () => {
    expect(dayZoneOf({ type: 'date', timeZone: 'Asia/Tokyo' }, 'UTC')).toBe('Asia/Tokyo')
  })
})

describe('nowTokenColumnsOf', () => {
  test('keeps the type, includeTime and the declared zone of each field', () => {
    expect(
      nowTokenColumnsOf([
        { name: 'title', type: 'single-line-text' },
        { name: 'due', type: 'date', includeTime: true, timeZone: 'Asia/Tokyo' } as never,
        { name: 'flag', type: 'date', includeTime: false } as never,
      ])
    ).toEqual({
      title: { type: 'single-line-text' },
      due: { type: 'date', includeTime: true, timeZone: 'Asia/Tokyo' },
      flag: { type: 'date' },
    })
  })

  test('keys a mapped answer by its own name to the column it lands in', () => {
    const columns = nowTokenColumnsOf([{ name: 'visit_day', type: 'date' }], {
      noted: 'visit_day',
      ghost: 'no_such_column',
    })
    expect(columns['noted']).toEqual({ type: 'date' })
    expect(columns['visit_day']).toEqual({ type: 'date' })
    expect(columns['ghost']).toBeUndefined()
    expect(resolveNowToken(AUCKLAND_MORNING, columns['noted'], 'Pacific/Auckland')).toBe(
      '2026-09-25'
    )
  })
})
