/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { BUSY_READ_BOUNDS, readBusyIntervals, type BusyInterval } from './icalendar-busy'

const calendar = (...components: readonly (readonly string[])[]): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...components.flat(), 'END:VCALENDAR', ''].join('\r\n')

const vevent = (...properties: readonly string[]): readonly string[] => [
  'BEGIN:VEVENT',
  ...properties,
  'END:VEVENT',
]

const at = (iso: string): number => Date.parse(iso)

/** From Tuesday 20 October 2026 to the end of December, as a host in Paris reads it. */
const WINDOW = { from: at('2026-10-19T22:00:00Z'), to: at('2027-01-01T00:00:00Z') }

const read = (body: string) => readBusyIntervals(body, { zone: 'Europe/Paris', window: WINDOW })

const intervalsOf = (body: string): readonly BusyInterval[] => {
  const result = read(body)
  if (!result.ok) throw new Error(result.reason)
  return result.intervals
}

const span = (start: string, end: string): BusyInterval => ({ start: at(start), end: at(end) })

describe('readBusyIntervals: what blocks', () => {
  test('an event blocks unless cancelled, transparent or marked free by Outlook', () => {
    const body = calendar(
      vevent('DTSTART:20261028T080000Z', 'DTEND:20261028T083000Z', 'STATUS:CANCELLED'),
      vevent('DTSTART:20261028T093000Z', 'DTEND:20261028T100000Z', 'TRANSP:TRANSPARENT'),
      vevent(
        'DTSTART:20261028T101500Z',
        'DTEND:20261028T104500Z',
        'X-MICROSOFT-CDO-BUSYSTATUS:FREE'
      ),
      vevent('DTSTART:20261028T130000Z', 'DTEND:20261028T133000Z', 'STATUS:TENTATIVE'),
      vevent(
        'DTSTART:20261028T151500Z',
        'DTEND:20261028T154500Z',
        'X-MICROSOFT-CDO-BUSYSTATUS:OOF'
      ),
      vevent(
        'DTSTART:20261028T160000Z',
        'DTEND:20261028T161000Z',
        'STATUS:CONFIRMED',
        'TRANSP:OPAQUE'
      )
    )
    expect(intervalsOf(body)).toEqual([
      span('2026-10-28T13:00:00Z', '2026-10-28T13:30:00Z'),
      span('2026-10-28T15:15:00Z', '2026-10-28T15:45:00Z'),
      span('2026-10-28T16:00:00Z', '2026-10-28T16:10:00Z'),
    ])
  })

  test('an event that ends at or before it starts blocks nothing', () => {
    const body = calendar(
      vevent('DTSTART:20261028T080000Z', 'DTEND:20261028T080000Z'),
      vevent('DTSTART:20261028T090000Z', 'DTEND:20261028T080000Z'),
      vevent('DTSTART:20261028T100000Z')
    )
    expect(intervalsOf(body)).toEqual([])
  })

  test('an all-day event covers its dates from midnight to midnight in the host’s zone', () => {
    const body = calendar(
      vevent('DTSTART;VALUE=DATE:20261029', 'DTEND;VALUE=DATE:20261030', 'TRANSP:OPAQUE'),
      vevent('DTSTART;VALUE=DATE:20261109', 'DTEND;VALUE=DATE:20261112'),
      vevent('DTSTART;VALUE=DATE:20261112', 'TRANSP:TRANSPARENT'),
      vevent('DTSTART;VALUE=DATE:20261201')
    )
    expect(intervalsOf(body)).toEqual([
      span('2026-10-28T23:00:00Z', '2026-10-29T23:00:00Z'),
      span('2026-11-08T23:00:00Z', '2026-11-11T23:00:00Z'),
      span('2026-11-30T23:00:00Z', '2026-12-01T23:00:00Z'),
    ])
  })

  test('a free/busy component’s busy periods block, of each busy type, and its free ones do not', () => {
    const body = calendar([
      'BEGIN:VFREEBUSY',
      'FREEBUSY:20261027T133000Z/20261027T140000Z',
      'FREEBUSY;FBTYPE=FREE:20261027T150000Z/PT30M',
      'FREEBUSY;FBTYPE=BUSY-TENTATIVE:20261027T160000Z/PT15M,20261027T170000Z/PT15M',
      'FREEBUSY;FBTYPE=BUSY-UNAVAILABLE:20261028T080000Z/20261028T090000Z',
      'END:VFREEBUSY',
    ])
    expect(intervalsOf(body)).toEqual([
      span('2026-10-27T13:30:00Z', '2026-10-27T14:00:00Z'),
      span('2026-10-27T16:00:00Z', '2026-10-27T16:15:00Z'),
      span('2026-10-27T17:00:00Z', '2026-10-27T17:15:00Z'),
      span('2026-10-28T08:00:00Z', '2026-10-28T09:00:00Z'),
    ])
  })

  test('a zone the runtime knows, UTC and a floating time are each read as written; an unknown name and a Windows name in the host’s zone', () => {
    const body = calendar(
      vevent(
        'DTSTART;TZID=America/New_York:20261102T033000',
        'DTEND;TZID=America/New_York:20261102T035000'
      ),
      vevent('DTSTART:20261104T110000', 'DURATION:PT30M'),
      vevent('DTSTART;TZID=Mars Standard Time:20261105T110000', 'DURATION:PT30M'),
      vevent('DTSTART;TZID=Eastern Standard Time:20261106T033000', 'DURATION:PT20M')
    )
    expect(intervalsOf(body)).toEqual([
      span('2026-11-02T08:30:00Z', '2026-11-02T08:50:00Z'),
      span('2026-11-04T10:00:00Z', '2026-11-04T10:30:00Z'),
      span('2026-11-05T10:00:00Z', '2026-11-05T10:30:00Z'),
      span('2026-11-06T02:30:00Z', '2026-11-06T02:50:00Z'),
    ])
  })

  test('each interval is clipped to the window, and one outside it is left out', () => {
    const body = calendar(
      vevent('DTSTART:20261019T200000Z', 'DTEND:20261020T010000Z'),
      vevent('DTSTART:20260101T080000Z', 'DTEND:20260101T090000Z')
    )
    expect(intervalsOf(body)).toEqual([span('2026-10-19T22:00:00Z', '2026-10-20T01:00:00Z')])
  })
})

describe('readBusyIntervals: repeating events', () => {
  const WEEKLY = [
    vevent(
      'UID:weekly@example.org',
      'DTSTART;TZID=Europe/Paris:20261016T090000',
      'DTEND;TZID=Europe/Paris:20261016T100000',
      'RRULE:FREQ=WEEKLY;BYDAY=FR;COUNT=8',
      'EXDATE;TZID=Europe/Paris:20261106T090000'
    ),
    vevent(
      'UID:weekly@example.org',
      'RECURRENCE-ID;TZID=Europe/Paris:20261113T090000',
      'DTSTART;TZID=Europe/Paris:20261113T150000',
      'DTEND;TZID=Europe/Paris:20261113T160000'
    ),
    vevent(
      'UID:weekly@example.org',
      'RECURRENCE-ID;TZID=Europe/Paris:20261120T090000',
      'DTSTART;TZID=Europe/Paris:20261120T090000',
      'DTEND;TZID=Europe/Paris:20261120T100000',
      'STATUS:CANCELLED'
    ),
  ]

  test('a weekly 09:00 in Paris stays 09:00 across the October change, until its count ends', () => {
    expect(intervalsOf(calendar(...WEEKLY))).toEqual([
      span('2026-10-23T07:00:00Z', '2026-10-23T08:00:00Z'),
      span('2026-10-30T08:00:00Z', '2026-10-30T09:00:00Z'),
      // 6 November is excluded; 13 November moved to 15:00; 20 November cancelled.
      span('2026-11-13T14:00:00Z', '2026-11-13T15:00:00Z'),
      span('2026-11-27T08:00:00Z', '2026-11-27T09:00:00Z'),
      span('2026-12-04T08:00:00Z', '2026-12-04T09:00:00Z'),
    ])
  })

  test('COUNT counts the first occurrence, and UNTIL keeps an occurrence starting on it (two all-day days in a row are one busy time)', () => {
    const body = calendar(
      vevent('DTSTART:20261021T080000Z', 'DURATION:PT10M', 'RRULE:FREQ=DAILY;COUNT=2'),
      vevent(
        'DTSTART:20261101T120000Z',
        'DURATION:PT10M',
        'RRULE:FREQ=DAILY;UNTIL=20261103T120000Z'
      ),
      vevent('DTSTART;VALUE=DATE:20261210', 'RRULE:FREQ=DAILY;UNTIL=20261211')
    )
    expect(intervalsOf(body).map((interval) => new Date(interval.start).toISOString())).toEqual([
      '2026-10-21T08:00:00.000Z',
      '2026-10-22T08:00:00.000Z',
      '2026-11-01T12:00:00.000Z',
      '2026-11-02T12:00:00.000Z',
      '2026-11-03T12:00:00.000Z',
      '2026-12-09T23:00:00.000Z',
    ])
  })

  test('an EXDATE removes an occurrence by its date-time or by its date', () => {
    const body = calendar(
      vevent(
        'DTSTART;TZID=Europe/Paris:20261102T100000',
        'DURATION:PT1H',
        'RRULE:FREQ=DAILY;COUNT=4',
        'EXDATE;TZID=Europe/Paris:20261103T100000',
        'EXDATE;VALUE=DATE:20261104'
      )
    )
    expect(intervalsOf(body).map((i) => new Date(i.start).toISOString())).toEqual([
      '2026-11-02T09:00:00.000Z',
      '2026-11-05T09:00:00.000Z',
    ])
  })

  test('an RDATE adds an occurrence of the series’ length, a period its own', () => {
    const body = calendar(
      vevent(
        'DTSTART:20261102T100000Z',
        'DTEND:20261102T110000Z',
        'RRULE:FREQ=MONTHLY;COUNT=1',
        'RDATE:20261110T100000Z',
        'RDATE;VALUE=PERIOD:20261111T100000Z/PT15M'
      )
    )
    expect(intervalsOf(body)).toEqual([
      span('2026-11-02T10:00:00Z', '2026-11-02T11:00:00Z'),
      span('2026-11-10T10:00:00Z', '2026-11-10T11:00:00Z'),
      span('2026-11-11T10:00:00Z', '2026-11-11T10:15:00Z'),
    ])
  })

  test('a monthly rule by ordinal weekday and a monthly rule by a day some months lack', () => {
    const body = calendar(
      vevent('DTSTART:20261013T090000Z', 'DURATION:PT1H', 'RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=3'),
      vevent(
        'DTSTART:20261031T090000Z',
        'DURATION:PT1H',
        'RRULE:FREQ=MONTHLY;BYMONTHDAY=31;COUNT=2'
      )
    )
    expect(intervalsOf(body).map((i) => new Date(i.start).toISOString())).toEqual([
      '2026-10-31T09:00:00.000Z',
      '2026-11-10T09:00:00.000Z',
      '2026-12-08T09:00:00.000Z',
      '2026-12-31T09:00:00.000Z',
    ])
  })

  test('a rule whose parts are not read is read once and counted', () => {
    const result = read(
      calendar(
        vevent('DTSTART:20261101T080000Z', 'DURATION:PT1H', 'RRULE:FREQ=HOURLY;COUNT=5'),
        vevent(
          'DTSTART:20261102T080000Z',
          'DURATION:PT1H',
          'RRULE:FREQ=MONTHLY;BYWEEKNO=20;BYDAY=MO'
        )
      )
    )
    expect(result).toMatchObject({
      ok: true,
      intervals: [
        span('2026-11-01T08:00:00Z', '2026-11-01T09:00:00Z'),
        span('2026-11-02T08:00:00Z', '2026-11-02T09:00:00Z'),
      ],
      malformed: 0,
      unreadRules: 2,
    })
  })

  test('a changed occurrence whose series is absent is read as a single event', () => {
    const body = calendar(
      vevent(
        'UID:alone',
        'RECURRENCE-ID:20261110T090000Z',
        'DTSTART:20261110T100000Z',
        'DURATION:PT30M'
      )
    )
    expect(intervalsOf(body)).toEqual([span('2026-11-10T10:00:00Z', '2026-11-10T10:30:00Z')])
  })
})

/** `n` one-minute events on New Year's Day 2027. */
const events = (n: number) =>
  Array.from({ length: n }, () => vevent('DTSTART:20270101T000000Z', 'DURATION:PT1M'))

describe('readBusyIntervals: what is kept and what is skipped', () => {
  test('an event whose time cannot be read is skipped and counted; the others are read', () => {
    const result = read(
      calendar(
        vevent('DTSTART:2026-10-26 09:00', 'DTEND:2026-10-26 09:30'),
        vevent('DTSTART:20261026T080000Z', 'DTEND:20261026T083000Z')
      )
    )
    expect(result).toMatchObject({
      ok: true,
      intervals: [span('2026-10-26T08:00:00Z', '2026-10-26T08:30:00Z')],
      malformed: 1,
      unreadRules: 0,
    })
  })

  test('a line over 16,384 characters is skipped unread and counted', () => {
    const result = read(
      calendar(
        vevent('DTSTART:20261026T080000Z', 'DTEND:20261026T083000Z', `X-NOTE:${'x'.repeat(16_400)}`)
      )
    )
    expect(result).toMatchObject({ ok: true, malformed: 1 })
  })

  test('a component nested below an event, at any depth past eight, is never read as the event', () => {
    const nested = Array.from({ length: 9 }, () => 'BEGIN:VALARM')
    const closed = Array.from({ length: 9 }, () => 'END:VALARM')
    const body = calendar(
      vevent(
        'DTSTART:20261026T080000Z',
        'DTEND:20261026T083000Z',
        ...nested,
        'DTSTART:20261201T080000Z',
        'DTEND:20261201T090000Z',
        ...closed
      ),
      vevent('DTSTART:20261027T080000Z', 'DTEND:20261027T083000Z')
    )
    expect(intervalsOf(body)).toEqual([
      span('2026-10-26T08:00:00Z', '2026-10-26T08:30:00Z'),
      span('2026-10-27T08:00:00Z', '2026-10-27T08:30:00Z'),
    ])
  })

  test('a body with no calendar fails as not a calendar', () => {
    expect(read('Calendar moved. Ask Camille.')).toMatchObject({
      ok: false,
      reason: 'not-a-calendar',
    })
  })

  test('the bounds are the decision’s', () => {
    expect(BUSY_READ_BOUNDS).toEqual({
      maxLines: 250_000,
      maxLineLength: 16_384,
      maxComponents: 20_000,
      maxValues: 250_000,
      maxRuleSteps: 200_000,
      maxSeriesSteps: 20_000,
      maxIntervals: 50_000,
    })
  })

  test('more than 250,000 lines fails the read', () => {
    const lines = Array.from({ length: 250_001 }, () => 'X-FILL:1')
    expect(read(calendar(lines))).toMatchObject({ ok: false, reason: 'too-many-lines' })
  })

  test('20,001 events fails the read; 20,000 is read', () => {
    expect(read(calendar(...events(20_001)))).toMatchObject({
      ok: false,
      reason: 'too-many-components',
    })
    expect(read(calendar(...events(20_000))).ok).toBe(true)
  })

  test('more than 50,000 busy times once expanded and merged fails the read', () => {
    // 1,000 daily series at 1,000 different minutes, 30 seconds each: none touches another.
    const body = calendar(
      ...Array.from({ length: 1000 }, (_, index) =>
        vevent(
          `DTSTART:20261001T${String(Math.floor(index / 60) % 24).padStart(2, '0')}${String(index % 60).padStart(2, '0')}00Z`,
          'DURATION:PT30S',
          'RRULE:FREQ=DAILY'
        )
      )
    )
    expect(read(body)).toMatchObject({ ok: false, reason: 'too-many-busy-times' })
  })

  test('more than 200,000 candidates across the feed fails the read, though no busy time is kept', () => {
    // Eleven series counted from 1900, each 18,999 candidates under its own bound of 20,000.
    const body = calendar(
      ...Array.from({ length: 11 }, () =>
        vevent('DTSTART:19000101T080000Z', 'DURATION:PT1M', 'RRULE:FREQ=DAILY;COUNT=19000')
      )
    )
    const result = read(body)
    expect(result).toMatchObject({ ok: false, reason: 'too-many-busy-times' })
    expect(result.counts.candidates).toBeLessThanOrEqual(200_000)
  })

  test('a series counted from long ago is read once past its own bound; the feed is read', () => {
    const result = read(
      calendar(
        vevent('DTSTART:15000101T080000Z', 'DURATION:PT1M', 'RRULE:FREQ=DAILY;COUNT=100000'),
        vevent('DTSTART:20261026T080000Z', 'DTEND:20261026T083000Z')
      )
    )
    expect(result).toMatchObject({ ok: true, unreadRules: 1 })
    expect(result.ok && result.intervals).toEqual(
      [
        span('1500-01-01T08:00:00Z', '1500-01-01T08:01:00Z'),
        span('2026-10-26T08:00:00Z', '2026-10-26T08:30:00Z'),
      ].filter((interval) => interval.start >= WINDOW.from)
    )
  })

  test('six daily series started in 1926 and 2,500 ordinary ones are read over the production window', () => {
    // From the start of yesterday in Paris to now + 60 days + 1 day, now being 21 October 2026.
    // 3,200 daily series cannot fit there: 62 days each would pass the 200,000-candidate bound.
    const week = { from: at('2026-10-19T22:00:00Z'), to: at('2026-12-21T08:00:00Z') }
    const old = Array.from({ length: 6 }, (_, i) =>
      vevent(
        `DTSTART:192601${String(i + 1).padStart(2, '0')}T080000Z`,
        'DURATION:PT10M',
        'RRULE:FREQ=DAILY'
      )
    )
    const ordinary = Array.from({ length: 2500 }, (_, i) =>
      vevent(
        `DTSTART:20261001T${String(i % 24).padStart(2, '0')}${String(i % 60).padStart(2, '0')}00Z`,
        'DURATION:PT1M',
        'RRULE:FREQ=DAILY'
      )
    )
    const result = readBusyIntervals(calendar(...old, ...ordinary), {
      zone: 'Europe/Paris',
      window: week,
    })
    expect(result).toMatchObject({ ok: true, unreadRules: 0 })
    // 120 distinct times a day, merged: the ordinary series' busy times plus the six old ones.
    expect(result.ok && result.intervals.length).toBeGreaterThan(60 * 120)
    expect(result.ok && result.intervals.length).toBeLessThanOrEqual(BUSY_READ_BOUNDS.maxIntervals)
    expect(result.counts.candidates).toBeLessThanOrEqual(200_000)
  })

  test('1,000 daily series are read over the production window of a 60-day horizon, their overlapping busy times merged', () => {
    // From the start of yesterday in Paris to now + 60 days + 1 day, now being 21 October 2026.
    const production = { from: at('2026-10-19T22:00:00Z'), to: at('2026-12-21T08:00:00Z') }
    const series = Array.from({ length: 1000 }, (_, i) =>
      vevent(
        `DTSTART:20261001T${String(i % 24).padStart(2, '0')}${String(i % 60).padStart(2, '0')}00Z`,
        'DURATION:PT1M',
        'RRULE:FREQ=DAILY'
      )
    )
    const result = readBusyIntervals(calendar(...series), {
      zone: 'Europe/Paris',
      window: production,
    })
    expect(result).toMatchObject({ ok: true, unreadRules: 0 })
    expect(result.ok && result.intervals.length).toBeLessThanOrEqual(BUSY_READ_BOUNDS.maxIntervals)
  })

  test('nothing but the intervals comes out of a read', () => {
    const result = read(
      calendar(
        vevent(
          'DTSTART:20261026T080000Z',
          'DTEND:20261026T083000Z',
          'SUMMARY:Divorce hearing',
          'LOCATION:Tribunal',
          'ATTENDEE:mailto:lawyer@example.org',
          'DESCRIPTION:Bring the papers'
        )
      )
    )
    const text = JSON.stringify(result)
    for (const word of ['Divorce', 'Tribunal', 'lawyer', 'papers']) expect(text).not.toContain(word)
  })
})

/** A content line of `count` values, kept under the line bound by the caller. */
const listLine = (name: string, values: readonly string[]) => `${name}:${values.join(',')}`

/** `count` lines of a list property, `perLine` values each. */
const listLines = (name: string, count: number, perLine: number, value: (n: number) => string) =>
  Array.from({ length: count }, (_, line) =>
    listLine(
      name,
      Array.from({ length: perLine }, (_, i) => value(line * perLine + i))
    )
  )

const wall2027 = (n: number) => {
  const day = new Date(Date.UTC(2027, 0, 1) + (n % 3000) * 86_400_000)
  return `${day.toISOString().slice(0, 10).replace(/-/g, '')}T${String(9 + (n % 8)).padStart(2, '0')}0000`
}

/**
 * The five costliest legal feeds, each read to its end within the read's own
 * counters: values parsed and candidates generated.
 */
const WORST_FEEDS: readonly (readonly [string, string])[] = [
  [
    '20,000 floating events',
    calendar(
      ...Array.from({ length: 20_000 }, (_, n) =>
        vevent(`DTSTART:${wall2027(n)}`, 'DURATION:PT30M')
      )
    ),
  ],
  [
    '5 MiB of floating EXDATEs',
    calendar(
      vevent(
        'DTSTART:20261001T090000',
        'DURATION:PT1H',
        'RRULE:FREQ=DAILY',
        ...listLines('EXDATE', 340, 1000, wall2027)
      )
    ),
  ],
  [
    '5 MiB of RDATE periods',
    calendar(
      vevent(
        'DTSTART:20261001T090000Z',
        'DURATION:PT1H',
        'RRULE:FREQ=WEEKLY',
        ...listLines('RDATE;VALUE=PERIOD', 330, 600, (n) => `${wall2027(n)}Z/PT1H`)
      )
    ),
  ],
  [
    'monthly rules with long repeated lists',
    calendar(
      ...Array.from({ length: 2000 }, (_, n) =>
        vevent(
          `DTSTART:20260105T${String(8 + (n % 10)).padStart(2, '0')}0000Z`,
          'DURATION:PT5M',
          `RRULE:FREQ=MONTHLY;BYDAY=${Array.from({ length: 500 }, () => 'MO').join(',')};BYMONTHDAY=${Array.from({ length: 300 }, (_, i) => String((i % 28) + 1)).join(',')}`
        )
      )
    ),
  ],
  [
    'yearly rules on every weekday',
    calendar(
      ...Array.from({ length: 1000 }, (_, n) =>
        vevent(
          `DTSTART:19${String(n % 100).padStart(2, '0')}0101T090000Z`,
          'DURATION:PT5M',
          'RRULE:FREQ=YEARLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;COUNT=50000'
        )
      )
    ),
  ],
]

describe('readBusyIntervals: the worst legal feeds', () => {
  for (const [name, body] of WORST_FEEDS) {
    test(`${name} ends within 250,000 values and 200,000 candidates`, () => {
      const result = read(body)
      expect(result.counts.values, name).toBeLessThanOrEqual(250_000)
      expect(result.counts.candidates, name).toBeLessThanOrEqual(200_000)
    })
  }

  test('each fails with its own reason where it passes a bound', () => {
    const reasons = WORST_FEEDS.map(([, body]) => {
      const result = read(body)
      return result.ok ? 'read' : result.reason
    })
    // An RDATE period costs two values: 5 MiB of them passes the 250,000-value charge.
    expect(reasons).toEqual([
      'read',
      'too-many-dates',
      'too-many-dates',
      'read',
      'too-many-busy-times',
    ])
  })

  test('a weekday repeated 500 times reads as that weekday; 78 spellings are read once', () => {
    const mondays = read(
      calendar(
        vevent(
          'DTSTART:20261102T090000Z',
          'DURATION:PT1H',
          `RRULE:FREQ=WEEKLY;BYDAY=${Array.from({ length: 500 }, () => 'MO').join(',')};COUNT=2`
        )
      )
    )
    expect(mondays).toMatchObject({ ok: true, unreadRules: 0 })
    expect(mondays.ok && mondays.intervals.map((i) => new Date(i.start).toISOString())).toEqual([
      '2026-11-02T09:00:00.000Z',
      '2026-11-09T09:00:00.000Z',
    ])
    const spellings = ['MO', '+1MO', '01MO', '+01MO'].flatMap((form) =>
      ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'].map((day) => form.replace('MO', day))
    )
    const pairs = [
      ...spellings,
      ...[2, 3, 4, 5, -1, -2, -3, -4, -5].flatMap((n) =>
        ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'].map((day) => `${String(n)}${day}`)
      ),
    ].slice(0, 78)
    expect(new Set(pairs).size).toBe(78)
    const once = read(
      calendar(
        vevent(
          'DTSTART:20261102T090000Z',
          'DURATION:PT1H',
          `RRULE:FREQ=MONTHLY;BYDAY=${pairs.join(',')}`
        )
      )
    )
    expect(once).toMatchObject({ ok: true, unreadRules: 1 })
  })
})
