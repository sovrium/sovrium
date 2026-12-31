/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { escapeIcsText, foldIcsLine, formatIcsUtc, nextDay, writeICalendar } from './icalendar'

describe('writer', () => {
  test('escapes backslash, semicolon, comma and every line break', () => {
    expect(escapeIcsText('a\\b;c,d\ne\r\nf\rg: h')).toBe('a\\\\b\\;c\\,d\\ne\\nf\\ng: h')
  })

  test('folds at 75 octets without splitting a UTF-8 sequence', () => {
    const line = `SUMMARY:${'é'.repeat(60)}`
    const folded = foldIcsLine(line)
    const parts = folded.split('\r\n')
    expect(parts.length).toBeGreaterThan(1)
    parts.forEach((part) => expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75))
    parts.slice(1).forEach((part) => expect(part.startsWith(' ')).toBe(true))
    expect(folded.replace(/\r\n /g, '')).toBe(line)
  })

  test('folds a long line of mixed widths in linear time, every line within 75 octets', () => {
    const line = `DESCRIPTION:${'a€😀é'.repeat(100_000)}`
    const folded = foldIcsLine(line)
    const parts = folded.split('\r\n')
    expect(parts.every((part) => new TextEncoder().encode(part).length <= 75)).toBe(true)
    expect(folded.replace(/\r\n /g, '')).toBe(line)
  })

  test('moves a day across months and years, a year below 100 included', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01')
    expect(nextDay('2028-02-28')).toBe('2028-02-29')
    expect(nextDay('0050-12-31')).toBe('0051-01-01')
  })

  test('leaves a short line alone', () => {
    expect(foldIcsLine('VERSION:2.0')).toBe('VERSION:2.0')
  })

  test('writes an instant in UTC with seconds and no sub-seconds', () => {
    expect(formatIcsUtc(Date.UTC(2026, 10, 3, 9, 5, 7, 999))).toBe('20261103T090507Z')
  })

  test('writes the calendar header, a timed and an all-day event in order', () => {
    const body = writeICalendar({
      name: 'Atelier, meetings',
      events: [
        {
          uid: 'meetings-1@example.com',
          stampMs: Date.UTC(2026, 9, 17, 8),
          start: { kind: 'date-time', epochMs: Date.UTC(2026, 10, 3, 9) },
          end: { kind: 'date-time', epochMs: Date.UTC(2026, 10, 3, 10) },
          summary: 'Kick-off',
          description: '',
        },
        {
          uid: 'leave-2@example.com',
          stampMs: Date.UTC(2026, 9, 17, 8),
          start: { kind: 'date', date: '2026-12-21' },
          end: { kind: 'date', date: '2027-01-01' },
        },
      ],
    })
    expect(body.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(body.split('\r\n').slice(0, 9)).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Sovrium//Calendar Feed//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'NAME:Atelier\\, meetings',
      'X-WR-CALNAME:Atelier\\, meetings',
      'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
      'X-PUBLISHED-TTL:PT1H',
    ])
    expect(body).toContain(
      [
        'BEGIN:VEVENT',
        'UID:meetings-1@example.com',
        'DTSTAMP:20261017T080000Z',
        'DTSTART:20261103T090000Z',
        'DTEND:20261103T100000Z',
        'SUMMARY:Kick-off',
        'LAST-MODIFIED:20261017T080000Z',
        'END:VEVENT',
      ].join('\r\n')
    )
    expect(body).toContain('DTSTART;VALUE=DATE:20261221\r\nDTEND;VALUE=DATE:20270101\r\n')
    expect(body).not.toContain('DESCRIPTION')
  })

  test('a place is text-escaped and a link is written as a URI, both omitted when empty', () => {
    const body = writeICalendar({
      name: 'meetings',
      events: [
        {
          uid: 'meetings-1@example.com',
          stampMs: 0,
          start: { kind: 'date-time', epochMs: 0 },
          location: 'Salle Rivoli, 2e étage',
          url: 'https://meet.example.com/a,b;c',
        },
        { uid: 'meetings-2@example.com', stampMs: 0, start: { kind: 'date', date: '2026-11-12' } },
      ],
    })
    expect(body).toContain('LOCATION:Salle Rivoli\\, 2e étage\r\n')
    expect(body).toContain('URL:https://meet.example.com/a,b;c\r\n')
    expect(body.match(/LOCATION:/g)).toHaveLength(1)
    expect(body.match(/URL:/g)).toHaveLength(1)
  })

  test('the day after crosses a year', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01')
  })
})
