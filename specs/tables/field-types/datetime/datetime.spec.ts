/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, emptyAppTables, eachDialect } from '@/specs/fixtures'
import { getLatestRunByName } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { generateTestDatabaseName, SqliteTestManager } from '@/specs/fixtures/database'
import { getTemplateManager } from '@/specs/fixtures/server'

/**
 * E2E Tests for DateTime Field
 *
 * Source: src/domain/models/app/table/field-types/datetime-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (9 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * APP-TABLES-FIELD-TYPES-DATETIME-006 — a guestbook whose entries are stamped
 * the moment they are written. The field's description offers `now` as a default: it is the moment
 * the row is written, never the literal text "now".
 */
const guestbookApp = {
  name: 'guestbook',
  tables: [
    {
      id: 1,
      name: 'entries',
      fields: [
        { id: 1, name: 'author', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'signed_at', type: 'datetime' as const, default: 'now' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * APP-TABLES-FIELD-TYPES-DATETIME-007 — the blog's byline, "Sunday 20 September
 * 2026", read from a datetime that declares `weekday: long`. The weekday prints in the grid and the
 * drawer, and in a list item's metadata and a gallery card.
 */
const bylineApp = {
  name: 'field-notes',
  tables: [
    {
      // Not 1: the rollup boots the guestbook first on the same database, and a
      // table id that repeats with a new name is a RENAME of the guestbook's table.
      id: 2,
      name: 'posts',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'publish_at', type: 'datetime' as const, weekday: 'long' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'essays',
      path: '/',
      meta: { lang: 'en-GB', title: 'Field Notes', description: 'Essays' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'latest' },
          dataSource: { table: 'posts' },
          listDisplay: {
            itemTemplate: {
              title: '$record.title',
              metadata: [{ field: 'publish_at' }],
            },
          },
        },
        {
          type: 'gallery' as const,
          dataSource: { table: 'posts' },
          galleryCard: {
            children: [
              { type: 'text' as const, element: 'h2' as const, content: '$record.title' },
              { type: 'text' as const, element: 'p' as const, content: '$record.publish_at' },
            ],
          },
        },
      ],
    },
  ],
}

/** A visits log: a visitor signs in on arrival, and leaves the departure empty. */
const visitsApp = {
  name: 'reception-visits',
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'visitor', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'arrived_at', type: 'datetime' as const },
        { id: 3, name: 'left_at', type: 'datetime' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * A meetings calendar whose start times arrive from several places: a form in
 * Paris (`+02:00`), a colleague in Halifax (`-02:00` in this example), a system
 * that sends UTC, and an import that sends no zone at all. `start_day` prints
 * the day a meeting starts on.
 */
const meetingsApp = {
  name: 'meetings-calendar',
  tables: [
    {
      id: 1,
      name: 'meetings',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'starts_at', type: 'datetime' as const },
        {
          id: 3,
          name: 'start_day',
          type: 'formula' as const,
          formula: 'CAST(starts_at AS DATE)',
          resultType: 'date',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** Each meeting as written, and the instant it must read back as, in UTC. */
const MEETINGS = [
  {
    title: 'Paris kickoff',
    written: '2026-09-30T16:00:00+02:00',
    reads: '2026-09-30T14:00:00.000Z',
  },
  {
    title: 'Halifax retro',
    written: '2026-09-30T23:30:00-02:00',
    reads: '2026-10-01T01:30:00.000Z',
  },
  { title: 'Standup', written: '2026-10-01T00:30:00.000Z', reads: '2026-10-01T00:30:00.000Z' },
  { title: 'Board call', written: '2026-09-30 09:00:00', reads: '2026-09-30T09:00:00.000Z' },
] as const

/**
 * Arrival times a reception desk's export can hold that name no real moment:
 * a clock past the day's last hour or minute, a day its month does not have,
 * the year zero no calendar the engines read has, a word, and a number the API
 * cannot read as seconds or as milliseconds.
 */
const IMPOSSIBLE_ARRIVALS = [
  { visitor: 'Noah Lambert', written: '2026-03-01 25:00' },
  { visitor: 'Sofia Rossi', written: '2026-03-01 10:61' },
  { visitor: 'Yanis Ferreira', written: '2026-02-30 10:00' },
  { visitor: 'Léa Garnier', written: '2027-02-29T09:15:00Z' },
  { visitor: 'Malik Diop', written: '0000-01-01 10:00' },
  { visitor: 'Emma Schmidt', written: 'next tuesday' },
  { visitor: 'Omar Haddad', written: 1_772_359_200_000 },
] as const

/** Arrivals the rule keeps, and the UTC instant each reads back as. */
const REAL_ARRIVALS = [
  // An offset is converted to UTC
  {
    visitor: 'Inès Moreau',
    written: '2026-03-01T10:00:00+05:00',
    reads: '2026-03-01T05:00:00.000Z',
  },
  // A clock with no zone is UTC, so a clock a daylight-saving day skips in Paris still exists
  { visitor: 'Hugo Martin', written: '2026-03-29 02:30', reads: '2026-03-29T02:30:00.000Z' },
  // 24:00 is the next day's first moment, as ISO 8601 writes it
  { visitor: 'Camille Roux', written: '2026-03-01 24:00', reads: '2026-03-02T00:00:00.000Z' },
  // A day alone is its first moment in UTC
  { visitor: 'Jules Petit', written: '2026-03-01', reads: '2026-03-01T00:00:00.000Z' },
] as const

/** The sentence a refused arrival time is answered with, naming its field. */
const ARRIVAL_REFUSAL = "Field 'arrived_at' must be a date and time"

/** A reception desk's kiosk: a webhook files each visit its badge reader posts. */
const kioskApp = {
  name: 'reception-kiosk',
  tables: visitsApp.tables,
  automations: [
    {
      name: 'badge-scan',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'fileVisit',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'visits',
            data: { visitor: '{{trigger.data.visitor}}', arrived_at: '{{trigger.data.at}}' },
          },
        },
      ],
    },
  ],
}

/** The reception log as `sovrium seed` reads it: the app file, and one seed file. */
const VISITS_SEED_APP_YAML = `name: reception-visits-seed
tables:
  - id: 1
    name: visits
    fields:
      - { id: 1, name: visitor, type: single-line-text, required: true }
      - { id: 2, name: arrived_at, type: datetime }
`

/**
 * A project folder holding the reception log and one seed file, on its own
 * database of `dialect`: what `sovrium seed` runs against, and how to read it.
 */
const visitsSeedFolder = async (
  dialect: 'sqlite' | 'postgres',
  seedFile: string,
  testInfo: { workerIndex: number }
) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-datetime-seed-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, VISITS_SEED_APP_YAML, 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await writeFile(join(dir, 'seed', 'visits.yaml'), seedFile, 'utf-8')
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const remove = () => rm(dir, { recursive: true, force: true })
  if (dialect === 'postgres') {
    const databaseUrl = await (
      await getTemplateManager()
    ).duplicateTemplate(generateTestDatabaseName(testInfo))
    const pg = await import('pg')
    const client = new pg.default.Client({ connectionString: databaseUrl })
    await client.connect()
    return {
      configPath,
      env: { DATABASE_URL: databaseUrl, SOVRIUM_DATA_DIR: dataDir },
      rows: async (sql: string) => (await client.query(sql)).rows as Record<string, unknown>[],
      close: async () => {
        await client.end()
        await remove()
      },
    }
  }
  const dbPath = join(dataDir, 'database.db')
  const sqlite = new SqliteTestManager(dbPath)
  return {
    configPath,
    env: { DATABASE_URL: `file:${dbPath}`, SOVRIUM_DATA_DIR: dataDir },
    rows: async (sql: string) => (await sqlite.executeQuery(sql)).rows as Record<string, unknown>[],
    close: remove,
  }
}

/** Visits stored, a table the seed never created counting none. */
const storedVisits = async (folder: {
  readonly rows: (sql: string) => Promise<Record<string, unknown>[]>
}): Promise<number> => {
  try {
    return Number((await folder.rows('SELECT COUNT(*) AS n FROM visits'))[0]?.n ?? 0)
  } catch (error) {
    const message = String(error)
    if (message.includes('no such table') || message.includes('does not exist')) return 0
    throw error
  }
}

/** A stored datetime as its UTC instant in ISO form (PostgreSQL reads back a Date). */
const storedInstant = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString()

test.describe('US-TABLES-FIELD-TYPES-DATETIME-DATETIME: DateTime Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-DATETIME-001: should create PostgreSQL TIMESTAMPTZ column when table configuration has datetime field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with datetime field 'starts_at'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'starts_at', type: 'datetime' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL TIMESTAMPTZ column is created (timezone-aware)
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='posts' AND column_name='starts_at'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('starts_at')
      expect(columnInfo.data_type).toMatch(/timestamp/)
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        "INSERT INTO posts (starts_at) VALUES ('2024-06-15 14:30:00+00') RETURNING starts_at"
      )
      // THEN: assertion
      expect(validInsert.starts_at).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATETIME-002: should store date and time with timezone information',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with datetime field 'timestamp'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'events',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'timestamp', type: 'datetime' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting datetime values with timezone
      // THEN: both date and time with timezone are stored
      await executeQuery([
        "INSERT INTO events (timestamp) VALUES ('2024-01-01 10:00:00+00'), ('2024-12-31 23:59:59+00')",
      ])

      const results = await executeQuery('SELECT timestamp FROM events ORDER BY timestamp')
      // THEN: assertion
      expect(results.rows).toHaveLength(2)
      expect(results.rows[0].timestamp).toBeTruthy()
      expect(results.rows[1].timestamp).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATETIME-003: should reject NULL value when datetime field is required',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with required datetime field 'published_at'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'published_at', type: 'datetime', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: attempting to insert NULL for required datetime
      // THEN: PostgreSQL NOT NULL constraint rejects insertion
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='articles' AND column_name='published_at'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      const validInsert = await executeQuery(
        "INSERT INTO articles (published_at) VALUES ('2024-06-30 12:00:00+00') RETURNING published_at"
      )
      // THEN: assertion
      expect(validInsert.published_at).toBeTruthy()

      // THEN: assertion
      await expect(
        executeQuery('INSERT INTO articles (published_at) VALUES (NULL)')
      ).rejects.toThrow(/violates not-null constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATETIME-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with datetime field 'updated_at' and default value NOW()
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'records',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'updated_at', type: 'datetime', default: 'NOW()' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: row inserted without providing updated_at value
      // THEN: PostgreSQL applies DEFAULT value (current timestamp)
      const defaultInsert = await executeQuery(
        'INSERT INTO records (id) VALUES (DEFAULT) RETURNING updated_at'
      )
      // THEN: assertion
      expect(defaultInsert.updated_at).toBeTruthy()

      const explicitInsert = await executeQuery(
        "INSERT INTO records (updated_at) VALUES ('2024-01-01 00:00:00+00') RETURNING updated_at"
      )
      // THEN: assertion
      expect(explicitInsert.updated_at).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATETIME-005: should index a datetime field a view sorts on, for fast queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: logs read by a "Latest entries" view listing them by time, newest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'logs',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'created_at',
                type: 'datetime',
                required: true,
              },
            ],
            views: [
              {
                id: 'latest',
                name: 'Latest entries',
                sorts: [{ field: 'created_at', direction: 'desc' }],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: the app has started
      // THEN: PostgreSQL btree index exists for fast timestamp range queries
      const indexExists = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_logs_created_at'"
      )
      // THEN: assertion
      expect(indexExists.rows[0]).toEqual({
        indexname: 'sovrium_logs_created_at',
        tablename: 'logs',
      })
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  // These tests validate the stored value, not its display.

  eachDialect('APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION: user can complete full datetime-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async (
        {
          startServerWithSchema,
          startAuthenticatedServerWithSchema,
          createAuthenticatedAdmin,
          executeQuery,
          page,
          request,
        },
        testInfo
      ) => {
        test.setTimeout(120_000)

        if (dialect === 'postgres') {
          // Setup: Start server with datetime fields demonstrating all configurations
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'starts_at', type: 'datetime' },
                  { id: 3, name: 'published_at', type: 'datetime', required: true },
                  { id: 4, name: 'updated_at', type: 'datetime', default: 'NOW()' },
                  { id: 5, name: 'indexed_at', type: 'datetime' },
                ],
                views: [
                  {
                    id: 'by_indexed_at',
                    name: 'By indexed at',
                    sorts: [{ field: 'indexed_at', direction: 'desc' }],
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-001: Creates PostgreSQL TIMESTAMPTZ column', async () => {
            // WHEN: querying column info for datetime field
            const columnInfo = await executeQuery(
              "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='starts_at'"
            )
            // THEN: TIMESTAMPTZ column is created
            expect(columnInfo.column_name).toBe('starts_at')
            expect(columnInfo.data_type).toMatch(/timestamp/)
            expect(columnInfo.is_nullable).toBe('YES')

            // WHEN: inserting datetime value
            const validInsert = await executeQuery(
              "INSERT INTO data (starts_at, published_at) VALUES ('2024-06-15 14:30:00+00', '2024-06-15 12:00:00+00') RETURNING starts_at"
            )
            // THEN: value is stored correctly
            expect(validInsert.starts_at).toBeTruthy()
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-002: Stores date and time with timezone information', async () => {
            // WHEN: inserting multiple datetime values with timezone
            await executeQuery([
              "INSERT INTO data (starts_at, published_at) VALUES ('2024-01-01 10:00:00+00', '2024-01-01 08:00:00+00'), ('2024-12-31 23:59:59+00', '2024-12-31 20:00:00+00')",
            ])

            // WHEN: querying stored datetime values
            const results = await executeQuery(
              'SELECT starts_at FROM data WHERE starts_at IS NOT NULL ORDER BY starts_at'
            )
            // THEN: datetime values are stored correctly
            expect(results.rows.length).toBeGreaterThanOrEqual(2)
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-003: Rejects NULL when required', async () => {
            // WHEN: querying NOT NULL constraint
            const notNullCheck = await executeQuery(
              "SELECT is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='published_at'"
            )
            // THEN: column has NOT NULL constraint
            expect(notNullCheck.is_nullable).toBe('NO')

            // WHEN: attempting to insert NULL for required datetime
            // THEN: NOT NULL constraint rejects insertion
            await expect(
              executeQuery('INSERT INTO data (published_at) VALUES (NULL)')
            ).rejects.toThrow(/violates not-null constraint/)
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-004: Applies DEFAULT value', async () => {
            // WHEN: inserting row without providing updated_at value
            const defaultInsert = await executeQuery(
              "INSERT INTO data (published_at) VALUES ('2024-07-01 10:00:00+00') RETURNING updated_at"
            )
            // THEN: DEFAULT value is applied
            expect(defaultInsert.updated_at).toBeTruthy()
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-005: The datetime a view sorts on is indexed', async () => {
            // WHEN: checking for the btree index on the datetime the view sorts on
            const indexExists = await executeQuery(
              "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_data_indexed_at'"
            )
            // THEN: btree index exists
            expect(indexExists.indexname).toBe('sovrium_data_indexed_at')
            expect(indexExists.tablename).toBe('data')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-2 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-2: a guestbook stamps each entry and an index prints its dates with their weekday — APP-TABLES-FIELD-TYPES-DATETIME-006: an entry is stamped with now', async () => {
            await startServerWithSchema(guestbookApp, { freshDatabase: true })
            const created = await request.post('/api/tables/entries/records', {
              data: { fields: { author: 'Camille Roux' } },
            })
            const { fields } = (await created.json()) as { fields: { signed_at?: unknown } }
            expect(Math.abs(Date.parse(String(fields.signed_at)) - Date.now())).toBeLessThan(60_000)
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-007: the weekday on a list item and a card', async () => {
            // A boot never drops a populated table, so the guestbook's entry goes first.
            await emptyAppTables(executeQuery)
            await startServerWithSchema(bylineApp)
            await executeQuery([
              "INSERT INTO posts (id, title, publish_at) VALUES (1, 'Your app is a config file, and that changes the argument', '2026-09-20T09:00:00Z')",
            ])
            await page.goto('/')
            await expect(page.locator('[data-role="gallery-card"]').first()).toContainText(/Sunday/)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-3 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-3: a reception desk logs a visit whose departure is not known yet, on either engine', async () => {
            await startServerWithSchema(visitsApp, { freshDatabase: true, databaseEngine: dialect })
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-008: an empty departure stores null on create and on update', async () => {
            const created = await request.post('/api/tables/visits/records', {
              data: {
                visitor: 'Leila Haddad',
                arrived_at: '2026-10-05T08:45:00.000Z',
                left_at: '',
              },
            })
            expect(created.status()).toBe(201)
            const cleared = await request.patch('/api/tables/visits/records/1', {
              data: { left_at: '' },
            })
            expect(cleared.status()).toBe(200)
            const stored = await executeQuery('SELECT left_at FROM visits WHERE id = 1')
            expect(stored.rows[0].left_at).toBeNull()
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-4 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-4: a team books meetings from several time zones and reads one calendar, on either engine', async () => {
            await startServerWithSchema(meetingsApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-009: every start time reads as its UTC instant and sorts by it', async () => {
            for (const meeting of MEETINGS) {
              const created = await request.post('/api/tables/meetings/records', {
                data: { title: meeting.title, starts_at: meeting.written },
              })
              expect(created.status()).toBe(201)
            }
            const list = await request.get('/api/tables/meetings/records?sort=starts_at:asc')
            const { records } = (await list.json()) as {
              records: { fields: { title: string; starts_at: string } }[]
            }
            expect(records.map((r) => r.fields.starts_at)).toEqual([
              '2026-09-30T09:00:00.000Z',
              '2026-09-30T14:00:00.000Z',
              '2026-10-01T00:30:00.000Z',
              '2026-10-01T01:30:00.000Z',
            ])
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-010: the cast to a date reads the UTC day', async () => {
            const halifax = await request.get('/api/tables/meetings/records/2')
            expect(
              ((await halifax.json()) as { fields: Record<string, unknown> }).fields.start_day
            ).toBe('2026-10-01')
          })
        }

        await test.step('APP-TABLES-FIELD-TYPES-DATETIME-011: a guestbook entry signed under a $now default holds the moment it was written', async () => {
          await startServerWithSchema(
            {
              ...guestbookApp,
              tables: guestbookApp.tables.map((table) => ({
                ...table,
                fields: table.fields.map((field) =>
                  field.name === 'signed_at' ? { ...field, default: '$now' } : field
                ),
              })),
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          const before = Date.now()
          const signed = await request.post('/api/tables/entries/records', {
            data: { fields: { author: 'Camille Roux' } },
          })
          expect(signed.status()).toBe(201)
          const { fields } = (await signed.json()) as { fields: { signed_at?: unknown } }
          expect(String(fields.signed_at)).not.toContain('now')
          expect(Date.parse(String(fields.signed_at))).toBeGreaterThanOrEqual(before - 1000)
        })

        // ── Story: APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-5 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-5: a reception log in Paris refuses an arrival that names no real moment, on every road and either engine', async () => {
            await startAuthenticatedServerWithSchema(visitsApp, {
              freshDatabase: true,
              databaseEngine: dialect,
              env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
            })
            await createAuthenticatedAdmin()
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-012: an arrival that names no real moment is refused on create, a real one kept as its UTC instant', async () => {
            for (const arrival of IMPOSSIBLE_ARRIVALS) {
              const created = await request.post('/api/tables/visits/records', {
                data: { visitor: arrival.visitor, arrived_at: arrival.written },
              })
              expect(created.status(), String(arrival.written)).toBe(400)
              expect(await created.text(), String(arrival.written)).toContain(ARRIVAL_REFUSAL)
            }
            const refused = await executeQuery('SELECT COUNT(*) AS n FROM visits')
            expect(Number(refused.rows[0].n)).toBe(0)
            for (const arrival of REAL_ARRIVALS) {
              const created = await request.post('/api/tables/visits/records', {
                data: { visitor: arrival.visitor, arrived_at: arrival.written },
              })
              expect(created.status(), arrival.written).toBe(201)
              const body = (await created.json()) as { fields: Record<string, unknown> }
              expect(body.fields.arrived_at, arrival.written).toBe(arrival.reads)
            }
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-013: a correction that names no real moment is refused, the stored arrival kept', async () => {
            const logged = await request.post('/api/tables/visits/records', {
              data: { visitor: 'Amara Diallo', arrived_at: '2026-03-01T09:15:00.000Z' },
            })
            expect(logged.status()).toBe(201)
            const { id } = (await logged.json()) as { id: number | string }
            for (const arrival of IMPOSSIBLE_ARRIVALS) {
              const corrected = await request.patch(`/api/tables/visits/records/${id}`, {
                data: { arrived_at: arrival.written },
              })
              expect(corrected.status(), String(arrival.written)).toBe(400)
              expect(await corrected.text(), String(arrival.written)).toContain(ARRIVAL_REFUSAL)
            }
            const after = await request.get(`/api/tables/visits/records/${id}`)
            const { fields } = (await after.json()) as { fields: Record<string, unknown> }
            expect(fields.arrived_at).toBe('2026-03-01T09:15:00.000Z')
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-014: a CSV import chunk holding an arrival at 25:00 is refused whole, and written once corrected', async () => {
            const visitCount = 'SELECT COUNT(*) AS n FROM visits'
            const before = Number((await executeQuery(visitCount)).rows[0].n)
            const imported = await request.post('/api/tables/visits/records/import', {
              data: {
                records: [
                  { fields: { visitor: 'Inès Moreau', arrived_at: '2026-03-01 10:00' } },
                  { fields: { visitor: 'Noah Lambert', arrived_at: '2026-03-01 25:00' } },
                ],
                strategy: 'create',
              },
            })
            expect(imported.status()).toBe(400)
            expect(await imported.text()).toContain(ARRIVAL_REFUSAL)
            expect(Number((await executeQuery(visitCount)).rows[0].n)).toBe(before)
            const corrected = await request.post('/api/tables/visits/records/import', {
              data: {
                records: [
                  { fields: { visitor: 'Inès Moreau', arrived_at: '2026-03-01 10:00' } },
                  { fields: { visitor: 'Noah Lambert', arrived_at: '2026-03-01 15:00' } },
                ],
                strategy: 'create',
              },
            })
            expect(corrected.status()).toBeLessThan(300)
            expect(Number((await executeQuery(visitCount)).rows[0].n)).toBe(before + 2)
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-017: an arrival sent as a boolean, an object or a list is refused 400 naming the field, storing nothing, and a clock to the nanosecond is kept to the millisecond', async () => {
            const visitCount = 'SELECT COUNT(*) AS n FROM visits'
            const before = Number((await executeQuery(visitCount)).rows[0].n)
            const notText = [
              { visitor: 'Noah Lambert', written: true },
              { visitor: 'Sofia Rossi', written: { at: '2026-03-01T10:00:00Z' } },
              { visitor: 'Yanis Ferreira', written: ['2026-03-01T10:00:00Z'] },
            ]
            for (const arrival of notText) {
              const created = await request.post('/api/tables/visits/records', {
                data: { visitor: arrival.visitor, arrived_at: arrival.written },
              })
              expect(created.status(), JSON.stringify(arrival.written)).toBe(400)
              expect(await created.text(), JSON.stringify(arrival.written)).toContain(
                ARRIVAL_REFUSAL
              )
            }
            expect(Number((await executeQuery(visitCount)).rows[0].n)).toBe(before)
            const precise = await request.post('/api/tables/visits/records', {
              data: { visitor: 'Inès Moreau', arrived_at: '2026-03-01T10:00:59.999999999Z' },
            })
            expect(precise.status()).toBe(201)
            const body = (await precise.json()) as { fields: Record<string, unknown> }
            expect(body.fields.arrived_at).toBe('2026-03-01T10:00:59.999Z')
          })
        }

        await test.step('APP-TABLES-FIELD-TYPES-DATETIME-015: a kiosk run filing a visit at 25:00 fails naming the field, and a visit at 10:00 is filed', async () => {
          await startServerWithSchema(kioskApp, { freshDatabase: true, databaseEngine: dialect })
          await request.post('/api/automations/badge-scan/webhook', {
            data: { visitor: 'Noah Lambert', at: '2026-03-01 25:00' },
          })
          await expect
            .poll(
              async () => (await getLatestRunByName(executeQuery, 'badge-scan', dialect)).status,
              { timeout: 15_000 }
            )
            .toBe('failed')
          const run = await getLatestRunByName(executeQuery, 'badge-scan', dialect)
          expect(String(run.error)).toContain(ARRIVAL_REFUSAL)
          const refused = await executeQuery('SELECT COUNT(*) AS n FROM visits')
          expect(Number(refused.rows[0].n)).toBe(0)
          await request.post('/api/automations/badge-scan/webhook', {
            data: { visitor: 'Inès Moreau', at: '2026-03-01 10:00' },
          })
          await expect
            .poll(
              async () => {
                const filed = await executeQuery('SELECT arrived_at FROM visits')
                return filed.rows.length === 1 ? storedInstant(filed.rows[0].arrived_at) : ''
              },
              { timeout: 15_000 }
            )
            .toBe('2026-03-01T10:00:00.000Z')
        })

        await test.step('APP-TABLES-FIELD-TYPES-DATETIME-016: sovrium seed stores a real arrival as its UTC instant and stops on the year zero, writing nothing', async () => {
          const real = await visitsSeedFolder(
            dialect,
            `records:
  - key: ines
    fields:
      visitor: Inès Moreau
      arrived_at: '2026-03-01 10:00'
`,
            testInfo
          )
          const impossible = await visitsSeedFolder(
            dialect,
            `records:
  - key: malik
    fields:
      visitor: Malik Diop
      arrived_at: '0000-01-01 10:00'
`,
            testInfo
          )
          try {
            const seeded = await captureCliCommand('seed', [real.configPath], { env: real.env })
            const stopped = await captureCliCommand('seed', [impossible.configPath], {
              env: impossible.env,
            })
            expect(seeded.exitCode, seeded.stderr).toBe(0)
            const rows = await real.rows('SELECT arrived_at FROM visits')
            expect(storedInstant(rows[0]?.arrived_at)).toBe('2026-03-01T10:00:00.000Z')
            expect(stopped.exitCode).toBe(1)
            expect(stopped.stderr).toContain(ARRIVAL_REFUSAL)
            expect(await storedVisits(impossible)).toBe(0)
          } finally {
            await real.close()
            await impossible.close()
          }
        })

        if (dialect === 'sqlite') {
          await test.step('APP-TABLES-FIELD-TYPES-DATETIME-018: at the next start, a legacy SQLite datetime naming a real moment becomes its UTC instant, 24:00 the next day, and a refused one stays as stored', async () => {
            const sqlitePath = join(
              await mkdtemp(join(tmpdir(), 'sovrium-datetime-legacy-')),
              'app.db'
            )
            const boot = () =>
              startServerWithSchema(visitsApp, {
                databaseEngine: 'sqlite',
                mode: 'spawn',
                sqlitePath,
              })
            await boot()
            await executeQuery([
              "INSERT INTO visits (visitor, arrived_at) VALUES ('Inès Moreau', '2026-03-01 10:00+02:00')",
              "INSERT INTO visits (visitor, arrived_at) VALUES ('Camille Roux', '2026-03-01 24:00')",
              "INSERT INTO visits (visitor, arrived_at) VALUES ('Yanis Ferreira', '2026-02-30 10:00')",
              "INSERT INTO visits (visitor, arrived_at) VALUES ('Malik Diop', '0000-01-01 10:00')",
            ])
            await boot()
            const rows = await executeQuery('SELECT visitor, arrived_at FROM visits')
            const arrival = Object.fromEntries(
              (rows.rows as { visitor: string; arrived_at: string }[]).map((row) => [
                row.visitor,
                row.arrived_at,
              ])
            )
            expect(arrival['Inès Moreau']).toBe('2026-03-01T08:00:00.000Z')
            expect(arrival['Camille Roux']).toBe('2026-03-02T00:00:00.000Z')
            expect(arrival['Yanis Ferreira']).toBe('2026-02-30 10:00')
            expect(arrival['Malik Diop']).toBe('0000-01-01 10:00')
          })
        }
      }
    )
  })

  test(
    'APP-TABLES-FIELD-TYPES-DATETIME-006: a datetime whose default is now is stamped with the moment each row is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // Both engines, one after the other: the text "now" on SQLite, and one instant frozen at
      // CREATE TABLE on PostgreSQL, are the two wrong answers.
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a guestbook whose entries default their signing time to now
        await startServerWithSchema(guestbookApp, { databaseEngine: dialect })

        // WHEN: two visitors sign it a moment apart, neither giving a time
        const before = Date.now()
        const first = await request.post('/api/tables/entries/records', {
          data: { fields: { author: 'Camille Roux' } },
        })
        await new Promise((resolve) => setTimeout(resolve, 1500))
        const second = await request.post('/api/tables/entries/records', {
          data: { fields: { author: 'Hugo Martin' } },
        })
        const after = Date.now()

        // THEN: each entry holds a real timestamp, not the text "now"
        expect(first.status(), dialect).toBe(201)
        expect(second.status(), dialect).toBe(201)
        const stamp = async (response: typeof first): Promise<number> => {
          const { fields } = (await response.json()) as { fields: { signed_at?: unknown } }
          expect(String(fields.signed_at), dialect).not.toBe('now')
          return Date.parse(String(fields.signed_at))
        }
        const firstAt = await stamp(first)
        const secondAt = await stamp(second)

        // AND: each is the moment its row was written — not the moment the
        // table was created, so the second is later than the first
        expect(firstAt, dialect).toBeGreaterThanOrEqual(before - 1000)
        expect(secondAt, dialect).toBeLessThanOrEqual(after + 1000)
        expect(secondAt, dialect).toBeGreaterThan(firstAt)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATETIME-011: a datetime whose default is written $now is stamped with the moment each row is written, as one written now is',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the guestbook, its signing time defaulting to $now
        await startServerWithSchema(
          {
            ...guestbookApp,
            tables: guestbookApp.tables.map((table) => ({
              ...table,
              fields: table.fields.map((field) =>
                field.name === 'signed_at' ? { ...field, default: '$now' } : field
              ),
            })),
          },
          { databaseEngine: dialect }
        )

        // WHEN: a visitor signs it without giving a time
        const before = Date.now()
        const signed = await request.post('/api/tables/entries/records', {
          data: { fields: { author: 'Camille Roux' } },
        })

        // THEN: the entry holds the moment it was written, not the text "$now"
        expect(signed.status(), dialect).toBe(201)
        const { fields } = (await signed.json()) as { fields: { signed_at?: unknown } }
        expect(String(fields.signed_at), dialect).not.toContain('now')
        expect(Date.parse(String(fields.signed_at)), dialect).toBeGreaterThanOrEqual(before - 1000)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATETIME-007: a datetime that declares a weekday prints it in a list item and on a gallery card',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an essay published on Sunday 20 September 2026, on a British page
      await startServerWithSchema(bylineApp)
      await executeQuery([
        "INSERT INTO posts (id, title, publish_at) VALUES (1, 'Your app is a config file, and that changes the argument', '2026-09-20T09:00:00Z')",
      ])

      // WHEN: a reader opens the index
      await page.goto('/')

      // THEN: the list item's metadata reads the date with its weekday
      const item = page.locator('#latest li[data-list-item]').first()
      await expect(item).toContainText('Your app is a config file')
      await expect(item.locator('[data-list-meta="publish_at"]')).toContainText(
        /Sunday\b.*\b20 September 2026/
      )

      // AND: so does the gallery card, and neither prints the stored ISO text
      const card = page.locator('[data-role="gallery-card"]').first()
      await expect(card).toContainText(/Sunday\b.*\b20 September 2026/)
      await expect(page.locator('body')).not.toContainText('2026-09-20T')
    }
  )

  // An empty string written to a datetime is "no moment": null on both engines.
  eachDialect('APP-TABLES-FIELD-TYPES-DATETIME-EMPTY-STRING', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-DATETIME-008: an empty string written to a datetime through the records API stores null, on create and on update',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a visits log whose departure time is optional
        await startServerWithSchema(visitsApp, { databaseEngine: dialect })

        // WHEN: a visitor signs in with the departure left empty
        const created = await request.post('/api/tables/visits/records', {
          data: { visitor: 'Leila Haddad', arrived_at: '2026-10-05T08:45:00.000Z', left_at: '' },
        })

        // THEN: it is accepted and the departure reads null — never the empty text
        expect(created.status()).toBe(201)
        const createdBody = (await created.json()) as { fields: Record<string, unknown> }
        expect(createdBody.fields.left_at).toBeNull()
        const stored = await executeQuery('SELECT left_at FROM visits WHERE id = 1')
        expect(stored.rows[0].left_at).toBeNull()

        // WHEN: a departure recorded by mistake is cleared to ''
        const signedOut = await request.patch('/api/tables/visits/records/1', {
          data: { left_at: '2026-10-05T11:10:00.000Z' },
        })
        expect(signedOut.status()).toBe(200)
        const cleared = await request.patch('/api/tables/visits/records/1', {
          data: { left_at: '' },
        })

        // THEN: the update is accepted and the departure is null again
        expect(cleared.status()).toBe(200)
        const after = await executeQuery('SELECT left_at FROM visits WHERE id = 1')
        expect(after.rows[0].left_at).toBeNull()
      }
    )
  })

  // PostgreSQL stores the instant and reads it back in UTC; SQLite stores text. The value is
  // normalised when it is written, so SQLite reads what PostgreSQL reads and a sort orders the rows
  // by time, not by how they were spelled.
  eachDialect('APP-TABLES-FIELD-TYPES-DATETIME-UTC-INSTANT', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-DATETIME-009: a datetime written with an offset or with no zone reads back as its UTC instant, and sorts by it',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a meetings calendar
        await startServerWithSchema(meetingsApp, { databaseEngine: dialect })

        // WHEN: four meetings are created, their start times spelled four ways
        for (const meeting of MEETINGS) {
          const created = await request.post('/api/tables/meetings/records', {
            data: { title: meeting.title, starts_at: meeting.written },
          })
          expect(created.status()).toBe(201)

          // THEN: the create response reads the UTC instant, in ISO form ending in Z
          const body = (await created.json()) as { fields: Record<string, unknown> }
          expect(body.fields.starts_at, meeting.title).toBe(meeting.reads)
        }

        // AND: the list reads the same instants and orders them by time, not by spelling
        const list = await request.get('/api/tables/meetings/records?sort=starts_at:asc')
        expect(list.status()).toBe(200)
        const { records } = (await list.json()) as {
          records: { fields: { title: string; starts_at: string } }[]
        }
        expect(records.map((r) => [r.fields.title, r.fields.starts_at])).toEqual([
          ['Board call', '2026-09-30T09:00:00.000Z'],
          ['Paris kickoff', '2026-09-30T14:00:00.000Z'],
          ['Standup', '2026-10-01T00:30:00.000Z'],
          ['Halifax retro', '2026-10-01T01:30:00.000Z'],
        ])
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-DATETIME-010: a formula casting a datetime to a date reads the UTC day, on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a meetings calendar whose start_day is CAST(starts_at AS DATE)
        await startServerWithSchema(meetingsApp, { databaseEngine: dialect })

        // WHEN: a meeting starting in the afternoon in Paris and one starting late
        // in the evening in Halifax — already the next day in UTC — are created
        for (const meeting of MEETINGS.slice(0, 2)) {
          const created = await request.post('/api/tables/meetings/records', {
            data: { title: meeting.title, starts_at: meeting.written },
          })
          expect(created.status()).toBe(201)
        }

        // THEN: each reads the day its start falls on in UTC, as a date — the day
        // alone, never a year, and never a midnight timestamp
        const paris = await request.get('/api/tables/meetings/records/1')
        const halifax = await request.get('/api/tables/meetings/records/2')
        expect(((await paris.json()) as { fields: Record<string, unknown> }).fields.start_day).toBe(
          '2026-09-30'
        )
        expect(
          ((await halifax.json()) as { fields: Record<string, unknown> }).fields.start_day
        ).toBe('2026-10-01')
      }
    )
  })

  // One write rule for a date and time, as a date has one: a value that names
  // no real moment is refused 400 naming the field, on every road, on both
  // engines.
  eachDialect('APP-TABLES-FIELD-TYPES-DATETIME-WRITE-RULE', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-DATETIME-012: should refuse a datetime that names no real moment on create, 400 naming the field and storing nothing, and keep a real one as its UTC instant',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        startAuthenticatedServerWithSchema,
        createAuthenticatedUser,
        request,
        executeQuery,
      }) => {
        // GIVEN: a reception log, on an instance in Paris, and the badge
        // reader's integration signed in to it (signed in, so its eleven
        // creates are not counted against an anonymous visitor's rate limit)
        await startAuthenticatedServerWithSchema(visitsApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
        })
        await createAuthenticatedUser()

        // WHEN: the integration files each visit whose arrival names no real moment
        for (const arrival of IMPOSSIBLE_ARRIVALS) {
          const created = await request.post('/api/tables/visits/records', {
            data: { visitor: arrival.visitor, arrived_at: arrival.written },
          })

          // THEN: each is refused 400, naming the field, never the database's own words
          expect(created.status(), String(arrival.written)).toBe(400)
          expect(await created.text(), String(arrival.written)).toContain(ARRIVAL_REFUSAL)
        }

        // AND: none of them was stored
        const refused = await executeQuery('SELECT COUNT(*) AS n FROM visits')
        expect(Number(refused.rows[0].n)).toBe(0)

        // CONTROL: real arrivals, spelled four ways, are kept as their UTC instant
        for (const arrival of REAL_ARRIVALS) {
          const created = await request.post('/api/tables/visits/records', {
            data: { visitor: arrival.visitor, arrived_at: arrival.written },
          })
          expect(created.status(), arrival.written).toBe(201)
          const body = (await created.json()) as { fields: Record<string, unknown> }
          expect(body.fields.arrived_at, arrival.written).toBe(arrival.reads)
        }
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-DATETIME-013: should refuse a datetime that names no real moment on update, 400 naming the field, leaving the stored moment as it was',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a visit logged at 09:15 UTC
        await startServerWithSchema(visitsApp, { databaseEngine: dialect })
        const logged = await request.post('/api/tables/visits/records', {
          data: { visitor: 'Amara Diallo', arrived_at: '2026-03-01T09:15:00.000Z' },
        })
        expect(logged.status()).toBe(201)

        // WHEN: a correction sends an arrival time that names no real moment
        for (const arrival of IMPOSSIBLE_ARRIVALS) {
          const corrected = await request.patch('/api/tables/visits/records/1', {
            data: { arrived_at: arrival.written },
          })

          // THEN: it is refused 400, naming the field
          expect(corrected.status(), String(arrival.written)).toBe(400)
          expect(await corrected.text(), String(arrival.written)).toContain(ARRIVAL_REFUSAL)
        }

        // AND: the visit still reads its first arrival time
        const after = await request.get('/api/tables/visits/records/1')
        const { fields } = (await after.json()) as { fields: Record<string, unknown> }
        expect(fields.arrived_at).toBe('2026-03-01T09:15:00.000Z')
      }
    )

    test(
      "APP-TABLES-FIELD-TYPES-DATETIME-014: should refuse a CSV import chunk from the grid holding an arrival that names no real moment, 400 naming the field and writing none of the chunk's rows",
      { tag: ['@spec', '@domain:tables'] },
      async ({
        startAuthenticatedServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      }) => {
        // GIVEN: a reception log, and its admin importing last month's visits
        await startAuthenticatedServerWithSchema(visitsApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: the grid's import sends a chunk whose second row arrived at 25:00
        const imported = await request.post('/api/tables/visits/records/import', {
          data: {
            records: [
              { fields: { visitor: 'Inès Moreau', arrived_at: '2026-03-01 10:00' } },
              { fields: { visitor: 'Noah Lambert', arrived_at: '2026-03-01 25:00' } },
            ],
            strategy: 'create',
          },
        })

        // THEN: the chunk is refused 400, naming the field
        expect(imported.status()).toBe(400)
        expect(await imported.text()).toContain(ARRIVAL_REFUSAL)

        // AND: no row of it was written
        const stored = await executeQuery('SELECT COUNT(*) AS n FROM visits')
        expect(Number(stored.rows[0].n)).toBe(0)

        // CONTROL: the same chunk with the arrival corrected to 15:00 is written
        const corrected = await request.post('/api/tables/visits/records/import', {
          data: {
            records: [
              { fields: { visitor: 'Inès Moreau', arrived_at: '2026-03-01 10:00' } },
              { fields: { visitor: 'Noah Lambert', arrived_at: '2026-03-01 15:00' } },
            ],
            strategy: 'create',
          },
        })
        expect(corrected.status()).toBeLessThan(300)
        const written = await executeQuery('SELECT COUNT(*) AS n FROM visits')
        expect(Number(written.rows[0].n)).toBe(2)
      }
    )

    test(
      "APP-TABLES-FIELD-TYPES-DATETIME-015: should fail an automation's record write whose datetime names no real moment, naming the field and storing nothing, while a real moment is filed",
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a kiosk whose badge reader posts each visit to a webhook that files it
        await startServerWithSchema(kioskApp, { databaseEngine: dialect })

        // WHEN: the reader posts a visit stamped 25:00
        await request.post('/api/automations/badge-scan/webhook', {
          data: { visitor: 'Noah Lambert', at: '2026-03-01 25:00' },
        })

        // THEN: the run fails, naming the field
        await expect
          .poll(
            async () => (await getLatestRunByName(executeQuery, 'badge-scan', dialect)).status,
            {
              timeout: 15_000,
            }
          )
          .toBe('failed')
        const run = await getLatestRunByName(executeQuery, 'badge-scan', dialect)
        expect(String(run.error)).toContain(ARRIVAL_REFUSAL)

        // AND: no visit was filed
        const refused = await executeQuery('SELECT COUNT(*) AS n FROM visits')
        expect(Number(refused.rows[0].n)).toBe(0)

        // CONTROL: a visit stamped 10:00 is filed at that instant in UTC
        await request.post('/api/automations/badge-scan/webhook', {
          data: { visitor: 'Inès Moreau', at: '2026-03-01 10:00' },
        })
        await expect
          .poll(
            async () => {
              const filed = await executeQuery('SELECT arrived_at FROM visits')
              return filed.rows.length === 1 ? storedInstant(filed.rows[0].arrived_at) : ''
            },
            { timeout: 15_000 }
          )
          .toBe('2026-03-01T10:00:00.000Z')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-DATETIME-016: should stop sovrium seed on a datetime that names no real moment, naming the field and writing nothing, while a real moment is seeded as its UTC instant',
      { tag: ['@spec', '@domain:tables'] },
      async ({}, testInfo) => {
        test.setTimeout(120_000)
        // GIVEN: a reception log whose seed holds one visit at 10:00, no zone
        const real = await visitsSeedFolder(
          dialect,
          `records:
  - key: ines
    fields:
      visitor: Inès Moreau
      arrived_at: '2026-03-01 10:00'
`,
          testInfo
        )
        // AND: a second log whose seed holds one visit in the year zero
        const impossible = await visitsSeedFolder(
          dialect,
          `records:
  - key: malik
    fields:
      visitor: Malik Diop
      arrived_at: '0000-01-01 10:00'
`,
          testInfo
        )
        try {
          // WHEN: both are seeded
          const seeded = await captureCliCommand('seed', [real.configPath], { env: real.env })
          const stopped = await captureCliCommand('seed', [impossible.configPath], {
            env: impossible.env,
          })

          // THEN: the real visit is stored as its UTC instant
          expect(seeded.exitCode, seeded.stderr).toBe(0)
          const rows = await real.rows('SELECT arrived_at FROM visits')
          expect(storedInstant(rows[0]?.arrived_at)).toBe('2026-03-01T10:00:00.000Z')

          // AND: the year zero stops its seed, naming the field the rule names, writing nothing
          expect(stopped.exitCode).toBe(1)
          expect(stopped.stderr).toContain(ARRIVAL_REFUSAL)
          expect(await storedVisits(impossible)).toBe(0)
        } finally {
          await real.close()
          await impossible.close()
        }
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-DATETIME-017: should refuse a datetime sent as a boolean, an object or a list, 400 naming the field and storing nothing, and keep a moment with nine fraction digits to the millisecond',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a reception log
        await startServerWithSchema(visitsApp, { databaseEngine: dialect })

        // WHEN: a badge reader's integration sends arrivals that are not text at all:
        // a checkbox's value, the JSON object it meant to unwrap, a one-item list
        const notText = [
          { visitor: 'Noah Lambert', written: true },
          { visitor: 'Sofia Rossi', written: { at: '2026-03-01T10:00:00Z' } },
          { visitor: 'Yanis Ferreira', written: ['2026-03-01T10:00:00Z'] },
        ]
        for (const arrival of notText) {
          const created = await request.post('/api/tables/visits/records', {
            data: { visitor: arrival.visitor, arrived_at: arrival.written },
          })

          // THEN: each is refused 400 naming the field, on both engines
          expect(created.status(), JSON.stringify(arrival.written)).toBe(400)
          expect(await created.text(), JSON.stringify(arrival.written)).toContain(ARRIVAL_REFUSAL)
        }

        // AND: none of them was stored
        const stored = await executeQuery('SELECT COUNT(*) AS n FROM visits')
        expect(Number(stored.rows[0].n)).toBe(0)

        // CONTROL: a clock written to the nanosecond is kept to the millisecond,
        // its extra digits dropped and never rounded up into the next second
        const precise = await request.post('/api/tables/visits/records', {
          data: { visitor: 'Inès Moreau', arrived_at: '2026-03-01T10:00:59.999999999Z' },
        })
        expect(precise.status()).toBe(201)
        const body = (await precise.json()) as { fields: Record<string, unknown> }
        expect(body.fields.arrived_at).toBe('2026-03-01T10:00:59.999Z')
      }
    )
  })

  test(
    'APP-TABLES-FIELD-TYPES-DATETIME-018: should rewrite at the next start only the SQLite datetimes an earlier version stored that name a real moment, the next day for 24:00, and leave a value the write rule refuses as it was stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a reception log on a SQLite file that survives a restart
      const sqlitePath = join(await mkdtemp(join(tmpdir(), 'sovrium-datetime-legacy-')), 'app.db')
      const boot = () =>
        startServerWithSchema(visitsApp, {
          databaseEngine: 'sqlite',
          mode: 'spawn',
          sqlitePath,
        })
      await boot()

      // AND: four visits an earlier version stored as they were typed
      await executeQuery([
        "INSERT INTO visits (visitor, arrived_at) VALUES ('Inès Moreau', '2026-03-01 10:00+02:00')",
        "INSERT INTO visits (visitor, arrived_at) VALUES ('Camille Roux', '2026-03-01 24:00')",
        "INSERT INTO visits (visitor, arrived_at) VALUES ('Yanis Ferreira', '2026-02-30 10:00')",
        "INSERT INTO visits (visitor, arrived_at) VALUES ('Malik Diop', '0000-01-01 10:00')",
      ])

      // WHEN: the app starts again on that file
      await boot()

      // THEN: a real moment is rewritten as its UTC instant (control)
      const rows = await executeQuery('SELECT visitor, arrived_at FROM visits')
      const arrival = Object.fromEntries(
        (rows.rows as { visitor: string; arrived_at: string }[]).map((row) => [
          row.visitor,
          row.arrived_at,
        ])
      )
      expect(arrival['Inès Moreau']).toBe('2026-03-01T08:00:00.000Z')

      // AND: 24:00 is the next day's first moment, never a clock past the day's end
      expect(arrival['Camille Roux']).toBe('2026-03-02T00:00:00.000Z')

      // AND: a day February does not have is left as stored, never rolled into March
      expect(arrival['Yanis Ferreira']).toBe('2026-02-30 10:00')

      // AND: the year zero is left as stored
      expect(arrival['Malik Diop']).toBe('0000-01-01 10:00')
    }
  )
})
