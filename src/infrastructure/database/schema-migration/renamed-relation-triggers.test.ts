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
import {
  dropStaleRenamedTriggers,
  relationNamesOf,
  retireObjectsUnderFormerName,
  staleRenamedTriggerNames,
  strandedTriggerNames,
} from './renamed-relation-triggers'
import type { Table } from '@/domain/models/app/tables'

describe('staleRenamedTriggerNames', () => {
  const carried = [
    'a_trigger_activities_updated_at',
    'a_trigger_activities_autonumber_assign',
    'trigger_compute_activities_formulas_ins',
    'trigger_compute_activities_formulas_upd',
    'trigger_activities_ai_summary',
  ]

  test('plain -> view-backed: every engine trigger named after the old relation goes', () => {
    expect(staleRenamedTriggerNames(carried, 'activities')).toEqual(carried)
  })

  test('the command-search triggers and hand-made triggers stay', () => {
    expect(
      staleRenamedTriggerNames(
        [
          'fts__activities_ai',
          'fts__activities_au',
          'set_updated_by',
          'audit_activities_changes',
          'my_activities_trigger',
        ],
        'activities'
      )
    ).toEqual([])
  })

  test('view-backed -> plain: the triggers written for the base relation go, nothing else', () => {
    expect(
      staleRenamedTriggerNames(
        ['a_trigger_activities_base_updated_at', 'trigger_compute_activities_base_formulas_upd'],
        'activities_base'
      )
    ).toEqual([
      'a_trigger_activities_base_updated_at',
      'trigger_compute_activities_base_formulas_upd',
    ])
    expect(
      staleRenamedTriggerNames(['a_trigger_activities_updated_at'], 'activities_base')
    ).toEqual([])
  })

  test('a table whose name only starts like the old relation is not matched', () => {
    expect(staleRenamedTriggerNames(['a_trigger_activitieslog_updated_at'], 'activities')).toEqual(
      []
    )
  })

  test('matching ignores case', () => {
    expect(staleRenamedTriggerNames(['A_TRIGGER_Activities_updated_at'], 'activities')).toEqual([
      'A_TRIGGER_Activities_updated_at',
    ])
  })
})

/**
 * Builds the table the way the engine left it before Step 5.5: an engine
 * `updated_at` trigger whose body names `activities`, a hand-made trigger,
 * one row. `legacyAlterTable` pins the rename mode instead of inheriting the
 * platform's: macOS's system SQLite defaults `legacy_alter_table` to ON (the
 * rename keeps trigger bodies), Bun's bundled SQLite on Linux to OFF (the
 * rename rewrites them).
 */
const renamedActivities = (legacyAlterTable: boolean): Database => {
  const db = new Database(':memory:')
  db.run(`PRAGMA legacy_alter_table = ${legacyAlterTable ? 'ON' : 'OFF'}`)
  expect(db.query('PRAGMA legacy_alter_table').get()).toEqual({
    legacy_alter_table: legacyAlterTable ? 1 : 0,
  })
  db.run('CREATE TABLE activities (id INTEGER PRIMARY KEY, subject TEXT, updated_at TEXT)')
  db.run(
    `CREATE TRIGGER a_trigger_activities_updated_at AFTER UPDATE ON activities FOR EACH ROW
     BEGIN UPDATE activities SET updated_at = 'now' WHERE rowid = NEW.rowid; END`
  )
  db.run(
    `CREATE TRIGGER audit_activities AFTER UPDATE ON activities FOR EACH ROW
     BEGIN SELECT 1; END`
  )
  db.run("INSERT INTO activities (id, subject) VALUES (1, 'Kick-off call')")
  db.run('ALTER TABLE activities RENAME TO activities_base')
  return db
}

const dropAndExpectCleanUpdate = async (db: Database): Promise<void> => {
  await Effect.runPromise(
    dropStaleRenamedTriggers(sqliteTransactionLike(db), {
      from: 'activities',
      to: 'activities_base',
    })
  )

  const triggers = db
    .query("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
    .all() as { name: string }[]
  expect(triggers.map((row) => row.name)).toEqual(['audit_activities'])
  db.run("UPDATE activities_base SET subject = 'Follow-up call' WHERE id = 1")
  expect(db.query('SELECT subject FROM activities_base').get()).toEqual({
    subject: 'Follow-up call',
  })
}

describe('dropStaleRenamedTriggers (SQLite)', () => {
  let originalDatabaseUrl: string | undefined

  beforeEach(() => {
    originalDatabaseUrl = process.env.DATABASE_URL
    delete process.env.DATABASE_URL
  })

  afterEach(() => {
    if (originalDatabaseUrl !== undefined) process.env.DATABASE_URL = originalDatabaseUrl
  })

  test('legacy rename: the stale engine trigger goes and updates of the renamed table work', async () => {
    const db = renamedActivities(true)

    // Precondition: the legacy rename kept the old body, which still names `activities`.
    const body = db
      .query("SELECT sql FROM sqlite_master WHERE name = 'a_trigger_activities_updated_at'")
      .get() as { sql: string }
    expect(body.sql).toContain('UPDATE activities SET')
    expect(() => db.run("UPDATE activities_base SET subject = 'x' WHERE id = 1")).toThrow(
      /no such table/
    )

    await dropAndExpectCleanUpdate(db)
  })

  test('modern rename: the engine trigger is dropped by name all the same', async () => {
    const db = renamedActivities(false)

    // The rename rewrote the body, so nothing is broken yet; the drop is by name,
    // and the table's feature step writes the trigger again for the new relation.
    const body = db
      .query("SELECT sql FROM sqlite_master WHERE name = 'a_trigger_activities_updated_at'")
      .get() as { sql: string }
    expect(body.sql).toContain('"activities_base"')

    await dropAndExpectCleanUpdate(db)
  })
})

const plainActivities = {
  id: 1,
  name: 'activities',
  fields: [{ id: 1, name: 'subject', type: 'single-line-text' }],
} as unknown as Table

const viewBackedActivities = {
  id: 1,
  name: 'activities',
  fields: [
    { id: 1, name: 'subject', type: 'single-line-text' },
    { id: 2, name: 'contact', type: 'relationship', relatedTable: 'contacts' },
    {
      id: 3,
      name: 'contact_name',
      type: 'lookup',
      relationshipField: 'contact',
      relatedField: 'name',
    },
  ],
} as unknown as Table

describe('relationNamesOf', () => {
  test('a plain table holds its rows under its own name; the other is its base', () => {
    expect(relationNamesOf(plainActivities)).toEqual({
      physical: 'activities',
      other: 'activities_base',
    })
  })

  test('a view-backed table holds its rows under its base; the other is its own name', () => {
    expect(relationNamesOf(viewBackedActivities)).toEqual({
      physical: 'activities_base',
      other: 'activities',
    })
  })
})

describe('strandedTriggerNames', () => {
  const viewBacked = { physical: 'activities_base', other: 'activities' }
  const plain = { physical: 'activities', other: 'activities_base' }

  test('view-backed: a trigger written for the view name is stranded, its own are not', () => {
    expect(
      strandedTriggerNames(
        [
          'a_trigger_activities_updated_at',
          'a_trigger_activities_base_updated_at',
          'trigger_compute_activities_base_formulas_upd',
        ],
        viewBacked
      )
    ).toEqual(['a_trigger_activities_updated_at'])
  })

  test('plain: a trigger written for the base name is stranded, its own are not', () => {
    expect(
      strandedTriggerNames(
        ['a_trigger_activities_base_updated_at', 'a_trigger_activities_updated_at'],
        plain
      )
    ).toEqual(['a_trigger_activities_base_updated_at'])
  })

  test('the command-search triggers and hand-made triggers are never stranded', () => {
    const names = ['fts__activities_au', 'set_updated_by', 'audit_activities_changes']
    expect(strandedTriggerNames(names, viewBacked)).toEqual([])
    expect(strandedTriggerNames(names, plain)).toEqual([])
  })
})

describe('retireObjectsUnderFormerName (SQLite)', () => {
  let originalDatabaseUrl: string | undefined

  beforeEach(() => {
    originalDatabaseUrl = process.env.DATABASE_URL
    delete process.env.DATABASE_URL
  })

  afterEach(() => {
    if (originalDatabaseUrl !== undefined) process.env.DATABASE_URL = originalDatabaseUrl
  })

  test('drops the trigger left naming a base table that is gone, and updates work again', async () => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE activities (id INTEGER PRIMARY KEY, subject TEXT, updated_at TEXT)')
    db.run(
      `CREATE TRIGGER a_trigger_activities_updated_at AFTER UPDATE ON activities FOR EACH ROW
       BEGIN SELECT 1; END`
    )
    db.run(
      `CREATE TRIGGER a_trigger_activities_base_updated_at AFTER UPDATE ON activities FOR EACH ROW
       BEGIN UPDATE activities_base SET updated_at = 'now' WHERE rowid = NEW.rowid; END`
    )
    db.run(
      `CREATE TRIGGER audit_activities AFTER UPDATE ON activities FOR EACH ROW
       BEGIN SELECT 1; END`
    )
    db.run("INSERT INTO activities (id, subject) VALUES (1, 'Kick-off call')")
    expect(() => db.run("UPDATE activities SET subject = 'x' WHERE id = 1")).toThrow(
      /no such table/
    )

    await Effect.runPromise(
      retireObjectsUnderFormerName(sqliteTransactionLike(db), [plainActivities])
    )

    const triggers = db
      .query("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
      .all() as { name: string }[]
    expect(triggers.map((row) => row.name)).toEqual([
      'a_trigger_activities_updated_at',
      'audit_activities',
    ])
    db.run("UPDATE activities SET subject = 'Follow-up call' WHERE id = 1")
    expect(db.query('SELECT subject FROM activities').get()).toEqual({
      subject: 'Follow-up call',
    })
  })

  test('drops the indexes named after the base table that is gone, never one made by hand', async () => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE activities (id INTEGER PRIMARY KEY, subject TEXT, deleted_at TEXT)')
    db.run('CREATE UNIQUE INDEX activities_base_subject_key ON activities (subject)')
    db.run('CREATE INDEX idx_activities_base_deleted_at ON activities (deleted_at)')
    db.run('CREATE INDEX activities_base_by_hand ON activities (subject)')
    db.run('CREATE UNIQUE INDEX activities_subject_key ON activities (subject)')
    await Effect.runPromise(
      retireObjectsUnderFormerName(sqliteTransactionLike(db), [plainActivities])
    )
    const indexes = db
      .query("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
      .all() as { name: string }[]
    expect(indexes.map((row) => row.name)).toEqual([
      'activities_base_by_hand',
      'activities_subject_key',
    ])
  })
})

describe('retireObjectsUnderFormerName (PostgreSQL)', () => {
  test('drops each engine trigger with its function, and leaves the ones made by hand', async () => {
    const run: string[] = []
    const triggers = [
      ['trigger_activities_base_person_capacity', 'trigger_activities_base_person_capacity'],
      ['trigger_activities_base_mine', 'my_own_function'],
      ['trigger_activities_updated_at', 'update_activities_updated_at'],
    ].map(([name, fn]) => ({ name, function: fn, elsewhere: false }))
    await Effect.runPromise(
      retireObjectsUnderFormerName(
        {
          dialect: 'postgres',
          unsafe: async (sql) => {
            if (sql.includes('pg_trigger')) return triggers
            if (!sql.includes('pg_index')) run.push(sql)
            return []
          },
        },
        [plainActivities]
      )
    )
    expect(run).toEqual([
      'DROP TRIGGER IF EXISTS trigger_activities_base_person_capacity ON activities',
      'DROP FUNCTION IF EXISTS trigger_activities_base_person_capacity()',
    ])
  })
})
