/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DateTime, Option } from 'effect'
import { readBusyIntervals } from '@/domain/kernel/format/icalendar-busy'
import {
  appointmentRulesOf,
  calendarDateParts,
  candidateSlots,
  clearOfBusy,
  datesBetween,
  freeSlots,
  freeSlotsInWindow,
  bookingFormNames,
  formsBookingInto,
  MAX_SLOT_CANDIDATES,
  offeredSlotAt,
  slotView,
  utcInstantText,
} from './form-appointment-slot-service'
import type { AppointmentField } from './fields/appointment'

const WORKDAY = [
  { from: '09:00', to: '12:00' },
  { from: '14:00', to: '17:00' },
]

const question = (changes: Partial<AppointmentField> = {}): AppointmentField => ({
  kind: 'appointment',
  name: 'slot',
  bind: { start: 'starts_at', end: 'ends_at', seat: 'seat', status: 'status' },
  email: 'email',
  timezone: 'Europe/Paris',
  duration: '30m',
  bufferAfter: '15m',
  weeklyHours: { monday: WORKDAY, tuesday: WORKDAY, wednesday: WORKDAY },
  ...changes,
})

const rulesOf = (changes: Partial<AppointmentField> = {}) => appointmentRulesOf(question(changes))!

const zone = (name: string) => Option.getOrThrow(DateTime.zoneMakeNamed(name))
const at = (iso: string): number => DateTime.toEpochMillis(DateTime.makeUnsafe(iso))

/** Wednesday 21 October 2026, 08:00 UTC: 10:00 in Paris. */
const NOW = at('2026-10-21T08:00:00Z')

const views = (rules: ReturnType<typeof rulesOf>, dates: readonly string[], shown: string) =>
  candidateSlots(rules, dates).map((slot) => slotView(slot, zone(shown)))

describe('appointment slots', () => {
  test('lays a Monday of two stretches end to end, a slot and its buffer every 45 minutes', () => {
    expect(views(rulesOf(), ['2026-10-26'], 'Europe/Paris').map((slot) => slot.time)).toEqual([
      '09:00',
      '09:45',
      '10:30',
      '11:15',
      '14:00',
      '14:45',
      '15:30',
      '16:15',
    ])
    expect(views(rulesOf(), ['2026-10-26'], 'Europe/Paris')[0]).toEqual({
      start: '2026-10-26T08:00:00Z',
      end: '2026-10-26T08:30:00Z',
      date: '2026-10-26',
      time: '09:00',
      offset: '+01:00',
    })
  })

  test('holds four real hours and eight slots on the night the clocks go back', () => {
    const rules = rulesOf({
      bufferAfter: '0m',
      weeklyHours: { sunday: [{ from: '01:00', to: '04:00' }] },
    })
    expect(
      views(rules, ['2026-10-25'], 'Europe/Paris').map((slot) => [
        slot.start,
        slot.time,
        slot.offset,
      ])
    ).toEqual([
      ['2026-10-24T23:00:00Z', '01:00', '+02:00'],
      ['2026-10-24T23:30:00Z', '01:30', '+02:00'],
      ['2026-10-25T00:00:00Z', '02:00', '+02:00'],
      ['2026-10-25T00:30:00Z', '02:30', '+02:00'],
      ['2026-10-25T01:00:00Z', '02:00', '+01:00'],
      ['2026-10-25T01:30:00Z', '02:30', '+01:00'],
      ['2026-10-25T02:00:00Z', '03:00', '+01:00'],
      ['2026-10-25T02:30:00Z', '03:30', '+01:00'],
    ])
  })

  test('holds two real hours and four slots on the night the clocks go forward', () => {
    const rules = rulesOf({
      bufferAfter: '0m',
      weeklyHours: { sunday: [{ from: '01:00', to: '04:00' }] },
    })
    expect(views(rules, ['2027-03-28'], 'Europe/Paris').map((slot) => slot.time)).toEqual([
      '01:00',
      '01:30',
      '03:00',
      '03:30',
    ])
  })

  test('opens a stretch starting in the skipped hour one hour later', () => {
    const rules = rulesOf({
      timezone: 'America/New_York',
      bufferAfter: '0m',
      weeklyHours: {},
      dateOverrides: [{ date: '2027-03-14', hours: [{ from: '02:30', to: '04:00' }] }],
    })
    expect(views(rules, ['2027-03-14'], 'America/New_York')).toEqual([
      {
        start: '2027-03-14T07:30:00Z',
        end: '2027-03-14T08:00:00Z',
        date: '2027-03-14',
        time: '03:30',
        offset: '-04:00',
      },
    ])
  })

  test('replaces a weekday by its override, and closes a date overridden with no stretch', () => {
    const rules = rulesOf({
      dateOverrides: [
        { date: '2026-10-27', hours: [] },
        { date: '2026-10-31', hours: [{ from: '10:00', to: '11:00' }] },
      ],
    })
    expect(candidateSlots(rules, ['2026-10-27'])).toEqual([])
    expect(views(rules, ['2026-10-31'], 'Europe/Paris').map((slot) => slot.time)).toEqual(['10:00'])
  })

  test('considers at most 8,928 candidates over 31 dates of five-minute slots', () => {
    const allDay = [{ from: '00:00', to: '24:00' }]
    const rules = rulesOf({
      duration: '5m',
      bufferAfter: '0m',
      timezone: 'UTC',
      weeklyHours: {
        monday: allDay,
        tuesday: allDay,
        wednesday: allDay,
        thursday: allDay,
        friday: allDay,
        saturday: allDay,
        sunday: allDay,
      },
    })
    const dates = datesBetween('2026-11-02', '2026-12-02')
    expect(dates).toHaveLength(31)
    expect(candidateSlots(rules, dates)).toHaveLength(MAX_SLOT_CANDIDATES)
    expect(candidateSlots(rules, [...dates, '2026-12-03'])).toHaveLength(MAX_SLOT_CANDIDATES)
  })

  test('offers nothing inside the notice, and excludes a start exactly at the horizon', () => {
    const rules = rulesOf({ horizon: '7d' })
    const starts = freeSlots(
      rules,
      candidateSlots(rules, datesBetween('2026-10-21', '2026-10-28')),
      [],
      NOW
    ).map((slot) => utcInstantText(slot.start))
    expect(starts[0]).toBe('2026-10-21T12:00:00Z')
    expect(starts.at(-1)).toBe('2026-10-27T15:15:00Z')
    expect(starts).not.toContain('2026-10-28T08:00:00Z')
  })

  test('counts a row an operator wrote off the grid against every slot it overlaps', () => {
    const rules = rulesOf()
    const occupied = [{ start: at('2026-10-26T08:15:00Z'), end: at('2026-10-26T08:45:00Z') }]
    const starts = freeSlots(rules, candidateSlots(rules, ['2026-10-26']), occupied, NOW).map(
      (slot) => utcInstantText(slot.start)
    )
    // 08:00 keeps its 15 minutes after until 08:45, which the row holds; 08:45 is clear.
    expect(starts).not.toContain('2026-10-26T08:00:00Z')
    expect(starts).toContain('2026-10-26T08:45:00Z')
    // A slot of two places stays offered while only one row overlaps it.
    expect(
      freeSlots(rulesOf({ capacity: 2 }), candidateSlots(rules, ['2026-10-26']), occupied, NOW)
    ).toHaveLength(8)
  })

  test('answers a visitor’s window in her zone, a slot past her midnight on her next date', () => {
    const rules = rulesOf({ dateOverrides: [{ date: '2026-10-27', hours: [] }] })
    const tokyo = freeSlotsInWindow(
      rules,
      { from: '2026-10-27', to: '2026-10-27', zone: zone('Asia/Tokyo') },
      { occupied: [], now: NOW }
    ).map((slot) => slotView(slot, zone('Asia/Tokyo')))
    expect(tokyo).toEqual([
      {
        start: '2026-10-26T15:15:00Z',
        end: '2026-10-26T15:45:00Z',
        date: '2026-10-27',
        time: '00:15',
        offset: '+09:00',
      },
    ])
  })

  test('re-derives a submitted start: on the grid and free, or nothing', () => {
    const rules = rulesOf()
    const facts = { occupied: [], now: NOW }
    expect(offeredSlotAt(rules, at('2026-10-26T08:00:00Z'), facts)).toEqual({
      start: at('2026-10-26T08:00:00Z'),
      end: at('2026-10-26T08:30:00Z'),
    })
    expect(offeredSlotAt(rules, at('2026-10-26T08:10:00Z'), facts)).toBeUndefined()
    expect(offeredSlotAt(rules, at('2026-10-21T09:15:00Z'), facts)).toBeUndefined()
    expect(offeredSlotAt(rules, at('2026-12-21T08:00:00Z'), facts)).toBeUndefined()
  })

  test('reads only real calendar dates', () => {
    expect(calendarDateParts('2026-02-30')).toBeUndefined()
    expect(calendarDateParts('26/10/2026')).toBeUndefined()
    expect(calendarDateParts('2026-10-26')).toEqual({ year: 2026, month: 10, day: 26 })
  })

  test('names the forms booking into a table, and only those', () => {
    const forms = [
      { name: 'consultation', submitTo: { table: 'bookings' }, fields: [{ kind: 'appointment' }] },
      { name: 'feedback', submitTo: { table: 'bookings' }, fields: [{ kind: 'table-field' }] },
      { name: 'class', submitTo: { table: 'classes' }, fields: [{ kind: 'appointment' }] },
    ]
    expect(formsBookingInto(forms, 'bookings')).toEqual(['consultation'])
    expect(formsBookingInto(undefined, 'bookings')).toEqual([])
    // Whatever the table: a form that moved still names the bookings it made before.
    expect(bookingFormNames(forms)).toContain('consultation')
    expect(bookingFormNames(undefined)).toEqual([])
  })

  test('filters the window before the cap: 31 dates of five-minute slots keep their last date', () => {
    const allDay = [{ from: '00:00', to: '24:00' }]
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    const rules = rulesOf({
      duration: '5m',
      bufferAfter: '0m',
      minimumNotice: '0m',
      weeklyHours: Object.fromEntries(days.map((day) => [day, allDay])),
    })
    const slots = freeSlotsInWindow(
      rules,
      { from: '2026-11-02', to: '2026-12-02', zone: zone('Europe/Paris') },
      { occupied: [], now: NOW }
    ).map((slot) => slotView(slot, zone('Europe/Paris')))
    expect(slots).toHaveLength(MAX_SLOT_CANDIDATES)
    expect(slots.at(-1)).toEqual(expect.objectContaining({ date: '2026-12-02', time: '23:55' }))
  })
})

const monday = (time: string) => at(`2026-10-26T${time}:00Z`)
const busy = (from: string, to: string) => ({ start: monday(from), end: monday(to) })
const startsWith = (spans: Parameters<typeof clearOfBusy>[2]) =>
  clearOfBusy(rulesOf(), candidateSlots(rulesOf(), ['2026-10-26']), spans).map((slot) =>
    utcInstantText(slot.start)
  )

describe('busy times', () => {
  test('a busy time hides each slot whose span with its buffer overlaps it, ends half-open', () => {
    // Paris is UTC+01:00 on 26 October: 09:00 is 08:00Z, and its span with the buffer ends at 08:45Z.
    expect(
      startsWith([
        busy('08:10', '08:50'),
        // ends where 10:30 starts, and starts where 11:15's buffer ends
        busy('09:15', '09:30'),
        busy('11:00', '11:30'),
        // inside 14:00's buffer after
        busy('13:35', '13:40'),
      ])
    ).toEqual([
      '2026-10-26T09:30:00Z',
      '2026-10-26T10:15:00Z',
      '2026-10-26T13:45:00Z',
      '2026-10-26T14:30:00Z',
      '2026-10-26T15:15:00Z',
    ])
  })

  test('a busy time hides a slot whatever its capacity, and overlapping ones merge', () => {
    const rules = rulesOf({ capacity: 3 })
    const slots = clearOfBusy(rules, candidateSlots(rules, ['2026-10-26']), [
      busy('08:00', '08:20'),
      busy('08:10', '09:40'),
      busy('09:40', '09:40'),
    ])
    expect(slots.map((slot) => utcInstantText(slot.start))[0]).toBe('2026-10-26T10:15:00Z')
  })

  test('a submitted start on a busy time is not offered', () => {
    const facts = { occupied: [], now: NOW, busy: [busy('08:10', '08:50')] }
    expect(offeredSlotAt(rulesOf(), monday('08:00'), facts)).toBeUndefined()
    expect(offeredSlotAt(rulesOf(), monday('09:30'), facts)?.start).toBe(monday('09:30'))
  })
})

describe('busy times merged by the reader', () => {
  test('merged and unmerged busy times of a mixed feed hide exactly the same slots', () => {
    const body = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART:20261026T080500Z',
      'DTEND:20261026T082000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20261026T081500Z',
      'DTEND:20261026T090000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20261026T090000Z',
      'DTEND:20261026T091500Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20261026T133500Z',
      'DTEND:20261026T134000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20261026T080000Z',
      'DTEND:20261026T080000Z',
      'RRULE:FREQ=DAILY;COUNT=3',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const read = readBusyIntervals(body, {
      zone: 'Europe/Paris',
      window: { from: at('2026-10-25T00:00:00Z'), to: at('2026-10-28T00:00:00Z') },
    })
    const unmerged = [
      busy('08:05', '08:20'),
      busy('08:15', '09:00'),
      busy('09:00', '09:15'),
      busy('13:35', '13:40'),
    ]
    expect(read.ok && read.intervals.length).toBeLessThan(unmerged.length)
    expect(startsWith(read.ok ? read.intervals : [])).toEqual(startsWith(unmerged))
  })
})
