/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * The two engines a test runs on in turn: one test id, one fresh database per
 * engine. The file loops rather than using `eachDialect`.
 */
const BOTH_ENGINES = ['sqlite', 'postgres'] as const

/**
 * E2E Tests for Time Field
 *
 * Source: src/domain/models/app/table/field-types/time-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/** A shop directory whose opening times are typed in by hand, in whichever form. */
const shopsApp = {
  name: 'shop-directory',
  tables: [
    {
      id: 1,
      name: 'shops',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'opens_at', type: 'time' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** Each opening time as typed, and as it must read back. */
const SHOPS = [
  { name: 'Bakery', typed: '8:05', reads: '08:05:00' },
  { name: 'Florist', typed: '09:30', reads: '09:30:00' },
  { name: 'Wine bar', typed: '17:45:15', reads: '17:45:15' },
] as const

test.describe('US-TABLES-FIELD-TYPES-DATETIME-TIME: Time Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-TIME-001: should create PostgreSQL TIME column when table configuration has time field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'schedules',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'start_time', type: 'time' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='schedules' AND column_name='start_time'"
      )
      // THEN: assertion
      expect(columnInfo.data_type).toMatch(/time/)
      // THEN: assertion
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        "INSERT INTO schedules (start_time) VALUES ('14:30:00') RETURNING start_time"
      )
      // THEN: assertion
      expect(validInsert.start_time).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-TIME-002: should store time values without date component',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'appointments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'appointment_time', type: 'time' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      await executeQuery([
        "INSERT INTO appointments (appointment_time) VALUES ('09:00:00'), ('17:30:00')",
      ])

      // WHEN: querying the database
      const results = await executeQuery(
        'SELECT appointment_time FROM appointments ORDER BY appointment_time'
      )
      // THEN: assertion
      expect(results.rows).toHaveLength(2)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-TIME-003: should reject NULL value when time field is required',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'shifts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'shift_start', type: 'time', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='shifts' AND column_name='shift_start'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // THEN: assertion
      await expect(executeQuery('INSERT INTO shifts (shift_start) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-TIME-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'config',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'default_time', type: 'time', default: '12:00:00' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const defaultInsert = await executeQuery(
        'INSERT INTO config (id) VALUES (DEFAULT) RETURNING default_time'
      )
      // THEN: assertion
      expect(defaultInsert.default_time).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-TIME-005: should index a time field a view sorts on, for fast queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: events read by a "By time of day" view listing them by their time, earliest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'events',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'event_time',
                type: 'time',
                required: true,
              },
            ],
            views: [
              {
                id: 'by_time',
                name: 'By time of day',
                sorts: [{ field: 'event_time', direction: 'asc' }],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_events_event_time'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_events_event_time')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 5 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-TIME-REGRESSION: user can complete full time-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      request,
    }) => {
      test.setTimeout(90_000)

      // Setup: Start server with time fields demonstrating all configurations
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'data',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'start_time', type: 'time' },
              { id: 3, name: 'shift_start', type: 'time', required: true },
              { id: 4, name: 'default_time', type: 'time', default: '12:00:00' },
              { id: 5, name: 'event_time', type: 'time' },
            ],
            views: [
              {
                id: 'by_time',
                name: 'By time of day',
                sorts: [{ field: 'event_time', direction: 'asc' }],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-TIME-001: Creates PostgreSQL TIME column', async () => {
        // WHEN: querying column info for time field
        const columnInfo = await executeQuery(
          "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='start_time'"
        )
        // THEN: TIME column is created
        expect(columnInfo.data_type).toMatch(/time/)
        expect(columnInfo.is_nullable).toBe('YES')

        // WHEN: inserting time value
        const validInsert = await executeQuery(
          "INSERT INTO data (start_time, shift_start) VALUES ('14:30:00', '09:00:00') RETURNING start_time"
        )
        // THEN: value is stored correctly
        expect(validInsert.start_time).toBeTruthy()
      })

      await test.step('APP-TABLES-FIELD-TYPES-TIME-002: Stores time values without date component', async () => {
        // WHEN: inserting multiple time values
        await executeQuery([
          "INSERT INTO data (start_time, shift_start) VALUES ('09:00:00', '08:00:00'), ('17:30:00', '16:00:00')",
        ])

        // WHEN: querying stored time values
        const results = await executeQuery(
          'SELECT start_time FROM data WHERE start_time IS NOT NULL ORDER BY start_time'
        )
        // THEN: time values are stored correctly
        expect(results.rows.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-TABLES-FIELD-TYPES-TIME-003: Rejects NULL when required', async () => {
        // WHEN: querying NOT NULL constraint
        const notNullCheck = await executeQuery(
          "SELECT is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='shift_start'"
        )
        // THEN: column has NOT NULL constraint
        expect(notNullCheck.is_nullable).toBe('NO')

        // WHEN: attempting to insert NULL for required time
        // THEN: NOT NULL constraint rejects insertion
        await expect(executeQuery('INSERT INTO data (shift_start) VALUES (NULL)')).rejects.toThrow(
          /violates not-null constraint/
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-TIME-004: Applies DEFAULT value', async () => {
        // WHEN: inserting row without providing default_time value
        const defaultInsert = await executeQuery(
          "INSERT INTO data (shift_start) VALUES ('10:00:00') RETURNING default_time"
        )
        // THEN: DEFAULT value is applied
        expect(defaultInsert.default_time).toBeTruthy()
      })

      await test.step('APP-TABLES-FIELD-TYPES-TIME-005: The time a view sorts on is indexed', async () => {
        // WHEN: checking for the btree index on the time the view sorts on
        const indexExists = await executeQuery(
          "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_data_event_time'"
        )
        // THEN: btree index exists
        expect(indexExists.indexname).toBe('sovrium_data_event_time')
      })

      // ── Story: APP-TABLES-FIELD-TYPES-TIME-REGRESSION-2 ──
      {
        for (const dialect of BOTH_ENGINES) {
          await test.step('APP-TABLES-FIELD-TYPES-TIME-REGRESSION-2: a shop directory lists opening times the same way on either engine', async () => {
            await startServerWithSchema(shopsApp, { freshDatabase: true, databaseEngine: dialect })
          })

          await test.step('APP-TABLES-FIELD-TYPES-TIME-006: typed times read as HH:MM:SS and sort by the clock', async () => {
            for (const shop of SHOPS) {
              const created = await request.post('/api/tables/shops/records', {
                data: { name: shop.name, opens_at: shop.typed },
              })
              expect(created.status()).toBe(201)
            }
            const list = await request.get('/api/tables/shops/records?sort=opens_at:asc')
            const { records } = (await list.json()) as {
              records: { fields: { opens_at: string } }[]
            }
            expect(records.map((r) => r.fields.opens_at)).toEqual([
              '08:05:00',
              '09:30:00',
              '17:45:15',
            ])
          })

          await test.step('APP-TABLES-FIELD-TYPES-TIME-007: a time naming no time of day is refused 400 naming the field, storing nothing, and a real one is kept as HH:MM:SS', async () => {
            await startAuthenticatedServerWithSchema(shopsApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin()
            const impossible: { name: string; typed: unknown }[] = [
              { name: 'Night bakery', typed: '25:00' },
              { name: 'Cobbler', typed: '10:61' },
              { name: 'Optician', typed: '10:00:60' },
              { name: 'Tea room', typed: 'noon' },
              { name: 'Bookshop', typed: '10:00+02:00' },
              { name: 'Pharmacy', typed: '1030' },
              { name: 'Hardware store', typed: 3600 },
              { name: 'Newsagent', typed: true },
            ]
            for (const shop of impossible) {
              const created = await request.post('/api/tables/shops/records', {
                data: { name: shop.name, opens_at: shop.typed },
              })
              expect(created.status(), `${dialect}: ${String(shop.typed)}`).toBe(400)
              expect(await created.text(), `${dialect}: ${String(shop.typed)}`).toContain(
                "Field 'opens_at' must be a time of day"
              )
            }
            const refused = await executeQuery('SELECT COUNT(*) AS n FROM shops')
            expect(Number(refused.rows[0].n), dialect).toBe(0)
            const real = [
              { name: 'Late-night grocer', typed: '24:00', reads: '24:00:00' },
              { name: 'Cinema', typed: '19:30:15.123999', reads: '19:30:15.123' },
              { name: 'Bakery', typed: ' 8:05 ', reads: '08:05:00' },
            ]
            for (const shop of real) {
              const created = await request.post('/api/tables/shops/records', {
                data: { name: shop.name, opens_at: shop.typed },
              })
              expect(created.status(), `${dialect}: ${shop.typed}`).toBe(201)
              const body = (await created.json()) as { fields: Record<string, unknown> }
              expect(body.fields.opens_at, `${dialect}: ${shop.typed}`).toBe(shop.reads)
            }
          })

          if (dialect === 'sqlite') {
            await test.step('APP-TABLES-FIELD-TYPES-TIME-008: at the next start, a legacy SQLite time the rule keeps is rewritten as a write stores it, and a refused one stays as stored', async () => {
              await startServerWithSchema(shopsApp, {
                freshDatabase: true,
                databaseEngine: 'sqlite',
              })
              await executeQuery([
                "INSERT INTO shops (name, opens_at) VALUES ('Bakery', '8:05')",
                "INSERT INTO shops (name, opens_at) VALUES ('Late-night grocer', '24:00')",
                "INSERT INTO shops (name, opens_at) VALUES ('Cinema', '8:05:30.123456')",
                "INSERT INTO shops (name, opens_at) VALUES ('Night bakery', '24:30')",
                "INSERT INTO shops (name, opens_at) VALUES ('Bookshop', '8:05:30Z')",
                "INSERT INTO shops (name, opens_at) VALUES ('Optician', '8:05:30+02:00')",
                "INSERT INTO shops (name, opens_at) VALUES ('Cobbler', '25:00')",
              ])
              await startServerWithSchema(shopsApp, { databaseEngine: 'sqlite' })
              const rows = await executeQuery('SELECT name, opens_at FROM shops')
              const opens = Object.fromEntries(
                (rows.rows as { name: string; opens_at: string }[]).map((row) => [
                  row.name,
                  String(row.opens_at),
                ])
              )
              expect(opens['Bakery']).toBe('08:05:00')
              expect(opens['Late-night grocer']).toBe('24:00:00')
              expect(opens['Cinema']).toBe('08:05:30.123')
              expect(opens['Night bakery']).toBe('24:30')
              expect(opens['Bookshop']).toBe('8:05:30Z')
              expect(opens['Optician']).toBe('8:05:30+02:00')
              expect(opens['Cobbler']).toBe('25:00')
            })
          }
        }
      }
    }
  )

  // SQLite stores a time as the text it was sent (`09:30`, `8:05`), PostgreSQL
  // as a time it reads back as `HH:MM:SS`. The value is normalised when it is written, so SQLite
  // reads what PostgreSQL reads: a filter spelled `09:30:00` finds the row typed `09:30`, and
  // `8:05` sorts before `17:45`.
  test(
    'APP-TABLES-FIELD-TYPES-TIME-006: a time typed as HH:MM or H:MM reads back as HH:MM:SS, is found by a filter spelled that way, and sorts by the clock',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: a shop directory
        await startServerWithSchema(shopsApp, { databaseEngine: dialect })

        // WHEN: three shops are created with their opening times typed by hand
        for (const shop of SHOPS) {
          const created = await request.post('/api/tables/shops/records', {
            data: { name: shop.name, opens_at: shop.typed },
          })
          expect(created.status()).toBe(201)

          // THEN: the create response reads the time as HH:MM:SS
          const body = (await created.json()) as { fields: Record<string, unknown> }
          expect(body.fields.opens_at, shop.name).toBe(shop.reads)
        }

        // AND: a filter spelled HH:MM:SS finds the shop whose time was typed HH:MM
        const filter = encodeURIComponent(
          JSON.stringify({ and: [{ field: 'opens_at', operator: 'equals', value: '09:30:00' }] })
        )
        const found = await request.get(`/api/tables/shops/records?filter=${filter}`)
        expect(found.status()).toBe(200)
        const { records: matches } = (await found.json()) as {
          records: { fields: { name: string } }[]
        }
        expect(matches.map((r) => r.fields.name)).toEqual(['Florist'])

        // AND: the list orders the shops by the clock
        const list = await request.get('/api/tables/shops/records?sort=opens_at:asc')
        const { records } = (await list.json()) as {
          records: { fields: { name: string; opens_at: string } }[]
        }
        expect(records.map((r) => [r.fields.name, r.fields.opens_at])).toEqual([
          ['Bakery', '08:05:00'],
          ['Florist', '09:30:00'],
          ['Wine bar', '17:45:15'],
        ])
      }
    }
  )

  // One rule on both engines, as for a date: text that names no time of day (`25:00`, `noon`,
  // `10:00:60`), a time with an offset (`10:00+02:00`) and a boolean are refused, in the field's
  // own words.
  test(
    'APP-TABLES-FIELD-TYPES-TIME-007: should refuse a time that names no time of day, 400 naming the field and storing nothing, and keep a real one as HH:MM:SS, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      request,
      executeQuery,
    }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: a shop directory, kept by its signed-in admin (a visitor's
        // creates are limited to 10 a minute, fewer than this test sends)
        await startAuthenticatedServerWithSchema(shopsApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: shops are created with opening times that name no time of day
        const impossible: { name: string; typed: unknown }[] = [
          { name: 'Night bakery', typed: '25:00' },
          { name: 'Cobbler', typed: '10:61' },
          { name: 'Optician', typed: '10:00:60' },
          { name: 'Tea room', typed: 'noon' },
          { name: 'Bookshop', typed: '10:00+02:00' },
          { name: 'Pharmacy', typed: '1030' },
          { name: 'Hardware store', typed: 3600 },
          { name: 'Newsagent', typed: true },
        ]
        for (const shop of impossible) {
          const created = await request.post('/api/tables/shops/records', {
            data: { name: shop.name, opens_at: shop.typed },
          })

          // THEN: each is refused 400 with the time's sentence, never the database's words
          expect(created.status(), `${dialect}: ${String(shop.typed)}`).toBe(400)
          expect(await created.text(), `${dialect}: ${String(shop.typed)}`).toContain(
            "Field 'opens_at' must be a time of day"
          )
        }

        // AND: none of them was stored
        const refused = await executeQuery('SELECT COUNT(*) AS n FROM shops')
        expect(Number(refused.rows[0].n), dialect).toBe(0)

        // CONTROL: real opening times are kept: 24:00 as the end of the day, a
        // fraction to the millisecond, cut and never rounded, padding trimmed
        const real = [
          { name: 'Late-night grocer', typed: '24:00', reads: '24:00:00' },
          { name: 'Cinema', typed: '19:30:15.123999', reads: '19:30:15.123' },
          { name: 'Bakery', typed: ' 8:05 ', reads: '08:05:00' },
        ]
        for (const shop of real) {
          const created = await request.post('/api/tables/shops/records', {
            data: { name: shop.name, opens_at: shop.typed },
          })
          expect(created.status(), `${dialect}: ${shop.typed}`).toBe(201)
          const body = (await created.json()) as { fields: Record<string, unknown> }
          expect(body.fields.opens_at, `${dialect}: ${shop.typed}`).toBe(shop.reads)
        }
      }
    }
  )

  // DEC-1792 point 19: the start rewrite of SQLite times an earlier version
  // stored as typed applies the time rule of `-007`. It is more than padding the text: `24:30` and
  // `8:05:30+02:00` are refused values, and a fraction is cut to the millisecond. SQLite only: a
  // PostgreSQL time column always held a time.
  test(
    'APP-TABLES-FIELD-TYPES-TIME-008: should rewrite at the next start only the SQLite times an earlier version stored as typed that the time rule keeps, into exactly what the rule stores, and leave a value the rule refuses as it was stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the shop directory on SQLite
      await startServerWithSchema(shopsApp, { databaseEngine: 'sqlite' })

      // AND: seven opening times an earlier version stored as they were typed
      await executeQuery([
        "INSERT INTO shops (name, opens_at) VALUES ('Bakery', '8:05')",
        "INSERT INTO shops (name, opens_at) VALUES ('Late-night grocer', '24:00')",
        "INSERT INTO shops (name, opens_at) VALUES ('Cinema', '8:05:30.123456')",
        "INSERT INTO shops (name, opens_at) VALUES ('Night bakery', '24:30')",
        "INSERT INTO shops (name, opens_at) VALUES ('Bookshop', '8:05:30Z')",
        "INSERT INTO shops (name, opens_at) VALUES ('Optician', '8:05:30+02:00')",
        "INSERT INTO shops (name, opens_at) VALUES ('Cobbler', '25:00')",
      ])

      // WHEN: the instance restarts on the same database
      await startServerWithSchema(shopsApp, { databaseEngine: 'sqlite' })

      // THEN: a time the rule keeps is rewritten as the rule stores it:
      // padded, 24:00 the end of the day (control)
      const rows = await executeQuery('SELECT name, opens_at FROM shops')
      const opens = Object.fromEntries(
        (rows.rows as { name: string; opens_at: string }[]).map((row) => [
          row.name,
          String(row.opens_at),
        ])
      )
      expect(opens['Bakery']).toBe('08:05:00')
      expect(opens['Late-night grocer']).toBe('24:00:00')

      // AND: a fraction is cut to the millisecond, as a write cuts it
      expect(opens['Cinema']).toBe('08:05:30.123')

      // AND: an hour past the end of the day is left as stored, never padded into the stored form
      expect(opens['Night bakery']).toBe('24:30')

      // AND: a time written with a zone or an offset is left as stored, never padded with it
      expect(opens['Bookshop']).toBe('8:05:30Z')
      expect(opens['Optician']).toBe('8:05:30+02:00')

      // AND: an hour past 24 is left as stored (control)
      expect(opens['Cobbler']).toBe('25:00')
    }
  )
})
