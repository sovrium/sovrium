/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a booking says about itself: its date, time and length in words, the
 * three mails a visitor receives (confirmed, moved, cancelled), and the event
 * file they carry.
 *
 * A mail holds the fixed words of the interpreter catalogue, the form's title,
 * the dates, the private link and the form's address, nothing the visitor
 * typed. Every value is escaped in the HTML part, and the subject holds no line
 * break. The event never holds the link: a calendar copies its events to other
 * services, and the token would travel with them.
 */

import { escapeIcsText, foldIcsLine, formatIcsUtc } from '@/domain/kernel/format/icalendar'
import { escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'

/**
 * A catalogue word in the visitor's language (`booking.*` keys of the
 * interpreter catalogue, renames included), its `{placeholders}` filled.
 */
export type BookingWords = (key: string, values?: Readonly<Record<string, string>>) => string

/** A catalogue text with its `{placeholders}` filled. */
export const fillBookingWords = (text: string, values: Readonly<Record<string, string>>): string =>
  Object.entries(values).reduce(
    (filled, [name, value]) => filled.split(`{${name}}`).join(value),
    text
  )

/** The locale dates are written in: English as `en-GB` writes them, else the language itself. */
const localeOf = (lang: string | undefined): string =>
  lang === undefined || lang === 'en' || lang.startsWith('en-') ? 'en-GB' : lang

/**
 * A full date in a zone and a language: « Monday 26 October 2026 »,
 * « lundi 26 octobre 2026 ». The weekday, the day, the month and the year,
 * apart by spaces only.
 */
export const bookingDateLabel = (epochMs: number, zone: string, lang?: string): string => {
  const parts = new Intl.DateTimeFormat(localeOf(lang), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: zone,
  }).formatToParts(new Date(epochMs))
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((candidate) => candidate.type === type)?.value ?? ''
  return [part('weekday'), part('day'), part('month'), part('year')].join(' ')
}

/** A month and its year in a language: « October 2026 », « octobre 2026 ». */
export const bookingMonthLabel = (year: number, month: number, lang?: string): string =>
  new Intl.DateTimeFormat(localeOf(lang), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 15)))

/** A 24-hour time in a zone, `HH:MM`. */
export const bookingTimeLabel = (epochMs: number, zone: string): string => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: zone,
  }).formatToParts(new Date(epochMs))
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((candidate) => candidate.type === type)?.value ?? '00'
  return `${part('hour')}:${part('minute')}`
}

/** A length in words: « 30 minutes », « 1 hour », « 1 hour 30 minutes » (« 1 heure 30 »). */
export const bookingDurationText = (minutes: number, words: BookingWords): string => {
  const hours = Math.floor(minutes / 60)
  const rest = String(minutes % 60)
  if (hours === 0) return words('booking.minutes', { minutes: rest })
  if (minutes % 60 === 0)
    return hours === 1 ? words('booking.oneHour') : words('booking.hours', { hours: String(hours) })
  return hours === 1
    ? words('booking.oneHourMinutes', { minutes: rest })
    : words('booking.hoursMinutes', { hours: String(hours), minutes: rest })
}

/** One mail: its subject, and its body as text and as escaped HTML. */
export interface BookingMail {
  readonly subject: string
  readonly text: string
  readonly html: string
}

/** What a booking mail says: when, how long, where to manage it. */
export interface BookingMailFacts {
  readonly title: string
  readonly start: number
  readonly end: number
  /** The zone the dates are written in: the visitor's, else the host's. */
  readonly zone: string
  readonly lang?: string | undefined
  /** The private link, absolute; absent on a cancellation. */
  readonly link?: string | undefined
  /** The form's own address, absolute. */
  readonly formUrl: string
  /** How long before the start the link stops working, in minutes. */
  readonly untilMinutes?: number | undefined
  /** The start before a move. */
  readonly previousStart?: number | undefined
}

/** A subject on one line, whatever its parts held. */
const oneLine = (text: string): string => text.replace(/[\r\n]+/g, ' ')

/** Where a paragraph's address goes: a character no word or address holds. */
const SLOT = '\u0000'

/** A paragraph naming an address: written as is in the text part, linked in the HTML part. */
interface LinkedParagraph {
  /** The paragraph, {@link SLOT} where the address goes. */
  readonly words: string
  readonly href: string
}

type Paragraph = string | LinkedParagraph

/** The paragraph built around `href`, which the HTML part links. */
const linked = (sentence: (value: string) => string, href: string): LinkedParagraph => ({
  words: sentence(SLOT),
  href,
})

const textOf = (paragraph: Paragraph): string =>
  typeof paragraph === 'string' ? paragraph : paragraph.words.split(SLOT).join(paragraph.href)

/** A paragraph as HTML, every value escaped; a web address is linked, by itself as its text. */
const htmlOf = (paragraph: Paragraph): string => {
  if (typeof paragraph === 'string') return escapeHtmlText(paragraph)
  const href = escapeHtmlText(paragraph.href)
  const address = /^https?:\/\//i.test(paragraph.href) ? `<a href="${href}">${href}</a>` : href
  return paragraph.words.split(SLOT).map(escapeHtmlText).join(address)
}

/** The body's paragraphs as text, and as HTML with every value escaped. */
const mailOf = (subject: string, paragraphs: readonly Paragraph[]): BookingMail => ({
  subject: oneLine(subject),
  text: paragraphs.map(textOf).join('\n\n'),
  html: paragraphs.map((paragraph) => `<p>${htmlOf(paragraph)}</p>`).join(''),
})

/** The date, time, zone and length every booking mail names. */
const whenOf = (facts: BookingMailFacts, words: BookingWords) => ({
  title: facts.title,
  date: bookingDateLabel(facts.start, facts.zone, facts.lang),
  time: bookingTimeLabel(facts.start, facts.zone),
  zone: facts.zone,
  duration: bookingDurationText(Math.round((facts.end - facts.start) / 60_000), words),
})

/** The confirmation: when, the private link, how long it works. */
export const bookingConfirmedMail = (facts: BookingMailFacts, words: BookingWords): BookingMail => {
  const when = whenOf(facts, words)
  const until = facts.untilMinutes ?? 0
  return mailOf(words('booking.confirmedSubject', when), [
    words('booking.confirmedHeading'),
    facts.title,
    words('booking.when', when),
    linked((link) => words('booking.linkLine', { link }), facts.link ?? ''),
    until === 0
      ? words('booking.keepMail')
      : words('booking.keepMailUntil', { until: bookingDurationText(until, words) }),
    words('booking.attached'),
  ])
}

/** A move: the new time, the old one, and the new link. */
export const bookingMovedMail = (facts: BookingMailFacts, words: BookingWords): BookingMail => {
  const when = whenOf(facts, words)
  const before = facts.previousStart ?? facts.start
  return mailOf(words('booking.movedSubject', when), [
    words('booking.movedHeading'),
    facts.title,
    words('booking.movedWhen', {
      ...when,
      oldDate: bookingDateLabel(before, facts.zone, facts.lang),
      oldTime: bookingTimeLabel(before, facts.zone),
    }),
    linked((link) => words('booking.movedLink', { link }), facts.link ?? ''),
  ])
}

/** A cancellation: which booking, and where to book another. */
export const bookingCancelledMail = (facts: BookingMailFacts, words: BookingWords): BookingMail => {
  const when = whenOf(facts, words)
  return mailOf(words('booking.cancelledSubject', when), [
    words('booking.cancelledBody', when),
    linked((formUrl) => words('booking.bookAgain', { formUrl }), facts.formUrl),
  ])
}

/** The booking as an event: one `VEVENT`, its UID stable across moves. */
export interface BookingEvent {
  readonly uid: string
  readonly sequence: number
  readonly stampMs: number
  readonly start: number
  readonly end: number
  readonly summary: string
  readonly description: string
  readonly cancelled: boolean
  /** Who publishes the event: the app, at the address its mails come from. No attendee is named. */
  readonly organizer?: { readonly name: string; readonly email: string } | undefined
}

/**
 * The `SEQUENCE` of a booking's event: 0 when booked, the number of moves
 * after a move, and one more than the last sent when cancelled.
 */
export const bookingSequence = (
  kind: 'confirmed' | 'moved' | 'cancelled',
  moves: number
): number => (kind === 'confirmed' ? 0 : kind === 'moved' ? moves : moves + 1)

/** A parameter value as RFC 5545 quotes it: no double quote, control character or line break. */
const quotedParam = (value: string): string => `"${value.replace(/["\p{Cc}]/gu, '').trim()}"`

/** The stable UID of a booking's event: its record, table and form, at the app's host. */
export const bookingEventUid = (ids: {
  readonly recordId: string
  readonly table: string
  readonly form: string
  readonly host: string
}): string => `${ids.recordId}.${ids.table}.${ids.form}@${ids.host}`

/**
 * The event file, `PUBLISH` for a confirmed booking and `CANCEL` for a
 * cancelled one: no organizer, no attendee (no reply is asked), never the link.
 */
export const bookingIcs = (event: BookingEvent): string => {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Sovrium//Booking//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${event.cancelled ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(event.uid)}`,
    `SEQUENCE:${String(event.sequence)}`,
    `DTSTAMP:${formatIcsUtc(event.stampMs)}`,
    `DTSTART:${formatIcsUtc(event.start)}`,
    `DTEND:${formatIcsUtc(event.end)}`,
    `SUMMARY:${escapeIcsText(event.summary)}`,
    `DESCRIPTION:${escapeIcsText(event.description)}`,
    `STATUS:${event.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    ...(event.organizer === undefined
      ? []
      : [
          `ORGANIZER;CN=${quotedParam(event.organizer.name)}:mailto:${event.organizer.email.replace(/[\s:;,]/g, '')}`,
        ]),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`
}
