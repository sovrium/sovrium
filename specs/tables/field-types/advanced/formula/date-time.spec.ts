/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/** The engine each scenario boots, spawned so this in-process worker keeps its own. */
type Dialect = 'postgres' | 'sqlite'

/** The fixture callbacks the portable-date scenarios boot with. */
interface DialectBoot {
  readonly startServerWithSchema: (
    schema: never,
    options: {
      readonly databaseEngine: Dialect
      readonly mode: 'spawn'
      readonly stopPreviousFirst?: boolean
    }
  ) => Promise<unknown>
  readonly executeQuery: (sql: string) => Promise<unknown>
}

/** The record's fields, read by id through the records API. */
const recordFields = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  table: string,
  id: number
): Promise<Readonly<Record<string, unknown>>> => {
  const response = await request.get(`/api/tables/${table}/records/${id}`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { readonly fields: Readonly<Record<string, unknown>> }
  return body.fields
}

/** Create one record through the records API and return its id. */
const createRecord = async (
  request: {
    post: (
      url: string,
      options: { data: unknown }
    ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  table: string,
  data: Readonly<Record<string, unknown>>
): Promise<number> => {
  const response = await request.post(`/api/tables/${table}/records`, { data })
  expect(response.status()).toBe(201)
  const body = (await response.json()) as { readonly id: number | string }
  return Number(body.id)
}

/**
 * Boot `app` spawned, then — on PostgreSQL — make every later session of its
 * database run in `zone` and boot it again, so the server's connections open
 * in that zone. SQLite has no session zone; its run is the control.
 */
const bootWithDatabaseZone = async (
  { startServerWithSchema, executeQuery }: DialectBoot,
  app: unknown,
  dialect: Dialect,
  zone: string
): Promise<void> => {
  await startServerWithSchema(app as never, { databaseEngine: dialect, mode: 'spawn' })
  if (dialect === 'sqlite') return
  await executeQuery(
    `DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), '${zone}'); END $$`
  )
  // The restart is the premise: the zone reaches connections opened after it.
  await startServerWithSchema(app as never, {
    databaseEngine: dialect,
    mode: 'spawn',
    stopPreviousFirst: true,
  })
}

/**
 * A `date` column read back as `YYYY-MM-DD` on either engine: `bun-sql` hands
 * back a local-midnight `Date`, `bun:sqlite` the stored text.
 */
const asCalendarDay = (value: unknown): string =>
  value instanceof Date ? value.toLocaleDateString('en-CA') : String(value ?? '').slice(0, 10)

/** Lead times between two days, and between two instants. */
const leadTimeTable = {
  id: 8,
  name: 'shipments',
  fields: [
    { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'ordered_on', type: 'date' as const },
    { id: 3, name: 'delivered_on', type: 'date' as const },
    { id: 4, name: 'picked_at', type: 'datetime' as const },
    { id: 5, name: 'dropped_at', type: 'datetime' as const },
    {
      id: 6,
      name: 'lead_days',
      type: 'formula' as const,
      formula: 'days_between(delivered_on, ordered_on)',
      resultType: 'integer',
    },
    {
      id: 7,
      name: 'transit_days',
      type: 'formula' as const,
      formula: 'days_between(dropped_at, picked_at)',
      resultType: 'integer',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A due day shifted by a number of days, from a day and from an instant. */
const reminderTable = {
  id: 9,
  name: 'reminders',
  fields: [
    { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'due_on', type: 'date' as const },
    { id: 3, name: 'sent_at', type: 'datetime' as const },
    { id: 4, name: 'offset_days', type: 'integer' as const },
    {
      id: 5,
      name: 'remind_on',
      type: 'formula' as const,
      formula: 'add_days(due_on, offset_days)',
      resultType: 'date',
    },
    {
      id: 6,
      name: 'follow_up_on',
      type: 'formula' as const,
      formula: 'add_days(sent_at, offset_days)',
      resultType: 'date',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** One integer formula per date part, over a day and over an instant. */
const datePartTable = {
  id: 10,
  name: 'bookings',
  fields: [
    { id: 1, name: 'guest', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'stay_on', type: 'date' as const },
    { id: 3, name: 'booked_at', type: 'datetime' as const },
    ...(
      [
        ['stay_year', "date_part_utc('year', stay_on)"],
        ['stay_month', "date_part_utc('month', stay_on)"],
        ['stay_day', "date_part_utc('day', stay_on)"],
        ['stay_weekday', "date_part_utc('dow', stay_on)"],
        ['stay_week', "date_part_utc('week', stay_on)"],
        ['stay_week_year', "date_part_utc('isoyear', stay_on)"],
        ['booked_month', "date_part_utc('month', booked_at)"],
        ['booked_day', "date_part_utc('day', booked_at)"],
        ['booked_hour', "date_part_utc('hour', booked_at)"],
        ['booked_minute', "date_part_utc('minute', booked_at)"],
        ['booked_second', "date_part_utc('second', booked_at)"],
        ['booked_weekday', "date_part_utc('dow', booked_at)"],
      ] as const
    ).map(([name, formula], index) => ({
      id: 4 + index,
      name,
      type: 'formula' as const,
      formula,
      resultType: 'integer',
    })),
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * The spreadsheet spellings of the date parts — any case, one nested over
 * `add_days` — over a day and over an instant.
 */
const spreadsheetDatePartTable = {
  id: 13,
  name: 'bookings',
  fields: [
    { id: 1, name: 'guest', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'stay_on', type: 'date' as const },
    { id: 3, name: 'booked_at', type: 'datetime' as const },
    ...(
      [
        ['stay_year', 'YEAR(stay_on)'],
        ['stay_month', 'Month(stay_on)'],
        ['stay_day', 'day(stay_on)'],
        ['next_day_year', 'YEAR(add_days(stay_on, 1))'],
        ['booked_day', 'DAY(booked_at)'],
        ['booked_hour', 'HOUR(booked_at)'],
        ['booked_minute', 'MINUTE(booked_at)'],
        ['booked_second', 'SECOND(booked_at)'],
      ] as const
    ).map(([name, formula], index) => ({
      id: 4 + index,
      name,
      type: 'formula' as const,
      formula,
      resultType: 'integer',
    })),
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A shipping app with one formula field, for the refused date functions. */
const shipments = (name: string, formula: string, resultType: string) => ({
  name: 'shipping-app',
  tables: [
    {
      id: 14,
      name: 'shipments',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'ordered_on', type: 'date' as const },
        { id: 3, name: 'delivered_on', type: 'date' as const },
        { id: 4, name, type: 'formula' as const, formula, resultType },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/** A number formula's value as a number, `null` kept as `null`. */
const integerOf = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value)

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-DATE-TIME: Formula Date/Time Functions', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-058: should compare date with CURRENT_DATE',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field comparing date with CURRENT_DATE
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 59,
            name: 'timestamps',
            fields: [
              { id: 1, name: 'created', type: 'date', required: true },
              {
                id: 2,
                name: 'is_today',
                type: 'formula',
                formula: 'created = CURRENT_DATE',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting today's date
      await executeQuery('INSERT INTO timestamps (created) VALUES (CURRENT_DATE)')
      // THEN: formula correctly identifies today's date
      expect((await executeQuery('SELECT is_today FROM timestamps WHERE id = 1')).is_today).toBe(
        true
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-059: should add interval to date',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field adding 7 days interval to date
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 60,
            name: 'dates',
            fields: [
              { id: 1, name: 'start_date', type: 'date', required: true },
              {
                id: 2,
                name: 'plus_week',
                type: 'formula',
                formula: "start_date + INTERVAL '7 days'",
                resultType: 'date',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a start date
      await executeQuery("INSERT INTO dates (start_date) VALUES ('2024-01-01')")
      // THEN: formula correctly adds 7 days to the date
      const result = await executeQuery(
        'SELECT plus_week::date as plus_week FROM dates WHERE id = 1'
      )
      expect(result.plus_week.toLocaleDateString('en-CA')).toBe('2024-01-08')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-060: should compute date difference',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field computing difference between two dates
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 61,
            name: 'date_diffs',
            fields: [
              { id: 1, name: 'start_date', type: 'date', required: true },
              { id: 2, name: 'end_date', type: 'date', required: true },
              {
                id: 3,
                name: 'days_between',
                type: 'formula',
                formula: 'end_date - start_date',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting start and end dates
      await executeQuery(
        "INSERT INTO date_diffs (start_date, end_date) VALUES ('2024-01-01', '2024-01-15')"
      )
      // THEN: formula correctly calculates days between dates
      expect(
        (await executeQuery('SELECT days_between FROM date_diffs WHERE id = 1')).days_between
      ).toBe(14)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-061: should format date with TO_CHAR',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field formatting date using TO_CHAR function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 62,
            name: 'formatted_dates',
            fields: [
              { id: 1, name: 'date_value', type: 'date', required: true },
              {
                id: 2,
                name: 'formatted',
                type: 'formula',
                formula: "TO_CHAR(date_value, 'YYYY-MM-DD')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a date value
      await executeQuery("INSERT INTO formatted_dates (date_value) VALUES ('2024-03-15')")
      // THEN: formula formats date as text in YYYY-MM-DD format
      expect(
        (await executeQuery('SELECT formatted FROM formatted_dates WHERE id = 1')).formatted
      ).toBe('2024-03-15')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-062: should parse date from text',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field parsing text to date using TO_DATE function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 63,
            name: 'parsed_dates',
            fields: [
              { id: 1, name: 'date_text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'parsed',
                type: 'formula',
                formula: "TO_DATE(date_text, 'YYYY-MM-DD')",
                resultType: 'date',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a date as text
      await executeQuery("INSERT INTO parsed_dates (date_text) VALUES ('2024-03-15')")
      // THEN: formula correctly parses text to date value
      expect(
        (await executeQuery('SELECT parsed::text FROM parsed_dates WHERE id = 1')).parsed
      ).toBe('2024-03-15')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-063: should extract year from date',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting year from date using EXTRACT function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 64,
            name: 'date_parts',
            fields: [
              { id: 1, name: 'date_value', type: 'date', required: true },
              {
                id: 2,
                name: 'year',
                type: 'formula',
                formula: 'EXTRACT(YEAR FROM date_value)::INTEGER',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a date value
      await executeQuery("INSERT INTO date_parts (date_value) VALUES ('2024-06-15')")
      // THEN: formula extracts the year component
      expect((await executeQuery('SELECT year FROM date_parts WHERE id = 1')).year).toBe(2024)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-064: should extract month from date',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting month from date using EXTRACT function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 65,
            name: 'date_parts',
            fields: [
              { id: 1, name: 'date_value', type: 'date', required: true },
              {
                id: 2,
                name: 'month',
                type: 'formula',
                formula: 'EXTRACT(MONTH FROM date_value)::INTEGER',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a date value
      await executeQuery("INSERT INTO date_parts (date_value) VALUES ('2024-06-15')")
      // THEN: formula extracts the month component
      expect((await executeQuery('SELECT month FROM date_parts WHERE id = 1')).month).toBe(6)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-065: should extract day from date',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting day from date using EXTRACT function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 66,
            name: 'date_parts',
            fields: [
              { id: 1, name: 'date_value', type: 'date', required: true },
              {
                id: 2,
                name: 'day',
                type: 'formula',
                formula: 'EXTRACT(DAY FROM date_value)::INTEGER',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a date value
      await executeQuery("INSERT INTO date_parts (date_value) VALUES ('2024-06-15')")
      // THEN: formula extracts the day component
      expect((await executeQuery('SELECT day FROM date_parts WHERE id = 1')).day).toBe(15)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-066: should extract hour from timestamp',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting hour from timestamp using EXTRACT function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 67,
            name: 'time_parts',
            fields: [
              { id: 1, name: 'timestamp_value', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'hour',
                type: 'formula',
                formula: 'EXTRACT(HOUR FROM timestamp_value::TIMESTAMP)::INTEGER',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a timestamp value
      await executeQuery("INSERT INTO time_parts (timestamp_value) VALUES ('2024-06-15 14:30:00')")
      // THEN: formula extracts the hour component
      expect((await executeQuery('SELECT hour FROM time_parts WHERE id = 1')).hour).toBe(14)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-067: should extract minute from timestamp',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting minute from timestamp using EXTRACT function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 68,
            name: 'time_parts',
            fields: [
              { id: 1, name: 'timestamp_value', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'minute',
                type: 'formula',
                formula: 'EXTRACT(MINUTE FROM timestamp_value::TIMESTAMP)::INTEGER',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a timestamp value
      await executeQuery("INSERT INTO time_parts (timestamp_value) VALUES ('2024-06-15 14:30:45')")
      // THEN: formula extracts the minute component
      expect((await executeQuery('SELECT minute FROM time_parts WHERE id = 1')).minute).toBe(30)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-068: should extract second from timestamp',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting second from timestamp using EXTRACT function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 69,
            name: 'time_parts',
            fields: [
              { id: 1, name: 'timestamp_value', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'second',
                type: 'formula',
                formula: 'EXTRACT(SECOND FROM timestamp_value::TIMESTAMP)::INTEGER',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a timestamp value
      await executeQuery("INSERT INTO time_parts (timestamp_value) VALUES ('2024-06-15 14:30:45')")
      // THEN: formula extracts the second component
      expect((await executeQuery('SELECT second FROM time_parts WHERE id = 1')).second).toBe(45)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-069: should get day of week',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting day of week using EXTRACT(DOW) function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 70,
            name: 'weekdays',
            fields: [
              { id: 1, name: 'date_value', type: 'date', required: true },
              {
                id: 2,
                name: 'weekday',
                type: 'formula',
                formula: 'EXTRACT(DOW FROM date_value)::INTEGER',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a date value
      await executeQuery("INSERT INTO weekdays (date_value) VALUES ('2024-01-01')")
      // THEN: formula returns the day of week (0=Sunday, 1=Monday, etc.)
      expect((await executeQuery('SELECT weekday FROM weekdays WHERE id = 1')).weekday).toBe(1)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-070: should get week number',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field extracting week number using EXTRACT(WEEK) function
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 71,
            name: 'weeks',
            fields: [
              { id: 1, name: 'date_value', type: 'date', required: true },
              {
                id: 2,
                name: 'week_num',
                type: 'formula',
                formula: 'EXTRACT(WEEK FROM date_value)::INTEGER',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a date value
      await executeQuery("INSERT INTO weeks (date_value) VALUES ('2024-01-15')")
      // THEN: formula returns the week number of the year
      expect((await executeQuery('SELECT week_num FROM weeks WHERE id = 1')).week_num).toBe(3)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-071: should check if date is weekday',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field checking if date is a weekday (not Saturday or Sunday)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 72,
            name: 'workdays',
            fields: [
              { id: 1, name: 'date_value', type: 'date', required: true },
              {
                id: 2,
                name: 'is_weekday',
                type: 'formula',
                formula: 'EXTRACT(DOW FROM date_value) NOT IN (0, 6)',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting weekday and weekend dates
      await executeQuery("INSERT INTO workdays (date_value) VALUES ('2024-01-15'), ('2024-01-13')")
      // THEN: formula correctly identifies weekdays vs weekends
      expect((await executeQuery('SELECT is_weekday FROM workdays WHERE id = 1')).is_weekday).toBe(
        true
      )
      expect((await executeQuery('SELECT is_weekday FROM workdays WHERE id = 2')).is_weekday).toBe(
        false
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-072: should count calendar days between dates',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field calculating calendar days between two dates
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 73,
            name: 'workday_counts',
            fields: [
              { id: 1, name: 'start_date', type: 'date', required: true },
              { id: 2, name: 'end_date', type: 'date', required: true },
              {
                id: 3,
                name: 'calendar_days',
                type: 'formula',
                formula: 'end_date - start_date',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting start and end dates
      await executeQuery(
        "INSERT INTO workday_counts (start_date, end_date) VALUES ('2024-01-08', '2024-01-12')"
      )
      // THEN: formula calculates the number of calendar days between dates
      expect(
        (await executeQuery('SELECT calendar_days FROM workday_counts WHERE id = 1')).calendar_days
      ).toBe(4)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-073: should compare dates at same precision',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field comparing dates truncated to month precision
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 74,
            name: 'date_comparisons',
            fields: [
              { id: 1, name: 'date1', type: 'date', required: true },
              { id: 2, name: 'date2', type: 'date', required: true },
              {
                id: 3,
                name: 'same_month',
                type: 'formula',
                formula: "DATE_TRUNC('month', date1) = DATE_TRUNC('month', date2)",
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting dates from same and different months
      await executeQuery(
        "INSERT INTO date_comparisons (date1, date2) VALUES ('2024-01-15', '2024-01-20'), ('2024-01-15', '2024-02-15')"
      )
      // THEN: formula correctly identifies dates in same month
      expect(
        (await executeQuery('SELECT same_month FROM date_comparisons WHERE id = 1')).same_month
      ).toBe(true)
      expect(
        (await executeQuery('SELECT same_month FROM date_comparisons WHERE id = 2')).same_month
      ).toBe(false)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-074: should check if date is after another',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field checking if date1 is after date2
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 75,
            name: 'date_order',
            fields: [
              { id: 1, name: 'date1', type: 'date', required: true },
              { id: 2, name: 'date2', type: 'date', required: true },
              {
                id: 3,
                name: 'is_after',
                type: 'formula',
                formula: 'date1 > date2',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting date pairs in different orders
      await executeQuery(
        "INSERT INTO date_order (date1, date2) VALUES ('2024-02-01', '2024-01-01'), ('2024-01-01', '2024-02-01')"
      )
      // THEN: formula correctly identifies when date1 is after date2
      expect((await executeQuery('SELECT is_after FROM date_order WHERE id = 1')).is_after).toBe(
        true
      )
      expect((await executeQuery('SELECT is_after FROM date_order WHERE id = 2')).is_after).toBe(
        false
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-075: should check if date is before another',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field checking if date1 is before date2
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 76,
            name: 'date_order',
            fields: [
              { id: 1, name: 'date1', type: 'date', required: true },
              { id: 2, name: 'date2', type: 'date', required: true },
              {
                id: 3,
                name: 'is_before',
                type: 'formula',
                formula: 'date1 < date2',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting date pairs in different orders
      await executeQuery(
        "INSERT INTO date_order (date1, date2) VALUES ('2024-01-01', '2024-02-01'), ('2024-02-01', '2024-01-01')"
      )
      // THEN: formula correctly identifies when date1 is before date2
      expect((await executeQuery('SELECT is_before FROM date_order WHERE id = 1')).is_before).toBe(
        true
      )
      expect((await executeQuery('SELECT is_before FROM date_order WHERE id = 2')).is_before).toBe(
        false
      )
    }
  )

  // Three date functions that answer the same on SQLite and PostgreSQL, in
  // UTC, whatever zone the database sessions run in. Each scenario boots
  // spawned, so this in-process worker never binds SQLite.
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-PORTABLE-DATES', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-203: days_between counts calendar days in UTC — across a leap day, a month end and midnight UTC, negative when the first day is earlier, blank when a day is blank',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: lead times between two days and between two instants, on a
        // database whose sessions run in Europe/Paris
        await bootWithDatabaseZone(
          { startServerWithSchema, executeQuery },
          { name: 'logistics-app', tables: [leadTimeTable] },
          dialect,
          'Europe/Paris'
        )

        // WHEN: shipments are recorded
        const shipments = [
          // 2024 is a leap year: 28 Feb → 1 Mar is two days
          { reference: 'SHP-2024', ordered_on: '2024-02-28', delivered_on: '2024-03-01' },
          // 2023 is not: one day
          { reference: 'SHP-2023', ordered_on: '2023-02-28', delivered_on: '2023-03-01' },
          // across the end of January
          { reference: 'SHP-JAN', ordered_on: '2026-01-30', delivered_on: '2026-02-02' },
          // delivered before the order was logged: negative
          { reference: 'SHP-BACK', ordered_on: '2026-05-10', delivered_on: '2026-05-07' },
          // never delivered: blank
          { reference: 'SHP-OPEN', ordered_on: '2026-05-10' },
          // picked at 23:30 UTC, dropped an hour later at 00:30 UTC the next
          // day: one calendar day, though less than 24 hours elapsed and both
          // instants fall on 1 April in Paris
          {
            reference: 'SHP-NIGHT',
            picked_at: '2026-03-31T23:30:00.000Z',
            dropped_at: '2026-04-01T00:30:00.000Z',
          },
        ]
        const ids = new Map<string, number>()
        for (const shipment of shipments) {
          ids.set(shipment.reference, await createRecord(request, 'shipments', shipment))
        }

        // THEN: each count is the same on both engines
        const leadDays = async (reference: string, field: 'lead_days' | 'transit_days') =>
          integerOf((await recordFields(request, 'shipments', ids.get(reference) ?? 0))[field])
        expect(await leadDays('SHP-2024', 'lead_days')).toBe(2)
        expect(await leadDays('SHP-2023', 'lead_days')).toBe(1)
        expect(await leadDays('SHP-JAN', 'lead_days')).toBe(3)
        expect(await leadDays('SHP-BACK', 'lead_days')).toBe(-3)
        expect(await leadDays('SHP-OPEN', 'lead_days')).toBeNull()
        expect(await leadDays('SHP-NIGHT', 'transit_days')).toBe(1)
        expect(await leadDays('SHP-NIGHT', 'lead_days')).toBeNull()
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-204: add_days shifts a UTC calendar day — across a leap day, a month end and midnight UTC, backwards for a negative count, blank when the day or the count is blank',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: reminders a number of days after a due day, and after an
        // instant, on a database whose sessions run in Europe/Paris
        await bootWithDatabaseZone(
          { startServerWithSchema, executeQuery },
          { name: 'reminders-app', tables: [reminderTable] },
          dialect,
          'Europe/Paris'
        )

        // WHEN: reminders are recorded
        const reminders = [
          { subject: 'Leap', due_on: '2024-02-28', offset_days: 1 },
          { subject: 'Common year', due_on: '2023-02-28', offset_days: 1 },
          { subject: 'Month end', due_on: '2026-01-31', offset_days: 1 },
          { subject: 'Backwards', due_on: '2026-03-01', offset_days: -1 },
          { subject: 'Undated', offset_days: 3 },
          { subject: 'No offset', due_on: '2026-06-15' },
          // sent at 23:30 UTC on 31 March, already 1 April in Paris
          { subject: 'Late send', sent_at: '2026-03-31T23:30:00.000Z', offset_days: 1 },
        ]
        const ids = new Map<string, number>()
        for (const reminder of reminders) {
          ids.set(reminder.subject, await createRecord(request, 'reminders', reminder))
        }

        // THEN: each shifted day is the same on both engines
        const day = async (subject: string, field: 'remind_on' | 'follow_up_on') => {
          const row = await executeQuery(
            `SELECT ${field} AS shifted FROM reminders WHERE id = ${ids.get(subject) ?? 0}`
          )
          const value = row.rows[0].shifted
          return value === null ? null : asCalendarDay(value)
        }
        expect(await day('Leap', 'remind_on')).toBe('2024-02-29')
        expect(await day('Common year', 'remind_on')).toBe('2023-03-01')
        expect(await day('Month end', 'remind_on')).toBe('2026-02-01')
        expect(await day('Backwards', 'remind_on')).toBe('2026-02-28')
        expect(await day('Undated', 'remind_on')).toBeNull()
        expect(await day('No offset', 'remind_on')).toBeNull()
        expect(await day('Late send', 'follow_up_on')).toBe('2026-04-01')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-205: date_part_utc reads each part in UTC, the weekday from 0 for Sunday and the ISO 8601 week with its year, blank when the date is blank',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: one formula per part, on a database whose sessions run in Europe/Paris
        await bootWithDatabaseZone(
          { startServerWithSchema, executeQuery },
          { name: 'guesthouse-app', tables: [datePartTable] },
          dialect,
          'Europe/Paris'
        )

        // WHEN: bookings are recorded
        const bookings = [
          // a Friday that ISO 8601 counts in week 53 of 2020 (`%W` would say week 0)
          { guest: 'New Year', stay_on: '2021-01-01' },
          // a Monday that ISO 8601 counts in week 1 of 2025 (`%W` would say week 53)
          { guest: 'Year end', stay_on: '2024-12-30' },
          // a leap day, a Thursday
          { guest: 'Leap', stay_on: '2024-02-29' },
          // 23:30:15 UTC on Tuesday 31 March — Wednesday 1 April, 01:30, in Paris
          { guest: 'Night owl', booked_at: '2026-03-31T23:30:15.000Z' },
          { guest: 'Undated' },
        ]
        const ids = new Map<string, number>()
        for (const booking of bookings) {
          ids.set(booking.guest, await createRecord(request, 'bookings', booking))
        }
        const parts = async (guest: string, names: readonly string[]) => {
          const fields = await recordFields(request, 'bookings', ids.get(guest) ?? 0)
          return Object.fromEntries(names.map((name) => [name, integerOf(fields[name])]))
        }
        const stayParts = [
          'stay_year',
          'stay_month',
          'stay_day',
          'stay_weekday',
          'stay_week',
          'stay_week_year',
        ] as const

        // THEN: every part is the same on both engines
        expect(await parts('New Year', stayParts)).toEqual({
          stay_year: 2021,
          stay_month: 1,
          stay_day: 1,
          stay_weekday: 5,
          stay_week: 53,
          stay_week_year: 2020,
        })
        expect(await parts('Year end', stayParts)).toEqual({
          stay_year: 2024,
          stay_month: 12,
          stay_day: 30,
          stay_weekday: 1,
          stay_week: 1,
          stay_week_year: 2025,
        })
        expect(await parts('Leap', stayParts)).toEqual({
          stay_year: 2024,
          stay_month: 2,
          stay_day: 29,
          stay_weekday: 4,
          stay_week: 9,
          stay_week_year: 2024,
        })
        expect(
          await parts('Night owl', [
            'booked_month',
            'booked_day',
            'booked_hour',
            'booked_minute',
            'booked_second',
            'booked_weekday',
          ])
        ).toEqual({
          booked_month: 3,
          booked_day: 31,
          booked_hour: 23,
          booked_minute: 30,
          booked_second: 15,
          booked_weekday: 2,
        })
        expect(await parts('Undated', ['stay_year', 'stay_week', 'booked_hour'])).toEqual({
          stay_year: null,
          stay_week: null,
          booked_hour: null,
        })
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-206: a date_part_utc part outside the documented list refuses the boot and names the part, on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: a formula asking for a part the function does not offer
        const app = {
          name: 'guesthouse-app',
          tables: [
            {
              id: 10,
              name: 'bookings',
              fields: [
                { id: 1, name: 'guest', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'stay_on', type: 'date' as const },
                {
                  id: 3,
                  name: 'stay_fortnight',
                  type: 'formula' as const,
                  formula: "date_part_utc('fortnight', stay_on)",
                  resultType: 'integer',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
          ],
        }

        // WHEN: the app boots
        // THEN: the boot is refused, and the refusal names the part it does not
        // know and the parts the function offers. The formula text alone already
        // carries the word, so the list is what proves the reason.
        const refusal = startServerWithSchema(app, { databaseEngine: dialect, mode: 'spawn' })
        await expect(refusal).rejects.toThrow(/fortnight/)
        await expect(refusal).rejects.toThrow(/isoyear/)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-211: YEAR, MONTH, DAY, HOUR, MINUTE and SECOND read each part of a date in UTC on both engines, nested calls included, blank when the date is blank',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: spreadsheet-style date-part formulas, spelled in any case, on a
        // database whose sessions run in Europe/Paris. Neither engine has these functions by that
        // name.
        await bootWithDatabaseZone(
          { startServerWithSchema, executeQuery },
          { name: 'guesthouse-app', tables: [spreadsheetDatePartTable] },
          dialect,
          'Europe/Paris'
        )

        // WHEN: bookings are recorded
        const bookings = [
          // the last day of a year: the next day falls in the next year
          { guest: 'New Year Eve', stay_on: '2025-12-31' },
          // a leap day
          { guest: 'Leap', stay_on: '2024-02-29' },
          // 23:30:15 UTC on 31 March — 01:30:15 on 1 April in Paris
          { guest: 'Night owl', booked_at: '2026-03-31T23:30:15.000Z' },
          { guest: 'Undated' },
        ]
        const ids = new Map<string, number>()
        for (const booking of bookings) {
          ids.set(booking.guest, await createRecord(request, 'bookings', booking))
        }
        const parts = async (guest: string, names: readonly string[]) => {
          const fields = await recordFields(request, 'bookings', ids.get(guest) ?? 0)
          return Object.fromEntries(names.map((name) => [name, integerOf(fields[name])]))
        }
        const stayParts = ['stay_year', 'stay_month', 'stay_day', 'next_day_year'] as const
        const bookedParts = ['booked_day', 'booked_hour', 'booked_minute', 'booked_second'] as const

        // THEN: every part is the same on both engines, read in UTC
        expect(await parts('New Year Eve', stayParts)).toEqual({
          stay_year: 2025,
          stay_month: 12,
          stay_day: 31,
          next_day_year: 2026,
        })
        expect(await parts('Leap', stayParts)).toEqual({
          stay_year: 2024,
          stay_month: 2,
          stay_day: 29,
          next_day_year: 2024,
        })
        expect(await parts('Night owl', bookedParts)).toEqual({
          booked_day: 31,
          booked_hour: 23,
          booked_minute: 30,
          booked_second: 15,
        })
        expect(await parts('Undated', [...stayParts, ...bookedParts])).toEqual({
          stay_year: null,
          stay_month: null,
          stay_day: null,
          next_day_year: null,
          booked_day: null,
          booked_hour: null,
          booked_minute: null,
          booked_second: null,
        })
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-212: date_diff and date_sub refuse the boot on both engines, naming the function and the portable function to use instead',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: two shipping apps, one counting a lead time with date_diff and
        // one moving a day back with date_sub — functions neither engine has

        // WHEN: each app boots
        // THEN: each boot is refused, naming the function the author wrote and
        // the portable function that answers it. The formula text carries only
        // the first name, so the second is what proves the reason.
        const leadTime = startServerWithSchema(
          shipments('lead_days', 'date_diff(delivered_on, ordered_on)', 'integer'),
          { databaseEngine: dialect, mode: 'spawn' }
        )
        await expect(leadTime).rejects.toThrow(/date_diff/)
        await expect(leadTime).rejects.toThrow(/days_between/)

        const orderBy = startServerWithSchema(
          shipments('order_by', 'date_sub(delivered_on, 3)', 'date'),
          { databaseEngine: dialect, mode: 'spawn' }
        )
        await expect(orderBy).rejects.toThrow(/date_sub/)
        await expect(orderBy).rejects.toThrow(/add_days/)
      }
    )
  })

  // date_add exists on PostgreSQL 16 and later, with an interval, and keeps
  // that meaning there. SQLite has no date_add: the boot is refused rather than
  // a view that fails at the first write. Spawned, so this worker never binds SQLite.
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-213: date_add refuses the boot on SQLite, naming the function, the engine and add_days',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a reminder formula written with PostgreSQL's date_add
      const app = {
        name: 'reminder-app',
        tables: [
          {
            id: 15,
            name: 'reminders',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'sent_at', type: 'datetime' as const },
              {
                id: 3,
                name: 'follow_up_at',
                type: 'formula' as const,
                formula: "date_add(sent_at, INTERVAL '3 days')",
                resultType: 'datetime',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
        ],
      }

      // WHEN: the app boots on SQLite
      // THEN: the boot is refused, naming the engine and the portable function
      const refusal = startServerWithSchema(app, { databaseEngine: 'sqlite', mode: 'spawn' })
      await expect(refusal).rejects.toThrow(/date_add/)
      await expect(refusal).rejects.toThrow(/SQLite/)
      await expect(refusal).rejects.toThrow(/add_days/)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 18 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-DATETIME-REGRESSION: user can complete full formula-datetime workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // Setup: Start server with date/time formula fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 59,
            name: 'dates',
            fields: [
              { id: 1, name: 'date_val', type: 'date', required: true },
              {
                id: 2,
                name: 'is_past',
                type: 'formula',
                formula: 'date_val < CURRENT_DATE',
                resultType: 'boolean',
              },
              {
                id: 3,
                name: 'plus_30d',
                type: 'formula',
                formula: "date_val + INTERVAL '30 days'",
                resultType: 'date',
              },
              {
                id: 4,
                name: 'year_val',
                type: 'formula',
                formula: 'EXTRACT(YEAR FROM date_val)',
                resultType: 'integer',
              },
              {
                id: 5,
                name: 'month_val',
                type: 'formula',
                formula: 'EXTRACT(MONTH FROM date_val)',
                resultType: 'integer',
              },
              {
                id: 6,
                name: 'day_val',
                type: 'formula',
                formula: 'EXTRACT(DAY FROM date_val)',
                resultType: 'integer',
              },
              {
                id: 7,
                name: 'dow',
                type: 'formula',
                formula: 'EXTRACT(DOW FROM date_val)',
                resultType: 'integer',
              },
              {
                id: 8,
                name: 'week',
                type: 'formula',
                formula: 'EXTRACT(WEEK FROM date_val)',
                resultType: 'integer',
              },
              {
                id: 9,
                name: 'is_weekday',
                type: 'formula',
                formula: 'EXTRACT(DOW FROM date_val) BETWEEN 1 AND 5',
                resultType: 'boolean',
              },
              {
                id: 10,
                name: 'formatted',
                type: 'formula',
                formula: "TO_CHAR(date_val, 'YYYY/MM/DD')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 60,
            name: 'date_pairs',
            fields: [
              { id: 1, name: 'date1', type: 'date', required: true },
              { id: 2, name: 'date2', type: 'date', required: true },
              {
                id: 3,
                name: 'diff_days',
                type: 'formula',
                formula: 'date2 - date1',
                resultType: 'integer',
              },
              {
                id: 4,
                name: 'is_after',
                type: 'formula',
                formula: 'date1 > date2',
                resultType: 'boolean',
              },
              {
                id: 5,
                name: 'is_before',
                type: 'formula',
                formula: 'date1 < date2',
                resultType: 'boolean',
              },
              {
                id: 6,
                name: 'same_month',
                type: 'formula',
                formula: "DATE_TRUNC('month', date1) = DATE_TRUNC('month', date2)",
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 61,
            name: 'timestamps',
            fields: [
              { id: 1, name: 'ts', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'hour_val',
                type: 'formula',
                formula: 'EXTRACT(HOUR FROM ts::timestamp)',
                resultType: 'integer',
              },
              {
                id: 3,
                name: 'min_val',
                type: 'formula',
                formula: 'EXTRACT(MINUTE FROM ts::timestamp)',
                resultType: 'integer',
              },
              {
                id: 4,
                name: 'sec_val',
                type: 'formula',
                formula: 'EXTRACT(SECOND FROM ts::timestamp)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-058: Compare date with CURRENT_DATE', async () => {
        await executeQuery("INSERT INTO dates (date_val) VALUES ('2020-01-15')")
        expect((await executeQuery('SELECT is_past FROM dates WHERE id = 1')).is_past).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-059: Add interval to date', async () => {
        const result = await executeQuery('SELECT plus_30d::text FROM dates WHERE id = 1')
        expect(result.plus_30d).toContain('2020-02-14')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-060: Compute date difference', async () => {
        await executeQuery(
          "INSERT INTO date_pairs (date1, date2) VALUES ('2024-01-01', '2024-02-01')"
        )
        expect(
          (await executeQuery('SELECT diff_days FROM date_pairs WHERE id = 1')).diff_days
        ).toBe(31)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-061: Format date with TO_CHAR', async () => {
        expect((await executeQuery('SELECT formatted FROM dates WHERE id = 1')).formatted).toBe(
          '2020/01/15'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-062: Parse date from text', async () => {
        const result = await executeQuery('SELECT date_val::text FROM dates WHERE id = 1')
        expect(result.date_val).toBe('2020-01-15')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-063: Extract year from date', async () => {
        expect(
          Number((await executeQuery('SELECT year_val FROM dates WHERE id = 1')).year_val)
        ).toBe(2020)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-064: Extract month from date', async () => {
        expect(
          Number((await executeQuery('SELECT month_val FROM dates WHERE id = 1')).month_val)
        ).toBe(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-065: Extract day from date', async () => {
        expect(Number((await executeQuery('SELECT day_val FROM dates WHERE id = 1')).day_val)).toBe(
          15
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-066: Extract hour from timestamp', async () => {
        await executeQuery("INSERT INTO timestamps (ts) VALUES ('2024-06-15 14:30:45')")
        expect(
          Number((await executeQuery('SELECT hour_val FROM timestamps WHERE id = 1')).hour_val)
        ).toBe(14)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-067: Extract minute from timestamp', async () => {
        expect(
          Number((await executeQuery('SELECT min_val FROM timestamps WHERE id = 1')).min_val)
        ).toBe(30)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-068: Extract second from timestamp', async () => {
        expect(
          Number((await executeQuery('SELECT sec_val FROM timestamps WHERE id = 1')).sec_val)
        ).toBe(45)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-069: Get day of week', async () => {
        const result = await executeQuery('SELECT dow FROM dates WHERE id = 1')
        expect(Number(result.dow)).toBeGreaterThanOrEqual(0)
        expect(Number(result.dow)).toBeLessThanOrEqual(6)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-070: Get week number', async () => {
        const result = await executeQuery('SELECT week FROM dates WHERE id = 1')
        expect(Number(result.week)).toBeGreaterThanOrEqual(1)
        expect(Number(result.week)).toBeLessThanOrEqual(53)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-071: Check if date is weekday', async () => {
        const result = await executeQuery('SELECT is_weekday FROM dates WHERE id = 1')
        expect(typeof result.is_weekday).toBe('boolean')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-072: Count calendar days between dates', async () => {
        expect(
          (await executeQuery('SELECT diff_days FROM date_pairs WHERE id = 1')).diff_days
        ).toBe(31)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-073: Compare dates at same precision', async () => {
        await executeQuery(
          "INSERT INTO date_pairs (date1, date2) VALUES ('2024-01-15', '2024-01-20')"
        )
        expect(
          (await executeQuery('SELECT same_month FROM date_pairs WHERE id = 2')).same_month
        ).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-074: Check if date is after another', async () => {
        expect((await executeQuery('SELECT is_after FROM date_pairs WHERE id = 1')).is_after).toBe(
          false
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-075: Check if date is before another', async () => {
        expect(
          (await executeQuery('SELECT is_before FROM date_pairs WHERE id = 1')).is_before
        ).toBe(true)
      })

      // ── Story: APP-TABLES-FIELD-TYPES-FORMULA-PORTABLE-DATES ──
      {
        const portableApp = {
          name: 'portable-dates-regression',
          tables: [leadTimeTable, reminderTable, datePartTable],
        }

        await test.step('APP-TABLES-FIELD-TYPES-FORMULA-PORTABLE-DATES: the portable date functions answer in UTC — Boot them spawned, on a database whose sessions run in Europe/Paris', async () => {
          await startServerWithSchema(portableApp, {
            databaseEngine: 'postgres',
            mode: 'spawn',
            freshDatabase: true,
          })
          await executeQuery(
            "DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'Europe/Paris'); END $$"
          )
          await startServerWithSchema(portableApp, {
            databaseEngine: 'postgres',
            mode: 'spawn',
            stopPreviousFirst: true,
          })
        })

        await test.step('APP-TABLES-FIELD-TYPES-FORMULA-203: days_between counts UTC calendar days', async () => {
          const leap = await createRecord(request, 'shipments', {
            reference: 'SHP-2024',
            ordered_on: '2024-02-28',
            delivered_on: '2024-03-01',
          })
          const night = await createRecord(request, 'shipments', {
            reference: 'SHP-NIGHT',
            picked_at: '2026-03-31T23:30:00.000Z',
            dropped_at: '2026-04-01T00:30:00.000Z',
          })
          expect(integerOf((await recordFields(request, 'shipments', leap)).lead_days)).toBe(2)
          const nightFields = await recordFields(request, 'shipments', night)
          expect(integerOf(nightFields.transit_days)).toBe(1)
          expect(integerOf(nightFields.lead_days)).toBeNull()
        })

        await test.step('APP-TABLES-FIELD-TYPES-FORMULA-204: add_days shifts a UTC calendar day', async () => {
          const leap = await createRecord(request, 'reminders', {
            subject: 'Leap',
            due_on: '2024-02-28',
            offset_days: 1,
          })
          const late = await createRecord(request, 'reminders', {
            subject: 'Late send',
            sent_at: '2026-03-31T23:30:00.000Z',
            offset_days: 1,
          })
          const rows = await executeQuery(
            `SELECT id, remind_on, follow_up_on FROM reminders WHERE id IN (${leap}, ${late}) ORDER BY id`
          )
          expect(asCalendarDay(rows.rows[0].remind_on)).toBe('2024-02-29')
          expect(asCalendarDay(rows.rows[1].follow_up_on)).toBe('2026-04-01')
        })

        await test.step('APP-TABLES-FIELD-TYPES-FORMULA-205: date_part_utc reads the ISO week, its year and the weekday', async () => {
          const newYear = await createRecord(request, 'bookings', {
            guest: 'New Year',
            stay_on: '2021-01-01',
          })
          const night = await createRecord(request, 'bookings', {
            guest: 'Night owl',
            booked_at: '2026-03-31T23:30:15.000Z',
          })
          const stay = await recordFields(request, 'bookings', newYear)
          expect(integerOf(stay.stay_week)).toBe(53)
          expect(integerOf(stay.stay_week_year)).toBe(2020)
          expect(integerOf(stay.stay_weekday)).toBe(5)
          const booked = await recordFields(request, 'bookings', night)
          expect(integerOf(booked.booked_day)).toBe(31)
          expect(integerOf(booked.booked_hour)).toBe(23)
          expect(integerOf(booked.booked_weekday)).toBe(2)
        })

        await test.step('APP-TABLES-FIELD-TYPES-FORMULA-206: an unknown date_part_utc part refuses the boot, naming it and the offered parts', async () => {
          const refusal = startServerWithSchema(
            {
              name: 'guesthouse-app',
              tables: [
                {
                  id: 10,
                  name: 'bookings',
                  fields: [
                    { id: 1, name: 'guest', type: 'single-line-text', required: true },
                    { id: 2, name: 'stay_on', type: 'date' },
                    {
                      id: 3,
                      name: 'stay_fortnight',
                      type: 'formula',
                      formula: "date_part_utc('fortnight', stay_on)",
                      resultType: 'integer',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { databaseEngine: 'postgres', mode: 'spawn', freshDatabase: true }
          )
          await expect(refusal).rejects.toThrow(/fortnight/)
          await expect(refusal).rejects.toThrow(/isoyear/)
        })

        await test.step('APP-TABLES-FIELD-TYPES-FORMULA-211: YEAR..SECOND read each part of a date in UTC', async () => {
          const guesthouse = { name: 'guesthouse-app', tables: [spreadsheetDatePartTable] }
          await startServerWithSchema(guesthouse, {
            databaseEngine: 'postgres',
            mode: 'spawn',
            freshDatabase: true,
          })
          await executeQuery(
            "DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'Europe/Paris'); END $$"
          )
          await startServerWithSchema(guesthouse, {
            databaseEngine: 'postgres',
            mode: 'spawn',
            stopPreviousFirst: true,
          })
          const eve = await createRecord(request, 'bookings', {
            guest: 'New Year Eve',
            stay_on: '2025-12-31',
          })
          const night = await createRecord(request, 'bookings', {
            guest: 'Night owl',
            booked_at: '2026-03-31T23:30:15.000Z',
          })
          const undated = await createRecord(request, 'bookings', { guest: 'Undated' })
          const stay = await recordFields(request, 'bookings', eve)
          expect(
            ['stay_year', 'stay_month', 'stay_day', 'next_day_year'].map((n) => integerOf(stay[n]))
          ).toEqual([2025, 12, 31, 2026])
          const booked = await recordFields(request, 'bookings', night)
          expect(
            ['booked_day', 'booked_hour', 'booked_minute', 'booked_second'].map((n) =>
              integerOf(booked[n])
            )
          ).toEqual([31, 23, 30, 15])
          expect(integerOf((await recordFields(request, 'bookings', undated)).stay_year)).toBeNull()
        })

        await test.step('APP-TABLES-FIELD-TYPES-FORMULA-212: date_diff and date_sub refuse the boot, naming the portable function', async () => {
          const leadTime = startServerWithSchema(
            shipments('lead_days', 'date_diff(delivered_on, ordered_on)', 'integer'),
            { databaseEngine: 'postgres', mode: 'spawn', freshDatabase: true }
          )
          await expect(leadTime).rejects.toThrow(/date_diff/)
          await expect(leadTime).rejects.toThrow(/days_between/)
          const orderBy = startServerWithSchema(
            shipments('order_by', 'date_sub(delivered_on, 3)', 'date'),
            { databaseEngine: 'postgres', mode: 'spawn', freshDatabase: true }
          )
          await expect(orderBy).rejects.toThrow(/date_sub/)
          await expect(orderBy).rejects.toThrow(/add_days/)
        })
      }

      // A different engine is a reboot: SQLite, spawned, so this worker keeps PostgreSQL.
      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-213: date_add refuses the boot on SQLite, naming add_days', async () => {
        const refusal = startServerWithSchema(
          {
            name: 'reminder-app',
            tables: [
              {
                id: 15,
                name: 'reminders',
                fields: [
                  { id: 1, name: 'subject', type: 'single-line-text', required: true },
                  { id: 2, name: 'sent_at', type: 'datetime' },
                  {
                    id: 3,
                    name: 'follow_up_at',
                    type: 'formula',
                    formula: "date_add(sent_at, INTERVAL '3 days')",
                    resultType: 'datetime',
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: 'sqlite', mode: 'spawn' }
        )
        await expect(refusal).rejects.toThrow(/date_add/)
        await expect(refusal).rejects.toThrow(/SQLite/)
        await expect(refusal).rejects.toThrow(/add_days/)
      })
    }
  )
})
