/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { APIRequestContext } from '@playwright/test'

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

// Stays on the spawned server: it boots SQLite, and in-process the first engine a worker boots stays bound to its repositories.

/**
 * E2E Tests for data preservation across a migration of a VIEW-BACKED table.
 *
 * Source:
 *   - src/infrastructure/database/schema-migration/table-operations.ts
 *     (`dropObsoleteTables`, lines 105-119)
 *   - src/infrastructure/database/table-operations/table-effects.ts
 *     (`createLookupViewsEffect`, line 286)
 *
 * ## What "view-backed" means here
 *
 * A table carrying a `lookup`, `rollup` or `count` field is not materialized as
 * one relation. `shouldUseView` is true for it, so the rows live in a physical
 * table `<name>_base` and the config name `<name>` is a VIEW over it, with
 * INSTEAD OF triggers making the view writable. Nothing in the CONFIG says
 * `_base`; the suffix is an engine-internal naming decision.
 *
 * ## The rule these specs pin
 *
 * An ordinary migration never loses the rows of such a table:
 *
 * 1. `dropObsoleteTables` drops the physical tables the config stopped declaring.
 *   `<name>_base` is never a config name, and is not an obsolete table.
 * 2. A plain table that gains its first lookup becomes a view: its rows move to
 *   `<name>_base` first.
 *
 * ## Three more cases of the same rule
 *
 *  - **Junction tables.** A many-to-many relationship stores its links in
 *    `<source>_<related>` (e.g. `intervenants_programmes`). That is not a config
 *    name either, and it is not obsolete (MIGRATION-VIEW-BACKED-DATA-007). No
 *    view is involved: a boot never drops what the config owns.
 *  - **The ALTER path names the physical table.** Adding a column (-005) and
 *    dropping one (-006) must address `<name>_base` and rebuild the view around
 *    the change.
 *  - **Topology changes.** Removing the last lookup (-004) must turn
 *    `<name>_base` back into `<name>` by RENAME; renaming a view-backed table
 *    (-008) must rename its `_base` too.
 *
 * ## Why the two engines behave differently
 *
 * The engines differ in what a drop takes with it:
 *
 *  - **Postgres** drops with `CASCADE`, which also removes the dependent VIEW,
 *    with no error raised.
 *  - **SQLite** has no `CASCADE`, and refuses `DROP TABLE` on a view (`use DROP
 *    VIEW to delete view <name>`), which rolls the transaction back.
 *
 * A view dropped by hand must not change the outcome either: the rows are kept
 * (MIGRATION-VIEW-BACKED-DATA-003).
 *
 * ## Both engines, deliberately
 *
 * What holds on one engine does not imply the other, so the `@spec` tests name
 * their engine explicitly rather than inheriting the default, and the
 * `@regression` runs under `eachDialect`. This is also why these live in their
 * own file rather than in `index-and-view-migrations.spec.ts`, whose
 * `resetPublicSchema` helper is Postgres-only by construction.
 */

/** Parent table both children look up into — a plain, non-view-backed table. */
const programmes = {
  id: 1,
  name: 'programmes',
  fields: [{ id: 1, name: 'nom_registre', type: 'single-line-text' as const }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** Parent plus one extra column: an edit that touches NO view-backed table. */
const programmesEdited = {
  ...programmes,
  fields: [
    ...programmes.fields,
    { id: 9, name: 'unrelated_note', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The child's non-computed columns — identical before and after every edit. */
const correspondancesBaseFields = [
  { id: 1, name: 'label', type: 'single-line-text' as const },
  {
    id: 2,
    name: 'programme',
    type: 'relationship' as const,
    relatedTable: 'programmes',
    relationType: 'many-to-one' as const,
    reciprocalField: 'correspondances',
  },
]

/** The lookup that makes `correspondances` view-backed. */
const nameTargetLookup = {
  id: 3,
  name: 'name_target',
  type: 'lookup' as const,
  relationshipField: 'programme',
  relatedField: 'nom_registre',
}

const correspondancesPlain = {
  id: 2,
  name: 'correspondances',
  fields: correspondancesBaseFields,
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const correspondancesViewBacked = {
  id: 2,
  name: 'correspondances',
  fields: [...correspondancesBaseFields, nameTargetLookup],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The two rows every scenario seeds, and the exact shape they must read back as. */
const SEEDED_LABELS = ['ACADEMIC', 'EXECUTIVE'] as const

const seedTwoRows = async (executeQuery: (query: string) => Promise<unknown>): Promise<void> => {
  await executeQuery(`INSERT INTO programmes (nom_registre) VALUES ('Reliure Fine')`)
  await executeQuery(
    `INSERT INTO correspondances (label, programme) VALUES ('${SEEDED_LABELS[0]}', 1), ('${SEEDED_LABELS[1]}', 1)`
  )
}

/** A `datetime` column added to a populated table. */
const airtableCreatedAt = {
  id: 4,
  name: 'airtable_created_at',
  type: 'datetime' as const,
}

/** The view-backed child after the author adds `airtable_created_at`. */
const correspondancesViewBackedDated = {
  ...correspondancesViewBacked,
  fields: [...correspondancesViewBacked.fields, airtableCreatedAt],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The same child once its last lookup is removed — a plain table again, column kept. */
const correspondancesPlainDated = {
  ...correspondancesPlain,
  fields: [...correspondancesPlain.fields, airtableCreatedAt],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A plain column on the view-backed child, which a later edit removes. */
const correspondancesViewBackedWithNote = {
  ...correspondancesViewBacked,
  fields: [
    ...correspondancesViewBacked.fields,
    { id: 5, name: 'note', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The same child with `note` removed, and the table-level consent a column drop requires. */
const correspondancesViewBackedNoteDropped = {
  ...correspondancesViewBacked,
  allowDestructive: true,
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * A plain table with a MANY-TO-MANY link into `programmes`. The engine stores the
 * links in a junction table named `intervenants_programmes` (source table first),
 * with columns `intervenant_id` and `programme_id`. That name is not a config
 * table name either, so it must be told from an obsolete table, as `<name>_base`
 * must.
 */
const intervenants = {
  id: 3,
  name: 'intervenants',
  fields: [
    { id: 1, name: 'nom', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'programmes',
      type: 'relationship' as const,
      relatedTable: 'programmes',
      relationType: 'many-to-many' as const,
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The three links every junction scenario seeds, in the order they read back. */
const SEEDED_LINKS = [
  { intervenant_id: 1, programme_id: 1 },
  { intervenant_id: 1, programme_id: 2 },
  { intervenant_id: 2, programme_id: 2 },
] as const

const seedJunctionLinks = async (
  executeQuery: (query: string) => Promise<unknown>
): Promise<void> => {
  await executeQuery(
    `INSERT INTO programmes (nom_registre) VALUES ('Reliure Fine'), ('Grand Vitrail')`
  )
  await executeQuery(`INSERT INTO intervenants (nom) VALUES ('Claire Martin'), ('Hugo Petit')`)
  await executeQuery(
    `INSERT INTO intervenants_programmes (intervenant_id, programme_id) VALUES (1, 1), (1, 2), (2, 2)`
  )
}

/**
 * Engine options that make a SECOND boot upgrade the first one's database. On
 * Postgres the fixture already reuses the test database across boots; on SQLite
 * both boots must name the same file.
 */
const engineOptionsFor = (dialect: 'postgres' | 'sqlite', label: string) =>
  dialect === 'sqlite'
    ? ({
        databaseEngine: 'sqlite',
        sqlitePath: join(tmpdir(), `view-backed-${label}-${process.pid}-${Date.now()}.db`),
      } as const)
    : ({ databaseEngine: 'postgres' } as const)

/**
 * A row's `updated_at` in milliseconds, whichever way the driver hands it back.
 * Postgres gives a `Date`, and `String(date)` keeps whole seconds only, so an
 * update in the same second as the insert would read as no change at all.
 */
const updatedAtMillis = (value: unknown): number => new Date(value as string | Date).getTime()

/** What kind of relation `name` is, normalised across engines to `table` | `view` | `absent`. */
const relationKind = async (
  executeQuery: (query: string) => Promise<{ rows: readonly Record<string, unknown>[] }>,
  dialect: 'postgres' | 'sqlite',
  name: string
): Promise<'table' | 'view' | 'absent'> => {
  const result =
    dialect === 'sqlite'
      ? await executeQuery(`SELECT type AS kind FROM sqlite_master WHERE name = '${name}'`)
      : await executeQuery(
          `SELECT CASE table_type WHEN 'VIEW' THEN 'view' ELSE 'table' END AS kind
           FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = '${name}'`
        )
  const kind = result.rows[0]?.['kind']
  return kind === 'view' ? 'view' : kind === 'table' ? 'table' : 'absent'
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: View-Backed Table Data Preservation', () => {
  test(
    'MIGRATION-VIEW-BACKED-DATA-001: adding the first lookup field to a populated table must preserve its rows',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `correspondances` is an ordinary table (no computed field) holding
      // two rows an operator entered.
      await startServerWithSchema({
        name: 'test-app',
        tables: [programmes, correspondancesPlain],
      })
      await seedTwoRows(executeQuery)

      // Positive control: the rows are really there BEFORE the migration, so a
      // failed seed cannot make the assertion below pass vacuously.
      const before = await executeQuery('SELECT label FROM correspondances ORDER BY id')
      expect(before.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])

      // WHEN: the author adds a lookup field, which converts the table into a
      // `correspondances_base` table plus a `correspondances` VIEW.
      await startServerWithSchema({
        name: 'test-app',
        tables: [programmes, correspondancesViewBacked],
      })

      // THEN: both rows survive the conversion and are readable through the view,
      // with the lookup resolved.
      const after = await executeQuery('SELECT label, name_target FROM correspondances ORDER BY id')
      expect(after.rows).toEqual([
        { label: 'ACADEMIC', name_target: 'Reliure Fine' },
        { label: 'EXECUTIVE', name_target: 'Reliure Fine' },
      ])
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-002: a config edit touching only another table must preserve a view-backed table rows',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `correspondances` is already view-backed and holds two rows. The
      // engine stores them in `correspondances_base`.
      await startServerWithSchema(
        { name: 'test-app', tables: [programmes, correspondancesViewBacked] },
        { databaseEngine: 'postgres' }
      )
      await seedTwoRows(executeQuery)

      const before = await executeQuery('SELECT label FROM correspondances ORDER BY id')
      expect(before.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])

      // WHEN: the author adds a column to a DIFFERENT table. `correspondances`
      // is byte-identical across the two configs; only `programmes` changed. The
      // edit still busts the schema checksum, so a full migration runs.
      await startServerWithSchema(
        { name: 'test-app', tables: [programmesEdited, correspondancesViewBacked] },
        { databaseEngine: 'postgres' }
      )

      // THEN: the untouched table keeps its rows, as every view-backed table of the
      // app does.
      const after = await executeQuery('SELECT label FROM correspondances ORDER BY id')
      expect(after.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-003: on SQLite a migration must not abort, and clearing the view must not empty the table',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same view-backed table with the same two rows, on the
      // zero-config SQLite engine. Both boots share one database file so the
      // second is a genuine upgrade over the first.
      const sqlitePath = join(tmpdir(), `view-backed-data-${process.pid}-${Date.now()}.db`)

      await startServerWithSchema(
        { name: 'test-app', tables: [programmes, correspondancesViewBacked] },
        { databaseEngine: 'sqlite', sqlitePath }
      )
      await seedTwoRows(executeQuery)

      const before = await executeQuery('SELECT label FROM correspondances ORDER BY id')
      expect(before.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])

      // WHEN: the author makes an unrelated edit.
      await startServerWithSchema(
        { name: 'test-app', tables: [programmesEdited, correspondancesViewBacked] },
        { databaseEngine: 'sqlite', sqlitePath }
      )

      // THEN: the migration completes and the rows are still there. One assertion
      // pins both: the boot must not abort, and it must not empty the table.
      const after = await executeQuery('SELECT label FROM correspondances ORDER BY id')
      expect(after.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])

      // AND WHEN: an operator drops the view by hand and migrates again.
      await executeQuery('DROP VIEW IF EXISTS correspondances')
      await startServerWithSchema(
        { name: 'test-app', tables: [programmesEdited, correspondancesViewBacked] },
        { databaseEngine: 'sqlite', sqlitePath }
      )

      // THEN: the rows are STILL there.
      const afterWorkaround = await executeQuery('SELECT label FROM correspondances ORDER BY id')
      expect(afterWorkaround.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-006: removing a plain column from a view-backed table must keep its rows and leave the view readable',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `correspondances` is view-backed and ALSO carries an ordinary
      // `note` column, with two rows that each hold a note.
      await startServerWithSchema(
        { name: 'test-app', tables: [programmes, correspondancesViewBackedWithNote] },
        { databaseEngine: 'postgres' }
      )
      await executeQuery(`INSERT INTO programmes (nom_registre) VALUES ('Reliure Fine')`)
      await executeQuery(
        `INSERT INTO correspondances (label, programme, note) VALUES
         ('ACADEMIC', 1, 'imported from Airtable'), ('EXECUTIVE', 1, 'imported from Airtable')`
      )
      const before = await executeQuery('SELECT label, note FROM correspondances ORDER BY id')
      expect(before.rows).toEqual([
        { label: 'ACADEMIC', note: 'imported from Airtable' },
        { label: 'EXECUTIVE', note: 'imported from Airtable' },
      ])

      // WHEN: the author removes `note` and gives the table-level consent a column
      // drop requires (`allowDestructive: true`). The drop is legitimate; the rows
      // around it are not part of what was consented to.
      await startServerWithSchema(
        { name: 'test-app', tables: [programmes, correspondancesViewBackedNoteDropped] },
        { databaseEngine: 'postgres' }
      )

      // THEN: the two rows are still there, readable through the rebuilt view with
      // their lookup resolved, and the column is gone from the physical table.
      // Postgres refuses `ALTER TABLE correspondances_base DROP COLUMN note` while
      // the `correspondances` VIEW still selects it ("other objects depend on it").
      // The view must be dropped BEFORE the column is, and rebuilt after — this spec
      // pins that ordering.
      const after = await executeQuery('SELECT label, name_target FROM correspondances ORDER BY id')
      expect(after.rows).toEqual([
        { label: 'ACADEMIC', name_target: 'Reliure Fine' },
        { label: 'EXECUTIVE', name_target: 'Reliure Fine' },
      ])
      const noteColumn = await executeQuery(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'correspondances_base' AND column_name = 'note'`
      )
      expect(noteColumn.rows).toEqual([])
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-008: renaming a view-backed table must keep its rows',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the view-backed `correspondances` table (id 2) holding two rows.
      await startServerWithSchema(
        { name: 'test-app', tables: [programmes, correspondancesViewBacked] },
        { databaseEngine: 'postgres' }
      )
      await seedTwoRows(executeQuery)
      const before = await executeQuery('SELECT label FROM correspondances ORDER BY id')
      expect(before.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])

      // WHEN: the author renames it to `mappings`, keeping its id so rename
      // detection treats it as the same table.
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            programmes,
            {
              ...correspondancesViewBacked,
              name: 'mappings',
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { databaseEngine: 'postgres' }
      )

      // THEN: the rows are readable under the new name — the physical
      // `correspondances_base` moved to `mappings_base` with the rename, so
      // nothing is left behind for the obsolete-table step to refuse or drop.
      const after = await executeQuery('SELECT label FROM mappings ORDER BY id')
      expect(after.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])
    }
  )
})

/**
 * MIGRATION-VIEW-BACKED-DATA-018 / -019 — a plain table that gains its first
 * lookup AND a formula in the same boot.
 *
 * The plain → view-backed step RENAMES `<name>` to `<name>_base`. Bun's SQLite
 * runs with `legacy_alter_table` ON, so the rename moves the triggers the
 * engine wrote for the old relation onto `<name>_base` without rewriting their
 * bodies: `a_trigger_activities_updated_at` still says `UPDATE activities …`.
 * Another step usually rebuilds the base table and takes those triggers with
 * it; adding a formula column as well skips that rebuild, so the engine must
 * replace them itself.
 *
 *  - With a `datetime` field, the same migration then UPDATEs `<name>_base` to
 *    normalise stored dates, and SQLite compiles every trigger of the table to
 *    do so (-018).
 *  - Without one, the first record update is what fires them (-019).
 *
 * PostgreSQL's update trigger names no table in its body, so both engines run
 * these specs and PostgreSQL is the control.
 */
const crmContacts = {
  id: 2,
  name: 'contacts',
  fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const }],
}

const crmDeals = {
  id: 1,
  name: 'deals',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'activities',
      type: 'relationship' as const,
      relatedTable: 'activities',
      relationType: 'one-to-many' as const,
      foreignKey: 'deal',
    },
    {
      id: 3,
      name: 'open_count',
      type: 'count' as const,
      relationshipField: 'activities',
      filters: { field: 'done', operator: 'equals' as const, value: false },
    },
  ],
}

const activityFields = [
  { id: 1, name: 'subject', type: 'single-line-text' as const },
  {
    id: 2,
    name: 'deal',
    type: 'relationship' as const,
    relatedTable: 'deals',
    relationType: 'many-to-one' as const,
    onDelete: 'cascade' as const,
  },
  {
    id: 3,
    name: 'contact',
    type: 'relationship' as const,
    relatedTable: 'contacts',
    relationType: 'many-to-one' as const,
    onDelete: 'set-null' as const,
  },
  {
    id: 6,
    name: 'kind',
    type: 'single-select' as const,
    required: true,
    default: 'call',
    options: [
      { value: 'call', label: 'Call' },
      { value: 'email', label: 'Email' },
    ],
  },
  { id: 7, name: 'done', type: 'checkbox' as const, default: false },
] as const

const activityDueAt = { id: 8, name: 'due_at', type: 'datetime' as const }

/** The two fields the operator adds in ONE config edit. */
const activityComputedFields = [
  {
    id: 4,
    name: 'contact_name',
    type: 'lookup' as const,
    relationshipField: 'contact',
    relatedField: 'full_name',
  },
  {
    id: 5,
    name: 'kind_icon',
    type: 'formula' as const,
    resultType: 'string' as const,
    formula: "CASE kind WHEN 'call' THEN 'phone' ELSE 'envelope' END",
  },
] as const

/** A sales CRM, its `activities` table carrying `fields`. */
const salesCrm = (
  fields: ReadonlyArray<
    (typeof activityFields)[number] | typeof activityDueAt | (typeof activityComputedFields)[number]
  >
) => ({
  name: 'sales-crm',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [crmDeals, crmContacts, { id: 3, name: 'activities', fields: [...fields] }],
})

/** Two contacts, one deal, and two activities on it — one done, one open. */
const seedSalesCrm = async (
  executeQuery: (query: string | string[]) => Promise<unknown>,
  withDueAt: boolean
): Promise<void> => {
  await executeQuery([
    "INSERT INTO contacts (id, full_name) VALUES (1, 'Ada Lovelace'), (2, 'Grace Hopper')",
    "INSERT INTO deals (id, title) VALUES (1, 'Harbour refit')",
    withDueAt
      ? `INSERT INTO activities (id, subject, deal, contact, kind, done, due_at) VALUES
         (1, 'Kick-off call', 1, 1, 'call', true, '2026-11-03T09:00:00.000Z'),
         (2, 'Send the quote', 1, 2, 'email', false, '2026-11-05T14:30:00.000Z')`
      : `INSERT INTO activities (id, subject, deal, contact, kind, done) VALUES
         (1, 'Kick-off call', 1, 1, 'call', true),
         (2, 'Send the quote', 1, 2, 'email', false)`,
  ])
}

// These run on BOTH engines. What is proven on one says nothing about the
// other.
eachDialect('US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: topology changes', (dialect) => {
  test(
    'MIGRATION-VIEW-BACKED-DATA-004: removing the last lookup field must move the rows back into a plain table',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `correspondances` is view-backed — rows in `correspondances_base`,
      // a `correspondances` VIEW in front — and holds two rows.
      const engine = engineOptionsFor(dialect, 'last-lookup-removed')
      await startServerWithSchema(
        { name: 'test-app', tables: [programmes, correspondancesViewBacked] },
        engine
      )
      await seedTwoRows(executeQuery)
      expect(await relationKind(executeQuery, dialect, 'correspondances')).toBe('view')

      // WHEN: the author deletes its only lookup field, so the table no longer
      // needs a view.
      await startServerWithSchema(
        { name: 'test-app', tables: [programmes, correspondancesPlain] },
        engine
      )

      // THEN: `correspondances` is an ordinary table again, holding the same two
      // rows with the same relationship value, and no `_base` table is left behind.
      // `correspondances_base` is renamed back to `correspondances` once the view is
      // dropped — a rename, never a copy.
      expect(await relationKind(executeQuery, dialect, 'correspondances')).toBe('table')
      expect(await relationKind(executeQuery, dialect, 'correspondances_base')).toBe('absent')
      const after = await executeQuery(
        'SELECT id, label, programme FROM correspondances ORDER BY id'
      )
      expect(after.rows).toEqual([
        { id: 1, label: 'ACADEMIC', programme: 1 },
        { id: 2, label: 'EXECUTIVE', programme: 1 },
      ])
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-005: adding a datetime field to a populated view-backed table must keep its rows, ids, creation dates and relationships',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the view-backed `correspondances` table holding two rows, each
      // linked to a programme. Their ids, creation dates and relationship values
      // are captured before the edit — they are what the rows ARE.
      const engine = engineOptionsFor(dialect, 'datetime-added')
      await startServerWithSchema(
        { name: 'test-app', tables: [programmes, correspondancesViewBacked] },
        engine
      )
      await seedTwoRows(executeQuery)
      const before = await executeQuery(
        'SELECT id, label, created_at, programme FROM correspondances ORDER BY id'
      )
      expect(before.rows).toHaveLength(2)

      // WHEN: the author adds a `datetime` field to that same table.
      await startServerWithSchema(
        { name: 'test-app', tables: [programmes, correspondancesViewBackedDated] },
        engine
      )

      // THEN: the same two rows come back with the same ids, the same `created_at`
      // and the same relationship value, the new column is present and empty, and
      // the lookup still resolves: the new column is added to the physical table,
      // and the view rebuilt over it.
      const after = await executeQuery(
        'SELECT id, label, created_at, programme FROM correspondances ORDER BY id'
      )
      expect(after.rows).toEqual(before.rows)
      const added = await executeQuery(
        'SELECT airtable_created_at, name_target FROM correspondances ORDER BY id'
      )
      expect(added.rows).toEqual([
        { airtable_created_at: null, name_target: 'Reliure Fine' },
        { airtable_created_at: null, name_target: 'Reliure Fine' },
      ])
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-007: many-to-many links must survive a config edit that touches another table',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `intervenants` links to `programmes` many-to-many, so the links live
      // in the junction table `intervenants_programmes`, which holds three links.
      const engine = engineOptionsFor(dialect, 'junction')
      await startServerWithSchema({ name: 'test-app', tables: [programmes, intervenants] }, engine)
      await seedJunctionLinks(executeQuery)
      const before = await executeQuery(
        'SELECT intervenant_id, programme_id FROM intervenants_programmes ORDER BY intervenant_id, programme_id'
      )
      expect(before.rows).toEqual([...SEEDED_LINKS])

      // WHEN: the author adds a column to `programmes`. Neither the relationship
      // nor `intervenants` changes, but the checksum moves and a full migration runs.
      await startServerWithSchema(
        { name: 'test-app', tables: [programmesEdited, intervenants] },
        engine
      )

      // THEN: the three links are still there. No table is view-backed here: the
      // rule holds for every many-to-many relationship in the app.
      const after = await executeQuery(
        'SELECT intervenant_id, programme_id FROM intervenants_programmes ORDER BY intervenant_id, programme_id'
      )
      expect(after.rows).toEqual([...SEEDED_LINKS])
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-018: adding a lookup and a formula to a populated table with a datetime field in one boot must start the app and keep the rows',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a sales CRM whose `activities` table is plain — no computed
      // field — and carries a `datetime` due date, while `deals` counts its
      // open activities. Two activities are stored.
      const engine = engineOptionsFor(dialect, 'lookup-and-formula-dated')
      await startServerWithSchema(salesCrm([...activityFields, activityDueAt]), engine)
      await seedSalesCrm(executeQuery, true)
      expect(await relationKind(executeQuery, dialect, 'activities')).toBe('table')

      // WHEN: the operator adds, in ONE config edit, a lookup of the contact's name
      // and a formula over the activity kind, and restarts on the same database.
      await startServerWithSchema(
        salesCrm([...activityFields, activityDueAt, ...activityComputedFields]),
        engine
      )

      // THEN: the app started and `activities` is now view-backed, serving the
      // same two rows with their due dates, the looked-up contact names and the
      // computed formula — and the deal still counts its one open activity.
      expect(await relationKind(executeQuery, dialect, 'activities')).toBe('view')
      const after = await executeQuery(
        'SELECT id, subject, due_at, contact_name, kind_icon FROM activities ORDER BY id'
      )
      expect(
        after.rows.map((row) => ({ ...row, due_at: instantOf(row['due_at']).toISOString() }))
      ).toEqual([
        {
          id: 1,
          subject: 'Kick-off call',
          due_at: '2026-11-03T09:00:00.000Z',
          contact_name: 'Ada Lovelace',
          kind_icon: 'phone',
        },
        {
          id: 2,
          subject: 'Send the quote',
          due_at: '2026-11-05T14:30:00.000Z',
          contact_name: 'Grace Hopper',
          kind_icon: 'envelope',
        },
      ])
      const deals = await executeQuery('SELECT title, open_count FROM deals')
      expect(deals.rows.map((row) => ({ ...row, open_count: Number(row['open_count']) }))).toEqual([
        { title: 'Harbour refit', open_count: 1 },
      ])
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-019: after a table gains a lookup and a formula in one boot, updating one of its records must save the change',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedAdmin, request }) => {
      // GIVEN: the same CRM without the due date, after the operator added the
      // contact-name lookup and the kind formula to the populated `activities` table
      // in one boot.
      const engine = engineOptionsFor(dialect, 'lookup-and-formula-update')
      await startServerWithSchema(salesCrm([...activityFields]), engine)
      await seedSalesCrm(executeQuery, false)
      await startServerWithSchema(salesCrm([...activityFields, ...activityComputedFields]), engine)
      expect(await relationKind(executeQuery, dialect, 'activities')).toBe('view')
      const before = await executeQuery('SELECT updated_at FROM activities WHERE id = 1')
      const updatedBefore = updatedAtMillis(before.rows[0]?.['updated_at'])
      await createAuthenticatedAdmin()

      // WHEN: an admin renames the first activity through the records API.
      const patched = await request.patch('/api/tables/activities/records/1', {
        data: { fields: { subject: 'Follow-up call' } },
      })

      // THEN: the update is saved — its new subject is read back with the
      // lookup and the formula still computed — and its `updated_at` moved on.
      expect(patched.status(), await patched.text()).toBe(200)
      const after = await executeQuery(
        'SELECT subject, contact_name, kind_icon, updated_at FROM activities WHERE id = 1'
      )
      expect(after.rows).toHaveLength(1)
      const [row] = after.rows
      expect({
        subject: row?.['subject'],
        contact_name: row?.['contact_name'],
        kind_icon: row?.['kind_icon'],
      }).toEqual({ subject: 'Follow-up call', contact_name: 'Ada Lovelace', kind_icon: 'phone' })
      expect(updatedAtMillis(row?.['updated_at'])).toBeGreaterThan(updatedBefore)
    }
  )
})

/**
 * MIGRATION-VIEW-BACKED-DATA-020 and -021 — a SQLite database migrated by an
 * earlier release still holds an update trigger written for the table's
 * previous relation name.
 *
 * Such a trigger sits on the renamed relation (`<name>` → `<name>_base` when a
 * table gained its first lookup, and back when it lost its last one) under its
 * old name, its body naming the old relation. The config of such an app need
 * not change at the upgrade, so the boot must repair the trigger on the
 * checksum fast path too, whether the old name is now the lookup VIEW (-020)
 * or is gone (-021).
 *
 * Each spec plants the trigger such a release left, exactly as it was written
 * (`a_trigger_<old>_updated_at`, `UPDATE <old> … WHERE rowid = NEW.rowid`),
 * then boots the same config again — an upgrade with nothing else changed.
 * SQLite only: a PostgreSQL trigger runs a function bound to the table, and
 * its body names no relation.
 */
const SQLITE_ISO_NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`

/** The update trigger an earlier release left on `relation`, still written for `oldRelation`. */
const plantEarlierReleaseUpdateTrigger = async (
  executeQuery: (query: string) => Promise<unknown>,
  relation: string,
  oldRelation: string
): Promise<void> => {
  await executeQuery(
    `CREATE TRIGGER "a_trigger_${oldRelation}_updated_at"
AFTER UPDATE ON "${relation}"
FOR EACH ROW
BEGIN
  UPDATE "${oldRelation}" SET updated_at = ${SQLITE_ISO_NOW} WHERE rowid = NEW.rowid;
END`
  )
}

/** The names of the triggers SQLite holds on `relation`, sorted. */
const sqliteTriggerNames = async (
  executeQuery: (query: string) => Promise<{ rows: readonly Record<string, unknown>[] }>,
  relation: string
): Promise<readonly string[]> =>
  (
    await executeQuery(
      `SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = '${relation}' ORDER BY name`
    )
  ).rows.map((row) => String(row['name']))

/** Rename activity 1 through the records API and return what is stored afterwards. */
const renameFirstActivity = async (
  request: APIRequestContext,
  executeQuery: (query: string) => Promise<{ rows: readonly Record<string, unknown>[] }>,
  columns: string
): Promise<{ status: number; body: string; row: Record<string, unknown> | undefined }> => {
  const patched = await request.patch('/api/tables/activities/records/1', {
    data: { fields: { subject: 'Follow-up call' } },
  })
  const after = await executeQuery(`SELECT ${columns} FROM activities WHERE id = 1`)
  return { status: patched.status(), body: await patched.text(), row: after.rows[0] }
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: triggers an earlier release left on SQLite', () => {
  test(
    'MIGRATION-VIEW-BACKED-DATA-020: on SQLite, a boot with an unchanged config repairs the update trigger an earlier release left naming the lookup view, and a record update then saves',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedAdmin, request }) => {
      // GIVEN: a sales CRM whose activities gained a lookup and a formula, so
      // its rows now live in `activities_base` behind the `activities` view,
      // and an earlier release left on `activities_base` the update trigger it
      // had written for `activities` — its body still updating `activities`
      const engine = engineOptionsFor('sqlite', 'earlier-release-trigger-view')
      const config = salesCrm([...activityFields, ...activityComputedFields])
      await startServerWithSchema(salesCrm([...activityFields]), engine)
      await seedSalesCrm(executeQuery, false)
      await startServerWithSchema(config, engine)
      expect(await relationKind(executeQuery, 'sqlite', 'activities')).toBe('view')
      await plantEarlierReleaseUpdateTrigger(executeQuery, 'activities_base', 'activities')
      expect(await sqliteTriggerNames(executeQuery, 'activities_base')).toContain(
        'a_trigger_activities_updated_at'
      )
      const before = await executeQuery('SELECT updated_at FROM activities WHERE id = 1')
      const updatedBefore = updatedAtMillis(before.rows[0]?.['updated_at'])

      // WHEN: the app is upgraded and started again, its config unchanged,
      // and an admin renames the first activity through the records API
      await startServerWithSchema(config, engine)
      await createAuthenticatedAdmin({ email: 'crm-admin@example.com' })
      const { status, body, row } = await renameFirstActivity(
        request,
        executeQuery,
        'subject, contact_name, kind_icon, updated_at'
      )

      // THEN: the update is saved, read back with its lookup and formula, and
      // its update time moved on
      expect(status, body).toBe(200)
      expect({
        subject: row?.['subject'],
        contact_name: row?.['contact_name'],
        kind_icon: row?.['kind_icon'],
      }).toEqual({ subject: 'Follow-up call', contact_name: 'Ada Lovelace', kind_icon: 'phone' })
      expect(updatedAtMillis(row?.['updated_at'])).toBeGreaterThan(updatedBefore)

      // AND: the trigger written for the old name is gone, the table's own is in place
      const triggers = await sqliteTriggerNames(executeQuery, 'activities_base')
      expect(triggers).not.toContain('a_trigger_activities_updated_at')
      expect(triggers).toContain('a_trigger_activities_base_updated_at')
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-021: on SQLite, a boot with an unchanged config repairs the update trigger an earlier release left naming a base table that no longer exists, and a record update then saves',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedAdmin, request }) => {
      // GIVEN: a sales CRM whose activities lost their last lookup, so its rows
      // moved back from `activities_base` into a plain `activities` table, and
      // an earlier release left on `activities` the update trigger it had
      // written for `activities_base` — a table that no longer exists
      const engine = engineOptionsFor('sqlite', 'earlier-release-trigger-base')
      const config = salesCrm([...activityFields])
      await startServerWithSchema(config, engine)
      await seedSalesCrm(executeQuery, false)
      expect(await relationKind(executeQuery, 'sqlite', 'activities')).toBe('table')
      expect(await relationKind(executeQuery, 'sqlite', 'activities_base')).toBe('absent')
      await plantEarlierReleaseUpdateTrigger(executeQuery, 'activities', 'activities_base')
      expect(await sqliteTriggerNames(executeQuery, 'activities')).toContain(
        'a_trigger_activities_base_updated_at'
      )
      const before = await executeQuery('SELECT updated_at FROM activities WHERE id = 1')
      const updatedBefore = updatedAtMillis(before.rows[0]?.['updated_at'])

      // WHEN: the app is upgraded and started again, its config unchanged,
      // and an admin renames the first activity through the records API
      await startServerWithSchema(config, engine)
      await createAuthenticatedAdmin({ email: 'crm-admin@example.com' })
      const { status, body, row } = await renameFirstActivity(
        request,
        executeQuery,
        'subject, updated_at'
      )

      // THEN: the update is saved and its update time moved on
      expect(status, body).toBe(200)
      expect(row?.['subject']).toBe('Follow-up call')
      expect(updatedAtMillis(row?.['updated_at'])).toBeGreaterThan(updatedBefore)

      // AND: the trigger written for the old name is gone, the table's own is in place
      const triggers = await sqliteTriggerNames(executeQuery, 'activities')
      expect(triggers).not.toContain('a_trigger_activities_base_updated_at')
      expect(triggers).toContain('a_trigger_activities_updated_at')
    }
  )
})

/**
 * MIGRATION-VIEW-BACKED-DATA-024, on SQLite: a worked-out field shows what it works
 * out, under its own name, when its table also holds a column of that name.
 *
 * An earlier release, replacing a typed field by a lookup of the same name, left the
 * typed column in `hires_base`, and wrote the view over every column of it.
 * PostgreSQL holds no such table: it refuses a view that gives one name twice.
 * Each machine counts its hires, and deleting is allowed there once a cost is shown.
 */
const equipmentHire = (
  withCost = false,
  rate: 'looked up' | 'worked out' | 'worked out, deletion allowed' = 'looked up'
) => ({
  name: 'equipment-hire',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'machines',
      ...(withCost ? { allowDestructive: true } : {}),
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'daily_rate', type: 'integer' as const },
        {
          id: 3,
          name: 'hires',
          type: 'relationship' as const,
          relatedTable: 'hires',
          relationType: 'one-to-many' as const,
          foreignKey: 'machine',
        },
        { id: 4, name: 'times_hired', type: 'count' as const, relationshipField: 'hires' },
      ],
    },
    {
      id: 2,
      name: 'hires',
      ...(rate === 'worked out, deletion allowed' ? { allowDestructive: true } : {}),
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'machine',
          type: 'relationship' as const,
          relatedTable: 'machines',
          relationType: 'many-to-one' as const,
        },
        { id: 3, name: 'days', type: 'integer' as const },
        rate === 'looked up'
          ? {
              id: 4,
              name: 'rate',
              type: 'lookup' as const,
              relationshipField: 'machine',
              relatedField: 'daily_rate',
            }
          : {
              id: 4,
              name: 'rate',
              type: 'formula' as const,
              formula: 'days * 9',
              resultType: 'number' as const,
            },
        ...(withCost
          ? [
              {
                id: 5,
                name: 'cost',
                type: 'formula' as const,
                formula: 'days * rate',
                resultType: 'number' as const,
              },
            ]
          : []),
      ],
    },
  ],
})

/** The filter that keeps the hires at `rate` a day. */
const rateIs = (rate: number) =>
  `?filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'rate', operator: 'equals', value: rate }] }))}`

type HireFixtures = Parameters<Parameters<typeof test>[2]>[0]

/** A hire that shows its machine's rate, 35, beside a column holding the rate typed before, 20. */
const hireBesideATypedRate = async (
  {
    startServerWithSchema,
    executeQuery,
  }: Pick<HireFixtures, 'startServerWithSchema' | 'executeQuery'>,
  engine: ReturnType<typeof engineOptionsFor>
): Promise<void> => {
  // GIVEN: a hire that shows the daily rate of its machine, 35
  await startServerWithSchema(equipmentHire(), { ...engine, freshDatabase: true })
  await executeQuery([
    `INSERT INTO machines (id, label, daily_rate) VALUES (1, 'Mini digger', 35)`,
    `INSERT INTO hires (customer, machine, days) VALUES ('Atelier Morel', 1, 2)`,
  ])

  // AND: the table and the view as the earlier release left them, the rate typed
  // by hand before the lookup, 20, still in a column of the same name
  await executeQuery([
    'DROP VIEW hires',
    'ALTER TABLE hires_base ADD COLUMN rate INTEGER',
    'UPDATE hires_base SET rate = 20',
    `CREATE VIEW hires AS SELECT base.*, (SELECT r.daily_rate FROM machines AS r WHERE r.id = base.machine) AS rate FROM hires_base AS base`,
  ])
}

/**
 * MIGRATION-VIEW-BACKED-DATA-025, on SQLite: a formula takes the place of a lookup
 * whose table also holds a column of its name, with the rate typed in it.
 */
const expectATypedRateToBeAskedAbout = async (
  fixtures: Pick<
    HireFixtures,
    'startServerWithSchema' | 'createAuthenticatedAdmin' | 'request' | 'executeQuery'
  >
): Promise<void> => {
  const { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } = fixtures
  const engine = engineOptionsFor('sqlite', 'formula-over-a-typed-column')
  const shownRate = async () => {
    const answer = await request.get('/api/tables/hires/records/1')
    expect(answer.status(), await answer.text()).toBe(200)
    return Number(((await answer.json()) as { fields: Record<string, unknown> }).fields['rate'])
  }

  // GIVEN: a hire showing its machine's rate, 35, beside the rate typed before, 20,
  // in an app started again with nothing edited
  await hireBesideATypedRate(fixtures, engine)
  await startServerWithSchema(equipmentHire(), { ...engine, stopPreviousFirst: true })
  await createAuthenticatedAdmin()
  expect(await shownRate()).toBe(35)

  // WHEN: a formula takes the place of the lookup
  const asked = await startServerWithSchema(equipmentHire(false, 'worked out'), {
    ...engine,
    stopPreviousFirst: true,
  }).then(
    () => 'the app started',
    (error: unknown) => String(error)
  )

  // THEN: the start asks, naming the table and the field, and the typed rate is
  // still in the table
  expect(asked).toMatch(/\bhires\b/)
  expect(asked).toMatch(/\brate\b/)
  expect(asked).toContain('allowDestructive')
  expect((await executeQuery('SELECT rate FROM hires_base')).rows).toEqual([{ rate: 20 }])

  // WHEN: the table allows it
  await startServerWithSchema(equipmentHire(false, 'worked out, deletion allowed'), engine)
  await createAuthenticatedAdmin()

  // THEN: the field shows what the formula works out, two days at 9
  expect(await shownRate()).toBe(18)
}

/** MIGRATION-VIEW-BACKED-DATA-024: a field shows what it works out, beside a column of its name. */
const expectWorkedOutValueUnderItsName = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  executeQuery,
}: Pick<
  HireFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'request' | 'executeQuery'
>): Promise<void> => {
  const engine = engineOptionsFor('sqlite', 'column-of-the-same-name')
  const listed = async (query = '') => {
    const answer = await request.get(`/api/tables/hires/records${query}`)
    expect(answer.status(), await answer.text()).toBe(200)
    return (
      (await answer.json()) as { records: ReadonlyArray<{ fields: Record<string, unknown> }> }
    ).records.map((record) => record.fields)
  }
  // GIVEN: a hire showing its machine's rate, 35, beside the rate typed before, 20
  await hireBesideATypedRate({ startServerWithSchema, executeQuery }, engine)
  // AND: the machine, hired once, beside the number of hires typed by hand, 12
  await executeQuery([
    'ALTER TABLE machines_base ADD COLUMN times_hired INTEGER',
    'UPDATE machines_base SET times_hired = 12',
  ])
  const machine = async () => {
    const answer = await request.get('/api/tables/machines/records/1')
    expect(answer.status(), await answer.text()).toBe(200)
    const { fields } = (await answer.json()) as { fields: Record<string, unknown> }
    const { rows } = await executeQuery('SELECT times_hired FROM machines_base')
    return { counted: Number(fields['times_hired']), typed: rows }
  }

  // WHEN: the same app is started again, nothing edited
  await startServerWithSchema(equipmentHire(), {
    ...engine,
    stopPreviousFirst: true,
  })
  await createAuthenticatedAdmin()

  // THEN: the list gives the rate of the machine, under the names the app declares
  // and no other
  const [hire, ...others] = await listed()
  expect(others).toEqual([])
  expect(Object.keys(hire ?? {}).toSorted()).toEqual(['customer', 'days', 'machine', 'rate'])
  expect(Number(hire?.['rate'])).toBe(35)

  // AND: so does the record alone
  const single = await request.get('/api/tables/hires/records/1')
  expect(single.status()).toBe(200)
  const record = (await single.json()) as { fields: Record<string, unknown> }
  const { fields } = record
  expect(Object.keys(record).filter((key) => key.startsWith('rate'))).toEqual(['rate'])
  expect(Object.keys(fields).toSorted()).toEqual(['customer', 'days', 'machine', 'rate'])
  expect(Number(fields['rate'])).toBe(35)

  // AND: the machine shows the one hire it counts, and the number typed is in the table
  expect(await machine()).toEqual({ counted: 1, typed: [{ times_hired: 12 }] })

  // AND: a filter finds the hire by the rate it shows
  expect(await listed(rateIs(35))).toHaveLength(1)
  expect(await listed(rateIs(20))).toHaveLength(0)

  // WHEN: the hire is changed, then the app gains a formula that reads the rate, and
  // allows deleting on its machines
  const changed = await request.patch('/api/tables/hires/records/1', {
    data: { fields: { days: 3 } },
  })
  expect(changed.status(), await changed.text()).toBe(200)
  await startServerWithSchema(equipmentHire(true), engine)

  // THEN: the cost is three days at 35
  const [costed] = await listed()
  expect(Number(costed?.['rate'])).toBe(35)
  expect(Number(costed?.['cost'])).toBe(105)

  // AND: the rate typed by hand is still in the table
  const { rows } = await executeQuery('SELECT rate FROM hires_base')
  expect(rows).toEqual([{ rate: 20 }])
  // AND: so is the number of hires
  expect(await machine()).toEqual({ counted: 1, typed: [{ times_hired: 12 }] })
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: a worked-out field and a column of its name', () => {
  test(
    'MIGRATION-VIEW-BACKED-DATA-024: on SQLite, a worked-out field shows what it works out, under its own name, when its table also holds a column of that name',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: a hire showing its machine's rate, beside a column of the same name
      // WHEN: the app starts again, nothing edited, and its records are read
      // THEN: each answer gives the rate of the machine, under its one name
      await expectWorkedOutValueUnderItsName({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      })
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-025: on SQLite, a formula that takes the place of a lookup is asked about when its table also holds a column of that name with values typed in it',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: a hire showing its machine's rate, beside a column holding a typed one
      // WHEN: a formula takes the place of the lookup
      // THEN: the start asks and the typed rate stays, until the table allows it
      await expectATypedRateToBeAskedAbout({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      })
    }
  )
})

/**
 * MIGRATION-VIEW-BACKED-DATA-009 — a boot rebuilds a lookup view whose
 * installed definition is not the one the engine generates, config unchanged.
 *
 * A view-backed table's view is DERIVED: the engine writes its SQL from the
 * config, so a newer engine may write a new definition for the same config,
 * whose checksum has not moved. DEC-228 point 1: the engine rebuilds its views
 * whenever the definitions it would generate differ from the installed ones.
 *
 * The spec stands in for "an older binary" by installing another definition of
 * the lookup, one that counts trashed notes, then reboots the same config on
 * the same database.
 */
const plannedNotes = {
  id: 11,
  name: 'notes',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'project',
      type: 'relationship' as const,
      relatedTable: 'projects',
      relationType: 'many-to-one' as const,
      displayField: 'title',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const plannedProjects = {
  id: 12,
  name: 'projects',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'note_titles',
      type: 'lookup' as const,
      relationshipField: 'project',
      relatedField: 'title',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The plain table first: the order in which an app most often declares them. */
const plannedApp = { name: 'test-app', tables: [plannedNotes, plannedProjects] }

/** The `projects` view as an older engine wrote it: every note counted, trashed or not. */
const installOlderProjectsView = async (
  executeQuery: (query: string | string[]) => Promise<unknown>,
  dialect: 'postgres' | 'sqlite'
): Promise<void> => {
  await (dialect === 'postgres'
    ? executeQuery(
        `CREATE OR REPLACE VIEW projects AS SELECT base.*, (SELECT string_agg(n.title::text, ', ' ORDER BY n.title) FROM notes AS n WHERE n.project = base.id) AS note_titles FROM projects_base AS base`
      )
    : executeQuery([
        'DROP VIEW projects',
        `CREATE VIEW projects AS SELECT base.*, (SELECT group_concat(n.title, ', ') FROM notes AS n WHERE n.project = base.id) AS note_titles FROM projects_base AS base`,
      ]))
}

/** The note titles the records API reads on the studio rebrand. */
const rebrandNoteTitles = async (request: {
  get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
}): Promise<unknown> => {
  const response = await request.get('/api/tables/projects/records/1')
  expect(response.status()).toBe(200)
  return ((await response.json()) as { fields: { note_titles?: unknown } }).fields.note_titles
}

eachDialect(
  'US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: installed view definitions',
  (dialect) => {
    test(
      'MIGRATION-VIEW-BACKED-DATA-009: a boot with unchanged config rebuilds a lookup view whose installed definition is not the one the engine generates',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a project with a live note and a note moved to the trash, read
        // through a lookup of its notes' titles — the trashed one left out
        const engine = engineOptionsFor(dialect, 'installed-view')
        await startServerWithSchema(plannedApp, engine)
        const trashedAt = dialect === 'postgres' ? 'NOW()' : 'CURRENT_TIMESTAMP'
        await executeQuery([
          "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand')",
          `INSERT INTO notes (id, title, project, deleted_at) VALUES (1, 'Budget review', 1, NULL), (2, 'Retired brief', 1, ${trashedAt})`,
        ])
        expect(await rebrandNoteTitles(request)).toBe('Budget review')

        // AND: the database holds the view an older engine wrote, which still
        // counts the trashed note (control: the older definition is in effect)
        await installOlderProjectsView(executeQuery, dialect)
        expect(await rebrandNoteTitles(request)).toBe('Budget review, Retired brief')

        // WHEN: the operator restarts the same config on the same database
        await startServerWithSchema(plannedApp, { ...engine, stopPreviousFirst: true })

        // THEN: the view answers the definition the engine generates — the trashed
        // note is read nowhere, and no filter finds the project through it
        expect(await rebrandNoteTitles(request)).toBe('Budget review')
        const found = await request.get(
          `/api/tables/projects/records?filter=${encodeURIComponent(
            JSON.stringify({
              and: [{ field: 'note_titles', operator: 'contains', value: 'Retired' }],
            })
          )}`
        )
        expect(found.status()).toBe(200)
        expect(((await found.json()) as { records: readonly unknown[] }).records).toEqual([])
      }
    )
  }
)

/**
 * MIGRATION-VIEW-BACKED-DATA-010 / -011 — a computed field on a SCOPE table.
 *
 * A table listed in `auth.scopeTables` is keyed by a generated text id rather
 * than an integer, so a grant can name its records in one portable column. A
 * `count` (or `rollup`, or `lookup`) field makes the same table view-backed:
 * the rows live in `projects_base` behind a `projects` view. The two rules
 * meet on the id: the base table must be the one keyed by text, or an insert
 * through the view leaves its id empty and the base table refuses it. And when
 * the computed field is later removed, the rows move back into a plain
 * `projects` table — every table that links to them must then point at
 * `projects`, never at a `projects_base` that no longer exists.
 */
const scopedPortalAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [{ name: 'client' }],
  scopeTables: ['projects'],
}

/** The scoped table's plain columns, and the one-to-many side of its tasks. */
const scopedProjectsBaseFields = [
  { id: 1, name: 'name', type: 'single-line-text' as const },
  {
    id: 2,
    name: 'tasks',
    type: 'relationship' as const,
    relatedTable: 'tasks',
    relationType: 'one-to-many' as const,
    foreignKey: 'project',
  },
]

/** The scoped table with the computed count that makes it view-backed. */
const scopedProjectsCounted = {
  id: 20,
  name: 'projects',
  fields: [
    ...scopedProjectsBaseFields,
    { id: 3, name: 'task_count', type: 'count' as const, relationshipField: 'tasks' },
  ],
}

/** The same table once the count is removed — a plain table again. */
const scopedProjectsPlain = {
  id: 20,
  name: 'projects',
  fields: scopedProjectsBaseFields,
}

const scopedTasks = {
  id: 21,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'project',
      type: 'relationship' as const,
      relatedTable: 'projects',
      relationType: 'many-to-one' as const,
    },
  ],
}

const countedPortal = {
  name: 'client-portal',
  auth: scopedPortalAuth,
  tables: [scopedProjectsCounted, scopedTasks],
}

const plainPortal = {
  name: 'client-portal',
  auth: scopedPortalAuth,
  tables: [scopedProjectsPlain, scopedTasks],
}

/** Create one record through the records API as the signed-in admin; return its id. */
const createThrough = async (
  request: APIRequestContext,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<string> => {
  const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(created.status(), `creating a record in ${table}: ${await created.text()}`).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

eachDialect('US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: scope tables', (dialect) => {
  test(
    'MIGRATION-VIEW-BACKED-DATA-010: a count field on a scope table leaves its inserts working, keyed by a generated text id',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a client portal whose scoped `projects` table counts its tasks —
      // so it is both keyed by text and fronted by a view
      await startServerWithSchema(countedPortal, engineOptionsFor(dialect, 'scoped-count'))
      await createAuthenticatedAdmin()

      // WHEN: an admin creates a project through the records API
      const created = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Harbour refit' } },
      })

      // THEN: the insert succeeds, and the project is keyed by a generated text
      // id — not refused because the base table's id was left empty
      expect(created.status(), await created.text()).toBe(201)
      const projectId = String(((await created.json()) as { id: unknown }).id)
      expect(projectId).not.toMatch(/^\d+$/)

      // AND: tasks link to it, and the count reads them
      await createThrough(request, 'tasks', { title: 'Order the crane', project: projectId })
      await createThrough(request, 'tasks', { title: 'Book the divers', project: projectId })
      const read = await request.get('/api/tables/projects/records')
      expect(read.status()).toBe(200)
      const { records } = (await read.json()) as {
        records: ReadonlyArray<{ id: string; fields: { name?: string; task_count?: unknown } }>
      }
      expect(records).toHaveLength(1)
      expect(records[0]?.id).toBe(projectId)
      expect(records[0]?.fields.name).toBe('Harbour refit')
      expect(Number(records[0]?.fields.task_count)).toBe(2)
    }
  )

  test(
    'MIGRATION-VIEW-BACKED-DATA-011: removing the count field from a scope table leaves inserts into it and into the tables linking to it working',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the portal booted with the count, so `projects` is view-backed and
      // `tasks` was created linking to its rows
      const engine = engineOptionsFor(dialect, 'scoped-count-removed')
      await startServerWithSchema(countedPortal, engine)
      expect(await relationKind(executeQuery, dialect, 'projects')).toBe('view')

      // WHEN: the author removes the count, and the same database is migrated
      await startServerWithSchema(plainPortal, engine)

      // THEN: `projects` is a plain table again, with no base table left behind
      expect(await relationKind(executeQuery, dialect, 'projects')).toBe('table')
      expect(await relationKind(executeQuery, dialect, 'projects_base')).toBe('absent')

      // AND: an admin creates a project, then a task linking to it — the task
      // insert would fail on a link still pointing at the removed base table
      await createAuthenticatedAdmin()
      const projectId = await createThrough(request, 'projects', { name: 'Quayside lighting' })
      expect(projectId).not.toMatch(/^\d+$/)
      await createThrough(request, 'tasks', { title: 'Survey the quay', project: projectId })
      const tasks = await request.get('/api/tables/tasks/records')
      const { records } = (await tasks.json()) as {
        records: ReadonlyArray<{ fields: { title?: string; project?: unknown } }>
      }
      expect(records.map((record) => record.fields.title)).toEqual(['Survey the quay'])
      expect(String(records[0]?.fields.project)).toBe(projectId)
    }
  )
})

/**
 * MIGRATION-VIEW-BACKED-DATA-022 and -023 — a table keeps following its config when
 * it gains its first computed field or loses its last one.
 *
 * The rows change relation then: `bookings` becomes `bookings_base` under a view, or
 * the reverse. What the config asks of the table (a unique reference, a number of
 * bookings per room) belongs to the config, not to the relation's name of the day:
 * taken off, it is gone; kept, it holds.
 */
const bookingRooms = {
  id: 1,
  name: 'rooms',
  fields: [
    { id: 1, name: 'label', type: 'single-line-text' as const },
    { id: 2, name: 'daily_rate', type: 'integer' as const },
  ],
}

interface BookingsEdit {
  /** A booking reference is given once. */
  readonly uniqueReference?: boolean
  /** How many bookings one room takes; no limit when left out. */
  readonly perRoom?: number
  /** The bookings show the rate of their room. */
  readonly withRate?: boolean
  /** The most days a booking lasts. */
  readonly maxDays?: number
  /** The formula of the cost; no cost when left out. */
  readonly cost?: string
}

/** A meeting-room app: rooms, and the bookings that link to them. */
const bookingsApp = (edit: BookingsEdit = {}) => ({
  name: 'meeting-rooms',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    bookingRooms,
    {
      id: 2,
      name: 'bookings',
      fields: [
        {
          id: 1,
          name: 'reference',
          type: 'single-line-text' as const,
          ...(edit.uniqueReference === true ? { unique: true } : {}),
        },
        {
          id: 2,
          name: 'room',
          type: 'relationship' as const,
          relatedTable: 'rooms',
          relationType: 'many-to-one' as const,
          ...(edit.perRoom === undefined ? {} : { maxPerTarget: edit.perRoom }),
        },
        {
          id: 3,
          name: 'days',
          type: 'integer' as const,
          ...(edit.maxDays === undefined ? {} : { max: edit.maxDays }),
        },
        ...(edit.cost === undefined
          ? []
          : [
              {
                id: 5,
                name: 'cost',
                type: 'formula' as const,
                formula: edit.cost,
                resultType: 'number' as const,
              },
            ]),
        ...(edit.withRate === true
          ? [
              {
                id: 4,
                name: 'room_rate',
                type: 'lookup' as const,
                relationshipField: 'room',
                relatedField: 'daily_rate',
              },
            ]
          : []),
      ],
    },
  ],
})

/** The status of a booking of the Harbour room made through the records API. */
const bookHarbourRoom = async (request: APIRequestContext, reference: string): Promise<number> => {
  const made = await request.post('/api/tables/bookings/records', {
    data: { fields: { reference, room: 1, days: 2 } },
  })
  return made.status()
}

const seedHarbourRoom = (executeQuery: (query: string) => Promise<unknown>) =>
  executeQuery(`INSERT INTO rooms (id, label, daily_rate) VALUES (1, 'Harbour room', 35)`)

/** MIGRATION-VIEW-BACKED-DATA-022: the limits of a table whose rows move beside a view, and back. */
const expectLimitsToFollowTheConfig = async ({
  dialect,
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  executeQuery,
}: Pick<
  Fixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'request' | 'executeQuery'
> & {
  readonly dialect: 'postgres' | 'sqlite'
}): Promise<void> => {
  // GIVEN: bookings with a unique reference, at most one per room, one booking made
  const engine = engineOptionsFor(dialect, 'limits-gained-lookup')
  await startServerWithSchema(bookingsApp({ uniqueReference: true, perRoom: 1 }), {
    ...engine,
    freshDatabase: true,
  })
  await seedHarbourRoom(executeQuery)
  await createAuthenticatedAdmin()
  expect(await bookHarbourRoom(request, 'B-001')).toBe(201)

  // WHEN: the bookings gain the rate of their room
  await startServerWithSchema(
    bookingsApp({ uniqueReference: true, perRoom: 1, withRate: true }),
    engine
  )

  // THEN: the room is still full
  expect(await relationKind(executeQuery, dialect, 'bookings')).toBe('view')
  expect(await bookHarbourRoom(request, 'B-002')).toBe(409)

  // WHEN: the room takes three bookings
  await startServerWithSchema(
    bookingsApp({ uniqueReference: true, perRoom: 3, withRate: true }),
    engine
  )

  // THEN: a second booking is taken, and a reference given twice is not
  expect(await bookHarbourRoom(request, 'B-002')).toBe(201)
  expect(await bookHarbourRoom(request, 'B-002')).toBe(409)

  // WHEN: a reference may be given twice
  await startServerWithSchema(bookingsApp({ perRoom: 3, withRate: true }), engine)

  // THEN: the third booking is taken under the same reference, and a fourth is not
  expect(await bookHarbourRoom(request, 'B-002')).toBe(201)
  expect(await bookHarbourRoom(request, 'B-004')).toBe(409)

  // WHEN: the bookings lose the rate of their room
  await startServerWithSchema(bookingsApp({ perRoom: 3 }), engine)

  // THEN: the room is full, as before
  expect(await relationKind(executeQuery, dialect, 'bookings')).toBe('table')
  expect(await bookHarbourRoom(request, 'B-004')).toBe(409)

  // WHEN: the room takes four bookings
  await startServerWithSchema(bookingsApp({ perRoom: 4 }), engine)

  // THEN: the fourth is taken
  expect(await bookHarbourRoom(request, 'B-004')).toBe(201)
}

eachDialect('US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: limits of the table', (dialect) => {
  test(
    'MIGRATION-VIEW-BACKED-DATA-022: a table that gains its first lookup or loses its last one takes the records its config allows, and no other',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: bookings with a unique reference and a limit per room
      // WHEN: they gain the rate of their room, then lose it, as the limits change
      // THEN: each start takes the bookings its config allows, and no other
      await expectLimitsToFollowTheConfig({
        dialect,
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      })
    }
  )
})

/** MIGRATION-VIEW-BACKED-DATA-023: a column that only ever held worked-out results goes without asking. */
const expectWorkedOutColumnToGo = async ({
  startServerWithSchema,
  executeQuery,
}: Pick<Fixtures, 'startServerWithSchema' | 'executeQuery'>): Promise<void> => {
  // GIVEN: a booking of two days at 35, its cost read from the rate of its room
  const engine = engineOptionsFor('sqlite', 'worked-out-column')
  const costed = { withRate: true, cost: 'days * room_rate' }
  await startServerWithSchema(bookingsApp(costed), { ...engine, freshDatabase: true })
  await seedHarbourRoom(executeQuery)
  await executeQuery(`INSERT INTO bookings (reference, room, days) VALUES ('B-001', 1, 2)`)

  // AND: the column an earlier release left in the table, from when the cost was
  // worked out from the days alone
  await executeQuery(
    'ALTER TABLE bookings_base ADD COLUMN cost INTEGER GENERATED ALWAYS AS (days * 80) VIRTUAL'
  )

  // WHEN: a booking may last five days at most, an edit that copies the table
  await startServerWithSchema(bookingsApp({ ...costed, maxDays: 5 }), engine)

  // THEN: the app starts with nothing to allow, and the cost is two days at 35
  const { rows } = await executeQuery('SELECT * FROM bookings')
  expect(rows).toHaveLength(1)
  expect(Number(rows[0]?.['cost'])).toBe(70)
  expect(rows[0]?.['reference']).toBe('B-001')

  // AND: the table holds no column of that name any more
  const { rows: columns } = await executeQuery(
    `SELECT name FROM pragma_table_xinfo('bookings_base')`
  )
  expect(columns.map((column) => column['name'])).not.toContain('cost')
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: a column of worked-out results', () => {
  test(
    'MIGRATION-VIEW-BACKED-DATA-023: on SQLite, a column that only ever held worked-out results goes without asking, and the field shows what it works out',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a cost read from the rate, beside the column of results an earlier release left
      // WHEN: the app starts on an edit that copies the table
      // THEN: nothing is asked, the cost is right, and the column is gone
      await expectWorkedOutColumnToGo({ startServerWithSchema, executeQuery })
    }
  )
})

/**
 * MIGRATION-VIEW-BACKED-DATA-012 … -017 — a declared table view survives the DDL
 * a migration runs on the tables around it.
 *
 * The shape under test: `assets` carries a lookup, so it is view-backed: its
 * rows live in `assets_base` and `assets` is the engine's lookup VIEW. Its
 * declared table view `register_by_category` (sorts + groupBy) is a database
 * VIEW `SELECT * FROM assets ORDER BY category`.
 *
 * The migration drops every lookup view before the table DDL and recreates the
 * views at the end, so a declared table view left standing would name a relation
 * that does not exist for that window. SQLite re-validates every view of the
 * schema on `ALTER TABLE … RENAME COLUMN` and `ALTER TABLE … DROP COLUMN` — on
 * every host — and on `ALTER TABLE … RENAME TO` (the last step of a table
 * rebuild) wherever `legacy_alter_table` is off, which is the default of the
 * SQLite Bun bundles on Linux. Each of those would abort on a dangling view, so
 * the declared views are dropped and rebuilt too. The specs below use the edits
 * an author makes every day.
 *
 * PostgreSQL drops the lookup views with CASCADE, which takes the dependent
 * table views with them, so the view-backed half does not fail there. The
 * PostgreSQL hazard is the plain one: a declared view over a PLAIN table
 * blocks `ALTER TABLE … DROP COLUMN` and `ALTER COLUMN … TYPE` on that table
 * ("other objects depend on it") unless the view is dropped first (-016, -017).
 */

/** Where an asset sits. Plain table: `assets` links to it many-to-one. */
const locationFields = [
  { id: 1, name: 'name', type: 'single-line-text' as const, unique: true },
  { id: 2, name: 'building', type: 'single-line-text' as const },
  { id: 3, name: 'floor_note', type: 'long-text' as const },
]

const locations = { id: 30, name: 'locations', fields: locationFields }

/** `building` renamed to `site` — the same field id, so it is a rename, not a drop + add. */
const locationsBuildingRenamed = {
  ...locations,
  fields: locationFields.map((field) => (field.id === 2 ? { ...field, name: 'site' } : field)),
}

/** `floor_note` removed, with the table-level consent a column drop requires. */
const locationsFloorNoteRemoved = {
  ...locations,
  allowDestructive: true,
  fields: locationFields.filter((field) => field.id !== 3),
}

/**
 * `building` made required. SQLite never emits `ALTER COLUMN`: a nullability
 * change rebuilds the table (create, copy, drop, `RENAME TO`).
 */
const locationsBuildingRequired = {
  ...locations,
  fields: locationFields.map((field) => (field.id === 2 ? { ...field, required: true } : field)),
}

/** The asset register's plain columns. */
const assetFields = [
  { id: 1, name: 'asset_tag', type: 'single-line-text' as const, required: true },
  { id: 2, name: 'category', type: 'single-line-text' as const },
  { id: 3, name: 'serial', type: 'single-line-text' as const },
  {
    id: 4,
    name: 'location',
    type: 'relationship' as const,
    relatedTable: 'locations',
    relationType: 'many-to-one' as const,
  },
]

/** The lookup that makes `assets` view-backed. */
const locationNameLookup = {
  id: 5,
  name: 'location_name',
  type: 'lookup' as const,
  relationshipField: 'location',
  relatedField: 'name',
}

/** The declared table view, shaped like the template's: sorted, grouped, no filter. */
const registerByCategory = {
  id: 'register_by_category',
  name: 'Register by category',
  sorts: [{ field: 'asset_tag', direction: 'asc' as const }],
  groupBy: { field: 'category' },
}

const assets = {
  id: 31,
  name: 'assets',
  fields: [...assetFields, locationNameLookup],
  views: [registerByCategory],
}

/** `serial` renamed to `serial_number` on the view-backed table itself. */
const assetsSerialRenamed = {
  ...assets,
  fields: assets.fields.map((field) =>
    field.id === 3 ? { ...field, name: 'serial_number' } : field
  ),
}

const registerApp = <L, A = typeof assets>(locationsTable: L, assetsTable?: A) => ({
  name: 'asset-register',
  tables: [locationsTable, assetsTable ?? assets],
})

/** Two locations and three assets, categories distinct so the grouped order is total. */
const seedRegister = async (
  executeQuery: (query: string | string[]) => Promise<unknown>
): Promise<void> => {
  await executeQuery([
    `INSERT INTO locations (name, building, floor_note) VALUES
     ('Head office', 'North wing', 'Second floor, by the lifts'),
     ('Warehouse', 'Dock 4', 'Mezzanine')`,
    `INSERT INTO assets (asset_tag, category, serial, location) VALUES
     ('AST-0003', 'Laptops', 'SN-993', 1),
     ('AST-0001', 'Furniture', 'SN-120', 2),
     ('AST-0002', 'Audio-visual', 'SN-541', 1)`,
  ])
}

/** The register as its declared view returns it: grouped by category, lookup resolved. */
const REGISTER_BY_CATEGORY = [
  { asset_tag: 'AST-0002', category: 'Audio-visual', location_name: 'Head office' },
  { asset_tag: 'AST-0001', category: 'Furniture', location_name: 'Warehouse' },
  { asset_tag: 'AST-0003', category: 'Laptops', location_name: 'Head office' },
] as const

/** Read the declared view with no ORDER BY of its own: the order is the view's. */
const readRegisterByCategory = async (
  executeQuery: (query: string) => Promise<{ rows: readonly Record<string, unknown>[] }>
): Promise<readonly Record<string, unknown>[]> =>
  (await executeQuery('SELECT asset_tag, category, location_name FROM register_by_category')).rows

/** The asset rows through the lookup view, in id order. */
const readAssets = async (
  executeQuery: (query: string) => Promise<{ rows: readonly Record<string, unknown>[] }>
): Promise<readonly Record<string, unknown>[]> =>
  (await executeQuery('SELECT id, asset_tag, location, location_name FROM assets ORDER BY id')).rows

const ASSET_ROWS = [
  { id: 1, asset_tag: 'AST-0003', location: 1, location_name: 'Head office' },
  { id: 2, asset_tag: 'AST-0001', location: 2, location_name: 'Warehouse' },
  { id: 3, asset_tag: 'AST-0002', location: 1, location_name: 'Head office' },
] as const

/** A plain table carrying its own declared view — no lookup anywhere. */
const roomFields = [
  { id: 1, name: 'name', type: 'single-line-text' as const },
  { id: 2, name: 'desk_count', type: 'single-line-text' as const },
  { id: 3, name: 'cleaning_note', type: 'long-text' as const },
]

const roomsByName = {
  id: 'rooms_by_name',
  name: 'Rooms by name',
  sorts: [{ field: 'name', direction: 'asc' as const }],
}

const rooms = { id: 32, name: 'rooms', fields: roomFields, views: [roomsByName] }

const seedRooms = async (executeQuery: (query: string) => Promise<unknown>): Promise<void> => {
  await executeQuery(
    `INSERT INTO rooms (name, desk_count, cleaning_note) VALUES
     ('Workshop', '12', 'Mondays'), ('Boardroom', '40', 'Daily')`
  )
}

eachDialect(
  'US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: declared table views across table DDL',
  (dialect) => {
    test(
      'MIGRATION-VIEW-BACKED-DATA-012: renaming a field of another table leaves the app starting and the table view over a view-backed table readable',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a view-backed `assets` table (it looks up its location's name)
        // with a declared table view grouped by category, linked many-to-one to
        // a plain `locations` table — both populated
        const engine = engineOptionsFor(dialect, 'table-view-field-renamed')
        await startServerWithSchema(registerApp(locations), engine)
        await seedRegister(executeQuery)
        expect(await relationKind(executeQuery, dialect, 'assets')).toBe('view')
        expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)

        // WHEN: the author renames `locations.building` to `site` (same field id) and
        // the app restarts on the same database. On SQLite `RENAME COLUMN`
        // re-validates every view of the schema
        await startServerWithSchema(registerApp(locationsBuildingRenamed), engine)

        // THEN: the app started, both tables kept their rows (the renamed column
        // kept its values), and the table view returns the register as declared
        const locationRows = await executeQuery('SELECT id, name, site FROM locations ORDER BY id')
        expect(locationRows.rows).toEqual([
          { id: 1, name: 'Head office', site: 'North wing' },
          { id: 2, name: 'Warehouse', site: 'Dock 4' },
        ])
        expect(await readAssets(executeQuery)).toEqual(ASSET_ROWS)
        expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)
      }
    )

    test(
      'MIGRATION-VIEW-BACKED-DATA-013: removing a field of another table leaves the app starting and the table view over a view-backed table readable',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: the same populated register — view-backed `assets` with its
        // grouped table view, linked to `locations`
        const engine = engineOptionsFor(dialect, 'table-view-field-removed')
        await startServerWithSchema(registerApp(locations), engine)
        await seedRegister(executeQuery)
        expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)

        // WHEN: the author removes `locations.floor_note`, with the table's
        // `allowDestructive: true`, and the app restarts on the same database. On
        // SQLite `DROP COLUMN` re-validates every view of the schema
        await startServerWithSchema(registerApp(locationsFloorNoteRemoved), engine)

        // THEN: the app started, the column is gone, every row is still there,
        // and the table view returns the register as declared
        const locationRows = await executeQuery(
          'SELECT id, name, building FROM locations ORDER BY id'
        )
        expect(locationRows.rows).toEqual([
          { id: 1, name: 'Head office', building: 'North wing' },
          { id: 2, name: 'Warehouse', building: 'Dock 4' },
        ])
        await expect(executeQuery('SELECT floor_note FROM locations')).rejects.toThrow(/floor_note/)
        expect(await readAssets(executeQuery)).toEqual(ASSET_ROWS)
        expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)
      }
    )

    test(
      'MIGRATION-VIEW-BACKED-DATA-014: rebuilding another table leaves the app starting and the table view over a view-backed table readable',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: the same populated register
        const engine = engineOptionsFor(dialect, 'table-view-table-rebuilt')
        await startServerWithSchema(registerApp(locations), engine)
        await seedRegister(executeQuery)
        expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)

        // WHEN: the author makes `locations.building` required and the app restarts.
        // On SQLite that rebuilds `locations`, and the rebuild's final `RENAME TO`
        // re-validates every view wherever `legacy_alter_table` is off (Linux's
        // bundled SQLite)
        await startServerWithSchema(registerApp(locationsBuildingRequired), engine)

        // THEN: the app started, `locations` kept its rows and its unique name,
        // and the table view returns the register as declared
        const locationRows = await executeQuery(
          'SELECT id, name, building FROM locations ORDER BY id'
        )
        expect(locationRows.rows).toEqual([
          { id: 1, name: 'Head office', building: 'North wing' },
          { id: 2, name: 'Warehouse', building: 'Dock 4' },
        ])
        await expect(
          executeQuery(`INSERT INTO locations (name, building) VALUES ('Warehouse', 'Annex')`)
        ).rejects.toThrow(/unique|duplicate/i)
        expect(await readAssets(executeQuery)).toEqual(ASSET_ROWS)
        expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)
      }
    )

    test(
      'MIGRATION-VIEW-BACKED-DATA-015: renaming a field of the view-backed table itself leaves the app starting and its table view readable',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: the same populated register
        const engine = engineOptionsFor(dialect, 'table-view-own-field-renamed')
        await startServerWithSchema(registerApp(locations), engine)
        await seedRegister(executeQuery)
        expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)

        // WHEN: the author renames `assets.serial` to `serial_number` (same field
        // id) — a column of `assets_base`, which the table view reads through the
        // lookup view — and the app restarts on the same database
        await startServerWithSchema(registerApp(locations, assetsSerialRenamed), engine)

        // THEN: the app started, the renamed column kept its values, and the
        // table view returns the register as declared, the renamed column with it
        const serials = await executeQuery(
          'SELECT asset_tag, serial_number FROM assets ORDER BY id'
        )
        expect(serials.rows).toEqual([
          { asset_tag: 'AST-0003', serial_number: 'SN-993' },
          { asset_tag: 'AST-0001', serial_number: 'SN-120' },
          { asset_tag: 'AST-0002', serial_number: 'SN-541' },
        ])
        expect(await readAssets(executeQuery)).toEqual(ASSET_ROWS)
        expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)
        const viewSerials = await executeQuery(
          'SELECT asset_tag, serial_number FROM register_by_category'
        )
        expect(viewSerials.rows).toEqual([
          { asset_tag: 'AST-0002', serial_number: 'SN-541' },
          { asset_tag: 'AST-0001', serial_number: 'SN-120' },
          { asset_tag: 'AST-0003', serial_number: 'SN-993' },
        ])
      }
    )

    test(
      'MIGRATION-VIEW-BACKED-DATA-016: removing a field of a plain table leaves its declared table view readable',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a plain `rooms` table — no lookup anywhere — with a declared
        // table view sorted by name, holding two rooms
        const engine = engineOptionsFor(dialect, 'plain-table-view-field-removed')
        await startServerWithSchema(
          {
            name: 'asset-register',
            tables: [
              {
                ...rooms,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          engine
        )
        await seedRooms(executeQuery)
        const before = await executeQuery('SELECT name, desk_count FROM rooms_by_name')
        expect(before.rows).toEqual([
          { name: 'Boardroom', desk_count: '40' },
          { name: 'Workshop', desk_count: '12' },
        ])

        // WHEN: the author removes `cleaning_note`, with the table's
        // `allowDestructive: true`, and the app restarts on the same database.
        // On PostgreSQL the view selects every column of `rooms`, so
        // `DROP COLUMN` is refused while it stands ("other objects depend on it")
        await startServerWithSchema(
          {
            name: 'asset-register',
            tables: [
              {
                ...rooms,
                allowDestructive: true,
                fields: roomFields.filter((field) => field.id !== 3),
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          engine
        )

        // THEN: the app started, the column is gone from the table, and the view
        // returns the same rooms in name order
        await expect(executeQuery('SELECT cleaning_note FROM rooms')).rejects.toThrow(
          /cleaning_note/
        )
        const after = await executeQuery('SELECT name, desk_count FROM rooms_by_name')
        expect(after.rows).toEqual([
          { name: 'Boardroom', desk_count: '40' },
          { name: 'Workshop', desk_count: '12' },
        ])
      }
    )

    test(
      'MIGRATION-VIEW-BACKED-DATA-017: changing the type of a field of a plain table leaves its declared table view readable',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: the same plain `rooms` table and its declared view, holding two
        // rooms
        const engine = engineOptionsFor(dialect, 'plain-table-view-type-changed')
        await startServerWithSchema(
          {
            name: 'asset-register',
            tables: [
              {
                ...rooms,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          engine
        )
        await seedRooms(executeQuery)
        const before = await executeQuery('SELECT name FROM rooms_by_name')
        expect(before.rows).toEqual([{ name: 'Boardroom' }, { name: 'Workshop' }])

        // WHEN: the author turns `desk_count` from a single-line into a long text
        // field — a widening every value survives (`VARCHAR(255)` to `TEXT` on
        // PostgreSQL, a rebuild on SQLite) — and the app restarts on the same
        // database. On PostgreSQL `ALTER COLUMN … TYPE` is refused for a column a
        // view selects ("cannot alter type of a column used by a view or rule")
        await startServerWithSchema(
          {
            name: 'asset-register',
            tables: [
              {
                ...rooms,
                fields: roomFields.map((field) =>
                  field.id === 2 ? { ...field, type: 'long-text' as const } : field
                ),
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          engine
        )

        // THEN: the app started, and the view returns the same rooms in name
        // order with their desk counts unchanged
        const after = await executeQuery('SELECT name, desk_count FROM rooms_by_name')
        expect(after.rows).toEqual([
          { name: 'Boardroom', desk_count: '40' },
          { name: 'Workshop', desk_count: '12' },
        ])
      }
    )
  }
)

eachDialect('US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA workflow', (dialect) => {
  test(
    'MIGRATION-VIEW-BACKED-DATA-REGRESSION: an operator evolves an app whose tables carry lookup fields and never loses a row',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
      const engineOptions = engineOptionsFor(dialect, 'regression')

      await test.step('MIGRATION-VIEW-BACKED-DATA-001: adding the first lookup field preserves the rows', async () => {
        await startServerWithSchema(
          { name: 'test-app', tables: [programmes, correspondancesPlain] },
          engineOptions
        )
        await seedTwoRows(executeQuery)

        await startServerWithSchema(
          { name: 'test-app', tables: [programmes, correspondancesViewBacked] },
          engineOptions
        )

        const after = await executeQuery(
          'SELECT label, name_target FROM correspondances ORDER BY id'
        )
        expect(after.rows).toEqual([
          { label: 'ACADEMIC', name_target: 'Reliure Fine' },
          { label: 'EXECUTIVE', name_target: 'Reliure Fine' },
        ])
      })

      await test.step('MIGRATION-VIEW-BACKED-DATA-002: an edit to another table preserves the view-backed rows', async () => {
        await startServerWithSchema(
          { name: 'test-app', tables: [programmesEdited, correspondancesViewBacked] },
          engineOptions
        )

        const after = await executeQuery('SELECT label FROM correspondances ORDER BY id')
        expect(after.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])
      })

      await test.step('MIGRATION-VIEW-BACKED-DATA-003: clearing the view by hand still preserves the rows', async () => {
        await executeQuery('DROP VIEW IF EXISTS correspondances')
        // Re-boot: the boot recreates the view dropped by hand above
        await startServerWithSchema(
          { name: 'test-app', tables: [programmesEdited, correspondancesViewBacked] },
          engineOptions
        )

        const after = await executeQuery('SELECT label FROM correspondances ORDER BY id')
        expect(after.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])
      })

      await test.step('MIGRATION-VIEW-BACKED-DATA-005: adding a datetime field keeps ids, creation dates and relationships', async () => {
        const before = await executeQuery(
          'SELECT id, label, created_at, programme FROM correspondances ORDER BY id'
        )
        expect(before.rows).toHaveLength(2)

        await startServerWithSchema(
          { name: 'test-app', tables: [programmesEdited, correspondancesViewBackedDated] },
          engineOptions
        )

        const after = await executeQuery(
          'SELECT id, label, created_at, programme FROM correspondances ORDER BY id'
        )
        expect(after.rows).toEqual(before.rows)
        const added = await executeQuery(
          'SELECT airtable_created_at FROM correspondances ORDER BY id'
        )
        expect(added.rows).toEqual([{ airtable_created_at: null }, { airtable_created_at: null }])
      })

      // Postgres only, as the @spec is: it reads the dropped column's absence from
      // `information_schema.columns`, and the ordering it pins — the view dropped
      // before `ALTER TABLE … DROP COLUMN`, rebuilt after — is the Postgres refusal
      // ("other objects depend on it"). On SQLite the step is not run.
      if (dialect === 'postgres') {
        await test.step('MIGRATION-VIEW-BACKED-DATA-006: removing a plain column keeps the rows and leaves the view readable', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                programmesEdited,
                {
                  ...correspondancesViewBackedDated,
                  fields: [
                    ...correspondancesViewBackedDated.fields,
                    { id: 5, name: 'note', type: 'long-text' as const },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            engineOptions
          )
          await executeQuery(`UPDATE correspondances SET note = 'imported from Airtable'`)

          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                programmesEdited,
                {
                  ...correspondancesViewBackedDated,
                  allowDestructive: true,
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            engineOptions
          )

          const after = await executeQuery(
            'SELECT label, name_target FROM correspondances ORDER BY id'
          )
          expect(after.rows).toEqual([
            { label: 'ACADEMIC', name_target: 'Reliure Fine' },
            { label: 'EXECUTIVE', name_target: 'Reliure Fine' },
          ])
          const noteColumn = await executeQuery(
            `SELECT column_name FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'correspondances_base' AND column_name = 'note'`
          )
          expect(noteColumn.rows).toEqual([])
        })
      }

      await test.step('MIGRATION-VIEW-BACKED-DATA-004: removing the last lookup moves the rows back into a plain table', async () => {
        await startServerWithSchema(
          { name: 'test-app', tables: [programmesEdited, correspondancesPlainDated] },
          engineOptions
        )

        expect(await relationKind(executeQuery, dialect, 'correspondances')).toBe('table')
        expect(await relationKind(executeQuery, dialect, 'correspondances_base')).toBe('absent')
        const after = await executeQuery(
          'SELECT id, label, programme FROM correspondances ORDER BY id'
        )
        expect(after.rows).toEqual([
          { id: 1, label: 'ACADEMIC', programme: 1 },
          { id: 2, label: 'EXECUTIVE', programme: 1 },
        ])
      })

      await test.step('MIGRATION-VIEW-BACKED-DATA-007: many-to-many links survive an edit to another table', async () => {
        await startServerWithSchema(
          { name: 'test-app', tables: [programmesEdited, correspondancesPlainDated, intervenants] },
          engineOptions
        )
        await seedJunctionLinks(executeQuery)

        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                ...programmesEdited,
                fields: [
                  ...programmesEdited.fields,
                  { id: 10, name: 'campus', type: 'single-line-text' as const },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              correspondancesPlainDated,
              intervenants,
            ],
          },
          engineOptions
        )

        const after = await executeQuery(
          'SELECT intervenant_id, programme_id FROM intervenants_programmes ORDER BY intervenant_id, programme_id'
        )
        expect(after.rows).toEqual([...SEEDED_LINKS])
      })

      await test.step('MIGRATION-VIEW-BACKED-DATA-008: renaming a view-backed table keeps its rows', async () => {
        const programmesWithCampus = {
          ...programmesEdited,
          fields: [
            ...programmesEdited.fields,
            { id: 10, name: 'campus', type: 'single-line-text' as const },
          ],
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
        }
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [programmesWithCampus, correspondancesViewBackedDated, intervenants],
          },
          engineOptions
        )

        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              programmesWithCampus,
              {
                ...correspondancesViewBackedDated,
                name: 'mappings',
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              intervenants,
            ],
          },
          engineOptions
        )

        const after = await executeQuery('SELECT label FROM mappings ORDER BY id')
        expect(after.rows).toEqual([{ label: 'ACADEMIC' }, { label: 'EXECUTIVE' }])
        expect(await relationKind(executeQuery, dialect, 'correspondances_base')).toBe('absent')
      })

      {
        const { engine } =
          await test.step('MIGRATION-VIEW-BACKED-DATA-REGRESSION-2: an operator upgrades the engine without touching the config and reads the same lookups', async () => {
            const engine = engineOptionsFor(dialect, 'installed-view-regression')
            await startServerWithSchema(plannedApp, { ...engine, freshDatabase: true })
            const trashedAt = dialect === 'postgres' ? 'NOW()' : 'CURRENT_TIMESTAMP'
            await executeQuery([
              "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand')",
              `INSERT INTO notes (id, title, project, deleted_at) VALUES (1, 'Budget review', 1, NULL), (2, 'Retired brief', 1, ${trashedAt})`,
            ])

            return { engine }
          })

        await test.step('MIGRATION-VIEW-BACKED-DATA-009: a restart replaces an older view definition', async () => {
          await installOlderProjectsView(executeQuery, dialect)
          expect(await rebrandNoteTitles(request)).toBe('Budget review, Retired brief')
          await startServerWithSchema(plannedApp, { ...engine, stopPreviousFirst: true })
          expect(await rebrandNoteTitles(request)).toBe('Budget review')
        })

        if (dialect === 'sqlite') {
          await test.step('MIGRATION-VIEW-BACKED-DATA-024: on SQLite, a worked-out field shows what it works out, under its own name, when its table also holds a column of that name', async () => {
            await expectWorkedOutValueUnderItsName({
              startServerWithSchema,
              createAuthenticatedAdmin,
              request,
              executeQuery,
            })
          })

          await test.step('MIGRATION-VIEW-BACKED-DATA-025: on SQLite, a formula that takes the place of a lookup is asked about when its table also holds a column of that name with values typed in it', async () => {
            await expectATypedRateToBeAskedAbout({
              startServerWithSchema,
              createAuthenticatedAdmin,
              request,
              executeQuery,
            })
          })
        }
      }

      // ── Story: MIGRATION-VIEW-BACKED-DATA-REGRESSION-3 ──
      {
        const { engine } =
          await test.step('MIGRATION-VIEW-BACKED-DATA-REGRESSION-3: an operator counts the tasks of a scoped table, then removes the count', async () => {
            const engine = engineOptionsFor(dialect, 'scoped-count-regression')
            await startServerWithSchema(countedPortal, { ...engine, freshDatabase: true })
            await createAuthenticatedAdmin()
            return { engine }
          })

        await test.step('MIGRATION-VIEW-BACKED-DATA-010: a count on a scope table leaves its inserts working', async () => {
          const projectId = await createThrough(request, 'projects', { name: 'Harbour refit' })
          expect(projectId).not.toMatch(/^\d+$/)
          await createThrough(request, 'tasks', { title: 'Order the crane', project: projectId })
          const read = await request.get(`/api/tables/projects/records/${projectId}`)
          expect(
            Number(((await read.json()) as { fields: { task_count?: unknown } }).fields.task_count)
          ).toBe(1)
        })

        await test.step('MIGRATION-VIEW-BACKED-DATA-011: removing the count leaves inserts into the table and its links working', async () => {
          await startServerWithSchema(plainPortal, engine)
          expect(await relationKind(executeQuery, dialect, 'projects_base')).toBe('absent')
          await createAuthenticatedAdmin({ email: 'second-admin@example.com' })
          const projectId = await createThrough(request, 'projects', { name: 'Quayside lighting' })
          await createThrough(request, 'tasks', { title: 'Survey the quay', project: projectId })
          const names = await request.get('/api/tables/projects/records')
          const { records } = (await names.json()) as {
            records: ReadonlyArray<{ fields: { name?: string } }>
          }
          expect(records.map((record) => record.fields.name).toSorted()).toEqual([
            'Harbour refit',
            'Quayside lighting',
          ])
        })
      }

      // ── Story: MIGRATION-VIEW-BACKED-DATA-REGRESSION-4 ──
      {
        const { engine } =
          await test.step('MIGRATION-VIEW-BACKED-DATA-REGRESSION-4: an operator keeps a grouped register view while the tables under it change', async () => {
            const engine = engineOptionsFor(dialect, 'table-view-regression')
            await startServerWithSchema(registerApp(locations), { ...engine, freshDatabase: true })
            await seedRegister(executeQuery)
            expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)
            return { engine }
          })

        const noFloorNote = {
          ...locationsBuildingRequired,
          allowDestructive: true,
          fields: locationsBuildingRequired.fields.filter((field) => field.id !== 3),
        }
        const siteRenamed = {
          ...noFloorNote,
          fields: noFloorNote.fields.map((field) =>
            field.id === 2 ? { ...field, name: 'site' } : field
          ),
        }

        await test.step('MIGRATION-VIEW-BACKED-DATA-014: rebuilding another table leaves the table view readable', async () => {
          await startServerWithSchema(registerApp(locationsBuildingRequired), engine)
          expect(await readAssets(executeQuery)).toEqual(ASSET_ROWS)
          expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)
        })

        await test.step('MIGRATION-VIEW-BACKED-DATA-013: removing a field of another table leaves the table view readable', async () => {
          await startServerWithSchema(registerApp(noFloorNote), engine)
          await expect(executeQuery('SELECT floor_note FROM locations')).rejects.toThrow(
            /floor_note/
          )
          expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)
        })

        await test.step('MIGRATION-VIEW-BACKED-DATA-012: renaming a field of another table leaves the table view readable', async () => {
          await startServerWithSchema(registerApp(siteRenamed), engine)
          const sites = await executeQuery('SELECT name, site FROM locations ORDER BY id')
          expect(sites.rows).toEqual([
            { name: 'Head office', site: 'North wing' },
            { name: 'Warehouse', site: 'Dock 4' },
          ])
          expect(await readRegisterByCategory(executeQuery)).toEqual(REGISTER_BY_CATEGORY)
        })

        await test.step('MIGRATION-VIEW-BACKED-DATA-015: renaming a field of the view-backed table keeps its table view readable', async () => {
          await startServerWithSchema(registerApp(siteRenamed, assetsSerialRenamed), engine)
          const viewSerials = await executeQuery(
            'SELECT asset_tag, serial_number FROM register_by_category'
          )
          expect(viewSerials.rows).toEqual([
            { asset_tag: 'AST-0002', serial_number: 'SN-541' },
            { asset_tag: 'AST-0001', serial_number: 'SN-120' },
            { asset_tag: 'AST-0003', serial_number: 'SN-993' },
          ])
          expect(await readAssets(executeQuery)).toEqual(ASSET_ROWS)
        })
      }

      // ── Story: MIGRATION-VIEW-BACKED-DATA-REGRESSION-5 ──
      {
        const { engine } =
          await test.step('MIGRATION-VIEW-BACKED-DATA-REGRESSION-5: an operator keeps a view over a plain table while its columns change', async () => {
            const engine = engineOptionsFor(dialect, 'plain-table-view-regression')
            await startServerWithSchema(
              {
                name: 'asset-register',
                tables: [
                  {
                    ...rooms,
                    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                  },
                ],
              },
              { ...engine, freshDatabase: true }
            )
            await seedRooms(executeQuery)
            return { engine }
          })

        const withoutNote = roomFields.filter((field) => field.id !== 3)
        const ROOMS = [
          { name: 'Boardroom', desk_count: '40' },
          { name: 'Workshop', desk_count: '12' },
        ]

        await test.step('MIGRATION-VIEW-BACKED-DATA-016: removing a field of a plain table leaves its table view readable', async () => {
          const table = { ...rooms, allowDestructive: true, fields: withoutNote }
          await startServerWithSchema(
            {
              name: 'asset-register',
              tables: [
                {
                  ...table,
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            engine
          )
          const after = await executeQuery('SELECT name, desk_count FROM rooms_by_name')
          expect(after.rows).toEqual(ROOMS)
        })

        await test.step('MIGRATION-VIEW-BACKED-DATA-017: changing the type of a field of a plain table leaves its table view readable', async () => {
          const fields = withoutNote.map((field) =>
            field.id === 2 ? { ...field, type: 'long-text' as const } : field
          )
          const table = { ...rooms, allowDestructive: true, fields }
          await startServerWithSchema(
            {
              name: 'asset-register',
              tables: [
                {
                  ...table,
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            engine
          )
          const after = await executeQuery('SELECT name, desk_count FROM rooms_by_name')
          expect(after.rows).toEqual(ROOMS)
        })
      }

      // ── Story: MIGRATION-VIEW-BACKED-DATA-REGRESSION-6 ──
      {
        const { engine } =
          await test.step('MIGRATION-VIEW-BACKED-DATA-REGRESSION-6: an operator adds a lookup and a formula to a populated table in one config edit', async () => {
            const engine = engineOptionsFor(dialect, 'lookup-and-formula-regression')
            await startServerWithSchema(salesCrm([...activityFields, activityDueAt]), {
              ...engine,
              freshDatabase: true,
            })
            await seedSalesCrm(executeQuery, true)
            expect(await relationKind(executeQuery, dialect, 'activities')).toBe('table')
            return { engine }
          })

        await test.step('MIGRATION-VIEW-BACKED-DATA-018: adding a lookup and a formula to a table with a datetime field starts the app and keeps the rows', async () => {
          await startServerWithSchema(
            salesCrm([...activityFields, activityDueAt, ...activityComputedFields]),
            engine
          )
          expect(await relationKind(executeQuery, dialect, 'activities')).toBe('view')
          const after = await executeQuery(
            'SELECT id, subject, due_at, contact_name, kind_icon FROM activities ORDER BY id'
          )
          expect(
            after.rows.map((row) => ({
              ...row,
              due_at: instantOf(row['due_at']).toISOString(),
            }))
          ).toEqual([
            {
              id: 1,
              subject: 'Kick-off call',
              due_at: '2026-11-03T09:00:00.000Z',
              contact_name: 'Ada Lovelace',
              kind_icon: 'phone',
            },
            {
              id: 2,
              subject: 'Send the quote',
              due_at: '2026-11-05T14:30:00.000Z',
              contact_name: 'Grace Hopper',
              kind_icon: 'envelope',
            },
          ])
          const deals = await executeQuery('SELECT title, open_count FROM deals')
          expect(
            deals.rows.map((row) => ({ ...row, open_count: Number(row['open_count']) }))
          ).toEqual([{ title: 'Harbour refit', open_count: 1 }])
        })

        await test.step('MIGRATION-VIEW-BACKED-DATA-019: updating a record of that table saves the change', async () => {
          const before = await executeQuery('SELECT updated_at FROM activities WHERE id = 1')
          const updatedBefore = updatedAtMillis(before.rows[0]?.['updated_at'])
          await createAuthenticatedAdmin({ email: 'crm-admin@example.com' })
          const patched = await request.patch('/api/tables/activities/records/1', {
            data: { fields: { subject: 'Follow-up call' } },
          })
          expect(patched.status(), await patched.text()).toBe(200)
          const after = await executeQuery(
            'SELECT subject, contact_name, kind_icon, updated_at FROM activities WHERE id = 1'
          )
          expect(after.rows).toHaveLength(1)
          const [row] = after.rows
          expect({
            subject: row?.['subject'],
            contact_name: row?.['contact_name'],
            kind_icon: row?.['kind_icon'],
          }).toEqual({
            subject: 'Follow-up call',
            contact_name: 'Ada Lovelace',
            kind_icon: 'phone',
          })
          expect(updatedAtMillis(row?.['updated_at'])).toBeGreaterThan(updatedBefore)
        })
      }

      // SQLite only, as the @specs are: a PostgreSQL trigger runs a function bound
      // to the table, and its body names no relation. On Postgres these are not run.
      if (dialect === 'sqlite') {
        await test.step('MIGRATION-VIEW-BACKED-DATA-020: a boot with an unchanged config repairs the update trigger an earlier release left naming the lookup view', async () => {
          const engine = engineOptionsFor('sqlite', 'earlier-release-trigger-view-regression')
          const config = salesCrm([...activityFields, ...activityComputedFields])
          await startServerWithSchema(salesCrm([...activityFields]), {
            ...engine,
            freshDatabase: true,
          })
          await seedSalesCrm(executeQuery, false)
          await startServerWithSchema(config, engine)
          await plantEarlierReleaseUpdateTrigger(executeQuery, 'activities_base', 'activities')

          await startServerWithSchema(config, engine)
          await createAuthenticatedAdmin({ email: 'crm-admin-020@example.com' })
          const { status, body, row } = await renameFirstActivity(
            request,
            executeQuery,
            'subject, contact_name, kind_icon'
          )
          expect(status, body).toBe(200)
          expect(row).toEqual({
            subject: 'Follow-up call',
            contact_name: 'Ada Lovelace',
            kind_icon: 'phone',
          })
          const triggers = await sqliteTriggerNames(executeQuery, 'activities_base')
          expect(triggers).not.toContain('a_trigger_activities_updated_at')
          expect(triggers).toContain('a_trigger_activities_base_updated_at')
        })

        await test.step('MIGRATION-VIEW-BACKED-DATA-021: a boot with an unchanged config repairs the update trigger an earlier release left naming a base table that no longer exists', async () => {
          const engine = engineOptionsFor('sqlite', 'earlier-release-trigger-base-regression')
          const config = salesCrm([...activityFields])
          await startServerWithSchema(config, { ...engine, freshDatabase: true })
          await seedSalesCrm(executeQuery, false)
          await plantEarlierReleaseUpdateTrigger(executeQuery, 'activities', 'activities_base')

          await startServerWithSchema(config, engine)
          await createAuthenticatedAdmin({ email: 'crm-admin-021@example.com' })
          const { status, body, row } = await renameFirstActivity(request, executeQuery, 'subject')
          expect(status, body).toBe(200)
          expect(row?.['subject']).toBe('Follow-up call')
          const triggers = await sqliteTriggerNames(executeQuery, 'activities')
          expect(triggers).not.toContain('a_trigger_activities_base_updated_at')
          expect(triggers).toContain('a_trigger_activities_updated_at')
        })
      }

      await test.step('MIGRATION-VIEW-BACKED-DATA-022: a table that gains its first lookup or loses its last one takes the records its config allows, and no other', async () => {
        await expectLimitsToFollowTheConfig({
          dialect,
          startServerWithSchema,
          createAuthenticatedAdmin,
          request,
          executeQuery,
        })
      })

      if (dialect === 'sqlite') {
        await test.step('MIGRATION-VIEW-BACKED-DATA-023: on SQLite, a column that only ever held worked-out results goes without asking, and the field shows what it works out', async () => {
          await expectWorkedOutColumnToGo({ startServerWithSchema, executeQuery })
        })
      }
    }
  )
})
