/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { instantOf } from '@/specs/fixtures/settled-values'

/**
 * E2E Tests for Trigger-Computed Formula Fields, on both engines
 *
 * User Story: US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-TRIGGER-COMPUTED-CROSS-DIALECT
 *
 * ── Why these tests are parameterized by dialect ─────────────────────────────
 *
 * Most formula fields become a `GENERATED ALWAYS AS (...)` column, which both
 * engines compute themselves. TWO classes cannot:
 *
 *   1. **Volatile** formulas — anything reading `CURRENT_DATE`, `NOW()`,
 *      `created_at` or `updated_at`. A generated column must be deterministic
 *      on both engines, so the value has to be written by a trigger instead.
 *   2. **Chained** formulas — a formula referencing another formula field.
 *      Neither engine lets a generated column read another generated column,
 *      so both ends of the chain move to the trigger path.
 *
 * `generateFormulaColumn` detects both and deliberately emits a PLAIN column,
 * on the understanding that a trigger will fill it, on both engines. The DDL-time guard cannot
 * stand in for that trigger: `findUnsupportedFunctions` inspects `name(` call tokens, and bare
 * `CURRENT_DATE` has no parenthesis.
 * The chained case below is deliberately the arithmetic one: it carries no date semantics at all,
 * so a NULL there cannot be explained away as a dialect difference in date handling.
 *
 * Writes go through the records API (the real user path); assertions read the
 * column back with `executeQuery`, which is what the sibling formula specs do
 * and what keeps the assertion independent of the API's response shape.
 */

/**
 * Normalize a `date`-typed column value to `YYYY-MM-DD` on either engine.
 *
 * The two drivers hand back different JavaScript shapes for the same stored
 * value: `bun-sql` materializes a Postgres `DATE` as a local-midnight `Date`
 * instance, while `bun:sqlite` returns the storage literal as a string. Reading
 * both through `toLocaleDateString('en-CA')` — not `toISOString()` — keeps the
 * calendar day intact: `toISOString()` converts to UTC first, so a
 * local-midnight Date west of Greenwich reports the PREVIOUS day. The suite
 * pins `TZ` (see `playwright.config.ts`), and this helper is what makes the
 * assertion correct rather than merely lucky under that pin.
 */
const asCalendarDay = (value: unknown): string =>
  value instanceof Date ? value.toLocaleDateString('en-CA') : String(value ?? '').slice(0, 10)

/** Task table whose `today_stamp` is volatile — it reads CURRENT_DATE. */
const volatileTable = {
  id: 1,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'today_stamp',
      type: 'formula' as const,
      // Volatile: CURRENT_DATE is re-evaluated per row-write, so this can never
      // be a generated column on either engine.
      formula: 'CURRENT_DATE',
      resultType: 'date',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** Order table whose `quadrupled` reads `doubled`, itself a formula field. */
const chainedTable = {
  id: 2,
  name: 'orders',
  fields: [
    { id: 1, name: 'quantity', type: 'number' as const, required: true },
    {
      id: 2,
      name: 'doubled',
      type: 'formula' as const,
      formula: 'quantity * 2',
      resultType: 'number',
    },
    // Chained: reads another formula field, so BOTH ends leave the generated
    // path and must be trigger-computed.
    {
      id: 3,
      name: 'quadrupled',
      type: 'formula' as const,
      formula: 'doubled * 2',
      resultType: 'number',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * Task table whose labels read a DATE as text.
 *
 * `CAST(<date> AS TEXT)` is deterministic on SQLite, but PostgreSQL marks the
 * date-to-text conversion STABLE rather than IMMUTABLE (it follows the session's
 * `DateStyle`), so it can never be a generated column there. The templates that print "20 Nov" from
 * a date spell it this way.
 */
const dateLabelTable = {
  id: 3,
  name: 'deliveries',
  fields: [
    { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'due', type: 'date' as const },
    {
      id: 3,
      name: 'due_day',
      type: 'formula' as const,
      formula: 'substr(CAST(due AS TEXT), 1, 10)',
      resultType: 'string',
    },
    {
      id: 4,
      name: 'due_label',
      type: 'formula' as const,
      formula:
        "CAST(substr(CAST(due AS TEXT), 9, 2) AS INTEGER) || ' ' || CASE substr(CAST(due AS TEXT), 6, 2) WHEN '11' THEN 'Nov' WHEN '12' THEN 'Dec' ELSE '?' END",
      resultType: 'string',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * Session table whose day label reads a DATETIME as text: the same rule, reached through a
 * timestamp.
 */
const datetimeLabelTable = {
  id: 4,
  name: 'sessions',
  fields: [
    { id: 1, name: 'topic', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'starts_at', type: 'datetime' as const },
    {
      id: 3,
      name: 'start_day',
      type: 'formula' as const,
      formula: 'substr(CAST(starts_at AS TEXT), 1, 10)',
      resultType: 'string',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * Comments whose `text` field shares its name with the SQL type `TEXT`.
 *
 * `headline` reads the `text` COLUMN (in `UPPER(text)`) and the `TEXT` TYPE (in
 * `CAST(posted_at AS TEXT)`) in one formula. Reading a datetime as text sends
 * both formulas down the trigger path on PostgreSQL, where field names are
 * qualified as `t.<field>` for the trigger's subquery: the type keyword must be
 * left alone while the column reference is qualified.
 */
const typeNamedFieldTable = {
  id: 6,
  name: 'comments',
  fields: [
    { id: 1, name: 'text', type: 'long-text' as const },
    { id: 2, name: 'posted_at', type: 'datetime' as const },
    {
      id: 3,
      name: 'posted_day',
      type: 'formula' as const,
      formula: 'SUBSTR(CAST(posted_at AS TEXT), 1, 10)',
      resultType: 'string',
    },
    {
      id: 4,
      name: 'headline',
      type: 'formula' as const,
      formula: "UPPER(text) || ' - ' || SUBSTR(CAST(posted_at AS TEXT), 1, 10)",
      resultType: 'string',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * Survey answers whose fields are named `integer` and `numeric`, like the SQL
 * types a formula casts to. `doubled` is itself a formula, so every formula
 * reading it is chained and trigger-computed on both engines.
 */
const castTypeNamedFieldsTable = {
  id: 7,
  name: 'survey_answers',
  fields: [
    { id: 1, name: 'respondent', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'integer', type: 'integer' as const },
    { id: 3, name: 'numeric', type: 'decimal' as const },
    { id: 4, name: 'score', type: 'decimal' as const },
    {
      id: 5,
      name: 'doubled',
      type: 'formula' as const,
      formula: 'score * 2',
      resultType: 'number',
    },
    {
      id: 6,
      name: 'doubled_whole',
      type: 'formula' as const,
      formula: 'CAST(doubled AS INTEGER)',
      resultType: 'number',
    },
    {
      id: 7,
      name: 'doubled_exact',
      type: 'formula' as const,
      formula: 'CAST(doubled AS NUMERIC)',
      resultType: 'number',
    },
    {
      id: 8,
      name: 'weighted',
      type: 'formula' as const,
      formula: 'integer + numeric + doubled',
      resultType: 'number',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * Order lines whose totals are formulas; each scenario boots it, writes lines,
 * then boots the next release of the same table over the same database.
 */
/** A formula field as these scenarios declare it. */
interface FormulaFieldConfig {
  readonly id: number
  readonly name: string
  readonly type: 'formula'
  readonly formula: string
  readonly resultType: 'number' | 'string'
}

const lineItemsTable = (formulas: readonly FormulaFieldConfig[]) => ({
  id: 5,
  name: 'line_items',
  fields: [
    { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'quantity', type: 'integer' as const, required: true },
    { id: 3, name: 'unit_price', type: 'integer' as const, required: true },
    ...formulas,
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
})

/** A plain generated formula: it reads columns only. */
const subtotalField: FormulaFieldConfig = {
  id: 4,
  name: 'subtotal',
  type: 'formula' as const,
  formula: 'quantity * unit_price',
  resultType: 'number',
}

/** Reads `subtotal`, a formula — so it and `subtotal` are trigger-computed. */
const totalDueField = (formula: string): FormulaFieldConfig => ({
  id: 5,
  name: 'total_due',
  type: 'formula' as const,
  formula,
  resultType: 'number',
})

/** A plain generated text formula. */
const codeField: FormulaFieldConfig = {
  id: 6,
  name: 'code',
  type: 'formula' as const,
  formula: 'upper(sku)',
  resultType: 'string',
}

const labelField = (formula: string): FormulaFieldConfig => ({
  id: 7,
  name: 'label',
  type: 'formula' as const,
  formula,
  resultType: 'string',
})

/** A total already trigger-computed, beside a code and a label that are not yet. */
const formulasWithLabel = (label: string): readonly FormulaFieldConfig[] => [
  subtotalField,
  totalDueField('subtotal + 5'),
  codeField,
  labelField(label),
]

interface WrittenRecord {
  readonly fields: Readonly<Record<string, unknown>>
  readonly updatedAt: string
}

const writeLine = async (
  request: { post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }> },
  line: { readonly sku: string; readonly quantity: number; readonly unit_price: number }
): Promise<void> => {
  const response = await request.post('/api/tables/line_items/records', { data: line })
  expect(response.status()).toBe(201)
}

/**
 * A number formula's value compared as a number, leaving `null` as `null` so a
 * value the engine never computed reads as missing rather than as `0`.
 */
const asNumber = (value: unknown): number | null | undefined =>
  value === null || value === undefined ? value : Number(value)

/**
 * Every line as the records API lists it, by SKU. Totals are compared as
 * numbers: a `resultType: number` formula reads as a JSON string on PostgreSQL
 * and as a JSON number on SQLite, which is not what these specs are about.
 */
const readLines = async (request: {
  get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
}): Promise<readonly Record<string, unknown>[]> => {
  const response = await request.get('/api/tables/line_items/records?sort=sku:asc')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
  }
  return body.records.map(({ fields }) => ({
    sku: fields.sku,
    subtotal: asNumber(fields.subtotal),
    total_due: asNumber(fields.total_due),
  }))
}

/** A record's formula values as the records API answers them. */
const readFields = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  path: string
): Promise<Readonly<Record<string, unknown>>> => {
  const response = await request.get(path)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { readonly fields: Readonly<Record<string, unknown>> }
  return body.fields
}

// ============================================================================
// Portable dates — the same day, hour and count on both engines, whatever the
// zone the database sessions run in
// ============================================================================

/** The fixture callbacks the portable-date scenarios boot with. */
interface DialectBoot {
  readonly startServerWithSchema: (
    schema: never,
    options: {
      readonly databaseEngine: 'postgres' | 'sqlite'
      readonly stopPreviousFirst?: boolean
    }
  ) => Promise<unknown>
  readonly executeQuery: (sql: string) => Promise<unknown>
}

/**
 * Boot `app`, then — on PostgreSQL — make every later session of its database
 * run in `zone`, and boot it again so the server's connections are opened in
 * that zone. This is a deployment whose database server (or its operator) set
 * a local `TimeZone`, which PostgreSQL applies to every function a trigger
 * calls unless the function pins its own.
 *
 * SQLite has no session zone: its clock and its date functions read UTC. Its
 * run is the control the expected values are checked against.
 *
 * The server process itself keeps the suite's `TZ`: only the database session
 * moves, so a failure names the formula engine and not the driver.
 */
const bootWithDatabaseZone = async (
  { startServerWithSchema, executeQuery }: DialectBoot,
  app: unknown,
  dialect: 'postgres' | 'sqlite',
  zone: string
): Promise<void> => {
  await startServerWithSchema(app as never, { databaseEngine: dialect })
  if (dialect === 'sqlite') return
  await executeQuery(
    `DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), '${zone}'); END $$`
  )
  // The restart is the premise: the zone reaches connections opened after it.
  await startServerWithSchema(app as never, { databaseEngine: dialect, stopPreviousFirst: true })
}

/**
 * A zone whose calendar day differs from the UTC day at the moment the spec
 * runs, whatever the hour: twelve hours behind UTC before noon UTC, fourteen
 * ahead after it. Europe/Paris differs from UTC only for an hour or two before
 * midnight, so a clock read there proves nothing for most of the day.
 */
const zoneOnAnotherDay = (now: Date): string =>
  now.getUTCHours() < 12 ? 'Etc/GMT+12' : 'Pacific/Kiritimati'

/** The record's fields, read by id through the records API. */
const recordFields = (
  request: Parameters<typeof readFields>[0],
  table: string,
  id: number
): Promise<Readonly<Record<string, unknown>>> =>
  readFields(request, `/api/tables/${table}/records/${id}`)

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

/** A day stamped from the clock. */
const clockTable = {
  id: 6,
  name: 'check_ins',
  fields: [
    { id: 1, name: 'visitor', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'check_in_day',
      type: 'formula' as const,
      formula: 'CURRENT_DATE',
      resultType: 'date',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** Hour labels spelled from the created-at and updated-at stamps. */
const stampTable = {
  id: 12,
  name: 'badges',
  fields: [
    { id: 1, name: 'holder', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'issued_on', type: 'created-at' as const },
    { id: 3, name: 'edited_on', type: 'updated-at' as const },
    {
      id: 4,
      name: 'issue_hour',
      type: 'formula' as const,
      formula: 'substr(CAST(issued_on AS TEXT), 12, 2)',
      resultType: 'string',
    },
    {
      id: 5,
      name: 'edit_hour',
      type: 'formula' as const,
      formula: 'substr(CAST(edited_on AS TEXT), 12, 2)',
      resultType: 'string',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A datetime copied by one formula and read as text by another. */
const slotTable = {
  id: 7,
  name: 'slots',
  fields: [
    { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'starts_at', type: 'datetime' as const },
    {
      id: 3,
      name: 'slot_start',
      type: 'formula' as const,
      formula: 'starts_at',
      resultType: 'datetime',
    },
    {
      id: 4,
      name: 'slot_day',
      type: 'formula' as const,
      formula: 'substr(CAST(slot_start AS TEXT), 1, 10)',
      resultType: 'string',
    },
    {
      id: 5,
      name: 'slot_hour',
      type: 'formula' as const,
      formula: 'substr(CAST(slot_start AS TEXT), 12, 2)',
      resultType: 'string',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * Prospects whose last contact is the first known of three dates, printed as a
 * day: the day they last wrote, else the day they were met, else the day the
 * row was added. The date reaches the CAST through `COALESCE`, not as a bare
 * field name, and its last branch is a stamp.
 */
const prospectTable = {
  id: 13,
  name: 'prospects',
  fields: [
    { id: 1, name: 'company', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'last_heard_on', type: 'date' as const },
    { id: 3, name: 'known_since', type: 'date' as const },
    { id: 4, name: 'added_on', type: 'created-at' as const },
    {
      id: 5,
      name: 'last_touch',
      type: 'formula' as const,
      formula: 'SUBSTR(CAST(COALESCE(last_heard_on, known_since, added_on) AS TEXT), 1, 10)',
      resultType: 'string',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** Memberships whose labels print a date a function chose or moved. */
const membershipTable = {
  id: 14,
  name: 'memberships',
  fields: [
    { id: 1, name: 'member', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'auto_renew', type: 'checkbox' as const },
    { id: 3, name: 'renews_on', type: 'date' as const },
    { id: 4, name: 'ends_on', type: 'date' as const },
    {
      id: 5,
      name: 'next_step_day',
      type: 'formula' as const,
      formula: 'CAST(IF(auto_renew, renews_on, ends_on) AS TEXT)',
      resultType: 'string',
    },
    {
      id: 6,
      name: 'first_day',
      type: 'formula' as const,
      formula: 'CAST(LEAST(renews_on, ends_on) AS TEXT)',
      resultType: 'string',
    },
    {
      id: 7,
      name: 'separate_renewal',
      type: 'formula' as const,
      formula: 'CAST(NULLIF(renews_on, ends_on) AS TEXT)',
      resultType: 'string',
    },
    {
      id: 8,
      name: 'reminder',
      type: 'formula' as const,
      formula: "'Write on ' || add_days(renews_on, -7)",
      resultType: 'string',
    },
    {
      id: 9,
      name: 'headline',
      type: 'formula' as const,
      formula: "COALESCE(renews_on, ends_on) || ' is the next date'",
      resultType: 'string',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** Bookings that set a date beside the stamp of the row, with no text involved. */
const bookingTable = {
  id: 15,
  name: 'bookings',
  fields: [
    { id: 1, name: 'guest', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'starts_on', type: 'date' as const },
    { id: 3, name: 'confirmed_on', type: 'date' as const },
    { id: 4, name: 'booked_at', type: 'created-at' as const },
    {
      id: 5,
      name: 'agreed_on',
      type: 'formula' as const,
      formula: 'COALESCE(confirmed_on, booked_at)',
      resultType: 'date',
    },
    {
      id: 6,
      name: 'stage',
      type: 'formula' as const,
      formula: "CASE WHEN starts_on > booked_at THEN 'upcoming' ELSE 'started' END",
      resultType: 'string',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The UTC day, `YYYY-MM-DD`, of a stamp the records API returns. */
const utcDay = (stamp: unknown): string => instantOf(stamp).toISOString().slice(0, 10)

/** The UTC hour, two digits, of a stamp the records API returns. */
const utcHour = (stamp: unknown): string => instantOf(stamp).toISOString().slice(11, 13)

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-TRIGGER-COMPUTED-CROSS-DIALECT: Trigger-computed formulas', () => {
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-COMPUTED', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-190: a volatile formula column holds a value after insert, not NULL',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a table whose only formula field reads CURRENT_DATE
        await startServerWithSchema(
          { name: 'volatile-formula-app', tables: [volatileTable] },
          { databaseEngine: dialect }
        )

        // WHEN: a record is created through the records API
        const created = await request.post('/api/tables/tasks/records', {
          data: { title: 'Ship the thing' },
        })
        expect(created.status()).toBe(201)

        // THEN: the trigger-computed column carries today's date. A NULL here would be silent: the
        // column exists and the write succeeded, so nothing else in the stack reports a problem.
        const row = await executeQuery('SELECT today_stamp FROM tasks WHERE id = 1')
        expect(row.rowCount).toBe(1)
        expect(asCalendarDay(row.rows[0].today_stamp)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-191: a formula reading another formula computes on both ends of the chain',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: `quadrupled` reads `doubled`, which reads a plain column.
        // No date function anywhere — this is pure arithmetic.
        await startServerWithSchema(
          { name: 'chained-formula-app', tables: [chainedTable] },
          { databaseEngine: dialect }
        )

        // WHEN: a record is created with quantity 5
        const created = await request.post('/api/tables/orders/records', {
          data: { quantity: 5 },
        })
        expect(created.status()).toBe(201)

        // THEN: both links of the chain are computed
        const row = await executeQuery('SELECT doubled, quadrupled FROM orders WHERE id = 1')
        expect(row.rowCount).toBe(1)
        expect(Number(row.rows[0].doubled)).toBe(10)
        expect(Number(row.rows[0].quadrupled)).toBe(20)
      }
    )
  })

  // A formula PostgreSQL refuses as a generated column is computed the way a
  // volatile one is — by the row trigger — instead of aborting the boot. SQLite
  // accepts both formulas; its run is the control that the expected values are right.
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-DATE-AS-TEXT', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-192: a formula reading a date as text boots and computes the same day label on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: labels spelled from a date with CAST(due AS TEXT) and substr —
        // the way the intranet and blog templates print "20 Nov"
        // WHEN: the app boots
        await startServerWithSchema(
          { name: 'date-label-app', tables: [dateLabelTable] },
          { databaseEngine: dialect }
        )

        // AND: a delivery due on 20 November is created
        const created = await request.post('/api/tables/deliveries/records', {
          data: { reference: 'DL-2041', due: '2026-11-20' },
        })
        expect(created.status()).toBe(201)

        // THEN: both labels read the day, identically on both engines
        const fields = await readFields(request, '/api/tables/deliveries/records/1')
        expect(fields.due_day).toBe('2026-11-20')
        expect(fields.due_label).toBe('20 Nov')

        // WHEN: the delivery moves to 5 December
        const moved = await request.patch('/api/tables/deliveries/records/1', {
          data: { due: '2026-12-05' },
        })
        expect(moved.status()).toBe(200)

        // THEN: the labels follow the new date rather than keeping the old one
        const after = await readFields(request, '/api/tables/deliveries/records/1')
        expect(after.due_day).toBe('2026-12-05')
        expect(after.due_label).toBe('5 Dec')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-193: a formula reading a datetime as text boots and computes the same day on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a day label spelled from a datetime with CAST(starts_at AS TEXT),
        // the way the events template prints a session's day
        // WHEN: the app boots
        await startServerWithSchema(
          { name: 'datetime-label-app', tables: [datetimeLabelTable] },
          { databaseEngine: dialect }
        )

        // AND: a session starting at 14:00 UTC on 30 September is created
        const created = await request.post('/api/tables/sessions/records', {
          data: { topic: 'Quarterly planning', starts_at: '2026-09-30T14:00:00.000Z' },
        })
        expect(created.status()).toBe(201)

        // THEN: the label reads that day on both engines
        const fields = await readFields(request, '/api/tables/sessions/records/1')
        expect(fields.start_day).toBe('2026-09-30')
      }
    )
  })

  // A date can reach a text conversion through a function — COALESCE, IF, LEAST,
  // NULLIF, add_days — or meet a stamp with no text at all. SQLite computes each
  // of these; PostgreSQL refuses each as a generated column, because the
  // conversion follows the session's settings, so the row trigger computes them
  // there, as it does a CAST or a `||` directly on a field name (-192, -193).
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-DATE-THROUGH-FUNCTION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-270: a formula printing the first known of two dates and a created-at stamp boots, and stores the same ten characters on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        const storedTouch = async (id: number): Promise<unknown> => {
          const row = await executeQuery(`SELECT last_touch FROM prospects WHERE id = ${id}`)
          return row.rows[0].last_touch
        }

        // GIVEN: prospects whose last contact is the first known of three dates, on
        // a database whose sessions run in a zone where it is another day
        await bootWithDatabaseZone(
          { startServerWithSchema, executeQuery },
          { name: 'prospects-app', tables: [prospectTable] },
          dialect,
          zoneOnAnotherDay(new Date())
        )

        // WHEN: one prospect wrote, one was only met, and one was just added
        const wrote = await createRecord(request, 'prospects', {
          company: 'Halvorsen Joinery',
          last_heard_on: '2026-10-05',
          known_since: '2026-09-01',
        })
        const met = await createRecord(request, 'prospects', {
          company: 'Atelier Brume',
          known_since: '2026-09-01',
        })
        const added = await createRecord(request, 'prospects', { company: 'Northgate Dental' })

        // THEN: each stores the text of its own day, ten characters and no more
        expect(await storedTouch(wrote)).toBe('2026-10-05')
        expect(await storedTouch(met)).toBe('2026-09-01')
        const addedOn = utcDay((await recordFields(request, 'prospects', added)).added_on)
        expect(await storedTouch(added)).toBe(addedOn)

        // WHEN: the date that was read goes, and the prospect just added writes
        const cleared = await request.patch(`/api/tables/prospects/records/${wrote}`, {
          data: { last_heard_on: null },
        })
        expect(cleared.status()).toBe(200)
        const answered = await request.patch(`/api/tables/prospects/records/${added}`, {
          data: { last_heard_on: '2026-11-12' },
        })
        expect(answered.status()).toBe(200)

        // THEN: each reads its next known date, stored and answered alike
        expect(await storedTouch(wrote)).toBe('2026-09-01')
        expect(await storedTouch(added)).toBe('2026-11-12')
        expect((await recordFields(request, 'prospects', added)).last_touch).toBe('2026-11-12')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-271: a formula printing a date that IF, LEAST, NULLIF, COALESCE or add_days chose or moved boots and reads the same on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: memberships whose labels print a date a function chose or moved
        await startServerWithSchema(
          { name: 'memberships-app', tables: [membershipTable] },
          { databaseEngine: dialect }
        )

        // WHEN: a member who renews is recorded
        const id = await createRecord(request, 'memberships', {
          member: 'Camille Durand',
          auto_renew: true,
          renews_on: '2026-11-20',
          ends_on: '2026-12-31',
        })

        // THEN: every label prints its day the same way on both engines
        const fields = await recordFields(request, 'memberships', id)
        expect(fields.next_step_day).toBe('2026-11-20')
        expect(fields.first_day).toBe('2026-11-20')
        expect(fields.separate_renewal).toBe('2026-11-20')
        expect(fields.reminder).toBe('Write on 2026-11-13')
        expect(fields.headline).toBe('2026-11-20 is the next date')

        // WHEN: she stops renewing, and the renewal falls on the last day
        const stopped = await request.patch(`/api/tables/memberships/records/${id}`, {
          data: { auto_renew: false, renews_on: '2027-01-15', ends_on: '2027-01-15' },
        })
        expect(stopped.status()).toBe(200)

        // THEN: the labels follow, and the renewal that is not separate is blank
        const after = await recordFields(request, 'memberships', id)
        expect(after.next_step_day).toBe('2027-01-15')
        expect(after.separate_renewal ?? null).toBeNull()
        expect(after.reminder).toBe('Write on 2027-01-08')
        expect(after.headline).toBe('2027-01-15 is the next date')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-272: a formula falling back from a date to a created-at stamp, or comparing the two, boots and reads the UTC day on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: bookings that set a date beside the stamp of the row, on a database
        // whose sessions run in a zone where it is another day
        const now = new Date()
        await bootWithDatabaseZone(
          { startServerWithSchema, executeQuery },
          { name: 'bookings-app', tables: [bookingTable] },
          dialect,
          zoneOnAnotherDay(now)
        )

        // WHEN: one booking is confirmed for a far day, and one starts today,
        // the UTC day, with no confirmation
        const later = await createRecord(request, 'bookings', {
          guest: 'Inès Moreau',
          starts_on: '2099-07-01',
          confirmed_on: '2026-10-05',
        })
        const today = await createRecord(request, 'bookings', {
          guest: 'Ahmed Benali',
          starts_on: now.toISOString().slice(0, 10),
        })

        // THEN: the first was agreed on its confirmation day and is upcoming
        const confirmed = await recordFields(request, 'bookings', later)
        expect(String(confirmed.agreed_on).slice(0, 10)).toBe('2026-10-05')
        expect(confirmed.stage).toBe('upcoming')

        // AND: the second was agreed the UTC day it was booked and has started
        const walkIn = await recordFields(request, 'bookings', today)
        expect(String(walkIn.agreed_on).slice(0, 10)).toBe(utcDay(walkIn.booked_at))
        expect(walkIn.stage).toBe('started')
      }
    )
  })

  // A field may be named after a SQL type (`text`, `integer`, `numeric`): the
  // name is valid and stays valid. On PostgreSQL the trigger path qualifies
  // every field name of a formula as `t.<field>`, and leaves the type after `AS` in a CAST alone.
  // SQLite needs no such qualifying; its run is the control that the expected values are right.
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-TYPE-NAMED-FIELDS', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-268: a formula casting to TEXT computes on create and on update when the table has a field named text, and still reads that field',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a comments table with a field named `text`, a day label read
        // from a datetime cast as TEXT, and a headline reading both the `text`
        // field and the cast
        await startServerWithSchema(
          { name: 'type-named-field-app', tables: [typeNamedFieldTable] },
          { databaseEngine: dialect }
        )

        // WHEN: a comment posted on 30 November is created
        const created = await request.post('/api/tables/comments/records', {
          data: { text: 'Shipping moved to Monday', posted_at: '2026-11-30T10:00:00.000Z' },
        })

        // THEN: it is stored, the day label reads the day, and the headline
        // reads the `text` field's value, not the type name
        expect(created.status()).toBe(201)
        const fields = await readFields(request, '/api/tables/comments/records/1')
        expect(fields.posted_day).toBe('2026-11-30')
        expect(fields.headline).toBe('SHIPPING MOVED TO MONDAY - 2026-11-30')

        // WHEN: the comment is edited and moved to 2 December
        const edited = await request.patch('/api/tables/comments/records/1', {
          data: { text: 'Shipping moved to Wednesday', posted_at: '2026-12-02T09:30:00.000Z' },
        })

        // THEN: the update succeeds and both formulas are recomputed
        expect(edited.status()).toBe(200)
        const after = await readFields(request, '/api/tables/comments/records/1')
        expect(after.posted_day).toBe('2026-12-02')
        expect(after.headline).toBe('SHIPPING MOVED TO WEDNESDAY - 2026-12-02')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-269: a formula casting to INTEGER or NUMERIC computes when the table has fields named integer and numeric, and a formula reading those fields uses their values',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: survey answers with fields named `integer` and `numeric`, and
        // chained formulas casting a score to INTEGER and to NUMERIC beside
        // one that adds the two fields
        await startServerWithSchema(
          { name: 'cast-type-named-fields-app', tables: [castTypeNamedFieldsTable] },
          { databaseEngine: dialect }
        )

        // WHEN: an answer scoring 3.5, with 4 and 1.25 in the two fields, is created
        const created = await request.post('/api/tables/survey_answers/records', {
          data: { respondent: 'Camille Durand', integer: 4, numeric: 1.25, score: 3.5 },
        })

        // THEN: it is stored and each cast reads the doubled score, while the
        // sum reads the two fields' values
        expect(created.status()).toBe(201)
        const fields = await readFields(request, '/api/tables/survey_answers/records/1')
        expect(Number(fields.doubled_whole)).toBe(7)
        expect(Number(fields.doubled_exact)).toBe(7)
        expect(Number(fields.weighted)).toBe(12.25)

        // WHEN: the score is corrected to 4.5
        const corrected = await request.patch('/api/tables/survey_answers/records/1', {
          data: { score: 4.5 },
        })

        // THEN: the update succeeds and the formulas follow the new score
        expect(corrected.status()).toBe(200)
        const after = await readFields(request, '/api/tables/survey_answers/records/1')
        expect(Number(after.doubled_whole)).toBe(9)
        expect(Number(after.doubled_exact)).toBe(9)
        expect(Number(after.weighted)).toBe(14.25)
      }
    )
  })

  // A trigger fills a trigger-computed column when a row is WRITTEN. So the migration that
  // introduces or edits such a formula computes it for every existing row, on both engines; and the
  // write response carries the values the triggers computed, because SQLite's RETURNING reports the
  // row as it was before its AFTER triggers ran.
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-EXISTING-ROWS', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-194: a trigger-computed formula added to a table that holds rows is computed for every existing row',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: an order-lines table whose subtotal is a plain generated formula,
        // with two lines already written
        await startServerWithSchema(
          { name: 'order-lines-app', tables: [lineItemsTable([subtotalField])] },
          { databaseEngine: dialect }
        )
        await writeLine(request, { sku: 'pen-01', quantity: 2, unit_price: 10 })
        await writeLine(request, { sku: 'pad-02', quantity: 3, unit_price: 7 })

        // WHEN: the next release adds a total that reads the subtotal — a
        // formula reading a formula, so both move to the trigger path
        await startServerWithSchema(
          {
            name: 'order-lines-app',
            tables: [lineItemsTable([subtotalField, totalDueField('subtotal + 5')])],
          },
          { databaseEngine: dialect }
        )

        // THEN: both existing lines read their total, and keep their subtotal
        const lines = await readLines(request)
        expect(lines).toEqual([
          { sku: 'pad-02', subtotal: 21, total_due: 26 },
          { sku: 'pen-01', subtotal: 20, total_due: 25 },
        ])
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-195: editing a trigger-computed formula recomputes every existing row',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: totals computed with a flat shipping fee of 5, on two lines
        await startServerWithSchema(
          {
            name: 'order-lines-app',
            tables: [lineItemsTable([subtotalField, totalDueField('subtotal + 5')])],
          },
          { databaseEngine: dialect }
        )
        await writeLine(request, { sku: 'pen-01', quantity: 2, unit_price: 10 })
        await writeLine(request, { sku: 'pad-02', quantity: 3, unit_price: 7 })

        // WHEN: the fee rises to 8 in the next release
        await startServerWithSchema(
          {
            name: 'order-lines-app',
            tables: [lineItemsTable([subtotalField, totalDueField('subtotal + 8')])],
          },
          { databaseEngine: dialect }
        )

        // THEN: the lines already in the table read the new total, not the old one
        const lines = await readLines(request)
        expect(lines).toEqual([
          { sku: 'pad-02', subtotal: 21, total_due: 29 },
          { sku: 'pen-01', subtotal: 20, total_due: 28 },
        ])
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-196: editing a generated formula into one that reads another formula recomputes every existing row and keeps the other formulas',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a product code (upper-cased SKU) and a label spelled from the raw
        // SKU — both plain generated formulas — beside a total that is already
        // trigger-computed, on one existing line
        await startServerWithSchema(
          {
            name: 'order-lines-app',
            tables: [lineItemsTable(formulasWithLabel("sku || ' x' || quantity"))],
          },
          { databaseEngine: dialect }
        )
        await writeLine(request, { sku: 'pen-01', quantity: 2, unit_price: 10 })
        const before = await readFields(request, '/api/tables/line_items/records/1')
        expect(before.label).toBe('pen-01 x2')
        expect(asNumber(before.total_due)).toBe(25)

        // WHEN: the label is edited to read the code instead — a formula reading
        // a formula, so both columns leave the generated path
        await startServerWithSchema(
          {
            name: 'order-lines-app',
            tables: [lineItemsTable(formulasWithLabel("code || ' x' || quantity"))],
          },
          { databaseEngine: dialect }
        )

        // THEN: the existing line reads the new label, and every other formula
        // keeps its value through the move
        const after = await readFields(request, '/api/tables/line_items/records/1')
        expect(after.label).toBe('PEN-01 x2')
        expect(after.code).toBe('PEN-01')
        expect(asNumber(after.subtotal)).toBe(20)
        expect(asNumber(after.total_due)).toBe(25)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-197: the create and update responses carry the values the triggers computed, as a read right after does',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a total that reads the subtotal, so both are trigger-computed
        await startServerWithSchema(
          {
            name: 'order-lines-app',
            tables: [lineItemsTable([subtotalField, totalDueField('subtotal + 5')])],
          },
          { databaseEngine: dialect }
        )

        // WHEN: a line is created
        const created = await request.post('/api/tables/line_items/records', {
          data: { sku: 'pen-01', quantity: 2, unit_price: 10 },
        })
        expect(created.status()).toBe(201)
        const createdBody = (await created.json()) as WrittenRecord

        // THEN: the response already carries the computed totals
        expect(asNumber(createdBody.fields.subtotal)).toBe(20)
        expect(asNumber(createdBody.fields.total_due)).toBe(25)

        // WHEN: its quantity is raised to 4
        const patched = await request.patch('/api/tables/line_items/records/1', {
          data: { quantity: 4 },
        })
        expect(patched.status()).toBe(200)
        const patchedBody = (await patched.json()) as WrittenRecord

        // THEN: the response is the record a read returns right after — its
        // recomputed totals and its new modification time
        const read = await request.get('/api/tables/line_items/records/1')
        const readBody = (await read.json()) as WrittenRecord
        expect(asNumber(patchedBody.fields.total_due)).toBe(45)
        expect(patchedBody.fields).toEqual(readBody.fields)
        expect(patchedBody.updatedAt).toBe(readBody.updatedAt)
      }
    )

    // A database an earlier binary left behind (FORMULA-198). -194 and -195 recompute the rows when
    // the CONFIG changes a trigger-computed formula; a newer formula engine on an unchanged config
    // leaves the checksum matching. So (DEC-247 point 5) the engine stores a formula-engine version
    // beside the schema checksum — `formula_engine_version`, an integer on the checksum table's
    // singleton row — and a boot finding it older than the binary's (or absent: the state the
    // column's migration leaves) recomputes every formula column once, firing no automation and
    // leaving `updated_at` alone.
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-198: a database stamped by an older formula engine has every formula recomputed once at the next boot, with no automation run and no updated_at moved',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        const checksumTable =
          dialect === 'postgres' ? 'system.schema_checksum' : 'system_schema_checksum'
        const app = {
          name: 'order-lines-app',
          tables: [
            lineItemsTable([subtotalField, totalDueField('subtotal + 5')]),
            {
              id: 6,
              name: 'line_audit',
              fields: [{ id: 1, name: 'sku', type: 'single-line-text' as const }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
          ],
          automations: [
            {
              name: 'audit-line-changes',
              trigger: {
                type: 'record' as const,
                table: 'line_items',
                events: ['update' as const],
              },
              actions: [
                {
                  name: 'audit',
                  type: 'record' as const,
                  operator: 'create' as const,
                  props: { table: 'line_audit', data: { sku: '{{trigger.data.record.sku}}' } },
                },
              ],
            },
          ],
        }

        // GIVEN: two lines whose totals the current engine computed
        await startServerWithSchema(app as never, { databaseEngine: dialect })
        await writeLine(request, { sku: 'pen-01', quantity: 2, unit_price: 10 })
        await writeLine(request, { sku: 'pad-02', quantity: 3, unit_price: 7 })

        // AND: the state an earlier binary leaves — one total never computed,
        // one stale — written below every trigger, as that binary's rows were
        if (dialect === 'postgres') {
          await executeQuery([
            'ALTER TABLE line_items DISABLE TRIGGER USER',
            "UPDATE line_items SET total_due = NULL WHERE sku = 'pen-01'",
            "UPDATE line_items SET total_due = 99 WHERE sku = 'pad-02'",
            'ALTER TABLE line_items ENABLE TRIGGER USER',
          ])
        } else {
          await executeQuery([
            "UPDATE line_items SET total_due = NULL WHERE sku = 'pen-01'",
            "UPDATE line_items SET total_due = 99 WHERE sku = 'pad-02'",
          ])
        }
        const before = await executeQuery('SELECT sku, updated_at FROM line_items ORDER BY sku')

        // AND: the database is stamped by an older formula engine
        await executeQuery(
          `UPDATE ${checksumTable} SET formula_engine_version = 0 WHERE id = 'singleton'`
        )

        // WHEN: the same config boots again, on a binary whose formula engine is newer
        await startServerWithSchema(app as never, { databaseEngine: dialect })

        // THEN: every total reads what its formula computes
        expect(await readLines(request)).toEqual([
          { sku: 'pad-02', subtotal: 21, total_due: 26 },
          { sku: 'pen-01', subtotal: 20, total_due: 25 },
        ])

        // AND: no row's updated_at moved, and no update automation ran
        const after = await executeQuery('SELECT sku, updated_at FROM line_items ORDER BY sku')
        expect(after.rows).toEqual(before.rows)
        const audit = await executeQuery('SELECT COUNT(*) AS n FROM line_audit')
        expect(Number(audit.rows[0].n)).toBe(0)

        // AND: the stamp now names the running engine, so the recompute ran once
        const stamp = await executeQuery(
          `SELECT formula_engine_version FROM ${checksumTable} WHERE id = 'singleton'`
        )
        expect(Number(stamp.rows[0].formula_engine_version)).toBeGreaterThan(0)

        // WHEN: a value goes stale again below the triggers, and the app boots
        // once more with the stamp current
        if (dialect === 'postgres') {
          await executeQuery([
            'ALTER TABLE line_items DISABLE TRIGGER USER',
            "UPDATE line_items SET total_due = NULL WHERE sku = 'pen-01'",
            'ALTER TABLE line_items ENABLE TRIGGER USER',
          ])
        } else {
          await executeQuery("UPDATE line_items SET total_due = NULL WHERE sku = 'pen-01'")
        }
        await startServerWithSchema(app as never, { databaseEngine: dialect })

        // THEN: nothing is recomputed — the stamp is current and the config
        // unchanged, so the boot takes its fast path
        const lines = await readLines(request)
        expect(lines.find((line) => line.sku === 'pen-01')?.total_due).toBeNull()
      }
    )
  })

  // A formula a trigger computes on PostgreSQL runs in the session's time
  // zone unless its function pins one, while SQLite reads UTC. So every such function pins UTC,
  // whether the formula reads a date field, the clock or the created-at and updated-at stamps, or
  // answers a datetime. The portable date functions answer in UTC on both engines by construction.
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-UTC-SESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-200: a CURRENT_DATE formula reads the UTC day on both engines, whatever zone the database sessions run in',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: a check-in table whose day is CURRENT_DATE, on a database whose
        // sessions run in a zone that is on another calendar day than UTC right now
        const before = new Date()
        await bootWithDatabaseZone(
          { startServerWithSchema, executeQuery },
          { name: 'front-desk-app', tables: [clockTable] },
          dialect,
          zoneOnAnotherDay(before)
        )

        // WHEN: a visitor checks in
        const id = await createRecord(request, 'check_ins', { visitor: 'Inès Moreau' })
        const after = new Date()

        // THEN: the day is the UTC day of the write — the day SQLite's clock
        // reads — and not the day of the database's zone
        const row = await executeQuery(`SELECT check_in_day FROM check_ins WHERE id = ${id}`)
        const utcDays = [before, after].map((instant) => instant.toISOString().slice(0, 10))
        expect(utcDays).toContain(asCalendarDay(row.rows[0].check_in_day))
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-201: a formula reading the created-at or updated-at stamp as text reads its UTC hour on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: hour labels spelled from the created-at and updated-at stamps,
        // on a database whose sessions run in Europe/Paris (one or two hours
        // ahead of UTC, so its hour never matches the UTC hour).
        await bootWithDatabaseZone(
          { startServerWithSchema, executeQuery },
          { name: 'badge-office-app', tables: [stampTable] },
          dialect,
          'Europe/Paris'
        )

        // WHEN: a badge is issued, and then edited
        const id = await createRecord(request, 'badges', { holder: 'Ahmed Benali' })
        const edited = await request.patch(`/api/tables/badges/records/${id}`, {
          data: { holder: 'Ahmed Benali (badge 14)' },
        })
        expect(edited.status()).toBe(200)

        // THEN: each label reads the stamp's hour in UTC, as SQLite stores it
        const fields = await recordFields(request, 'badges', id)
        expect(fields.issue_hour).toBe(utcHour(fields.issued_on))
        expect(fields.edit_hour).toBe(utcHour(fields.edited_on))
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-202: a formula reading another formula whose result is a datetime reads its UTC day and hour on both engines, across midnight UTC',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: `slot_start` copies a datetime and the labels read it as text,
        // on a database whose sessions run in Europe/Paris
        await bootWithDatabaseZone(
          { startServerWithSchema, executeQuery },
          { name: 'room-booking-app', tables: [slotTable] },
          dialect,
          'Europe/Paris'
        )

        // WHEN: a slot starts at 23:30 UTC on 31 March — already 1 April, 01:30, in Paris
        const id = await createRecord(request, 'slots', {
          label: 'Late review',
          starts_at: '2026-03-31T23:30:00.000Z',
        })

        // THEN: the labels read the UTC day and hour, as SQLite does
        const fields = await recordFields(request, 'slots', id)
        expect(fields.slot_day).toBe('2026-03-31')
        expect(fields.slot_hour).toBe('23')
      }
    )
  })

  // ============================================================================
  // @regression — the whole trigger-computed surface, on both engines
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION: trigger-computed formulas fill on insert and refill on update',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        test.setTimeout(120_000)

        await test.step('Boot an app carrying both a volatile and a chained formula', async () => {
          await startServerWithSchema(
            { name: 'formula-trigger-regression', tables: [volatileTable, chainedTable] },
            { databaseEngine: dialect }
          )
        })

        await test.step('APP-TABLES-FIELD-TYPES-FORMULA-190: insert populates the volatile column, not NULL', async () => {
          const created = await request.post('/api/tables/tasks/records', {
            data: { title: 'First' },
          })
          expect(created.status()).toBe(201)
          const row = await executeQuery('SELECT today_stamp FROM tasks WHERE id = 1')
          expect(row.rowCount).toBe(1)
          expect(asCalendarDay(row.rows[0].today_stamp)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        })

        await test.step('APP-TABLES-FIELD-TYPES-FORMULA-191: insert populates BOTH links of the formula chain', async () => {
          const created = await request.post('/api/tables/orders/records', {
            data: { quantity: 3 },
          })
          expect(created.status()).toBe(201)
          const row = await executeQuery('SELECT doubled, quadrupled FROM orders WHERE id = 1')
          expect(Number(row.rows[0].doubled)).toBe(6)
          expect(Number(row.rows[0].quadrupled)).toBe(12)
        })

        await test.step('Update RECOMPUTES the chain rather than leaving the old value', async () => {
          const patched = await request.patch('/api/tables/orders/records/1', {
            data: { quantity: 10 },
          })
          expect(patched.status()).toBe(200)

          const row = await executeQuery('SELECT doubled, quadrupled FROM orders WHERE id = 1')
          expect(Number(row.rows[0].doubled)).toBe(20)
          expect(Number(row.rows[0].quadrupled)).toBe(40)
        })

        // ── Story: APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION-2 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION-2: a developer prints dates as labels and the app boots on either engine — Boot an app whose labels read a date and a datetime as text', async () => {
            await startServerWithSchema(
              { name: 'date-label-regression', tables: [dateLabelTable, datetimeLabelTable] },
              { freshDatabase: true, databaseEngine: dialect }
            )
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-192: the date labels compute and follow an update', async () => {
            const created = await request.post('/api/tables/deliveries/records', {
              data: { reference: 'DL-2041', due: '2026-11-20' },
            })
            expect(created.status()).toBe(201)
            const fields = await readFields(request, '/api/tables/deliveries/records/1')
            expect(fields.due_day).toBe('2026-11-20')
            expect(fields.due_label).toBe('20 Nov')

            const moved = await request.patch('/api/tables/deliveries/records/1', {
              data: { due: '2026-12-05' },
            })
            expect(moved.status()).toBe(200)
            const after = await readFields(request, '/api/tables/deliveries/records/1')
            expect(after.due_label).toBe('5 Dec')
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-193: the datetime label computes the day', async () => {
            const created = await request.post('/api/tables/sessions/records', {
              data: { topic: 'Quarterly planning', starts_at: '2026-09-30T14:00:00.000Z' },
            })
            expect(created.status()).toBe(201)
            const fields = await readFields(request, '/api/tables/sessions/records/1')
            expect(fields.start_day).toBe('2026-09-30')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION-3 ──
        {
          const release = (formulas: readonly FormulaFieldConfig[], freshDatabase = false) =>
            startServerWithSchema(
              { name: 'order-lines-regression', tables: [lineItemsTable(formulas)] },
              { freshDatabase, databaseEngine: dialect }
            )

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION-3: a developer evolves the formulas of a table that already holds rows, release after release — Boot the first release and write two lines', async () => {
            await release([subtotalField, codeField, labelField("sku || ' x' || quantity")], true)
            await writeLine(request, { sku: 'pen-01', quantity: 2, unit_price: 10 })
            await writeLine(request, { sku: 'pad-02', quantity: 3, unit_price: 7 })
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-194: a total added in the next release reaches both existing lines', async () => {
            await release([
              subtotalField,
              codeField,
              labelField("sku || ' x' || quantity"),
              totalDueField('subtotal + 5'),
            ])
            expect(await readLines(request)).toEqual([
              { sku: 'pad-02', subtotal: 21, total_due: 26 },
              { sku: 'pen-01', subtotal: 20, total_due: 25 },
            ])
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-195: an edited total is recomputed on both existing lines', async () => {
            await release([
              subtotalField,
              codeField,
              labelField("sku || ' x' || quantity"),
              totalDueField('subtotal + 8'),
            ])
            expect(await readLines(request)).toEqual([
              { sku: 'pad-02', subtotal: 21, total_due: 29 },
              { sku: 'pen-01', subtotal: 20, total_due: 28 },
            ])
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-196: a label edited to read the code is recomputed, and the code survives', async () => {
            await release([
              subtotalField,
              codeField,
              labelField("code || ' x' || quantity"),
              totalDueField('subtotal + 8'),
            ])
            const fields = await readFields(request, '/api/tables/line_items/records/1')
            expect(fields.label).toBe('PEN-01 x2')
            expect(fields.code).toBe('PEN-01')
            expect(asNumber(fields.total_due)).toBe(28)
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-197: the write responses carry what the triggers computed', async () => {
            const created = await request.post('/api/tables/line_items/records', {
              data: { sku: 'ink-03', quantity: 1, unit_price: 4 },
            })
            expect(created.status()).toBe(201)
            const createdBody = (await created.json()) as WrittenRecord & { readonly id: string }
            expect(asNumber(createdBody.fields.total_due)).toBe(12)

            const patched = await request.patch(
              `/api/tables/line_items/records/${createdBody.id}`,
              {
                data: { quantity: 2 },
              }
            )
            expect(patched.status()).toBe(200)
            const patchedBody = (await patched.json()) as WrittenRecord
            const read = (await (
              await request.get(`/api/tables/line_items/records/${createdBody.id}`)
            ).json()) as WrittenRecord
            expect(asNumber(patchedBody.fields.total_due)).toBe(16)
            expect(patchedBody.fields).toEqual(read.fields)
            expect(patchedBody.updatedAt).toBe(read.updatedAt)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION-4 ──
        {
          const { checksumTable, app } =
            await test.step('APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION-4: an operator upgrades a deployment whose previous binary left formula values unset, and the next boot fills them', async () => {
              const checksumTable =
                dialect === 'postgres' ? 'system.schema_checksum' : 'system_schema_checksum'
              const app = {
                name: 'order-lines-regression',
                tables: [lineItemsTable([subtotalField, totalDueField('subtotal + 5')])],
              }
              await startServerWithSchema(app, { freshDatabase: true, databaseEngine: dialect })
              await writeLine(request, { sku: 'pen-01', quantity: 2, unit_price: 10 })
              return { checksumTable, app }
            })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-198: a total an older formula engine never computed is filled at the next boot, once', async () => {
            if (dialect === 'postgres') {
              await executeQuery([
                'ALTER TABLE line_items DISABLE TRIGGER USER',
                'UPDATE line_items SET total_due = NULL',
                'ALTER TABLE line_items ENABLE TRIGGER USER',
              ])
            } else {
              await executeQuery('UPDATE line_items SET total_due = NULL')
            }
            const before = await executeQuery('SELECT updated_at FROM line_items')
            await executeQuery(
              `UPDATE ${checksumTable} SET formula_engine_version = 0 WHERE id = 'singleton'`
            )
            // Re-boot: the engine-version catch-up fills the totals at boot
            await startServerWithSchema(app, { databaseEngine: dialect })
            expect(await readLines(request)).toEqual([
              { sku: 'pen-01', subtotal: 20, total_due: 25 },
            ])
            expect((await executeQuery('SELECT updated_at FROM line_items')).rows).toEqual(
              before.rows
            )
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-FORMULA-UTC-SESSION ──
        {
          const before = new Date()
          const utcSessionApp = {
            name: 'utc-session-regression',
            tables: [
              clockTable,
              stampTable,
              slotTable,
              prospectTable,
              membershipTable,
              bookingTable,
            ],
          }

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-UTC-SESSION: date formulas read UTC whatever zone the database sessions run in — Boot the clock, stamp, slot and computed-date tables on a database in another zone', async () => {
            await startServerWithSchema(utcSessionApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            if (dialect === 'postgres') {
              await executeQuery(
                `DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), '${zoneOnAnotherDay(before)}'); END $$`
              )
              await startServerWithSchema(utcSessionApp, {
                databaseEngine: dialect,
                stopPreviousFirst: true,
              })
            }
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-200: a CURRENT_DATE formula reads the UTC day', async () => {
            const id = await createRecord(request, 'check_ins', { visitor: 'Inès Moreau' })
            const after = new Date()
            const row = await executeQuery(`SELECT check_in_day FROM check_ins WHERE id = ${id}`)
            const utcDays = [before, after].map((instant) => instant.toISOString().slice(0, 10))
            expect(utcDays).toContain(asCalendarDay(row.rows[0].check_in_day))
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-201: the created-at and updated-at stamps read as text give their UTC hour', async () => {
            const id = await createRecord(request, 'badges', { holder: 'Ahmed Benali' })
            const edited = await request.patch(`/api/tables/badges/records/${id}`, {
              data: { holder: 'Ahmed Benali (badge 14)' },
            })
            expect(edited.status()).toBe(200)
            const fields = await recordFields(request, 'badges', id)
            expect(fields.issue_hour).toBe(utcHour(fields.issued_on))
            expect(fields.edit_hour).toBe(utcHour(fields.edited_on))
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-202: a formula over a datetime-result formula reads its UTC day and hour', async () => {
            const id = await createRecord(request, 'slots', {
              label: 'Late review',
              starts_at: '2026-03-31T23:30:00.000Z',
            })
            const fields = await recordFields(request, 'slots', id)
            expect(fields.slot_day).toBe('2026-03-31')
            expect(fields.slot_hour).toBe('23')
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-270: the first known of two dates and a created-at stamp prints as the same ten characters', async () => {
            const met = await createRecord(request, 'prospects', {
              company: 'Atelier Brume',
              known_since: '2026-09-01',
            })
            const added = await createRecord(request, 'prospects', { company: 'Northgate Dental' })
            expect((await recordFields(request, 'prospects', met)).last_touch).toBe('2026-09-01')
            const fields = await recordFields(request, 'prospects', added)
            expect(fields.last_touch).toBe(utcDay(fields.added_on))

            const answered = await request.patch(`/api/tables/prospects/records/${added}`, {
              data: { last_heard_on: '2026-11-12' },
            })
            expect(answered.status()).toBe(200)
            expect((await recordFields(request, 'prospects', added)).last_touch).toBe('2026-11-12')
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-271: a date that IF, LEAST, NULLIF, COALESCE or add_days chose or moved prints the same', async () => {
            const id = await createRecord(request, 'memberships', {
              member: 'Camille Durand',
              auto_renew: true,
              renews_on: '2026-11-20',
              ends_on: '2026-12-31',
            })
            const fields = await recordFields(request, 'memberships', id)
            expect(fields.next_step_day).toBe('2026-11-20')
            expect(fields.first_day).toBe('2026-11-20')
            expect(fields.separate_renewal).toBe('2026-11-20')
            expect(fields.reminder).toBe('Write on 2026-11-13')
            expect(fields.headline).toBe('2026-11-20 is the next date')

            const stopped = await request.patch(`/api/tables/memberships/records/${id}`, {
              data: { auto_renew: false, renews_on: '2027-01-15', ends_on: '2027-01-15' },
            })
            expect(stopped.status()).toBe(200)
            const after = await recordFields(request, 'memberships', id)
            expect(after.next_step_day).toBe('2027-01-15')
            expect(after.separate_renewal ?? null).toBeNull()
            expect(after.reminder).toBe('Write on 2027-01-08')
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-272: a date beside a created-at stamp reads the UTC day', async () => {
            const later = await createRecord(request, 'bookings', {
              guest: 'Inès Moreau',
              starts_on: '2099-07-01',
              confirmed_on: '2026-10-05',
            })
            const today = await createRecord(request, 'bookings', {
              guest: 'Ahmed Benali',
              starts_on: new Date().toISOString().slice(0, 10),
            })
            const confirmed = await recordFields(request, 'bookings', later)
            expect(String(confirmed.agreed_on).slice(0, 10)).toBe('2026-10-05')
            expect(confirmed.stage).toBe('upcoming')
            const walkIn = await recordFields(request, 'bookings', today)
            expect(String(walkIn.agreed_on).slice(0, 10)).toBe(utcDay(walkIn.booked_at))
            expect(walkIn.stage).toBe('started')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-FORMULA-TYPE-NAMED-FIELDS ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-TYPE-NAMED-FIELDS: a developer names fields after SQL types and the formulas casting to those types still compute — Boot the comments and survey answers tables', async () => {
            await startServerWithSchema(
              {
                name: 'type-named-fields-regression',
                tables: [typeNamedFieldTable, castTypeNamedFieldsTable],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-268: a CAST to TEXT computes beside a field named text, on create and on update', async () => {
            const created = await request.post('/api/tables/comments/records', {
              data: { text: 'Shipping moved to Monday', posted_at: '2026-11-30T10:00:00.000Z' },
            })
            expect(created.status()).toBe(201)
            const fields = await readFields(request, '/api/tables/comments/records/1')
            expect(fields.posted_day).toBe('2026-11-30')
            expect(fields.headline).toBe('SHIPPING MOVED TO MONDAY - 2026-11-30')

            const edited = await request.patch('/api/tables/comments/records/1', {
              data: { text: 'Shipping moved to Wednesday', posted_at: '2026-12-02T09:30:00.000Z' },
            })
            expect(edited.status()).toBe(200)
            const after = await readFields(request, '/api/tables/comments/records/1')
            expect(after.posted_day).toBe('2026-12-02')
            expect(after.headline).toBe('SHIPPING MOVED TO WEDNESDAY - 2026-12-02')
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-269: CASTs to INTEGER and NUMERIC compute beside fields named integer and numeric', async () => {
            const created = await request.post('/api/tables/survey_answers/records', {
              data: { respondent: 'Camille Durand', integer: 4, numeric: 1.25, score: 3.5 },
            })
            expect(created.status()).toBe(201)
            const fields = await readFields(request, '/api/tables/survey_answers/records/1')
            expect(Number(fields.doubled_whole)).toBe(7)
            expect(Number(fields.doubled_exact)).toBe(7)
            expect(Number(fields.weighted)).toBe(12.25)

            const corrected = await request.patch('/api/tables/survey_answers/records/1', {
              data: { score: 4.5 },
            })
            expect(corrected.status()).toBe(200)
            const after = await readFields(request, '/api/tables/survey_answers/records/1')
            expect(Number(after.doubled_whole)).toBe(9)
            expect(Number(after.doubled_exact)).toBe(9)
            expect(Number(after.weighted)).toBe(14.25)
          })
        }
      }
    )
  })
})
