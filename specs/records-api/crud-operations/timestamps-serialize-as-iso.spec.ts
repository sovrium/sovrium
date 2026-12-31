/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * Record timestamps serialize as strict ISO-8601 (cross-dialect)
 *
 * Tests: one @regression, run once per dialect via eachDialect
 *   - API-TABLES-RECORDS-TIMESTAMP-ISO-REGRESSION
 * and a `date` field's reads (one @spec looping both engines, one @regression):
 *   - API-TABLES-RECORDS-TIMESTAMP-ISO-001, -REGRESSION-2
 * and an unknown time answered as unknown, never as now (two @spec):
 *   - API-TABLES-RECORDS-TIMESTAMP-ISO-002 (envelope stamps, SQLite), -003 (display form)
 * User story: docs/user-stories/as-developer/records-api/crud-operations.md
 *   (US-RECORDS-API-CRUD-OPERATIONS-TIMESTAMPS-ISO)
 *
 * SQLite is the zero-config default DB. Its `CURRENT_TIMESTAMP` produces a non-ISO `"YYYY-MM-DD
 * HH:MM:SS"` string, which the records-API response contract (`timestampSchema` in
 * `src/domain/models/api/common.ts`) refuses. An auto-timestamp column (a `created-at` field, and
 * the envelope `created_at`/`updated_at`) is therefore emitted with `DEFAULT (strftime(...))` (ISO)
 * on SQLite at DDL time, and any bare SQLite timestamp string is normalised to ISO, UTC-safe, at
 * read time.
 * The @regression boots a NO-AUTH app (open writes when no auth is configured) with a `created-at`
 * field, creates a record (expects 201), reads the list (expects 200), and asserts that the
 * response `createdAt`, `updatedAt`, and the `created-at` field value each match the STRICT
 * ISO-8601 pattern `YYYY-MM-DDTHH:MM:SS.sssZ`.
 */

// Strict ISO-8601 with milliseconds + UTC `Z` — what `toISOString()` (the transformer's
// normalization) emits.
const STRICT_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/**
 * API-TABLES-RECORDS-TIMESTAMP-ISO-001 — a `date` field answers its day.
 *
 * A date has no time of day. `bun-sql` decodes a `date` column as a JavaScript `Date` at UTC
 * midnight whatever the process's zone, so the read path formats it: both engines answer
 * `YYYY-MM-DD` on the record, on the list, in the CSV and JSON exports and in the `min`/`max`
 * aggregate (DEC-228 point 3). That is formatting, not time-zone arithmetic.
 */
const plannedTasksApp = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'due_date', type: 'date' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

type RecordsRequest = {
  readonly post: (
    url: string,
    options: { readonly data: unknown }
  ) => Promise<{ status: () => number; text: () => Promise<string> }>
  readonly get: (
    url: string
  ) => Promise<{ status: () => number; json: () => Promise<unknown>; text: () => Promise<string> }>
}

/** A `min`/`max` of `due_date`: one field per operation answers bare, several keyed by the field. */
const dueOf = (value: unknown): unknown =>
  typeof value === 'object' && value !== null
    ? (value as { readonly due_date?: unknown }).due_date
    : value

/** Every road a `date` field is read by, for a task due on 2 October 2026. */
const readDueDateEverywhere = async (request: RecordsRequest) => {
  const created = await request.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Draft the pricing page', due_date: '2026-10-02' } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const record = (await (await request.get('/api/tables/tasks/records/1')).json()) as {
    fields: { due_date?: unknown }
  }
  const list = (await (await request.get('/api/tables/tasks/records')).json()) as {
    records: ReadonlyArray<{ fields: { due_date?: unknown } }>
  }
  const csv = await (await request.get('/api/tables/tasks/export')).text()
  const json = (await (
    await request.get('/api/tables/tasks/export?format=json')
  ).json()) as ReadonlyArray<{ due_date?: unknown }>
  const aggregate = (await (
    await request.get('/api/tables/tasks/records?aggregate=due_date:min,due_date:max')
  ).json()) as { aggregations: { min: unknown; max: unknown } }
  return {
    record: record.fields.due_date,
    list: list.records[0]?.fields.due_date,
    csv: csv.split('\n')[1],
    json: json[0]?.due_date,
    min: dueOf(aggregate.aggregations.min),
    max: dueOf(aggregate.aggregations.max),
  }
}

test(
  'API-TABLES-RECORDS-TIMESTAMP-ISO-001: a date field reads as its day, YYYY-MM-DD, on both engines — on the record, the list, the exports and min and max',
  { tag: ['@spec', '@domain:records'] },
  async ({ startServerWithSchema, request }) => {
    for (const dialect of ['sqlite', 'postgres'] as const) {
      // GIVEN: a task due on 2 October 2026, on each engine in turn
      await startServerWithSchema(plannedTasksApp, { databaseEngine: dialect })

      // WHEN: the date is read by every road the records API offers
      const reads = await readDueDateEverywhere(request)

      // THEN: every road answers the day, with no time and no zone
      expect(reads, dialect).toEqual({
        record: '2026-10-02',
        list: '2026-10-02',
        csv: 'Draft the pricing page,2026-10-02',
        json: '2026-10-02',
        min: '2026-10-02',
        max: '2026-10-02',
      })
    }
  }
)

/**
 * API-TABLES-RECORDS-TIMESTAMP-ISO-002 — a stamp the engine cannot read is not "now".
 *
 * A record's `createdAt`/`updatedAt` come from its `created_at`/`updated_at`
 * columns. A row written outside the records API (an import, a hand-written
 * `INSERT`, an older tool) can hold something that is not an instant there:
 * SQLite keeps whatever text it is given. Such a stamp answers `null` (DEC-1743). An unknown time
 * is said to be unknown, never replaced by the current one.
 */
test(
  'API-TABLES-RECORDS-TIMESTAMP-ISO-002: should answer null, never the current time, for a createdAt stamp the engine cannot read as an instant',
  { tag: ['@spec', '@domain:records'] },
  async ({ startServerWithSchema, request, executeQuery }) => {
    // GIVEN: two notes written straight into the SQLite database, one with an
    // empty creation stamp and one with free text where the creation instant goes
    await startServerWithSchema(
      {
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      } as const,
      { databaseEngine: 'sqlite' }
    )
    await executeQuery(
      "INSERT INTO notes (id, title, created_at) VALUES (1, 'Quarterly review notes', '')"
    )
    await executeQuery(
      "INSERT INTO notes (id, title, created_at) VALUES (2, 'Supplier call recap', 'sometime last spring')"
    )

    // WHEN: each note is read through the records API, alone and in the list
    const blank = await request.get('/api/tables/notes/records/1')
    const worded = await request.get('/api/tables/notes/records/2')
    const list = await request.get('/api/tables/notes/records')

    // THEN: the reads succeed, the unreadable creation stamp answers null,
    // and the readable update stamp beside it still answers its instant
    expect(blank.status(), await blank.text()).toBe(200)
    const blankBody = (await blank.json()) as { createdAt: unknown; updatedAt: unknown }
    expect(blankBody.createdAt).toBeNull()
    expect(String(blankBody.updatedAt)).toMatch(STRICT_ISO)

    expect(worded.status(), await worded.text()).toBe(200)
    const wordedBody = (await worded.json()) as { createdAt: unknown; updatedAt: unknown }
    expect(wordedBody.createdAt).toBeNull()
    expect(String(wordedBody.updatedAt)).toMatch(STRICT_ISO)

    expect(list.status(), await list.text()).toBe(200)
    const listBody = (await list.json()) as {
      records: ReadonlyArray<{ id: string; createdAt: unknown }>
    }
    expect(listBody.records.map((record) => [record.id, record.createdAt])).toEqual([
      ['1', null],
      ['2', null],
    ])
  }
)

/**
 * API-TABLES-RECORDS-TIMESTAMP-ISO-003 — an empty date displays as empty.
 *
 * `?format=display` adds the formatted form of each date. A date that is empty, or that cannot be
 * read as a date, has no display form; the field answers its stored value (`null`), so a reader
 * never sees a deadline nobody set (DEC-1743).
 */
test(
  'API-TABLES-RECORDS-TIMESTAMP-ISO-003: should display an empty date as empty, never as today, when a record is read with format=display',
  { tag: ['@spec', '@domain:records'] },
  async ({ startServerWithSchema, request }) => {
    // GIVEN: one task due on 2 October 2026 and one task with no due date
    await startServerWithSchema(plannedTasksApp)
    const dated = await request.post('/api/tables/tasks/records', {
      data: { fields: { title: 'Draft the pricing page', due_date: '2026-10-02' } },
    })
    expect(dated.status(), await dated.text()).toBe(201)
    const undated = await request.post('/api/tables/tasks/records', {
      data: { fields: { title: 'Collect customer quotes' } },
    })
    expect(undated.status(), await undated.text()).toBe(201)

    // WHEN: both tasks are read with their display form
    const datedRead = await request.get('/api/tables/tasks/records/1?format=display')
    const undatedRead = await request.get('/api/tables/tasks/records/2?format=display')

    // THEN: the dated task displays its day (the formatting is on), and the
    // undated task displays no date at all
    expect(datedRead.status()).toBe(200)
    const datedBody = (await datedRead.json()) as { fields: { due_date?: unknown } }
    expect(String(datedBody.fields.due_date)).toMatch(/2026/)
    expect(datedBody.fields.due_date).not.toBe('2026-10-02')

    expect(undatedRead.status()).toBe(200)
    const undatedBody = (await undatedRead.json()) as { fields: { due_date?: unknown } }
    expect(undatedBody.fields.due_date ?? null).toBeNull()
  }
)

eachDialect('Record timestamps serialize as ISO-8601', (dialect) => {
  test(
    'API-TABLES-RECORDS-TIMESTAMP-ISO-REGRESSION: created-at field + createdAt/updatedAt envelope are strict ISO-8601 on both dialects',
    { tag: ['@regression', '@domain:records'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      test.setTimeout(60_000)

      let recordId: string | number = 1

      await test.step('Setup: boot a no-auth app with a created-at field', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                name: 'notes',
                fields: [
                  { name: 'title', type: 'single-line-text', required: true },
                  { name: 'made_at', type: 'created-at' },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )
      })

      await test.step('POST a record returns 201 (validator does not reject the timestamp)', async () => {
        // No auth configured → open writes.
        const createResp = await request.post('/api/tables/notes/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'hello' } },
        })
        expect(createResp.status()).toBe(201)

        const created = (await createResp.json()) as {
          id: string | number
          createdAt: unknown
          updatedAt: unknown
          fields: Record<string, unknown>
        }
        recordId = created.id

        // The create response envelope timestamps are already strict ISO.
        expect(String(created.createdAt)).toMatch(STRICT_ISO)
        expect(String(created.updatedAt)).toMatch(STRICT_ISO)
        // The created-at field value is strict ISO.
        expect(String(created.fields.made_at)).toMatch(STRICT_ISO)
      })

      await test.step('GET the list returns 200 with strict ISO timestamps', async () => {
        // The list answers its stamps in the same form.
        const listResp = await request.get('/api/tables/notes/records')
        expect(listResp.status()).toBe(200)

        const body = (await listResp.json()) as {
          records: Array<{
            id: string | number
            createdAt: unknown
            updatedAt: unknown
            fields: Record<string, unknown>
          }>
        }
        const record = body.records.find((r) => String(r.id) === String(recordId))
        expect(record).toBeDefined()

        // Envelope createdAt / updatedAt and the created-at field all strict ISO.
        expect(String(record?.createdAt)).toMatch(STRICT_ISO)
        expect(String(record?.updatedAt)).toMatch(STRICT_ISO)
        expect(String(record?.fields.made_at)).toMatch(STRICT_ISO)
      })

      // ── Story 1: a due date reads as the same day on PostgreSQL as on SQLite

      {
        await test.step('API-TABLES-RECORDS-TIMESTAMP-ISO-REGRESSION-2: a due date reads as the same day on PostgreSQL as on SQLite', async () => {
          await startServerWithSchema(plannedTasksApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
        })

        await test.step('API-TABLES-RECORDS-TIMESTAMP-ISO-001: the record, the list and the exports answer the day', async () => {
          const reads = await readDueDateEverywhere(request)
          expect([reads.record, reads.list, reads.json]).toEqual([
            '2026-10-02',
            '2026-10-02',
            '2026-10-02',
          ])
          expect(reads.csv).toBe('Draft the pricing page,2026-10-02')
        })

        await test.step('API-TABLES-RECORDS-TIMESTAMP-ISO-003: an empty due date displays as empty, never as today', async () => {
          // The dated task (record 1) is the one the step above created.
          const undated = await request.post('/api/tables/tasks/records', {
            data: { fields: { title: 'Collect customer quotes' } },
          })
          expect(undated.status(), await undated.text()).toBe(201)
          const undatedId = ((await undated.json()) as { id: string }).id

          const datedRead = await request.get('/api/tables/tasks/records/1?format=display')
          expect(datedRead.status()).toBe(200)
          const datedBody = (await datedRead.json()) as { fields: { due_date?: unknown } }
          expect(String(datedBody.fields.due_date)).toMatch(/2026/)
          expect(datedBody.fields.due_date).not.toBe('2026-10-02')

          const undatedRead = await request.get(
            `/api/tables/tasks/records/${undatedId}?format=display`
          )
          expect(undatedRead.status()).toBe(200)
          const undatedBody = (await undatedRead.json()) as { fields: { due_date?: unknown } }
          expect(undatedBody.fields.due_date ?? null).toBeNull()
        })
      }

      // ── Story 2: a creation stamp the engine cannot read answers null, never now

      // SQLite only: PostgreSQL's `TIMESTAMPTZ NOT NULL` stamp column can hold
      // neither an empty stamp nor free text, so the PostgreSQL pass has no
      // such row to read.
      if (dialect === 'sqlite') {
        await test.step('API-TABLES-RECORDS-TIMESTAMP-ISO-002: an empty or worded createdAt answers null, and updatedAt its instant', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 1,
                  name: 'notes',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            } as const,
            { freshDatabase: true, databaseEngine: dialect }
          )
          await executeQuery(
            "INSERT INTO notes (id, title, created_at) VALUES (1, 'Quarterly review notes', '')"
          )
          await executeQuery(
            "INSERT INTO notes (id, title, created_at) VALUES (2, 'Supplier call recap', 'sometime last spring')"
          )

          for (const id of ['1', '2']) {
            const read = await request.get(`/api/tables/notes/records/${id}`)
            expect(read.status(), await read.text()).toBe(200)
            const body = (await read.json()) as { createdAt: unknown; updatedAt: unknown }
            expect(body.createdAt).toBeNull()
            expect(String(body.updatedAt)).toMatch(STRICT_ISO)
          }

          const list = await request.get('/api/tables/notes/records')
          expect(list.status(), await list.text()).toBe(200)
          const listBody = (await list.json()) as {
            records: ReadonlyArray<{ id: string; createdAt: unknown }>
          }
          expect(listBody.records.map((record) => [record.id, record.createdAt])).toEqual([
            ['1', null],
            ['2', null],
          ])
        })
      }
    }
  )
})
