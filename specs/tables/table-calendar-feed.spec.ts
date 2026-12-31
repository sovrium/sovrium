/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { recordToasts } from '@/specs/fixtures/in-flight'
import { createTelemetryCollector } from '@/specs/fixtures/telemetry'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Table Calendar Feed
 *
 * User Story: US-TABLES-TABLE-CALENDAR-FEED
 * Source: docs/user-stories/as-developer/tables/table-calendar-feed.md
 *
 * `tables[].calendarFeed: { start, end?, title, description? }` publishes the
 * rows of a table as an iCalendar feed. A signed-in reader mints her own
 * address with `POST /api/tables/{table}/calendar-feed/token`; the address
 * `/api/tables/{table}/calendar-feed/{token}.ics` is then read WITHOUT a session, the way
 * a calendar app polls it, and answers as its owner: row-level rules and
 * field-level read permissions apply at fetch time.
 *
 * Every feed read below happens after `signOut()`, so a feed that leaned on
 * the test's session cookie would fail rather than pass.
 */

test.use({ serverMode: 'inprocess' })

/** The meetings table every criterion boots, with its feed and its row rule. */
const meetingsApp = {
  name: 'atelier-meetings',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'meetings',
      labelPlural: 'Atelier meetings',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'starts_at', type: 'datetime' as const },
        { id: 3, name: 'ends_at', type: 'datetime' as const },
        { id: 4, name: 'notes', type: 'long-text' as const },
        { id: 5, name: 'host', type: 'user' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'notes', read: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'host', operator: 'eq' as const, value: '$currentUser.id' } },
      },
      calendarFeed: { start: 'starts_at', end: 'ends_at', title: 'title', description: 'notes' },
    },
  ],
} as const

/** A leave table: day-valued, so its events are all-day. */
const leaveApp = {
  name: 'atelier-leave',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'leave',
      fields: [
        { id: 1, name: 'reason', type: 'single-line-text' as const },
        { id: 2, name: 'first_day', type: 'date' as const },
        { id: 3, name: 'last_day', type: 'date' as const },
        { id: 4, name: 'details', type: 'long-text' as const },
      ],
      permissions: { read: ['admin', 'member'] },
      calendarFeed: {
        start: 'first_day',
        end: 'last_day',
        title: 'reason',
        description: 'details',
      },
    },
  ],
} as const

/** A meetings table carrying the feed under test, for the refusal criterion. */
const withFeed = (calendarFeed: Record<string, string>) => ({
  name: 'atelier-meetings',
  tables: [
    {
      id: 1,
      name: 'meetings',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'starts_at', type: 'datetime' as const },
        { id: 3, name: 'last_day', type: 'date' as const },
        { id: 4, name: 'attendees', type: 'integer' as const },
      ],
      calendarFeed: calendarFeed as { start: string; title: string },
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/** Mint the signed-in caller's feed address for a table; answers its path. */
async function mintFeed(request: APIRequestContext, table: string): Promise<string> {
  const response = await request.post(`/api/tables/${table}/calendar-feed/token`)
  expect(response.status(), await response.text()).toBe(201)
  const { url } = (await response.json()) as { url: string }
  expect(url).toMatch(new RegExp(`/api/tables/${table}/calendar-feed/[0-9a-f]{64}\\.ics$`))
  return new URL(url).pathname
}

/** The feed body with its folded lines joined back (RFC 5545 §3.1). */
const unfold = (body: string): string => body.replace(/\r\n[ \t]/g, '')

/** Each VEVENT of a feed as a map from property (with its parameters) to value. */
function eventsOf(body: string): ReadonlyArray<Readonly<Record<string, string>>> {
  const blocks = unfold(body).split('BEGIN:VEVENT\r\n').slice(1)
  return blocks.map((block) =>
    Object.fromEntries(
      block
        .split('END:VEVENT')[0]!
        .split('\r\n')
        .filter((line) => line.includes(':'))
        .map((line) => {
          const colon = line.indexOf(':')
          return [line.slice(0, colon), line.slice(colon + 1)]
        })
    )
  )
}

/** The SUMMARY of every event of a feed, sorted. */
const summariesOf = (body: string): readonly string[] =>
  eventsOf(body)
    .map((event) => event['SUMMARY'] ?? '')
    .sort()

/**
 * The boot env that makes every trace and log of a request observable: debug
 * access logs on stdout, and every span and log exported to a collector.
 * Read at boot, so a server using it is spawned (`mode: 'spawn'`).
 */
const observedEnv = (collectorUrl: string) => ({
  LOG_LEVEL: 'debug',
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collectorUrl,
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: collectorUrl,
  OTEL_TRACES_SAMPLER: 'always_on',
  OTEL_BSP_SCHEDULE_DELAY: '500',
})

/**
 * The live sessions of a training studio: each member's registrations publish
 * her own feed, whose start is the registered live's date read through a
 * lookup and whose title is the live itself. The lives also count their
 * registrations, which is no cycle. A live that is not yet published is hidden from members.
 */
const livesApp = (
  calendarFeed: Record<string, string> = { start: 'live_starts', title: 'live' }
) => ({
  name: 'studio-lives',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'lives',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'starts_at', type: 'datetime' as const },
        { id: 3, name: 'published', type: 'checkbox' as const },
        {
          id: 4,
          name: 'registrations',
          type: 'relationship' as const,
          relatedTable: 'registrations',
          relationType: 'one-to-many' as const,
          foreignKey: 'live',
        },
        { id: 5, name: 'seats_taken', type: 'count' as const, relationshipField: 'registrations' },
        {
          id: 6,
          name: 'attendee_signups',
          type: 'lookup' as const,
          relationshipField: 'registrations',
          relatedField: 'signed_up_at',
        },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'published', operator: 'eq' as const, value: true } },
      },
    },
    {
      id: 2,
      name: 'registrations',
      fields: [
        {
          id: 1,
          name: 'live',
          type: 'relationship' as const,
          relatedTable: 'lives',
          relationType: 'many-to-one' as const,
        },
        {
          id: 2,
          name: 'live_starts',
          type: 'lookup' as const,
          relationshipField: 'live',
          relatedField: 'starts_at',
        },
        { id: 3, name: 'member', type: 'user' as const },
        { id: 4, name: 'signed_up_at', type: 'datetime' as const },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'member', operator: 'eq' as const, value: '$currentUser.id' } },
      },
      calendarFeed: calendarFeed as { start: string; title: string },
    },
  ],
})

/** The meetings app with a home page offering the reader her own feed address. */
const subscribeApp = {
  ...meetingsApp,
  pages: [
    {
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-US',
        title: 'Atelier meetings',
        description: 'The meetings of the atelier',
      },
      components: [
        { type: 'text', element: 'h1', content: 'Atelier meetings' },
        {
          type: 'button',
          content: 'Subscribe in my calendar',
          action: {
            type: 'calendarFeed',
            table: 'meetings',
            onSuccess: { toast: { message: 'Address copied. Paste it in your calendar app.' } },
          },
        },
      ],
    },
  ],
} as const

/** A feed address as a page copies it: `webcal://` and the token path. */
const WEBCAL_ADDRESS =
  /^webcal:\/\/[^/]+(\/api\/tables\/meetings\/calendar-feed\/[0-9a-f]{64}\.ics)$/

/** Any feed token path, which must never reach a page before a press. */
const ANY_FEED_PATH = /calendar-feed\/[0-9a-f]{64}/

test.describe('US-TABLES-TABLE-CALENDAR-FEED: Subscribe to a Table From Any Calendar App', () => {
  test(
    'APP-TABLES-CALENDAR-FEED-001: a member mints her feed address and, signed out, reads one event per row that has a start, with its title, served as an iCalendar calendar named after the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a member hosting two meetings with a start and one without
      await startServerWithSchema(meetingsApp)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, ends_at, host) VALUES
          ('Kick-off with Maison Vidal', '2026-11-03T09:00:00.000Z', '2026-11-03T10:00:00.000Z', '${ines.id}'),
          ('Design review', '2026-11-05T14:30:00.000Z', '2026-11-05T15:30:00.000Z', '${ines.id}'),
          ('Follow-up, date to be set', NULL, NULL, '${ines.id}')`
      )

      // WHEN: she mints her address, signs out, and the address is fetched
      const feedPath = await mintFeed(request, 'meetings')
      await signOut()
      const feed = await request.get(feedPath)

      // THEN: an iCalendar calendar named after the table, not cached, not indexed
      expect(feed.status()).toBe(200)
      expect(feed.headers()['content-type']).toBe('text/calendar; charset=utf-8')
      expect(feed.headers()['cache-control']).toBe('private, no-store')
      expect(feed.headers()['x-robots-tag']).toBe('noindex')
      const body = unfold(await feed.text())
      expect(body.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true)
      expect(body).toContain('\r\nPRODID:-//Sovrium//Calendar Feed//EN\r\n')
      expect(body).toContain('\r\nMETHOD:PUBLISH\r\n')
      expect(body).toContain('\r\nX-WR-CALNAME:Atelier meetings\r\n')
      expect(body).toContain('\r\nREFRESH-INTERVAL;VALUE=DURATION:PT1H\r\n')
      expect(body.endsWith('END:VCALENDAR\r\n')).toBe(true)

      // AND: one event per row with a start; the undated row has none
      expect(summariesOf(body)).toEqual(['Design review', 'Kick-off with Maison Vidal'])
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-002: a datetime row becomes a timed event in UTC and a date row an all-day event that ends the day after its last day, each with a UID that stays the same when the row is edited',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a meeting hosted by a member
      await startServerWithSchema(meetingsApp)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      await executeQuery(
        `INSERT INTO meetings (id, title, starts_at, ends_at, host) VALUES
          (41, 'Supplier call', '2026-11-03T09:00:00.000Z', '2026-11-03T09:45:00.000Z', '${ines.id}')`
      )
      const feedPath = await mintFeed(request, 'meetings')
      await signOut()

      // WHEN: the feed is fetched
      const [meeting] = eventsOf(await (await request.get(feedPath)).text())

      // THEN: the event is timed, in UTC, and its UID names the table and the row
      expect(meeting?.['DTSTART']).toBe('20261103T090000Z')
      expect(meeting?.['DTEND']).toBe('20261103T094500Z')
      expect(meeting?.['UID']).toMatch(/^meetings-41@/)
      expect(meeting?.['DTSTAMP']).toMatch(/^\d{8}T\d{6}Z$/)

      // WHEN: the row is renamed and moved, and the feed is fetched again
      await executeQuery(
        `UPDATE meetings SET title = 'Supplier call (moved)', starts_at = '2026-11-04T09:00:00.000Z', ends_at = '2026-11-04T09:45:00.000Z' WHERE id = 41`
      )
      const [moved] = eventsOf(await (await request.get(feedPath)).text())

      // THEN: the same UID carries the new title and times
      expect(moved?.['UID']).toBe(meeting?.['UID'])
      expect(moved?.['SUMMARY']).toBe('Supplier call (moved)')
      expect(moved?.['DTSTART']).toBe('20261104T090000Z')

      // GIVEN: a leave table, whose fields hold days
      await startServerWithSchema(leaveApp, { freshDatabase: true })
      await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
      await executeQuery(
        `INSERT INTO leave (reason, first_day, last_day) VALUES
          ('Annual leave', '2026-12-21', '2026-12-31'),
          ('Training day', '2026-11-12', NULL)`
      )
      const leavePath = await mintFeed(request, 'leave')
      await signOut()

      // WHEN: the leave feed is fetched
      const leave = eventsOf(await (await request.get(leavePath)).text())
      const annual = leave.find((event) => event['SUMMARY'] === 'Annual leave')
      const training = leave.find((event) => event['SUMMARY'] === 'Training day')

      // THEN: each is all-day, and its exclusive end is the day after its last day
      expect(annual?.['DTSTART;VALUE=DATE']).toBe('20261221')
      expect(annual?.['DTEND;VALUE=DATE']).toBe('20270101')
      expect(training?.['DTSTART;VALUE=DATE']).toBe('20261112')
      expect(training?.['DTEND;VALUE=DATE']).toBe('20261113')
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-003: the feed is written in RFC 5545 form: CRLF line endings, long lines folded at 75 octets, and commas, semicolons, backslashes and line breaks escaped in text',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: an all-day leave whose details hold every character TEXT escapes,
      // and a reason long enough, with accented letters, to need folding
      await startServerWithSchema(leaveApp)
      await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
      const reason =
        'Congé de formation — sécurité, premiers secours; évacuation des ateliers de Montreuil et de Bagnolet'
      await executeQuery(
        `INSERT INTO leave (reason, first_day, details) VALUES ($1, '2026-11-12', $2)`,
        [reason, 'Bring: badge, gloves; boots\nRoom C:\\atelier']
      )
      const feedPath = await mintFeed(request, 'leave')
      await signOut()

      // WHEN: the feed is fetched as raw bytes
      const raw = await (await request.get(feedPath)).body()
      const text = raw.toString('utf8')

      // THEN: every line ends with CRLF and none is longer than 75 octets
      expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/)
      for (const line of text.split('\r\n')) {
        expect(Buffer.byteLength(line, 'utf8'), line).toBeLessThanOrEqual(75)
      }

      // AND: the long reason was folded, and reads back whole once unfolded
      expect(text).toContain('\r\n ')
      const [event] = eventsOf(text)
      expect(event?.['SUMMARY']).toBe(
        'Congé de formation — sécurité\\, premiers secours\\; évacuation des ateliers de Montreuil et de Bagnolet'
      )

      // AND: the details are escaped, the line break written as \n
      expect(event?.['DESCRIPTION']).toBe('Bring: badge\\, gloves\\; boots\\nRoom C:\\\\atelier')
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-004: two members feeds of the same table each list only the rows a row-level rule lets that member read',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: two members, each hosting their own meetings
      await startServerWithSchema(meetingsApp)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      const inesFeed = await mintFeed(request, 'meetings')
      await signOut()
      const { user: kofi } = await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
      const kofiFeed = await mintFeed(request, 'meetings')
      await signOut()
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, host) VALUES
          ('Ines - Maison Vidal kick-off', '2026-11-03T09:00:00.000Z', '${ines.id}'),
          ('Ines - Quarterly review', '2026-11-10T09:00:00.000Z', '${ines.id}'),
          ('Kofi - Supplier call', '2026-11-04T13:00:00.000Z', '${kofi.id}')`
      )

      // WHEN: both addresses are fetched, without a session
      const inesBody = await (await request.get(inesFeed)).text()
      const kofiBody = await (await request.get(kofiFeed)).text()

      // THEN: each feed holds its owner's meetings and none of the other's
      expect(summariesOf(inesBody)).toEqual([
        'Ines - Maison Vidal kick-off',
        'Ines - Quarterly review',
      ])
      expect(summariesOf(kofiBody)).toEqual(['Kofi - Supplier call'])
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-005: a field the feed owner may not read is left out of her events while an admin feed shows it, and a row whose start she may not read is left out whole',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a member's meeting whose admin-only notes hold a searchable marker
      await startServerWithSchema(meetingsApp)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      const memberFeed = await mintFeed(request, 'meetings')
      await signOut()
      const { user: admin } = await createAuthenticatedAdmin({ email: 'claire.admin@example.com' })
      const adminFeed = await mintFeed(request, 'meetings')
      await signOut()
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, notes, host) VALUES
          ('Salary review', '2026-11-06T10:00:00.000Z', 'Budget ceiling 48731 EUR', '${ines.id}'),
          ('Salary review (admin copy)', '2026-11-06T10:00:00.000Z', 'Budget ceiling 48731 EUR', '${admin.id}')`
      )
      // CONTROL: the notes are stored on the member's row
      const stored = await executeQuery(`SELECT notes FROM meetings WHERE host = '${ines.id}'`)
      expect(stored.rows[0]?.notes).toBe('Budget ceiling 48731 EUR')

      // WHEN: both feeds are fetched
      const memberBody = await (await request.get(memberFeed)).text()
      const adminBody = await (await request.get(adminFeed)).text()

      // THEN: the member's event has its title and no notes at all
      const [memberEvent] = eventsOf(memberBody)
      expect(memberEvent?.['SUMMARY']).toBe('Salary review')
      expect(memberEvent).not.toHaveProperty('DESCRIPTION')
      expect(memberBody).not.toContain('48731')

      // AND: the admin, who may read the notes, sees them
      expect(eventsOf(adminBody).map((event) => event['DESCRIPTION'])).toContain(
        'Budget ceiling 48731 EUR'
      )

      // GIVEN: the same table where only admins may read when a meeting starts
      await startServerWithSchema(
        {
          ...meetingsApp,
          tables: [
            {
              ...meetingsApp.tables[0],
              permissions: {
                read: ['admin', 'member'],
                fields: [{ field: 'starts_at', read: ['admin'] }],
              },
            },
          ],
        },
        { freshDatabase: true }
      )
      const { user: kofi } = await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
      const hiddenStartFeed = await mintFeed(request, 'meetings')
      await signOut()
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, host) VALUES ('Board interview', '2026-11-09T08:00:00.000Z', '${kofi.id}')`
      )

      // WHEN: the member's feed is fetched
      const hiddenStartBody = await (await request.get(hiddenStartFeed)).text()

      // THEN: the calendar is served, without the row he cannot place
      expect(hiddenStartBody).toContain('BEGIN:VCALENDAR')
      expect(eventsOf(hiddenStartBody)).toEqual([])
      expect(hiddenStartBody).not.toContain('Board interview')
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-006: minting a second address replaces the first, which answers 404, and revoking the address makes it answer 404',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member with one meeting and a feed address
      await startServerWithSchema(meetingsApp)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, host) VALUES ('Weekly sync', '2026-11-03T09:00:00.000Z', '${ines.id}')`
      )
      const first = await mintFeed(request, 'meetings')
      expect((await request.get(first)).status()).toBe(200)

      // WHEN: she mints again
      const second = await mintFeed(request, 'meetings')

      // THEN: the first address is gone and the second serves the feed
      expect(second).not.toBe(first)
      expect((await request.get(first)).status()).toBe(404)
      expect(summariesOf(await (await request.get(second)).text())).toEqual(['Weekly sync'])

      // AND: the status reports a live address without revealing it
      const status = await request.get('/api/tables/meetings/calendar-feed/token')
      expect(status.status()).toBe(200)
      const statusBody = await status.text()
      expect(JSON.parse(statusBody)).toMatchObject({ active: true })
      expect(statusBody).not.toContain(second.split('/').pop()!.replace('.ics', ''))

      // WHEN: she revokes it
      const revoked = await request.delete('/api/tables/meetings/calendar-feed/token')

      // THEN: the address answers 404, and the status says there is none
      expect(revoked.status()).toBe(204)
      expect((await request.get(second)).status()).toBe(404)
      const after = await request.get('/api/tables/meetings/calendar-feed/token')
      expect(await after.json()).toMatchObject({ active: false })
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-007: an unknown token, a token used on another table path, and the token of a banned or a removed account all answer 404 with the same body',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a member with a meetings feed, and a second table that also has a feed
      await startServerWithSchema({
        ...meetingsApp,
        tables: [...meetingsApp.tables, { ...leaveApp.tables[0], id: 2 }],
      })
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, host) VALUES ('Weekly sync', '2026-11-03T09:00:00.000Z', '${ines.id}')`
      )
      const feedPath = await mintFeed(request, 'meetings')
      const token = feedPath.split('/').pop()!
      await signOut()
      const { user: kofi } = await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, host) VALUES ('Supplier call', '2026-11-04T13:00:00.000Z', '${kofi.id}')`
      )
      const kofiFeed = await mintFeed(request, 'meetings')
      await signOut()
      // CONTROL: both addresses work
      expect((await request.get(feedPath)).status()).toBe(200)
      expect((await request.get(kofiFeed)).status()).toBe(200)

      // WHEN: an unknown token and her token on the other table's path are fetched
      const unknown = await request.get(`/api/tables/meetings/calendar-feed/${'0'.repeat(64)}.ics`)
      const crossTable = await request.get(`/api/tables/leave/calendar-feed/${token}`)

      // THEN: both are 404 with one and the same body
      expect(unknown.status()).toBe(404)
      expect(crossTable.status()).toBe(404)
      const notFound = await unknown.text()
      expect(await crossTable.text()).toBe(notFound)

      // WHEN: an admin bans Kofi and removes Ines's account
      await createAuthenticatedAdmin({ email: 'claire.admin@example.com' })
      const ban = await request.post('/api/auth/admin/ban-user', { data: { userId: kofi.id } })
      expect(ban.status()).toBe(200)
      const removal = await request.post('/api/auth/admin/remove-user', {
        data: { userId: ines.id },
      })
      expect(removal.status()).toBe(200)
      await signOut()

      // THEN: both addresses answer exactly as an unknown one
      const banned = await request.get(kofiFeed)
      expect(banned.status()).toBe(404)
      expect(await banned.text()).toBe(notFound)
      const removed = await request.get(feedPath)
      expect(removed.status()).toBe(404)
      expect(await removed.text()).toBe(notFound)

      // AND: erasure took the removed account's token row with it
      const leftover = await executeQuery(
        `SELECT COUNT(*)::int AS n FROM system.calendar_feed_tokens WHERE user_id = '${ines.id}'`
      )
      expect(leftover.rows[0]?.n).toBe(0)
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-008: a person who may not read the table, or a table without a calendar feed, cannot mint, read or revoke an address and gets 404, and a request without a session gets 401',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedViewer, signOut }) => {
      // GIVEN: meetings readable by admins and members only, and a notes table without a feed
      await startServerWithSchema({
        ...meetingsApp,
        tables: [
          ...meetingsApp.tables,
          {
            id: 2,
            name: 'notes',
            fields: [
              { id: 1, name: 'body', type: 'long-text' as const },
              { id: 2, name: 'noted_at', type: 'datetime' as const },
            ],
            permissions: { read: ['admin', 'member', 'viewer'] },
          },
        ],
      })

      // WHEN / THEN: a request without a session is refused as unauthenticated
      expect((await request.post('/api/tables/meetings/calendar-feed/token')).status()).toBe(401)

      // WHEN: a viewer, who may not read meetings, tries every route
      await createAuthenticatedViewer({ email: 'paul.viewer@example.com' })
      const routes = ['meetings', 'notes', 'no_such_table'].flatMap((table) => [
        request.post(`/api/tables/${table}/calendar-feed/token`),
        request.get(`/api/tables/${table}/calendar-feed/token`),
        request.delete(`/api/tables/${table}/calendar-feed/token`),
      ])

      // THEN: each one is 404 — the table he may not read, the table without a
      // feed, and the table that does not exist are indistinguishable
      for (const response of await Promise.all(routes)) {
        expect(response.status(), response.url()).toBe(404)
      }
      await signOut()
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-009: a feed follows its owner rights when it is fetched: a row reassigned away from her and a trashed row leave her feed, a row reassigned to her joins it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: two members, who may trash meetings; Ines hosts three, Kofi one
      await startServerWithSchema({
        ...meetingsApp,
        tables: [
          {
            ...meetingsApp.tables[0],
            permissions: { ...meetingsApp.tables[0].permissions, delete: ['admin', 'member'] },
          },
        ],
      })
      const { user: kofi } = await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
      await signOut()
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      await executeQuery(
        `INSERT INTO meetings (id, title, starts_at, host) VALUES
          (1, 'Client workshop', '2026-11-03T09:00:00.000Z', '${ines.id}'),
          (2, 'Handover to Kofi', '2026-11-04T09:00:00.000Z', '${ines.id}'),
          (3, 'Cancelled offsite', '2026-11-05T09:00:00.000Z', '${ines.id}'),
          (4, 'Kofi passes this one on', '2026-11-06T09:00:00.000Z', '${kofi.id}')`
      )
      const feedPath = await mintFeed(request, 'meetings')

      // WHEN: she trashes one of hers, and two meetings change host after the address was made
      const trashed = await request.delete('/api/tables/meetings/records/3')
      expect(trashed.status()).toBe(204)
      await signOut()
      await executeQuery([
        `UPDATE meetings SET host = '${kofi.id}' WHERE id = 2`,
        `UPDATE meetings SET host = '${ines.id}' WHERE id = 4`,
      ])
      const body = await (await request.get(feedPath)).text()

      // THEN: the feed is what she may read now
      expect(summariesOf(body)).toEqual(['Client workshop', 'Kofi passes this one on'])
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-010: the config is refused when the feed start names a missing field, when its title names a field that is not text, and when its end is of another type than its start',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a meetings table with a datetime, a date and a number field
      // WHEN / THEN: a start the table does not have is refused, naming it
      await expect(
        startServerWithSchema(withFeed({ start: 'begins_at', title: 'title' }))
      ).rejects.toThrow(/calendarFeed\.start 'begins_at' names no field/)

      // WHEN / THEN: a number title is refused
      await expect(
        startServerWithSchema(withFeed({ start: 'starts_at', title: 'attendees' }))
      ).rejects.toThrow(/calendarFeed\.title 'attendees' is a integer field/)

      // WHEN / THEN: a date end under a datetime start is refused
      await expect(
        startServerWithSchema(withFeed({ start: 'starts_at', end: 'last_day', title: 'title' }))
      ).rejects.toThrow(/same type/)
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-011: the token of a fetched feed appears in no server log line, no exported span and no exported log record, which name the route template instead',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
      serverOutput,
    }) => {
      test.setTimeout(60_000)
      // GIVEN: a server whose access log, spans and log records are all captured
      const collector = await createTelemetryCollector()
      try {
        await startServerWithSchema(meetingsApp, {
          mode: 'spawn',
          env: observedEnv(collector.url),
        })
        const { user: ines } = await createAuthenticatedMember({
          email: 'ines.durand@example.com',
        })
        await executeQuery(
          `INSERT INTO meetings (title, starts_at, host) VALUES ('Weekly sync', '2026-11-03T09:00:00.000Z', '${ines.id}')`
        )
        const feedPath = await mintFeed(request, 'meetings')
        const token = feedPath.split('/').pop()!.replace('.ics', '')
        await signOut()

        // WHEN: the feed is fetched, and an unknown token too
        expect((await request.get(feedPath)).status()).toBe(200)
        const unknownToken = 'f'.repeat(64)
        const unknown = `/api/tables/meetings/calendar-feed/${unknownToken}.ics`
        expect((await request.get(unknown)).status()).toBe(404)
        const traces = await collector.waitForRequest(
          (r) => r.path === '/v1/traces' && r.body.includes('calendar-feed/:token.ics'),
          15_000
        )

        // THEN (control): the request was logged and traced, under the route template
        expect(serverOutput()).toContain('calendar-feed')
        const { spans } = collector.parseOtlpTraces(traces.body)
        const root = spans.find(
          (span) => span.name.startsWith('http.server GET') && span.name.includes('calendar-feed')
        )
        expect(root?.attributes['route']).toBe('/api/tables/:table/calendar-feed/:token.ics')

        // AND: neither token is in the stdout, a span or a log record
        for (const secret of [token, unknownToken]) {
          expect(serverOutput()).not.toContain(secret)
          for (const received of collector.requests) {
            expect(received.body, received.path).not.toContain(secret)
          }
        }
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-012: when a table stops declaring a calendar feed, or leaves the config, its addresses are deleted at boot, so declaring the feed again revives none of them',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: a member holding an address for the meetings feed and one for the leave feed
      const bothFeeds = {
        ...meetingsApp,
        tables: [...meetingsApp.tables, { ...leaveApp.tables[0], id: 2 }],
      }
      await startServerWithSchema(bothFeeds)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      await executeQuery([
        `INSERT INTO meetings (title, starts_at, host) VALUES ('Weekly sync', '2026-11-03T09:00:00.000Z', '${ines.id}')`,
        `INSERT INTO leave (reason, first_day, last_day) VALUES ('Autumn break', '2026-11-09', '2026-11-13')`,
      ])
      const meetingsFeed = await mintFeed(request, 'meetings')
      const leaveFeed = await mintFeed(request, 'leave')
      await signOut()
      const addressesOf = async (table: string): Promise<number> =>
        (
          await executeQuery(
            `SELECT COUNT(*)::int AS n FROM system.calendar_feed_tokens WHERE table_name = '${table}'`
          )
        ).rows[0]?.n
      const { calendarFeed: _dropped, ...meetingsWithoutFeed } = meetingsApp.tables[0]

      // WHEN: the app reboots on the same database with the feed removed from meetings only
      await startServerWithSchema({
        ...bothFeeds,
        tables: [meetingsWithoutFeed, { ...leaveApp.tables[0], id: 2 }],
      })

      // THEN: the meetings address is gone from the store, and answers 404
      expect(await addressesOf('meetings')).toBe(0)
      expect((await request.get(meetingsFeed)).status()).toBe(404)
      // CONTROL: the table that still declares its feed keeps its address, which still serves
      expect(await addressesOf('leave')).toBe(1)
      expect(summariesOf(await (await request.get(leaveFeed)).text())).toEqual(['Autumn break'])

      // WHEN: the feed is declared on meetings again
      await startServerWithSchema(bothFeeds)

      // THEN: her old address stays dead
      expect((await request.get(meetingsFeed)).status()).toBe(404)
      // CONTROL: the restored feed itself serves — an address minted now reads her meeting
      await signIn({ email: 'ines.durand@example.com', password: 'TestPassword123!' })
      const freshFeed = await mintFeed(request, 'meetings')
      await signOut()
      expect(summariesOf(await (await request.get(freshFeed)).text())).toEqual(['Weekly sync'])

      // WHEN: the leave table, emptied first (a boot never drops a populated
      // table), leaves the config altogether
      await executeQuery('DELETE FROM leave')
      await startServerWithSchema(meetingsApp)

      // THEN: its address is deleted too
      expect(await addressesOf('leave')).toBe(0)
      expect((await request.get(leaveFeed)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-013: a HEAD request on a feed address answers as a GET would, with its status and headers and no body, so a calendar app probing the address before subscribing is not turned away',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a member's feed address, read signed out
      await startServerWithSchema(meetingsApp)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, host) VALUES ('Weekly sync', '2026-11-03T09:00:00.000Z', '${ines.id}')`
      )
      const feedPath = await mintFeed(request, 'meetings')
      await signOut()
      // CONTROL: the address serves the feed to a GET
      const get = await request.get(feedPath)
      expect(get.status()).toBe(200)
      expect(summariesOf(await get.text())).toEqual(['Weekly sync'])

      // WHEN: a calendar app probes the same address with HEAD
      const head = await request.head(new URL(feedPath, get.url()).toString())

      // THEN: the same status and calendar headers, and no body
      expect(head.status()).toBe(200)
      expect(head.headers()['content-type']).toBe('text/calendar; charset=utf-8')
      expect(head.headers()['cache-control']).toBe('private, no-store')
      expect(await head.body()).toHaveLength(0)

      // AND: HEAD on an unknown address is the same 404 a GET gets, never a 401
      const unknown = `/api/tables/meetings/calendar-feed/${'0'.repeat(64)}.ics`
      expect((await request.get(unknown)).status()).toBe(404)
      expect((await request.head(new URL(unknown, get.url()).toString())).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-014: behind a declared public address, a minted feed address starts with that address and every event UID names its host, never the address the server listens on',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: an instance declaring its public https address, as behind a TLS proxy
      const publicOrigin = 'https://calendar.atelier-vidal.example'
      await startServerWithSchema(meetingsApp, { env: { BASE_URL: publicOrigin } })
      // On a public posture the sign-in fixtures meet the origin check: sign up only
      const { user: ines } = await signUp({
        email: 'ines.durand@example.com',
        password: 'TestPassword123!',
        name: 'Ines Durand',
      })
      await executeQuery(
        `INSERT INTO meetings (id, title, starts_at, host) VALUES (1, 'Weekly sync', '2026-11-03T09:00:00.000Z', '${ines.id}')`
      )

      // WHEN: she mints her address
      const minted = await request.post('/api/tables/meetings/calendar-feed/token')
      expect(minted.status(), await minted.text()).toBe(201)
      const { url } = (await minted.json()) as { url: string }

      // THEN: it is built on the public address, not on the one the request reached
      expect(url.startsWith(`${publicOrigin}/api/tables/meetings/calendar-feed/`)).toBe(true)
      // CONTROL: the request reached another host, so the two are distinguishable
      const listeningHost = new URL(minted.url()).hostname
      expect(listeningHost).not.toBe('calendar.atelier-vidal.example')

      // AND: the event UID names the public host, not the one the poll reached
      const body = await (await request.get(new URL(url).pathname)).text()
      expect(eventsOf(body).map((event) => event['UID'])).toEqual([
        'meetings-1@calendar.atelier-vidal.example',
      ])
      expect(body).not.toContain(`@${listeningHost}`)
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-015: a feed mapping location and url gives each event a LOCATION and a URL line with the row values, text-escaped, and a reader who may not read the location field gets events without one',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a meetings table whose feed maps a room and a join link, the room
      // readable by admins only
      const workshopsApp = {
        ...meetingsApp,
        tables: [
          {
            ...meetingsApp.tables[0],
            fields: [
              ...meetingsApp.tables[0].fields,
              { id: 6, name: 'room', type: 'single-line-text' as const },
              { id: 7, name: 'join_link', type: 'url' as const },
            ],
            permissions: {
              read: ['admin', 'member'],
              fields: [{ field: 'room', read: ['admin'] }],
            },
            calendarFeed: {
              start: 'starts_at',
              end: 'ends_at',
              title: 'title',
              location: 'room',
              url: 'join_link',
            },
          },
        ],
      }
      await startServerWithSchema(workshopsApp)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      const memberFeed = await mintFeed(request, 'meetings')
      await signOut()
      const { user: admin } = await createAuthenticatedAdmin({ email: 'claire.admin@example.com' })
      const adminFeed = await mintFeed(request, 'meetings')
      await signOut()
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, ends_at, room, join_link, host) VALUES
          ('Quarterly planning', '2026-11-12T09:00:00.000Z', '2026-11-12T11:00:00.000Z', 'Salle Rivoli, 2e étage', 'https://meet.example.com/q4-planning', '${admin.id}'),
          ('Onboarding call', '2026-11-13T15:00:00.000Z', '2026-11-13T15:30:00.000Z', 'Salle Rivoli, 2e étage', 'https://meet.example.com/onboarding-ines', '${ines.id}')`
      )

      // WHEN: the admin's feed is fetched, signed out
      const adminBody = await (await request.get(adminFeed)).text()

      // THEN: her event carries the place, its comma escaped, and the join link
      const adminEvent = eventsOf(adminBody).find(
        (event) => event['SUMMARY'] === 'Quarterly planning'
      )
      expect(adminEvent, adminBody).toBeDefined()
      expect(adminEvent?.['LOCATION']).toBe('Salle Rivoli\\, 2e étage')
      expect(adminEvent?.['URL']).toBe('https://meet.example.com/q4-planning')

      // WHEN: the member's feed is fetched
      const memberBody = await (await request.get(memberFeed)).text()

      // THEN: her event has its link and no place, which she may not read
      const [memberEvent] = eventsOf(memberBody)
      expect(memberEvent?.['SUMMARY']).toBe('Onboarding call')
      expect(memberEvent?.['URL']).toBe('https://meet.example.com/onboarding-ines')
      expect(memberEvent).not.toHaveProperty('LOCATION')
      expect(memberBody).not.toContain('Rivoli')
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-016: the config is refused when the feed url names a field that is not a url field, and when its location names a field that is not text, each message naming the key and the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a meetings table with a text title, a datetime and a number field
      // WHEN / THEN: a url read from a text field is refused, naming the key and the field
      await expect(
        startServerWithSchema(withFeed({ start: 'starts_at', title: 'title', url: 'title' }))
      ).rejects.toThrow(/calendarFeed\.url 'title' is a single-line-text field/)

      // WHEN / THEN: a location read from a number field is refused
      await expect(
        startServerWithSchema(
          withFeed({ start: 'starts_at', title: 'title', location: 'attendees' })
        )
      ).rejects.toThrow(/calendarFeed\.location 'attendees' is a integer field/)
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-017: a feed reads its start through a lookup and its title from a relationship, so a member sees each live she registered for at its own time, never a live she may not read, and a lookup through a one-to-many relationship is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: the studio, whose lives also count their registrations, boots
      await startServerWithSchema(livesApp())
      await executeQuery(
        `INSERT INTO lives (id, title, starts_at, published) VALUES
          (101, 'Config basics', '2026-12-04T13:00:00.000Z', true),
          (102, 'Automations deep dive', '2026-12-11T16:30:00.000Z', true),
          (103, 'Unannounced preview', '2026-12-18T09:00:00.000Z', false)`
      )
      const { user: lea } = await createAuthenticatedMember({ email: 'lea.martin@example.com' })

      // AND: Léa registered for the two published lives and the unannounced
      // one, and someone else registered for the first
      await executeQuery(
        `INSERT INTO registrations (live, member, signed_up_at) VALUES
          (101, '${lea.id}', '2026-11-20T08:00:00.000Z'),
          (102, '${lea.id}', '2026-11-21T08:00:00.000Z'),
          (103, '${lea.id}', '2026-11-22T08:00:00.000Z'),
          (101, NULL, '2026-11-23T08:00:00.000Z')`
      )

      // WHEN: she mints her address, signs out, and her calendar reads it
      const feedPath = await mintFeed(request, 'registrations')
      await signOut()
      const feed = await request.get(feedPath)

      // THEN: one event per published live she registered for, titled with
      // the live, at the live's own start
      expect(feed.status()).toBe(200)
      const events = eventsOf(await feed.text())
      expect(events.map((event) => [event['SUMMARY'], event['DTSTART']]).sort()).toEqual([
        ['Automations deep dive', '20261211T163000Z'],
        ['Config basics', '20261204T130000Z'],
      ])

      // AND: the unannounced live's date and title appear nowhere in her feed
      const body = await (await request.get(feedPath)).text()
      expect(body).not.toContain('Unannounced preview')
      expect(body).not.toContain('20261218')

      // WHEN / THEN: a start read through a lookup that holds many dates is
      // refused, naming the key and the field
      await expect(
        startServerWithSchema(
          {
            ...livesApp({ start: 'live_starts', title: 'live' }),
            tables: livesApp().tables.map((table) =>
              table.name === 'lives'
                ? { ...table, calendarFeed: { start: 'attendee_signups', title: 'title' } }
                : table
            ),
          },
          { freshDatabase: true }
        )
      ).rejects.toThrow(/calendarFeed\.start 'attendee_signups'/)
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-018: a page button copies the signed-in reader her own webcal address on the press, never draws an address into the page, replaces her previous address on a second press, and is drawn for no visitor and no reader who may not read the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      context,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: the atelier's home page, and Inès hosting a meeting
      await startServerWithSchema(subscribeApp)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      await executeQuery(
        `INSERT INTO meetings (title, starts_at, ends_at, host) VALUES
          ('Kick-off with Maison Vidal', '2026-11-03T09:00:00.000Z', '2026-11-03T10:00:00.000Z', '${ines.id}')`
      )
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      const clipboard = () => page.evaluate(() => navigator.clipboard.readText())

      // WHEN: she opens the page
      await page.goto('/')
      const subscribe = page.getByRole('button', { name: 'Subscribe in my calendar' })
      await expect(subscribe).toBeVisible()

      // THEN: no feed address is in the page before she presses
      expect(await page.content()).not.toMatch(ANY_FEED_PATH)
      expect(await page.content()).not.toContain('webcal:')

      // WHEN: she presses the button
      await page.evaluate(() => navigator.clipboard.writeText('before the press'))
      const toasts = await recordToasts(page)
      await subscribe.click()

      // THEN: her clipboard holds her own webcal address, and the toast says so
      await expect.poll(clipboard).toMatch(WEBCAL_ADDRESS)
      await expect.poll(toasts).toContain('Address copied. Paste it in your calendar app.')
      const first = WEBCAL_ADDRESS.exec(await clipboard())![1]!

      // AND: viewing the page again makes no new address: the one she has still answers
      await page.reload()
      await expect(subscribe).toBeVisible()
      expect((await request.get(first)).status()).toBe(200)

      // WHEN: she presses again
      await page.evaluate(() => navigator.clipboard.writeText('before the second press'))
      await subscribe.click()
      await expect.poll(clipboard).toMatch(WEBCAL_ADDRESS)
      const second = WEBCAL_ADDRESS.exec(await clipboard())![1]!

      // THEN: the new address replaced the first, which no longer answers
      expect(second).not.toBe(first)
      await signOut()
      expect((await request.get(first)).status()).toBe(404)
      const feed = await request.get(second)
      expect(feed.status()).toBe(200)
      expect(summariesOf(await feed.text())).toEqual(['Kick-off with Maison Vidal'])

      // WHEN: a visitor opens the page
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Atelier meetings' })).toBeVisible()

      // THEN: no button is drawn for her, and no address is in the page
      await expect(subscribe).toHaveCount(0)
      expect(await page.content()).not.toMatch(ANY_FEED_PATH)

      // WHEN: a viewer, who may not read the meetings, opens the page
      await createAuthenticatedViewer({ email: 'paul.viewer@example.com' })
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Atelier meetings' })).toBeVisible()

      // THEN: no button is drawn for him either
      await expect(subscribe).toHaveCount(0)

      // AND: Inès's address still answers: no view replaced it
      expect((await request.get(second)).status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-019: the config is refused when a calendarFeed button names a table that declares no feed, naming the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the home page's button names the meetings table, which publishes no feed
      const { calendarFeed: _feed, ...meetingsWithoutFeed } = meetingsApp.tables[0]

      // WHEN / THEN: the config is refused, naming the action and the table
      await expect(
        startServerWithSchema({ ...subscribeApp, tables: [meetingsWithoutFeed] })
      ).rejects.toThrow(/calendarFeed.*'meetings'|'meetings'.*calendarFeed/)
    }
  )

  test(
    'APP-TABLES-CALENDAR-FEED-REGRESSION: a team meetings reach each member own calendar app, scoped to that member, and stop when the address is revoked',
    { tag: '@regression' },
    async ({
      page,
      context,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signUp,
      signOut,
      serverOutput,
    }) => {
      test.setTimeout(180_000)
      // GIVEN: one boot of the meetings app serves every step up to -006; the
      // refusal steps, the lookup feed step, the subscribe button step, the
      // place-and-link step, the spawned telemetry step and the public-address
      // step reboot their own config
      await startServerWithSchema(meetingsApp)
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.durand@example.com' })
      const inesFeed = await mintFeed(request, 'meetings')
      await signOut()
      const { user: kofi } = await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
      const kofiFeed = await mintFeed(request, 'meetings')
      await signOut()
      const { user: admin } = await createAuthenticatedAdmin({ email: 'claire.admin@example.com' })
      const adminFeed = await mintFeed(request, 'meetings')
      await signOut()
      await executeQuery(
        `INSERT INTO meetings (id, title, starts_at, ends_at, notes, host) VALUES
          (1, 'Kick-off with Maison Vidal', '2026-11-03T09:00:00.000Z', '2026-11-03T10:00:00.000Z', 'Budget ceiling 48731 EUR', '${ines.id}'),
          (2, 'Follow-up, date to be set', NULL, NULL, NULL, '${ines.id}'),
          (3, 'Supplier call', '2026-11-04T13:00:00.000Z', NULL, NULL, '${kofi.id}'),
          (4, 'Board prep', '2026-11-05T08:00:00.000Z', NULL, 'Budget ceiling 48731 EUR', '${admin.id}')`
      )

      await test.step('APP-TABLES-CALENDAR-FEED-001: a member reads her feed signed out', async () => {
        const feed = await request.get(inesFeed)
        expect(feed.status()).toBe(200)
        expect(feed.headers()['content-type']).toBe('text/calendar; charset=utf-8')
        const body = unfold(await feed.text())
        expect(body).toContain('\r\nX-WR-CALNAME:Atelier meetings\r\n')
        expect(summariesOf(body)).toEqual(['Kick-off with Maison Vidal'])
      })

      await test.step('APP-TABLES-CALENDAR-FEED-002: a timed event is in UTC with a stable UID', async () => {
        const [event] = eventsOf(await (await request.get(inesFeed)).text())
        expect(event?.['DTSTART']).toBe('20261103T090000Z')
        expect(event?.['DTEND']).toBe('20261103T100000Z')
        expect(event?.['UID']).toMatch(/^meetings-1@/)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-003: the feed is CRLF-terminated and folded', async () => {
        const text = (await (await request.get(inesFeed)).body()).toString('utf8')
        for (const line of text.split('\r\n')) {
          expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75)
        }
        expect(eventsOf(text)[0]?.['SUMMARY']).toBe('Kick-off with Maison Vidal')
      })

      await test.step('APP-TABLES-CALENDAR-FEED-004: each member sees only her own rows', async () => {
        expect(summariesOf(await (await request.get(kofiFeed)).text())).toEqual(['Supplier call'])
      })

      await test.step('APP-TABLES-CALENDAR-FEED-005: unreadable notes are left out', async () => {
        const inesBody = await (await request.get(inesFeed)).text()
        expect(inesBody).not.toContain('48731')
        const adminBody = await (await request.get(adminFeed)).text()
        expect(eventsOf(adminBody).map((event) => event['DESCRIPTION'])).toContain(
          'Budget ceiling 48731 EUR'
        )
      })

      await test.step('APP-TABLES-CALENDAR-FEED-009: a reassigned row moves between feeds', async () => {
        await executeQuery(`UPDATE meetings SET host = '${kofi.id}' WHERE id = 1`)
        expect(summariesOf(await (await request.get(inesFeed)).text())).toEqual([])
        expect(summariesOf(await (await request.get(kofiFeed)).text())).toEqual([
          'Kick-off with Maison Vidal',
          'Supplier call',
        ])
      })

      await test.step('APP-TABLES-CALENDAR-FEED-007: an unknown token answers 404', async () => {
        const unknown = await request.get(
          `/api/tables/meetings/calendar-feed/${'0'.repeat(64)}.ics`
        )
        expect(unknown.status()).toBe(404)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-008: a viewer cannot mint an address', async () => {
        await createAuthenticatedViewer({ email: 'paul.viewer@example.com' })
        const refused = await request.post('/api/tables/meetings/calendar-feed/token')
        expect(refused.status()).toBe(404)
        await signOut()
      })

      await test.step('APP-TABLES-CALENDAR-FEED-006: a replaced then revoked address answers 404', async () => {
        await createAuthenticatedMember({ email: 'amara.diallo@example.com' })
        const first = await mintFeed(request, 'meetings')
        const replacement = await mintFeed(request, 'meetings')
        expect((await request.get(first)).status()).toBe(404)
        const revoked = await request.delete('/api/tables/meetings/calendar-feed/token')
        expect(revoked.status()).toBe(204)
        await signOut()
        expect((await request.get(replacement)).status()).toBe(404)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-013: a HEAD probe answers as a GET, without a body', async () => {
        // `request.head` needs an absolute address, read off a GET of the same feed
        const { origin } = new URL((await request.get(kofiFeed)).url())
        const head = await request.head(new URL(kofiFeed, origin).toString())
        expect(head.status()).toBe(200)
        expect(head.headers()['content-type']).toBe('text/calendar; charset=utf-8')
        expect(await head.body()).toHaveLength(0)
        const unknown = `/api/tables/meetings/calendar-feed/${'0'.repeat(64)}.ics`
        expect((await request.head(new URL(unknown, origin).toString())).status()).toBe(404)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-012: removing the feed deletes its addresses for good', async () => {
        // Reboot on the same database, the feed removed from meetings
        const { calendarFeed: _dropped, ...meetingsWithoutFeed } = meetingsApp.tables[0]
        await startServerWithSchema({ ...meetingsApp, tables: [meetingsWithoutFeed] })
        const left = await executeQuery(
          `SELECT COUNT(*)::int AS n FROM system.calendar_feed_tokens WHERE table_name = 'meetings'`
        )
        expect(left.rows[0]?.n).toBe(0)
        // Declaring the feed again revives none of them
        await startServerWithSchema(meetingsApp)
        expect((await request.get(kofiFeed)).status()).toBe(404)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-010: a feed naming a missing field is refused', async () => {
        await expect(
          startServerWithSchema(
            {
              ...meetingsApp,
              tables: [
                {
                  ...meetingsApp.tables[0],
                  calendarFeed: { start: 'begins_at', title: 'title' },
                },
              ],
            },
            { freshDatabase: true }
          )
        ).rejects.toThrow(/calendarFeed\.start 'begins_at' names no field/)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-016: a url or location of the wrong kind is refused', async () => {
        await expect(
          startServerWithSchema(withFeed({ start: 'starts_at', title: 'title', url: 'title' }))
        ).rejects.toThrow(/calendarFeed\.url 'title' is a single-line-text field/)
        await expect(
          startServerWithSchema(
            withFeed({ start: 'starts_at', title: 'title', location: 'attendees' })
          )
        ).rejects.toThrow(/calendarFeed\.location 'attendees' is a integer field/)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-019: a calendarFeed button naming a table without a feed is refused', async () => {
        const { calendarFeed: _feed, ...meetingsWithoutFeed } = meetingsApp.tables[0]
        await expect(
          startServerWithSchema({ ...subscribeApp, tables: [meetingsWithoutFeed] })
        ).rejects.toThrow(/calendarFeed.*'meetings'|'meetings'.*calendarFeed/)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-017: a feed reads its start through a lookup and its title from a relationship', async () => {
        // Reboot fresh on the studio, whose lives also count their registrations
        await startServerWithSchema(livesApp(), { freshDatabase: true })
        await executeQuery(
          `INSERT INTO lives (id, title, starts_at, published) VALUES
            (101, 'Config basics', '2026-12-04T13:00:00.000Z', true),
            (102, 'Automations deep dive', '2026-12-11T16:30:00.000Z', true),
            (103, 'Unannounced preview', '2026-12-18T09:00:00.000Z', false)`
        )
        const { user: lea } = await createAuthenticatedMember({ email: 'lea.martin@example.com' })
        await executeQuery(
          `INSERT INTO registrations (live, member, signed_up_at) VALUES
            (101, '${lea.id}', '2026-11-20T08:00:00.000Z'),
            (102, '${lea.id}', '2026-11-21T08:00:00.000Z'),
            (103, '${lea.id}', '2026-11-22T08:00:00.000Z'),
            (101, NULL, '2026-11-23T08:00:00.000Z')`
        )
        const feedPath = await mintFeed(request, 'registrations')
        await signOut()
        const body = await (await request.get(feedPath)).text()
        expect(
          eventsOf(body)
            .map((event) => [event['SUMMARY'], event['DTSTART']])
            .sort()
        ).toEqual([
          ['Automations deep dive', '20261211T163000Z'],
          ['Config basics', '20261204T130000Z'],
        ])
        expect(body).not.toContain('Unannounced preview')
        expect(body).not.toContain('20261218')
        await expect(
          startServerWithSchema(
            {
              ...livesApp(),
              tables: livesApp().tables.map((table) =>
                table.name === 'lives'
                  ? { ...table, calendarFeed: { start: 'attendee_signups', title: 'title' } }
                  : table
              ),
            },
            { freshDatabase: true }
          )
        ).rejects.toThrow(/calendarFeed\.start 'attendee_signups'/)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-018: a page button copies the reader her own webcal address on the press', async () => {
        // Reboot fresh on the atelier's home page
        await startServerWithSchema(subscribeApp, { freshDatabase: true })
        const { user: host } = await createAuthenticatedMember({
          email: 'ines.durand@example.com',
        })
        await executeQuery(
          `INSERT INTO meetings (title, starts_at, ends_at, host) VALUES
            ('Kick-off with Maison Vidal', '2026-11-03T09:00:00.000Z', '2026-11-03T10:00:00.000Z', '${host.id}')`
        )
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
        await page.goto('/')
        const subscribe = page.getByRole('button', { name: 'Subscribe in my calendar' })
        await expect(subscribe).toBeVisible()
        expect(await page.content()).not.toMatch(ANY_FEED_PATH)
        await page.evaluate(() => navigator.clipboard.writeText('before the press'))
        const toasts = await recordToasts(page)
        await subscribe.click()
        await expect.poll(clipboard).toMatch(WEBCAL_ADDRESS)
        await expect.poll(toasts).toContain('Address copied. Paste it in your calendar app.')
        const first = WEBCAL_ADDRESS.exec(await clipboard())![1]!
        await page.reload()
        await expect(subscribe).toBeVisible()
        expect((await request.get(first)).status()).toBe(200)
        await page.evaluate(() => navigator.clipboard.writeText('before the second press'))
        await subscribe.click()
        await expect.poll(clipboard).toMatch(WEBCAL_ADDRESS)
        const second = WEBCAL_ADDRESS.exec(await clipboard())![1]!
        expect(second).not.toBe(first)
        await signOut()
        expect((await request.get(first)).status()).toBe(404)
        expect((await request.get(second)).status()).toBe(200)
        await page.goto('/')
        await expect(page.getByRole('heading', { name: 'Atelier meetings' })).toBeVisible()
        await expect(subscribe).toHaveCount(0)
        await createAuthenticatedViewer({ email: 'paul.viewer@example.com' })
        await page.goto('/')
        await expect(page.getByRole('heading', { name: 'Atelier meetings' })).toBeVisible()
        await expect(subscribe).toHaveCount(0)
      })

      await test.step('APP-TABLES-CALENDAR-FEED-015: events carry their place and link, the place only where readable', async () => {
        // Reboot fresh on a meetings table mapping a room (admins only) and a join link
        await startServerWithSchema(
          {
            ...meetingsApp,
            tables: [
              {
                ...meetingsApp.tables[0],
                fields: [
                  ...meetingsApp.tables[0].fields,
                  { id: 6, name: 'room', type: 'single-line-text' as const },
                  { id: 7, name: 'join_link', type: 'url' as const },
                ],
                permissions: {
                  read: ['admin', 'member'],
                  fields: [{ field: 'room', read: ['admin'] }],
                },
                calendarFeed: {
                  start: 'starts_at',
                  end: 'ends_at',
                  title: 'title',
                  location: 'room',
                  url: 'join_link',
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        const { user: member } = await createAuthenticatedMember({
          email: 'ines.durand@example.com',
        })
        const memberFeed = await mintFeed(request, 'meetings')
        await signOut()
        const { user: owner } = await createAuthenticatedAdmin({
          email: 'claire.admin@example.com',
        })
        const ownerFeed = await mintFeed(request, 'meetings')
        await signOut()
        await executeQuery(
          `INSERT INTO meetings (title, starts_at, room, join_link, host) VALUES
            ('Quarterly planning', '2026-11-12T09:00:00.000Z', 'Salle Rivoli, 2e étage', 'https://meet.example.com/q4-planning', '${owner.id}'),
            ('Onboarding call', '2026-11-13T15:00:00.000Z', 'Salle Rivoli, 2e étage', 'https://meet.example.com/onboarding-ines', '${member.id}')`
        )
        const ownerEvent = eventsOf(await (await request.get(ownerFeed)).text()).find(
          (event) => event['SUMMARY'] === 'Quarterly planning'
        )
        expect(ownerEvent?.['LOCATION']).toBe('Salle Rivoli\\, 2e étage')
        expect(ownerEvent?.['URL']).toBe('https://meet.example.com/q4-planning')
        const memberBody = await (await request.get(memberFeed)).text()
        expect(eventsOf(memberBody)[0]?.['URL']).toBe('https://meet.example.com/onboarding-ines')
        expect(memberBody).not.toContain('Rivoli')
      })

      await test.step('APP-TABLES-CALENDAR-FEED-011: the token is in no log line or span', async () => {
        // Reboot spawned: the log level and the exporters are read at boot
        const collector = await createTelemetryCollector()
        try {
          await startServerWithSchema(meetingsApp, {
            mode: 'spawn',
            freshDatabase: true,
            env: observedEnv(collector.url),
          })
          await createAuthenticatedMember({ email: 'ines.durand@example.com' })
          const feedPath = await mintFeed(request, 'meetings')
          const token = feedPath.split('/').pop()!.replace('.ics', '')
          await signOut()
          expect((await request.get(feedPath)).status()).toBe(200)
          await collector.waitForRequest(
            (r) => r.path === '/v1/traces' && r.body.includes('calendar-feed'),
            15_000
          )
          expect(serverOutput()).toContain('calendar-feed')
          expect(serverOutput()).not.toContain(token)
          for (const received of collector.requests) {
            expect(received.body).not.toContain(token)
          }
        } finally {
          await collector.close()
        }
      })

      await test.step('APP-TABLES-CALENDAR-FEED-014: the address and UIDs use the public host', async () => {
        // Reboot on a declared public https address; its posture allows sign-up only
        await startServerWithSchema(meetingsApp, {
          freshDatabase: true,
          env: { BASE_URL: 'https://calendar.atelier-vidal.example' },
        })
        const { user: host } = await signUp({
          email: 'ines.durand@example.com',
          password: 'TestPassword123!',
          name: 'Ines Durand',
        })
        await executeQuery(
          `INSERT INTO meetings (id, title, starts_at, host) VALUES (1, 'Weekly sync', '2026-11-03T09:00:00.000Z', '${host.id}')`
        )
        const minted = await request.post('/api/tables/meetings/calendar-feed/token')
        expect(minted.status()).toBe(201)
        const { url } = (await minted.json()) as { url: string }
        expect(url.startsWith('https://calendar.atelier-vidal.example/api/tables/meetings/')).toBe(
          true
        )
        const body = await (await request.get(new URL(url).pathname)).text()
        expect(eventsOf(body)[0]?.['UID']).toBe('meetings-1@calendar.atelier-vidal.example')
      })
    }
  )
})
