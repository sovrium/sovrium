/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formatIcsWallClock,
  inviteSequence,
  isKnownTimeZone,
  writeICalendarInvite,
  zoneOffsetMinutes,
} from './icalendar-invite'

/** The unfolded content lines of an iCalendar text. */
const linesOf = (ics: string): readonly string[] =>
  ics
    .replace(/\r\n[ \t]/g, '')
    .split('\r\n')
    .filter((line) => line !== '')

const STAMP = Date.UTC(2026, 9, 24, 8, 0, 0)

describe('zoneOffsetMinutes and formatIcsWallClock', () => {
  test('read Paris on winter and on summer time', () => {
    expect(zoneOffsetMinutes(Date.UTC(2026, 11, 4, 17, 30), 'Europe/Paris')).toBe(60)
    expect(zoneOffsetMinutes(Date.UTC(2027, 3, 2, 16, 30), 'Europe/Paris')).toBe(120)
    expect(formatIcsWallClock(Date.UTC(2026, 11, 4, 17, 30), 'Europe/Paris')).toBe(
      '20261204T183000'
    )
    expect(formatIcsWallClock(Date.UTC(2027, 3, 2, 16, 30), 'Europe/Paris')).toBe('20270402T183000')
  })

  test('isKnownTimeZone knows the IANA zones and nothing else', () => {
    expect(isKnownTimeZone('Europe/Paris')).toBe(true)
    expect(isKnownTimeZone('UTC')).toBe(true)
    expect(isKnownTimeZone('Europe/Lyon')).toBe(false)
    expect(isKnownTimeZone('')).toBe(false)
  })
})

describe('writeICalendarInvite', () => {
  test('a timed event is written on its zone clock, with the zone defined', () => {
    const lines = linesOf(
      writeICalendarInvite({
        uid: 'registrations-7@meetups.example',
        stampMs: STAMP,
        summary: 'Sovrium meetup Lyon',
        start: { kind: 'zoned', epochMs: Date.UTC(2026, 11, 4, 17, 30), timeZone: 'Europe/Paris' },
        end: { kind: 'zoned', epochMs: Date.UTC(2026, 11, 4, 19, 30), timeZone: 'Europe/Paris' },
        location: 'La Grange aux Girafes, 4 rue du Hibou Pressé',
      })
    )
    expect(lines[0]).toBe('BEGIN:VCALENDAR')
    expect(lines).toContain('DTSTART;TZID=Europe/Paris:20261204T183000')
    expect(lines).toContain('DTEND;TZID=Europe/Paris:20261204T203000')
    expect(lines).toContain('LOCATION:La Grange aux Girafes\\, 4 rue du Hibou Pressé')
    expect(lines).toContain('UID:registrations-7@meetups.example')
    expect(lines).toContain('BEGIN:VTIMEZONE')
    expect(lines).toContain('TZID:Europe/Paris')
    // The observance in force in December: winter time, from the October change
    expect(lines).toContain('DTSTART:20261025T030000')
    expect(lines).toContain('TZOFFSETTO:+0100')
    expect(lines.at(-1)).toBe('END:VCALENDAR')
  })

  test('a zone without offset changes is one fixed observance', () => {
    const lines = linesOf(
      writeICalendarInvite({
        uid: 'call@x',
        stampMs: STAMP,
        summary: 'Call',
        start: { kind: 'zoned', epochMs: Date.UTC(2026, 11, 7, 8), timeZone: 'UTC' },
        end: { kind: 'zoned', epochMs: Date.UTC(2026, 11, 7, 9), timeZone: 'UTC' },
      })
    )
    expect(lines).toContain('TZOFFSETFROM:+0000')
    expect(lines).toContain('DTSTART;TZID=UTC:20261207T080000')
  })

  test('an all-day event is written as dates and needs no zone', () => {
    const lines = linesOf(
      writeICalendarInvite({
        uid: 'offsite@x',
        stampMs: STAMP,
        summary: 'Offsite',
        start: { kind: 'date', date: '2026-12-03' },
        end: { kind: 'date', date: '2026-12-05' },
      })
    )
    expect(lines).toContain('DTSTART;VALUE=DATE:20261203')
    expect(lines).toContain('DTEND;VALUE=DATE:20261205')
    expect(lines).not.toContain('BEGIN:VTIMEZONE')
  })

  test('a value holding line breaks cannot add a property or a block', () => {
    const lines = linesOf(
      writeICalendarInvite({
        uid: 'w@x',
        stampMs: STAMP,
        summary: 'Workshop; config, data',
        start: { kind: 'date', date: '2026-12-10' },
        end: { kind: 'date', date: '2026-12-11' },
        description: 'Bring a laptop.\r\nATTENDEE:mailto:intruder@evil.example\nBEGIN:VALARM',
      })
    )
    expect(lines).toContain(String.raw`SUMMARY:Workshop\; config\, data`)
    expect(lines.some((line) => line.startsWith('ATTENDEE'))).toBe(false)
    expect(lines).not.toContain('BEGIN:VALARM')
  })
})

/** An instant on the Paris clock. */
const zoned = (epochMs: number) => ({ kind: 'zoned' as const, epochMs, timeZone: 'Europe/Paris' })

describe('writeICalendarInvite: status, sequence, repeats and reminders', () => {
  const friday = {
    uid: 'office-hours@example.com',
    stampMs: STAMP,
    summary: 'Friday office hours',
    start: zoned(Date.UTC(2026, 11, 4, 13)),
    end: zoned(Date.UTC(2026, 11, 4, 14)),
  }

  test('a plain invite is published with no status and a sequence counted from 2000', () => {
    const lines = linesOf(writeICalendarInvite(friday))
    expect(lines).toContain('METHOD:PUBLISH')
    expect(lines.some((line) => line.startsWith('STATUS:'))).toBe(false)
    expect(lines).toContain(`SEQUENCE:${String((STAMP - Date.UTC(2000, 0, 1)) / 1000)}`)
    expect(inviteSequence(Date.UTC(2000, 0, 1, 0, 0, 1, 999))).toBe(1)
  })

  test('a cancelled event is sent as a cancellation; a tentative one is published', () => {
    const cancelled = linesOf(writeICalendarInvite({ ...friday, status: 'CANCELLED' }))
    expect(cancelled).toContain('METHOD:CANCEL')
    expect(cancelled).toContain('STATUS:CANCELLED')
    const tentative = linesOf(writeICalendarInvite({ ...friday, status: 'TENTATIVE' }))
    expect(tentative).toContain('METHOD:PUBLISH')
    expect(tentative).toContain('STATUS:TENTATIVE')
  })

  test('a repeating event carries its rule, its skipped dates and five more years of its zone', () => {
    const lines = linesOf(
      writeICalendarInvite({
        ...friday,
        recurrence: { rule: 'FREQ=WEEKLY;BYDAY=FR' },
        exdates: [zoned(Date.UTC(2026, 11, 25, 13))],
      })
    )
    expect(lines).toContain('RRULE:FREQ=WEEKLY;BYDAY=FR')
    expect(lines).toContain('EXDATE;TZID=Europe/Paris:20261225T140000')
    expect(lines).toContain('DTSTART:20270328T020000')
    expect(lines).toContain('DTSTART:20311026T030000')
    expect(lines).not.toContain('DTSTART:20320328T020000')
    const once = linesOf(writeICalendarInvite(friday))
    expect(once).not.toContain('DTSTART:20270328T020000')
  })

  test("a rule's end shortens the zone's years, and an all-day skip is a date", () => {
    const lines = linesOf(
      writeICalendarInvite({
        ...friday,
        start: { kind: 'date', date: '2026-12-04' },
        end: { kind: 'date', date: '2026-12-05' },
        recurrence: { rule: 'FREQ=WEEKLY', untilYear: 2027 },
        exdates: [{ kind: 'date', date: '2026-12-25' }],
      })
    )
    expect(lines).toContain('EXDATE;VALUE=DATE:20261225')
    const until = linesOf(
      writeICalendarInvite({ ...friday, recurrence: { rule: 'FREQ=WEEKLY', untilYear: 2027 } })
    )
    expect(until).toContain('DTSTART:20271031T030000')
    expect(until).not.toContain('DTSTART:20280326T020000')
  })

  test('skipped dates without a rule are not written', () => {
    const lines = linesOf(
      writeICalendarInvite({ ...friday, exdates: [zoned(Date.UTC(2026, 11, 25, 13))] })
    )
    expect(lines.some((line) => line.startsWith('EXDATE'))).toBe(false)
  })

  test('each reminder is a display alarm inside the event, showing the title', () => {
    const lines = linesOf(
      writeICalendarInvite({
        ...friday,
        alarms: [
          { amount: 15, unit: 'm' },
          { amount: 2, unit: 'h' },
          { amount: 1, unit: 'd' },
        ],
      })
    )
    expect(lines.filter((line) => line.startsWith('TRIGGER:'))).toEqual([
      'TRIGGER:-PT15M',
      'TRIGGER:-PT2H',
      'TRIGGER:-P1D',
    ])
    expect(lines.filter((line) => line === 'ACTION:DISPLAY')).toHaveLength(3)
    expect(lines.indexOf('BEGIN:VALARM')).toBeGreaterThan(lines.indexOf('BEGIN:VEVENT'))
    expect(lines.lastIndexOf('END:VALARM')).toBeLessThan(lines.indexOf('END:VEVENT'))
  })

  test('a title or rule holding line breaks cannot open an alarm or add a property', () => {
    const lines = linesOf(
      writeICalendarInvite({
        ...friday,
        summary: 'Hours\r\nBEGIN:VALARM',
        recurrence: { rule: 'FREQ=WEEKLY\r\nATTENDEE:mailto:x@evil.example' },
      })
    )
    expect(lines).not.toContain('BEGIN:VALARM')
    expect(lines.some((line) => line.startsWith('ATTENDEE'))).toBe(false)
  })
})
