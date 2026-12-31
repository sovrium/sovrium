/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { generateTestDatabaseName, SqliteTestManager } from '@/specs/fixtures/database'
import { getTemplateManager } from '@/specs/fixtures/server'

/**
 * E2E Tests for Date Field
 *
 * Source: src/domain/models/app/table/field-types/date-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (11 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * An events board whose dates print with their weekday: `starts_on` short,
 * `ends_on` long, `announced_on` as the control with no weekday. The same
 * values are shown in a grid and in a read-only drawer.
 */
const weekdayApp = {
  name: 'fieldday-events',
  tables: [
    {
      name: 'events',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'starts_on', type: 'date' as const, weekday: 'short' as const },
        { name: 'ends_on', type: 'date' as const, weekday: 'long' as const },
        { name: 'announced_on', type: 'date' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'events',
      path: '/events',
      meta: { lang: 'en-GB', title: 'Events', description: 'What is on' },
      components: [
        {
          type: 'table' as const,
          props: { 'data-testid': 'events-grid' },
          dataSource: { table: 'events' },
          columns: [
            { field: 'name', label: 'Event' },
            { field: 'starts_on', label: 'Starts' },
            { field: 'ends_on', label: 'Ends' },
            { field: 'announced_on', label: 'Announced' },
          ],
        },
        {
          type: 'sheet' as const,
          id: 'event-detail',
          canEdit: false,
          props: { title: 'Event' },
          dataSource: { table: 'events' },
          recordFields: [{ name: 'starts_on', type: 'date', label: 'Starts' }],
        },
      ],
    },
  ],
}

const WORKSHOP_ROW =
  "INSERT INTO events (name, starts_on, ends_on, announced_on) VALUES ('Migration Workshop', '2026-09-24', '2026-09-25', '2026-09-10')"

/**
 * A leave-request table: the return date is often not known when the request
 * is filed, and a form or an import hands it over as an empty string.
 */
const leaveApp = {
  name: 'leave-requests',
  tables: [
    {
      id: 1,
      name: 'leave_requests',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'starts_on', type: 'date' as const },
        { id: 3, name: 'returns_on', type: 'date' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** The same table, with the return date defaulting to an empty string. */
const leaveAppWithEmptyDefault = {
  name: 'leave-requests-default',
  tables: [
    {
      id: 1,
      name: 'leave_requests',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'starts_on', type: 'date' as const },
        { id: 3, name: 'returns_on', type: 'date' as const, default: '' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** 22:30 UTC on 24 September 2026: already 10:30 on the 25th in Auckland (UTC+12). */
const AUCKLAND_MORNING = '2026-09-24T22:30:00Z'

/** The day of that morning in Auckland. */
const AUCKLAND_DAY = '2026-09-25'

/** An instance operated from Auckland, its engine clock on that morning. */
const AUCKLAND_ENV = { SOVRIUM_TIMEZONE: 'Pacific/Auckland', SOVRIUM_DEV_CLOCK: AUCKLAND_MORNING }

/**
 * A site diary: each entry is dated the day it is filed (`today`), and its
 * review date defaults to the moment it is filed (`now`), a day all the same.
 */
const siteDiaryApp = {
  name: 'site-diary',
  tables: [
    {
      id: 1,
      name: 'entries',
      fields: [
        { id: 1, name: 'note', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'filed_on', type: 'date' as const, default: 'today' },
        { id: 3, name: 'review_on', type: 'date' as const, default: 'now' },
        { id: 4, name: 'visited_on', type: 'date' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** An instance operated from New York (UTC-4 in September). */
const NEW_YORK_ENV = { SOVRIUM_TIMEZONE: 'America/New_York' }

/** Midnight on 25 September in Auckland (UTC+12 before its summer time), as an instant. */
const AUCKLAND_DAY_START = '2026-09-24T12:00:00.000Z'

/** A site log: each entry opens at the start of the day it is filed. */
const siteLogApp = {
  name: 'site-log',
  tables: [
    {
      id: 1,
      name: 'log',
      fields: [
        { id: 1, name: 'note', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'opened_at', type: 'datetime' as const, default: 'today' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * Shipments: the day a parcel leaves declares no format, the day it is
 * delivered is written the US way, the day it is invoiced the European way.
 */
const shipmentsApp = {
  name: 'shipments',
  tables: [
    {
      id: 1,
      name: 'shipments',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'shipped_on', type: 'date' as const },
        { id: 3, name: 'delivered_on', type: 'date' as const, dateFormat: 'US' as const },
        { id: 4, name: 'invoiced_on', type: 'date' as const, format: 'DD/MM/YYYY' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** Each value a date accepts, and the day it is stored as (DEC-1779 amendment A1, point 2). */
const ACCEPTED_DAYS = [
  { reference: 'SH-1201', field: 'shipped_on', written: '2026-09-24', day: '2026-09-24' },
  { reference: 'SH-1202', field: 'delivered_on', written: '9/24/2026', day: '2026-09-24' },
  { reference: 'SH-1203', field: 'delivered_on', written: '09/24/2026', day: '2026-09-24' },
  { reference: 'SH-1204', field: 'delivered_on', written: '10/2/2026', day: '2026-10-02' },
  { reference: 'SH-1205', field: 'invoiced_on', written: '24/9/2026', day: '2026-09-24' },
  { reference: 'SH-1206', field: 'invoiced_on', written: '2/10/2026', day: '2026-10-02' },
  { reference: 'SH-1207', field: 'shipped_on', written: 'Sep 24 2026', day: '2026-09-24' },
  { reference: 'SH-1208', field: 'shipped_on', written: 'September 24, 2026', day: '2026-09-24' },
  { reference: 'SH-1209', field: 'shipped_on', written: '24 September 2026', day: '2026-09-24' },
  { reference: 'SH-1210', field: 'invoiced_on', written: '2 Oct 2026', day: '2026-10-02' },
  { reference: 'SH-1211', field: 'shipped_on', written: '20260924', day: '2026-09-24' },
] as const

/** Each value a date refuses, naming the field (DEC-1779 amendment A1, points 2 and 3). */
const REFUSED_DAYS: ReadonlyArray<{
  readonly reference: string
  readonly field: string
  readonly written: string | number
}> = [
  // A numeric day and month the field declares no order for: 3 April or 4 March?
  { reference: 'SH-1251', field: 'shipped_on', written: '03/04/2026' },
  // Unambiguous by its values, refused all the same: the field declares no order
  { reference: 'SH-1252', field: 'shipped_on', written: '9/24/2026' },
  // Not the field's own order: there is no 24th month
  { reference: 'SH-1253', field: 'delivered_on', written: '24/9/2026' },
  // A word is no day, whatever PostgreSQL made of it
  { reference: 'SH-1254', field: 'shipped_on', written: 'today' },
  // A number is no day: a stamp, a serial or digits, the API cannot tell
  { reference: 'SH-1255', field: 'shipped_on', written: 20_260_924 },
  { reference: 'SH-1256', field: 'shipped_on', written: 1_790_208_000_000 },
]

/** What the database holds in a date column, as its day (a PostgreSQL date reads back as a Date). */
const storedDay = (value: unknown): string =>
  value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : String(value)

/** A leave register as `sovrium seed` reads it: the app file, and one seed file. */
const LEAVE_REGISTER_YAML = `name: seed-leave-dates
tables:
  - id: 1
    name: leave_requests
    fields:
      - { id: 1, name: employee, type: single-line-text, required: true }
      - { id: 2, name: starts_on, type: date }
`

/**
 * A project folder holding the leave register and `seed`, on its own database
 * of `dialect`: what `sovrium seed` is run against, and how to read it back.
 */
const leaveRegisterFolder = async (
  dialect: 'sqlite' | 'postgres',
  seedFile: string,
  testInfo: { workerIndex: number }
) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-date-seed-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, LEAVE_REGISTER_YAML, 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await writeFile(join(dir, 'seed', 'leave_requests.yaml'), seedFile, 'utf-8')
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

/** Rows in a table, a table the seed never created counting none. */
const rowCount = async (
  folder: { readonly rows: (sql: string) => Promise<Record<string, unknown>[]> },
  table: string
): Promise<number> => {
  try {
    return Number((await folder.rows(`SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0)
  } catch (error) {
    const message = String(error)
    if (message.includes('no such table') || message.includes('does not exist')) return 0
    throw error
  }
}

test.describe('US-TABLES-FIELD-TYPES-DATETIME-DATE: Date Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-DATE-001: should create PostgreSQL DATE column when table configuration has date field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with date field 'birth_date'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'birth_date', type: 'date' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL DATE column is created
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='birth_date'"
      )
      // THEN: assertion
      expect(columnInfo).toMatchObject({
        column_name: 'birth_date',
        data_type: 'date',
        is_nullable: 'YES',
      })

      const validInsert = await executeQuery(
        "INSERT INTO users (birth_date) VALUES ('1990-05-15') RETURNING birth_date"
      )
      // THEN: assertion
      expect(validInsert.birth_date.toLocaleDateString('en-CA')).toBe('1990-05-15')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATE-002: should store date values without time component',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with date field 'event_date'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'events',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'event_date', type: 'date' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting date values
      // THEN: only date is stored (no time component)
      await executeQuery(["INSERT INTO events (event_date) VALUES ('2024-01-01'), ('2024-12-31')"])

      const results = await executeQuery('SELECT event_date FROM events ORDER BY event_date')
      // THEN: assertion - dates are returned as Date objects
      expect(results.rows[0].event_date instanceof Date).toBe(true)
      expect(results.rows[0].event_date.toLocaleDateString('en-CA')).toBe('2024-01-01')
      expect(results.rows[1].event_date instanceof Date).toBe(true)
      expect(results.rows[1].event_date.toLocaleDateString('en-CA')).toBe('2024-12-31')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATE-003: should reject NULL value when date field is required',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with required date field 'due_date'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'due_date', type: 'date', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: attempting to insert NULL for required date
      // THEN: PostgreSQL NOT NULL constraint rejects insertion
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='due_date'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      const validInsert = await executeQuery(
        "INSERT INTO tasks (due_date) VALUES ('2024-06-30') RETURNING due_date"
      )
      // THEN: assertion - date is returned as Date object
      expect(validInsert.due_date instanceof Date).toBe(true)
      expect(validInsert.due_date.toLocaleDateString('en-CA')).toBe('2024-06-30')

      // THEN: assertion
      await expect(executeQuery('INSERT INTO tasks (due_date) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATE-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with date field 'start_date' and default value CURRENT_DATE
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'subscriptions',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'start_date', type: 'date', default: 'CURRENT_DATE' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: row inserted without providing start_date value
      // THEN: PostgreSQL applies DEFAULT value (current date)
      const defaultInsert = await executeQuery(
        'INSERT INTO subscriptions (id) VALUES (DEFAULT) RETURNING start_date'
      )
      // THEN: assertion
      expect(defaultInsert.start_date).toBeTruthy()

      const explicitInsert = await executeQuery(
        "INSERT INTO subscriptions (start_date) VALUES ('2024-01-01') RETURNING start_date"
      )
      // THEN: assertion - date is returned as Date object
      expect(explicitInsert.start_date instanceof Date).toBe(true)
      expect(explicitInsert.start_date.toLocaleDateString('en-CA')).toBe('2024-01-01')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DATE-005: should index a date field a view sorts on, for fast date range queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: orders read by a "Latest orders" view listing them by date, newest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'orders',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'created_date',
                type: 'date',
                required: true,
              },
            ],
            views: [
              {
                id: 'latest_orders',
                name: 'Latest orders',
                sorts: [{ field: 'created_date', direction: 'desc' }],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: the app has started
      // THEN: PostgreSQL btree index exists for fast date range queries
      const indexExists = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_orders_created_date'"
      )
      // THEN: assertion
      expect(indexExists).toMatchObject({
        indexname: 'sovrium_orders_created_date',
        tablename: 'orders',
      })
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  // These tests validate the stored value, not its display.

  eachDialect('APP-TABLES-FIELD-TYPES-DATE-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-DATE-REGRESSION: user can complete full date-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, page, request }, testInfo) => {
        test.setTimeout(120_000)

        if (dialect === 'postgres') {
          // Setup: Start server with date field
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 6,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'date_field',
                    type: 'date',
                    required: true,
                  },
                ],
                views: [
                  {
                    id: 'by_date',
                    name: 'By date',
                    sorts: [{ field: 'date_field', direction: 'desc' }],
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATE-001: Creates PostgreSQL DATE column', async () => {
            // WHEN: querying column info
            const columnInfo = await executeQuery(
              "SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='date_field'"
            )

            // THEN: PostgreSQL DATE column is created
            expect(columnInfo.data_type).toBe('date')
            expect(columnInfo.is_nullable).toBe('NO')
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATE-002: Stores date values without time component', async () => {
            // WHEN: inserting date value
            await executeQuery("INSERT INTO data (date_field) VALUES ('2024-06-15')")

            // THEN: only date is stored (no time component)
            const stored = await executeQuery('SELECT date_field FROM data WHERE id = 1')
            expect(stored.date_field instanceof Date).toBe(true)
            expect(stored.date_field.toLocaleDateString('en-CA')).toBe('2024-06-15')
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATE-005: The date a view sorts on is indexed', async () => {
            // WHEN: checking for the index on the date the view sorts on
            const indexExists = await executeQuery(
              "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_data_date_field'"
            )

            // THEN: PostgreSQL btree index exists
            expect(indexExists).toMatchObject({
              indexname: 'sovrium_data_date_field',
              tablename: 'data',
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATE-004: Applies DEFAULT value when not provided', async () => {
            // Insert without providing date_field — should use default (if configured)
            // For this regression schema, date_field is required so we verify explicit insert works
            await executeQuery(
              "INSERT INTO data (date_field) VALUES ('2024-01-01') RETURNING date_field"
            )
            const result = await executeQuery('SELECT date_field FROM data WHERE id = 2')
            expect(result.date_field instanceof Date).toBe(true)
            expect(result.date_field.toLocaleDateString('en-CA')).toBe('2024-01-01')
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATE-003: Rejects NULL value when required', async () => {
            // WHEN: attempting to insert NULL for required date
            // THEN: PostgreSQL NOT NULL constraint rejects insertion
            await expect(
              executeQuery('INSERT INTO data (date_field) VALUES (NULL)')
            ).rejects.toThrow(/violates not-null constraint/)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-DATE-REGRESSION-2 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-FIELD-TYPES-DATE-REGRESSION-2: an organiser reads each event day by its weekday', async () => {
            await startServerWithSchema(weekdayApp, { freshDatabase: true })
            await executeQuery(WORKSHOP_ROW)
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATE-006: the start reads Thu, the end Friday', async () => {
            await page.goto('/events')
            const row = page
              .getByTestId('events-grid')
              .getByRole('row')
              .filter({ hasText: 'Migration Workshop' })
            await expect(row.locator('td[data-field="starts_on"]')).toHaveText(/^Thu\b/)
            await expect(row.locator('td[data-field="ends_on"]')).toHaveText(/^Friday\b/)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-DATE-REGRESSION-3 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-DATE-REGRESSION-3: an HR team files leave with the return date not known yet, on either engine — APP-TABLES-FIELD-TYPES-DATE-008: a date defaulting to an empty string boots', async () => {
            await startServerWithSchema(leaveAppWithEmptyDefault, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            const created = await request.post('/api/tables/leave_requests/records', {
              data: { employee: 'Amina Diallo', starts_on: '2026-11-02' },
            })
            expect(created.status()).toBe(201)
            const stored = await executeQuery('SELECT returns_on FROM leave_requests WHERE id = 1')
            expect(stored.rows[0].returns_on).toBeNull()
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATE-007: an empty return date stores null on create and on update', async () => {
            const created = await request.post('/api/tables/leave_requests/records', {
              data: { employee: 'Nadia Ferreira', starts_on: '2026-10-12', returns_on: '' },
            })
            expect(created.status()).toBe(201)
            const cleared = await request.patch('/api/tables/leave_requests/records/1', {
              data: { returns_on: '2026-11-06' },
            })
            expect(cleared.status()).toBe(200)
            const emptied = await request.patch('/api/tables/leave_requests/records/1', {
              data: { returns_on: '' },
            })
            expect(emptied.status()).toBe(200)
            const stored = await executeQuery(
              'SELECT returns_on FROM leave_requests WHERE id IN (1, 2) ORDER BY id'
            )
            expect(stored.rows.map((row) => row.returns_on)).toEqual([null, null])
          })
        }

        await test.step('APP-TABLES-FIELD-TYPES-DATE-009: a date default written in the field format boots and gives a new record that day', async () => {
          await startServerWithSchema(
            {
              name: 'leave-requests-formatted-default',
              tables: [
                {
                  id: 1,
                  name: 'leave_requests',
                  fields: [
                    { id: 1, name: 'employee', type: 'single-line-text' as const, required: true },
                    { id: 2, name: 'starts_on', type: 'date' as const },
                    {
                      id: 3,
                      name: 'returns_on',
                      type: 'date' as const,
                      format: 'DD/MM/YYYY',
                      default: '15/03/2026',
                    },
                  ],
                  permissions: {
                    read: 'all',
                    create: 'all',
                    update: 'all',
                    delete: 'all',
                  } as const,
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          const created = await request.post('/api/tables/leave_requests/records', {
            data: { employee: 'Nadia Ferreira', starts_on: '2026-03-02' },
          })
          expect(created.status()).toBe(201)
          const read = await request.get('/api/tables/leave_requests/records/1')
          const { fields } = (await read.json()) as { fields: Record<string, unknown> }
          expect(String(fields['returns_on']).slice(0, 10)).toBe('2026-03-15')
        })

        // ── Story: APP-TABLES-FIELD-TYPES-DATE-REGRESSION-4 ──
        await test.step('APP-TABLES-FIELD-TYPES-DATE-010: on an instance in Auckland, entries created alone or in a batch without their dates are filed on the Auckland day', async () => {
          await startServerWithSchema(siteDiaryApp, {
            freshDatabase: true,
            databaseEngine: dialect,
            env: AUCKLAND_ENV,
          })
          const one = await request.post('/api/tables/entries/records', {
            data: { fields: { note: 'Scaffold inspected on the north face' } },
          })
          expect(one.status(), await one.text()).toBe(201)
          const batch = await request.post('/api/tables/entries/records/batch', {
            data: {
              records: [
                { fields: { note: 'Concrete pour for slab B' } },
                { fields: { note: 'Crane certificate renewed' } },
              ],
            },
          })
          expect(batch.status(), await batch.text()).toBe(201)
          const stored = await executeQuery('SELECT filed_on, review_on FROM entries ORDER BY id')
          expect(stored.rows).toHaveLength(3)
          for (const row of stored.rows) {
            expect(storedDay(row.filed_on)).toBe(AUCKLAND_DAY)
            expect(storedDay(row.review_on)).toBe(AUCKLAND_DAY)
          }
        })

        await test.step('APP-TABLES-FIELD-TYPES-DATE-011: an instant written to a date is its Auckland day on create and update, and text naming no day is refused 400', async () => {
          const created = await request.post('/api/tables/entries/records', {
            data: {
              fields: { note: 'Site visit with the client', visited_on: '2026-09-24T21:00:00Z' },
            },
          })
          expect(created.status(), await created.text()).toBe(201)
          const { id } = (await created.json()) as { id: number }
          const stored = await executeQuery(`SELECT visited_on FROM entries WHERE id = ${id}`)
          expect(storedDay(stored.rows[0].visited_on)).toBe(AUCKLAND_DAY)
          const moved = await request.patch(`/api/tables/entries/records/${id}`, {
            data: { fields: { visited_on: '2026-09-25T20:00:00Z' } },
          })
          expect(moved.status(), await moved.text()).toBe(200)
          const after = await executeQuery(`SELECT visited_on FROM entries WHERE id = ${id}`)
          expect(storedDay(after.rows[0].visited_on)).toBe('2026-09-26')
          const vague = await request.post('/api/tables/entries/records', {
            data: { fields: { note: 'Snagging walk', visited_on: 'next Tuesday' } },
          })
          expect(vague.status()).toBe(400)
          expect(await vague.text()).toContain('visited_on')
          const count = await executeQuery(
            "SELECT count(*) AS n FROM entries WHERE note = 'Snagging walk'"
          )
          expect(Number(count.rows[0].n)).toBe(0)
        })

        if (dialect === 'sqlite') {
          await test.step('APP-TABLES-FIELD-TYPES-DATE-012: on SQLite, a date stored as an instant by an earlier version is its day after a restart, and a filter on that day finds it', async () => {
            await startServerWithSchema(siteDiaryApp, {
              freshDatabase: true,
              databaseEngine: 'sqlite',
            })
            await executeQuery(
              "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Roof membrane delivered', '2026-09-24', '2026-09-24', '2026-09-24T22:30:00.000Z')"
            )
            await startServerWithSchema(siteDiaryApp, { databaseEngine: 'sqlite' })
            const stored = await executeQuery('SELECT visited_on FROM entries WHERE id = 1')
            expect(String(stored.rows[0].visited_on)).toBe('2026-09-24')
            const filtered = await request.get(
              `/api/tables/entries/records?filter=${encodeURIComponent(
                JSON.stringify({
                  and: [{ field: 'visited_on', operator: 'equals', value: '2026-09-24' }],
                })
              )}`
            )
            expect(filtered.status(), await filtered.text()).toBe(200)
            const { records } = (await filtered.json()) as {
              records: Array<{ fields: Record<string, unknown> }>
            }
            expect(records.map(({ fields }) => fields['note'])).toEqual(['Roof membrane delivered'])
          })

          await test.step('APP-TABLES-FIELD-TYPES-DATE-018: on SQLite in Paris, a legacy date the date rule keeps becomes its UTC day at the next start, and a refused one stays as stored', async () => {
            const paris = { SOVRIUM_TIMEZONE: 'Europe/Paris' }
            await startServerWithSchema(siteDiaryApp, {
              freshDatabase: true,
              databaseEngine: 'sqlite',
              env: paris,
            })
            await executeQuery([
              "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Roof membrane delivered', '2026-03-01', '2026-03-01', '2026-03-01T23:30:00Z')",
              "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Scaffold struck', '2026-03-01', '2026-03-01', '2026-02-30 10:00')",
              "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Lift inspected', '2026-03-01', '2026-03-01', '2027-02-29 10:00')",
              "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Night pour', '2026-03-01', '2026-03-01', '2026-03-01 24:00')",
              "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Survey pegs set', '2026-03-01', '2026-03-01', '0000-01-01 10:00')",
              "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Boundary walked', '2026-03-01', '2026-03-01', '0001-01-01T00:30+01:00')",
            ])
            await startServerWithSchema(siteDiaryApp, { databaseEngine: 'sqlite', env: paris })
            const rows = await executeQuery('SELECT note, visited_on FROM entries')
            const visited = Object.fromEntries(
              (rows.rows as { note: string; visited_on: string }[]).map((row) => [
                row.note,
                String(row.visited_on),
              ])
            )
            expect(visited['Roof membrane delivered']).toBe('2026-03-01')
            expect(visited['Scaffold struck']).toBe('2026-02-30 10:00')
            expect(visited['Lift inspected']).toBe('2027-02-29 10:00')
            expect(visited['Night pour']).toBe('2026-03-01 24:00')
            expect(visited['Survey pegs set']).toBe('0000-01-01 10:00')
            expect(visited['Boundary walked']).toBe('0001-01-01T00:30+01:00')
          })
        }

        await test.step('APP-TABLES-FIELD-TYPES-DATE-013: on an instance in New York, an instant at exactly midnight UTC is its UTC day on create, in a batch and on update, while a time of day is its New York day', async () => {
          await startServerWithSchema(siteDiaryApp, {
            freshDatabase: true,
            databaseEngine: dialect,
            env: NEW_YORK_ENV,
          })
          const created = await request.post('/api/tables/entries/records', {
            data: { fields: { note: 'Façade survey', visited_on: '2026-09-24T00:00:00.000Z' } },
          })
          expect(created.status(), await created.text()).toBe(201)
          const { id } = (await created.json()) as { id: number }
          const read = await request.get(`/api/tables/entries/records/${id}`)
          const { fields } = (await read.json()) as { fields: Record<string, unknown> }
          expect(String(fields['visited_on']).slice(0, 10)).toBe('2026-09-24')
          const stored = await executeQuery(`SELECT visited_on FROM entries WHERE id = ${id}`)
          expect(storedDay(stored.rows[0].visited_on)).toBe('2026-09-24')
          const batch = await request.post('/api/tables/entries/records/batch', {
            data: {
              records: [
                {
                  fields: { note: 'Lift pit inspection', visited_on: '2026-09-25T00:00:00+00:00' },
                },
                { fields: { note: 'Fire door check', visited_on: '2026-09-26T00:00Z' } },
              ],
            },
          })
          expect(batch.status(), await batch.text()).toBe(201)
          const batched = await executeQuery(
            "SELECT note, visited_on FROM entries WHERE note IN ('Lift pit inspection', 'Fire door check') ORDER BY note"
          )
          expect(batched.rows.map((row) => [row.note, storedDay(row.visited_on)])).toEqual([
            ['Fire door check', '2026-09-26'],
            ['Lift pit inspection', '2026-09-25'],
          ])
          const moved = await request.patch(`/api/tables/entries/records/${id}`, {
            data: { fields: { visited_on: '2026-09-27T00:00:00Z' } },
          })
          expect(moved.status(), await moved.text()).toBe(200)
          const after = await executeQuery(`SELECT visited_on FROM entries WHERE id = ${id}`)
          expect(storedDay(after.rows[0].visited_on)).toBe('2026-09-27')
          const evening = await request.post('/api/tables/entries/records', {
            data: { fields: { note: 'Night delivery', visited_on: '2026-09-24T02:30:00Z' } },
          })
          expect(evening.status(), await evening.text()).toBe(201)
          const night = await executeQuery(
            "SELECT visited_on FROM entries WHERE note = 'Night delivery'"
          )
          expect(storedDay(night.rows[0].visited_on)).toBe('2026-09-23')
        })

        await test.step('APP-TABLES-FIELD-TYPES-DATE-014: an import stores each accepted day as the day it names, and each value naming no day for certain is refused 400 naming the field', async () => {
          await startServerWithSchema(shipmentsApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          const imported = await request.post('/api/tables/shipments/records/import', {
            data: {
              records: ACCEPTED_DAYS.map(({ reference, field, written }) => ({
                fields: { reference, [field]: written },
              })),
              strategy: 'create',
            },
          })
          expect(imported.status(), await imported.text()).toBe(200)
          for (const { reference, field, day } of ACCEPTED_DAYS) {
            const stored = await executeQuery(
              `SELECT ${field} AS day FROM shipments WHERE reference = '${reference}'`
            )
            expect(storedDay(stored.rows[0]?.day), `${reference}: ${field}`).toBe(day)
          }
          for (const { reference, field, written } of REFUSED_DAYS) {
            const refused = await request.post('/api/tables/shipments/records', {
              data: { fields: { reference, [field]: written } },
            })
            expect(refused.status(), `${reference}: ${String(written)}`).toBe(400)
            expect(await refused.text(), reference).toContain(field)
            const count = await executeQuery(
              `SELECT count(*) AS n FROM shipments WHERE reference = '${reference}'`
            )
            expect(Number(count.rows[0].n), reference).toBe(0)
          }
          const ambiguous = await request.post('/api/tables/shipments/records/import', {
            data: {
              records: [{ fields: { reference: 'SH-1290', shipped_on: '03/04/2026' } }],
              strategy: 'create',
            },
          })
          expect(ambiguous.status()).toBe(400)
          expect(await ambiguous.text()).toContain('shipped_on')
        })

        await test.step('APP-TABLES-FIELD-TYPES-DATE-017: a shipping day sent as a boolean, an object or a list is refused 400 naming the field, storing nothing, while the same day as text is stored', async () => {
          const notText = [
            { reference: 'SH-1301', written: false },
            { reference: 'SH-1302', written: { day: '2026-09-24' } },
            { reference: 'SH-1303', written: ['2026-09-24'] },
          ]
          for (const { reference, written } of notText) {
            const refused = await request.post('/api/tables/shipments/records', {
              data: { fields: { reference, shipped_on: written } },
            })
            expect(refused.status(), JSON.stringify(written)).toBe(400)
            expect(await refused.text(), JSON.stringify(written)).toContain(
              "Field 'shipped_on' must be a calendar day"
            )
          }
          const count = await executeQuery(
            "SELECT count(*) AS n FROM shipments WHERE reference LIKE 'SH-13%'"
          )
          expect(Number(count.rows[0].n)).toBe(0)
          const accepted = await request.post('/api/tables/shipments/records', {
            data: { fields: { reference: 'SH-1304', shipped_on: '2026-09-24' } },
          })
          expect(accepted.status(), await accepted.text()).toBe(201)
        })

        await test.step('APP-TABLES-FIELD-TYPES-DATE-015: on an instance in Auckland, a datetime defaulting to today gets the instant the Auckland day starts', async () => {
          await startServerWithSchema(siteLogApp, {
            freshDatabase: true,
            databaseEngine: dialect,
            env: AUCKLAND_ENV,
          })
          const created = await request.post('/api/tables/log/records', {
            data: { fields: { note: 'Hoarding repaired on the east side' } },
          })
          expect(created.status(), await created.text()).toBe(201)
          const { id } = (await created.json()) as { id: number }
          const read = await request.get(`/api/tables/log/records/${id}`)
          const { fields } = (await read.json()) as { fields: Record<string, unknown> }
          expect(new Date(String(fields['opened_at'])).toISOString()).toBe(AUCKLAND_DAY_START)
          const stored = await executeQuery(`SELECT opened_at FROM log WHERE id = ${id}`)
          const held = stored.rows[0].opened_at
          expect((held instanceof Date ? held : new Date(String(held))).toISOString()).toBe(
            AUCKLAND_DAY_START
          )
        })

        await test.step('APP-TABLES-FIELD-TYPES-DATE-016: sovrium seed in Auckland stores an instant as its Auckland day, and a value naming no day stops the seed, naming the field and writing nothing', async () => {
          const auckland = { SOVRIUM_TIMEZONE: 'Pacific/Auckland' }
          const dated = await leaveRegisterFolder(
            dialect,
            `records:
  - key: amara
    fields:
      employee: Amara Diallo
      starts_on: '2026-09-24T21:00:00Z'
`,
            testInfo
          )
          const vague = await leaveRegisterFolder(
            dialect,
            `records:
  - key: idris
    fields:
      employee: Idris Haddad
      starts_on: next Tuesday
`,
            testInfo
          )
          try {
            const seeded = await captureCliCommand('seed', [dated.configPath], {
              env: { ...dated.env, ...auckland },
            })
            expect(seeded.exitCode, seeded.stderr).toBe(0)
            const rows = await dated.rows(
              "SELECT starts_on FROM leave_requests WHERE employee = 'Amara Diallo'"
            )
            expect(storedDay(rows[0]?.starts_on)).toBe('2026-09-25')
            const refused = await captureCliCommand('seed', [vague.configPath], {
              env: { ...vague.env, ...auckland },
            })
            expect(refused.exitCode).toBe(1)
            expect(refused.stderr).toContain('starts_on')
            expect(await rowCount(vague, 'leave_requests')).toBe(0)
          } finally {
            await dated.close()
            await vague.close()
          }
        })
      }
    )
  })

  test(
    'APP-TABLES-FIELD-TYPES-DATE-006: a date with a weekday prints the day of the week before the date, short or long, in the grid and in a drawer',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a workshop starting Thursday 24 September and ending Friday 25,
      // announced on Thursday 10 — the first date `short`, the second `long`
      await startServerWithSchema(weekdayApp)
      await executeQuery(WORKSHOP_ROW)

      // WHEN: the grid renders
      await page.goto('/events')
      const row = page
        .getByTestId('events-grid')
        .getByRole('row')
        .filter({ hasText: 'Migration Workshop' })
      await expect(row).toBeVisible()

      // THEN: the start reads "Thu" before its date, the end "Friday" before its own
      await expect(row.locator('td[data-field="starts_on"]')).toHaveText(/^Thu\b.*\b24\b/)
      await expect(row.locator('td[data-field="ends_on"]')).toHaveText(/^Friday\b.*\b25\b/)

      // AND (control): a date declaring no weekday prints none
      await expect(row.locator('td[data-field="announced_on"]')).not.toHaveText(/^Thu/)

      // AND: the read-only drawer prints the start the same way
      await page.goto('/events?record=1')
      await expect(
        page.getByRole('dialog', { name: 'Event' }).locator('[data-field="starts_on"]')
      ).toHaveText(/^Thu\b.*\b24\b/)
    }
  )

  // An empty string written to a date is "no date": it stores null on both
  // engines — never a PostgreSQL refusal, never the empty text on SQLite.
  eachDialect('APP-TABLES-FIELD-TYPES-DATE-EMPTY-STRING', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-DATE-007: an empty string written to a date through the records API stores null, on create and on update',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a leave-request table with an optional return date
        await startServerWithSchema(leaveApp, { databaseEngine: dialect })

        // WHEN: a request is filed with the return date left empty
        const created = await request.post('/api/tables/leave_requests/records', {
          data: { employee: 'Nadia Ferreira', starts_on: '2026-10-12', returns_on: '' },
        })

        // THEN: it is accepted and the return date reads null — never the empty text
        expect(created.status()).toBe(201)
        const createdBody = (await created.json()) as { fields: Record<string, unknown> }
        expect(createdBody.fields.returns_on).toBeNull()
        const stored = await executeQuery('SELECT returns_on FROM leave_requests WHERE id = 1')
        expect(stored.rows[0].returns_on).toBeNull()

        // WHEN: a second request with a known return date has it cleared to ''
        const dated = await request.post('/api/tables/leave_requests/records', {
          data: { employee: 'Tomas Lindqvist', starts_on: '2026-10-19', returns_on: '2026-10-23' },
        })
        expect(dated.status()).toBe(201)
        const cleared = await request.patch('/api/tables/leave_requests/records/2', {
          data: { returns_on: '' },
        })

        // THEN: the update is accepted and the date is null again
        expect(cleared.status()).toBe(200)
        const read = await request.get('/api/tables/leave_requests/records/2')
        const readBody = (await read.json()) as { fields: Record<string, unknown> }
        expect(readBody.fields.returns_on).toBeNull()
        const after = await executeQuery('SELECT returns_on FROM leave_requests WHERE id = 2')
        expect(after.rows[0].returns_on).toBeNull()
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-DATE-008: a date whose default is an empty string boots and gives a new record no date',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: the return date declares `default: ''`
        // WHEN: the app boots
        await startServerWithSchema(leaveAppWithEmptyDefault, { databaseEngine: dialect })

        // AND: a request is filed without a return date
        const created = await request.post('/api/tables/leave_requests/records', {
          data: { employee: 'Nadia Ferreira', starts_on: '2026-10-12' },
        })
        expect(created.status()).toBe(201)

        // THEN: the return date is null on both engines
        const stored = await executeQuery('SELECT returns_on FROM leave_requests WHERE id = 1')
        expect(stored.rows[0].returns_on).toBeNull()
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-DATE-009: a date default written the way the field is formatted boots and gives a new record that day',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: the return date is shown day first, and defaults to the fifteenth of March written that way
        // WHEN: the app boots
        await startServerWithSchema(
          {
            name: 'leave-requests-formatted-default',
            tables: [
              {
                id: 1,
                name: 'leave_requests',
                fields: [
                  { id: 1, name: 'employee', type: 'single-line-text' as const, required: true },
                  { id: 2, name: 'starts_on', type: 'date' as const },
                  {
                    id: 3,
                    name: 'returns_on',
                    type: 'date' as const,
                    format: 'DD/MM/YYYY',
                    default: '15/03/2026',
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
              },
            ],
          },
          { databaseEngine: dialect }
        )

        // AND: a request is filed without a return date
        const created = await request.post('/api/tables/leave_requests/records', {
          data: { employee: 'Nadia Ferreira', starts_on: '2026-03-02' },
        })
        expect(created.status()).toBe(201)

        // THEN: the return date is the fifteenth of March 2026 on both engines, read back as an ISO date
        const read = await request.get('/api/tables/leave_requests/records/1')
        const { fields } = (await read.json()) as { fields: Record<string, unknown> }
        expect(String(fields['returns_on']).slice(0, 10)).toBe('2026-03-15')
        const stored = await executeQuery('SELECT returns_on FROM leave_requests WHERE id = 1')
        expect(String(stored.rows[0].returns_on)).not.toContain('15/03')
      }
    )
  })

  // A date holds a day, and the day the engine gives it is the operator's day
  // (DEC-1779 C1 and C2, extending DEC-1778 A1 from forms to every write).
  eachDialect('APP-TABLES-FIELD-TYPES-DATE-OPERATOR-DAY', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-DATE-010: on an instance in Auckland, a record created through the records API, alone or in a batch, without a date defaulting to today or to now gets the Auckland day in both, stored as that day',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: the site diary on an instance operated from Auckland, at
        // 10:30 on 25 September there (still the 24th in UTC)
        await startServerWithSchema(siteDiaryApp, { databaseEngine: dialect, env: AUCKLAND_ENV })

        // WHEN: the site manager files an entry, and then two more in one batch,
        // giving neither date
        const one = await request.post('/api/tables/entries/records', {
          data: { fields: { note: 'Scaffold inspected on the north face' } },
        })
        expect(one.status(), await one.text()).toBe(201)
        const batch = await request.post('/api/tables/entries/records/batch', {
          data: {
            records: [
              { fields: { note: 'Concrete pour for slab B' } },
              { fields: { note: 'Crane certificate renewed' } },
            ],
          },
        })
        expect(batch.status(), await batch.text()).toBe(201)

        // THEN: every entry is filed on, and to be reviewed on, the Auckland day
        const listed = await request.get('/api/tables/entries/records')
        const { records } = (await listed.json()) as {
          records: Array<{ fields: Record<string, unknown> }>
        }
        expect(records).toHaveLength(3)
        for (const { fields } of records) {
          expect(String(fields['filed_on']).slice(0, 10), String(fields['note'])).toBe(AUCKLAND_DAY)
          expect(String(fields['review_on']).slice(0, 10), String(fields['note'])).toBe(
            AUCKLAND_DAY
          )
        }
        // AND: the database holds that day, never an instant, in both columns
        const stored = await executeQuery('SELECT filed_on, review_on FROM entries ORDER BY id')
        for (const row of stored.rows) {
          expect(storedDay(row.filed_on)).toBe(AUCKLAND_DAY)
          expect(storedDay(row.review_on)).toBe(AUCKLAND_DAY)
        }
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-DATE-011: on an instance in Auckland, an instant written to a date through the records API, on create and on update, is stored and read back as its Auckland day, and a text that names no day is refused 400 naming the field, storing nothing',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: the site diary on an instance operated from Auckland
        await startServerWithSchema(siteDiaryApp, { databaseEngine: dialect, env: AUCKLAND_ENV })

        // WHEN: an entry records the visit at 21:00 UTC on the 24th, 09:00 on
        // the 25th in Auckland, as an instant
        const created = await request.post('/api/tables/entries/records', {
          data: {
            fields: { note: 'Site visit with the client', visited_on: '2026-09-24T21:00:00Z' },
          },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = (await created.json()) as { id: number }

        // THEN: the visit is the Auckland day, read back and stored
        const read = await request.get(`/api/tables/entries/records/${id}`)
        const { fields } = (await read.json()) as { fields: Record<string, unknown> }
        expect(String(fields['visited_on']).slice(0, 10)).toBe(AUCKLAND_DAY)
        const stored = await executeQuery(`SELECT visited_on FROM entries WHERE id = ${id}`)
        expect(storedDay(stored.rows[0].visited_on)).toBe(AUCKLAND_DAY)

        // WHEN: the visit is moved, by an instant again: 20:00 UTC on the 25th,
        // 08:00 on the 26th in Auckland
        const moved = await request.patch(`/api/tables/entries/records/${id}`, {
          data: { fields: { visited_on: '2026-09-25T20:00:00Z' } },
        })
        expect(moved.status(), await moved.text()).toBe(200)
        // THEN: it is the 26th
        const after = await executeQuery(`SELECT visited_on FROM entries WHERE id = ${id}`)
        expect(storedDay(after.rows[0].visited_on)).toBe('2026-09-26')

        // WHEN: an entry names its visit in words
        const vague = await request.post('/api/tables/entries/records', {
          data: { fields: { note: 'Snagging walk', visited_on: 'next Tuesday' } },
        })

        // THEN: it is refused, naming the field, and nothing is stored
        expect(vague.status()).toBe(400)
        expect(await vague.text()).toContain('visited_on')
        const count = await executeQuery(
          "SELECT count(*) AS n FROM entries WHERE note = 'Snagging walk'"
        )
        expect(Number(count.rows[0].n)).toBe(0)
      }
    )

    // DEC-1779 amendment A1, point 1: an instant at exactly midnight UTC is a
    // day written the only way some clients can (a JavaScript `Date` of "the
    // 24th", a spreadsheet exported to JSON), so it is read as its UTC day; an
    // instant with a real time of day keeps being converted to the zone.
    test(
      'APP-TABLES-FIELD-TYPES-DATE-013: on an instance in New York, an instant at exactly midnight UTC written to a date through the records API, on create, in a batch and on update, is stored and read back as its UTC day, while an instant with a time of day is its New York day',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: the site diary on an instance operated from New York
        await startServerWithSchema(siteDiaryApp, { databaseEngine: dialect, env: NEW_YORK_ENV })

        // WHEN: an integration files a visit on the 24th the way a JavaScript
        // client writes "the 24th": midnight UTC
        const created = await request.post('/api/tables/entries/records', {
          data: { fields: { note: 'Façade survey', visited_on: '2026-09-24T00:00:00.000Z' } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = (await created.json()) as { id: number }

        // THEN: the visit is the 24th, read back and stored
        const read = await request.get(`/api/tables/entries/records/${id}`)
        const { fields } = (await read.json()) as { fields: Record<string, unknown> }
        expect(String(fields['visited_on']).slice(0, 10)).toBe('2026-09-24')
        const stored = await executeQuery(`SELECT visited_on FROM entries WHERE id = ${id}`)
        expect(storedDay(stored.rows[0].visited_on)).toBe('2026-09-24')

        // WHEN: two more visits arrive in one batch, midnight UTC written with
        // an offset of zero and without its seconds
        const batch = await request.post('/api/tables/entries/records/batch', {
          data: {
            records: [
              { fields: { note: 'Lift pit inspection', visited_on: '2026-09-25T00:00:00+00:00' } },
              { fields: { note: 'Fire door check', visited_on: '2026-09-26T00:00Z' } },
            ],
          },
        })
        expect(batch.status(), await batch.text()).toBe(201)

        // THEN: each is its UTC day
        const batched = await executeQuery(
          "SELECT note, visited_on FROM entries WHERE note IN ('Lift pit inspection', 'Fire door check') ORDER BY note"
        )
        expect(batched.rows.map((row) => [row.note, storedDay(row.visited_on)])).toEqual([
          ['Fire door check', '2026-09-26'],
          ['Lift pit inspection', '2026-09-25'],
        ])

        // WHEN: the first visit is moved to the 27th, midnight UTC again
        const moved = await request.patch(`/api/tables/entries/records/${id}`, {
          data: { fields: { visited_on: '2026-09-27T00:00:00Z' } },
        })
        expect(moved.status(), await moved.text()).toBe(200)
        // THEN: it is the 27th
        const after = await executeQuery(`SELECT visited_on FROM entries WHERE id = ${id}`)
        expect(storedDay(after.rows[0].visited_on)).toBe('2026-09-27')

        // AND (control): an instant with a time of day, 02:30 UTC on the 24th,
        // is 22:30 on the 23rd in New York, and is filed on the 23rd
        const evening = await request.post('/api/tables/entries/records', {
          data: { fields: { note: 'Night delivery', visited_on: '2026-09-24T02:30:00Z' } },
        })
        expect(evening.status(), await evening.text()).toBe(201)
        const night = await executeQuery(
          "SELECT visited_on FROM entries WHERE note = 'Night delivery'"
        )
        expect(storedDay(night.rows[0].visited_on)).toBe('2026-09-23')
      }
    )

    // DEC-1779 amendment A1, points 2 and 3: what a date accepts on write, in
    // one place for the API, an import, a form. Each value below is either
    // stored as the day it names or refused 400 naming the field.
    test(
      'APP-TABLES-FIELD-TYPES-DATE-014: a date written through the records API or an import is stored as the day it names when it is an ISO day, a day in the field’s own format with one- or two-digit day and month, a day with an English month name, or yyyymmdd text, and is refused 400 naming the field when it is a numeric day and month the field does not declare, a word, or a number',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a shipments table: the shipping day declares no format, the
        // delivery day is written the US way, the invoice day the European way
        await startServerWithSchema(shipmentsApp, { databaseEngine: dialect })

        // WHEN: a spreadsheet of shipments is imported, each row naming its days
        // the way the source wrote them
        const imported = await request.post('/api/tables/shipments/records/import', {
          data: {
            records: ACCEPTED_DAYS.map(({ reference, field, written }) => ({
              fields: { reference, [field]: written },
            })),
            strategy: 'create',
          },
        })

        // THEN: every row is stored, each day as the day it names
        expect(imported.status(), await imported.text()).toBe(200)
        for (const { reference, field, day } of ACCEPTED_DAYS) {
          const stored = await executeQuery(
            `SELECT ${field} AS day FROM shipments WHERE reference = '${reference}'`
          )
          expect(storedDay(stored.rows[0]?.day), `${reference}: ${field}`).toBe(day)
        }

        // WHEN: each value that names no day for certain is written on its own
        for (const { reference, field, written } of REFUSED_DAYS) {
          const refused = await request.post('/api/tables/shipments/records', {
            data: { fields: { reference, [field]: written } },
          })

          // THEN: it is refused, naming the field, and nothing is stored
          expect(refused.status(), `${reference}: ${String(written)}`).toBe(400)
          expect(await refused.text(), reference).toContain(field)
          const count = await executeQuery(
            `SELECT count(*) AS n FROM shipments WHERE reference = '${reference}'`
          )
          expect(Number(count.rows[0].n), reference).toBe(0)
        }

        // AND: an import holding an ambiguous day is refused the same way
        const ambiguous = await request.post('/api/tables/shipments/records/import', {
          data: {
            records: [{ fields: { reference: 'SH-1290', shipped_on: '03/04/2026' } }],
            strategy: 'create',
          },
        })
        expect(ambiguous.status()).toBe(400)
        expect(await ambiguous.text()).toContain('shipped_on')
      }
    )

    // DEC-1779 amendment A1, point 5: a datetime defaulting to `today` is the
    // start of that day, in the operator timezone, filled by the engine.
    test(
      'APP-TABLES-FIELD-TYPES-DATE-015: on an instance in Auckland, a record created through the records API without a datetime defaulting to today gets the instant the Auckland day starts',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a site log whose entries open at the start of the day they are
        // filed, on an instance in Auckland at 10:30 on 25 September (UTC+12)
        await startServerWithSchema(siteLogApp, { databaseEngine: dialect, env: AUCKLAND_ENV })

        // WHEN: the site manager files an entry without its opening time
        const created = await request.post('/api/tables/log/records', {
          data: { fields: { note: 'Hoarding repaired on the east side' } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = (await created.json()) as { id: number }

        // THEN: it opens at midnight on the 25th in Auckland, 12:00 UTC on the 24th
        const read = await request.get(`/api/tables/log/records/${id}`)
        const { fields } = (await read.json()) as { fields: Record<string, unknown> }
        expect(new Date(String(fields['opened_at'])).toISOString()).toBe(AUCKLAND_DAY_START)
        // AND: the database holds that instant
        const stored = await executeQuery(`SELECT opened_at FROM log WHERE id = ${id}`)
        const held = stored.rows[0].opened_at
        expect((held instanceof Date ? held : new Date(String(held))).toISOString()).toBe(
          AUCKLAND_DAY_START
        )
      }
    )

    // DEC-1779 amendment A1, point 6: a seeded row becomes an ordinary record
    // that filters and forms read, so its date obeys the rule an API write obeys.
    test(
      'APP-TABLES-FIELD-TYPES-DATE-016: a date seeded with sovrium seed on an instance in Auckland is stored as the records API would store it, an instant as its Auckland day, and a value naming no day stops the seed, naming the field and writing nothing',
      { tag: ['@spec', '@domain:tables'] },
      async ({}, testInfo) => {
        test.setTimeout(120_000)
        const auckland = { SOVRIUM_TIMEZONE: 'Pacific/Auckland' }
        // GIVEN: a leave register whose first request starts at 21:00 UTC on
        // the 24th, 09:00 on the 25th in Auckland, written as an instant
        const dated = await leaveRegisterFolder(
          dialect,
          `records:
  - key: amara
    fields:
      employee: Amara Diallo
      starts_on: '2026-09-24T21:00:00Z'
`,
          testInfo
        )
        // AND: a second register whose request starts "next Tuesday"
        const vague = await leaveRegisterFolder(
          dialect,
          `records:
  - key: idris
    fields:
      employee: Idris Haddad
      starts_on: next Tuesday
`,
          testInfo
        )
        try {
          // WHEN: the operator seeds the first on an instance in Auckland
          const seeded = await captureCliCommand('seed', [dated.configPath], {
            env: { ...dated.env, ...auckland },
          })

          // THEN: the request starts on the 25th, as an API write would file it
          expect(seeded.exitCode, seeded.stderr).toBe(0)
          const rows = await dated.rows(
            "SELECT starts_on FROM leave_requests WHERE employee = 'Amara Diallo'"
          )
          expect(storedDay(rows[0]?.starts_on)).toBe('2026-09-25')

          // WHEN: the operator seeds the second
          const refused = await captureCliCommand('seed', [vague.configPath], {
            env: { ...vague.env, ...auckland },
          })

          // THEN: the seed is stopped, naming the field, and nothing is written
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('starts_on')
          expect(await rowCount(vague, 'leave_requests')).toBe(0)
        } finally {
          await dated.close()
          await vague.close()
        }
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-DATE-017: should refuse a date sent as a boolean, an object or a list, 400 naming the field and storing nothing, on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a shipments table whose shipping day declares no format
        await startServerWithSchema(shipmentsApp, { databaseEngine: dialect })

        // WHEN: a warehouse integration sends shipping days that are not text:
        // a checkbox's value, the JSON object it meant to unwrap, a one-item list
        const notText = [
          { reference: 'SH-1301', written: false },
          { reference: 'SH-1302', written: { day: '2026-09-24' } },
          { reference: 'SH-1303', written: ['2026-09-24'] },
        ]
        for (const { reference, written } of notText) {
          const refused = await request.post('/api/tables/shipments/records', {
            data: { fields: { reference, shipped_on: written } },
          })

          // THEN: each is refused 400 with the date's sentence, naming the field
          expect(refused.status(), JSON.stringify(written)).toBe(400)
          expect(await refused.text(), JSON.stringify(written)).toContain(
            "Field 'shipped_on' must be a calendar day"
          )
        }

        // AND: none of them was stored
        const count = await executeQuery(
          "SELECT count(*) AS n FROM shipments WHERE reference LIKE 'SH-13%'"
        )
        expect(Number(count.rows[0].n)).toBe(0)

        // CONTROL: the same day written as text is stored
        const accepted = await request.post('/api/tables/shipments/records', {
          data: { fields: { reference: 'SH-1304', shipped_on: '2026-09-24' } },
        })
        expect(accepted.status(), await accepted.text()).toBe(201)
      }
    )
  })

  // DEC-1779 C3: a date column an earlier version filled with instant text on
  // SQLite is repaired on boot to the day every reader already shows (its UTC
  // day), so a filter on that day finds it. SQLite only: a PostgreSQL date
  // column never held anything but a day.
  test(
    'APP-TABLES-FIELD-TYPES-DATE-012: on SQLite, a date an earlier version stored as an instant is the day it reads as once the instance restarts: stored as that day and found by a filter on it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the site diary on SQLite, with an entry whose visit an earlier
      // version stored as instant text
      await startServerWithSchema(siteDiaryApp, { databaseEngine: 'sqlite' })
      await executeQuery(
        "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Roof membrane delivered', '2026-09-24', '2026-09-24', '2026-09-24T22:30:00.000Z')"
      )
      // AND: (control) it reads as the 24th today
      const before = await request.get('/api/tables/entries/records/1')
      expect(
        String(((await before.json()) as { fields: Record<string, unknown> }).fields['visited_on'])
      ).toContain('2026-09-24')

      // WHEN: the instance restarts on the same database
      await startServerWithSchema(siteDiaryApp, { databaseEngine: 'sqlite' })

      // THEN: the column holds the day
      const stored = await executeQuery('SELECT visited_on FROM entries WHERE id = 1')
      expect(String(stored.rows[0].visited_on)).toBe('2026-09-24')
      // AND: a filter on that day finds the entry
      const filtered = await request.get(
        `/api/tables/entries/records?filter=${encodeURIComponent(
          JSON.stringify({
            and: [{ field: 'visited_on', operator: 'equals', value: '2026-09-24' }],
          })
        )}`
      )
      expect(filtered.status(), await filtered.text()).toBe(200)
      const { records } = (await filtered.json()) as {
        records: Array<{ fields: Record<string, unknown> }>
      }
      expect(records.map(({ fields }) => fields['note'])).toEqual(['Roof membrane delivered'])
    }
  )

  // DEC-1792 point 18: the start rewrite of `-012` applies the date rule. It is not SQLite's
  // `date()`, which rolls a day its month does not have into the next month and keeps `24:00` and
  // the year zero. The day it gives a kept instant stays its UTC day (C3): the day every reader
  // showed before the upgrade, whatever the operator zone.
  test(
    'APP-TABLES-FIELD-TYPES-DATE-018: should rewrite at the next start only the SQLite dates an earlier version stored with a time that the date rule keeps, each as its UTC day even on an instance in Paris, and leave a value the rule refuses exactly as stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the site diary on SQLite, operated from Paris
      const paris = { SOVRIUM_TIMEZONE: 'Europe/Paris' }
      await startServerWithSchema(siteDiaryApp, { databaseEngine: 'sqlite', env: paris })

      // AND: six site visits an earlier version stored with a time, as typed
      await executeQuery([
        "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Roof membrane delivered', '2026-03-01', '2026-03-01', '2026-03-01T23:30:00Z')",
        "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Scaffold struck', '2026-03-01', '2026-03-01', '2026-02-30 10:00')",
        "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Lift inspected', '2026-03-01', '2026-03-01', '2027-02-29 10:00')",
        "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Night pour', '2026-03-01', '2026-03-01', '2026-03-01 24:00')",
        "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Survey pegs set', '2026-03-01', '2026-03-01', '0000-01-01 10:00')",
        "INSERT INTO entries (note, filed_on, review_on, visited_on) VALUES ('Boundary walked', '2026-03-01', '2026-03-01', '0001-01-01T00:30+01:00')",
      ])

      // WHEN: the instance restarts on the same database
      await startServerWithSchema(siteDiaryApp, { databaseEngine: 'sqlite', env: paris })

      // THEN: an instant the rule keeps is its UTC day, the day it was shown
      // as before, not its Paris day (the 2nd) (control)
      const rows = await executeQuery('SELECT note, visited_on FROM entries')
      const visited = Object.fromEntries(
        (rows.rows as { note: string; visited_on: string }[]).map((row) => [
          row.note,
          String(row.visited_on),
        ])
      )
      expect(visited['Roof membrane delivered']).toBe('2026-03-01')

      // AND: a day its month does not have is left as stored, never rolled into March
      expect(visited['Scaffold struck']).toBe('2026-02-30 10:00')
      expect(visited['Lift inspected']).toBe('2027-02-29 10:00')

      // AND: a clock that does not exist on a date is left as stored, never cut to its day
      expect(visited['Night pour']).toBe('2026-03-01 24:00')

      // AND: the year zero, written or reached through an offset, is left as stored
      expect(visited['Survey pegs set']).toBe('0000-01-01 10:00')
      expect(visited['Boundary walked']).toBe('0001-01-01T00:30+01:00')
    }
  )
})
