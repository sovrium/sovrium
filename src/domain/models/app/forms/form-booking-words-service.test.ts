/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_BOOKING_UI_STRINGS } from '../languages/interpreter-ui-strings-form-booking'
import {
  bookingCancelledMail,
  bookingConfirmedMail,
  bookingDateLabel,
  bookingDurationText,
  bookingEventUid,
  bookingIcs,
  bookingMonthLabel,
  bookingMovedMail,
  bookingSequence,
  bookingTimeLabel,
  fillBookingWords,
  type BookingWords,
} from './form-booking-words-service'

const START = Date.parse('2026-10-26T08:00:00Z')
const END = Date.parse('2026-10-26T08:30:00Z')
const wordsIn =
  (lang: 'en' | 'fr'): BookingWords =>
  (key, values = {}) =>
    fillBookingWords(FORM_BOOKING_UI_STRINGS[key]?.[lang] ?? key, values)
const english = wordsIn('en')
const french = wordsIn('fr')

/** An address as the HTML part links it. */
const anchor = (href: string): string => `<a href="${href}">${href}</a>`

const facts = {
  title: 'Book a consultation',
  start: START,
  end: END,
  zone: 'America/New_York',
  link: 'https://example.org/forms/consultation/booking/abc',
  formUrl: 'https://example.org/forms/consultation',
}

describe('booking words', () => {
  test('writes a date and a time in the zone and the language', () => {
    expect(bookingDateLabel(START, 'America/New_York')).toBe('Monday 26 October 2026')
    expect(bookingDateLabel(START, 'America/New_York', 'fr')).toBe('lundi 26 octobre 2026')
    expect(bookingTimeLabel(START, 'America/New_York')).toBe('04:00')
    expect(bookingTimeLabel(START, 'Europe/Paris')).toBe('09:00')
    expect(bookingMonthLabel(2026, 10)).toBe('October 2026')
  })

  test('writes a length in words', () => {
    expect(bookingDurationText(30, english)).toBe('30 minutes')
    expect(bookingDurationText(60, english)).toBe('1 hour')
    expect(bookingDurationText(90, english)).toBe('1 hour 30 minutes')
    expect(bookingDurationText(120, english)).toBe('2 hours')
    expect(bookingDurationText(60, french)).toBe('1 heure')
    expect(bookingDurationText(90, french)).toBe('1 heure 30')
  })

  test('confirms a booking with the link and nothing the visitor typed', () => {
    const mail = bookingConfirmedMail(facts, english)
    expect(mail.subject).toBe('Booked: Book a consultation, Monday 26 October 2026 at 04:00')
    expect(mail.text.split('\n\n')).toEqual([
      'Your booking is confirmed.',
      'Book a consultation',
      'Monday 26 October 2026 at 04:00 (America/New_York), 30 minutes.',
      'To cancel it or choose another time, use this private link: https://example.org/forms/consultation/booking/abc',
      'Keep this email: the link is yours alone and stops working at the start of the booking.',
      'Open the attached event to add it to your calendar.',
    ])
    expect(bookingConfirmedMail({ ...facts, untilMinutes: 120 }, english).text).toContain(
      'stops working 2 hours before the start.'
    )
  })

  test('writes the French mails as vous', () => {
    const mail = bookingConfirmedMail({ ...facts, lang: 'fr' }, french)
    expect(mail.subject).toBe(
      'Rendez-vous réservé : Book a consultation, le lundi 26 octobre 2026 à 04:00'
    )
    expect(mail.text).toContain('Le lundi 26 octobre 2026 à 04:00 (America/New_York), 30 minutes.')
  })

  test('says where a booking moved from, and which one was cancelled', () => {
    const moved = bookingMovedMail(
      { ...facts, start: START + 5_400_000, end: END + 5_400_000, previousStart: START },
      english
    )
    expect(moved.subject).toBe('Moved: Book a consultation, now Monday 26 October 2026 at 05:30')
    expect(moved.text).toContain(
      'Now Monday 26 October 2026 at 05:30 (America/New_York), 30 minutes. It was Monday 26 October 2026 at 04:00.'
    )
    const cancelled = bookingCancelledMail(facts, english)
    expect(cancelled.subject).toBe(
      'Cancelled: Book a consultation, Monday 26 October 2026 at 04:00'
    )
    expect(cancelled.text).not.toContain('/booking/')
  })

  test('escapes every value in the HTML part and keeps the subject on one line', () => {
    const mail = bookingConfirmedMail({ ...facts, title: 'A <b>\r\nconsultation' }, english)
    expect(mail.html).not.toContain('<b>')
    expect(mail.subject).not.toMatch(/[\r\n]/)
  })

  test('links the private link and the form address in the HTML part only', () => {
    const link = facts.link
    const confirmed = bookingConfirmedMail(facts, english)
    expect(confirmed.html).toContain(anchor(link))
    expect(confirmed.text).not.toContain('<a ')
    const moved = bookingMovedMail({ ...facts, previousStart: START }, english)
    expect(moved.html).toContain(anchor(link))
    const cancelled = bookingCancelledMail(
      { ...facts, formUrl: 'https://example.org/forms/a&b' },
      english
    )
    expect(cancelled.html).toContain(anchor('https://example.org/forms/a&amp;b'))
    expect(cancelled.text).toContain('To book another time: https://example.org/forms/a&b')
    expect(cancelled.text).not.toContain('<a ')
  })

  test('writes the event in UTC, without the link, cancelling the same UID', () => {
    const uid = bookingEventUid({
      recordId: '7',
      table: 'bookings',
      form: 'consultation',
      host: 'example.org',
    })
    const event = {
      uid,
      sequence: 1,
      stampMs: START,
      start: START,
      end: END,
      summary: 'Book a consultation',
      description: 'Manage this booking from the link in your confirmation email.',
    }
    const published = bookingIcs({ ...event, cancelled: false }).split('\r\n')
    expect(published).toContain('METHOD:PUBLISH')
    expect(published).toContain('UID:7.bookings.consultation@example.org')
    expect(published).toContain('SEQUENCE:1')
    expect(published).toContain('DTSTART:20261026T080000Z')
    expect(published).toContain('STATUS:CONFIRMED')
    expect(published.some((line) => /^(ORGANIZER|ATTENDEE)/.test(line))).toBe(false)
    const cancelled = bookingIcs({ ...event, cancelled: true }).split('\r\n')
    expect(cancelled).toContain('METHOD:CANCEL')
    expect(cancelled).toContain('STATUS:CANCELLED')
  })

  test('names the app as organizer, never an attendee, and counts the sequence across moves', () => {
    const lines = bookingIcs({
      uid: 'u',
      sequence: 0,
      stampMs: START,
      start: START,
      end: END,
      summary: 'Book',
      description: 'Manage',
      cancelled: false,
      organizer: { name: 'Clinic "Lumen"', email: 'noreply@example.org' },
    }).split('\r\n')
    expect(lines).toContain('ORGANIZER;CN="Clinic Lumen":mailto:noreply@example.org')
    expect(lines.some((line) => line.startsWith('ATTENDEE'))).toBe(false)
    // Booked, moved twice, then cancelled.
    expect([
      bookingSequence('confirmed', 0),
      bookingSequence('moved', 1),
      bookingSequence('moved', 2),
      bookingSequence('cancelled', 2),
    ]).toEqual([0, 1, 2, 3])
  })
})
