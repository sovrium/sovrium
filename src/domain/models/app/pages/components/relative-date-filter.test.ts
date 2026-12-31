/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  describeUnknownRelativeDate,
  instantTokenOffsetMs,
  parseRelativeDateToken,
  relativeDateClockAt,
  resolveFilterRelativeDates,
  resolveRelativeDate,
  resolveRelativeDatesIn,
  unknownRelativeDateTokens,
  utcCalendarDay,
  utcMinuteInstant,
  validateRelativeDateFilters,
} from './relative-date-filter'

describe('resolveRelativeDate', () => {
  test('names today, day and week offsets', () => {
    expect(resolveRelativeDate('$today', '2026-09-26')).toBe('2026-09-26')
    expect(resolveRelativeDate('$today+14d', '2026-09-26')).toBe('2026-10-10')
    expect(resolveRelativeDate('$today-2d', '2026-03-01')).toBe('2026-02-27')
    expect(resolveRelativeDate('$today+1w', '2026-12-28')).toBe('2027-01-04')
  })

  test('names the start of this month and of the next', () => {
    expect(resolveRelativeDate('$startOfMonth', '2026-09-26')).toBe('2026-09-01')
    expect(resolveRelativeDate('$startOfNextMonth', '2026-12-31')).toBe('2027-01-01')
  })

  test('is bounded by the grammar: at most four digits, always a real calendar day', () => {
    // 9999 weeks is ~191 years either way — inside the four-digit years an ISO
    // day can name — so no offset the grammar admits can overflow the date,
    // and a longer one is not a token at all.
    expect(resolveRelativeDate('$today+9999w', '2026-09-26')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(resolveRelativeDate('$today-9999w', '2026-09-26')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(resolveRelativeDate('$today+10000d', '2026-09-26')).toBeUndefined()
    expect(resolveRelativeDate('$today+1000000d', '2026-09-26')).toBeUndefined()
    expect(resolveRelativeDate("$today+1d' OR '1'='1", '2026-09-26')).toBeUndefined()
  })

  test('refuses what is not in the grammar', () => {
    expect(resolveRelativeDate('$today+1m', '2026-09-26')).toBeUndefined()
    expect(resolveRelativeDate('$startOfYear', '2026-09-26')).toBeUndefined()
  })
})

describe('resolveRelativeDatesIn', () => {
  test('resolves the values of a filter, leaving everything else', () => {
    const filter = [
      { field: 'due_on', operator: 'gte', value: '$today' },
      { field: 'title', operator: 'eq', value: 'x' },
    ]
    expect(resolveRelativeDatesIn(filter, '2026-09-26')).toEqual([
      { field: 'due_on', operator: 'gte', value: '2026-09-26' },
      { field: 'title', operator: 'eq', value: 'x' },
    ])
  })

  test('returns a filter with no token by reference', () => {
    const filter = [{ field: 'title', operator: 'eq', value: 'x' }]
    expect(resolveRelativeDatesIn(filter, '2026-09-26')).toBe(filter)
  })

  test('reads the UTC calendar day of an instant', () => {
    expect(utcCalendarDay(new Date('2026-09-26T23:30:00Z'))).toBe('2026-09-26')
  })
})

const page = (value: string) => ({
  pages: [
    {
      name: 'p',
      path: '/',
      components: [
        {
          type: 'table',
          dataSource: { table: 't', filter: [{ field: 'd', operator: 'lte', value }] },
        },
      ],
    },
  ],
})

/** A page whose one link is gated on a `visibility.data` filter naming `value`. */
const dataGatePage = (value: string) => ({
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        {
          type: 'link',
          visibility: {
            data: { table: 'lives', filter: [{ field: 'starts_on', operator: 'gte', value }] },
          },
        },
      ],
    },
  ],
})

describe('validateRelativeDateFilters', () => {
  test('refuses a token outside the grammar, naming it and the grammar', () => {
    const [message] = validateRelativeDateFilters(page('$today+1m'))
    expect(message).toContain('$today+1m')
    expect(message).toContain('$startOfMonth')
  })

  test('accepts the tokens of the grammar and plain values', () => {
    expect(validateRelativeDateFilters(page('$today-3w'))).toEqual([])
    expect(validateRelativeDateFilters(page('2026-01-01'))).toEqual([])
  })

  test('reads a visibility.data filter as it reads a dataSource filter', () => {
    expect(validateRelativeDateFilters(dataGatePage('$today+1m'))[0]).toContain('$today+1m')
    expect(validateRelativeDateFilters(dataGatePage('$today-1d'))).toEqual([])
  })
})

describe('unknownRelativeDateTokens', () => {
  test('names each value that claims a relative date outside the grammar', () => {
    const filter = {
      and: [
        { field: 'due_on', operator: 'lte', value: '$today+1m' },
        { field: 'due_on', operator: 'gte', value: '$today-2w' },
        { field: 'title', operator: 'equals', value: 'today' },
      ],
    }
    expect(unknownRelativeDateTokens(filter)).toEqual(['$today+1m'])
  })

  test('the refusal names the value and the tokens that exist', () => {
    const message = describeUnknownRelativeDate('$startOfYear')
    expect(message).toContain('$startOfYear')
    expect(message).toContain('$startOfMonth')
  })
})

describe('$now instants', () => {
  const now = '2026-10-09T15:30:00.000Z'

  test('resolve to an instant by elapsed time, in minutes, hours, days or weeks', () => {
    expect(resolveRelativeDate('$now', '2026-10-09', now)).toBe(now)
    expect(resolveRelativeDate('$now-1h', '2026-10-09', now)).toBe('2026-10-09T14:30:00.000Z')
    expect(resolveRelativeDate('$now-24h', '2026-10-09', now)).toBe('2026-10-08T15:30:00.000Z')
    expect(resolveRelativeDate('$now+15m', '2026-10-09', now)).toBe('2026-10-09T15:45:00.000Z')
    expect(resolveRelativeDate('$now-7d', '2026-10-09', now)).toBe('2026-10-02T15:30:00.000Z')
    expect(resolveRelativeDate('$now-1w', '2026-10-09', now)).toBe('2026-10-02T15:30:00.000Z')
  })

  test('stay unresolved without an instant, and refuse anything outside the grammar', () => {
    expect(resolveRelativeDate('$now-1h', '2026-10-09')).toBeUndefined()
    expect(resolveRelativeDate('$now-1y', '2026-10-09', now)).toBeUndefined()
    expect(resolveRelativeDate('$now-90s', '2026-10-09', now)).toBeUndefined()
    expect(resolveRelativeDate('$nowish', '2026-10-09', now)).toBeUndefined()
  })

  test('resolve inside a filter beside day tokens', () => {
    const filter = [
      { field: 'checked_at', operator: 'gte', value: '$now-1h' },
      { field: 'due_on', operator: 'lte', value: '$today' },
    ]
    expect(resolveRelativeDatesIn(filter, '2026-10-09', now)).toEqual([
      { field: 'checked_at', operator: 'gte', value: '2026-10-09T14:30:00.000Z' },
      { field: 'due_on', operator: 'lte', value: '2026-10-09' },
    ])
  })

  test('name the out-of-grammar values, and the refusal lists the tokens', () => {
    const filter = [
      { field: 'checked_at', operator: 'gte', value: '$now-1y' },
      { field: 'checked_at', operator: 'gte', value: '$now-1h' },
    ]
    expect(unknownRelativeDateTokens(filter)).toEqual(['$now-1y'])
    const message = describeUnknownRelativeDate('$now-1y')
    expect(message).toContain('$now-1y')
    expect(message).toContain('$startOfMonth')
    expect(message).toContain('$now-Nm')
  })

  test('the request instant is rounded down to its minute', () => {
    expect(utcMinuteInstant(new Date('2026-10-09T15:30:59.999Z'))).toBe(now)
  })
})

describe('instantTokenOffsetMs', () => {
  test('reads the signed offset of a $now token, and nothing else', () => {
    expect(instantTokenOffsetMs('$now')).toBe(0)
    expect(instantTokenOffsetMs('$now-24h')).toBe(-86_400_000)
    expect(instantTokenOffsetMs('$now+2w')).toBe(1_209_600_000)
    expect(instantTokenOffsetMs('$now-1y')).toBeUndefined()
    expect(instantTokenOffsetMs('$today-1d')).toBeUndefined()
  })
})

describe('parseRelativeDateToken', () => {
  test('reads each form of the grammar, a week as seven days', () => {
    expect(parseRelativeDateToken('$today')).toEqual({ kind: 'day', days: 0 })
    expect(parseRelativeDateToken('$today+7d')).toEqual({ kind: 'day', days: 7 })
    expect(parseRelativeDateToken('$today-2w')).toEqual({ kind: 'day', days: -14 })
    expect(parseRelativeDateToken('$startOfMonth')).toEqual({ kind: 'month', months: 0 })
    expect(parseRelativeDateToken('$startOfNextMonth')).toEqual({ kind: 'month', months: 1 })
    expect(parseRelativeDateToken('$now')).toEqual({ kind: 'instant', ms: 0 })
    expect(parseRelativeDateToken('$now-1h')).toEqual({ kind: 'instant', ms: -3_600_000 })
  })

  test('answers nothing outside the grammar', () => {
    expect(parseRelativeDateToken('$today+1m')).toBeUndefined()
    expect(parseRelativeDateToken('$startOfYear')).toBeUndefined()
    expect(parseRelativeDateToken('$now+1y')).toBeUndefined()
    expect(parseRelativeDateToken('today')).toBeUndefined()
  })
})

describe('relativeDateClockAt', () => {
  test('takes the UTC day and the minute of one instant in UTC', () => {
    expect(relativeDateClockAt(new Date('2026-10-09T15:30:42.120Z'), 'UTC')).toEqual({
      today: '2026-10-09',
      now: '2026-10-09T15:30:00.000Z',
      zone: 'UTC',
    })
  })

  test("counts the day in the instance zone, ahead of UTC and behind it, and keeps $now's minute", () => {
    const paris = relativeDateClockAt(new Date('2026-11-24T23:30:00Z'), 'Europe/Paris')
    expect(paris.today).toBe('2026-11-25')
    expect(paris.now).toBe('2026-11-24T23:30:00.000Z')
    expect(relativeDateClockAt(new Date('2026-11-25T03:00:00Z'), 'America/Los_Angeles').today).toBe(
      '2026-11-24'
    )
    expect(relativeDateClockAt(new Date('2026-11-30T12:00:00Z'), 'Pacific/Auckland').today).toBe(
      '2026-12-01'
    )
  })
})

/** The one moment field of the filters below. */
const readsMoment = (field: string): boolean => field === 'checked_at'

describe('resolveFilterRelativeDates', () => {
  const paris = relativeDateClockAt(new Date('2026-11-24T23:30:00Z'), 'Europe/Paris')

  test('reads a day token on a moment field as the instant its day begins in the zone', () => {
    expect(
      resolveFilterRelativeDates(
        [
          { field: 'checked_at', operator: 'gte', value: '$today' },
          { field: 'due_on', operator: 'eq', value: '$today' },
        ],
        paris,
        readsMoment
      )
    ).toEqual([
      { field: 'checked_at', operator: 'gte', value: '2026-11-24T23:00:00.000Z' },
      { field: 'due_on', operator: 'eq', value: '2026-11-25' },
    ])
  })

  test('reads month anchors, a between pair and $now on a moment field', () => {
    expect(
      resolveFilterRelativeDates(
        {
          and: [
            { field: 'checked_at', operator: 'between', value: ['$startOfMonth', '$today+1d'] },
            { field: 'checked_at', operator: 'gte', value: '$now-1h' },
          ],
        },
        paris,
        readsMoment
      )
    ).toEqual({
      and: [
        {
          field: 'checked_at',
          operator: 'between',
          value: ['2026-10-31T23:00:00.000Z', '2026-11-25T23:00:00.000Z'],
        },
        { field: 'checked_at', operator: 'gte', value: '2026-11-24T22:30:00.000Z' },
      ],
    })
  })

  test('returns a filter holding no token by reference', () => {
    const filter = [{ field: 'checked_at', operator: 'gte', value: '2026-01-01' }]
    expect(resolveFilterRelativeDates(filter, paris, readsMoment)).toBe(filter)
  })

  test('across a daylight-saving change, each day starts at its own midnight, 23 or 25 hours apart', () => {
    // Paris moves to summer time at 02:00 on 29 March 2026: the 28th starts at
    // 23:00 UTC the day before, the 29th at 23:00 UTC, the 30th at 22:00 UTC.
    const spring = relativeDateClockAt(new Date('2026-03-29T12:00:00Z'), 'Europe/Paris')
    expect(
      resolveFilterRelativeDates(
        { field: 'checked_at', operator: 'between', value: ['$today-1d', '$today+1d'] },
        spring,
        readsMoment
      )
    ).toEqual({
      field: 'checked_at',
      operator: 'between',
      value: ['2026-03-27T23:00:00.000Z', '2026-03-29T22:00:00.000Z'],
    })
    // Back to winter time on 25 October: the 25th starts at 22:00 UTC on the 24th.
    const autumn = relativeDateClockAt(new Date('2026-10-25T12:00:00Z'), 'Europe/Paris')
    expect(
      resolveFilterRelativeDates(
        { field: 'checked_at', operator: 'gte', value: '$today' },
        autumn,
        readsMoment
      )
    ).toEqual({ field: 'checked_at', operator: 'gte', value: '2026-10-24T22:00:00.000Z' })
  })

  test('a day whose midnight never happened starts at its first minute, as PostgreSQL reads it', () => {
    // São Paulo skipped from 00:00 to 01:00 on 4 November 2018: the day began at 01:00 (-02:00).
    const skipped = relativeDateClockAt(new Date('2018-11-04T15:00:00Z'), 'America/Sao_Paulo')
    expect(
      resolveFilterRelativeDates(
        { field: 'checked_at', operator: 'gte', value: '$today' },
        skipped,
        readsMoment
      )
    ).toEqual({ field: 'checked_at', operator: 'gte', value: '2018-11-04T03:00:00.000Z' })
  })

  test('a month anchor is the first day of the zone month, read in the zone', () => {
    // 11:30 UTC on 30 November is already 1 December in Auckland (+13:00).
    const auckland = relativeDateClockAt(new Date('2026-11-30T11:30:00Z'), 'Pacific/Auckland')
    expect(
      resolveFilterRelativeDates(
        [
          { field: 'checked_at', operator: 'gte', value: '$startOfMonth' },
          { field: 'due_on', operator: 'lt', value: '$startOfNextMonth' },
        ],
        auckland,
        readsMoment
      )
    ).toEqual([
      { field: 'checked_at', operator: 'gte', value: '2026-11-30T11:00:00.000Z' },
      { field: 'due_on', operator: 'lt', value: '2027-01-01' },
    ])
  })
})
