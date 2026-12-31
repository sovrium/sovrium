/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, test } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for Table Retention
 *
 * User Story: US-TABLES-TABLE-RETENTION
 * Source: docs/user-stories/as-developer/tables/table-retention.md
 *
 * `tables[].retention: { field?, days }` makes a daily sweep delete, for good,
 * the rows of a table older than a window; the table's record writes are
 * logged like any other table's, each entry holding only what changed. The sweep runs at 03:30 in
 * the operator timezone; these specs run it on demand through the token-gated
 * `POST /api/internal/tables/retention-due`, which answers
 * `{ deleted: { <table>: <rows deleted> } }`, and read the outcome from the
 * database. Rows are seeded with SQL so their ages can sit far from the
 * boundary (or exactly on it, for -003), in the stored form each engine uses:
 * a datetime as `YYYY-MM-DDTHH:MM:SS.sssZ`, a date as `YYYY-MM-DD`.
 *
 * The data-path criteria run on SQLite and PostgreSQL inside one test each,
 * booting the same app once per engine.
 */

const DIALECTS = ['sqlite', 'postgres'] as const

const DAY_MS = 86_400_000

/** The instant `days` days before now, as an engine stores a datetime. */
const daysAgo = (days: number): string => new Date(Date.now() - days * DAY_MS).toISOString()

/** The UTC calendar day `days` days before today, as an engine stores a date. */
const dayOffset = (days: number): string =>
  new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10)

/** Run one retention sweep on demand; answers the rows deleted per table. */
async function sweepRetention(request: APIRequestContext): Promise<Record<string, number>> {
  const response = await request.post('/api/internal/tables/retention-due', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status(), 'POST /api/internal/tables/retention-due').toBe(200)
  return ((await response.json()) as { deleted: Record<string, number> }).deleted
}

/** The values of one column of a table, every row included (trashed or not), sorted. */
async function columnValues(
  executeQuery: ExecuteQueryFn,
  table: string,
  column: string
): Promise<readonly string[]> {
  const result = await executeQuery(`SELECT ${column} AS v FROM ${table} ORDER BY ${column}`)
  return result.rows.map((row: { v: unknown }) => String(row.v))
}

/** The number of rows a table holds, trashed or not. */
async function rowCount(executeQuery: ExecuteQueryFn, table: string): Promise<number> {
  const result = await executeQuery(`SELECT CAST(COUNT(*) AS INTEGER) AS n FROM ${table}`)
  return Number(result.rows[0]?.n)
}

/** The number of activity-log entries recorded for a table (PostgreSQL). */
async function activityEntriesFor(executeQuery: ExecuteQueryFn, table: string): Promise<number> {
  const result = await executeQuery(
    `SELECT CAST(COUNT(*) AS INTEGER) AS n FROM system.activity_logs WHERE table_name = $1`,
    [table]
  )
  return Number(result.rows[0]?.n)
}

/** Open a change stream on `table` in the page and keep every byte it carries. */
async function openSseSink(page: Page, table: string): Promise<void> {
  await page.evaluate(async (tableName) => {
    const sink = window as unknown as { sseEvents: string }
    sink.sseEvents = ''
    const response = await fetch(`/api/tables/${tableName}/subscribe/sse`, {
      headers: { Accept: 'text/event-stream' },
    })
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        sink.sseEvents += decoder.decode(value)
      }
    })()
  }, table)
}

/** Everything the page's change stream has carried so far, as raw text. */
const sseEvents = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as { sseEvents: string }).sseEvents)

interface StreamMessage {
  readonly type: string
  readonly event?: 'insert' | 'update' | 'delete'
  readonly table?: string
  readonly recordId?: string
}

/** Every `data:` frame the page's change stream has carried so far, parsed. */
async function sseMessages(page: Page): Promise<readonly StreamMessage[]> {
  return (await sseEvents(page))
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => JSON.parse(line.slice('data:'.length).trim()) as StreamMessage)
}

/** An event log keeping thirty days, beside a notes table that declares no window. */
const eventLogApp = {
  name: 'event-log',
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'message', type: 'single-line-text' },
        { id: 2, name: 'received_at', type: 'datetime' },
      ],
      retention: { field: 'received_at', days: 30 },
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      id: 2,
      name: 'notes',
      fields: [
        { id: 1, name: 'body', type: 'single-line-text' },
        { id: 2, name: 'written_at', type: 'datetime' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
} as const

test.describe('US-TABLES-TABLE-RETENTION: Delete Rows Past a Retention Window', () => {
  // ============================================================================
  // @spec tests - one per acceptance criterion
  // ============================================================================

  test(
    'APP-TABLES-RETENTION-001: a sweep hard-deletes the rows whose datetime field is older than the window, keeps younger and empty ones, and leaves a table without retention untouched',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: an event log keeping 30 days, with events 45 and 31 days old,
        // events 10 days and an hour old, one with no reception time, and a
        // notes table (no retention) holding a note written two years ago
        await startServerWithSchema(eventLogApp, { databaseEngine: dialect })
        await executeQuery(
          `INSERT INTO events (message, received_at) VALUES
             ('disk full on web-2', '${daysAgo(45)}'),
             ('deploy 0.31 started', '${daysAgo(31)}'),
             ('certificate renewed', '${daysAgo(10)}'),
             ('cache warmed', '${daysAgo(1 / 24)}')`
        )
        await executeQuery(`INSERT INTO events (message) VALUES ('clock skew, no timestamp')`)
        await executeQuery(
          `INSERT INTO notes (body, written_at) VALUES ('migration plan v1', '${daysAgo(730)}')`
        )

        // WHEN: the retention sweep runs
        const deleted = await sweepRetention(request)

        // THEN: the two events past the window are gone from the table itself,
        // not moved to the trash, and the report counts them
        expect(deleted.events, `${dialect}: rows deleted from events`).toBe(2)
        expect(await columnValues(executeQuery, 'events', 'message'), dialect).toEqual([
          'cache warmed',
          'certificate renewed',
          'clock skew, no timestamp',
        ])

        // AND: the table without retention keeps its two-year-old note
        expect(deleted.notes ?? 0, `${dialect}: notes is not swept`).toBe(0)
        expect(await columnValues(executeQuery, 'notes', 'body'), dialect).toEqual([
          'migration plan v1',
        ])
      }
    }
  )

  test(
    'APP-TABLES-RETENTION-002: a table that names no field keeps its rows by their creation time',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: uptime checks kept 7 days by creation time, one created 9 days
        // ago and one created today
        await startServerWithSchema(
          {
            name: 'uptime',
            tables: [
              {
                id: 1,
                name: 'uptime_checks',
                fields: [{ id: 1, name: 'status', type: 'single-line-text' }],
                retention: { days: 7 },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )
        // (created at insert time: PostgreSQL's created_at trigger freezes it on UPDATE)
        await executeQuery(
          `INSERT INTO uptime_checks (status, created_at) VALUES ('down', '${daysAgo(9)}')`
        )
        await executeQuery(`INSERT INTO uptime_checks (status) VALUES ('up')`)

        // WHEN: the retention sweep runs
        const deleted = await sweepRetention(request)

        // THEN: the check created nine days ago is deleted, today's is kept
        expect(deleted.uptime_checks, `${dialect}: rows deleted`).toBe(1)
        expect(await columnValues(executeQuery, 'uptime_checks', 'status'), dialect).toEqual(['up'])
      }
    }
  )

  test(
    "APP-TABLES-RETENTION-003: a date field keeps a row dated on the window's first day and deletes one dated the day before",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: daily totals kept 30 days by their `day`, one dated 30 days
        // ago (the window's first day) and one dated 31 days ago
        await startServerWithSchema(
          {
            name: 'daily-totals',
            tables: [
              {
                id: 1,
                name: 'daily_totals',
                fields: [
                  { id: 1, name: 'day', type: 'date' },
                  { id: 2, name: 'orders', type: 'integer' },
                ],
                retention: { field: 'day', days: 30 },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await executeQuery(
          `INSERT INTO daily_totals (day, orders) VALUES ('${dayOffset(31)}', 12), ('${dayOffset(30)}', 17)`
        )

        // WHEN: the retention sweep runs
        await sweepRetention(request)

        // THEN: only the total dated on the window's first day remains
        expect(await columnValues(executeQuery, 'daily_totals', 'orders'), dialect).toEqual(['17'])
      }
    }
  )

  test(
    'APP-TABLES-RETENTION-004: a trashed row past the window is deleted, while a trashed row inside it stays in the trash and can be restored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: two trashed events, one received 50 days ago and one 3 days ago
        await startServerWithSchema(
          {
            ...eventLogApp,
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedAdmin()
        await executeQuery(
          `INSERT INTO events (message, received_at, deleted_at) VALUES
             ('old trashed alert', '${daysAgo(50)}', '${daysAgo(40)}'),
             ('recent trashed alert', '${daysAgo(3)}', '${daysAgo(1)}')`
        )

        // WHEN: the retention sweep runs
        const deleted = await sweepRetention(request)

        // THEN: the old trashed event is gone for good
        expect(deleted.events, `${dialect}: rows deleted`).toBe(1)
        expect(await columnValues(executeQuery, 'events', 'message'), dialect).toEqual([
          'recent trashed alert',
        ])

        // AND: the recent one is still in the trash and restores
        const kept = await executeQuery(
          `SELECT id FROM events WHERE message = 'recent trashed alert' AND deleted_at IS NOT NULL`
        )
        expect(kept.rows, `${dialect}: still trashed`).toHaveLength(1)
        const restore = await request.post(
          `/api/tables/1/records/${String(kept.rows[0]?.id)}/restore`
        )
        expect(restore.status(), `${dialect}: restore`).toBe(200)
        const restored = await executeQuery(
          `SELECT id FROM events WHERE message = 'recent trashed alert' AND deleted_at IS NULL`
        )
        expect(restored.rows, `${dialect}: restored`).toHaveLength(1)
      }
    }
  )

  test(
    'APP-TABLES-RETENTION-005: one sweep deletes a backlog larger than a batch in full, and a second sweep deletes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a year-long backlog of 2 500 events received 90 days ago, and
        // three received this week
        await startServerWithSchema(eventLogApp, { databaseEngine: dialect })
        const oldInstant =
          dialect === 'postgres' ? `CAST('${daysAgo(90)}' AS TIMESTAMPTZ)` : `'${daysAgo(90)}'`
        await executeQuery(
          `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500)
           INSERT INTO events (message, received_at) SELECT 'backlog-' || i, ${oldInstant} FROM n`
        )
        await executeQuery(
          `INSERT INTO events (message, received_at) VALUES
             ('this week 1', '${daysAgo(2)}'),
             ('this week 2', '${daysAgo(3)}'),
             ('this week 3', '${daysAgo(4)}')`
        )
        expect(await rowCount(executeQuery, 'events'), `${dialect}: seeded`).toBe(2503)

        // WHEN: the retention sweep runs once
        const first = await sweepRetention(request)

        // THEN: the whole backlog is gone in that one sweep
        expect(first.events, `${dialect}: first sweep`).toBe(2500)
        expect(await rowCount(executeQuery, 'events'), `${dialect}: after first sweep`).toBe(3)

        // AND: running it again deletes nothing
        const second = await sweepRetention(request)
        expect(second.events ?? 0, `${dialect}: second sweep`).toBe(0)
        expect(await rowCount(executeQuery, 'events'), `${dialect}: after second sweep`).toBe(3)
      }
    }
  )

  test(
    'APP-TABLES-RETENTION-006: the rows a sweep deletes start no record automation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an automation that runs whenever an event is deleted, and three
      // events received 60 days ago
      await startServerWithSchema({
        ...eventLogApp,
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        automations: [
          {
            name: 'on-event-deleted',
            trigger: { type: 'record', table: 'events', events: ['delete'] },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO events (message, received_at) VALUES
           ('stale 1', '${daysAgo(60)}'), ('stale 2', '${daysAgo(61)}'),
           ('stale 3', '${daysAgo(62)}'), ('fresh', '${daysAgo(1)}')`
      )

      // AND: deleting an event through the records API does start the
      // automation (the control that makes the absence below meaningful)
      const fresh = await executeQuery(`SELECT id FROM events WHERE message = 'fresh'`)
      const del = await request.delete(`/api/tables/1/records/${String(fresh.rows[0]?.id)}`)
      expect(del.status()).toBe(204)
      await expect.poll(() => countRunsByName(executeQuery, 'on-event-deleted')).toBe(1)

      // WHEN: the retention sweep deletes the three stale events
      const deleted = await sweepRetention(request)
      expect(deleted.events).toBe(3)

      // THEN: no further run was started
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(await countRunsByName(executeQuery, 'on-event-deleted')).toBe(1)
    }
  )

  test(
    'APP-TABLES-RETENTION-007: a row another table still points at through a restrict relationship is kept, and every other expired row is deleted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: incidents pointing at their first event with onDelete: restrict,
      // and three events received 40 days ago, one of them an incident's first
      await startServerWithSchema({
        name: 'incident-log',
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [
              { id: 1, name: 'message', type: 'single-line-text' },
              { id: 2, name: 'received_at', type: 'datetime' },
            ],
            retention: { field: 'received_at', days: 30 },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'incidents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'first_event',
                type: 'relationship',
                relatedTable: 'events',
                relationType: 'many-to-one',
                onDelete: 'restrict',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery(
        `INSERT INTO events (message, received_at) VALUES
           ('timeout on checkout', '${daysAgo(40)}'),
           ('timeout on search', '${daysAgo(41)}'),
           ('timeout on login', '${daysAgo(42)}')`
      )
      const linked = await executeQuery(`SELECT id FROM events WHERE message = 'timeout on search'`)
      await executeQuery(
        `INSERT INTO incidents (title, first_event) VALUES ('Search outage', ${String(linked.rows[0]?.id)})`
      )

      // WHEN: the retention sweep runs
      const deleted = await sweepRetention(request)

      // THEN: the event the incident points at is kept, the two others are deleted
      expect(deleted.events).toBe(2)
      expect(await columnValues(executeQuery, 'events', 'message')).toEqual(['timeout on search'])
      expect(await columnValues(executeQuery, 'incidents', 'title')).toEqual(['Search outage'])
    }
  )

  test(
    'APP-TABLES-RETENTION-008: the config is refused when retention.field names no field of the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an event log whose retention counts from a field it does not have
      const app = {
        name: 'event-log',
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [{ id: 1, name: 'received_at', type: 'datetime' }],
            retention: { field: 'arrived_at', days: 30 },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      } as const

      // WHEN: the server boots
      // THEN: the config is refused, naming the table and the missing field
      await expect(startServerWithSchema(app)).rejects.toThrow(
        /retention[\s\S]*arrived_at|arrived_at[\s\S]*retention/
      )
    }
  )

  test(
    'APP-TABLES-RETENTION-009: the config is refused when retention.field names a field that is not a date, a datetime or a creation or update time',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an event log whose retention counts from its text message
      const app = {
        name: 'event-log',
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [
              { id: 1, name: 'message', type: 'single-line-text' },
              { id: 2, name: 'received_at', type: 'datetime' },
            ],
            retention: { field: 'message', days: 30 },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      } as const

      // WHEN: the server boots
      // THEN: the config is refused, naming the field and the kinds a window counts from
      await expect(startServerWithSchema(app)).rejects.toThrow(
        /retention[\s\S]*message[\s\S]*datetime|message[\s\S]*retention[\s\S]*datetime/
      )
    }
  )

  test(
    'APP-TABLES-RETENTION-010: the config is refused when retention.days is zero, negative or not a whole number',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      for (const days of [0, -7, 2.5]) {
        // GIVEN: an event log keeping an impossible number of days
        const app = {
          name: 'event-log',
          tables: [
            {
              id: 1,
              name: 'events',
              fields: [{ id: 1, name: 'received_at', type: 'datetime' as const }],
              retention: { field: 'received_at', days },
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
          ],
        }

        // WHEN: the server boots
        // THEN: the config is refused
        await expect(startServerWithSchema(app), `days: ${String(days)}`).rejects.toThrow(/days/)
      }
    }
  )

  test(
    'APP-TABLES-RETENTION-011: the on-demand sweep answers 404 and deletes nothing without the internal scheduler token',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an event log holding an event received 45 days ago
      await startServerWithSchema(eventLogApp)
      await executeQuery(
        `INSERT INTO events (message, received_at) VALUES ('disk full on web-2', '${daysAgo(45)}')`
      )

      // WHEN: the sweep is requested without the token, then with a wrong one
      const anonymous = await request.post('/api/internal/tables/retention-due')
      const forged = await request.post('/api/internal/tables/retention-due', {
        headers: { 'X-Internal-Scheduler-Token': 'not-the-token' },
      })

      // THEN: both answer 404 and the event is still there
      expect(anonymous.status()).toBe(404)
      expect(forged.status()).toBe(404)
      expect(await rowCount(executeQuery, 'events')).toBe(1)

      // AND: with the token, the same sweep deletes it (the route exists)
      expect((await sweepRetention(request)).events).toBe(1)
    }
  )

  test(
    'APP-TABLES-RETENTION-012: writes to a table with a retention window are logged like any other table, each entry holding only what changed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an events table kept thirty days, whose rows a machine writes
      await startServerWithSchema({
        name: 'event-log',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [
              { id: 1, name: 'message', type: 'single-line-text' as const },
              { id: 2, name: 'received_at', type: 'datetime' as const },
            ],
            retention: { field: 'received_at', days: 30 },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: an event is recorded, annotated, then deleted
      const created = await request.post('/api/tables/events/records', {
        data: { fields: { message: 'disk full on web-2', received_at: daysAgo(1) } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: number | string }
      const updated = await request.patch(`/api/tables/events/records/${String(id)}`, {
        data: { fields: { message: 'disk full on web-2 (seen)' } },
      })
      expect(updated.status()).toBe(200)
      expect((await request.delete(`/api/tables/events/records/${String(id)}`)).status()).toBe(204)

      // THEN: the three writes are in the activity log, as on any table
      await expect.poll(() => activityEntriesFor(executeQuery, 'events')).toBe(3)

      // AND: only the annotation holds values, and only the message it changed
      const entries = await executeQuery(
        `SELECT action, changes FROM system.activity_logs WHERE table_name = 'events' ORDER BY created_at, seq`
      )
      expect(
        entries.rows.map((row: { action: string; changes: unknown }) => [row.action, row.changes])
      ).toEqual([
        ['create', expect.not.objectContaining({ after: expect.anything() })],
        [
          'update',
          {
            before: { message: 'disk full on web-2' },
            after: { message: 'disk full on web-2 (seen)' },
          },
        ],
        ['delete', expect.not.objectContaining({ before: expect.anything() })],
      ])
    }
  )

  test(
    'APP-TABLES-RETENTION-013: an open subscription to the table hears each row a small sweep removes as a delete carrying no content, and a batch of more than a hundred rows as one resync notice',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the event log, with three events received 40 days ago and one
      // this week, and the operator's page open on the events stream
      await startServerWithSchema({
        ...eventLogApp,
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      })
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO events (message, received_at) VALUES
           ('disk full on web-2', '${daysAgo(40)}'),
           ('deploy 0.31 started', '${daysAgo(41)}'),
           ('certificate expired on mail-1', '${daysAgo(42)}'),
           ('cache warmed', '${daysAgo(1)}')`
      )
      const expired = await executeQuery(
        `SELECT id FROM events WHERE message <> 'cache warmed' ORDER BY id`
      )
      const expiredIds = expired.rows.map((row: { id: unknown }) => String(row.id))
      expect(expiredIds).toHaveLength(3)
      await page.goto('/')
      await openSseSink(page, 'events')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the retention sweep removes the three expired events
      expect((await sweepRetention(request)).events).toBe(3)

      // THEN: the stream carries one delete per removed event, naming its id
      await expect
        .poll(async () =>
          (await sseMessages(page))
            .filter((message) => message.type === 'change' && message.event === 'delete')
            .map((message) => String(message.recordId))
            .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
        )
        .toEqual(expiredIds)

      // AND: no frame carries the removed rows' content
      const afterSmallSweep = await sseEvents(page)
      for (const message of [
        'disk full on web-2',
        'deploy 0.31 started',
        'certificate expired on mail-1',
      ]) {
        expect(afterSmallSweep).not.toContain(message)
      }

      // WHEN: a backlog of 150 events received 90 days ago is swept, in one batch
      await executeQuery(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150)
         INSERT INTO events (message, received_at)
         SELECT 'backlog-' || i, CAST('${daysAgo(90)}' AS TIMESTAMPTZ) FROM n`
      )
      expect((await sweepRetention(request)).events).toBe(150)

      // THEN: the stream carries one resync notice for the table, and not one
      // delete more than the three of the small sweep
      await expect
        .poll(async () =>
          (await sseMessages(page)).filter(
            (message) => message.type === 'resync' && message.table === 'events'
          )
        )
        .toHaveLength(1)
      const deletes = (await sseMessages(page)).filter(
        (message) => message.type === 'change' && message.event === 'delete'
      )
      expect(deletes).toHaveLength(3)
      expect(await sseEvents(page)).not.toContain('backlog-')
    }
  )

  // ============================================================================
  // @regression test - one workflow covering every criterion above
  // ============================================================================

  test(
    'APP-TABLES-RETENTION-REGRESSION: an operator event log keeps thirty days of events through daily sweeps',
    { tag: ['@regression', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('APP-TABLES-RETENTION-008: a retention field the table lacks is refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'refused',
            tables: [
              {
                id: 1,
                name: 'events',
                fields: [{ id: 1, name: 'received_at', type: 'datetime' as const }],
                retention: { field: 'arrived_at', days: 30 },
              },
            ],
          })
        ).rejects.toThrow(/arrived_at/)
      })

      await test.step('APP-TABLES-RETENTION-009: a retention field of another kind is refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'refused',
            tables: [
              {
                id: 1,
                name: 'events',
                fields: [{ id: 1, name: 'message', type: 'single-line-text' as const }],
                retention: { field: 'message', days: 30 },
              },
            ],
          })
        ).rejects.toThrow(/message[\s\S]*datetime|retention[\s\S]*datetime/)
      })

      await test.step('APP-TABLES-RETENTION-010: a window of zero days is refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'refused',
            tables: [
              {
                id: 1,
                name: 'events',
                fields: [{ id: 1, name: 'received_at', type: 'datetime' as const }],
                retention: { field: 'received_at', days: 0 },
              },
            ],
          })
        ).rejects.toThrow(/days/)
      })

      // GIVEN: the operator's app — events kept 30 days, checks kept 7 days by creation time, daily totals kept
      // 30 days by their date, incidents holding their first event, notes kept
      // forever, and an automation on event deletion
      await startServerWithSchema({
        name: 'operations',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [
              { id: 1, name: 'message', type: 'single-line-text' as const },
              { id: 2, name: 'received_at', type: 'datetime' as const },
            ],
            retention: { field: 'received_at', days: 30 },
          },
          {
            id: 2,
            name: 'uptime_checks',
            fields: [{ id: 1, name: 'status', type: 'single-line-text' as const }],
            retention: { days: 7 },
          },
          {
            id: 3,
            name: 'daily_totals',
            fields: [
              { id: 1, name: 'day', type: 'date' as const },
              { id: 2, name: 'orders', type: 'integer' as const },
            ],
            retention: { field: 'day', days: 30 },
          },
          {
            id: 4,
            name: 'incidents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'first_event',
                type: 'relationship' as const,
                relatedTable: 'events',
                relationType: 'many-to-one',
                onDelete: 'restrict',
              },
            ],
          },
          {
            id: 5,
            name: 'notes',
            fields: [{ id: 1, name: 'body', type: 'single-line-text' as const }],
          },
        ],
        automations: [
          {
            name: 'on-event-deleted',
            trigger: { type: 'record' as const, table: 'events', events: ['delete' as const] },
            actions: [
              {
                name: 'noop',
                type: 'code' as const,
                operator: 'runTypescript' as const,
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      // The operator keeps the events page open through the whole day (-013)
      await page.goto('/')
      await openSseSink(page, 'events')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      await test.step('APP-TABLES-RETENTION-012: event writes are logged as any table, holding only what changed', async () => {
        const event = await request.post('/api/tables/1/records', {
          data: { fields: { message: 'cache warmed', received_at: daysAgo(1) } },
        })
        expect(event.status()).toBe(201)
        const note = await request.post('/api/tables/5/records', {
          data: { fields: { body: 'call the hosting provider' } },
        })
        expect(note.status()).toBe(201)
        await expect.poll(() => activityEntriesFor(executeQuery, 'notes')).toBe(1)
        await expect.poll(() => activityEntriesFor(executeQuery, 'events')).toBe(1)
        const logged = await executeQuery(
          `SELECT changes FROM system.activity_logs WHERE table_name = 'events'`
        )
        expect(JSON.stringify(logged.rows)).not.toContain('cache warmed')
      })

      await test.step('APP-TABLES-RETENTION-011: the sweep is invisible without the token', async () => {
        expect((await request.post('/api/internal/tables/retention-due')).status()).toBe(404)
      })

      // Seed the ages the sweep judges
      await executeQuery(
        `INSERT INTO events (message, received_at, deleted_at) VALUES
           ('disk full on web-2', '${daysAgo(45)}', NULL),
           ('timeout on search', '${daysAgo(41)}', NULL),
           ('old trashed alert', '${daysAgo(50)}', '${daysAgo(40)}'),
           ('recent trashed alert', '${daysAgo(3)}', '${daysAgo(1)}')`
      )
      await executeQuery(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1500)
         INSERT INTO events (message, received_at)
         SELECT 'backlog-' || i, CAST('${daysAgo(90)}' AS TIMESTAMPTZ) FROM n`
      )
      const searchEvent = await executeQuery(
        `SELECT id FROM events WHERE message = 'timeout on search'`
      )
      await executeQuery(
        `INSERT INTO incidents (title, first_event) VALUES ('Search outage', ${String(searchEvent.rows[0]?.id)})`
      )
      // (created at insert time: PostgreSQL's created_at trigger freezes it on UPDATE)
      await executeQuery(
        `INSERT INTO uptime_checks (status, created_at) VALUES ('down', '${daysAgo(9)}')`
      )
      await executeQuery(`INSERT INTO uptime_checks (status) VALUES ('up')`)
      await executeQuery(
        `INSERT INTO daily_totals (day, orders) VALUES ('${dayOffset(31)}', 12), ('${dayOffset(30)}', 17)`
      )

      const deleted = await sweepRetention(request)

      await test.step('APP-TABLES-RETENTION-001: old events go, young events and old notes stay', async () => {
        const messages = await columnValues(executeQuery, 'events', 'message')
        expect(messages).toContain('cache warmed')
        expect(messages).not.toContain('disk full on web-2')
        expect(await columnValues(executeQuery, 'notes', 'body')).toEqual([
          'call the hosting provider',
        ])
      })

      await test.step('APP-TABLES-RETENTION-002: checks go by creation time', async () => {
        expect(await columnValues(executeQuery, 'uptime_checks', 'status')).toEqual(['up'])
      })

      await test.step("APP-TABLES-RETENTION-003: a daily total dated on the window's first day stays", async () => {
        expect(await columnValues(executeQuery, 'daily_totals', 'orders')).toEqual(['17'])
      })

      await test.step('APP-TABLES-RETENTION-004: the old trashed event goes, the recent one restores', async () => {
        const messages = await columnValues(executeQuery, 'events', 'message')
        expect(messages).not.toContain('old trashed alert')
        const kept = await executeQuery(
          `SELECT id FROM events WHERE message = 'recent trashed alert'`
        )
        const restore = await request.post(
          `/api/tables/1/records/${String(kept.rows[0]?.id)}/restore`
        )
        expect(restore.status()).toBe(200)
      })

      await test.step('APP-TABLES-RETENTION-005: the whole backlog went in one sweep, and the next deletes nothing', async () => {
        expect(deleted.events).toBe(1502)
        const again = await sweepRetention(request)
        expect(again.events ?? 0).toBe(0)
      })

      await test.step('APP-TABLES-RETENTION-006: no deletion run was started by the sweep', async () => {
        expect(await countRunsByName(executeQuery, 'on-event-deleted')).toBe(0)
      })

      await test.step('APP-TABLES-RETENTION-007: the event an incident points at is kept', async () => {
        expect(await columnValues(executeQuery, 'events', 'message')).toContain('timeout on search')
      })

      await test.step('APP-TABLES-RETENTION-013: the open events stream heard the sweep, and never its content', async () => {
        await expect
          .poll(async () =>
            (await sseMessages(page)).some(
              (message) => message.type === 'resync' && message.table === 'events'
            )
          )
          .toBe(true)
        const stream = await sseEvents(page)
        expect(stream).not.toContain('disk full on web-2')
        expect(stream).not.toContain('backlog-')
      })
    }
  )
})
