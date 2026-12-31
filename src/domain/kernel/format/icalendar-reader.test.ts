/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { writeICalendar } from './icalendar'
import { parseIcsDuration, readICalendar, unescapeIcsText } from './icalendar-reader'
import { dayInZone } from './icalendar-zones'

const calendar = (...lines: readonly string[]): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR', ''].join('\r\n')

const event = (...lines: readonly string[]): readonly string[] => [
  'BEGIN:VEVENT',
  ...lines,
  'END:VEVENT',
]

describe('reader', () => {
  test('a body with no VCALENDAR is not a calendar', () => {
    expect(readICalendar('<!doctype html><title>Sign in</title>')).toEqual({
      ok: false,
      reason: 'not-a-calendar',
    })
  })

  test('unfolds, unescapes, accepts LF and a BOM, and reads quoted parameters', () => {
    const body = `\uFEFF${calendar(
      ...event(
        'UID:a@example.com',
        'SUMMARY:Atelier\\, puis',
        '\tdéjeuner',
        'DESCRIPTION:Bring: laptop\\; badge\\nRoom: C:\\\\atelier',
        'LOCATION;ALTREP="http://example.com/a;b:c":Studio B\\, 2nd floor',
        'DTSTART:20261103T090000Z'
      )
    ).replace(/\r\n/g, '\n')}`
    const read = readICalendar(body)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const [only] = read.events
    expect(only?.summary).toBe('Atelier, puisdéjeuner')
    expect(only?.description).toBe('Bring: laptop; badge\nRoom: C:\\atelier')
    expect(only?.location).toBe('Studio B, 2nd floor')
  })

  test('reads a TZID time as its UTC instant, and an unknown TZID in the default zone', () => {
    const read = readICalendar(
      calendar(
        ...event('UID:paris', 'DTSTART;TZID=Europe/Paris:20261103T093000'),
        ...event('UID:windows', 'DTSTART;TZID=Romance Standard Time:20260703T093000'),
        ...event('UID:floating', 'DTSTART:20260703T093000')
      ),
      { defaultTimeZone: 'Europe/Paris' }
    )
    if (!read.ok) throw new Error('not read')
    const starts = read.events.map((e) => (e.start.kind === 'date-time' ? e.start.epochMs : 0))
    expect(starts.map((ms) => new Date(ms).toISOString())).toEqual([
      '2026-11-03T08:30:00.000Z',
      '2026-07-03T07:30:00.000Z',
      '2026-07-03T07:30:00.000Z',
    ])
  })

  test('DTEND wins over DURATION; DURATION alone adds; neither gives a day or no end', () => {
    const read = readICalendar(
      calendar(
        ...event('UID:a', 'DTSTART:20261103T090000Z', 'DTEND:20261103T100000Z', 'DURATION:PT5H'),
        ...event('UID:b', 'DTSTART:20261103T090000Z', 'DURATION:PT1H30M'),
        ...event('UID:c', 'DTSTART;VALUE=DATE:20261216'),
        ...event('UID:d', 'DTSTART:20261103T090000Z'),
        ...event('UID:e', 'DTSTART;VALUE=DATE:20261216', 'DURATION:P3D')
      )
    )
    if (!read.ok) throw new Error('not read')
    const [a, b, c, d, e] = read.events
    expect(a?.end).toEqual({
      kind: 'date-time',
      epochMs: Date.UTC(2026, 10, 3, 10),
      timeZone: 'UTC',
    })
    expect(b?.end).toEqual({
      kind: 'date-time',
      epochMs: Date.UTC(2026, 10, 3, 10, 30),
      timeZone: 'UTC',
    })
    expect(c?.end).toEqual({ kind: 'date', date: '2026-12-17' })
    expect(d?.end).toBeUndefined()
    expect(e?.end).toEqual({ kind: 'date', date: '2026-12-19' })
  })

  test('skips VTIMEZONE and VALARM content, flags RRULE and RECURRENCE-ID, counts malformed', () => {
    const read = readICalendar(
      calendar(
        'BEGIN:VTIMEZONE',
        'TZID:Europe/Paris',
        'BEGIN:VEVENT',
        'UID:inside-timezone',
        'DTSTART:20261103T090000Z',
        'END:VEVENT',
        'END:VTIMEZONE',
        ...event(
          'UID:series',
          'DTSTART:20261102T080000Z',
          'RRULE:FREQ=WEEKLY',
          'BEGIN:VALARM',
          'SUMMARY:alarm text',
          'END:VALARM'
        ),
        ...event('UID:series', 'RECURRENCE-ID:20261109T080000Z', 'DTSTART:20261110T080000Z'),
        ...event('UID:broken', 'DTSTART:2026-11-03'),
        ...event('UID:negative', 'DTSTART:20261103T090000Z', 'DURATION:-PT1H')
      )
    )
    if (!read.ok) throw new Error('not read')
    expect(read.events.map((e) => [e.uid, e.summary, e.recurring, e.overridesOccurrence])).toEqual([
      ['series', undefined, true, false],
      ['series', undefined, false, true],
    ])
    expect(read.malformed).toBe(2)
  })

  test('only the first VCALENDAR is read', () => {
    const read = readICalendar(
      calendar(...event('UID:first', 'DTSTART:20261103T090000Z')) +
        calendar(...event('UID:second', 'DTSTART:20261103T090000Z'))
    )
    if (!read.ok) throw new Error('not read')
    expect(read.events.map((e) => e.uid)).toEqual(['first'])
  })

  test('round-trips what the writer writes', () => {
    const written = writeICalendar({
      name: 'Leave',
      events: [
        {
          uid: 'leave-1@example.com',
          stampMs: 0,
          start: { kind: 'date', date: '2026-11-12' },
          end: { kind: 'date', date: '2026-11-13' },
          summary: `Congé — sécurité, premiers secours; ${'long '.repeat(20)}`,
        },
      ],
    })
    const read = readICalendar(written)
    if (!read.ok) throw new Error('not read')
    expect(read.events[0]?.summary).toBe(
      `Congé — sécurité, premiers secours; ${'long '.repeat(20)}`
    )
  })
})

describe('reader, on hostile input', () => {
  test('a day or a date-time that is not on the calendar is malformed, never rolled over or moved', () => {
    const read = readICalendar(
      calendar(
        ...event('UID:feb-30', 'DTSTART;VALUE=DATE:20260230'),
        ...event('UID:month-13', 'DTSTART:20261301T090000Z'),
        ...event('UID:year-50', 'DTSTART:00500101T000000Z'),
        ...event('UID:leap-day', 'DTSTART;VALUE=DATE:20280229')
      )
    )
    if (!read.ok) throw new Error('not read')
    expect(read.events.map((e) => e.uid)).toEqual(['year-50', 'leap-day'])
    expect(read.malformed).toBe(2)
    // Year 50 is year 50, not 1950 as `Date.UTC` would read it.
    const year50 = read.events[0]?.start
    expect(year50?.kind === 'date-time' && new Date(year50.epochMs).toISOString()).toBe(
      '0050-01-01T00:00:00.000Z'
    )
  })

  test('a line with no colon outside quotes is not a property; a quoted colon is not the value', () => {
    const read = readICalendar(
      calendar(
        ...event(
          'UID:quoted',
          'X-OPEN;P="never closed:20261103T090000Z',
          'LOCATION;X-A="a:b";X-B=c:Studio',
          'DTSTART:20261103T090000Z'
        )
      )
    )
    if (!read.ok) throw new Error('not read')
    expect(read.events[0]?.location).toBe('Studio')
  })

  test('reads a feed of 50 000 events and a line of 200 000 parameters in linear time', () => {
    const many = Array.from({ length: 50_000 }, (_, index) =>
      event(`UID:e-${index}`, 'DTSTART:20261103T090000Z')
    ).flat()
    const wide = `X-WIDE${';A=b'.repeat(200_000)}:value`
    const read = readICalendar(calendar(...many, ...event('UID:wide', wide, 'DTSTART:20261103')))
    if (!read.ok) throw new Error('not read')
    expect(read.events).toHaveLength(50_001)
  })
})

describe('helpers', () => {
  test('durations', () => {
    expect(parseIcsDuration('P1W')).toBe(604_800)
    expect(parseIcsDuration('P1DT2H3M4S')).toBe(93_784)
    expect(parseIcsDuration('-PT1H')).toBeUndefined()
    expect(parseIcsDuration('P')).toBeUndefined()
    expect(parseIcsDuration('PT')).toBeUndefined()
  })

  test('unescape reads \\N as a line break', () => {
    expect(unescapeIcsText('a\\Nb')).toBe('a\nb')
  })

  test('the day of an instant in a zone', () => {
    expect(dayInZone(Date.UTC(2026, 10, 3, 23, 30), 'Europe/Paris')).toBe('2026-11-04')
    expect(dayInZone(Date.UTC(2026, 10, 3, 23, 30), 'Not/AZone')).toBe('2026-11-03')
  })
})

/** A test's counter of the zone formatters a read builds, by zone. */
const formatterCounter = () => {
  const built = new Map<string, number>()
  return {
    count: (zone: string) => built.set(zone, (built.get(zone) ?? 0) + 1),
    of: (zone: string) => built.get(zone) ?? 0,
    zones: () => [...built.keys()],
  }
}

describe('reader, the cost of local times', () => {
  test('20,000 events in one zone and 20,000 floating ones build at most two formatters per zone', () => {
    const zoned = Array.from({ length: 20_000 }, (_, index) =>
      event(
        `DTSTART;TZID=Asia/Kathmandu:2027${String(1 + (index % 12)).padStart(2, '0')}01T090000`,
        `DTEND;TZID=Asia/Kathmandu:2027${String(1 + (index % 12)).padStart(2, '0')}01T093000`
      )
    ).flat()
    const floating = Array.from({ length: 20_000 }, (_, index) =>
      event(`DTSTART:2027${String(1 + (index % 12)).padStart(2, '0')}02T090000`, 'DURATION:PT30M')
    ).flat()
    const built = formatterCounter()
    const result = readICalendar(calendar(...zoned, ...floating), {
      defaultTimeZone: 'Pacific/Chatham',
      onFormatterBuilt: built.count,
    })
    expect(result.ok && result.events.length).toBe(40_000)
    expect(built.of('Asia/Kathmandu')).toBeLessThanOrEqual(2)
    expect(built.of('Pacific/Chatham')).toBeLessThanOrEqual(2)
  })

  test('after 1,000 names that are not zones, a real zone still builds at most two formatters, and no formatter is built for a name that is not a zone', () => {
    const garbage = Array.from({ length: 1000 }, (_, index) =>
      event(`DTSTART;TZID=Not/A-Zone-${String(index)}:20270101T090000`, 'DURATION:PT1H')
    ).flat()
    const garbageBuilt = formatterCounter()
    readICalendar(calendar(...garbage), {
      defaultTimeZone: 'UTC',
      onFormatterBuilt: garbageBuilt.count,
    })
    const anchorage = Array.from({ length: 2000 }, (_, index) =>
      event(
        `DTSTART;TZID=America/Anchorage:2027${String(1 + (index % 12)).padStart(2, '0')}03T090000`,
        'DURATION:PT30M'
      )
    ).flat()
    const built = formatterCounter()
    const result = readICalendar(calendar(...anchorage), {
      defaultTimeZone: 'UTC',
      onFormatterBuilt: built.count,
    })
    expect(result.ok && result.events.length).toBe(2000)
    expect(built.of('America/Anchorage')).toBeLessThanOrEqual(2)
    expect(garbageBuilt.of('Not/A-Zone-0') + built.of('Not/A-Zone-0')).toBe(0)
    expect(
      [...garbageBuilt.zones(), ...built.zones()].some((zone) => zone.startsWith('Not/'))
    ).toBe(false)
  })

  test('a zone Intl does not know is read in the default zone, and its check is kept too', () => {
    const result = readICalendar(
      calendar(...event('DTSTART;TZID=Eastern Standard Time:20270101T090000', 'DURATION:PT1H')),
      { defaultTimeZone: 'UTC' }
    )
    expect(result.ok && result.events[0]?.start).toEqual({
      kind: 'date-time',
      epochMs: Date.parse('2027-01-01T09:00:00Z'),
      timeZone: 'UTC',
    })
  })
})
