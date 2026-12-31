/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { applySqlitePragmas } from '../sql/sqlite-pragmas'
import { sqliteForeignKeyTargetsStale } from '../table-operations/sqlite-foreign-key-target-drift'
import { runViewTopologyStep } from './renamed-relation-triggers'
import { retireRenamedTableCompanions } from './renamed-table-companions'

/**
 * Every rename shape of the SQLite schema migration, run under BOTH values of
 * `legacy_alter_table`. The flag's default is the SQLite library's, not
 * Sovrium's: ON for the system SQLite `bun:sqlite` loads on macOS, OFF for the
 * one Bun bundles on Linux. The migration pins it ON on every read-write
 * connection, and the schema step runs with foreign keys off, as these tests
 * do. They show (1) that the pin holds whatever the library started with,
 * (2) that each rename step leaves the schema settled under
 * either value — no engine trigger naming a relation that is gone, and every
 * foreign key either pointing at a table or reported for the rebuild that
 * rewrites it — and (3) the one shape that only the pin makes safe: a table
 * renamed while a view names a relation that is momentarily absent.
 */

type Mode = 'ON' | 'OFF'

const MODES: readonly Mode[] = ['ON', 'OFF']

const openIn = (mode: Mode): Database => {
  const db = new Database(':memory:')
  db.run(`PRAGMA legacy_alter_table = ${mode}`)
  // The schema step runs with foreign keys off (`dialect-ddl.ts`).
  db.run('PRAGMA foreign_keys = OFF')
  expect(db.query('PRAGMA legacy_alter_table').get()).toEqual({
    legacy_alter_table: mode === 'ON' ? 1 : 0,
  })
  return db
}

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

const triggerNamesOn = (db: Database, relation: string): readonly string[] =>
  (
    db
      .query("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name")
      .all(relation) as { name: string }[]
  ).map((row) => row.name)

const foreignKeyTargetOf = (db: Database, table: string): string | undefined =>
  (
    db.query(`SELECT "table" FROM pragma_foreign_key_list('${table}')`).get() as
      { table: string } | undefined
  )?.table

/**
 * A parent table with an engine `updated_at` trigger whose body names it, a
 * hand-made trigger, one row, and a child table whose foreign key names it.
 */
const seedParent = (db: Database, parent: string): void => {
  db.run(`CREATE TABLE ${parent} (id INTEGER PRIMARY KEY, subject TEXT, updated_at TEXT)`)
  db.run(
    `CREATE TRIGGER a_trigger_${parent}_updated_at AFTER UPDATE ON ${parent} FOR EACH ROW
     BEGIN UPDATE ${parent} SET updated_at = 'now' WHERE rowid = NEW.rowid; END`
  )
  db.run(
    `CREATE TRIGGER audit_${parent} AFTER UPDATE ON ${parent} FOR EACH ROW BEGIN SELECT 1; END`
  )
  db.run(`INSERT INTO ${parent} (id, subject) VALUES (1, 'Kick-off call')`)
  db.run(`CREATE TABLE notes (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES ${parent}(id))`)
}

/**
 * The settled state a rename step must leave, whatever the mode (foreign keys
 * off, as the schema step runs it): the renamed
 * relation updates cleanly, and the child's foreign key either already points
 * at the renamed table (OFF rewrote it) or is reported stale, which is what
 * makes the migration rebuild the child against the relation the config
 * implies (ON left it alone).
 */
const expectSettled = async (
  db: Database,
  mode: Mode,
  renamed: { readonly to: string; readonly from: string }
): Promise<void> => {
  db.run(`UPDATE ${renamed.to} SET subject = 'Follow-up call' WHERE id = 1`)
  expect(db.query(`SELECT subject FROM ${renamed.to}`).get()).toEqual({
    subject: 'Follow-up call',
  })

  const target = foreignKeyTargetOf(db, 'notes')
  const stale = await run(
    sqliteForeignKeyTargetsStale(sqliteTransactionLike(db), {
      relation: 'notes',
      pendingRenames: new Map(),
    })
  )
  if (mode === 'ON') {
    expect(target).toBe(renamed.from)
    expect(stale).toBe(true)
  } else {
    expect(target).toBe(renamed.to)
    expect(stale).toBe(false)
  }
}

describe('legacy_alter_table is pinned on every read-write connection', () => {
  test('a connection whose library starts with it OFF (Linux) leaves applySqlitePragmas with it ON', () => {
    const db = new Database(':memory:')
    db.run('PRAGMA legacy_alter_table = OFF')
    applySqlitePragmas(db)
    expect(db.query('PRAGMA legacy_alter_table').get()).toEqual({ legacy_alter_table: 1 })
  })

  test('a connection whose library starts with it ON (macOS) keeps it ON', () => {
    const db = new Database(':memory:')
    db.run('PRAGMA legacy_alter_table = ON')
    applySqlitePragmas(db)
    expect(db.query('PRAGMA legacy_alter_table').get()).toEqual({ legacy_alter_table: 1 })
  })
})

describe.each(MODES)('rename shapes with legacy_alter_table = %s', (mode) => {
  let originalDatabaseUrl: string | undefined

  beforeEach(() => {
    originalDatabaseUrl = process.env.DATABASE_URL
    delete process.env.DATABASE_URL
  })

  afterEach(() => {
    if (originalDatabaseUrl !== undefined) process.env.DATABASE_URL = originalDatabaseUrl
  })

  test('plain -> view-backed topology rename: stale engine trigger dropped, foreign key settled', async () => {
    const db = openIn(mode)
    seedParent(db, 'activities')

    await run(
      runViewTopologyStep(sqliteTransactionLike(db), {
        statements: ['ALTER TABLE "activities" RENAME TO "activities_base"'],
        rename: { from: 'activities', to: 'activities_base' },
      })
    )

    expect(triggerNamesOn(db, 'activities_base')).toEqual(['audit_activities'])
    await expectSettled(db, mode, { from: 'activities', to: 'activities_base' })
  })

  test('view-backed -> plain topology rename: stale engine trigger dropped, foreign key settled', async () => {
    const db = openIn(mode)
    seedParent(db, 'activities_base')

    await run(
      runViewTopologyStep(sqliteTransactionLike(db), {
        statements: ['ALTER TABLE "activities_base" RENAME TO "activities"'],
        rename: { from: 'activities_base', to: 'activities' },
      })
    )

    expect(triggerNamesOn(db, 'activities')).toEqual(['audit_activities_base'])
    await expectSettled(db, mode, { from: 'activities_base', to: 'activities' })
  })

  test('config table rename: every trigger retired, foreign key settled', async () => {
    const db = openIn(mode)
    seedParent(db, 'customers')

    const tx = sqliteTransactionLike(db)
    db.run('ALTER TABLE "customers" RENAME TO "clients"')
    await run(retireRenamedTableCompanions(tx, 'clients', [['customers', 'clients']]))

    expect(triggerNamesOn(db, 'clients')).toEqual([])
    await expectSettled(db, mode, { from: 'customers', to: 'clients' })
  })

  test('with foreign keys ON, the rename rewrites the child foreign key in both modes', () => {
    const db = openIn(mode)
    db.run('PRAGMA foreign_keys = ON')
    seedParent(db, 'customers')

    db.run('ALTER TABLE "customers" RENAME TO "clients"')

    // Why the schema step's foreign-keys-off matters to the ON behaviour above.
    expect(foreignKeyTargetOf(db, 'notes')).toBe('clients')
  })

  test('field rename (RENAME COLUMN) rewrites trigger and view bodies in both modes', () => {
    const db = openIn(mode)
    db.run('CREATE TABLE contacts (id INTEGER PRIMARY KEY, name TEXT)')
    db.run('CREATE VIEW contact_names AS SELECT name FROM contacts')
    db.run(
      `CREATE TRIGGER audit_contacts AFTER UPDATE ON contacts FOR EACH ROW
       BEGIN UPDATE contacts SET name = name WHERE rowid = NEW.rowid; END`
    )

    db.run('ALTER TABLE contacts RENAME COLUMN name TO full_name')

    const sqlOf = (name: string): string =>
      (db.query('SELECT sql FROM sqlite_master WHERE name = ?').get(name) as { sql: string }).sql
    expect(sqlOf('contact_names')).toContain('full_name')
    expect(sqlOf('audit_contacts')).toContain('SET full_name = full_name')
  })
})

/** The window Step 5.5 opens: a declared view over a lookup view it dropped. */
const withDanglingView = (db: Database): void => {
  db.run('CREATE TABLE locations_new (id INTEGER PRIMARY KEY, name TEXT)')
  db.run('CREATE TABLE assets (id INTEGER PRIMARY KEY)')
  db.run('CREATE VIEW register_by_category AS SELECT * FROM assets')
  db.run('DROP TABLE assets')
}

describe('a table renamed while a view names a relation that is momentarily absent', () => {
  test('the library default OFF (Linux) re-validates every view and refuses the rename', () => {
    const db = openIn('OFF')
    withDanglingView(db)
    expect(() => db.run('ALTER TABLE locations_new RENAME TO locations')).toThrow(
      /error in view register_by_category/
    )
  })

  test('a connection through applySqlitePragmas renames all the same, whatever the default', () => {
    const db = new Database(':memory:')
    db.run('PRAGMA legacy_alter_table = OFF')
    applySqlitePragmas(db)
    withDanglingView(db)

    db.run('ALTER TABLE locations_new RENAME TO locations')

    expect(db.query("SELECT name FROM sqlite_master WHERE name = 'locations'").get()).toEqual({
      name: 'locations',
    })
  })
})
