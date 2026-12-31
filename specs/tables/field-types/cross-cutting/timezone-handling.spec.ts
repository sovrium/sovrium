/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  captureRuntimeOutput,
  emptyAppTables,
} from '@/specs/fixtures'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures'

/**
 * E2E Tests for Timezone Handling
 *
 * Source: src/domain/models/app/table/field-types/datetime-field.ts
 *         src/infrastructure/database/sql/sql-type-mappings.ts
 *         src/infrastructure/database/schema-migration/type-utils.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (16 tests)
 * 2. @regression tests - TWO split parallel siblings:
 *    - `-REGRESSION-1` covers the behaviour of `datetime` fields
 * - `-REGRESSION-2` covers the ADR-025 contract
 *
 * Validation Approach:
 * - Database assertions (executeQuery fixture)
 * - PostgreSQL TIMESTAMP vs TIMESTAMPTZ behavior
 * - Session timezone conversion on retrieval
 * - DST (Daylight Saving Time) handling
 * - Effect.DateTime integration with PostgreSQL timestamps
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ADR-025 — one timestamp type for one logical concept
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Sovrium emits timestamp columns from THREE sites: the INTRINSIC columns the generator adds, the
 * ALTER-TABLE backfill path, and a DECLARED `created-at` / `updated-at` / `deleted-at` field.
 *
 * All three are `TIMESTAMPTZ`. A database created by an earlier version may hold a DECLARED one as
 * `TIMESTAMP` **without** zone, which is converted behind an operator gate. The critical part is
 * the CONVERSION CLAUSE:
 *
 *   ALTER TABLE <t> ALTER COLUMN <c> TYPE TIMESTAMPTZ      -- default cast, NO `USING`
 *
 * PostgreSQL's default `timestamp → timestamptz` cast interprets the naive
 * value in the session `TimeZone` — the exact inverse of the write, since
 * `CURRENT_TIMESTAMP` is a `timestamptz` implicitly cast DOWN on write. It
 * therefore preserves the instant on ANY server whose `TimeZone` has been
 * constant, UTC or not.
 *
 * `USING col AT TIME ZONE 'UTC'` is strictly dominated and MUST NOT be used:
 * identical to the default cast on a UTC server, and wrong by the server's
 * offset on every other one.
 *
 * WHY THESE TESTS ASSERT INSTANTS, NOT TYPE NAMES
 * -----------------------------------------------
 * A spec asserting `data_type = 'timestamp with time zone'` is worthless as
 * conversion coverage: it passes just as happily after a conversion that
 * shifted every row by hours. TIMEZONE-013 / -014 therefore compare the
 * converted column against an out-of-band `TIMESTAMPTZ` record of the true
 * instant, IN SQL (`converted = truth`), never as a rendered string — a
 * rendered string hides the shift.
 *
 * WHY TWO SERVER TIME ZONES
 * -------------------------
 * A UTC-only test CANNOT distinguish the default cast from
 * `AT TIME ZONE 'UTC'` — on a UTC server they are the same operation.
 * TIMEZONE-014 runs the identical conversion on a `Europe/Paris` server, where
 * the two clauses differ by the live Paris offset, and carries an explicit
 * positive control (`naive_offset_seconds !== 0`) so it can never pass
 * vacuously by silently having run on UTC.
 *
 * HOW THE SERVER TIME ZONE IS CONTROLLED
 * --------------------------------------
 * `pinDatabaseTimeZone` issues `ALTER DATABASE "<per-test-db>" SET TimeZone`.
 * Each Playwright test owns an isolated database cloned from the template, so
 * the setting is per-test and leaks nowhere. It applies to every NEW session,
 * which covers both the in-fixture `pg` client and the spawned app server's
 * `bun:sql` pool — verified: both report `Europe/Paris` after the ALTER.
 *
 * SQLITE IS OUT OF SCOPE — DELIBERATELY
 * -------------------------------------
 * `mapPostgresTypeToSqlite` maps `TIMESTAMPTZ`/`TIMESTAMP`/`DATE`/`TIME` all to
 * `TEXT`, `SQLITE_ISO_NOW` is UTC-by-construction with an explicit `Z`, and
 * SQLite has no `ALTER COLUMN`. ADR-025 § 7 is explicit that SQLite is already
 * correct here, so there is nothing to assert.
 *
 * @see docs/architecture/decisions/025-unified-timestamptz-for-dynamic-table-timestamps.md
 */

/**
 * Environment gate for the one-time `timestamp → timestamptz` data migration
 * (ADR-025 § 5). Default OFF: the detector SEES the drift, logs one actionable
 * WARN per affected `table.column`, and emits no DDL.
 *
 * It is an env var rather than a schema property because a one-time platform
 * data migration is an operator concern, not schema-author intent.
 */
const TIMESTAMPTZ_GATE = 'DATABASE_TIMESTAMPTZ_MIGRATION'

/**
 * Second, explicit acknowledgement required when the gate is on and the server
 * `TimeZone` is not UTC (ADR-025 § 5). Without it the preflight ABORTS boot
 * rather than silently converting, because a non-UTC server carries two
 * violation modes the platform cannot observe: a mid-life `TimeZone` change,
 * and DST fall-back ambiguity.
 */
const TIMESTAMPTZ_GATE_ACK_NON_UTC = 'DATABASE_TIMESTAMPTZ_MIGRATION_ACK_NON_UTC'

/**
 * App whose `events` table pairs the column under test with an out-of-band
 * record of the true instant.
 *
 * - `created_at` is a DECLARED `created-at` field — emission site 2, the one
 *   ADR-025 changes.
 * - `truth_at` is a plain `datetime` field, which maps to `TIMESTAMPTZ` on
 *   every path both BEFORE and AFTER ADR-025. It is written from the same
 *   `CURRENT_TIMESTAMP` in the same statement, so it holds the identical
 *   instant to the microsecond — and the conversion never touches it. That
 *   makes `created_at = truth_at` a true instant-preservation assertion.
 */
const instantAuditApp = {
  name: 'timestamptz-migration-app',
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'created_at', type: 'created-at' },
        { id: 3, name: 'truth_at', type: 'datetime' },
      ],
      permissions: { read: 'all' },
    },
  ],
} as const

/**
 * Pin the per-test PostgreSQL database's `TimeZone` GUC.
 *
 * `ALTER DATABASE … SET` takes effect for every session opened afterwards, so
 * this must run BEFORE the app server boots. Scoped to this test's own cloned
 * database — no other worker sees it.
 */
const pinDatabaseTimeZone = async (executeQuery: ExecuteQueryFn, zone: string): Promise<void> => {
  const current = await executeQuery(`SELECT current_database() AS db`)
  const dbName = current.rows[0].db as string
  await executeQuery(`ALTER DATABASE "${dbName}" SET TimeZone TO '${zone}'`)
  const applied = await executeQuery(`SELECT current_setting('TimeZone') AS tz`)
  expect(applied.rows[0].tz).toBe(zone)
}

/**
 * Reconstruct the connection URL of this test's isolated database, so a spec
 * can point a raw `sovrium start` (via `captureRuntimeOutput`) at the very same
 * data the `executeQuery` fixture just seeded. Mirrors the URL assembly the
 * server/executeQuery fixtures do internally.
 */
const perTestDatabaseUrl = async (executeQuery: ExecuteQueryFn): Promise<string> => {
  const containerUrl = process.env.TEST_DATABASE_CONTAINER_URL
  if (!containerUrl) {
    throw new Error('TEST_DATABASE_CONTAINER_URL is unset — globalSetup did not run')
  }
  const current = await executeQuery(`SELECT current_database() AS db`)
  const url = new URL(containerUrl)
  url.pathname = `/${current.rows[0].db as string}`
  return url.toString()
}

/**
 * Bring this test's database to the PRE-ADR-025 state and seed it the way a
 * real deployment wrote its rows.
 *
 * 1. Boot the app so `events` is created by the platform — real triggers, real
 *    defaults, real sequence. (A raw-SQL table would leave the id sequence at 1
 *    and 409 on the first API write.)
 * 2. Force `created_at` back to naive `timestamp`. That reproduces the column of a deployment an
 *    earlier version created. Run against an EMPTY table so the down-cast cannot itself shift
 *    anything.
 * 3. Insert rows via `CURRENT_TIMESTAMP` — a `timestamptz` implicitly cast down
 *    into the naive column using the session `TimeZone`. That IS the write the
 *    conversion has to invert.
 *
 * Returns the naive column's offset from UTC, in seconds, as stored. On a UTC
 * server this is 0; on `Europe/Paris` it is the live Paris offset. Specs assert
 * on it as a positive control that the intended server zone was really in
 * effect.
 */
const seedPreAdr025NaiveColumn = async (
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  executeQuery: ExecuteQueryFn
): Promise<number> => {
  await startServerWithSchema(instantAuditApp)

  await executeQuery(`ALTER TABLE events ALTER COLUMN created_at TYPE TIMESTAMP`)

  await executeQuery(
    `INSERT INTO events (title, created_at, truth_at)
     VALUES ('Backup completed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
  )
  await executeQuery(
    `INSERT INTO events (title, created_at, truth_at)
     VALUES ('Invoice issued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
  )

  const offset = await executeQuery(
    `SELECT EXTRACT(EPOCH FROM (created_at - (truth_at AT TIME ZONE 'UTC')))::float8 AS naive_offset_seconds
     FROM events ORDER BY id LIMIT 1`
  )
  return Number(offset.rows[0].naive_offset_seconds)
}

test.describe('US-TABLES-FIELD-TYPES-CROSS-CUTTING-TIMEZONE-HANDLING: Timezone Handling', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-TABLES-TIMEZONE-001: should store a declared created-at field as TIMESTAMPTZ',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a table whose `created_at` is written out explicitly as a
      // DECLARED `created-at` field — emission site 2, the odd one out that
      // ADR-025 § 1 unifies with the intrinsic and backfill sites.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'created_at', type: 'created-at' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: the generator creates the PostgreSQL column
      const columnType = await executeQuery(
        `SELECT column_name, data_type
         FROM information_schema.columns
         WHERE table_name = 'events' AND column_name = 'created_at'`
      )

      // THEN: it is TIMESTAMPTZ — declaring the field no longer downgrades it
      expect(columnType.rows[0]).toMatchObject({
        column_name: 'created_at',
        data_type: 'timestamp with time zone',
      })

      // AND: it round-trips an offset-bearing literal as an instant, which a
      // `timestamp without time zone` column cannot do (it would discard the
      // -05:00 and store 10:30 verbatim).
      await executeQuery(
        `INSERT INTO events (title, created_at) VALUES ('Kickoff', '2024-01-15 10:30:00-05:00')`
      )
      const stored = await executeQuery(`SELECT created_at FROM events WHERE title = 'Kickoff'`)
      expect(stored.rows[0].created_at.toISOString()).toBe('2024-01-15T15:30:00.000Z')
    }
  )

  test(
    'APP-TABLES-TIMEZONE-002: should use TIMESTAMP WITH TIME ZONE for datetime fields unconditionally',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: two `datetime` fields that differ ONLY in whether they set the
      // lowercase `timezone` property.
      //
      // `datetime` maps to TIMESTAMPTZ unconditionally
      // (`sql-type-mappings.ts`), and the lowercase `timezone` is read by
      // nothing (ADR-025 § 9). Asserting BOTH shapes is what makes this test
      // able to fail: it breaks the moment anyone makes the column type
      // conditional on the property.
      //
      // NOTE: `timeZone` (capital Z) is a DIFFERENT, LIVE property read by
      // display formatting. Only the lowercase one is inert.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'appointments',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'scheduled_at', type: 'datetime', timezone: 'UTC' },
              { id: 3, name: 'reminder_at', type: 'datetime' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying both column types
      const columnTypes = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns
         WHERE table_name = 'appointments' AND column_name IN ('scheduled_at', 'reminder_at')
         ORDER BY column_name`
      )

      // THEN: both are TIMESTAMP WITH TIME ZONE — the property changes nothing
      expect(columnTypes.rows).toEqual([
        { column_name: 'reminder_at', data_type: 'timestamp with time zone' },
        { column_name: 'scheduled_at', data_type: 'timestamp with time zone' },
      ])

      // AND: both normalise an offset-bearing literal to the same instant
      await executeQuery(
        `INSERT INTO appointments (title, scheduled_at, reminder_at)
         VALUES ('Meeting', '2024-01-15 10:30:00-05:00', '2024-01-15 10:30:00-05:00')`
      )
      const storedValue = await executeQuery(
        `SELECT scheduled_at, reminder_at FROM appointments WHERE id = 1`
      )
      expect(storedValue.rows[0].scheduled_at.toISOString()).toBe('2024-01-15T15:30:00.000Z')
      expect(storedValue.rows[0].reminder_at.toISOString()).toBe('2024-01-15T15:30:00.000Z')
    }
  )

  test(
    'APP-TABLES-TIMEZONE-003: should generate a TIMESTAMPTZ column that preserves the instant of an offset-qualified insert',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: timezone-aware datetime field
      // WHEN: inserting timestamps with different timezone offsets
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'logs',
            fields: [
              { id: 1, name: 'message', type: 'single-line-text' },
              { id: 2, name: 'occurred_at', type: 'datetime', timezone: 'UTC' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO logs (message, occurred_at) VALUES ('EST', '2024-01-15 10:00:00-05:00')`
      ) // EST
      await executeQuery(
        `INSERT INTO logs (message, occurred_at) VALUES ('PST', '2024-01-15 10:00:00-08:00')`
      ) // PST
      await executeQuery(
        `INSERT INTO logs (message, occurred_at) VALUES ('UTC', '2024-01-15 10:00:00+00:00')`
      ) // UTC

      // THEN: PostgreSQL normalizes all to same instant (UTC storage)

      await executeQuery(`SET TIME ZONE 'UTC'`)
      const results = await executeQuery(`SELECT message, occurred_at FROM logs ORDER BY id`)

      // All converted to UTC equivalent (timestamptz stored in UTC)
      // THEN: assertion - 10:00 EST = 15:00 UTC
      expect(results.rows[0].occurred_at.toISOString()).toMatch(/15:00:00/)
      // THEN: assertion - 10:00 PST = 18:00 UTC
      expect(results.rows[1].occurred_at.toISOString()).toMatch(/18:00:00/)
      // THEN: assertion - 10:00 UTC = 10:00 UTC
      expect(results.rows[2].occurred_at.toISOString()).toMatch(/10:00:00/)
    }
  )

  test(
    'APP-TABLES-TIMEZONE-004: should preserve the instant of a declared created-at across session timezone changes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a table whose `created_at` is a DECLARED `created-at` field.
      // Before ADR-025 this column was `timestamp without time zone`, which
      // cannot represent an instant at all — it is a wall-clock reading whose
      // meaning depends on out-of-band knowledge of the zone. After ADR-025 it
      // is TIMESTAMPTZ and therefore survives a session-zone change AS AN
      // INSTANT.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'created_at', type: 'created-at' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO events (title, created_at) VALUES ('Release cut', '2024-01-15 10:30:00+00:00')`
      )

      // WHEN: the same row is read under three different session time zones
      const utcRead = await executeQuery([
        `SET TIME ZONE 'UTC'`,
        `SELECT created_at, created_at::TEXT AS rendered FROM events WHERE id = 1`,
      ])
      const estRead = await executeQuery([
        `SET TIME ZONE 'America/New_York'`,
        `SELECT created_at, created_at::TEXT AS rendered FROM events WHERE id = 1`,
      ])
      const jstRead = await executeQuery([
        `SET TIME ZONE 'Asia/Tokyo'`,
        `SELECT created_at, created_at::TEXT AS rendered FROM events WHERE id = 1`,
      ])

      // THEN: the INSTANT is identical in all three reads
      expect(utcRead.rows[0].created_at.toISOString()).toBe('2024-01-15T10:30:00.000Z')
      expect(estRead.rows[0].created_at.toISOString()).toBe('2024-01-15T10:30:00.000Z')
      expect(jstRead.rows[0].created_at.toISOString()).toBe('2024-01-15T10:30:00.000Z')

      // AND: the TEXT rendering differs per zone, and each rendering carries an
      // explicit offset. This is the control that makes the assertions above
      // non-vacuous: a `timestamp without time zone` column renders the SAME
      // zoneless string under every session zone, so this block fails loudly
      // on the pre-ADR-025 shape instead of passing by coincidence.
      expect(utcRead.rows[0].rendered).toBe('2024-01-15 10:30:00+00')
      expect(estRead.rows[0].rendered).toBe('2024-01-15 05:30:00-05')
      expect(jstRead.rows[0].rendered).toBe('2024-01-15 19:30:00+09')
    }
  )

  test(
    'APP-TABLES-TIMEZONE-005: should generate a TIMESTAMPTZ column that PostgreSQL renders in the session timezone on retrieval',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with TIMESTAMP WITH TIME ZONE field
      // WHEN: retrieving with different session timezones
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'appointments',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'scheduled_at', type: 'datetime', timezone: 'UTC' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // Insert 3pm UTC
      await executeQuery(
        `INSERT INTO appointments (title, scheduled_at) VALUES ('Meeting', '2024-01-15 15:00:00+00:00')`
      )

      // THEN: PostgreSQL converts to session timezone

      await executeQuery(`SET TIME ZONE 'UTC'`)
      const utcResult = await executeQuery(`SELECT scheduled_at FROM appointments WHERE id = 1`)
      // THEN: assertion - 15:00 UTC (toISOString always returns UTC)
      expect(utcResult.rows[0].scheduled_at.toISOString()).toMatch(/15:00:00/)

      await executeQuery(`SET TIME ZONE 'America/New_York'`) // EST (UTC-5)
      const estResult = await executeQuery(`SELECT scheduled_at FROM appointments WHERE id = 1`)
      // THEN: assertion - Still 15:00 UTC (toISOString always returns UTC regardless of session TZ)
      expect(estResult.rows[0].scheduled_at.toISOString()).toMatch(/15:00:00/)

      await executeQuery(`SET TIME ZONE 'Asia/Tokyo'`) // JST (UTC+9)
      const jstResult = await executeQuery(`SELECT scheduled_at FROM appointments WHERE id = 1`)
      // THEN: assertion - Still 15:00 UTC (toISOString always returns UTC regardless of session TZ)
      expect(jstResult.rows[0].scheduled_at.toISOString()).toMatch(/15:00:00/)
    }
  )

  test(
    'APP-TABLES-TIMEZONE-006: should generate a TIMESTAMPTZ column that PostgreSQL resolves correctly across a DST transition',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: timezone-aware datetime spanning DST transition
      // WHEN: inserting timestamps before/during/after DST transition (US: March 10, 2024)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'dst_test',
            fields: [
              { id: 1, name: 'description', type: 'single-line-text' },
              { id: 2, name: 'event_time', type: 'datetime', timezone: 'UTC' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // Before DST (EST = UTC-5)
      await executeQuery(
        `INSERT INTO dst_test (description, event_time) VALUES ('Before DST', '2024-03-09 10:00:00 America/New_York')`
      )
      // After DST (EDT = UTC-4)
      await executeQuery(
        `INSERT INTO dst_test (description, event_time) VALUES ('After DST', '2024-03-11 10:00:00 America/New_York')`
      )

      // THEN: PostgreSQL correctly handles DST offset changes

      await executeQuery(`SET TIME ZONE 'UTC'`)
      const results = await executeQuery(`SELECT description, event_time FROM dst_test ORDER BY id`)

      // Before DST: 10:00 EST = 15:00 UTC (EST = UTC-5)
      // THEN: assertion
      expect(results.rows[0].event_time.toISOString()).toMatch(/15:00:00/)

      // After DST: 10:00 EDT = 14:00 UTC (EDT = UTC-4)
      // THEN: assertion
      expect(results.rows[1].event_time.toISOString()).toMatch(/14:00:00/)
    }
  )

  test(
    'APP-TABLES-TIMEZONE-007: should generate a TIMESTAMPTZ column that PostgreSQL disambiguates at DST fall-back given an explicit offset',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: timezone-aware datetime field
      // WHEN: inserting timestamp during DST fall-back (1:30 AM occurs twice on Nov 3, 2024)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'ambiguous_times',
            fields: [
              { id: 1, name: 'description', type: 'single-line-text' },
              { id: 2, name: 'event_time', type: 'datetime', timezone: 'UTC' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL requires explicit offset or uses default interpretation

      // Explicit offset (unambiguous)
      await executeQuery(
        `INSERT INTO ambiguous_times (description, event_time) VALUES ('EDT', '2024-11-03 01:30:00-04:00')`
      ) // EDT
      await executeQuery(
        `INSERT INTO ambiguous_times (description, event_time) VALUES ('EST', '2024-11-03 01:30:00-05:00')`
      ) // EST

      // Verify both stored (different UTC times)
      await executeQuery(`SET TIME ZONE 'UTC'`)
      const results = await executeQuery(
        `SELECT description, event_time FROM ambiguous_times ORDER BY id`
      )

      // THEN: assertion - 1:30 EDT = 5:30 UTC
      expect(results.rows[0].event_time.toISOString()).toMatch(/05:30:00/)
      // THEN: assertion - 1:30 EST = 6:30 UTC
      expect(results.rows[1].event_time.toISOString()).toMatch(/06:30:00/)
    }
  )

  test(
    'APP-TABLES-TIMEZONE-008: should generate a TIMESTAMPTZ column that PostgreSQL compares as instants across timezones',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: timezone-aware timestamps from different zones
      // WHEN: comparing events from NYC, London, and Tokyo
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'global_events',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'location', type: 'single-line-text' },
              { id: 3, name: 'occurred_at', type: 'datetime', timezone: 'UTC' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // All events at the same instant (15:00 UTC)
      await executeQuery(
        `INSERT INTO global_events (title, location, occurred_at) VALUES ('NYC Event', 'New York', '2024-01-15 10:00:00-05:00')`
      )
      await executeQuery(
        `INSERT INTO global_events (title, location, occurred_at) VALUES ('London Event', 'London', '2024-01-15 15:00:00+00:00')`
      )
      await executeQuery(
        `INSERT INTO global_events (title, location, occurred_at) VALUES ('Tokyo Event', 'Tokyo', '2024-01-16 00:00:00+09:00')`
      )

      // THEN: PostgreSQL compares timestamps in UTC (all equal)

      // All three events occurred at same instant
      const distinctTimes = await executeQuery(
        `SELECT COUNT(DISTINCT occurred_at) as count FROM global_events`
      )
      // THEN: assertion - all 3 events at same UTC instant
      expect(distinctTimes.rows[0]).toMatchObject({ count: '1' })

      // Ordering works correctly
      const ordered = await executeQuery(`SELECT title FROM global_events ORDER BY occurred_at, id`)
      // THEN: assertion
      expect(ordered.rows).toHaveLength(3)
    }
  )

  test(
    'APP-TABLES-TIMEZONE-009: should validate Effect.DateTime integration with PostgreSQL timestamps',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: application using Effect.DateTime for date handling
      // WHEN: Effect.DateTime values are stored in PostgreSQL
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'effect_dates',
            fields: [
              { id: 1, name: 'description', type: 'single-line-text' },
              { id: 2, name: 'created_at', type: 'created-at' },
              { id: 3, name: 'scheduled_at', type: 'datetime', timezone: 'UTC' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: Timezone conversion and serialization work correctly

      // Application layer should:
      // 1. Convert Effect.DateTime to ISO 8601 string with timezone
      // 2. PostgreSQL stores in UTC
      // 3. Query returns timestamp
      // 4. Application converts back to Effect.DateTime

      const now = new Date('2024-01-15T10:30:00Z')
      await executeQuery(
        `INSERT INTO effect_dates (description, created_at, scheduled_at)
         VALUES ('Test', '${now.toISOString()}', '${now.toISOString()}')`
      )

      const result = await executeQuery(
        `SELECT created_at, scheduled_at FROM effect_dates WHERE id = 1`
      )
      // THEN: assertion
      expect(result.rows[0].created_at).toBeTruthy()
      expect(result.rows[0].scheduled_at).toBeTruthy()

      // ISO 8601 format preserved for Effect.DateTime parsing
      const isoCheck = await executeQuery(
        `SELECT to_char(scheduled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as iso_format
         FROM effect_dates WHERE id = 1`
      )
      // THEN: assertion
      expect(isoCheck.rows[0].iso_format).toBe('2024-01-15T10:30:00Z')
    }
  )

  test(
    'APP-TABLES-TIMEZONE-010: should store declared updated-at and deleted-at as TIMESTAMPTZ matching the intrinsic columns',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: two tables that differ ONLY in whether the timestamp fields are
      // written out. `declared_events` spells all three out; `intrinsic_events`
      // declares none, so the generator adds them itself (emission site 1).
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'declared_events',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'created_at', type: 'created-at' },
              { id: 3, name: 'updated_at', type: 'updated-at' },
              { id: 4, name: 'deleted_at', type: 'deleted-at' },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'intrinsic_events',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: reading both tables' timestamp column types
      const declared = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns
         WHERE table_name = 'declared_events'
           AND column_name IN ('created_at', 'updated_at', 'deleted_at')
         ORDER BY column_name`
      )
      const intrinsic = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns
         WHERE table_name = 'intrinsic_events'
           AND column_name IN ('created_at', 'updated_at', 'deleted_at')
         ORDER BY column_name`
      )

      // THEN: the declared path emits TIMESTAMPTZ for all three, exactly like
      // the intrinsic path. Before ADR-025 the declared columns were
      // `timestamp without time zone` and these two lists disagreed — the same
      // logical column carrying two types depending on how it came to exist.
      expect(declared.rows).toEqual([
        { column_name: 'created_at', data_type: 'timestamp with time zone' },
        { column_name: 'deleted_at', data_type: 'timestamp with time zone' },
        { column_name: 'updated_at', data_type: 'timestamp with time zone' },
      ])
      expect(declared.rows).toEqual(intrinsic.rows)
    }
  )

  test(
    'APP-TABLES-TIMEZONE-011: should leave an existing timestamp column untouched when the timestamptz migration gate is off',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a deployment already holding a naive `timestamp` created_at with
      // rows in it — the state every existing installation upgrades from.
      //
      // DEFAULT-OFF GUARD: the conversion is never automatic at boot (Alternative E of ADR-025,
      // explicitly rejected). It takes an ACCESS EXCLUSIVE lock and rewrites the table, so it waits
      // for the operator's gate (§ 5).
      await pinDatabaseTimeZone(executeQuery, 'UTC')
      await seedPreAdr025NaiveColumn(startServerWithSchema, executeQuery)

      // WHEN: the app boots again with the gate left at its DEFAULT (off).
      // Passing an empty string rather than omitting the var is deliberate: the
      // spawned server inherits the parent process env, so an omitted var is
      // not the same as an absent one.
      await startServerWithSchema(instantAuditApp, {
        env: { [TIMESTAMPTZ_GATE]: '' },
      })

      // THEN: boot completes and NO DDL was emitted — the column is byte-for-byte
      // the shape it was before. Every existing deployment boots exactly as it
      // does today; no ACCESS EXCLUSIVE lock, no table rewrite, no downtime.
      const columnType = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'events' AND column_name = 'created_at'`
      )
      expect(columnType.rows[0].data_type).toBe('timestamp without time zone')

      // AND: the rows are untouched
      const rows = await executeQuery(`SELECT COUNT(*)::int AS n FROM events`)
      expect(rows.rows[0].n).toBe(2)
    }
  )

  test(
    'APP-TABLES-TIMEZONE-012: should log exactly one WARN naming the affected column and the opt-in variable when the gate is off',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a deployment holding the pre-ADR-025 naive column
      await pinDatabaseTimeZone(executeQuery, 'UTC')
      await seedPreAdr025NaiveColumn(startServerWithSchema, executeQuery)
      const databaseUrl = await perTestDatabaseUrl(executeQuery)

      // WHEN: `sovrium start` boots against that same database with the gate off
      const configPath = await createTempConfigFile(JSON.stringify(instantAuditApp), 'json')
      const { startupOutput } = await (async () => {
        try {
          return await captureRuntimeOutput(configPath, async () => {}, {
            env: { DATABASE_URL: databaseUrl, [TIMESTAMPTZ_GATE]: '' },
          })
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })()

      // THEN: the drift is VISIBLE — silence is not safety. Exactly one WARN
      // line per affected `table.column`, naming the table, the column, the
      // current type, the target type, and the opt-in variable, so the operator
      // can act without reading the source.
      const warnLines = startupOutput
        .split('\n')
        .filter((line) => /created_at/.test(line) && new RegExp(TIMESTAMPTZ_GATE).test(line))
      expect(warnLines).toHaveLength(1)

      const warn = warnLines[0]!
      expect(warn).toMatch(/WARN/i)
      expect(warn).toContain('events')
      expect(warn).toContain('created_at')
      expect(warn).toMatch(/timestamp without time zone/i)
      expect(warn).toMatch(/timestamptz|timestamp with time zone/i)
      expect(warn).toContain(TIMESTAMPTZ_GATE)
    }
  )

  test(
    'APP-TABLES-TIMEZONE-013: should preserve the exact instant when converting to TIMESTAMPTZ on a UTC server',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a UTC server holding the pre-ADR-025 naive column, seeded the way
      // the platform writes rows (CURRENT_TIMESTAMP implicitly cast down).
      await pinDatabaseTimeZone(executeQuery, 'UTC')
      const naiveOffsetSeconds = await seedPreAdr025NaiveColumn(startServerWithSchema, executeQuery)

      // Control: on a UTC server the naive value IS the UTC wall clock, so the
      // stored offset is zero. This is exactly why this test alone cannot
      // distinguish the default cast from `AT TIME ZONE 'UTC'` — see
      // TIMEZONE-014, which does.
      expect(naiveOffsetSeconds).toBe(0)

      // WHEN: the operator opts in and the app boots
      await startServerWithSchema(instantAuditApp, {
        env: { [TIMESTAMPTZ_GATE]: 'on' },
      })

      // THEN: the column is TIMESTAMPTZ
      const columnType = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'events' AND column_name = 'created_at'`
      )
      expect(columnType.rows[0].data_type).toBe('timestamp with time zone')

      // AND — the assertion that matters — every row still points at the SAME
      // INSTANT it did before, compared as an instant in SQL against the
      // untouched TIMESTAMPTZ witness column. A `data_type` assertion alone
      // would pass just as happily after a conversion that shifted every row.
      const preserved = await executeQuery(
        `SELECT id,
                created_at = truth_at AS instant_preserved,
                EXTRACT(EPOCH FROM (created_at - truth_at))::float8 AS shift_seconds
         FROM events ORDER BY id`
      )
      expect(preserved.rows).toHaveLength(2)
      for (const row of preserved.rows) {
        expect(row.instant_preserved).toBe(true)
        expect(Number(row.shift_seconds)).toBe(0)
      }
    }
  )

  test(
    'APP-TABLES-TIMEZONE-014: should preserve the exact instant when converting to TIMESTAMPTZ on a Europe/Paris server',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a server pinned to Europe/Paris for the whole life of its data —
      // the case ADR-025 § 3 says converts correctly WITHOUT any `USING` clause,
      // because the default cast resolves the offset per value using that zone's
      // DST rules at that value's own instant, exactly inverting the write.
      await pinDatabaseTimeZone(executeQuery, 'Europe/Paris')
      const naiveOffsetSeconds = await seedPreAdr025NaiveColumn(startServerWithSchema, executeQuery)

      // POSITIVE CONTROL — this is what makes the test non-vacuous. The rows
      // stored in the naive column are Paris wall-clock, NOT UTC, so their
      // offset from UTC is the live Paris offset (3600s CET / 7200s CEST) and
      // never zero. If this assertion ever passes with 0, the test silently ran
      // on a UTC server and proves nothing.
      expect(naiveOffsetSeconds).not.toBe(0)
      const parisOffset = await executeQuery(
        `SELECT EXTRACT(EPOCH FROM (
                  (now() AT TIME ZONE 'Europe/Paris') - (now() AT TIME ZONE 'UTC')
                ))::float8 AS offset_seconds`
      )
      expect(naiveOffsetSeconds).toBe(Number(parisOffset.rows[0].offset_seconds))

      // WHEN: the operator opts in AND acknowledges the non-UTC server, so the
      // preflight (TIMEZONE-015) lets the conversion proceed
      await startServerWithSchema(instantAuditApp, {
        env: { [TIMESTAMPTZ_GATE]: 'on', [TIMESTAMPTZ_GATE_ACK_NON_UTC]: '1' },
      })

      // THEN: the column is TIMESTAMPTZ
      const columnType = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'events' AND column_name = 'created_at'`
      )
      expect(columnType.rows[0].data_type).toBe('timestamp with time zone')

      // AND: every row still points at the SAME INSTANT.
      //
      // THIS IS THE CLAUSE DISCRIMINATOR. With the default cast the shift is 0.
      // With `USING created_at AT TIME ZONE 'UTC'` — which asserts the naive
      // values were UTC when they were in fact Paris wall-clock — every row
      // shifts by exactly `naiveOffsetSeconds`, and this block fails. A UTC-only
      // suite cannot tell the two apart; this test can.
      const preserved = await executeQuery(
        `SELECT id,
                created_at = truth_at AS instant_preserved,
                EXTRACT(EPOCH FROM (created_at - truth_at))::float8 AS shift_seconds
         FROM events ORDER BY id`
      )
      expect(preserved.rows).toHaveLength(2)
      for (const row of preserved.rows) {
        expect(row.instant_preserved).toBe(true)
        expect(Number(row.shift_seconds)).toBe(0)
      }
    }
  )

  test(
    'APP-TABLES-TIMEZONE-015: should abort boot with an actionable preflight error when the gate is on and the server timezone is not UTC',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a non-UTC server holding the pre-ADR-025 naive column
      await pinDatabaseTimeZone(executeQuery, 'Europe/Paris')
      await seedPreAdr025NaiveColumn(startServerWithSchema, executeQuery)

      // WHEN: the operator opts in but does NOT acknowledge the non-UTC server
      // THEN: the preflight ABORTS boot rather than silently converting. A
      // non-UTC server carries two violation modes the platform cannot observe
      // from the column — a mid-life `TimeZone` change, and DST fall-back
      // ambiguity — so it must make the operator confront them. The error names
      // the observed zone and the acknowledgement required to override.
      await expect(
        startServerWithSchema(instantAuditApp, {
          env: { [TIMESTAMPTZ_GATE]: 'on' },
        })
      ).rejects.toThrow(/Europe\/Paris/)

      // AND: nothing was converted — an aborted preflight leaves the data alone
      const columnType = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'events' AND column_name = 'created_at'`
      )
      expect(columnType.rows[0].data_type).toBe('timestamp without time zone')
    }
  )

  test(
    'APP-TABLES-TIMEZONE-016: should keep the USING cast when converting a TEXT column to TIMESTAMPTZ',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a table whose `dispatched_at` is a TEXT column holding ISO-8601
      // strings, and a config author who promotes it to `datetime`.
      //
      // `generateAlterColumnTypeStatement` must select its `USING <col>::TIMESTAMPTZ` branch for
      // this target: PostgreSQL rejects the bare `ALTER … TYPE TIMESTAMPTZ` with "column cannot be
      // cast automatically".
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'shipments',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' },
              { id: 2, name: 'dispatched_at', type: 'long-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      const before = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'shipments' AND column_name = 'dispatched_at'`
      )
      expect(before.rows[0].data_type).toBe('text')

      await executeQuery(
        `INSERT INTO shipments (reference, dispatched_at) VALUES ('SHP-1', '2024-03-09T10:00:00Z')`
      )

      // WHEN: the same field is promoted to `datetime` and the app reboots
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'shipments',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' },
              { id: 2, name: 'dispatched_at', type: 'datetime' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: the column is TIMESTAMPTZ — the migration carried its USING cast
      // instead of failing the boot
      const after = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'shipments' AND column_name = 'dispatched_at'`
      )
      expect(after.rows[0].data_type).toBe('timestamp with time zone')

      // AND: the stored value survived the cast as the same instant
      const rows = await executeQuery(`SELECT reference, dispatched_at FROM shipments ORDER BY id`)
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].dispatched_at.toISOString()).toBe('2024-03-09T10:00:00.000Z')
    }
  )

  // ============================================================================
  // @regression tests — split parallel siblings
  //
  // The suite is split because the file straddles two contracts: `-REGRESSION-1` consolidates the
  // behaviour of `datetime` fields, `-REGRESSION-2` the ADR-025 contract.
  // ============================================================================

  test(
    'APP-TABLES-TIMEZONE-REGRESSION-1: user can complete the timezone-handling workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(70_000)

      // Setup: one table carrying a timezone-aware datetime column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'scheduled_at', type: 'datetime', timezone: 'UTC' },
              { id: 3, name: 'reminder_at', type: 'datetime' },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'shipments',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' },
              { id: 2, name: 'dispatched_at', type: 'long-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-TIMEZONE-002: datetime is TIMESTAMPTZ with and without the inert timezone property', async () => {
        const columns = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns
           WHERE table_name = 'events' AND column_name IN ('scheduled_at', 'reminder_at')
           ORDER BY column_name`
        )
        expect(columns.rows).toEqual([
          { column_name: 'reminder_at', data_type: 'timestamp with time zone' },
          { column_name: 'scheduled_at', data_type: 'timestamp with time zone' },
        ])
      })

      await test.step('APP-TABLES-TIMEZONE-003: Generated TIMESTAMPTZ column preserves the instant of an offset-qualified insert', async () => {
        // WHEN: Inserting timestamp with EST offset
        await executeQuery(
          `INSERT INTO events (title, scheduled_at) VALUES ('Test', '2024-01-15 10:00:00-05:00')`
        )

        // THEN: PostgreSQL normalizes to UTC (10:00 EST = 15:00 UTC)
        await executeQuery(`SET TIME ZONE 'UTC'`)
        const utc = await executeQuery(`SELECT scheduled_at FROM events WHERE id = 1`)
        expect(utc.rows[0].scheduled_at.toISOString()).toMatch(/15:00:00/)
      })

      await test.step('APP-TABLES-TIMEZONE-005: Generated TIMESTAMPTZ column is rendered in the session timezone on retrieval', async () => {
        // WHEN: Setting session timezone to EST and retrieving
        const est = await executeQuery([
          `SET TIME ZONE 'America/New_York'`,
          `SELECT scheduled_at::TEXT as scheduled_text FROM events WHERE id = 1`,
        ])
        // THEN: Returns original timezone when formatted as text (10:00 EST)
        expect(est.rows[0].scheduled_text).toMatch(/10:00:00/)
      })

      await test.step('APP-TABLES-TIMEZONE-006: Generated TIMESTAMPTZ column resolves correctly across a DST transition', async () => {
        // Insert timestamp spanning DST transition
        await executeQuery(
          "INSERT INTO events (title, scheduled_at) VALUES ('DST Spring', '2024-03-10 02:30:00-05')"
        )
        const result = await executeQuery(
          'SELECT scheduled_at::TEXT as text FROM events WHERE id = 2'
        )
        expect(result.rows[0].text).toBeDefined()
      })

      await test.step('APP-TABLES-TIMEZONE-007: Generated TIMESTAMPTZ column disambiguates DST fall-back given an explicit offset', async () => {
        await executeQuery(
          "INSERT INTO events (title, scheduled_at) VALUES ('DST Fall', '2024-11-03 01:30:00-04')"
        )
        const result = await executeQuery(
          'SELECT scheduled_at::TEXT as text FROM events WHERE id = 3'
        )
        expect(result.rows[0].text).toBeDefined()
      })

      await test.step('APP-TABLES-TIMEZONE-008: Generated TIMESTAMPTZ column compares as instants across timezones', async () => {
        // UTC+0 and UTC-5 same moment — should compare equal
        const comparison = await executeQuery(
          "SELECT '2024-06-15 15:00:00+00'::timestamptz = '2024-06-15 10:00:00-05'::timestamptz as same_moment"
        )
        expect(comparison.rows[0].same_moment).toBe(true)
      })

      await test.step('APP-TABLES-TIMEZONE-009: Validates Effect.DateTime integration with PostgreSQL', async () => {
        // Verify ISO 8601 timestamps can be inserted and retrieved
        await executeQuery(
          "INSERT INTO events (title, scheduled_at) VALUES ('Effect Test', '2024-06-15T12:00:00Z')"
        )
        const result = await executeQuery(
          'SELECT scheduled_at::TEXT as text FROM events WHERE id = 4'
        )
        expect(result.rows[0].text).toBeDefined()
      })

      await test.step('APP-TABLES-TIMEZONE-016: TEXT to TIMESTAMPTZ conversion keeps its USING cast', async () => {
        await executeQuery(
          `INSERT INTO shipments (reference, dispatched_at) VALUES ('SHP-1', '2024-03-09T10:00:00Z')`
        )

        // Promote the TEXT column to `datetime` and reboot
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'events',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'scheduled_at', type: 'datetime', timezone: 'UTC' },
                { id: 3, name: 'reminder_at', type: 'datetime' },
              ],
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'shipments',
              fields: [
                { id: 1, name: 'reference', type: 'single-line-text' },
                { id: 2, name: 'dispatched_at', type: 'datetime' },
              ],
              permissions: { read: 'all' },
            },
          ],
        })

        const after = await executeQuery(
          `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'shipments' AND column_name = 'dispatched_at'`
        )
        expect(after.rows[0].data_type).toBe('timestamp with time zone')

        const rows = await executeQuery(`SELECT dispatched_at FROM shipments ORDER BY id`)
        expect(rows.rows[0].dispatched_at.toISOString()).toBe('2024-03-09T10:00:00.000Z')
      })

      // ── Story: APP-TABLES-TIMEZONE-REGRESSION-2 ──
      {
        await test.step('APP-TABLES-TIMEZONE-REGRESSION-2: operator can unify declared timestamp columns on TIMESTAMPTZ without shifting a single instant', async () => {
          // GIVEN: a deployment on a Europe/Paris server — the case that
          // discriminates the default cast from `AT TIME ZONE 'UTC'`. The story
          // moves to a database of its own first, so the pin lands on it.
          await startServerWithSchema({ name: 'test-app' }, { freshDatabase: true })
          await pinDatabaseTimeZone(executeQuery, 'Europe/Paris')
        })

        await test.step('APP-TABLES-TIMEZONE-001 + APP-TABLES-TIMEZONE-010: declared created-at, updated-at and deleted-at are all TIMESTAMPTZ, matching the intrinsic columns', async () => {
          // TABLE IDS 11/12, NOT 1/2 — deliberate, and load-bearing. This test
          // later re-boots the SAME database with `instantAuditApp`, whose single
          // table carries `id: 1`. Sovrium detects a table RENAME by matching
          // table ids across schema versions, so `declared_events` sharing id 1
          // with `events` would make the migration correctly rename it — carrying
          // this step's row into `events` and breaking every row-count and
          // instant assertion downstream. Distinct ids let `declared_events` be
          // dropped as obsolete and `events` be created fresh, which is what the
          // downstream steps describe.
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 11,
                name: 'declared_events',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'created_at', type: 'created-at' },
                  { id: 3, name: 'updated_at', type: 'updated-at' },
                  { id: 4, name: 'deleted_at', type: 'deleted-at' },
                ],
                permissions: { read: 'all' },
              },
              {
                id: 12,
                name: 'intrinsic_events',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                permissions: { read: 'all' },
              },
            ],
          })

          const declared = await executeQuery(
            `SELECT column_name, data_type FROM information_schema.columns
           WHERE table_name = 'declared_events'
             AND column_name IN ('created_at', 'updated_at', 'deleted_at')
           ORDER BY column_name`
          )
          const intrinsic = await executeQuery(
            `SELECT column_name, data_type FROM information_schema.columns
           WHERE table_name = 'intrinsic_events'
             AND column_name IN ('created_at', 'updated_at', 'deleted_at')
           ORDER BY column_name`
          )
          expect(declared.rows).toEqual([
            { column_name: 'created_at', data_type: 'timestamp with time zone' },
            { column_name: 'deleted_at', data_type: 'timestamp with time zone' },
            { column_name: 'updated_at', data_type: 'timestamp with time zone' },
          ])
          expect(declared.rows).toEqual(intrinsic.rows)
        })

        await test.step('APP-TABLES-TIMEZONE-004: a declared created-at survives a session-timezone change as an instant', async () => {
          await executeQuery(
            `INSERT INTO declared_events (title, created_at) VALUES ('Release cut', '2024-01-15 10:30:00+00:00')`
          )
          const utcRead = await executeQuery([
            `SET TIME ZONE 'UTC'`,
            `SELECT created_at, created_at::TEXT AS rendered FROM declared_events WHERE title = 'Release cut'`,
          ])
          const jstRead = await executeQuery([
            `SET TIME ZONE 'Asia/Tokyo'`,
            `SELECT created_at, created_at::TEXT AS rendered FROM declared_events WHERE title = 'Release cut'`,
          ])
          expect(utcRead.rows[0].created_at.toISOString()).toBe('2024-01-15T10:30:00.000Z')
          expect(jstRead.rows[0].created_at.toISOString()).toBe('2024-01-15T10:30:00.000Z')
          // Control: a zoneless column would render identically under both zones
          expect(utcRead.rows[0].rendered).not.toBe(jstRead.rows[0].rendered)
        })

        // The steps above populated `declared_events`, which the app below no
        // longer declares; a boot refuses to drop a populated table.
        await emptyAppTables(executeQuery)

        // Bring an `events` table to the PRE-ADR-025 state and seed it the way a
        // real Paris deployment wrote its rows.
        const naiveOffsetSeconds = await seedPreAdr025NaiveColumn(
          startServerWithSchema,
          executeQuery
        )

        await test.step('APP-TABLES-TIMEZONE-011: gate off leaves the existing timestamp column untouched', async () => {
          await startServerWithSchema(instantAuditApp, { env: { [TIMESTAMPTZ_GATE]: '' } })
          const columnType = await executeQuery(
            `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'events' AND column_name = 'created_at'`
          )
          expect(columnType.rows[0].data_type).toBe('timestamp without time zone')
        })

        await test.step('APP-TABLES-TIMEZONE-012: gate off logs one WARN naming the affected column and the opt-in variable', async () => {
          const databaseUrl = await perTestDatabaseUrl(executeQuery)
          const configPath = await createTempConfigFile(JSON.stringify(instantAuditApp), 'json')
          const captured = await (async () => {
            try {
              return await captureRuntimeOutput(configPath, async () => {}, {
                env: { DATABASE_URL: databaseUrl, [TIMESTAMPTZ_GATE]: '' },
              })
            } finally {
              await cleanupTempConfigFile(configPath)
            }
          })()
          const warnLines = captured.startupOutput
            .split('\n')
            .filter((line) => /created_at/.test(line) && new RegExp(TIMESTAMPTZ_GATE).test(line))
          expect(warnLines).toHaveLength(1)
          expect(warnLines[0]!).toContain('events')
        })

        await test.step('APP-TABLES-TIMEZONE-015: gate on without the non-UTC acknowledgement aborts boot', async () => {
          await expect(
            startServerWithSchema(instantAuditApp, { env: { [TIMESTAMPTZ_GATE]: 'on' } })
          ).rejects.toThrow(/Europe\/Paris/)
          const columnType = await executeQuery(
            `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'events' AND column_name = 'created_at'`
          )
          expect(columnType.rows[0].data_type).toBe('timestamp without time zone')
        })

        await test.step('APP-TABLES-TIMEZONE-014: acknowledged conversion on a Europe/Paris server preserves every instant exactly', async () => {
          // Positive control: the rows really are Paris wall-clock, not UTC
          expect(naiveOffsetSeconds).not.toBe(0)

          await startServerWithSchema(instantAuditApp, {
            env: { [TIMESTAMPTZ_GATE]: 'on', [TIMESTAMPTZ_GATE_ACK_NON_UTC]: '1' },
          })

          const columnType = await executeQuery(
            `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'events' AND column_name = 'created_at'`
          )
          expect(columnType.rows[0].data_type).toBe('timestamp with time zone')

          const preserved = await executeQuery(
            `SELECT id,
                  created_at = truth_at AS instant_preserved,
                  EXTRACT(EPOCH FROM (created_at - truth_at))::float8 AS shift_seconds
           FROM events ORDER BY id`
          )
          expect(preserved.rows).toHaveLength(2)
          for (const row of preserved.rows) {
            expect(row.instant_preserved).toBe(true)
            expect(Number(row.shift_seconds)).toBe(0)
          }
        })

        await test.step('APP-TABLES-TIMEZONE-013: the same conversion on a UTC server also preserves every instant', async () => {
          await pinDatabaseTimeZone(executeQuery, 'UTC')
          await executeQuery(`ALTER TABLE events ALTER COLUMN created_at TYPE TIMESTAMP`)
          await executeQuery(`DELETE FROM events`)
          await executeQuery(
            `INSERT INTO events (title, created_at, truth_at)
           VALUES ('Nightly job', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
          )

          // Re-boot: the gated column conversion runs at boot
          await startServerWithSchema(instantAuditApp, { env: { [TIMESTAMPTZ_GATE]: 'on' } })

          const preserved = await executeQuery(
            `SELECT created_at = truth_at AS instant_preserved,
                  EXTRACT(EPOCH FROM (created_at - truth_at))::float8 AS shift_seconds
           FROM events`
          )
          expect(preserved.rows[0].instant_preserved).toBe(true)
          expect(Number(preserved.rows[0].shift_seconds)).toBe(0)
        })
      }
    }
  )
})
