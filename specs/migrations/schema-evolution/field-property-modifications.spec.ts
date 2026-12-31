/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Field Property Modifications
 *
 * Source: src/domain/models/app/table/index.ts (Effect Schema)
 *
 * SCOPE — edits that change what a column ACCEPTS: a CHECK constraint, a default,
 * an enum option set, a NOT NULL flag, and the `ALTER COLUMN … TYPE … USING` DDL
 * Postgres emits for a type change (MIGRATION-MODIFY-TYPE-001..006). Plus the
 * negative case: a DISPLAY-only property must emit no DDL at all.
 *
 * MIGRATION-MODIFY-TYPE-007..013 — the cross-dialect pre-flight that SCANS existing
 * rows and REFUSES a boot when a value cannot be converted (DEC-108) — is in
 * `field-type-changes-over-populated-rows.spec.ts`
 * (US-MIGRATIONS-SCHEMA-EVOLUTION-TYPE-PREFLIGHT). It is a different capability
 * with its own decision record: emitting the right DDL for a type change, versus
 * deciding whether the existing DATA can survive one.
 *
 * The @regression tests are split (-1/-2/-3/-4/-5/-7): regression coverage is
 * validated COLLECTIVELY across a file's @regression tests.
 */

// Each step works against a fresh public schema. The consolidated regression
// reuses one test database, so we drop user tables/views between steps to
// avoid cross-step schema collisions (the per-step schemas are intentionally
// incompatible). Auth/system schemas are untouched.
const resetPublicSchema = async (executeQuery: (queries: string[]) => Promise<unknown>) => {
  await executeQuery([
    `DROP SCHEMA IF EXISTS public CASCADE`,
    `CREATE SCHEMA public`,
    `GRANT ALL ON SCHEMA public TO public`,
    `TRUNCATE system.schema_checksum`,
  ])
}

/**
 * Currency field where only the display-only `thousandsSeparator` varies —
 * nothing here touches the column shape (`precision` is pinned).
 */
/**
 * A one-column-under-test table, shared by the SQLite rebuild specs and their
 * regression sibling.
 *
 * Both the app name and the table id are parameters because the regression's
 * steps share ONE SQLite database (`resetPublicSchema` is `DROP SCHEMA public`,
 * Postgres-only) and `detectTableRenames` matches on `table.id` — reusing an id
 * across steps reads as a rename of the previous step's table and aborts the
 * migration trying to drop its columns as obsolete.
 */
const notesSchema = (appName: string, tableId: number, required: boolean) => ({
  name: appName,
  tables: [
    {
      id: tableId,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'body',
          type: 'long-text' as const,
          ...(required ? { required: true } : {}),
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/**
 * Two columns under test, so the pre-flight's COLUMN SCOPE is observable.
 *
 * `amount` changes type; `note` never does. A rebuild triggered by `amount`
 * must copy `note` verbatim without scanning it — otherwise the guard degrades
 * into "no table containing awkward text may ever be rebuilt".
 */
const separatorSchema = (name: string, thousandsSeparator?: 'comma' | 'space') => ({
  name,
  tables: [
    {
      id: 1,
      name: 'accounts',
      fields: [
        { id: 1, name: 'holder', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'balance',
          type: 'currency' as const,
          currency: 'USD' as const,
          precision: 0,
          ...(thousandsSeparator ? { thousandsSeparator } : {}),
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/**
 * The b-tree root page backing a SQLite table — its physical identity, and the
 * SQLite analogue of the `regclass::oid` the Postgres sibling below reads.
 *
 * A recreate builds a new table and renames it into place, so the root page
 * moves; leaving the table alone keeps it fixed. That makes this a DIRECT test
 * of "was the table rebuilt".
 *
 * `PRAGMA schema_version` is deliberately NOT used. It counts every schema
 * change, and a full migration pass unconditionally re-stamps each table's
 * `updated_at` trigger (`DROP TRIGGER IF EXISTS` + `CREATE TRIGGER` — see
 * `generateUpdatedAtTriggers`), so it reads 2 for ANY config edit. An unchanged
 * boot reads 0 only because an identical config matches the stored schema
 * checksum and skips migration altogether — so "unchanged boot" is not a valid
 * baseline for "edited config", and comparing the two asserts that a full
 * migration pass emits zero DDL, which is false for reasons unrelated to this
 * behaviour. The root page moves only on the recreate.
 */
const sqliteTableRootPage = async (
  executeQuery: (q: string) => Promise<{ rows: Record<string, unknown>[] }>,
  tableName: string
): Promise<number> => {
  const result = await executeQuery(
    `SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = '${tableName}'`
  )
  return Number(result.rows[0]?.['rootpage'])
}

/**
 * An editorial status, `draft` or `published` — and `scheduled` too once the
 * calendar is edited (MIGRATION-MODIFY-OPTIONS-005).
 */
const publicationStatus = (edited: boolean) => ({
  id: 2,
  name: 'status',
  type: 'single-select' as const,
  options: edited ? ['draft', 'scheduled', 'published'] : ['draft', 'published'],
})

/** An editorial calendar: articles, newsletters and podcasts, before or after one edit. */
const calendarApp = (edited: boolean) => ({
  name: 'editorial-calendar',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        publicationStatus(edited),
        // The same edit adds a summary to articles…
        ...(edited ? [{ id: 3, name: 'summary', type: 'long-text' as const }] : []),
      ],
    },
    {
      id: 2,
      name: 'newsletters',
      fields: [
        // …and renames a newsletter's title to `headline`, under its id
        {
          id: 1,
          name: edited ? 'headline' : 'title',
          type: 'single-line-text' as const,
          required: true,
        },
        publicationStatus(edited),
      ],
    },
    {
      // Control: the same new option, with nothing else edited on the table
      id: 3,
      name: 'podcasts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        publicationStatus(edited),
      ],
    },
  ],
})

/**
 * MIGRATION-MODIFY-TYPE-014/-015: a `single-attachment` column is `VARCHAR(255)`
 * until a top-level form references it, which turns on `storeMetadata` and makes
 * it `JSONB`. -014's two boots differ ONLY by that form; -015's second boot also
 * adds a `body` column to the same table, the shape of a real deploy.
 */
const attachmentMessagesApp = ({
  withForm,
  withBody = false,
}: {
  readonly withForm: boolean
  readonly withBody?: boolean
}) => ({
  name: 'attachment-form-app',
  buckets: [{ name: 'media' as const }],
  tables: [
    {
      id: 14,
      name: 'messages',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
        { id: 6, name: 'attachment', type: 'single-attachment' as const, bucket: 'media' },
        ...(withBody ? [{ id: 7, name: 'body', type: 'long-text' as const }] : []),
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  ...(withForm
    ? {
        forms: [
          {
            id: 1,
            name: 'compose',
            title: 'Compose',
            submitTo: { table: 'messages' },
            fields: [
              { kind: 'table-field' as const, column: 'subject', required: true },
              { kind: 'table-field' as const, column: 'attachment' },
            ],
          },
        ],
      }
    : {}),
})

/** MIGRATION-MODIFY-DEFAULT-004, shared by the @spec and the SQLite regression. */
async function expectReleasedNowDefaultMigratesOnce({
  startServerWithSchema,
  executeQuery,
  request,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery'> & {
  readonly request: APIRequestContext
}): Promise<void> {
  // GIVEN: a guestbook on SQLite whose signing time defaults to $now
  const guestbook = {
    name: 'guestbook',
    tables: [
      {
        id: 1,
        name: 'entries',
        fields: [
          { id: 1, name: 'author', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'signed_at', type: 'datetime' as const, default: '$now' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      },
    ],
  }
  await startServerWithSchema(guestbook, { databaseEngine: 'sqlite', freshDatabase: true })

  // AND: the column's stored default is the text itself, as an earlier version wrote it,
  // and one entry was already written with that text
  const created = String(
    (await executeQuery(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'entries'`))
      .rows[0]?.['sql']
  )
  const released = created.replace(
    /("?signed_at"?\s+\w+[^,]*?)DEFAULT\s+\([^)]*\)+/i,
    "$1DEFAULT '$$now'"
  )
  expect(released).toContain(`DEFAULT '$now'`)
  await executeQuery([
    'ALTER TABLE entries RENAME TO entries_before',
    released,
    'INSERT INTO entries SELECT * FROM entries_before',
    'DROP TABLE entries_before',
    `INSERT INTO entries (author, signed_at) VALUES ('Ines Garnier', '$now')`,
  ])

  // WHEN: this version starts on the same data
  await startServerWithSchema(guestbook, { databaseEngine: 'sqlite' })

  // THEN: an entry written without its time takes the moment of writing
  const before = Date.now()
  const written = await request.post('/api/tables/entries/records', {
    data: { fields: { author: 'Malo Garnier' } },
  })
  expect(written.status(), await written.text()).toBe(201)
  const stamped = await executeQuery(`SELECT signed_at FROM entries WHERE author = 'Malo Garnier'`)
  const instant = Date.parse(String(stamped.rows[0]?.['signed_at']))
  expect(Number.isNaN(instant)).toBe(false)
  expect(instant).toBeGreaterThanOrEqual(before - 60_000)

  // AND: the entry already holding the text is left as it is
  const kept = await executeQuery(`SELECT signed_at FROM entries WHERE author = 'Ines Garnier'`)
  expect(kept.rows[0]?.['signed_at']).toBe('$now')

  // WHEN: it starts once more on the same data
  const migrated = await sqliteTableRootPage(executeQuery, 'entries')
  const migratedSql = (
    await executeQuery(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'entries'`)
  ).rows[0]?.['sql']
  await startServerWithSchema(guestbook, { databaseEngine: 'sqlite' })

  // THEN: nothing changes: the table is not rebuilt and its definition is the same
  expect(await sqliteTableRootPage(executeQuery, 'entries')).toBe(migrated)
  expect(
    (await executeQuery(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'entries'`))
      .rows[0]?.['sql']
  ).toBe(migratedSql)
  expect((await executeQuery('SELECT COUNT(*) AS n FROM entries')).rows[0]?.['n']).toBe(2)
}

/** An org chart whose people hold a grade and link to their manager (MIGRATION-MODIFY-CONSTRAINTS-005). */
const orgChart = (maxGrade: number) => ({
  name: 'org-chart',
  tables: [
    {
      id: 1,
      name: 'people',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const },
        { id: 2, name: 'grade', type: 'integer' as const, min: 1, max: maxGrade },
        {
          id: 3,
          name: 'manager',
          type: 'relationship' as const,
          relatedTable: 'people',
          relationType: 'many-to-one' as const,
          onDelete: 'set-null' as const,
        },
      ],
    },
  ],
})

/** A roadmap whose items have a kind and link to their parent item (MIGRATION-MODIFY-OPTIONS-006). */
const roadmap = (kinds: readonly string[]) => ({
  name: 'roadmap',
  tables: [
    {
      id: 1,
      name: 'items',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'kind',
          type: 'single-select' as const,
          options: kinds.map((kind) => ({ value: kind, label: kind })),
        },
        {
          id: 3,
          name: 'parent',
          type: 'relationship' as const,
          relatedTable: 'items',
          relationType: 'many-to-one' as const,
          onDelete: 'set-null' as const,
        },
      ],
    },
  ],
})

/** Leads with an optional choice, a required one and a list, on a table that allows destructive changes. */
const leads = (options: { kind: string[]; stage: string[]; tags: string[] }) => ({
  name: 'leads-app',
  tables: [
    {
      id: 1,
      name: 'leads',
      allowDestructive: true,
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'kind', type: 'single-select' as const, options: options.kind },
        {
          id: 3,
          name: 'stage',
          type: 'single-select' as const,
          options: options.stage,
          required: true,
          default: 'New',
        },
        { id: 4, name: 'tags', type: 'multi-select' as const, options: options.tags },
      ],
    },
  ],
})

/** The entries of a stored list, whatever the engine returns. */
const entries = (tags: unknown): unknown => (typeof tags === 'string' ? JSON.parse(tags) : tags)

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/** A list as `dialect` writes it in a statement. */
const listIn =
  (dialect: 'sqlite' | 'postgres') =>
  (...names: readonly string[]): string =>
    dialect === 'postgres'
      ? `ARRAY[${names.map((name) => `'${name}'`).join(', ')}]`
      : `'${JSON.stringify(names)}'`

/**
 * MIGRATION-MODIFY-OPTIONS-007, on both engines in turn, each on a fresh database.
 * Named `expect*` deliberately: it holds the criterion's assertions.
 */
const expectRemovedOptionsCleared = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const list = listIn(dialect)
    // GIVEN: a lead holding `Call`, `Won` and `Red`, and one holding none of them
    await startServerWithSchema(
      leads({ kind: ['Email', 'Call'], stage: ['New', 'Won'], tags: ['Red', 'Blue'] }),
      { databaseEngine: dialect, freshDatabase: true }
    )
    await executeQuery([
      `INSERT INTO leads (company, kind, stage, tags) VALUES ('Halden', 'Call', 'Won', ${list('Red', 'Blue')})`,
      `INSERT INTO leads (company, kind, stage, tags) VALUES ('Okonjo', 'Email', 'New', ${list('Blue')})`,
    ])

    // WHEN: those three options are removed from a table that allows destructive changes
    await startServerWithSchema(leads({ kind: ['Email'], stage: ['New'], tags: ['Blue'] }), {
      databaseEngine: dialect,
    })

    // THEN: the optional one is empty, the required one takes the default, and the
    // list keeps its other entry; the second lead is untouched
    const rows = await executeQuery('SELECT company, kind, stage, tags FROM leads ORDER BY id')
    expect(
      rows.rows.map((row) => [row.company, row.kind ?? null, row.stage, entries(row.tags)]),
      dialect
    ).toEqual([
      ['Halden', null, 'New', ['Blue']],
      ['Okonjo', 'Email', 'New', ['Blue']],
    ])

    // AND: the removed option is refused from now on
    await expect(
      executeQuery(`INSERT INTO leads (company, kind, stage) VALUES ('Lefort', 'Call', 'New')`),
      dialect
    ).rejects.toThrow(/constraint/i)
  }
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-PROPERTIES: Field Property Modifications', () => {
  test(
    'MIGRATION-MODIFY-CONSTRAINTS-001: should alter table add constraint check with range validation',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with price field (NUMERIC), no constraints
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'price', type: 'decimal', required: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO products (name, price) VALUES ('Widget', 50.00), ('Gadget', 150.00)`,
      ])

      // WHEN: min/max constraint added (price >= 0 AND price <= 10000)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'price',
                type: 'decimal',
                required: true,
                min: 0,
                max: 10_000,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ADD CONSTRAINT CHECK with range validation

      // Valid values within range are accepted
      const validInsert = await executeQuery(
        `INSERT INTO products (name, price) VALUES ('Test Product', 500.00) RETURNING price`
      )
      expect(parseFloat(validInsert.price)).toBe(500)

      // Value below minimum rejected
      await expect(async () => {
        await executeQuery(`INSERT INTO products (name, price) VALUES ('Negative Price', -10.00)`)
      }).rejects.toThrow(/violates check constraint/i)

      // Value above maximum rejected
      await expect(async () => {
        await executeQuery(`INSERT INTO products (name, price) VALUES ('Too Expensive', 15000.00)`)
      }).rejects.toThrow(/violates check constraint/i)
    }
  )

  test(
    'MIGRATION-MODIFY-CONSTRAINTS-002: should drop old check constraint, add new check with updated max',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'inventory' with quantity field, existing constraint (quantity >= 0 AND quantity <= 100)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'inventory',
            fields: [
              { id: 2, name: 'item', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'quantity',
                type: 'integer',
                required: true,
                min: 0,
                max: 100,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO inventory (item, quantity) VALUES ('Screws', 50), ('Bolts', 75)`,
      ])

      // WHEN: max constraint increased from 100 to 1000
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'inventory',
            fields: [
              { id: 2, name: 'item', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'quantity',
                type: 'integer',
                required: true,
                min: 0,
                max: 1000,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: DROP old CHECK constraint, ADD new CHECK with updated max

      // Value above old max (100) but below new max (1000) now accepted
      const validInsert = await executeQuery(
        `INSERT INTO inventory (item, quantity) VALUES ('Nails', 500) RETURNING quantity`
      )
      expect(validInsert.quantity).toBe(500)

      // Value at new max boundary accepted
      const maxInsert = await executeQuery(
        `INSERT INTO inventory (item, quantity) VALUES ('Washers', 1000) RETURNING quantity`
      )
      expect(maxInsert.quantity).toBe(1000)

      // Value above new max rejected
      await expect(async () => {
        await executeQuery(`INSERT INTO inventory (item, quantity) VALUES ('Excess', 1500)`)
      }).rejects.toThrow(/violates check constraint/i)
    }
  )

  test(
    'MIGRATION-MODIFY-CONSTRAINTS-003: should migration fails due to invalid existing data (negative age)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' with age field (INTEGER), no constraint, existing rows with age = -5
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'age', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO users (name, age) VALUES ('Valid User', 25), ('Invalid User', -5)`,
      ])

      // WHEN: min constraint added (age >= 0)
      // THEN: Migration fails due to invalid existing data (negative age)
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'age', type: 'integer', min: 0 },
              ],
            },
          ],
        })
      }).rejects.toThrow(/violates check constraint|invalid existing data/i)

      // Existing invalid data remains unchanged (migration rolled back)
      const invalidUser = await executeQuery(`SELECT age FROM users WHERE name = 'Invalid User'`)
      expect(invalidUser.age).toBe(-5)
    }
  )

  test(
    'MIGRATION-MODIFY-CONSTRAINTS-004: should alter table drop constraint removes validation',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' with discount field, existing constraint (discount >= 0 AND discount <= 100)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'orders',
            fields: [
              {
                id: 2,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              },
              {
                id: 3,
                name: 'discount',
                type: 'integer',
                required: true,
                min: 0,
                max: 100,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO orders (order_number, discount) VALUES ('ORD-001', 10), ('ORD-002', 50)`,
      ])

      // WHEN: constraint removed from schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'orders',
            fields: [
              {
                id: 2,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              },
              { id: 3, name: 'discount', type: 'integer', required: true }, // No min/max constraints
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE DROP CONSTRAINT removes validation

      // Value above old max (100) now accepted
      const aboveOldMax = await executeQuery(
        `INSERT INTO orders (order_number, discount) VALUES ('ORD-003', 150) RETURNING discount`
      )
      expect(aboveOldMax.discount).toBe(150)

      // Negative value now accepted (was previously >= 0)
      const negativeValue = await executeQuery(
        `INSERT INTO orders (order_number, discount) VALUES ('ORD-004', -25) RETURNING discount`
      )
      expect(negativeValue.discount).toBe(-25)
    }
  )

  test(
    'MIGRATION-MODIFY-CONSTRAINTS-005: should rebuild a PostgreSQL table that links to itself when a range check changes, keeping its links and never naming the temporary table',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a PostgreSQL org chart whose people hold a grade from 1 to 10 and
      // link to their manager, a manager's departure deleting nobody
      // (`set-null`); one manager, two reports
      await startServerWithSchema(orgChart(10), { databaseEngine: 'postgres' })
      await executeQuery([
        "INSERT INTO people (id, full_name, grade) VALUES (1, 'Ingrid Solberg', 9)",
        "INSERT INTO people (id, full_name, grade, manager) VALUES (2, 'Tomas Reyes', 6, 1), (3, 'Mei Chen', 7, 1)",
      ])

      // WHEN: the grade scale widens to 12, a change of the column's check that
      // rebuilds the table, and the app starts again on the same database
      await startServerWithSchema(orgChart(12), { databaseEngine: 'postgres' })

      // THEN: the boot completes and the widened range holds
      const promoted = await executeQuery(
        "INSERT INTO people (full_name, grade, manager) VALUES ('Aisha Okafor', 12, 1) RETURNING grade"
      )
      expect(promoted.grade).toBe(12)
      await expect(
        executeQuery("INSERT INTO people (full_name, grade) VALUES ('Out of scale', 13)")
      ).rejects.toThrow(/violates check constraint/i)

      // AND: every person keeps their manager
      const people = await executeQuery('SELECT id, manager FROM people WHERE id <= 3 ORDER BY id')
      expect(people.rows.map((row) => [Number(row.id), row.manager ?? null])).toEqual([
        [1, null],
        [2, 1],
        [3, 1],
      ])

      // AND: the link is a foreign key to the table itself, with its onDelete
      // rule, and no constraint is named after the temporary table
      const constraints = await executeQuery(
        "SELECT conname, contype, confrelid::regclass::text AS target, confdeltype FROM pg_constraint WHERE conrelid = 'people'::regclass ORDER BY conname"
      )
      expect(
        constraints.rows
          .filter((row) => row.contype === 'f')
          .map((row) => [row.conname, row.target, row.confdeltype])
      ).toEqual([['people_manager_fkey', 'people', 'n']])
      expect(
        constraints.rows
          .map((row) => String(row.conname))
          .filter((name) => name.includes('migration_temp'))
      ).toEqual([])
    }
  )

  test(
    "MIGRATION-MODIFY-DEFAULT-001: should alter table alter column set default 'medium'",
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'tasks' with priority field (TEXT), no default value
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'priority', type: 'long-text' }, // TEXT → long-text
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO tasks (title, priority) VALUES ('Task 1', 'high')`,
        `INSERT INTO tasks (title, priority) VALUES ('Task 2', 'low')`,
      ])

      // WHEN: default value 'medium' added to schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'priority', type: 'long-text', default: 'medium' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN SET DEFAULT 'medium'

      // Column has default value
      const defaultCheck = await executeQuery(
        `SELECT column_default FROM information_schema.columns WHERE table_name='tasks' AND column_name='priority'`
      )
      expect(defaultCheck.column_default).toContain('medium')

      // New rows get default value
      await executeQuery(`INSERT INTO tasks (title) VALUES ('Task 3')`)
      const newTask = await executeQuery(`SELECT priority FROM tasks WHERE title = 'Task 3'`)
      expect(newTask.priority).toBe('medium')

      // Existing data unchanged
      const existingTask = await executeQuery(`SELECT priority FROM tasks WHERE title = 'Task 1'`)
      expect(existingTask.priority).toBe('high')
    }
  )

  test(
    "MIGRATION-MODIFY-DEFAULT-002: should alter table alter column set default 'pending' (replaces old default)",
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with status field, existing default 'draft'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'status', type: 'long-text', default: 'draft' }, // TEXT → long-text
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([`INSERT INTO products (name) VALUES ('Product A')`])

      // WHEN: default value changed from 'draft' to 'pending'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'status', type: 'long-text', default: 'pending' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN SET DEFAULT 'pending' (replaces old default)

      // New default is 'pending'
      const defaultCheck = await executeQuery(
        `SELECT column_default FROM information_schema.columns WHERE table_name='products' AND column_name='status'`
      )
      expect(defaultCheck.column_default).toContain('pending')

      // New rows get new default
      await executeQuery(`INSERT INTO products (name) VALUES ('Product B')`)
      const newProduct = await executeQuery(`SELECT status FROM products WHERE name = 'Product B'`)
      expect(newProduct.status).toBe('pending')

      // Existing row keeps old value (was 'draft')
      const existingProduct = await executeQuery(
        `SELECT status FROM products WHERE name = 'Product A'`
      )
      expect(existingProduct.status).toBe('draft')
    }
  )

  test(
    'MIGRATION-MODIFY-DEFAULT-003: should alter table alter column drop default',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' with a placed_at field, existing default NOW() (not `created_at`,
      // the engine's own creation date, which keeps its default whatever the field declares)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              {
                id: 2,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              },
              { id: 3, name: 'placed_at', type: 'datetime', required: true, default: 'NOW()' }, // TIMESTAMPTZ → datetime
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([`INSERT INTO orders (order_number) VALUES ('ORD-001')`])

      // WHEN: default value removed from schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              {
                id: 2,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              },
              { id: 3, name: 'placed_at', type: 'datetime', required: true }, // No default
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN DROP DEFAULT

      // Column no longer has default
      const defaultCheck = await executeQuery(
        `SELECT column_default FROM information_schema.columns WHERE table_name='orders' AND column_name='placed_at'`
      )
      expect(defaultCheck.column_default).toBeNull()

      // Inserting without value requires explicit value or fails
      await expect(async () => {
        await executeQuery(`INSERT INTO orders (order_number) VALUES ('ORD-002')`)
      }).rejects.toThrow(/null value|violates not-null/i)

      // Explicit value still works
      const explicitInsert = await executeQuery(
        `INSERT INTO orders (order_number, placed_at) VALUES ('ORD-003', '2024-01-15T10:00:00Z') RETURNING placed_at`
      )
      expect(explicitInsert.placed_at).toBeDefined()
    }
  )

  test(
    'MIGRATION-MODIFY-OPTIONS-001: should drop check constraint, add new check with additional value',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'tasks' with status field (enum: 'pending', 'in_progress', 'completed')
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'status',
                type: 'single-select',
                options: ['pending', 'in_progress', 'completed'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO tasks (title, status) VALUES ('Task 1', 'pending'), ('Task 2', 'completed')`,
      ])

      // WHEN: new option 'archived' added to enum
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'status',
                type: 'single-select',
                options: ['pending', 'in_progress', 'completed', 'archived'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: DROP CHECK constraint, ADD new CHECK with additional value

      // New option 'archived' is now valid
      const newStatus = await executeQuery(
        `INSERT INTO tasks (title, status) VALUES ('Task 3', 'archived') RETURNING status`
      )
      expect(newStatus.status).toBe('archived')

      // Original options still valid
      const originalStatus = await executeQuery(
        `INSERT INTO tasks (title, status) VALUES ('Task 4', 'in_progress') RETURNING status`
      )
      expect(originalStatus.status).toBe('in_progress')

      // Invalid option still rejected
      await expect(async () => {
        await executeQuery(`INSERT INTO tasks (title, status) VALUES ('Task 5', 'invalid')`)
      }).rejects.toThrow(/violates check constraint/i)
    }
  )

  test(
    'MIGRATION-MODIFY-OPTIONS-002: should drop check constraint, add new check without removed value',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with category field (enum: 'electronics', 'clothing', 'books', 'furniture'), no rows use 'furniture'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'category',
                type: 'single-select',
                options: ['electronics', 'clothing', 'books', 'furniture'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO products (name, category) VALUES ('Laptop', 'electronics'), ('Shirt', 'clothing')`,
      ])

      // WHEN: option 'furniture' removed from enum
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'category',
                type: 'single-select',
                options: ['electronics', 'clothing', 'books'], // 'furniture' removed
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: DROP CHECK constraint, ADD new CHECK without removed value

      // Removed option 'furniture' now rejected
      await expect(async () => {
        await executeQuery(`INSERT INTO products (name, category) VALUES ('Chair', 'furniture')`)
      }).rejects.toThrow(/violates check constraint/i)

      // Remaining options still valid
      const validCategory = await executeQuery(
        `INSERT INTO products (name, category) VALUES ('Novel', 'books') RETURNING category`
      )
      expect(validCategory.category).toBe('books')

      // Existing data preserved
      const existingProduct = await executeQuery(
        `SELECT category FROM products WHERE name = 'Laptop'`
      )
      expect(existingProduct.category).toBe('electronics')
    }
  )

  test(
    'MIGRATION-MODIFY-OPTIONS-003: should migration fails with data validation error (existing data uses removed option)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' with priority field (enum: 'low', 'medium', 'high'), existing rows use 'medium'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              {
                id: 2,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              },
              {
                id: 3,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO orders (order_number, priority) VALUES ('ORD-001', 'low'), ('ORD-002', 'medium')`,
      ])

      // WHEN: attempting to remove option 'medium' from enum
      // THEN: Migration fails with data validation error (existing data uses removed option)
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [
                {
                  id: 2,
                  name: 'order_number',
                  type: 'single-line-text',
                  required: true,
                },
                {
                  id: 3,
                  name: 'priority',
                  type: 'single-select',
                  options: ['low', 'high'], // 'medium' removed but data exists
                },
              ],
            },
          ],
        })
      }).rejects.toThrow(/violates check constraint|data validation|existing data/i)

      // Original data unchanged (migration rolled back)
      const existingOrder = await executeQuery(
        `SELECT priority FROM orders WHERE order_number = 'ORD-002'`
      )
      expect(existingOrder.priority).toBe('medium')
    }
  )

  test(
    'MIGRATION-MODIFY-OPTIONS-004: should add check constraint with jsonb validation expression',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'preferences' with tags field (JSONB array)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'preferences',
            fields: [
              { id: 2, name: 'user_id', type: 'integer', required: true },
              {
                id: 3,
                name: 'tags',
                type: 'multi-select',
                options: ['work', 'personal'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO preferences (user_id, tags) VALUES (1, ARRAY['work', 'personal'])`,
      ])

      // WHEN: validation rule added requiring each tag to match pattern ^[a-z]+$
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'preferences',
            fields: [
              { id: 2, name: 'user_id', type: 'integer', required: true },
              {
                id: 3,
                name: 'tags',
                type: 'multi-select',
                options: ['work', 'personal', 'urgent', 'later'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ADD CHECK constraint with JSONB validation expression

      // Valid tags accepted
      const validTags = await executeQuery(
        `UPDATE preferences SET tags = ARRAY['work', 'urgent'] WHERE user_id = 1 RETURNING tags`
      )
      expect(validTags.tags).toEqual(['work', 'urgent'])

      // Invalid tag format rejected (uppercase, special chars)
      await expect(async () => {
        await executeQuery(
          `INSERT INTO preferences (user_id, tags) VALUES (2, ARRAY['Work', 'URGENT'])`
        )
      }).rejects.toThrow(/violates check constraint/i)
    }
  )

  test(
    'MIGRATION-MODIFY-OPTIONS-005: should accept a new option when the same edit also adds or renames another field, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: an editorial calendar (`calendarApp`) whose articles,
      // newsletters and podcasts are each `draft` or `published`
      const outcomes: Record<string, string> = {}
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        await startServerWithSchema(calendarApp(false), { databaseEngine })
        await createAuthenticatedAdmin({ email: `nadia.${databaseEngine}@press.example` })
        const firstArticle = await request.post('/api/tables/articles/records', {
          data: { title: 'Spring catalogue launch', status: 'published' },
        })
        const firstNewsletter = await request.post('/api/tables/newsletters/records', {
          data: { title: 'March digest', status: 'published' },
        })
        expect(firstArticle.status(), `${databaseEngine}: the first article is stored`).toBe(201)
        expect(firstNewsletter.status(), `${databaseEngine}: the first newsletter is stored`).toBe(
          201
        )

        // WHEN: one edit adds the `scheduled` option to both tables, adds a
        // summary to articles and renames a newsletter's title, and the app reboots
        await startServerWithSchema(calendarApp(true), { databaseEngine })
        await createAuthenticatedAdmin({ email: `nadia.${databaseEngine}.2@press.example` })
        const article = await request.post('/api/tables/articles/records', {
          data: { title: 'Autumn collection preview', status: 'scheduled' },
        })
        const newsletter = await request.post('/api/tables/newsletters/records', {
          data: { headline: 'September digest', status: 'scheduled' },
        })
        const podcast = await request.post('/api/tables/podcasts/records', {
          data: { title: 'Episode 12: the print shop', status: 'scheduled' },
        })
        for (const [edit, response] of [
          ['add-field', article],
          ['rename-field', newsletter],
          ['options-only', podcast],
        ] as const) {
          outcomes[`${databaseEngine}:${edit}`] =
            response.status() === 201
              ? 'accepted'
              : `answered ${response.status()}: ${(await response.text()).slice(0, 160)}`
        }
      }

      // THEN: an article and a newsletter may be `scheduled`, whatever else the
      // edit changed on their table, on both engines — as a podcast may, whose
      // table only gained the option (the control)
      expect(outcomes).toEqual({
        'sqlite:add-field': 'accepted',
        'sqlite:rename-field': 'accepted',
        'sqlite:options-only': 'accepted',
        'postgres:add-field': 'accepted',
        'postgres:rename-field': 'accepted',
        'postgres:options-only': 'accepted',
      })
    }
  )

  test(
    'MIGRATION-MODIFY-OPTIONS-006: should rebuild a PostgreSQL table that links to itself when an unused option is removed, keeping every row, every link and the onDelete rule',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a PostgreSQL roadmap whose items are a `kind` (initiative or
      // milestone) and link to their parent item, a parent's deletion clearing
      // the link; one initiative holds two milestones, none is a `retired` kind
      await startServerWithSchema(roadmap(['initiative', 'milestone', 'retired']), {
        databaseEngine: 'postgres',
      })
      await executeQuery([
        "INSERT INTO items (id, name, kind) VALUES (1, 'Self-serve onboarding', 'initiative')",
        "INSERT INTO items (id, name, kind, parent) VALUES (2, 'Signup flow live', 'milestone', 1), (3, 'Billing portal live', 'milestone', 1)",
      ])

      // WHEN: the `retired` option, which no row holds, is removed and the app
      // starts again on the same database
      await startServerWithSchema(roadmap(['initiative', 'milestone']), {
        databaseEngine: 'postgres',
      })

      // THEN: the boot completes and the removed option is refused by the column
      await expect(
        executeQuery("INSERT INTO items (name, kind) VALUES ('Old plan', 'retired')")
      ).rejects.toThrow(/violates check constraint/i)

      // AND: every row and every link survives the rebuild
      const items = await executeQuery('SELECT id, name, kind, parent FROM items ORDER BY id')
      expect(
        items.rows.map((row) => [Number(row.id), row.name, row.kind, row.parent ?? null])
      ).toEqual([
        [1, 'Self-serve onboarding', 'initiative', null],
        [2, 'Signup flow live', 'milestone', 1],
        [3, 'Billing portal live', 'milestone', 1],
      ])

      // AND: the link is still a foreign key to the table itself, named after
      // the table rather than the temporary one, with its onDelete rule
      const foreignKeys = await executeQuery(
        "SELECT conname, confrelid::regclass::text AS target, confdeltype FROM pg_constraint WHERE conrelid = 'items'::regclass AND contype = 'f'"
      )
      expect(foreignKeys.rows.map((row) => [row.conname, row.target, row.confdeltype])).toEqual([
        ['items_parent_fkey', 'items', 'n'],
      ])

      // AND: the rule still holds: a link to a missing item is refused, and
      // deleting the parent clears its milestones' link
      await expect(
        executeQuery("INSERT INTO items (name, kind, parent) VALUES ('Orphan', 'milestone', 99)")
      ).rejects.toThrow(/violates foreign key constraint/i)
      await executeQuery('DELETE FROM items WHERE id = 1')
      const orphans = await executeQuery('SELECT id, parent FROM items ORDER BY id')
      expect(orphans.rows.map((row) => [Number(row.id), row.parent ?? null])).toEqual([
        [2, null],
        [3, null],
      ])
    }
  )

  test(
    'MIGRATION-MODIFY-OPTIONS-007: should clear a removed option from the rows that hold it, on both engines, when the table allows destructive changes',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a lead holding three options, and one holding none of them
      // WHEN: those options are removed from a table that allows destructive changes
      // THEN: only the first lead changes, and the options are refused from now on
      await expectRemovedOptionsCleared(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-MODIFY-REQUIRED-001: should alter table alter column set not null',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' with optional field 'phone' (TEXT NULL), no rows exist
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'phone', type: 'phone-number' }, // nullable initially
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: field marked as required in schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'phone', type: 'phone-number', required: true }, // now required
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN SET NOT NULL

      // Column is now NOT NULL
      const columnCheck = await executeQuery(
        `SELECT is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='phone'`
      )
      expect(columnCheck.is_nullable).toBe('NO')

      // Cannot insert NULL value
      await expect(async () => {
        await executeQuery(`INSERT INTO users (name, phone) VALUES ('Alice', NULL)`)
      }).rejects.toThrow(/null value|violates not-null/i)

      // Can insert with value
      const validInsert = await executeQuery(
        `INSERT INTO users (name, phone) VALUES ('Bob', '+1234567890') RETURNING phone`
      )
      expect(validInsert.phone).toBe('+1234567890')
    }
  )

  test(
    'MIGRATION-MODIFY-REQUIRED-002: should migration fails with error (cannot add not null without default when data exists)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with optional field 'category' (TEXT NULL), existing rows present
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'category', type: 'single-line-text' }, // nullable initially
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO products (name, category) VALUES ('Widget', 'Electronics'), ('Gadget', NULL)`,
      ])

      // WHEN: field marked as required without default value
      // THEN: Migration fails with error (cannot add NOT NULL without default when data exists)
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'category', type: 'single-line-text', required: true }, // now required, no default
              ],
            },
          ],
        })
      }).rejects.toThrow(/null value|violates not-null|contains null/i)

      // Original data unchanged (migration rolled back)
      const gadget = await executeQuery(`SELECT category FROM products WHERE name = 'Gadget'`)
      expect(gadget.category).toBeNull()
    }
  )

  test(
    'MIGRATION-MODIFY-REQUIRED-004: should alter table alter column drop not null',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'tasks' with required field 'priority' (TEXT NOT NULL)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'tasks',
            fields: [
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'priority', type: 'single-line-text', required: true }, // required initially
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO tasks (title, priority) VALUES ('Task 1', 'high'), ('Task 2', 'medium')`,
      ])

      // WHEN: field marked as optional in schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'tasks',
            fields: [
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'priority', type: 'single-line-text' }, // now optional
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN DROP NOT NULL

      // Column is now nullable
      const columnCheck = await executeQuery(
        `SELECT is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='priority'`
      )
      expect(columnCheck.is_nullable).toBe('YES')

      // Can now insert NULL value
      await executeQuery(`INSERT INTO tasks (title, priority) VALUES ('Task 3', NULL)`)
      const newTask = await executeQuery(`SELECT priority FROM tasks WHERE title = 'Task 3'`)
      expect(newTask.priority).toBeNull()

      // Existing data preserved
      const existingTask = await executeQuery(`SELECT priority FROM tasks WHERE title = 'Task 1'`)
      expect(existingTask.priority).toBe('high')
    }
  )

  test(
    'MIGRATION-MODIFY-REQUIRED-005: should refuse the boot and stay revertible when required is set on a sqlite column holding NULLs',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the SQLite twin of MIGRATION-MODIFY-REQUIRED-002. The engines reach
      // this outcome by completely different routes: Postgres emits `ALTER COLUMN …
      // SET NOT NULL` and the server rejects it, while the engine never emits ALTER
      // COLUMN on SQLite (`generateColumnReshapeStatements` returns `[]` there —
      // support for it is version-dependent, none at SQLite 3.51 and nullability
      // only at 3.53, so recreate-and-copy is the one path that behaves identically
      // on every host; full account in that function's comment in
      // `src/infrastructure/database/schema-migration/migration-statements.ts`) and
      // instead rebuilds the table — create `<table>_migration_temp` from the NEW
      // schema, `INSERT … SELECT` into it, drop, rename. The NULL is therefore
      // rejected by a temp table the operator has never heard of, at a different
      // point in the boot, with a different message.
      const options = { databaseEngine: 'sqlite' as const }

      await startServerWithSchema(notesSchema('required-null-sqlite', 1, false), options)
      await executeQuery([
        `INSERT INTO notes (title, body) VALUES ('Filed report', 'The full text')`,
        `INSERT INTO notes (title, body) VALUES ('Empty draft', NULL)`,
      ])

      // WHEN: the operator marks the column required while a row still holds NULL.
      // THEN: the boot refuses. Naming the constraint in the assertion rather
      // than matching any failure is what keeps this from passing on an
      // unrelated crash — a config typo, a port clash, a missing table would
      // all "fail to boot" too.
      await expect(
        startServerWithSchema(notesSchema('required-null-sqlite', 1, true), options)
      ).rejects.toThrow(/NOT NULL constraint failed/i)

      // AND: the operator can get back. Reverting the config boots, both rows
      // are still there with their values, and the rebuild left no temp table
      // behind — a leaked `notes_migration_temp` would collide with the next
      // attempt and turn a recoverable mistake into a stuck database.
      await startServerWithSchema(notesSchema('required-null-sqlite', 1, false), options)

      const rows = await executeQuery(`SELECT title, body FROM notes ORDER BY id`)
      expect(rows.rows.map((r) => r['title'])).toEqual(['Filed report', 'Empty draft'])
      expect(rows.rows.map((r) => r['body'])).toEqual(['The full text', null])

      const leftovers = await executeQuery(
        `SELECT name FROM sqlite_master WHERE name LIKE '%_migration_temp'`
      )
      expect(leftovers.rows).toEqual([])
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-001: should alter table alter column type text',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' with field 'bio' (VARCHAR(255))
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'bio', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO users (name, bio) VALUES ('Alice', 'Short bio'), ('Bob', 'Another bio')`,
      ])

      // WHEN: field type changed to long-text (TEXT)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'bio', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN TYPE TEXT

      // Column type changed to TEXT
      const columnCheck = await executeQuery(
        `SELECT data_type FROM information_schema.columns WHERE table_name='users' AND column_name='bio'`
      )
      expect(columnCheck.data_type).toBe('text')

      // Existing data preserved
      const existingData = await executeQuery(`SELECT bio FROM users WHERE name = 'Alice'`)
      expect(existingData.bio).toBe('Short bio')

      // Can now store longer text
      const longText = 'A'.repeat(1000)
      await executeQuery(`UPDATE users SET bio = '${longText}' WHERE name = 'Bob'`)
      const updatedData = await executeQuery(`SELECT bio FROM users WHERE name = 'Bob'`)
      expect(updatedData.bio).toBe(longText)
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-002: should alter table alter column type varchar(255) using left(sku, 255)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with field 'sku' (TEXT)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'sku', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO products (name, sku) VALUES ('Widget', 'SKU-123'), ('Gadget', '${'X'.repeat(100)}')`,
      ])

      // WHEN: field type changed to single-line-text with maxLength=50
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'sku', type: 'single-line-text' }, // maxLength is not supported yet
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN TYPE VARCHAR(255) USING LEFT(sku, 255)

      // Column type changed to VARCHAR(255) (default for single-line-text)
      const columnCheck = await executeQuery(
        `SELECT character_maximum_length FROM information_schema.columns WHERE table_name='products' AND column_name='sku'`
      )
      expect(columnCheck.character_maximum_length).toBe(255)

      // Short SKU preserved
      const shortSku = await executeQuery(`SELECT sku FROM products WHERE name = 'Widget'`)
      expect(shortSku.sku).toBe('SKU-123')

      // Long SKU truncated to 255 characters
      const truncatedSku = await executeQuery(`SELECT sku FROM products WHERE name = 'Gadget'`)
      expect(truncatedSku.sku).toHaveLength(100) // Original was 100 chars, fits in VARCHAR(255)
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-003: should alter table alter column type numeric(10,2)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' with field 'total' (INTEGER)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              {
                id: 2,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              },
              { id: 3, name: 'total', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO orders (order_number, total) VALUES ('ORD-001', 100), ('ORD-002', 250)`,
      ])

      // WHEN: field type changed to decimal
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              {
                id: 2,
                name: 'order_number',
                type: 'single-line-text',
                required: true,
              },
              { id: 3, name: 'total', type: 'decimal' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN TYPE NUMERIC(10,2)

      // Column type changed to NUMERIC
      const columnCheck = await executeQuery(
        `SELECT data_type FROM information_schema.columns WHERE table_name='orders' AND column_name='total'`
      )
      expect(columnCheck.data_type).toBe('numeric')

      // Existing integer values converted
      const existingData = await executeQuery(
        `SELECT total FROM orders WHERE order_number = 'ORD-001'`
      )
      expect(parseFloat(existingData.total)).toBe(100.0)

      // Can now store decimal values
      await executeQuery(`INSERT INTO orders (order_number, total) VALUES ('ORD-003', 199.99)`)
      const decimalData = await executeQuery(
        `SELECT total FROM orders WHERE order_number = 'ORD-003'`
      )
      expect(decimalData.total).toBe('199.99')
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-004: should alter table alter column type integer using count::integer',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'metrics' with field 'count' stored as TEXT
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'metrics',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'count', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO metrics (name, count) VALUES ('page_views', '1500'), ('clicks', '250')`,
      ])

      // WHEN: field type changed to integer
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'metrics',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'count', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN TYPE INTEGER USING count::INTEGER

      // Column type changed to INTEGER
      const columnCheck = await executeQuery(
        `SELECT data_type FROM information_schema.columns WHERE table_name='metrics' AND column_name='count'`
      )
      expect(columnCheck.data_type).toBe('integer')

      // Text values converted to integers
      const existingData = await executeQuery(`SELECT count FROM metrics WHERE name = 'page_views'`)
      expect(existingData.count).toBe(1500)

      // Can perform arithmetic operations
      await executeQuery(`UPDATE metrics SET count = count + 100 WHERE name = 'clicks'`)
      const updatedData = await executeQuery(`SELECT count FROM metrics WHERE name = 'clicks'`)
      expect(updatedData.count).toBe(350)
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-005: should alter table alter column type timestamptz using occurred_at::timestamptz',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'events' with field 'occurred_at' (TEXT) containing ISO-8601 strings
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'events',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'occurred_at', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO events (name, occurred_at) VALUES ('signup', '2024-01-15T10:30:00Z'), ('purchase', '2024-02-20T14:45:00Z')`,
      ])

      // WHEN: field type changed to timestamp
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'events',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'occurred_at', type: 'datetime' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // THEN: ALTER TABLE ALTER COLUMN TYPE TIMESTAMPTZ USING occurred_at::TIMESTAMPTZ

      // Column type changed to TIMESTAMPTZ
      const columnCheck = await executeQuery(
        `SELECT data_type FROM information_schema.columns WHERE table_name='events' AND column_name='occurred_at'`
      )
      expect(columnCheck.data_type).toMatch(/timestamp/i)

      // ISO-8601 strings converted to timestamps
      const existingData = await executeQuery(
        `SELECT occurred_at FROM events WHERE name = 'signup'`
      )
      expect(existingData.occurred_at).toBeInstanceOf(Date)

      // Can perform timestamp operations
      const rangeQuery = await executeQuery(
        `SELECT COUNT(*) as count FROM events WHERE occurred_at > '2024-01-01'::timestamptz`
      )
      expect(rangeQuery.count).toBe('2')
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-006: should migration fails with data conversion error, transaction rolled back',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'data' with field 'value' (TEXT) containing non-numeric values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'data',
            fields: [
              { id: 2, name: 'label', type: 'single-line-text', required: true },
              { id: 3, name: 'value', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO data (label, value) VALUES ('numeric', '42'), ('invalid', 'not-a-number')`,
      ])

      // WHEN: field type changed to INTEGER
      // THEN: Migration fails with data conversion error, transaction rolled back
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 6,
              name: 'data',
              fields: [
                { id: 2, name: 'label', type: 'single-line-text', required: true },
                { id: 3, name: 'value', type: 'integer' },
              ],
            },
          ],
        })
      }).rejects.toThrow(/invalid input syntax|cannot be cast/i)

      // Original data unchanged (migration rolled back)
      const originalData = await executeQuery(`SELECT value FROM data WHERE label = 'invalid'`)
      expect(originalData.value).toBe('not-a-number')

      // Column type remains TEXT
      const columnCheck = await executeQuery(
        `SELECT data_type FROM information_schema.columns WHERE table_name='data' AND column_name='value'`
      )
      expect(columnCheck.data_type).toBe('text')
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-014: should boot when a form starts referencing an existing single-attachment column, casting each stored key to {"key": …} and NULL to NULL',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: on PostgreSQL, a `messages` table whose attachment column no form
      // references yet — stored as VARCHAR(255) holding the bare storage key —
      // with one message carrying a file and one carrying none
      await startServerWithSchema(attachmentMessagesApp({ withForm: false }), {
        databaseEngine: 'postgres',
      })
      await executeQuery([
        `INSERT INTO messages (subject, attachment) VALUES ('Invoice March', 'f3a9c2e1-invoice-march.pdf'), ('Hello', NULL)`,
      ])
      const before = await executeQuery(
        `SELECT data_type FROM information_schema.columns WHERE table_name='messages' AND column_name='attachment'`
      )
      expect(before.data_type).toBe('character varying')

      // WHEN: the next deploy adds a form that exposes that column — which
      // turns on `storeMetadata` and makes the column JSONB
      await startServerWithSchema(attachmentMessagesApp({ withForm: true }), {
        databaseEngine: 'postgres',
      })

      // THEN: the server boots and the column is JSONB
      const after = await executeQuery(
        `SELECT data_type FROM information_schema.columns WHERE table_name='messages' AND column_name='attachment'`
      )
      expect(after.data_type).toBe('jsonb')

      // AND: the stored key became the object the attachment reader expects…
      const withFile = await executeQuery(
        `SELECT attachment FROM messages WHERE subject = 'Invoice March'`
      )
      expect(withFile.attachment).toEqual({ key: 'f3a9c2e1-invoice-march.pdf' })

      // …and the message without a file still has none
      const withoutFile = await executeQuery(
        `SELECT attachment FROM messages WHERE subject = 'Hello'`
      )
      expect(withoutFile.attachment).toBeNull()
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-015: should not abort the boot when a deploy both adds a form over an existing single-attachment column and edits the same table — the varchar to jsonb ALTER carries a USING cast',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: on PostgreSQL, the same `messages` table with a stored key and a
      // message without a file, and no form over the attachment column
      await startServerWithSchema(attachmentMessagesApp({ withForm: false }), {
        databaseEngine: 'postgres',
      })
      await executeQuery([
        `INSERT INTO messages (subject, attachment) VALUES ('Contract', '7d01be44-contract-signed.pdf'), ('No file', '')`,
      ])

      // WHEN: one deploy adds the compose form AND a `body` column — so the table is
      // migrated, and the attachment column must go varchar → jsonb, which
      // PostgreSQL only does with a USING cast.
      await startServerWithSchema(attachmentMessagesApp({ withForm: true, withBody: true }), {
        databaseEngine: 'postgres',
      })

      // THEN: the boot completed — the new column exists and the attachment
      // column is JSONB
      const columns = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='messages' AND column_name IN ('attachment', 'body') ORDER BY column_name`
      )
      expect(columns.rows).toEqual([
        { column_name: 'attachment', data_type: 'jsonb' },
        { column_name: 'body', data_type: 'text' },
      ])

      // AND: the key became {"key": …}, and an empty string — no file — became NULL
      const contract = await executeQuery(
        `SELECT attachment FROM messages WHERE subject = 'Contract'`
      )
      expect(contract.attachment).toEqual({ key: '7d01be44-contract-signed.pdf' })
      const noFile = await executeQuery(`SELECT attachment FROM messages WHERE subject = 'No file'`)
      expect(noFile.attachment).toBeNull()
    }
  )

  // ==========================================================================
  // DISPLAY-ONLY PROPERTY EDITS
  //
  // A currency field carries column-affecting properties (`precision` becomes
  // the SQL scale) and display-only ones (`currency`, `symbolPosition`,
  // `negativeFormat`, `thousandsSeparator`) read only by
  // `src/domain/kernel/format/currency-format.ts`. A display-only edit has no column
  // consequence and must therefore emit NO DDL.
  //
  // The table's physical identity is the observable: its root page on SQLite, its
  // object id on Postgres. Each is measured against an UNCHANGED-CONFIG control boot
  // rather than an absolute constant, so the assertion self-calibrates against
  // whatever idempotent DDL a normal boot legitimately performs and cannot break on
  // unrelated churn.
  // ==========================================================================

  test(
    'MIGRATION-MODIFY-DISPLAY-001: should emit no DDL when only a display-only field property changes (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a SQLite app with a currency field and no thousands separator.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(separatorSchema('display-noop-sqlite'), options)
      await executeQuery([
        `INSERT INTO accounts (holder, balance) VALUES ('Ada Lovelace', 4_200_000)`,
      ])

      // GIVEN: a control — booting the IDENTICAL config again must leave the
      // table's physical identity alone.
      await startServerWithSchema(separatorSchema('display-noop-sqlite'), options)
      const afterUnchangedBoot = await sqliteTableRootPage(executeQuery, 'accounts')

      // WHEN: ONLY the display-only `thousandsSeparator` is added.
      await startServerWithSchema(separatorSchema('display-noop-sqlite', 'comma'), options)
      const afterDisplayEdit = await sqliteTableRootPage(executeQuery, 'accounts')

      // THEN: it is the same physical table — the display-only edit rebuilt nothing.
      expect(afterDisplayEdit).toBe(afterUnchangedBoot)

      // AND: the row is untouched.
      const rows = await executeQuery(`SELECT holder, balance FROM accounts`)
      expect(rows.rows.map((r) => r['holder'])).toEqual(['Ada Lovelace'])
      expect(Number(rows.rows[0]?.['balance'])).toBe(4_200_000)
    }
  )

  test(
    'MIGRATION-MODIFY-DISPLAY-002: should boot a populated foreign-key graph after a display-only edit (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the shape a real app has — a currency field on a table that another
      // POPULATED table references. Here `companies`, which `contacts` and `deals`
      // point at.
      const withSeparator = (thousandsSeparator?: 'comma') => ({
        name: 'display-noop-fk',
        tables: [
          {
            id: 1,
            name: 'companies',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
              {
                id: 2,
                name: 'annual_revenue',
                type: 'currency' as const,
                currency: 'USD' as const,
                precision: 0,
                ...(thousandsSeparator ? { thousandsSeparator } : {}),
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
          {
            id: 2,
            name: 'contacts',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
              {
                id: 2,
                name: 'company',
                type: 'relationship' as const,
                relatedTable: 'companies',
                relationType: 'many-to-one' as const,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
        ],
      })

      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(withSeparator(), options)
      await executeQuery([
        `INSERT INTO companies (name, annual_revenue) VALUES ('Northwind Traders', 4_200_000)`,
        `INSERT INTO contacts (full_name, company) VALUES ('Ada Lovelace', 1)`,
        `INSERT INTO contacts (full_name, company) VALUES ('Grace Hopper', 1)`,
      ])

      // WHEN: the operator adds a thousands separator — a change to how a number
      // is PRINTED, nothing more.
      await startServerWithSchema(withSeparator('comma'), options)

      // THEN: the application boots. A recreate would drop the referenced
      // `companies` table inside the migration transaction, which its foreign keys
      // refuse.
      const parents = await executeQuery(`SELECT name FROM companies`)
      expect(parents.rows.map((r) => r['name'])).toEqual(['Northwind Traders'])

      // AND: both sides of the relationship are intact.
      const children = await executeQuery(`SELECT full_name, company FROM contacts ORDER BY id`)
      expect(children.rows.map((r) => r['full_name'])).toEqual(['Ada Lovelace', 'Grace Hopper'])
      expect(children.rows.map((r) => Number(r['company']))).toEqual([1, 1])
    }
  )

  test(
    'MIGRATION-MODIFY-DISPLAY-003: should emit no DDL when only a display-only field property changes (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same display-only edit on Postgres.
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(separatorSchema('display-noop-pg'), options)
      await executeQuery([
        `INSERT INTO accounts (holder, balance) VALUES ('Ada Lovelace', 4_200_000)`,
      ])

      // GIVEN: the table's physical identity before the edit. A recreate builds
      // a new relation and renames it into place, so the OID changes; a true
      // no-op leaves it alone.
      const before = await executeQuery(`SELECT 'accounts'::regclass::oid AS oid`)
      const oidBefore = String(before.rows[0]?.['oid'])

      // WHEN: ONLY the display-only `thousandsSeparator` is added.
      await startServerWithSchema(separatorSchema('display-noop-pg', 'comma'), options)

      // THEN: it is the same physical table — no rewrite happened.
      const after = await executeQuery(`SELECT 'accounts'::regclass::oid AS oid`)
      expect(String(after.rows[0]?.['oid'])).toBe(oidBefore)

      // AND: the data is untouched.
      const rows = await executeQuery(`SELECT holder, balance FROM accounts`)
      expect(rows.rows.map((r) => r['holder'])).toEqual(['Ada Lovelace'])
    }
  )

  test(
    'MIGRATION-MODIFY-DEFAULT-004: a datetime column whose stored default is the text an earlier version wrote for $now takes the moment of writing on the next start, keeps the rows already holding the text, and a later start changes nothing',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a guestbook on SQLite whose signing time defaults to $now, its column as an earlier version wrote it
      // WHEN: this version starts on the same data, then once more
      // THEN: a new entry takes the moment, the old text stays, and the second start changes nothing
      await expectReleasedNowDefaultMigratesOnce({ startServerWithSchema, executeQuery, request })
    }
  )

  // ============================================================================
  // REGRESSION TESTS (@regression)
  //
  // SUITE-PERF: the workflow is split into 3 parallel
  // @regression tests (MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-1/-2/-3)
  // so the parts run on separate workers: one test of 21 phases would hold a
  // single Playwright worker for minutes. Do NOT re-merge these into one test
  // via regression-test-generator.
  //
  // Verifies components work together efficiently — covers: modify field
  // type/constraints/default/options/required. Multi-server strategy: each step
  // restarts the server with its own schema because the scenarios require
  // conflicting configurations.
  // ============================================================================

  test(
    'MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-1: developer can modify field constraints and defaults',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: ~7 sequential `startServerWithSchema` restarts (~4.5s each on a small
      // CI runner) plus assertions/queries. 120_000 ms gives ample headroom for a
      // ~7-phase parallel @regression test. Two rebuilds of a table that links to
      // itself joined (-005 / -006): 180_000 ms.
      test.setTimeout(180_000)

      await test.step('MIGRATION-MODIFY-CONSTRAINTS-001: add CHECK constraint with range validation', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'price', type: 'decimal', required: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (name, price) VALUES ('Widget', 50.00), ('Gadget', 150.00)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'price', type: 'decimal', required: true, min: 0, max: 10_000 },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const validInsert = await executeQuery(
          `INSERT INTO products (name, price) VALUES ('Test Product', 500.00) RETURNING price`
        )
        expect(parseFloat(validInsert.price)).toBe(500)
        await expect(async () => {
          await executeQuery(`INSERT INTO products (name, price) VALUES ('Negative Price', -10.00)`)
        }).rejects.toThrow(/violates check constraint/i)
        await expect(async () => {
          await executeQuery(
            `INSERT INTO products (name, price) VALUES ('Too Expensive', 15000.00)`
          )
        }).rejects.toThrow(/violates check constraint/i)
      })

      await test.step('MIGRATION-MODIFY-CONSTRAINTS-002: drop old CHECK, add new with updated max', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'inventory',
              fields: [
                { id: 2, name: 'item', type: 'single-line-text', required: true },
                { id: 3, name: 'quantity', type: 'integer', required: true, min: 0, max: 100 },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO inventory (item, quantity) VALUES ('Screws', 50), ('Bolts', 75)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'inventory',
              fields: [
                { id: 2, name: 'item', type: 'single-line-text', required: true },
                { id: 3, name: 'quantity', type: 'integer', required: true, min: 0, max: 1000 },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const validInsert = await executeQuery(
          `INSERT INTO inventory (item, quantity) VALUES ('Nails', 500) RETURNING quantity`
        )
        expect(validInsert.quantity).toBe(500)
        const maxInsert = await executeQuery(
          `INSERT INTO inventory (item, quantity) VALUES ('Washers', 1000) RETURNING quantity`
        )
        expect(maxInsert.quantity).toBe(1000)
        await expect(async () => {
          await executeQuery(`INSERT INTO inventory (item, quantity) VALUES ('Excess', 1500)`)
        }).rejects.toThrow(/violates check constraint/i)
      })

      await test.step('MIGRATION-MODIFY-CONSTRAINTS-003: migration fails on invalid existing data', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'age', type: 'integer' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name, age) VALUES ('Valid User', 25), ('Invalid User', -5)`,
        ])
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 3,
                name: 'users',
                fields: [
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                  { id: 3, name: 'age', type: 'integer', min: 0 },
                ],
              },
            ],
          })
        }).rejects.toThrow(/violates check constraint|invalid existing data/i)
        const invalidUser = await executeQuery(`SELECT age FROM users WHERE name = 'Invalid User'`)
        expect(invalidUser.age).toBe(-5)
      })

      await test.step('MIGRATION-MODIFY-CONSTRAINTS-004: drop constraint removes validation', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                { id: 3, name: 'discount', type: 'integer', required: true, min: 0, max: 100 },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO orders (order_number, discount) VALUES ('ORD-001', 10), ('ORD-002', 50)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                { id: 3, name: 'discount', type: 'integer', required: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const aboveOldMax = await executeQuery(
          `INSERT INTO orders (order_number, discount) VALUES ('ORD-003', 150) RETURNING discount`
        )
        expect(aboveOldMax.discount).toBe(150)
        const negativeValue = await executeQuery(
          `INSERT INTO orders (order_number, discount) VALUES ('ORD-004', -25) RETURNING discount`
        )
        expect(negativeValue.discount).toBe(-25)
      })

      await test.step('MIGRATION-MODIFY-CONSTRAINTS-005: a table that links to itself is rebuilt for a wider range check, keeping its links', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(orgChart(10), { databaseEngine: 'postgres' })
        await executeQuery([
          "INSERT INTO people (id, full_name, grade) VALUES (1, 'Ingrid Solberg', 9)",
          "INSERT INTO people (id, full_name, grade, manager) VALUES (2, 'Tomas Reyes', 6, 1), (3, 'Mei Chen', 7, 1)",
        ])
        await startServerWithSchema(orgChart(12), { databaseEngine: 'postgres' })
        const promoted = await executeQuery(
          "INSERT INTO people (full_name, grade, manager) VALUES ('Aisha Okafor', 12, 1) RETURNING grade"
        )
        expect(promoted.grade).toBe(12)
        const people = await executeQuery(
          'SELECT id, manager FROM people WHERE id <= 3 ORDER BY id'
        )
        expect(people.rows.map((row) => [Number(row.id), row.manager ?? null])).toEqual([
          [1, null],
          [2, 1],
          [3, 1],
        ])
        const constraints = await executeQuery(
          "SELECT conname, contype, confrelid::regclass::text AS target, confdeltype FROM pg_constraint WHERE conrelid = 'people'::regclass ORDER BY conname"
        )
        expect(
          constraints.rows
            .filter((row) => row.contype === 'f')
            .map((row) => [row.conname, row.target, row.confdeltype])
        ).toEqual([['people_manager_fkey', 'people', 'n']])
        expect(
          constraints.rows
            .map((row) => String(row.conname))
            .filter((name) => name.includes('migration_temp'))
        ).toEqual([])
      })

      await test.step("MIGRATION-MODIFY-DEFAULT-001: ALTER COLUMN SET DEFAULT 'medium'", async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                { id: 3, name: 'priority', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO tasks (title, priority) VALUES ('Task 1', 'high')`,
          `INSERT INTO tasks (title, priority) VALUES ('Task 2', 'low')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                { id: 3, name: 'priority', type: 'long-text', default: 'medium' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const defaultCheck = await executeQuery(
          `SELECT column_default FROM information_schema.columns WHERE table_name='tasks' AND column_name='priority'`
        )
        expect(defaultCheck.column_default).toContain('medium')
        await executeQuery(`INSERT INTO tasks (title) VALUES ('Task 3')`)
        const newTask = await executeQuery(`SELECT priority FROM tasks WHERE title = 'Task 3'`)
        expect(newTask.priority).toBe('medium')
        const existingTask = await executeQuery(`SELECT priority FROM tasks WHERE title = 'Task 1'`)
        expect(existingTask.priority).toBe('high')
      })

      await test.step("MIGRATION-MODIFY-DEFAULT-002: ALTER COLUMN SET DEFAULT 'pending' replaces old default", async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'status', type: 'long-text', default: 'draft' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO products (name) VALUES ('Product A')`])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'status', type: 'long-text', default: 'pending' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const defaultCheck = await executeQuery(
          `SELECT column_default FROM information_schema.columns WHERE table_name='products' AND column_name='status'`
        )
        expect(defaultCheck.column_default).toContain('pending')
        await executeQuery(`INSERT INTO products (name) VALUES ('Product B')`)
        const newProduct = await executeQuery(
          `SELECT status FROM products WHERE name = 'Product B'`
        )
        expect(newProduct.status).toBe('pending')
        const existingProduct = await executeQuery(
          `SELECT status FROM products WHERE name = 'Product A'`
        )
        expect(existingProduct.status).toBe('draft')
      })

      await test.step('MIGRATION-MODIFY-DEFAULT-003: ALTER COLUMN DROP DEFAULT', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                { id: 3, name: 'placed_at', type: 'datetime', required: true, default: 'NOW()' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO orders (order_number) VALUES ('ORD-001')`])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                { id: 3, name: 'placed_at', type: 'datetime', required: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const defaultCheck = await executeQuery(
          `SELECT column_default FROM information_schema.columns WHERE table_name='orders' AND column_name='placed_at'`
        )
        expect(defaultCheck.column_default).toBeNull()
        await expect(async () => {
          await executeQuery(`INSERT INTO orders (order_number) VALUES ('ORD-002')`)
        }).rejects.toThrow(/null value|violates not-null/i)
        const explicitInsert = await executeQuery(
          `INSERT INTO orders (order_number, placed_at) VALUES ('ORD-003', '2024-01-15T10:00:00Z') RETURNING placed_at`
        )
        expect(explicitInsert.placed_at).toBeDefined()
      })
    }
  )

  test(
    'MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-2: developer can modify field options and required',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
      // Budget: ~7 sequential `startServerWithSchema` restarts (~4.5s each on a small
      // CI runner) plus assertions/queries. 120_000 ms gives ample headroom for a
      // ~7-phase parallel @regression test. Two rebuilds of a table that links to
      // itself joined (-005 / -006): 180_000 ms.
      test.setTimeout(180_000)

      await test.step('MIGRATION-MODIFY-OPTIONS-001: drop CHECK, add new with additional value', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                {
                  id: 3,
                  name: 'status',
                  type: 'single-select',
                  options: ['pending', 'in_progress', 'completed'],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO tasks (title, status) VALUES ('Task 1', 'pending'), ('Task 2', 'completed')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                {
                  id: 3,
                  name: 'status',
                  type: 'single-select',
                  options: ['pending', 'in_progress', 'completed', 'archived'],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const newStatus = await executeQuery(
          `INSERT INTO tasks (title, status) VALUES ('Task 3', 'archived') RETURNING status`
        )
        expect(newStatus.status).toBe('archived')
        const originalStatus = await executeQuery(
          `INSERT INTO tasks (title, status) VALUES ('Task 4', 'in_progress') RETURNING status`
        )
        expect(originalStatus.status).toBe('in_progress')
        await expect(async () => {
          await executeQuery(`INSERT INTO tasks (title, status) VALUES ('Task 5', 'invalid')`)
        }).rejects.toThrow(/violates check constraint/i)
      })

      await test.step('MIGRATION-MODIFY-OPTIONS-002: drop CHECK, add new without removed value', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                {
                  id: 3,
                  name: 'category',
                  type: 'single-select',
                  options: ['electronics', 'clothing', 'books', 'furniture'],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (name, category) VALUES ('Laptop', 'electronics'), ('Shirt', 'clothing')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                {
                  id: 3,
                  name: 'category',
                  type: 'single-select',
                  options: ['electronics', 'clothing', 'books'],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await expect(async () => {
          await executeQuery(`INSERT INTO products (name, category) VALUES ('Chair', 'furniture')`)
        }).rejects.toThrow(/violates check constraint/i)
        const validCategory = await executeQuery(
          `INSERT INTO products (name, category) VALUES ('Novel', 'books') RETURNING category`
        )
        expect(validCategory.category).toBe('books')
        const existingProduct = await executeQuery(
          `SELECT category FROM products WHERE name = 'Laptop'`
        )
        expect(existingProduct.category).toBe('electronics')
      })

      await test.step('MIGRATION-MODIFY-OPTIONS-003: migration fails when existing data uses removed option', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                {
                  id: 3,
                  name: 'priority',
                  type: 'single-select',
                  options: ['low', 'medium', 'high'],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO orders (order_number, priority) VALUES ('ORD-001', 'low'), ('ORD-002', 'medium')`,
        ])
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 3,
                name: 'orders',
                fields: [
                  { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                  {
                    id: 3,
                    name: 'priority',
                    type: 'single-select',
                    options: ['low', 'high'],
                  },
                ],
              },
            ],
          })
        }).rejects.toThrow(/violates check constraint|data validation|existing data/i)
        const existingOrder = await executeQuery(
          `SELECT priority FROM orders WHERE order_number = 'ORD-002'`
        )
        expect(existingOrder.priority).toBe('medium')
      })

      await test.step('MIGRATION-MODIFY-OPTIONS-004: add CHECK constraint with JSONB validation', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'preferences',
              fields: [
                { id: 2, name: 'user_id', type: 'integer', required: true },
                { id: 3, name: 'tags', type: 'multi-select', options: ['work', 'personal'] },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO preferences (user_id, tags) VALUES (1, ARRAY['work', 'personal'])`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'preferences',
              fields: [
                { id: 2, name: 'user_id', type: 'integer', required: true },
                {
                  id: 3,
                  name: 'tags',
                  type: 'multi-select',
                  options: ['work', 'personal', 'urgent', 'later'],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const validTags = await executeQuery(
          `UPDATE preferences SET tags = ARRAY['work', 'urgent'] WHERE user_id = 1 RETURNING tags`
        )
        expect(validTags.tags).toEqual(['work', 'urgent'])
        await expect(async () => {
          await executeQuery(
            `INSERT INTO preferences (user_id, tags) VALUES (2, ARRAY['Work', 'URGENT'])`
          )
        }).rejects.toThrow(/violates check constraint/i)
      })

      await test.step('MIGRATION-MODIFY-REQUIRED-001: ALTER COLUMN SET NOT NULL', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'phone', type: 'phone-number' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'phone', type: 'phone-number', required: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='phone'`
        )
        expect(columnCheck.is_nullable).toBe('NO')
        await expect(async () => {
          await executeQuery(`INSERT INTO users (name, phone) VALUES ('Alice', NULL)`)
        }).rejects.toThrow(/null value|violates not-null/i)
        const validInsert = await executeQuery(
          `INSERT INTO users (name, phone) VALUES ('Bob', '+1234567890') RETURNING phone`
        )
        expect(validInsert.phone).toBe('+1234567890')
      })

      await test.step('MIGRATION-MODIFY-REQUIRED-002: migration fails adding NOT NULL without default when data exists', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'category', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (name, category) VALUES ('Widget', 'Electronics'), ('Gadget', NULL)`,
        ])
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 2,
                name: 'products',
                fields: [
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                  { id: 3, name: 'category', type: 'single-line-text', required: true },
                ],
              },
            ],
          })
        }).rejects.toThrow(/null value|violates not-null|contains null/i)
        const gadget = await executeQuery(`SELECT category FROM products WHERE name = 'Gadget'`)
        expect(gadget.category).toBeNull()
      })

      await test.step('MIGRATION-MODIFY-REQUIRED-003: set default, backfill NULLs, then set NOT NULL', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                { id: 3, name: 'status', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO orders (order_number, status) VALUES ('ORD-001', 'shipped'), ('ORD-002', NULL)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                {
                  id: 3,
                  name: 'status',
                  type: 'single-line-text',
                  required: true,
                  default: 'pending',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT is_nullable FROM information_schema.columns WHERE table_name='orders' AND column_name='status'`
        )
        expect(columnCheck.is_nullable).toBe('NO')
        const backfilled = await executeQuery(
          `SELECT status FROM orders WHERE order_number = 'ORD-002'`
        )
        expect(backfilled.status).toBe('pending')
        const preserved = await executeQuery(
          `SELECT status FROM orders WHERE order_number = 'ORD-001'`
        )
        expect(preserved.status).toBe('shipped')
      })

      await test.step('MIGRATION-MODIFY-OPTIONS-006: a table that links to itself is rebuilt when an unused option is removed, keeping every row, link and onDelete rule', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(roadmap(['initiative', 'milestone', 'retired']), {
          databaseEngine: 'postgres',
        })
        await executeQuery([
          "INSERT INTO items (id, name, kind) VALUES (1, 'Self-serve onboarding', 'initiative')",
          "INSERT INTO items (id, name, kind, parent) VALUES (2, 'Signup flow live', 'milestone', 1), (3, 'Billing portal live', 'milestone', 1)",
        ])
        await startServerWithSchema(roadmap(['initiative', 'milestone']), {
          databaseEngine: 'postgres',
        })
        await expect(
          executeQuery("INSERT INTO items (name, kind) VALUES ('Old plan', 'retired')")
        ).rejects.toThrow(/violates check constraint/i)
        const foreignKeys = await executeQuery(
          "SELECT conname, confrelid::regclass::text AS target, confdeltype FROM pg_constraint WHERE conrelid = 'items'::regclass AND contype = 'f'"
        )
        expect(foreignKeys.rows.map((row) => [row.conname, row.target, row.confdeltype])).toEqual([
          ['items_parent_fkey', 'items', 'n'],
        ])
        await expect(
          executeQuery("INSERT INTO items (name, kind, parent) VALUES ('Orphan', 'milestone', 99)")
        ).rejects.toThrow(/violates foreign key constraint/i)
        await executeQuery('DELETE FROM items WHERE id = 1')
        const orphans = await executeQuery('SELECT id, parent FROM items ORDER BY id')
        expect(orphans.rows.map((row) => [Number(row.id), row.parent ?? null])).toEqual([
          [2, null],
          [3, null],
        ])
      })

      // Last, because it boots SQLite: the steps above read the PostgreSQL catalog.
      await test.step('MIGRATION-MODIFY-OPTIONS-005: new option accepted after an edit that also adds or renames a field (SQLite)', async () => {
        await startServerWithSchema(calendarApp(false), { databaseEngine: 'sqlite' })
        await startServerWithSchema(calendarApp(true), { databaseEngine: 'sqlite' })
        await createAuthenticatedAdmin({ email: 'nadia.regression@press.example' })
        const article = await request.post('/api/tables/articles/records', {
          data: { title: 'Autumn collection preview', status: 'scheduled' },
        })
        const newsletter = await request.post('/api/tables/newsletters/records', {
          data: { headline: 'September digest', status: 'scheduled' },
        })
        expect(article.status(), 'added field').toBe(201)
        expect(newsletter.status(), 'renamed field').toBe(201)
      })

      await test.step('MIGRATION-MODIFY-OPTIONS-007: removed options leave the rows that held them, on both engines', async () => {
        await expectRemovedOptionsCleared(startServerWithSchema, executeQuery)
      })
    }
  )

  test(
    'MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-3: developer can modify required flag and field type',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: ~7 sequential `startServerWithSchema` restarts (~4.5s each on a
      // small CI runner) plus assertions/queries. 120_000 ms gives ample headroom
      // for a ~7-phase parallel @regression test.
      test.setTimeout(120_000)

      await test.step('MIGRATION-MODIFY-REQUIRED-004: ALTER COLUMN DROP NOT NULL', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'tasks',
              fields: [
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                { id: 3, name: 'priority', type: 'single-line-text', required: true },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO tasks (title, priority) VALUES ('Task 1', 'high'), ('Task 2', 'medium')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'tasks',
              fields: [
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                { id: 3, name: 'priority', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='priority'`
        )
        expect(columnCheck.is_nullable).toBe('YES')
        await executeQuery(`INSERT INTO tasks (title, priority) VALUES ('Task 3', NULL)`)
        const newTask = await executeQuery(`SELECT priority FROM tasks WHERE title = 'Task 3'`)
        expect(newTask.priority).toBeNull()
        const existingTask = await executeQuery(`SELECT priority FROM tasks WHERE title = 'Task 1'`)
        expect(existingTask.priority).toBe('high')
      })

      await test.step('MIGRATION-MODIFY-TYPE-001: ALTER COLUMN TYPE TEXT', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'bio', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name, bio) VALUES ('Alice', 'Short bio'), ('Bob', 'Another bio')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'bio', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_name='users' AND column_name='bio'`
        )
        expect(columnCheck.data_type).toBe('text')
        const existingData = await executeQuery(`SELECT bio FROM users WHERE name = 'Alice'`)
        expect(existingData.bio).toBe('Short bio')
        const longText = 'A'.repeat(1000)
        await executeQuery(`UPDATE users SET bio = '${longText}' WHERE name = 'Bob'`)
        const updatedData = await executeQuery(`SELECT bio FROM users WHERE name = 'Bob'`)
        expect(updatedData.bio).toBe(longText)
      })

      await test.step('MIGRATION-MODIFY-TYPE-002: ALTER COLUMN TYPE VARCHAR(255) via LEFT(sku, 255)', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'sku', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (name, sku) VALUES ('Widget', 'SKU-123'), ('Gadget', '${'X'.repeat(100)}')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'sku', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT character_maximum_length FROM information_schema.columns WHERE table_name='products' AND column_name='sku'`
        )
        expect(columnCheck.character_maximum_length).toBe(255)
        const shortSku = await executeQuery(`SELECT sku FROM products WHERE name = 'Widget'`)
        expect(shortSku.sku).toBe('SKU-123')
        const truncatedSku = await executeQuery(`SELECT sku FROM products WHERE name = 'Gadget'`)
        expect(truncatedSku.sku).toHaveLength(100)
      })

      await test.step('MIGRATION-MODIFY-TYPE-003: ALTER COLUMN TYPE NUMERIC(10,2)', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                { id: 3, name: 'total', type: 'integer' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO orders (order_number, total) VALUES ('ORD-001', 100), ('ORD-002', 250)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'orders',
              fields: [
                { id: 2, name: 'order_number', type: 'single-line-text', required: true },
                { id: 3, name: 'total', type: 'decimal' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_name='orders' AND column_name='total'`
        )
        expect(columnCheck.data_type).toBe('numeric')
        const existingData = await executeQuery(
          `SELECT total FROM orders WHERE order_number = 'ORD-001'`
        )
        expect(parseFloat(existingData.total)).toBe(100.0)
        await executeQuery(`INSERT INTO orders (order_number, total) VALUES ('ORD-003', 199.99)`)
        const decimalData = await executeQuery(
          `SELECT total FROM orders WHERE order_number = 'ORD-003'`
        )
        expect(decimalData.total).toBe('199.99')
      })

      await test.step('MIGRATION-MODIFY-TYPE-004: ALTER COLUMN TYPE INTEGER via count::INTEGER', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'metrics',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'count', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO metrics (name, count) VALUES ('page_views', '1500'), ('clicks', '250')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'metrics',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'count', type: 'integer' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_name='metrics' AND column_name='count'`
        )
        expect(columnCheck.data_type).toBe('integer')
        const existingData = await executeQuery(
          `SELECT count FROM metrics WHERE name = 'page_views'`
        )
        expect(existingData.count).toBe(1500)
        await executeQuery(`UPDATE metrics SET count = count + 100 WHERE name = 'clicks'`)
        const updatedData = await executeQuery(`SELECT count FROM metrics WHERE name = 'clicks'`)
        expect(updatedData.count).toBe(350)
      })

      await test.step('MIGRATION-MODIFY-TYPE-005: ALTER COLUMN TYPE TIMESTAMPTZ via occurred_at::TIMESTAMPTZ', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'events',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'occurred_at', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO events (name, occurred_at) VALUES ('signup', '2024-01-15T10:30:00Z'), ('purchase', '2024-02-20T14:45:00Z')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'events',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'occurred_at', type: 'datetime' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_name='events' AND column_name='occurred_at'`
        )
        expect(columnCheck.data_type).toMatch(/timestamp/i)
        const existingData = await executeQuery(
          `SELECT occurred_at FROM events WHERE name = 'signup'`
        )
        expect(existingData.occurred_at).toBeInstanceOf(Date)
        const rangeQuery = await executeQuery(
          `SELECT COUNT(*) as count FROM events WHERE occurred_at > '2024-01-01'::timestamptz`
        )
        expect(rangeQuery.count).toBe('2')
      })

      await test.step('MIGRATION-MODIFY-TYPE-006: migration fails on data conversion error, rolls back', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 6,
              name: 'data',
              fields: [
                { id: 2, name: 'label', type: 'single-line-text', required: true },
                { id: 3, name: 'value', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO data (label, value) VALUES ('numeric', '42'), ('invalid', 'not-a-number')`,
        ])
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 6,
                name: 'data',
                fields: [
                  { id: 2, name: 'label', type: 'single-line-text', required: true },
                  { id: 3, name: 'value', type: 'integer' },
                ],
              },
            ],
          })
        }).rejects.toThrow(/invalid input syntax|cannot be cast/i)
        const originalData = await executeQuery(`SELECT value FROM data WHERE label = 'invalid'`)
        expect(originalData.value).toBe('not-a-number')
        const columnCheck = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_name='data' AND column_name='value'`
        )
        expect(columnCheck.data_type).toBe('text')
      })
    }
  )

  // A FOURTH regression sibling, for the display-only rows.
  test(
    'MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-4: developer edits a display-only field property',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)

      await test.step('MIGRATION-MODIFY-DISPLAY-001: display-only edit emits no DDL (sqlite)', async () => {
        const options = { databaseEngine: 'sqlite' as const }
        await startServerWithSchema(separatorSchema('display-regr-sqlite'), options)
        await executeQuery([
          `INSERT INTO accounts (holder, balance) VALUES ('Ada Lovelace', 4_200_000)`,
        ])
        // Re-boot: an unchanged-config boot over the rows is the control for the edit below
        await startServerWithSchema(separatorSchema('display-regr-sqlite'), options)
        const control = await sqliteTableRootPage(executeQuery, 'accounts')
        await startServerWithSchema(separatorSchema('display-regr-sqlite', 'comma'), options)
        const edited = await sqliteTableRootPage(executeQuery, 'accounts')
        expect(edited).toBe(control)
      })

      await test.step('MIGRATION-MODIFY-DISPLAY-002: populated FK graph still boots (sqlite)', async () => {
        const options = { databaseEngine: 'sqlite' as const }
        // The previous step's `accounts` is not part of this app and still holds a
        // row: a boot never drops a populated table the config stopped declaring,
        // so clear it here rather than make this step about that refusal.
        await executeQuery(`DROP TABLE IF EXISTS accounts`)
        // Table ids continue from the previous step rather than restarting at 1.
        // These SQLite steps share ONE database (the `resetPublicSchema` helper
        // the other regressions use is `DROP SCHEMA public`, which is
        // Postgres-only), and `detectTableRenames` matches on `table.id` — so
        // reusing id 1 reads as "`accounts` was renamed to `companies`" and the
        // migration aborts trying to drop `holder`/`balance` as obsolete columns.
        const withSeparator = (thousandsSeparator?: 'comma') => ({
          name: 'display-regr-fk',
          tables: [
            {
              id: 10,
              name: 'companies',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                {
                  id: 2,
                  name: 'annual_revenue',
                  type: 'currency' as const,
                  currency: 'USD' as const,
                  precision: 0,
                  ...(thousandsSeparator ? { thousandsSeparator } : {}),
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
            {
              id: 11,
              name: 'contacts',
              fields: [
                { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
                {
                  id: 2,
                  name: 'company',
                  type: 'relationship' as const,
                  relatedTable: 'companies',
                  relationType: 'many-to-one' as const,
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
          ],
        })
        await startServerWithSchema(withSeparator(), options)
        await executeQuery([
          `INSERT INTO companies (name, annual_revenue) VALUES ('Northwind Traders', 4_200_000)`,
          `INSERT INTO contacts (full_name, company) VALUES ('Ada Lovelace', 1)`,
        ])
        await startServerWithSchema(withSeparator('comma'), options)
        const children = await executeQuery(`SELECT full_name FROM contacts`)
        expect(children.rows.map((r) => r['full_name'])).toEqual(['Ada Lovelace'])
      })

      await test.step('MIGRATION-MODIFY-DISPLAY-003: display-only edit emits no DDL (postgres)', async () => {
        const options = { databaseEngine: 'postgres' as const }
        await startServerWithSchema(separatorSchema('display-regr-pg'), options)
        await executeQuery([
          `INSERT INTO accounts (holder, balance) VALUES ('Ada Lovelace', 4_200_000)`,
        ])
        const before = await executeQuery(`SELECT 'accounts'::regclass::oid AS oid`)
        await startServerWithSchema(separatorSchema('display-regr-pg', 'comma'), options)
        const after = await executeQuery(`SELECT 'accounts'::regclass::oid AS oid`)
        expect(String(after.rows[0]?.['oid'])).toBe(String(before.rows[0]?.['oid']))
      })
    }
  )

  // A FIFTH regression sibling, for the SQLite rebuild path.
  // Steps share ONE SQLite database — `resetPublicSchema` is `DROP SCHEMA
  // public` and Postgres-only — so the table ids continue upward rather than
  // restarting at 1: `detectTableRenames` matches on `table.id`, and a reused id
  // reads as a rename of the previous step's table.
  test(
    'MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-5: developer flips a required flag on sqlite, where the engine rebuilds instead of altering',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(120_000)
      const options = { databaseEngine: 'sqlite' as const }

      await test.step('MIGRATION-MODIFY-REQUIRED-005: setting required over a NULL refuses the boot and stays revertible', async () => {
        await startServerWithSchema(notesSchema('sqlite-rebuild-regr', 21, false), options)
        await executeQuery([`INSERT INTO notes (title, body) VALUES ('Empty draft', NULL)`])

        await expect(
          startServerWithSchema(notesSchema('sqlite-rebuild-regr', 21, true), options)
        ).rejects.toThrow(/NOT NULL constraint failed/i)

        // Re-boot: the revert must boot over the kept NULL row
        await startServerWithSchema(notesSchema('sqlite-rebuild-regr', 21, false), options)
        const rows = await executeQuery(`SELECT title, body FROM notes`)
        expect(rows.rows.map((r) => r['title'])).toEqual(['Empty draft'])
        expect(rows.rows.map((r) => r['body'])).toEqual([null])
      })

      await test.step('MIGRATION-MODIFY-DEFAULT-004: a released $now column default migrates once, keeping the rows holding the text', async () => {
        await expectReleasedNowDefaultMigratesOnce({ startServerWithSchema, executeQuery, request })
      })
    }
  )

  // A SEVENTH regression sibling (REGRESSION-6 lives in the pre-flight file),
  // for the attachment rows -014/-015: a form starting to reference an existing
  // attachment column, on PostgreSQL. Covered by the file's SUITE-PERF split.
  test(
    'MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-7: developer exposes an existing attachment column through a form on PostgreSQL',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)
      const options = { databaseEngine: 'postgres' as const }

      await test.step('MIGRATION-MODIFY-TYPE-014: a form-only deploy retypes the column to JSONB and casts the stored keys', async () => {
        await startServerWithSchema(attachmentMessagesApp({ withForm: false }), options)
        await executeQuery([
          `INSERT INTO messages (subject, attachment) VALUES ('Invoice March', 'f3a9c2e1-invoice-march.pdf'), ('Hello', NULL)`,
        ])
        await startServerWithSchema(attachmentMessagesApp({ withForm: true }), options)
        const after = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_name='messages' AND column_name='attachment'`
        )
        expect(after.data_type).toBe('jsonb')
        const withFile = await executeQuery(
          `SELECT attachment FROM messages WHERE subject = 'Invoice March'`
        )
        expect(withFile.attachment).toEqual({ key: 'f3a9c2e1-invoice-march.pdf' })
        const withoutFile = await executeQuery(
          `SELECT attachment FROM messages WHERE subject = 'Hello'`
        )
        expect(withoutFile.attachment).toBeNull()
      })

      await test.step('MIGRATION-MODIFY-TYPE-015: a deploy that also edits the table boots, with the USING cast', async () => {
        await startServerWithSchema(attachmentMessagesApp({ withForm: false }), {
          ...options,
          freshDatabase: true,
        })
        await executeQuery([
          `INSERT INTO messages (subject, attachment) VALUES ('Contract', '7d01be44-contract-signed.pdf'), ('No file', '')`,
        ])
        await startServerWithSchema(
          attachmentMessagesApp({ withForm: true, withBody: true }),
          options
        )
        const columns = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='messages' AND column_name IN ('attachment', 'body') ORDER BY column_name`
        )
        expect(columns.rows).toEqual([
          { column_name: 'attachment', data_type: 'jsonb' },
          { column_name: 'body', data_type: 'text' },
        ])
        const contract = await executeQuery(
          `SELECT attachment FROM messages WHERE subject = 'Contract'`
        )
        expect(contract.attachment).toEqual({ key: '7d01be44-contract-signed.pdf' })
        const noFile = await executeQuery(
          `SELECT attachment FROM messages WHERE subject = 'No file'`
        )
        expect(noFile.attachment).toBeNull()
      })
    }
  )
})

// Run on BOTH engines: they take different roads — PostgreSQL alters the column
// in place, SQLite rebuilds the table and copies every row — and the rows that
// held NULL must end with the default on each.
eachDialect(
  'US-MIGRATIONS-SCHEMA-EVOLUTION-PROPERTIES: making a field required with a default',
  (dialect) => {
    test(
      'MIGRATION-MODIFY-REQUIRED-003: should alter table set default, backfill null values, then set not null',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: table 'orders' with optional field 'status', existing rows present
        const options = { databaseEngine: dialect }
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 3,
                name: 'orders',
                fields: [
                  {
                    id: 2,
                    name: 'order_number',
                    type: 'single-line-text',
                    required: true,
                  },
                  { id: 3, name: 'status', type: 'single-line-text' }, // nullable initially
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          options
        )
        await executeQuery([
          `INSERT INTO orders (order_number, status) VALUES ('ORD-001', 'shipped'), ('ORD-002', NULL)`,
        ])

        // WHEN: field marked as required with default value 'pending'
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 3,
                name: 'orders',
                fields: [
                  {
                    id: 2,
                    name: 'order_number',
                    type: 'single-line-text',
                    required: true,
                  },
                  {
                    id: 3,
                    name: 'status',
                    type: 'single-line-text',
                    required: true, // now required
                    default: 'pending',
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          options
        )

        // THEN: previously NULL values take the default and the column is NOT NULL —
        // by ALTER on PostgreSQL, by the table rebuild on SQLite

        // Column is now NOT NULL
        if (dialect === 'postgres') {
          const columnCheck = await executeQuery(
            `SELECT is_nullable FROM information_schema.columns WHERE table_name='orders' AND column_name='status'`
          )
          expect(columnCheck.is_nullable).toBe('NO')
        } else {
          const columnCheck = await executeQuery(
            `SELECT "notnull" as not_null FROM pragma_table_info('orders') WHERE name = 'status'`
          )
          expect(Number(columnCheck.not_null)).toBe(1)
        }

        // Previously NULL values backfilled with default
        const backfilled = await executeQuery(
          `SELECT status FROM orders WHERE order_number = 'ORD-002'`
        )
        expect(backfilled.status).toBe('pending')

        // Existing non-NULL values preserved
        const preserved = await executeQuery(
          `SELECT status FROM orders WHERE order_number = 'ORD-001'`
        )
        expect(preserved.status).toBe('shipped')
      }
    )
  }
)
