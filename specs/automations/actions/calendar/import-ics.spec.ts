/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, findRunSteps, getLatestRunByName, test } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the Calendar importIcs Operator
 *
 * User Story: US-AUTOMATIONS-ACTIONS-CALENDAR-IMPORT-ICS
 * Source: docs/user-stories/as-developer/automations/actions/calendar/import-ics.md
 *
 * `calendar/importIcs` reads an iCalendar feed and upserts one row per event,
 * matched on the event `UID`. Every feed below is a local `.ics` file served by
 * the mock server (`seedFile`), re-seeded between runs to stand for the
 * external calendar changing. Each run is started by a webhook whose last step
 * answers with the import's output.
 */

test.use({ serverMode: 'inprocess' })

/** An iCalendar body from content lines, CRLF-terminated as RFC 5545 requires. */
const ics = (...lines: readonly string[]): Uint8Array =>
  new TextEncoder().encode(
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Proton AG//Proton Calendar//EN',
      ...lines,
      'END:VCALENDAR',
      '',
    ].join('\r\n')
  )

/** One VEVENT's content lines. */
const vevent = (...properties: readonly string[]): readonly string[] => [
  'BEGIN:VEVENT',
  'DTSTAMP:20261017T080000Z',
  ...properties,
  'END:VEVENT',
]

const KICKOFF = vevent(
  'UID:booking-7f3a@calendar.example',
  'SUMMARY:Kick-off with Maison Vidal',
  'DTSTART:20261103T090000Z',
  'DTEND:20261103T100000Z',
  'DESCRIPTION:Booked from the engineering booking page'
)
const DESIGN_REVIEW = vevent(
  'UID:booking-91c2@calendar.example',
  'SUMMARY:Design review',
  'DTSTART:20261105T143000Z',
  'DTEND:20261105T153000Z'
)

/** The meetings table the import writes into, with its own calendar feed. */
const meetingsTable = {
  id: 1,
  name: 'meetings',
  fields: [
    { id: 1, name: 'ics_uid', type: 'single-line-text' as const, unique: true },
    { id: 2, name: 'title', type: 'single-line-text' as const },
    { id: 3, name: 'starts_at', type: 'datetime' as const },
    { id: 4, name: 'ends_at', type: 'datetime' as const },
    { id: 5, name: 'notes', type: 'long-text' as const },
    { id: 6, name: 'room', type: 'single-line-text' as const },
    { id: 7, name: 'state', type: 'single-line-text' as const },
  ],
  calendarFeed: { start: 'starts_at', end: 'ends_at', title: 'title', description: 'notes' },
}

/** An app whose `pull-bookings` webhook imports `url` into the meetings table. */
const importApp = (url: string, map?: Readonly<Record<string, string>>) =>
  ({
    name: 'atelier-bookings',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [meetingsTable],
    automations: [
      {
        name: 'pull-bookings',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'importBookings',
            type: 'calendar' as const,
            operator: 'importIcs' as const,
            props: { url, table: 'meetings', matchField: 'ics_uid', ...(map ? { map } : {}) },
          },
          respondWithStepOutput('{{steps.importBookings.result}}'),
        ],
      },
    ],
  }) as const

/**
 * The import app plus an agenda table that two record automations keep in
 * step with meetings, each rewriting the other: a cycle, conditioned so that
 * validation cannot see it.
 */
const mirroredAgendaApp = (url: string) => {
  const app = importApp(url)
  const titled = {
    conditions: [{ field: '{{trigger.data.record.title}}', operator: 'isNotEmpty' as const }],
  }
  return {
    ...app,
    tables: [
      ...app.tables,
      {
        id: 2,
        name: 'agenda',
        fields: [
          { id: 1, name: 'ics_uid', type: 'single-line-text' as const, unique: true },
          { id: 2, name: 'title', type: 'single-line-text' as const },
        ],
      },
    ],
    automations: [
      ...app.automations,
      {
        name: 'meeting-to-agenda',
        trigger: {
          type: 'record' as const,
          table: 'meetings',
          events: ['create' as const, 'update' as const],
          condition: titled,
        },
        actions: [
          {
            name: 'mirrorToAgenda',
            type: 'record' as const,
            operator: 'update' as const,
            props: {
              table: 'agenda',
              filter: {
                conditions: [
                  {
                    field: 'ics_uid',
                    operator: 'equals' as const,
                    value: '{{trigger.data.record.ics_uid}}',
                  },
                ],
              },
              data: { title: '{{trigger.data.record.title}}' },
            },
          },
        ],
      },
      {
        name: 'agenda-to-meeting',
        trigger: {
          type: 'record' as const,
          table: 'agenda',
          events: ['update' as const],
          condition: titled,
        },
        actions: [
          {
            name: 'mirrorToMeeting',
            type: 'record' as const,
            operator: 'update' as const,
            props: {
              table: 'meetings',
              filter: {
                conditions: [
                  {
                    field: 'ics_uid',
                    operator: 'equals' as const,
                    value: '{{trigger.data.record.ics_uid}}',
                  },
                ],
              },
              data: { title: '{{trigger.data.record.title}}' },
            },
          },
        ],
      },
    ],
  }
}

interface ImportOutput {
  readonly created: number
  readonly updated: number
  readonly unchanged: number
  readonly skipped: number
  readonly total: number
}

/** Run the import once through its webhook; answers the step's output. */
async function runImport(request: APIRequestContext): Promise<ImportOutput> {
  const response = await request.post('/api/automations/pull-bookings/webhook', { data: {} })
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { output: ImportOutput }).output
}

/** Every meeting row, by UID, with the columns an import writes. */
async function meetingRows(executeQuery: ExecuteQueryFn) {
  const result = await executeQuery(
    'SELECT ics_uid, title, starts_at, ends_at, notes, room, state, updated_at FROM meetings ORDER BY ics_uid'
  )
  return result.rows as ReadonlyArray<{
    readonly ics_uid: string
    readonly title: string | null
    readonly starts_at: unknown
    readonly ends_at: unknown
    readonly notes: string | null
    readonly room: string | null
    readonly state: string | null
    readonly updated_at: unknown
  }>
}

/** A stored instant as an ISO string, whatever the driver returned. */
const iso = (value: unknown): string => instantOf(value).toISOString()

test.describe('US-AUTOMATIONS-ACTIONS-CALENDAR-IMPORT-ICS: Import an iCalendar Feed Into a Table', () => {
  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-001: a first run creates one row per event, with its UID, title, start, end and notes, and reports how many it created',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a booking feed with two meetings
      await mockServer.seedFile('bookings.ics', ics(...KICKOFF, ...DESIGN_REVIEW), 'text/calendar')
      await startServerWithSchema(importApp(mockServer.getFileUrl('bookings.ics')))
      await createAuthenticatedAdmin()

      // WHEN: the import runs
      const output = await runImport(request)

      // THEN: it reports two created rows
      expect(output).toEqual({ created: 2, updated: 0, unchanged: 0, skipped: 0, total: 2 })

      // AND: each event is a row carrying its UID and its properties
      const rows = await meetingRows(executeQuery)
      expect(rows.map((row) => row.ics_uid)).toEqual([
        'booking-7f3a@calendar.example',
        'booking-91c2@calendar.example',
      ])
      expect(rows[0]?.title).toBe('Kick-off with Maison Vidal')
      expect(iso(rows[0]?.starts_at)).toBe('2026-11-03T09:00:00.000Z')
      expect(iso(rows[0]?.ends_at)).toBe('2026-11-03T10:00:00.000Z')
      expect(rows[0]?.notes).toBe('Booked from the engineering booking page')
      expect(rows[1]?.title).toBe('Design review')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-002: a re-run after the feed changed updates the moved event row in place, creates the new event, and keeps the row of an event that left the feed',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: two meetings already imported
      await mockServer.seedFile('bookings.ics', ics(...KICKOFF, ...DESIGN_REVIEW), 'text/calendar')
      await startServerWithSchema(importApp(mockServer.getFileUrl('bookings.ics')))
      await createAuthenticatedAdmin()
      await runImport(request)

      // WHEN: the kick-off moves a day, the design review leaves the feed, a new
      // booking arrives, and the import runs again
      await mockServer.seedFile(
        'bookings.ics',
        ics(
          ...vevent(
            'UID:booking-7f3a@calendar.example',
            'SUMMARY:Kick-off with Maison Vidal (moved)',
            'DTSTART:20261104T090000Z',
            'DTEND:20261104T100000Z',
            'DESCRIPTION:Booked from the engineering booking page'
          ),
          ...vevent(
            'UID:booking-c044@calendar.example',
            'SUMMARY:Supplier call',
            'DTSTART:20261106T130000Z',
            'DTEND:20261106T133000Z'
          )
        ),
        'text/calendar'
      )
      const output = await runImport(request)

      // THEN: one row updated, one created, none deleted
      expect(output).toEqual({ created: 1, updated: 1, unchanged: 0, skipped: 0, total: 2 })
      const rows = await meetingRows(executeQuery)
      expect(rows.map((row) => [row.ics_uid, row.title])).toEqual([
        ['booking-7f3a@calendar.example', 'Kick-off with Maison Vidal (moved)'],
        ['booking-91c2@calendar.example', 'Design review'],
        ['booking-c044@calendar.example', 'Supplier call'],
      ])
      expect(iso(rows[0]?.starts_at)).toBe('2026-11-04T09:00:00.000Z')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-003: a re-run of an unchanged feed writes no row: every row keeps its last update time and the run reports them unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: two meetings imported, and their update times noted
      await mockServer.seedFile('bookings.ics', ics(...KICKOFF, ...DESIGN_REVIEW), 'text/calendar')
      await startServerWithSchema(importApp(mockServer.getFileUrl('bookings.ics')))
      await createAuthenticatedAdmin()
      await runImport(request)
      const before = (await meetingRows(executeQuery)).map((row) => iso(row.updated_at))
      await new Promise((resolve) => setTimeout(resolve, 1100))

      // WHEN: the same feed is imported again
      const output = await runImport(request)

      // THEN: nothing is written
      expect(output).toEqual({ created: 0, updated: 0, unchanged: 2, skipped: 0, total: 2 })
      const after = (await meetingRows(executeQuery)).map((row) => iso(row.updated_at))
      expect(after).toEqual(before)
      expect(after).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-004: folded lines and escaped text are read back whole, a TZID time is stored as its UTC instant, and an all-day event is stored with its last day as its end',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a Paris-time meeting whose summary is folded and whose notes are
      // escaped, and a three-day all-day offsite
      const feed = ics(
        ...vevent(
          'UID:paris-workshop@calendar.example.com',
          'SUMMARY:Atelier de cadrage avec l\u2019équipe produit\\, puis déjeuner au',
          '  restaurant du marché',
          'DTSTART;TZID=Europe/Paris:20261103T093000',
          'DTEND;TZID=Europe/Paris:20261103T113000',
          'DESCRIPTION:Bring: laptop\\; badge\\nRoom: C:\\\\atelier'
        ),
        ...vevent(
          'UID:offsite@calendar.example.com',
          'SUMMARY:Team offsite',
          'DTSTART;VALUE=DATE:20261216',
          'DTEND;VALUE=DATE:20261219'
        )
      )
      await mockServer.seedFile('agenda.ics', feed, 'text/calendar')
      await startServerWithSchema({
        ...importApp(mockServer.getFileUrl('agenda.ics')),
        tables: [
          meetingsTable,
          {
            id: 2,
            name: 'offsites',
            fields: [
              { id: 1, name: 'ics_uid', type: 'single-line-text' as const, unique: true },
              { id: 2, name: 'title', type: 'single-line-text' as const },
              { id: 3, name: 'first_day', type: 'date' as const },
              { id: 4, name: 'last_day', type: 'date' as const },
            ],
          },
        ],
        automations: [
          ...importApp(mockServer.getFileUrl('agenda.ics')).automations,
          {
            name: 'pull-offsites',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'importOffsites',
                type: 'calendar' as const,
                operator: 'importIcs' as const,
                props: {
                  url: mockServer.getFileUrl('agenda.ics'),
                  table: 'offsites',
                  matchField: 'ics_uid',
                  map: { summary: 'title', start: 'first_day', end: 'last_day' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the feed is imported into the meetings table and into the offsites table
      await runImport(request)
      const offsites = await request.post('/api/automations/pull-offsites/webhook', { data: {} })
      expect(offsites.status()).toBe(200)

      // THEN: the folded summary is whole and unescaped, the notes are unescaped
      const [workshop] = (await meetingRows(executeQuery)).filter(
        (row) => row.ics_uid === 'paris-workshop@calendar.example.com'
      )
      expect(workshop?.title).toBe(
        'Atelier de cadrage avec l\u2019équipe produit, puis déjeuner au restaurant du marché'
      )
      expect(workshop?.notes).toBe('Bring: laptop; badge\nRoom: C:\\atelier')

      // AND: 09:30 in Paris on 3 November is 08:30 UTC
      expect(iso(workshop?.starts_at)).toBe('2026-11-03T08:30:00.000Z')
      expect(iso(workshop?.ends_at)).toBe('2026-11-03T10:30:00.000Z')

      // AND: the offsite keeps its days, its exclusive end turned into its last day
      const stored = await executeQuery(
        `SELECT CAST(first_day AS TEXT) AS first_day, CAST(last_day AS TEXT) AS last_day FROM offsites WHERE ics_uid = 'offsite@calendar.example.com'`
      )
      expect(stored.rows[0]).toEqual({ first_day: '2026-12-16', last_day: '2026-12-18' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-005: a repeating event is imported once as its first occurrence, and a changed single occurrence, a cancelled event and an event without a UID are skipped',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a weekly stand-up with one moved occurrence, a cancelled booking
      // and an event that carries no UID
      await mockServer.seedFile(
        'bookings.ics',
        ics(
          ...vevent(
            'UID:standup@calendar.example.com',
            'SUMMARY:Weekly stand-up',
            'DTSTART:20261102T080000Z',
            'DTEND:20261102T081500Z',
            'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=10'
          ),
          ...vevent(
            'UID:standup@calendar.example.com',
            'RECURRENCE-ID:20261109T080000Z',
            'SUMMARY:Weekly stand-up (moved)',
            'DTSTART:20261110T080000Z',
            'DTEND:20261110T081500Z'
          ),
          ...vevent(
            'UID:booking-dead@calendar.example',
            'SUMMARY:Cancelled intro call',
            'STATUS:CANCELLED',
            'DTSTART:20261104T150000Z'
          ),
          ...vevent('SUMMARY:Untracked hold', 'DTSTART:20261105T090000Z')
        ),
        'text/calendar'
      )
      await startServerWithSchema(importApp(mockServer.getFileUrl('bookings.ics')))
      await createAuthenticatedAdmin()

      // WHEN: the import runs
      const output = await runImport(request)

      // THEN: only the series is imported, at its first occurrence
      expect(output).toEqual({ created: 1, updated: 0, unchanged: 0, skipped: 3, total: 4 })
      const rows = await meetingRows(executeQuery)
      expect(rows.map((row) => [row.ics_uid, row.title])).toEqual([
        ['standup@calendar.example.com', 'Weekly stand-up'],
      ])
      expect(iso(rows[0]?.starts_at)).toBe('2026-11-02T08:00:00.000Z')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-006: without a map, the target table calendar feed decides which field each event property is written to, and a map adds a property to it, a mapped status bringing cancelled events in',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a booking with a room and a cancelled one, imported with a map
      // naming only the location and the status
      await mockServer.seedFile(
        'bookings.ics',
        ics(
          ...vevent(
            'UID:booking-7f3a@calendar.example',
            'SUMMARY:Kick-off with Maison Vidal',
            'DTSTART:20261103T090000Z',
            'DTEND:20261103T100000Z',
            'LOCATION:Studio B\\, 2nd floor',
            'STATUS:CONFIRMED'
          ),
          ...vevent(
            'UID:booking-dead@calendar.example',
            'SUMMARY:Cancelled intro call',
            'STATUS:CANCELLED',
            'DTSTART:20261104T150000Z'
          )
        ),
        'text/calendar'
      )
      await startServerWithSchema(
        importApp(mockServer.getFileUrl('bookings.ics'), { location: 'room', status: 'state' })
      )
      await createAuthenticatedAdmin()

      // WHEN: the import runs
      const output = await runImport(request)

      // THEN: both are imported, the cancelled one with its status
      expect(output.created).toBe(2)
      const rows = await meetingRows(executeQuery)
      expect(rows.map((row) => [row.ics_uid, row.state])).toEqual([
        ['booking-7f3a@calendar.example', 'CONFIRMED'],
        ['booking-dead@calendar.example', 'CANCELLED'],
      ])

      // AND: the title and times came from the table's calendar feed, the room from the map
      expect(rows[0]?.title).toBe('Kick-off with Maison Vidal')
      expect(iso(rows[0]?.starts_at)).toBe('2026-11-03T09:00:00.000Z')
      expect(rows[0]?.room).toBe('Studio B, 2nd floor')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-007: the config is refused when the step has no map and the table no calendar feed, and when its match field is not a field of the table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the import app, its table stripped of its calendar feed
      const { calendarFeed: _feed, ...tableWithoutFeed } = meetingsTable
      const withoutFeed = {
        ...importApp('https://calendar.example.com/team.ics'),
        tables: [tableWithoutFeed],
      }

      // WHEN / THEN: a step with neither a map nor a feed to read is refused
      await expect(startServerWithSchema(withoutFeed)).rejects.toThrow(
        /importBookings.*map.*calendarFeed/s
      )

      // WHEN / THEN: a match field the table does not have is refused, naming it
      const app = importApp('https://calendar.example.com/team.ics')
      await expect(
        startServerWithSchema({
          ...app,
          automations: [
            {
              ...app.automations[0],
              actions: [
                {
                  ...app.automations[0].actions[0],
                  props: {
                    url: 'https://calendar.example.com/team.ics',
                    table: 'meetings',
                    matchField: 'external_uid',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/external_uid/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-008: a feed that answers an error status or a body that is not a calendar fails the step and writes no row',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a feed address that answers 503
      await startServerWithSchema(importApp(mockServer.getApiStatusUrl(503, 'bookings.ics')))
      await createAuthenticatedAdmin()

      // WHEN: the import runs
      await request.post('/api/automations/pull-bookings/webhook', { data: {} })

      // THEN: the step failed, naming the status, and no row was written
      const failedRun = await getLatestRunByName(executeQuery, 'pull-bookings')
      expect(failedRun.status).toBe('failed')
      const [step] = await findRunSteps(executeQuery, failedRun.id)
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toMatch(/503/)
      expect(await meetingRows(executeQuery)).toEqual([])

      // GIVEN: a feed address that answers an HTML page
      await mockServer.seedFile(
        'login.ics',
        new TextEncoder().encode('<!doctype html><title>Sign in</title>'),
        'text/html'
      )
      await startServerWithSchema(importApp(mockServer.getFileUrl('login.ics')), {
        freshDatabase: true,
      })
      await createAuthenticatedAdmin()

      // WHEN: the import runs
      await request.post('/api/automations/pull-bookings/webhook', { data: {} })

      // THEN: the step failed, saying the body is not a calendar, and no row was written
      const htmlRun = await getLatestRunByName(executeQuery, 'pull-bookings')
      const [htmlStep] = await findRunSteps(executeQuery, htmlRun.id)
      expect(htmlStep?.status).toBe('failed')
      expect(String(htmlStep?.error)).toMatch(/not an iCalendar/i)
      expect(await meetingRows(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-009: with private addresses refused, a feed address on the loopback or the cloud metadata address fails the step before any request is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: the outbound guard ON (the harness relaxes it; blanked here), and
      // the import pointed at the loopback mock
      await mockServer.seedFile('bookings.ics', ics(...KICKOFF), 'text/calendar')
      await startServerWithSchema(importApp(mockServer.getFileUrl('bookings.ics')), {
        mode: 'spawn',
        env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' },
      })
      await createAuthenticatedAdmin()

      // WHEN: the import runs
      await request.post('/api/automations/pull-bookings/webhook', { data: {} })

      // THEN: the step was refused and the mock never saw a request for the feed
      const loopbackRun = await getLatestRunByName(executeQuery, 'pull-bookings')
      const [loopbackStep] = await findRunSteps(executeQuery, loopbackRun.id)
      expect(loopbackStep?.status).toBe('failed')
      expect(String(loopbackStep?.error)).toMatch(/private|loopback|not allowed/i)
      const seen = await mockServer.getApiRequests()
      expect(seen.filter((req) => req.path.includes('bookings.ics'))).toEqual([])
      expect(await meetingRows(executeQuery)).toEqual([])

      // WHEN: the same guard meets the cloud metadata address
      await startServerWithSchema(
        importApp('http://169.254.169.254/latest/meta-data/calendar.ics'),
        { mode: 'spawn', freshDatabase: true, env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
      )
      await createAuthenticatedAdmin()
      await request.post('/api/automations/pull-bookings/webhook', { data: {} })

      // THEN: it is refused too
      const metadataRun = await getLatestRunByName(executeQuery, 'pull-bookings')
      const [metadataStep] = await findRunSteps(executeQuery, metadataRun.id)
      expect(metadataStep?.status).toBe('failed')
      expect(String(metadataStep?.error)).toMatch(/private|link-local|not allowed/i)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-010: rows the import creates start the record automations of their table, and a cycle those automations form stops at the record-event depth limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: an agenda table kept in step with meetings by two record
      // automations that rewrite each other — conditioned, so validation cannot
      // see the cycle — and one booking in the feed
      await mockServer.seedFile('bookings.ics', ics(...KICKOFF), 'text/calendar')
      await startServerWithSchema(mirroredAgendaApp(mockServer.getFileUrl('bookings.ics')))
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO agenda (ics_uid, title) VALUES ('booking-7f3a@calendar.example', 'Placeholder')`
      )

      // WHEN: the import creates the meeting
      const output = await runImport(request)
      expect(output.created).toBe(1)

      // THEN: the created row started the meetings automation (the positive control)
      await expect
        .poll(() => countRunsByName(executeQuery, 'meeting-to-agenda'), { timeout: 10_000 })
        .toBeGreaterThan(0)
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                `SELECT title FROM agenda WHERE ics_uid = 'booking-7f3a@calendar.example'`
              )
            ).rows[0]?.title,
          { timeout: 10_000 }
        )
        .toBe('Kick-off with Maison Vidal')

      // AND: the ping-pong stayed bounded, and the run refused at the limit says why
      await new Promise((resolve) => setTimeout(resolve, 3000))
      const meetingRuns = await countRunsByName(executeQuery, 'meeting-to-agenda')
      const agendaRuns = await countRunsByName(executeQuery, 'agenda-to-meeting')
      expect(meetingRuns + agendaRuns).toBeLessThanOrEqual(10)
      const runs = await request.get('/api/automations/runs?automationName=meeting-to-agenda')
      const refused = ((await runs.json()).runs as { status: string; error?: string }[]).filter(
        (run) => run.status === 'failed'
      )
      const agendaRunsList = await request.get(
        '/api/automations/runs?automationName=agenda-to-meeting'
      )
      const refusedAgenda = (
        (await agendaRunsList.json()).runs as { status: string; error?: string }[]
      ).filter((run) => run.status === 'failed')
      const stopped = [...refused, ...refusedAgenda]
      expect(stopped.length).toBeGreaterThan(0)
      expect(stopped[0]?.error ?? '').toMatch(/loop|depth/i)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-011: a feed of more than 5 000 events fails the step, naming the limit, and writes nothing, not even the events that come first in the file',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: two bookings already imported
      await mockServer.seedFile('bookings.ics', ics(...KICKOFF, ...DESIGN_REVIEW), 'text/calendar')
      await startServerWithSchema(importApp(mockServer.getFileUrl('bookings.ics')))
      await createAuthenticatedAdmin()
      // CONTROL: the import writes rows from this feed
      expect(await runImport(request)).toMatchObject({ created: 2 })
      const before = await meetingRows(executeQuery)

      // WHEN: the feed grows to 5 001 events, its first two renaming those bookings
      const renamedFirst = [
        ...vevent(
          'UID:booking-7f3a@calendar.example',
          'SUMMARY:Renamed kick-off',
          'DTSTART:20261103T090000Z'
        ),
        ...vevent(
          'UID:booking-91c2@calendar.example',
          'SUMMARY:Renamed review',
          'DTSTART:20261105T143000Z'
        ),
      ]
      const filler = Array.from({ length: 4999 }, (_, index) =>
        vevent(
          `UID:slot-${index}@booking.example.com`,
          'SUMMARY:Open slot',
          `DTSTART:2027${String((index % 12) + 1).padStart(2, '0')}15T090000Z`
        )
      ).flat()
      await mockServer.seedFile('bookings.ics', ics(...renamedFirst, ...filler), 'text/calendar')
      await request.post('/api/automations/pull-bookings/webhook', { data: {} })

      // THEN: the step failed on the limit
      const run = await getLatestRunByName(executeQuery, 'pull-bookings')
      expect(run.status).toBe('failed')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toMatch(/5001 events; at most 5000/)

      // AND: no row was created or changed, the first two events included
      expect(await meetingRows(executeQuery)).toEqual(before)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-012: with private addresses refused, a feed address whose name resolves to the loopback fails the step before any request is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: the outbound guard ON, and the import pointed at
      // `bookings.studio.test` — a name that spells nothing private but
      // resolves to the loopback mock, as a booking domain repointed at an
      // internal address would. Names leave through the mock as an HTTP proxy,
      // so a feed the guard wrongly lets through is fetched and counted
      // instead of failing at the machine's own resolver.
      await mockServer.seedFile('studio-bookings.ics', ics(...KICKOFF), 'text/calendar')
      const proxy = new URL(mockServer.getApiUrl('')).origin
      const direct = 'localhost,127.0.0.1,::1'
      await startServerWithSchema(
        importApp(
          mockServer
            .getFileUrl('studio-bookings.ics')
            .replace('://127.0.0.1:', '://bookings.studio.test:')
        ),
        {
          mode: 'spawn',
          env: {
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
            SOVRIUM_TEST_RESOLVE_HOST: 'bookings.studio.test=127.0.0.1',
            HTTP_PROXY: proxy,
            http_proxy: proxy,
            NO_PROXY: direct,
            no_proxy: direct,
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: the import runs
      await request.post('/api/automations/pull-bookings/webhook', { data: {} })

      // THEN: the step was refused, the mock never saw a request for the feed,
      // and no row was written.
      const run = await getLatestRunByName(executeQuery, 'pull-bookings')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toMatch(/private|loopback|not allowed|invalid_outbound_url/i)
      const seen = await mockServer.getApiRequests()
      expect(seen.filter((req) => req.path.includes('studio-bookings.ics'))).toEqual([])
      expect(await meetingRows(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-REGRESSION: bookings made on an external booking page reach the app meetings table and stay current through scheduled imports',
    { tag: '@regression' },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: one boot of the import app serves -001 to -005, -011 and -004; the
      // map, cycle, failure, refusal and private-address steps (-009, -012) reboot their own config
      await mockServer.seedFile('bookings.ics', ics(...KICKOFF, ...DESIGN_REVIEW), 'text/calendar')
      await startServerWithSchema(importApp(mockServer.getFileUrl('bookings.ics')))
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-001: a first run creates a row per event', async () => {
        const output = await runImport(request)
        expect(output).toEqual({ created: 2, updated: 0, unchanged: 0, skipped: 0, total: 2 })
        const rows = await meetingRows(executeQuery)
        expect(rows.map((row) => row.title)).toEqual([
          'Kick-off with Maison Vidal',
          'Design review',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-003: an unchanged feed writes nothing', async () => {
        const output = await runImport(request)
        expect(output).toEqual({ created: 0, updated: 0, unchanged: 2, skipped: 0, total: 2 })
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-002: a moved event is updated in place', async () => {
        await mockServer.seedFile(
          'bookings.ics',
          ics(
            ...vevent(
              'UID:booking-7f3a@calendar.example',
              'SUMMARY:Kick-off with Maison Vidal (moved)',
              'DTSTART:20261104T090000Z',
              'DTEND:20261104T100000Z',
              'DESCRIPTION:Booked from the engineering booking page'
            )
          ),
          'text/calendar'
        )
        const output = await runImport(request)
        expect(output).toEqual({ created: 0, updated: 1, unchanged: 0, skipped: 0, total: 1 })
        const rows = await meetingRows(executeQuery)
        expect(rows.map((row) => row.title)).toEqual([
          'Kick-off with Maison Vidal (moved)',
          'Design review',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-005: a series is imported once, its override skipped', async () => {
        await mockServer.seedFile(
          'bookings.ics',
          ics(
            ...vevent(
              'UID:standup@calendar.example.com',
              'SUMMARY:Weekly stand-up',
              'DTSTART:20261102T080000Z',
              'RRULE:FREQ=WEEKLY;COUNT=10'
            ),
            ...vevent(
              'UID:standup@calendar.example.com',
              'RECURRENCE-ID:20261109T080000Z',
              'SUMMARY:Weekly stand-up (moved)',
              'DTSTART:20261110T080000Z'
            )
          ),
          'text/calendar'
        )
        const output = await runImport(request)
        expect(output).toMatchObject({ created: 1, skipped: 1 })
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-011: a feed over 5 000 events writes nothing', async () => {
        const before = await meetingRows(executeQuery)
        const oversized = Array.from({ length: 5001 }, (_, index) =>
          vevent(
            `UID:slot-${index}@booking.example.com`,
            'SUMMARY:Open slot',
            'DTSTART:20270115T090000Z'
          )
        ).flat()
        await mockServer.seedFile('bookings.ics', ics(...oversized), 'text/calendar')
        await request.post('/api/automations/pull-bookings/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'pull-bookings')
        expect(run.status).toBe('failed')
        expect(await meetingRows(executeQuery)).toEqual(before)
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-004: folded, escaped, zoned text reads back whole', async () => {
        await mockServer.seedFile(
          'bookings.ics',
          ics(
            ...vevent(
              'UID:paris-workshop@calendar.example.com',
              'SUMMARY:Atelier de cadrage\\, puis déjeuner au',
              '  restaurant du marché',
              'DTSTART;TZID=Europe/Paris:20261103T093000',
              'DESCRIPTION:Bring: laptop\\; badge'
            )
          ),
          'text/calendar'
        )
        await runImport(request)
        const [workshop] = (await meetingRows(executeQuery)).filter(
          (row) => row.ics_uid === 'paris-workshop@calendar.example.com'
        )
        expect(workshop?.title).toBe('Atelier de cadrage, puis déjeuner au restaurant du marché')
        expect(workshop?.notes).toBe('Bring: laptop; badge')
        expect(iso(workshop?.starts_at)).toBe('2026-11-03T08:30:00.000Z')
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-006: a map adds a property and brings cancelled events in', async () => {
        await mockServer.seedFile(
          'bookings.ics',
          ics(
            ...vevent(
              'UID:booking-dead@calendar.example',
              'SUMMARY:Cancelled intro call',
              'STATUS:CANCELLED',
              'DTSTART:20261104T150000Z',
              'LOCATION:Studio B'
            )
          ),
          'text/calendar'
        )
        await startServerWithSchema(
          importApp(mockServer.getFileUrl('bookings.ics'), { location: 'room', status: 'state' }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        expect((await runImport(request)).created).toBe(1)
        const [row] = await meetingRows(executeQuery)
        expect([row?.title, row?.room, row?.state]).toEqual([
          'Cancelled intro call',
          'Studio B',
          'CANCELLED',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-010: an imported row starts its table automations', async () => {
        await mockServer.seedFile('bookings.ics', ics(...KICKOFF), 'text/calendar')
        await startServerWithSchema(mirroredAgendaApp(mockServer.getFileUrl('bookings.ics')), {
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        await executeQuery(
          `INSERT INTO agenda (ics_uid, title) VALUES ('booking-7f3a@calendar.example', 'Placeholder')`
        )
        expect((await runImport(request)).created).toBe(1)
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT title FROM agenda WHERE ics_uid = 'booking-7f3a@calendar.example'`
                )
              ).rows[0]?.title,
            { timeout: 10_000 }
          )
          .toBe('Kick-off with Maison Vidal')
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-008: an error status fails the step', async () => {
        await startServerWithSchema(importApp(mockServer.getApiStatusUrl(503, 'bookings.ics')), {
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        await request.post('/api/automations/pull-bookings/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'pull-bookings')
        expect(run.status).toBe('failed')
        expect(await meetingRows(executeQuery)).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-007: a step with no mapping to follow is refused', async () => {
        const { calendarFeed: _feed, ...tableWithoutFeed } = meetingsTable
        await expect(
          startServerWithSchema(
            { ...importApp('https://calendar.example.com/team.ics'), tables: [tableWithoutFeed] },
            { freshDatabase: true }
          )
        ).rejects.toThrow(/calendarFeed/)
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-009: a loopback feed is refused before any request', async () => {
        // Spawned: the private-network flag is read at boot
        await mockServer.seedFile('bookings.ics', ics(...KICKOFF), 'text/calendar')
        await startServerWithSchema(importApp(mockServer.getFileUrl('bookings.ics')), {
          mode: 'spawn',
          freshDatabase: true,
          env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' },
        })
        await createAuthenticatedAdmin()
        await request.post('/api/automations/pull-bookings/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'pull-bookings')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toMatch(/private|loopback|not allowed/i)
        expect(await meetingRows(executeQuery)).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-012: a feed name resolving to loopback is refused before any request', async () => {
        await mockServer.seedFile('studio-bookings.ics', ics(...KICKOFF), 'text/calendar')
        const proxy = new URL(mockServer.getApiUrl('')).origin
        const direct = 'localhost,127.0.0.1,::1'
        await startServerWithSchema(
          importApp(
            mockServer
              .getFileUrl('studio-bookings.ics')
              .replace('://127.0.0.1:', '://bookings.studio.test:')
          ),
          {
            mode: 'spawn',
            freshDatabase: true,
            env: {
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
              SOVRIUM_TEST_RESOLVE_HOST: 'bookings.studio.test=127.0.0.1',
              HTTP_PROXY: proxy,
              http_proxy: proxy,
              NO_PROXY: direct,
              no_proxy: direct,
            },
          }
        )
        await createAuthenticatedAdmin()
        await request.post('/api/automations/pull-bookings/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'pull-bookings')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toMatch(/private|loopback|not allowed|invalid_outbound_url/i)
        const seen = await mockServer.getApiRequests()
        expect(seen.filter((req) => req.path.includes('studio-bookings.ics'))).toEqual([])
        expect(await meetingRows(executeQuery)).toEqual([])
      })
    }
  )
})
