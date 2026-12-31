/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import {
  engineIndexNames,
  isEngineObject,
  planHandMadeReplay,
  readHandMadeObjects,
  replayHandMadeObjects,
  skippedObjectLine,
  type SqliteTableObject,
} from './sqlite-hand-made-objects'
import type { Table } from '@/domain/models/app/tables'

const items: Table = {
  id: 1,
  name: 'items',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'owner', type: 'single-line-text' },
  ],
}

const index = (name: string, sql: string): SqliteTableObject => ({ type: 'index', name, sql })
const trigger = (name: string, sql: string): SqliteTableObject => ({ type: 'trigger', name, sql })

describe('isEngineObject', () => {
  const engine = engineIndexNames(items, 'items')

  test('the indexes the generator emits for the table are the engine’s', () => {
    expect(engine.has('idx_items_deleted_at')).toBe(true)
    expect(
      isEngineObject(
        { type: 'index', name: 'idx_items_deleted_at' },
        ['items'],
        engine,
        items.fields
      )
    ).toBe(true)
  })

  test.each([
    ['index', 'sovrium_items_owner_title'],
    ['index', 'items_code_key'],
    ['index', 'idx_items_deleted_at'],
    ['index', 'uq_items_owner_title__0'],
    ['index', 'sqlite_autoindex_items_1'],
    ['trigger', 'a_trigger_items_updated_at'],
    ['trigger', 'trigger_items_autonumber_immutable'],
    ['trigger', 'trigger_compute_items_formulas_ins'],
    ['trigger', 'fts__items_ai'],
    ['trigger', 'set_updated_by'],
  ] as const)('a %s named %s is the engine’s', (type, name) => {
    expect(isEngineObject({ type, name }, ['items'], engine, items.fields)).toBe(true)
  })

  test.each([
    ['index', 'items_title_by_hand'],
    ['index', 'idx_other_table_title'],
    // An earlier version made them from `indexed`, which the config can no longer say.
    ['index', 'idx_items_title'],
    ['index', 'idx_items_retired_field'],
    // Suffixed like the engine's, but `owner` is text: an earlier version's
    // index on a field literally named `owner_fk`, or one made by hand.
    ['index', 'idx_items_owner_fk'],
    ['index', 'idx_items_title_unique'],
    ['trigger', 'items_refuse_forbidden'],
  ] as const)('a %s named %s was made by hand', (type, name) => {
    expect(isEngineObject({ type, name }, ['items'], engine, items.fields)).toBe(false)
  })

  test('a view-backed table answers to its physical and its config name', () => {
    expect(
      isEngineObject(
        { type: 'index', name: 'idx_items_x_fk' },
        ['items_base', 'items'],
        new Set(),
        [{ id: 3, name: 'x', type: 'relationship', relatedTable: 'others' }]
      )
    ).toBe(true)
  })
})

describe('planHandMadeReplay', () => {
  const byHand = [
    index('items_title_by_hand', 'CREATE INDEX items_title_by_hand ON items (title)'),
    index('items_owner_by_hand', 'CREATE INDEX items_owner_by_hand ON items ("owner")'),
    trigger(
      'items_watch_owner',
      'CREATE TRIGGER items_watch_owner AFTER UPDATE ON items BEGIN SELECT NEW.owner; END'
    ),
  ]

  test('replays what names no removed column and skips the rest, naming the column', () => {
    const plan = planHandMadeReplay(byHand, ['owner'])
    expect(plan.replay.map((object) => object.name)).toEqual(['items_title_by_hand'])
    expect(plan.skipped.map(skippedObjectLine)).toEqual([
      'not recreated: index items_owner_by_hand, which names the removed column owner',
      'not recreated: trigger items_watch_owner, which names the removed column owner',
    ])
  })

  test('a column name inside a longer identifier is not a reference', () => {
    const plan = planHandMadeReplay(
      [index('items_owner_name', 'CREATE INDEX items_owner_name ON items (owner_name)')],
      ['owner']
    )
    expect(plan.skipped).toEqual([])
  })

  test('several removed columns are all named', () => {
    const plan = planHandMadeReplay(
      [index('pair', 'CREATE INDEX pair ON items (owner, project)')],
      ['owner', 'project']
    )
    expect(plan.skipped.map(skippedObjectLine)).toEqual([
      'not recreated: index pair, which names the removed columns owner, project',
    ])
  })

  test('no removed column replays everything', () => {
    expect(planHandMadeReplay(byHand, []).replay).toEqual(byHand)
  })
})

/** An `items` table with an engine index and three hand-made objects, rebuilt without `owner`. */
const rebuildWithoutOwner = async (db: Database) => {
  const tx = sqliteTransactionLike(db)
  db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT, owner TEXT)')
  db.exec('CREATE UNIQUE INDEX uq_items_title__0 ON items (title)')
  db.exec('CREATE INDEX items_title_by_hand ON items (title)')
  db.exec('CREATE INDEX items_owner_by_hand ON items (owner)')
  db.exec(
    `CREATE TRIGGER items_refuse_forbidden BEFORE INSERT ON items WHEN NEW.title = 'Forbidden' BEGIN SELECT RAISE(ABORT, 'forbidden title'); END`
  )
  const objects = await Effect.runPromise(readHandMadeObjects(tx, items, 'items'))
  db.exec('CREATE TABLE items_migration_temp (id INTEGER PRIMARY KEY, title TEXT)')
  db.exec('DROP TABLE items')
  db.exec('ALTER TABLE items_migration_temp RENAME TO items')
  await Effect.runPromise(
    replayHandMadeObjects(tx, 'items', planHandMadeReplay(objects, ['owner']))
  )
  return objects
}

describe('readHandMadeObjects and replayHandMadeObjects on SQLite', () => {
  test('reads only the hand-made objects, oldest first', async () => {
    const db = new Database(':memory:')
    const objects = await rebuildWithoutOwner(db)
    expect(objects.map((object) => object.name)).toEqual([
      'items_title_by_hand',
      'items_owner_by_hand',
      'items_refuse_forbidden',
    ])
    db.close()
  })

  test('the rebuilt table has the replayed objects back, and not the skipped one', async () => {
    const db = new Database(':memory:')
    await rebuildWithoutOwner(db)
    const names = db
      .query(
        `SELECT name FROM sqlite_master WHERE tbl_name = 'items' AND type IN ('index', 'trigger')`
      )
      .all()
      .map((row) => (row as { name: string }).name)
      .toSorted()
    expect(names).toEqual(['items_refuse_forbidden', 'items_title_by_hand'])
    expect(() => db.exec(`INSERT INTO items (title) VALUES ('Forbidden')`)).toThrow(
      /forbidden title/
    )
    db.close()
  })

  test('a replay SQLite refuses is left out without failing the rebuild', async () => {
    const db = new Database(':memory:')
    db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT)')
    await Effect.runPromise(
      replayHandMadeObjects(sqliteTransactionLike(db), 'items', {
        replay: [index('broken', 'CREATE INDEX broken ON items (no_such_column)')],
        skipped: [],
      })
    )
    expect(db.query(`SELECT name FROM sqlite_master WHERE name = 'broken'`).all()).toEqual([])
    db.close()
  })
})
