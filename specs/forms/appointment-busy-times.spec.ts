/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type Server } from 'node:http'
import { expect, test } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Browser, Page } from '@playwright/test'

/**
 * E2E Tests for an Appointment Question's Busy Times
 *
 * User Story: US-FORMS-APPOINTMENT-BUSY-TIMES (DEC-1555)
 *
 * An appointment question names the host's own calendars by their iCal feed
 * addresses, each held in an environment variable. The server reads them,
 * keeps when each event starts and ends, and leaves out of the free slots
 * every slot whose span with its buffers overlaps a busy time.
 *
 * THE CALENDARS are a feed double inside the test process (`startFeeds`), on
 * an ephemeral port of 127.0.0.1 that `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`
 * lists: a busy-times read is never lifted by `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`,
 * which the harness sets, so the listing is what lets it reach the double. No
 * test touches the network.
 *
 * THE CLOCK is pinned to Wednesday 21 October 2026, 08:00 UTC, as in the
 * appointment questions' own spec. The host works Monday to Friday, 09:00 to
 * 12:00 and 14:00 to 17:00 in Paris, in 30-minute slots with 15 minutes after
 * each: 09:00, 09:45, 10:30, 11:15, 14:00, 14:45, 15:30 and 16:15. Paris is at
 * UTC+02:00 until Sunday 25 October and at UTC+01:00 after it.
 *
 * SERVER MODE. Spawned, the default: every boot sets `SOVRIUM_DEV_CLOCK`,
 * which the server resolves once at boot, and several criteria read the
 * server's own output.
 */

test.use({ timezoneId: 'America/New_York' })

// ── The calendars ──────────────────────────────────────────────────────────

/** What a feed double answers for one path. */
interface FeedAnswer {
  readonly status?: number
  readonly contentType?: string
  readonly body: string | Uint8Array
  /** Hold the answer this long before sending it. */
  readonly delayMs?: number
}

/** The feed double: an origin, the answers per path, and how often each path was asked. */
interface FeedDouble {
  readonly origin: string
  readonly port: number
  readonly url: (path: string) => string
  readonly serve: (path: string, answer: FeedAnswer) => void
  readonly hits: (path: string) => number
  readonly stop: () => Promise<void>
}

/** Start a feed double on an ephemeral port of 127.0.0.1. An unknown path answers 404. */
async function startFeeds(): Promise<FeedDouble> {
  const answers = new Map<string, FeedAnswer>()
  const asked = new Map<string, number>()
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!
    asked.set(path, (asked.get(path) ?? 0) + 1)
    const answer = answers.get(path)
    const send = () => {
      if (answer === undefined) {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('Not found')
        return
      }
      res.writeHead(answer.status ?? 200, {
        'Content-Type': answer.contentType ?? 'text/calendar; charset=utf-8',
      })
      res.end(answer.body)
    }
    if ((answer?.delayMs ?? 0) > 0) setTimeout(send, answer!.delayMs)
    else send()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('feed double did not bind')
  const origin = `http://127.0.0.1:${String(address.port)}`
  return {
    origin,
    port: address.port,
    url: (path) => `${origin}${path}`,
    serve: (path, answer) => answers.set(path, answer),
    hits: (path) => asked.get(path) ?? 0,
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** A port nothing listens on: a double started, then stopped. */
async function closedPort(): Promise<number> {
  const feeds = await startFeeds()
  await feeds.stop()
  return feeds.port
}

/** An iCalendar body from components, CRLF-terminated as RFC 5545 requires. */
const calendar = (...components: readonly (readonly string[])[]): string =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
    'X-WR-CALNAME:Camille Vidal',
    ...components.flat(),
    'END:VCALENDAR',
    '',
  ].join('\r\n')

let uidCounter = 0

/** One VEVENT; a UID is made up when none is given. */
const vevent = (...properties: readonly string[]): readonly string[] => [
  'BEGIN:VEVENT',
  ...(properties.some((line) => line.startsWith('UID:'))
    ? []
    : [`UID:event-${String((uidCounter += 1))}@atelier-vidal.example`]),
  'DTSTAMP:20261020T080000Z',
  ...properties,
  'END:VEVENT',
]

/** The secret part of the work calendar's address, which nothing may ever show. */
const WORK_SECRET = 'private-9f2c41d7e8a64b0c3e5a'
const WORK_PATH = `/calendar/ical/camille%40atelier-vidal.example/${WORK_SECRET}/basic.ics`
const PERSONAL_SECRET = 'private-51d0aa77c3e8f146'
const PERSONAL_PATH = `/personal/${PERSONAL_SECRET}/basic.ics`

/** What the host's work calendar holds that is hers alone. */
const PRIVATE_EVENT = {
  summary: 'Divorce hearing with Maître Leroy',
  location: 'Tribunal des Trois Girouettes',
  attendee: 'avocat.leroy@cabinet-leroy.example',
  description: 'Bring the custody papers',
}

/** Monday 26 October: an overlapping event, two adjacent ones, one inside a buffer. */
const MONDAY_EVENTS = [
  vevent(
    'DTSTART:20261026T081000Z',
    'DTEND:20261026T085000Z',
    `SUMMARY:${PRIVATE_EVENT.summary}`,
    `LOCATION:${PRIVATE_EVENT.location}`,
    `ATTENDEE;CN=Maître Leroy;PARTSTAT=ACCEPTED:mailto:${PRIVATE_EVENT.attendee}`,
    `DESCRIPTION:${PRIVATE_EVENT.description}`
  ),
  vevent('DTSTART:20261026T091500Z', 'DTEND:20261026T093000Z', 'SUMMARY:Supplier call'),
  vevent('DTSTART:20261026T110000Z', 'DTEND:20261026T113000Z', 'SUMMARY:Lunch'),
  vevent('DTSTART:20261026T133500Z', 'DTEND:20261026T134000Z', 'SUMMARY:Courier pick-up'),
]

/** Wednesday 28 October: one event of each status. */
const WEDNESDAY_EVENTS = [
  vevent('DTSTART:20261028T080000Z', 'DTEND:20261028T083000Z', 'STATUS:CANCELLED'),
  vevent('DTSTART:20261028T093000Z', 'DTEND:20261028T100000Z', 'TRANSP:TRANSPARENT'),
  vevent('DTSTART:20261028T101500Z', 'DTEND:20261028T104500Z', 'X-MICROSOFT-CDO-BUSYSTATUS:FREE'),
  vevent('DTSTART:20261028T130000Z', 'DTEND:20261028T133000Z', 'STATUS:TENTATIVE'),
  vevent('DTSTART:20261028T151500Z', 'DTEND:20261028T154500Z', 'X-MICROSOFT-CDO-BUSYSTATUS:OOF'),
]

/** All-day events: a busy Thursday, a busy stretch of three days, a free day. */
const ALL_DAY_EVENTS = [
  vevent(
    'DTSTART;VALUE=DATE:20261029',
    'DTEND;VALUE=DATE:20261030',
    'TRANSP:OPAQUE',
    'SUMMARY:Trade fair'
  ),
  vevent('DTSTART;VALUE=DATE:20261109', 'DTEND;VALUE=DATE:20261112', 'SUMMARY:Holiday'),
  vevent(
    'DTSTART;VALUE=DATE:20261112',
    'DTEND;VALUE=DATE:20261113',
    'TRANSP:TRANSPARENT',
    'SUMMARY:Birthday'
  ),
]

/** A weekly one-to-one on Fridays at 09:00 in Paris, with one date off, one moved, one cancelled. */
const WEEKLY_EVENTS = [
  vevent(
    'UID:weekly-one-to-one@atelier-vidal.example',
    'DTSTART;TZID=Europe/Paris:20261016T090000',
    'DTEND;TZID=Europe/Paris:20261016T100000',
    'RRULE:FREQ=WEEKLY;BYDAY=FR;COUNT=8',
    'EXDATE;TZID=Europe/Paris:20261106T090000',
    'SUMMARY:One-to-one'
  ),
  vevent(
    'UID:weekly-one-to-one@atelier-vidal.example',
    'RECURRENCE-ID;TZID=Europe/Paris:20261113T090000',
    'DTSTART;TZID=Europe/Paris:20261113T150000',
    'DTEND;TZID=Europe/Paris:20261113T160000',
    'SUMMARY:One-to-one'
  ),
  vevent(
    'UID:weekly-one-to-one@atelier-vidal.example',
    'RECURRENCE-ID;TZID=Europe/Paris:20261120T090000',
    'DTSTART;TZID=Europe/Paris:20261120T090000',
    'DTEND;TZID=Europe/Paris:20261120T100000',
    'STATUS:CANCELLED',
    'SUMMARY:One-to-one'
  ),
]

/** Events written in another zone, in UTC, and floating (read in the host's zone). */
const ZONED_EVENTS = [
  vevent(
    'DTSTART;TZID=America/New_York:20261102T033000',
    'DTEND;TZID=America/New_York:20261102T035000',
    'SUMMARY:Call with the New York showroom'
  ),
  vevent('DTSTART:20261103T130000Z', 'DTEND:20261103T132000Z', 'SUMMARY:Bank'),
  vevent('DTSTART:20261104T110000', 'DTEND:20261104T113000', 'SUMMARY:Dentist'),
]

/** The work calendar: every event above. */
const workCalendar = (...more: readonly (readonly string[])[]): string =>
  calendar(
    ...MONDAY_EVENTS,
    ...WEDNESDAY_EVENTS,
    ...ALL_DAY_EVENTS,
    ...WEEKLY_EVENTS,
    ...ZONED_EVENTS,
    ...more
  )

/** The personal calendar: an event and a free/busy component, on Tuesday 27 October. */
const personalCalendar = (): string =>
  calendar(vevent('DTSTART:20261027T080000Z', 'DTEND:20261027T083000Z', 'SUMMARY:School run'), [
    'BEGIN:VFREEBUSY',
    'UID:freebusy-1@atelier-vidal.example',
    'DTSTAMP:20261020T080000Z',
    'DTSTART:20261027T000000Z',
    'DTEND:20261028T000000Z',
    'FREEBUSY:20261027T133000Z/20261027T140000Z',
    'FREEBUSY;FBTYPE=FREE:20261027T150000Z/PT30M',
    'END:VFREEBUSY',
  ])

// ── The app ────────────────────────────────────────────────────────────────

/** Wednesday 21 October 2026, 08:00 UTC. */
const NOW = '2026-10-21T08:00:00Z'

const WORKDAY = [
  { from: '09:00', to: '12:00' },
  { from: '14:00', to: '17:00' },
]
const WEEKDAYS = {
  monday: WORKDAY,
  tuesday: WORKDAY,
  wednesday: WORKDAY,
  thursday: WORKDAY,
  friday: WORKDAY,
}

const bookingsTable = {
  id: 1,
  name: 'bookings',
  fields: [
    { id: 1, name: 'visitor_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
    { id: 3, name: 'starts_at', type: 'datetime' as const },
    { id: 4, name: 'ends_at', type: 'datetime' as const },
    { id: 5, name: 'seat', type: 'integer' as const },
    { id: 6, name: 'status', type: 'single-select' as const, options: ['confirmed', 'cancelled'] },
    { id: 7, name: 'visitor_timezone', type: 'single-line-text' as const },
  ],
  unique: [{ fields: ['starts_at', 'seat'] }],
}

interface BusyOptions {
  readonly sources: readonly { readonly name: string; readonly url: string }[]
  readonly whenUnavailable?: 'close' | 'open'
}

/** One booking form whose appointment question `slot` reads `busy`. */
const bookingForm = (name: string, id: number, busy: BusyOptions | undefined) => ({
  id,
  name,
  title: 'Book a fitting',
  submitTo: { table: 'bookings' },
  display: { submitLabel: 'Confirm the booking' },
  fields: [
    { kind: 'table-field' as const, column: 'visitor_name', label: 'Your name', required: true },
    { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
    {
      kind: 'appointment' as const,
      name: 'slot',
      label: 'Appointment',
      bind: {
        start: 'starts_at',
        end: 'ends_at',
        seat: 'seat',
        status: 'status',
        timezone: 'visitor_timezone',
      },
      email: 'email',
      timezone: 'Europe/Paris',
      duration: '30m',
      bufferAfter: '15m',
      weeklyHours: WEEKDAYS,
      ...(busy === undefined ? {} : { busyTimes: busy }),
    },
  ],
})

/** The atelier's app: one form per entry, each reading its own variables. */
const atelierApp = (
  forms: readonly { readonly name: string; readonly busy?: BusyOptions }[],
  variables: readonly string[]
): AppEncoded => ({
  name: 'atelier-fittings',
  env: variables.map((key) => ({ key, description: 'The secret iCal address of a calendar' })),
  tables: [bookingsTable],
  forms: forms.map((form, index) => bookingForm(form.name, index + 1, form.busy)),
})

/** The atelier's consultation form, reading the work and the personal calendars. */
const consultationApp = (): AppEncoded =>
  atelierApp(
    [
      {
        name: 'consultation',
        busy: {
          sources: [
            { name: 'work', url: '$env.HOST_WORK_CALENDAR' },
            { name: 'personal', url: '$env.HOST_PERSONAL_CALENDAR' },
          ],
        },
      },
    ],
    ['HOST_WORK_CALENDAR', 'HOST_PERSONAL_CALENDAR']
  )

/** The boot environment: the clock, the double listed, and each variable's address. */
const bootEnv = (feeds: FeedDouble, variables: Readonly<Record<string, string>>) => ({
  env: {
    SOVRIUM_DEV_CLOCK: NOW,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(feeds.port)}`,
    ...variables,
  },
})

/** Serve both of the host's calendars and boot the consultation form reading them. */
async function bootConsultation(
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  feeds: FeedDouble,
  options: { readonly freshDatabase?: boolean } = {}
): Promise<{ readonly url: string }> {
  feeds.serve(WORK_PATH, { body: workCalendar() })
  feeds.serve(PERSONAL_PATH, { body: personalCalendar() })
  return startServerWithSchema(consultationApp(), {
    ...bootEnv(feeds, {
      HOST_WORK_CALENDAR: feeds.url(WORK_PATH),
      HOST_PERSONAL_CALENDAR: feeds.url(PERSONAL_PATH),
    }),
    ...options,
  })
}

// ── Reading the app ────────────────────────────────────────────────────────

/** The UTC instant of a Paris wall time on `date` (UTC+02:00 until 25 October 2026). */
const paris = (date: string, time: string): string => {
  const offset = date < '2026-10-25' ? 2 : 1
  const [hours, minutes] = time.split(':').map(Number) as [number, number]
  const utc = new Date(`${date}T00:00:00Z`)
  utc.setUTCHours(hours - offset, minutes)
  return utc.toISOString().replace('.000Z', 'Z')
}

const ALL_TIMES = ['09:00', '09:45', '10:30', '11:15', '14:00', '14:45', '15:30', '16:15'] as const

/** The starts the form offers on one Paris date, as UTC instants. */
async function startsOn(
  request: APIRequestContext,
  date: string,
  formName = 'consultation'
): Promise<readonly string[]> {
  const response = await slotsResponse(request, date, formName)
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as { readonly slots: readonly { readonly start: string }[] }
  return body.slots.map((slot) => slot.start)
}

const slotsResponse = (
  request: APIRequestContext,
  date: string,
  formName = 'consultation'
): Promise<APIResponse> =>
  request.get(
    `/api/forms/${formName}/slots?${new URLSearchParams({ question: 'slot', from: date, to: date, tz: 'Europe/Paris' }).toString()}`
  )

/** The Paris times expected on `date`, as UTC instants. */
const at = (date: string, times: readonly string[]): readonly string[] =>
  times.map((time) => paris(date, time))

/** Book `start` through the JSON submission route. */
const book = (
  request: APIRequestContext,
  start: string,
  formName = 'consultation'
): Promise<APIResponse> =>
  request.post(`/api/forms/${formName}/submissions`, {
    data: {
      visitor_name: 'Inès Moreau',
      email: 'ines.moreau@example.org',
      slot: { start, timezone: 'Europe/Paris' },
    },
  })

const bookingCount = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  const result = await executeQuery(
    'SELECT count(*)::int AS n FROM bookings WHERE deleted_at IS NULL'
  )
  return (result.rows[0] as { n: number }).n
}

/** The fixed body of a slot taken, or no longer offered. */
const SLOT_TAKEN = {
  success: false,
  error: 'slot_taken',
  message: 'This time was just booked. Choose another one.',
  code: 'CONFLICT',
}

/** The fixed body of free times that cannot be read. */
const TIMES_UNAVAILABLE = {
  success: false,
  error: 'booking_times_unavailable',
  message: 'The free times cannot be read right now. Try again in a few minutes.',
  code: 'SERVICE_UNAVAILABLE',
}

/** Wait until the double has been asked `path` at least `times` times. */
async function askedAtLeast(feeds: FeedDouble, path: string, times: number): Promise<void> {
  await expect.poll(() => feeds.hits(path), { timeout: 15_000 }).toBeGreaterThanOrEqual(times)
}

/** Whether a slots read answers 503, the source being unavailable. */
async function expectUnavailable(request: APIRequestContext, date: string, formName: string) {
  const response = await slotsResponse(request, date, formName)
  expect(response.status(), await response.text()).toBe(503)
  expect(response.headers()['retry-after']).toBe('60')
  expect(await response.json()).toEqual(TIMES_UNAVAILABLE)
}

/** The consultation form reading `sources`, both host variables declared. */
const withSources = (
  sources: readonly { readonly name: string; readonly url: string }[]
): AppEncoded => ({
  ...atelierApp([{ name: 'consultation', busy: { sources } }], []),
  // Optional, so that no start stops on an unset variable before reading the form.
  env: [
    { key: 'HOST_WORK_CALENDAR', required: false },
    { key: 'HOST_PERSONAL_CALENDAR', required: false },
  ],
})

// ── The criteria, each as a function the regression calls again ────────────

interface Ctx {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly feeds: FeedDouble
}

/** 001: overlapping and adjacent events of one calendar, on Monday 26 October. */
async function expectOverlapsHideAndAdjacentEventsDoNot({ request, executeQuery }: Ctx) {
  // THEN: the event from 09:10 to 09:50 hides 09:00 and 09:45; the one ending at
  // 10:30 and the one starting at 12:00, where 11:15's buffer ends, hide nothing;
  // the five minutes at 14:35, inside 14:00's buffer after, hide 14:00
  expect(await startsOn(request, '2026-10-26')).toEqual(
    at('2026-10-26', ['10:30', '11:15', '14:45', '15:30', '16:15'])
  )
  // WHEN: a visitor sends a booking of 09:00, which the host is busy at
  const refused = await book(request, paris('2026-10-26', '09:00'))
  // THEN: the one slot-taken refusal, and nothing is written
  expect(refused.status()).toBe(409)
  expect(await refused.json()).toEqual(SLOT_TAKEN)
  expect(await bookingCount(executeQuery)).toBe(0)
  // AND: a time the host is free at books as before
  const booked = await book(request, paris('2026-10-26', '10:30'))
  expect(booked.status(), await booked.text()).toBe(201)
}

/** 002: a second calendar, its events and its free/busy periods. */
async function expectASecondCalendarAndItsFreeBusyPeriodsHideTimes({ request }: Ctx) {
  // THEN: on Tuesday 27 October the personal calendar's event at 09:00 hides 09:00,
  // its busy period from 14:30 to 15:00 hides 14:00 and 14:45, and its free period
  // from 16:00 to 16:30 hides nothing
  expect(await startsOn(request, '2026-10-27')).toEqual(
    at('2026-10-27', ['09:45', '10:30', '11:15', '15:30', '16:15'])
  )
  // AND: the work calendar's Monday events still hide 09:00
  expect(await startsOn(request, '2026-10-26')).not.toContain(paris('2026-10-26', '09:00'))
}

/** 003: which statuses block. */
async function expectOnlyBusyEventsHideTimes({ request }: Ctx) {
  // THEN: on Wednesday 28 October the cancelled event (09:00), the transparent one
  // (10:30) and the one Outlook marks free (11:15) hide nothing; the tentative one
  // hides 14:00 and the out-of-office one hides 16:15, while 15:30, whose buffer
  // ends as it starts, stays
  expect(await startsOn(request, '2026-10-28')).toEqual(
    at('2026-10-28', ['09:00', '09:45', '10:30', '11:15', '14:45', '15:30'])
  )
}

/** 004: all-day events, in the host's zone. */
async function expectBusyAllDayEventsCloseTheirDates({ request }: Ctx) {
  // THEN: the busy trade fair closes Thursday 29 October and the busy holiday
  // closes Monday 9 to Wednesday 11 November, its end date excluded
  expect(await startsOn(request, '2026-10-29')).toEqual([])
  for (const date of ['2026-11-09', '2026-11-10', '2026-11-11']) {
    expect(await startsOn(request, date), date).toEqual([])
  }
  // AND: Thursday 12 November, the holiday's end date and a free birthday, keeps every time
  expect(await startsOn(request, '2026-11-12')).toEqual(at('2026-11-12', ALL_TIMES))
}

/** 005: a weekly series with an exception, a moved occurrence and a cancelled one. */
async function expectARepeatingEventHidesEachOccurrence({ request }: Ctx) {
  const freeOfTheOneToOne = ['10:30', '11:15', '14:00', '14:45', '15:30', '16:15']
  // THEN: Friday 23 October (summer time) and Friday 30 October (winter time)
  // both lose 09:00 and 09:45: the series stays at 09:00 in Paris across the change
  expect(await startsOn(request, '2026-10-23')).toEqual(at('2026-10-23', freeOfTheOneToOne))
  expect(await startsOn(request, '2026-10-30')).toEqual(at('2026-10-30', freeOfTheOneToOne))
  // AND: Friday 6 November, excluded, keeps every time
  expect(await startsOn(request, '2026-11-06')).toEqual(at('2026-11-06', ALL_TIMES))
  // AND: Friday 13 November, moved to 15:00, loses 14:45 and 15:30 and keeps 09:00
  expect(await startsOn(request, '2026-11-13')).toEqual(
    at('2026-11-13', ['09:00', '09:45', '10:30', '11:15', '14:00', '16:15'])
  )
  // AND: Friday 20 November, cancelled, keeps every time
  expect(await startsOn(request, '2026-11-20')).toEqual(at('2026-11-20', ALL_TIMES))
  // AND: Friday 4 December is the eighth and last occurrence; Friday 11 December is free
  expect(await startsOn(request, '2026-12-04')).toEqual(at('2026-12-04', freeOfTheOneToOne))
  expect(await startsOn(request, '2026-12-11')).toEqual(at('2026-12-11', ALL_TIMES))
}

/** 006: times written in another zone, in UTC, and floating. */
async function expectEventsInOtherZonesHideTheTimesTheyOverlap({ request }: Ctx) {
  // THEN: the New York call at 03:30 (09:30 in Paris) hides 09:00 and 09:45 on
  // Monday 2 November
  expect(await startsOn(request, '2026-11-02')).toEqual(
    at('2026-11-02', ['10:30', '11:15', '14:00', '14:45', '15:30', '16:15'])
  )
  // AND: the UTC event at 13:00 (14:00 in Paris) hides 14:00 on Tuesday 3 November
  expect(await startsOn(request, '2026-11-03')).toEqual(
    at('2026-11-03', ['09:00', '09:45', '10:30', '11:15', '14:45', '15:30', '16:15'])
  )
  // AND: the floating 11:00 is read in Paris and hides 10:30 and 11:15 on Wednesday 4 November
  expect(await startsOn(request, '2026-11-04')).toEqual(
    at('2026-11-04', ['09:00', '09:45', '14:00', '14:45', '15:30', '16:15'])
  )
}

/** 011: a time given away in the host's calendar between the page and the confirmation. */
async function expectATimeTakenInTheCalendarBeforeSubmitIsRefused({
  request,
  executeQuery,
  feeds,
}: Ctx) {
  // GIVEN: Thursday 19 November is free, and the visitor sees 10:30
  const tenThirty = paris('2026-11-19', '10:30')
  expect(await startsOn(request, '2026-11-19')).toContain(tenThirty)
  // WHEN: the host accepts a meeting from 10:40 to 11:00 in her calendar, then the
  // visitor confirms 10:30
  feeds.serve(WORK_PATH, {
    body: workCalendar(
      vevent('DTSTART:20261119T094000Z', 'DTEND:20261119T100000Z', 'SUMMARY:Fabric supplier')
    ),
  })
  const before = feeds.hits(WORK_PATH)
  const refused = await book(request, tenThirty)
  // THEN: the calendar was read again, the booking gets the slot-taken words,
  // and nothing is written
  expect(feeds.hits(WORK_PATH)).toBeGreaterThan(before)
  expect(refused.status()).toBe(409)
  expect(await refused.json()).toEqual(SLOT_TAKEN)
  expect(await bookingCount(executeQuery)).toBe(0)
  // AND: the times read again leave 10:30 out
  expect(await startsOn(request, '2026-11-19')).not.toContain(tenThirty)
}

/** 012: many visitors, one read of each calendar. */
async function expectManyVisitorsCauseOneReadPerCalendar({ request, feeds }: Ctx) {
  // GIVEN: each calendar has been read once since the start
  await askedAtLeast(feeds, WORK_PATH, 1)
  await askedAtLeast(feeds, PERSONAL_PATH, 1)
  const work = feeds.hits(WORK_PATH)
  const personal = feeds.hits(PERSONAL_PATH)
  // WHEN: thirty visitors read the free times of thirty dates within the refresh period
  const dates = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 9, 22 + index))
    return day.toISOString().slice(0, 10)
  })
  const answers = await Promise.all(dates.map((date) => slotsResponse(request, date)))
  for (const answer of answers) expect(answer.status()).toBe(200)
  // THEN: neither calendar was asked again
  expect(feeds.hits(WORK_PATH)).toBe(work)
  expect(feeds.hits(PERSONAL_PATH)).toBe(personal)
  // WHEN: one visitor books, then another within ten seconds of the first
  const first = await book(request, paris('2026-11-16', '09:00'))
  expect(first.status(), await first.text()).toBe(201)
  const second = await book(request, paris('2026-11-16', '09:45'))
  expect(second.status(), await second.text()).toBe(201)
  // THEN: each calendar was read once more, for the first booking only
  expect(feeds.hits(WORK_PATH)).toBe(work + 1)
  expect(feeds.hits(PERSONAL_PATH)).toBe(personal + 1)
}

/** 015: what never leaves the server. */
async function expectTheAddressAndTheEventsReachNoVisitor(
  { request }: Ctx,
  page: Page,
  serverOutput: () => string
) {
  // WHEN: a visitor opens the form, reads the times, books and opens her booking
  const seen: string[] = []
  await page.goto('/forms/consultation')
  await expect(page.getByRole('group', { name: 'Appointment' })).toBeVisible()
  seen.push(await page.content())
  for (const date of ['2026-10-26', '2026-10-27']) {
    seen.push(await (await slotsResponse(request, date)).text())
  }
  const booked = await book(request, paris('2026-10-26', '11:15'))
  const bookedText = await booked.text()
  seen.push(bookedText)
  const manageUrl = (JSON.parse(bookedText) as { readonly manageUrl: string }).manageUrl
  seen.push(await (await request.get(manageUrl)).text())
  seen.push(
    await (await request.get(`${manageUrl.replace('/forms/', '/api/forms/')}/event.ics`)).text()
  )
  const busyRefusal = await book(request, paris('2026-10-26', '09:00'))
  // THEN: the calendars were read: the hearing's time is refused like a taken one
  expect(busyRefusal.status()).toBe(409)
  seen.push(await busyRefusal.text())
  // AND: no page, answer, event or refusal holds the addresses or anything of the host's events
  const forbidden = [
    WORK_SECRET,
    PERSONAL_SECRET,
    'camille%40atelier-vidal.example',
    PRIVATE_EVENT.summary,
    PRIVATE_EVENT.location,
    PRIVATE_EVENT.attendee,
    PRIVATE_EVENT.description,
    'Supplier call',
    'School run',
  ]
  const everything = seen.join('\n')
  for (const text of forbidden) expect(everything, text).not.toContain(text)
  // AND: nor does anything the server printed
  const output = serverOutput()
  for (const text of forbidden) expect(output, text).not.toContain(text)
}

/**
 * 016: a booking made while the form read no calendar, then the calendar
 * named and unreadable: a move is refused and keeps the link; a cancel works.
 */
async function expectAMoveRefusedWhileACalendarIsUnreadableKeepsItsLink(
  { request, executeQuery, feeds }: Ctx,
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  options: { readonly freshDatabase?: boolean } = {}
) {
  // GIVEN: the visitor booked Monday 26 October at 10:30 while the form read no calendar
  await startServerWithSchema(atelierApp([{ name: 'consultation' }], []), {
    env: { SOVRIUM_DEV_CLOCK: NOW },
    ...options,
  })
  const booked = await book(request, paris('2026-10-26', '10:30'))
  expect(booked.status(), await booked.text()).toBe(201)
  const manageUrl = ((await booked.json()) as { readonly manageUrl: string }).manageUrl
  const api = manageUrl.replace('/forms/', '/api/forms/')
  // AND: the app now reads the host's calendar, which answers 503, on the same database
  const down = '/down/private-0b80/basic.ics'
  feeds.serve(down, { status: 503, contentType: 'text/plain', body: 'Service Unavailable' })
  await startServerWithSchema(
    atelierApp(
      [{ name: 'consultation', busy: { sources: [{ name: 'work', url: '$env.DOWN_CALENDAR' }] } }],
      ['DOWN_CALENDAR']
    ),
    bootEnv(feeds, { DOWN_CALENDAR: feeds.url(down) })
  )
  // WHEN: she moves the booking to 11:15
  const moved = await request.post(`${api}/reschedule`, {
    data: { start: paris('2026-10-26', '11:15'), timezone: 'Europe/Paris' },
  })
  // THEN: the move gets the 503 of free times that cannot be read, and the row has not moved
  expect(moved.status(), await moved.text()).toBe(503)
  expect(await moved.json()).toEqual(TIMES_UNAVAILABLE)
  const row = await executeQuery(
    `SELECT to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS starts_at, status
       FROM bookings WHERE deleted_at IS NULL`
  )
  expect(row.rows).toEqual([{ starts_at: paris('2026-10-26', '10:30'), status: 'confirmed' }])
  // AND: her link still opens her booking, and its cancel, which reads no calendar, is made
  expect((await request.get(manageUrl)).status()).toBe(200)
  const cancelled = await request.post(`${api}/cancel`)
  expect(cancelled.status(), await cancelled.text()).toBe(200)
}

/**
 * The Outlook feed of 019 and 020: a "last weekday of the month" rule and an
 * event whose zone is written with a Windows name, which is not an IANA zone.
 */
const OUTLOOK_PATH = '/owa/calendar/private-6d2e91/calendar.ics'
const outlookCalendar = (): string =>
  calendar(
    vevent(
      'UID:last-weekday-review@atelier-vidal.example',
      'DTSTART;TZID=Europe/Paris:20261030T140000',
      'DTEND;TZID=Europe/Paris:20261030T150000',
      'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
      'SUMMARY:Month-end review'
    ),
    vevent(
      'DTSTART;TZID=Eastern Standard Time:20261102T090000',
      'DTEND;TZID=Eastern Standard Time:20261102T092000',
      'SUMMARY:Call with the New York showroom'
    )
  )

/** A 2027 wall time `day` days after New Year at 08:`minute`, as iCalendar writes it. */
const wall2027 = (day: number, minute: number): string =>
  new Date(Date.UTC(2027, 0, 1 + day, 8, minute))
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('.000Z', '')

/** The consultation form reading only the Outlook feed. */
async function bootOutlook(
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  feeds: FeedDouble
): Promise<void> {
  feeds.serve(OUTLOOK_PATH, { body: outlookCalendar() })
  await startServerWithSchema(
    atelierApp(
      [
        {
          name: 'consultation',
          busy: { sources: [{ name: 'outlook', url: '$env.OUTLOOK_CALENDAR' }] },
        },
      ],
      ['OUTLOOK_CALENDAR']
    ),
    bootEnv(feeds, { OUTLOOK_CALENDAR: feeds.url(OUTLOOK_PATH) })
  )
}

/** 018: a legal 20,000-event calendar in local times read while other requests flow. */
async function expectALargeCalendarReadHoldsNoOtherRequest(
  { request, feeds }: Pick<Ctx, 'request' | 'feeds'>,
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  boot: { readonly freshDatabase?: boolean } = {}
) {
  // GIVEN: a 20,000-event calendar in Paris time, about 1.5 MiB, answered after
  // two seconds so that its read starts while the visitor's requests are flowing;
  // one of its events, on Monday 26 October at 09:00, falls in the window
  const busy = '/busy/private-cc01/basic.ics'
  feeds.serve(busy, {
    delayMs: 2000,
    body: calendar(
      vevent(
        'DTSTART;TZID=Europe/Paris:20261026T090000',
        'DTEND;TZID=Europe/Paris:20261026T093000'
      ),
      ...Array.from({ length: 19_999 }, (_, index) =>
        vevent(
          `DTSTART;TZID=Europe/Paris:${wall2027(index % 300, index % 50)}`,
          `DTEND;TZID=Europe/Paris:${wall2027(index % 300, (index % 50) + 5)}`
        )
      )
    ),
  })
  await startServerWithSchema(
    atelierApp(
      [
        {
          name: 'consultation',
          busy: { sources: [{ name: 'work', url: '$env.BUSY_CALENDAR' }] },
        },
      ],
      ['BUSY_CALENDAR']
    ),
    { ...bootEnv(feeds, { BUSY_CALENDAR: feeds.url(busy) }), ...boot }
  )
  // WHEN: another visitor's requests reach the server, one every 250 ms for 12 seconds
  const waits: number[] = []
  for (let tick = 0; tick < 48; tick += 1) {
    const sent = Date.now()
    expect((await request.get('/api/health')).status()).toBe(200)
    waits.push(Date.now() - sent)
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  // THEN: none waited a second, the calendar's read included
  expect(Math.max(...waits)).toBeLessThan(1000)
  // AND: the calendar was read: its Monday event hides 09:00
  expect(await startsOn(request, '2026-10-26')).toEqual(at('2026-10-26', ALL_TIMES.slice(1)))
}

/** 019: Monday 30 November and Friday 30 October lose 14:00 and 14:45; Friday 27 November keeps every time. */
async function expectTheLastWeekdayOfEachMonthIsBusy(request: APIRequestContext) {
  // THEN: Monday 30 November, its last weekday, loses 14:00 and 14:45
  expect(await startsOn(request, '2026-11-30')).toEqual(
    at('2026-11-30', ['09:00', '09:45', '10:30', '11:15', '15:30', '16:15'])
  )
  // AND: Friday 30 October loses them too, and Friday 27 November keeps every time
  expect(await startsOn(request, '2026-10-30')).toEqual(
    at('2026-10-30', ['09:00', '09:45', '10:30', '11:15', '15:30', '16:15'])
  )
  expect(await startsOn(request, '2026-11-27')).toEqual(at('2026-11-27', ALL_TIMES))
}

/**
 * 020: the call written 09:00 Eastern Standard Time on Monday 2 November is
 * read at 09:00 in Paris, the host's zone, since a Windows name is not a zone.
 */
async function expectAWindowsZoneNameIsReadInTheHostZone(request: APIRequestContext) {
  // THEN: 09:00 is hidden, and 14:45, which the same call at 09:00 in New York
  // (15:00 in Paris) would hide, is offered
  expect(await startsOn(request, '2026-11-02')).toEqual(
    at('2026-11-02', ['09:45', '10:30', '11:15', '14:00', '14:45', '15:30', '16:15'])
  )
}

// ── The specs ──────────────────────────────────────────────────────────────

test.describe('US-FORMS-APPOINTMENT-BUSY-TIMES: Appointment Question Busy Times', () => {
  let feeds: FeedDouble

  test.beforeEach(async () => {
    feeds = await startFeeds()
  })

  test.afterEach(async () => {
    await feeds.stop()
  })

  test(
    'APP-FORMS-APPOINTMENT-BUSY-001: an event of the host’s calendar hides every slot it overlaps with its buffers, an event ending at a slot’s start or starting where its buffer ends hides nothing, and a booking of a busy time gets the slot-taken words',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the consultation form reading the host's work and personal calendars
      await bootConsultation(startServerWithSchema, feeds)
      // WHEN: the visitor reads Monday 26 October's free times
      // THEN: only the times the host is free at are offered
      await expectOverlapsHideAndAdjacentEventsDoNot({ request, executeQuery, feeds })
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-002: with two calendars each one’s events hide their times, a busy period of a free/busy component hides its times and a free period hides nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the consultation form reading the host's work and personal calendars
      await bootConsultation(startServerWithSchema, feeds)
      // WHEN: the visitor reads Tuesday 27 October's free times
      // THEN: only the times the host is free at are offered
      await expectASecondCalendarAndItsFreeBusyPeriodsHideTimes({ request, executeQuery, feeds })
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-003: a cancelled event and one shown as free hide nothing, while a tentative event and an out-of-office one hide their times',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the work calendar holds one event of each status on Wednesday 28 October
      await bootConsultation(startServerWithSchema, feeds)
      // WHEN: the visitor reads that day's free times
      // THEN: only the times the host is free at are offered
      await expectOnlyBusyEventsHideTimes({ request, executeQuery, feeds })
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-004: a busy all-day event closes each of its dates in the host’s zone, its end date excluded, and an all-day event shown as free closes nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a busy trade fair, a busy three-day holiday and a free birthday
      await bootConsultation(startServerWithSchema, feeds)
      // WHEN: the visitor reads those dates' free times
      // THEN: only the times the host is free at are offered
      await expectBusyAllDayEventsCloseTheirDates({ request, executeQuery, feeds })
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-005: a weekly event hides each occurrence at its own wall-clock time across a change of the clocks, until its count ends, while a date it excludes, an occurrence moved elsewhere and a cancelled occurrence free their times',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a weekly one-to-one on Fridays at 09:00 in Paris, eight times from 16 October
      await bootConsultation(startServerWithSchema, feeds)
      // WHEN: the visitor reads the Fridays' free times
      // THEN: only the times the host is free at are offered
      await expectARepeatingEventHidesEachOccurrence({ request, executeQuery, feeds })
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-006: an event written in another time zone, one in UTC and one with a floating time each hide the slots they overlap in the host’s zone, the floating one read in the host’s zone',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a New York call, a UTC appointment and a floating one in the work calendar
      await bootConsultation(startServerWithSchema, feeds)
      // WHEN: the visitor reads 2 to 4 November's free times
      // THEN: only the times the host is free at are offered
      await expectEventsInOtherZonesHideTheTimesTheyOverlap({ request, executeQuery, feeds })
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-007: when a calendar cannot be read the form offers no time and says the free times could not be loaded, with and without script, a booking is refused and nothing is written; with whenUnavailable open the times are offered from the rules',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, browser }) => {
      // GIVEN: the closed form's calendar answers 503, and the open form's calendar
      // is a port nothing listens on
      const down = '/down/private-0b7e/basic.ics'
      feeds.serve(down, { status: 503, contentType: 'text/plain', body: 'Service Unavailable' })
      const deadPort = await closedPort()
      const server = await startServerWithSchema(
        atelierApp(
          [
            {
              name: 'consultation',
              busy: { sources: [{ name: 'work', url: '$env.DOWN_CALENDAR' }] },
            },
            {
              name: 'walk-in',
              busy: {
                sources: [{ name: 'work', url: '$env.DEAD_CALENDAR' }],
                whenUnavailable: 'open',
              },
            },
          ],
          ['DOWN_CALENDAR', 'DEAD_CALENDAR']
        ),
        {
          env: {
            SOVRIUM_DEV_CLOCK: NOW,
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(feeds.port)},127.0.0.1:${String(deadPort)}`,
            DOWN_CALENDAR: feeds.url(down),
            DEAD_CALENDAR: `http://127.0.0.1:${String(deadPort)}/calendar.ics`,
          },
        }
      )
      // WHEN: a visitor reads the closed form's times
      // THEN: 503 with the fixed words, and the picker says so with a way to try again
      await expectUnavailable(request, '2026-10-26', 'consultation')
      await page.goto('/forms/consultation')
      const picker = page.getByRole('group', { name: 'Appointment' })
      await expect(picker.getByText('The free times could not be loaded.')).toBeVisible()
      await expect(picker.getByRole('button', { name: 'Try again' })).toBeVisible()
      // WHEN: a visitor sends a booking of a time the rules offer
      const refused = await book(request, paris('2026-10-26', '10:30'))
      // THEN: the same 503, and nothing is written
      expect(refused.status()).toBe(503)
      expect(await refused.json()).toEqual(TIMES_UNAVAILABLE)
      expect(await bookingCount(executeQuery)).toBe(0)
      // AND: the open form ignores its unreachable calendar and offers the rules' times
      expect(await startsOn(request, '2026-10-26', 'walk-in')).toEqual(at('2026-10-26', ALL_TIMES))
      const booked = await book(request, paris('2026-10-26', '10:30'), 'walk-in')
      expect(booked.status(), await booked.text()).toBe(201)
      // AND: without script, the closed form draws the failed-read sentence and no choice
      await expectNoScriptFailedRead(browser, server.url)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-008: a calendar that takes longer than five seconds to answer is given up, so the form offers no time rather than waiting for it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the host's calendar answers only after 6.5 seconds
      const slow = '/slow/private-4c1d/basic.ics'
      feeds.serve(slow, { body: workCalendar(), delayMs: 6500 })
      await startServerWithSchema(
        atelierApp(
          [
            {
              name: 'consultation',
              busy: { sources: [{ name: 'work', url: '$env.SLOW_CALENDAR' }] },
            },
          ],
          ['SLOW_CALENDAR']
        ),
        bootEnv(feeds, { SLOW_CALENDAR: feeds.url(slow) })
      )
      // WHEN: a visitor reads the free times
      const started = Date.now()
      // THEN: the server gave the calendar up after its deadline and answers 503
      await expectUnavailable(request, '2026-10-26', 'consultation')
      expect(Date.now() - started).toBeLessThan(6500)
      expect(feeds.hits(slow)).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-009: a calendar answering a web page, a JSON document or a text with no calendar in it cannot be read, while a calendar with one unreadable event among good ones is read without it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, serverOutput }) => {
      // GIVEN: four forms, each reading one calendar
      const paths = {
        html: '/html/private-aa01/basic.ics',
        json: '/json/private-aa02/basic.ics',
        text: '/text/private-aa03/basic.ics',
        mixed: '/mixed/private-aa04/basic.ics',
      }
      feeds.serve(paths.html, {
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body><h1>Sign in to your calendar</h1></body></html>',
      })
      feeds.serve(paths.json, { contentType: 'application/json', body: '{"events":[]}' })
      feeds.serve(paths.text, { contentType: 'text/plain', body: 'Calendar moved. Ask Camille.' })
      feeds.serve(paths.mixed, {
        body: calendar(
          vevent('DTSTART:2026-10-26 09:00', 'DTEND:2026-10-26 09:30', 'SUMMARY:Unreadable'),
          vevent('DTSTART:20261026T080000Z', 'DTEND:20261026T083000Z', 'SUMMARY:Fitting')
        ),
      })
      const names = Object.keys(paths) as (keyof typeof paths)[]
      await startServerWithSchema(
        atelierApp(
          names.map((name) => ({
            name,
            busy: { sources: [{ name: 'work', url: `$env.${name.toUpperCase()}_CALENDAR` }] },
          })),
          names.map((name) => `${name.toUpperCase()}_CALENDAR`)
        ),
        bootEnv(
          feeds,
          Object.fromEntries(
            names.map((name) => [`${name.toUpperCase()}_CALENDAR`, feeds.url(paths[name])])
          )
        )
      )
      // WHEN: a visitor reads each form's free times on Monday 26 October
      // THEN: the three calendars that are not calendars leave their forms with no time
      for (const name of ['html', 'json', 'text'])
        await expectUnavailable(request, '2026-10-26', name)
      // AND: the mixed calendar is read, its good event hiding 09:00 only
      expect(await startsOn(request, '2026-10-26', 'mixed')).toEqual(
        at('2026-10-26', ALL_TIMES.slice(1))
      )
      // AND: the server's log names the form, the question, the calendar and the reason,
      // never the address
      const output = serverOutput()
      expect(output).toMatch(
        /\[booking\] Form 'html', appointment question 'slot': busy times from 'work' could not be read \(not a calendar type\); no time is offered until it is read\./
      )
      expect(output).toMatch(
        /\[booking\] Form 'text', appointment question 'slot': busy times from 'work' could not be read \(not a calendar\)/
      )
      for (const path of Object.values(paths)) expect(output).not.toContain(path)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-010: a calendar larger than 5 MiB, one holding more than 20,000 events and one whose repeating events expand past 50,000 busy times cannot be read, and another form keeps answering',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, serverOutput }) => {
      // GIVEN: a 5 MiB calendar padded with one long property per event, a calendar
      // of 20,001 one-minute events in 2027, a calendar of 1,000 daily events with no
      // end at 1,000 distinct minutes, and a small healthy one
      const paths = {
        huge: '/huge/private-bb01/basic.ics',
        crowded: '/crowded/private-bb02/basic.ics',
        endless: '/endless/private-bb03/basic.ics',
        healthy: '/healthy/private-bb04/basic.ics',
      }
      const padding = `X-PADDING:${'p'.repeat(1000)}`
      const huge = calendar(
        ...Array.from({ length: 5300 }, (_, index) =>
          vevent(
            `DTSTART:2027${String(1 + (index % 12)).padStart(2, '0')}01T090000Z`,
            `DTEND:2027${String(1 + (index % 12)).padStart(2, '0')}01T091000Z`,
            padding
          )
        )
      )
      expect(new TextEncoder().encode(huge).length).toBeGreaterThan(5 * 1024 * 1024)
      feeds.serve(paths.huge, { body: huge })
      feeds.serve(paths.crowded, {
        body: calendar(
          ...Array.from({ length: 20_001 }, (_, index) => {
            const start = new Date(Date.UTC(2027, 0, 1, 0, index))
            const stamp = (date: Date) =>
              date.toISOString().replace(/[-:]/g, '').replace('.000', '')
            return vevent(
              `DTSTART:${stamp(start)}`,
              `DTEND:${stamp(new Date(start.getTime() + 60_000))}`
            )
          })
        ),
      })
      feeds.serve(paths.endless, {
        body: calendar(
          // 1,000 distinct minutes of the day, 30 seconds each, so that no two
          // touch: over the window of the 60-day horizon about 62,000 busy times
          // that stay apart once merged, past the 50,000 bound, while each series
          // generates about 62 dates and the feed about 62,000, inside theirs.
          ...Array.from({ length: 1000 }, (_, index) =>
            vevent(
              `DTSTART:20261001T${String(Math.floor(index / 60)).padStart(2, '0')}${String(index % 60).padStart(2, '0')}00Z`,
              'DURATION:PT30S',
              'RRULE:FREQ=DAILY'
            )
          )
        ),
      })
      feeds.serve(paths.healthy, { body: calendar(...MONDAY_EVENTS) })
      const names = Object.keys(paths) as (keyof typeof paths)[]
      await startServerWithSchema(
        atelierApp(
          names.map((name) => ({
            name,
            busy: { sources: [{ name: 'feed', url: `$env.${name.toUpperCase()}_CALENDAR` }] },
          })),
          names.map((name) => `${name.toUpperCase()}_CALENDAR`)
        ),
        bootEnv(
          feeds,
          Object.fromEntries(
            names.map((name) => [`${name.toUpperCase()}_CALENDAR`, feeds.url(paths[name])])
          )
        )
      )
      // WHEN: a visitor reads each form's free times
      // THEN: the three oversized calendars leave their forms with no time
      for (const name of ['huge', 'crowded', 'endless']) {
        await expectUnavailable(request, '2026-10-26', name)
      }
      // AND: the healthy form answers, its calendar read
      expect(await startsOn(request, '2026-10-26', 'healthy')).toEqual(
        at('2026-10-26', ['10:30', '11:15', '14:45', '15:30', '16:15'])
      )
      // AND: the log says which bound each one broke
      const output = serverOutput()
      expect(output).toContain(
        "Form 'huge', appointment question 'slot': busy times from 'feed' could not be read (larger than 5 MiB)"
      )
      expect(output).toContain(
        "Form 'crowded', appointment question 'slot': busy times from 'feed' could not be read (more than 20000 events)"
      )
      expect(output).toContain(
        "Form 'endless', appointment question 'slot': busy times from 'feed' could not be read (too many busy times to expand)"
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-011: a time the visitor saw free and the host then filled in her calendar is refused with the slot-taken words when she confirms, nothing is written, and the times read again leave it out',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the consultation form reading the host's calendars
      await bootConsultation(startServerWithSchema, feeds)
      // WHEN: the visitor acts as the criterion's function describes
      // THEN: each of its assertions holds
      await expectATimeTakenInTheCalendarBeforeSubmitIsRefused({ request, executeQuery, feeds })
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-012: thirty visitors reading the free times within the refresh period cause no new read of the host’s calendars, and two bookings ten seconds apart or less cause one read of each',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the consultation form reading the host's calendars, read again every five minutes
      await bootConsultation(startServerWithSchema, feeds)
      // WHEN: the visitor acts as the criterion's function describes
      // THEN: each of its assertions holds
      await expectManyVisitorsCauseOneReadPerCalendar({ request, executeQuery, feeds })
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-013: a start is refused when a calendar’s variable holds a private, local, link-local or non-web address, or nothing, naming the form, the question, the calendar and the variable but never the address',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the consultation form reading one calendar through HOST_WORK_CALENDAR,
      // optional so that an empty value reaches the question's own check
      const app: AppEncoded = {
        ...atelierApp(
          [
            {
              name: 'consultation',
              busy: { sources: [{ name: 'work', url: '$env.HOST_WORK_CALENDAR' }] },
            },
          ],
          []
        ),
        env: [{ key: 'HOST_WORK_CALENDAR', required: false }],
      }
      const refusals: readonly (readonly [string, string])[] = [
        ['http://10.20.30.40/private-77aa/basic.ics', 'a private network address'],
        ['http://localhost:8443/private-77ab/basic.ics', 'this machine'],
        ['http://169.254.169.254/latest/meta-data/private-77ac', 'a link-local address'],
        ['ftp://calendar.example.com/private-77ad/basic.ics', 'not http, https or webcal'],
        [
          'https://camille:secret-77ae@calendar.example.com/basic.ics',
          'it carries a user name or password',
        ],
      ]
      for (const [address, reason] of refusals) {
        // WHEN: the server starts with that address
        const start = startServerWithSchema(app, {
          env: { SOVRIUM_DEV_CLOCK: NOW, HOST_WORK_CALENDAR: address },
        })
        // THEN: it refuses, naming the variable and the reason, never the address
        const error = await start.then(
          () => undefined,
          (refusal: unknown) => String(refusal)
        )
        expect(error, address).toBeDefined()
        expect(error).toContain(
          `Form 'consultation': appointment question 'slot' reads busy source 'work' from HOST_WORK_CALENDAR, an address that is not allowed (${reason}); use the https address your calendar gives for its secret or public iCal feed`
        )
        expect(error).not.toContain(address)
        expect(error).not.toMatch(/private-77a|secret-77ae/)
      }
      // AND: an empty variable is refused in its own words
      await expect(
        startServerWithSchema(app, { env: { SOVRIUM_DEV_CLOCK: NOW, HOST_WORK_CALENDAR: '' } })
      ).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' reads busy source 'work' from HOST_WORK_CALENDAR, which is empty"
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-014: a calendar address written in the config, a variable env does not declare and two calendars of one name are refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the consultation form, one calendar per case
      const clockOnly = { env: { SOVRIUM_DEV_CLOCK: NOW } }
      // WHEN: the address is written in the config, whole or around a variable
      // THEN: the config is refused, saying the address is a secret
      for (const url of [
        'https://calendar.google.com/calendar/ical/camille%40atelier-vidal.example/private-88aa/basic.ics',
        'https://calendar.example.com/$env.HOST_WORK_CALENDAR',
      ]) {
        await expect(
          startServerWithSchema(withSources([{ name: 'work', url }]), clockOnly)
        ).rejects.toThrow(
          "Form 'consultation': appointment question 'slot' writes the address of busy source 'work' in the config; put it in an environment variable declared under env and write $env.NAME, since a calendar's feed address is a secret"
        )
      }
      // WHEN: the variable is not declared under env
      await expect(
        startServerWithSchema(withSources([{ name: 'work', url: '$env.NOT_DECLARED' }]), clockOnly)
      ).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' reads busy source 'work' from $env.NOT_DECLARED, which env does not declare"
      )
      // WHEN: two calendars share a name
      await expect(
        startServerWithSchema(
          withSources([
            { name: 'work', url: '$env.HOST_WORK_CALENDAR' },
            { name: 'work', url: '$env.HOST_PERSONAL_CALENDAR' },
          ]),
          clockOnly
        )
      ).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' names two busy sources 'work'"
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-015: no page, answer, booking event, refusal or line the server prints holds a calendar’s address or anything of the host’s events but when they are',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, serverOutput }) => {
      // GIVEN: the consultation form reading the host's calendars, the work one holding a
      // hearing with its title, place, lawyer and notes
      await bootConsultation(startServerWithSchema, feeds)
      // WHEN: the visitor acts as the criterion's function describes
      // THEN: each of its assertions holds
      await expectTheAddressAndTheEventsReachNoVisitor(
        { request, executeQuery, feeds },
        page,
        serverOutput
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-016: when a calendar cannot be read a move of a booking is refused with the same words and changes nothing, while its link still opens the booking and cancels it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a booking made before the form read the host's calendar
      // WHEN: she moves it while that calendar cannot be read
      // THEN: each of the function's assertions holds
      await expectAMoveRefusedWhileACalendarIsUnreadableKeepsItsLink(
        { request, executeQuery, feeds },
        startServerWithSchema
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-017: when the bookings cannot be read the slots route answers the server error it is and logs it, never the words of a calendar that cannot be read, whether or not the question reads calendars',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, serverOutput }) => {
      // GIVEN: an appointment question reading no calendar, whose bookings table is gone
      await startServerWithSchema(atelierApp([{ name: 'consultation' }], []), {
        env: { SOVRIUM_DEV_CLOCK: NOW },
      })
      expect(await startsOn(request, '2026-10-26')).toEqual(at('2026-10-26', ALL_TIMES))
      await executeQuery('DROP TABLE bookings CASCADE')
      const printed = serverOutput().length
      // WHEN: a visitor reads the free times
      const answer = await slotsResponse(request, '2026-10-26')
      // THEN: a server error, not the 503 of an unreadable calendar
      expect(answer.status()).toBe(500)
      expect(((await answer.json()) as { readonly error?: string }).error).not.toBe(
        'booking_times_unavailable'
      )
      // AND: the server logged the failure
      await expect.poll(() => serverOutput().slice(printed)).toMatch(/bookings/)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-018: while the server reads a legal calendar of 20,000 events written in local times, it keeps answering other requests within a second, and the calendar’s busy times then hide their slots',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a legal 20,000-event calendar in Paris time, answered after two seconds
      // WHEN: another visitor's requests flow while the server reads it
      // THEN: each of the function's assertions holds
      await expectALargeCalendarReadHoldsNoOtherRequest({ request, feeds }, startServerWithSchema)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-019: a monthly event on the last weekday of each month, written as Outlook writes it, hides each of its occurrences and no other day',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a month-end review from 14:00 to 15:00 in Paris on the last weekday of
      // each month, from Friday 30 October
      await bootOutlook(startServerWithSchema, feeds)
      // WHEN: the visitor reads the free times of the next month's end
      // THEN: as the function says
      await expectTheLastWeekdayOfEachMonthIsBusy(request)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-BUSY-020: an event whose time zone is written with its Windows name, as Outlook writes it, is read in the host’s zone, like any name that is not a time zone',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a call written 09:00 to 09:20 Eastern Standard Time on Monday 2 November
      await bootOutlook(startServerWithSchema, feeds)
      // WHEN: the visitor reads that day's free times
      // THEN: as the function says
      await expectAWindowsZoneNameIsReadInTheHostZone(request)
    }
  )

  // The file's ONE regression. Every criterion above sits in it as a step; the
  // steps that read the consultation app share its one boot, the calendar
  // changing step last, then each other config boots once.
  test(
    'APP-FORMS-APPOINTMENT-BUSY-REGRESSION: a host’s two calendars hide the times she is busy, the form refuses to guess when a calendar cannot be read, and her calendars’ addresses and events never reach a visitor',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, serverOutput, browser }) => {
      const ctx = { request, executeQuery, feeds }
      await bootConsultation(startServerWithSchema, feeds)

      await test.step('APP-FORMS-APPOINTMENT-BUSY-012: one read of each calendar for many visitors', async () => {
        await expectManyVisitorsCauseOneReadPerCalendar(ctx)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-002: a second calendar and its free/busy periods', async () => {
        await expectASecondCalendarAndItsFreeBusyPeriodsHideTimes(ctx)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-003: only busy events hide times', async () => {
        await expectOnlyBusyEventsHideTimes(ctx)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-004: busy all-day events close their dates', async () => {
        await expectBusyAllDayEventsCloseTheirDates(ctx)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-005: a repeating event hides each occurrence', async () => {
        await expectARepeatingEventHidesEachOccurrence(ctx)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-006: events in other zones', async () => {
        await expectEventsInOtherZonesHideTheTimesTheyOverlap(ctx)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-015: nothing of the calendars reaches a visitor', async () => {
        await expectTheAddressAndTheEventsReachNoVisitor(ctx, page, serverOutput)
      })

      // A fresh boot and database: the steps above booked times and read the
      // calendars at submit less than ten seconds ago.
      await test.step('APP-FORMS-APPOINTMENT-BUSY-011: a time filled in the calendar before submit', async () => {
        await bootConsultation(startServerWithSchema, feeds, { freshDatabase: true })
        await expectATimeTakenInTheCalendarBeforeSubmitIsRefused(ctx)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-001: overlapping and adjacent events', async () => {
        await expectOverlapsHideAndAdjacentEventsDoNot(ctx)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-007: a calendar that cannot be read', async () => {
        const down = '/down/private-0b7e/basic.ics'
        feeds.serve(down, { status: 503, contentType: 'text/plain', body: 'Service Unavailable' })
        await startServerWithSchema(
          atelierApp(
            [
              {
                name: 'consultation',
                busy: { sources: [{ name: 'work', url: '$env.DOWN_CALENDAR' }] },
              },
            ],
            ['DOWN_CALENDAR']
          ),
          bootEnv(feeds, { DOWN_CALENDAR: feeds.url(down) })
        )
        await expectUnavailable(request, '2026-10-26', 'consultation')
        // The 001 step's booking is still in the table: the refusal adds nothing to it.
        const before = await bookingCount(executeQuery)
        const refused = await book(request, paris('2026-10-26', '11:15'))
        expect(refused.status()).toBe(503)
        expect(await bookingCount(executeQuery)).toBe(before)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-016: a move refused while a calendar is unreadable', async () => {
        await expectAMoveRefusedWhileACalendarIsUnreadableKeepsItsLink(ctx, startServerWithSchema, {
          freshDatabase: true,
        })
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-008: a slow calendar is given up', async () => {
        const slow = '/slow/private-4c1d/basic.ics'
        feeds.serve(slow, { body: workCalendar(), delayMs: 6500 })
        await startServerWithSchema(
          atelierApp(
            [
              {
                name: 'consultation',
                busy: { sources: [{ name: 'work', url: '$env.SLOW_CALENDAR' }] },
              },
            ],
            ['SLOW_CALENDAR']
          ),
          bootEnv(feeds, { SLOW_CALENDAR: feeds.url(slow) })
        )
        await expectUnavailable(request, '2026-10-26', 'consultation')
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-009: what is not a calendar', async () => {
        const html = '/html/private-aa01/basic.ics'
        feeds.serve(html, {
          contentType: 'text/html',
          body: '<!doctype html><title>Sign in</title>',
        })
        await startServerWithSchema(
          atelierApp(
            [
              {
                name: 'consultation',
                busy: { sources: [{ name: 'work', url: '$env.HTML_CALENDAR' }] },
              },
            ],
            ['HTML_CALENDAR']
          ),
          bootEnv(feeds, { HTML_CALENDAR: feeds.url(html) })
        )
        await expectUnavailable(request, '2026-10-26', 'consultation')
        expect(serverOutput()).toContain('could not be read (not a calendar type)')
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-010: a calendar past the bounds', async () => {
        const crowded = '/crowded/private-bb02/basic.ics'
        feeds.serve(crowded, {
          body: calendar(
            ...Array.from({ length: 20_001 }, (_, index) =>
              vevent(
                `DTSTART:20270101T${String(index % 24).padStart(2, '0')}0000Z`,
                'DURATION:PT1M'
              )
            )
          ),
        })
        await startServerWithSchema(
          atelierApp(
            [
              {
                name: 'consultation',
                busy: { sources: [{ name: 'feed', url: '$env.CROWDED_CALENDAR' }] },
              },
            ],
            ['CROWDED_CALENDAR']
          ),
          bootEnv(feeds, { CROWDED_CALENDAR: feeds.url(crowded) })
        )
        await expectUnavailable(request, '2026-10-26', 'consultation')
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-013: a private address refuses the start', async () => {
        await expect(
          startServerWithSchema(
            atelierApp(
              [
                {
                  name: 'consultation',
                  busy: { sources: [{ name: 'work', url: '$env.HOST_WORK_CALENDAR' }] },
                },
              ],
              ['HOST_WORK_CALENDAR']
            ),
            {
              env: {
                SOVRIUM_DEV_CLOCK: NOW,
                HOST_WORK_CALENDAR: 'http://10.20.30.40/private-77aa/basic.ics',
              },
            }
          )
        ).rejects.toThrow('an address that is not allowed (a private network address)')
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-014: an address written in the config is refused', async () => {
        await expect(
          startServerWithSchema(
            atelierApp(
              [
                {
                  name: 'consultation',
                  busy: {
                    sources: [
                      { name: 'work', url: 'https://calendar.example.com/private-88aa/basic.ics' },
                    ],
                  },
                },
              ],
              []
            ),
            { env: { SOVRIUM_DEV_CLOCK: NOW } }
          )
        ).rejects.toThrow("writes the address of busy source 'work' in the config")
      })

      // The no-script page of an unavailable calendar draws the failed-read sentence.
      await test.step('APP-FORMS-APPOINTMENT-BUSY-007: without script, the failed-read sentence', async () => {
        const down = '/down/private-0b7f/basic.ics'
        feeds.serve(down, { status: 500, contentType: 'text/plain', body: 'oops' })
        const server = await startServerWithSchema(
          atelierApp(
            [
              {
                name: 'consultation',
                busy: { sources: [{ name: 'work', url: '$env.DOWN_CALENDAR' }] },
              },
            ],
            ['DOWN_CALENDAR']
          ),
          bootEnv(feeds, { DOWN_CALENDAR: feeds.url(down) })
        )
        await expectNoScriptFailedRead(browser, server.url)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-018: a large calendar holds no other request', async () => {
        await expectALargeCalendarReadHoldsNoOtherRequest(ctx, startServerWithSchema, {
          freshDatabase: true,
        })
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-019: the last weekday of each month', async () => {
        await bootOutlook(startServerWithSchema, feeds)
        await expectTheLastWeekdayOfEachMonthIsBusy(request)
      })

      await test.step('APP-FORMS-APPOINTMENT-BUSY-020: a Windows time zone name is read in the host zone', async () => {
        await expectAWindowsZoneNameIsReadInTheHostZone(request)
      })

      // Last: it drops the bookings table.
      await test.step('APP-FORMS-APPOINTMENT-BUSY-017: a failure to read the bookings is a server error', async () => {
        await startServerWithSchema(atelierApp([{ name: 'consultation' }], []), {
          env: { SOVRIUM_DEV_CLOCK: NOW },
          freshDatabase: true,
        })
        expect(await startsOn(request, '2026-10-26')).toEqual(at('2026-10-26', ALL_TIMES))
        await executeQuery('DROP TABLE bookings CASCADE')
        const printed = serverOutput().length
        const answer = await slotsResponse(request, '2026-10-26')
        expect(answer.status()).toBe(500)
        expect(((await answer.json()) as { readonly error?: string }).error).not.toBe(
          'booking_times_unavailable'
        )
        await expect.poll(() => serverOutput().slice(printed)).toMatch(/bookings/)
      })
    }
  )
})

/** Without script, the page draws the failed-read sentence instead of its choices. */
async function expectNoScriptFailedRead(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL })
  const page = await context.newPage()
  await page.goto('/forms/consultation')
  await expect(page.getByText('The free times could not be loaded.')).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(0)
  await context.close()
}
