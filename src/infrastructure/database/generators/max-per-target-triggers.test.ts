/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { generateJunctionMaxPerTargetTriggers } from './max-per-target-junction-triggers'
import { generateMaxPerTargetTriggers } from './max-per-target-triggers'
import type { Table } from '@/domain/models/app/tables'

const registrations = (maxPerTarget?: number | { readonly field: string }): Table =>
  ({
    id: 2,
    name: 'registrations',
    fields: [
      { id: 1, name: 'attendee', type: 'single-line-text' },
      {
        id: 2,
        name: 'event',
        type: 'relationship',
        relatedTable: 'events',
        relationType: 'many-to-one',
        ...(maxPerTarget === undefined ? {} : { maxPerTarget }),
      },
    ],
  }) as unknown as Table

/** A real SQLite database holding the two tables and the triggers for `table`. */
const sqliteWith = (table: Table): Database => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE events (id INTEGER PRIMARY KEY, capacity INTEGER, deleted_at TEXT)')
  db.run(
    'CREATE TABLE registrations (id INTEGER PRIMARY KEY, attendee TEXT, event INTEGER, deleted_at TEXT)'
  )
  generateMaxPerTargetTriggers(table, 'sqlite').forEach((statement) => db.run(statement))
  db.run('INSERT INTO events (id, capacity) VALUES (1, 2), (2, NULL)')
  return db
}

const register = (db: Database, event: number) =>
  db.run('INSERT INTO registrations (attendee, event) VALUES (?, ?)', ['someone', event])

describe('generateMaxPerTargetTriggers on SQLite', () => {
  test('refuses the link past a fixed limit, naming the column', () => {
    const db = sqliteWith(registrations(2))
    register(db, 1)
    register(db, 1)
    expect(() => register(db, 1)).toThrow('maxPerTarget reached for "event"')
    expect(() => register(db, 2)).not.toThrow()
  })

  test('reads the limit off the related record, an empty one meaning no limit', () => {
    const db = sqliteWith(registrations({ field: 'capacity' }))
    register(db, 1)
    register(db, 1)
    expect(() => register(db, 1)).toThrow('maxPerTarget reached')
    Array.from({ length: 5 }).forEach(() => register(db, 2))
    db.run('UPDATE events SET capacity = 3 WHERE id = 1')
    expect(() => register(db, 1)).not.toThrow()
  })

  test('refuses a move into a full record and a restore into one, never an unrelated edit', () => {
    const db = sqliteWith(registrations(1))
    register(db, 1)
    register(db, 2)
    expect(() => db.run('UPDATE registrations SET event = 1 WHERE id = 2')).toThrow(
      'maxPerTarget reached'
    )
    db.run("UPDATE registrations SET deleted_at = '2026-11-04' WHERE id = 1")
    register(db, 1)
    expect(() => db.run('UPDATE registrations SET deleted_at = NULL WHERE id = 1')).toThrow(
      'maxPerTarget reached'
    )
    expect(() => db.run("UPDATE registrations SET attendee = 'renamed' WHERE id = 3")).not.toThrow()
  })

  test('a field without a limit only drops its triggers', () => {
    const statements = generateMaxPerTargetTriggers(registrations(), 'sqlite')
    expect(statements.every((statement) => statement.startsWith('DROP TRIGGER IF EXISTS'))).toBe(
      true
    )
    expect(statements).toHaveLength(2)
  })
})

describe('generateMaxPerTargetTriggers on PostgreSQL', () => {
  test('locks the related record and raises the link-capacity SQLSTATE', () => {
    const [fn, drop, trigger] = generateMaxPerTargetTriggers(registrations(3), 'postgres')
    expect(fn).toContain('pg_advisory_xact_lock')
    expect(fn).toContain("ERRCODE = 'SV409'")
    expect(fn).toContain('maxPerTarget reached for "event"')
    expect(drop).toBe(
      'DROP TRIGGER IF EXISTS trigger_registrations_max_per_target ON registrations'
    )
    expect(trigger).toContain('BEFORE INSERT OR UPDATE ON registrations')
  })

  test('a table without a limit only drops its trigger', () => {
    expect(generateMaxPerTargetTriggers(registrations(), 'postgres')).toHaveLength(1)
  })
})

describe('generateJunctionMaxPerTargetTriggers on SQLite', () => {
  test('refuses a link row past the limit, keeping a record that already links', () => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE events (id INTEGER PRIMARY KEY, capacity INTEGER, deleted_at TEXT)')
    db.run('CREATE TABLE people (id INTEGER PRIMARY KEY, deleted_at TEXT)')
    const statements = generateJunctionMaxPerTargetTriggers(
      { name: 'people' },
      { name: 'events', relatedTable: 'events', maxPerTarget: 1 },
      { dialect: 'sqlite', tableUsesView: new Map() }
    )
    const junction = statements[1]?.match(/BEFORE INSERT ON (\w+)/)?.[1] ?? ''
    db.run(
      `CREATE TABLE "${junction}" (person_id INTEGER, event_id INTEGER, PRIMARY KEY (person_id, event_id))`
    )
    statements.forEach((statement) => db.run(statement))
    db.run('INSERT INTO events (id, capacity) VALUES (1, 1)')
    db.run('INSERT INTO people (id) VALUES (1), (2)')
    db.run(`INSERT INTO "${junction}" VALUES (1, 1)`)
    expect(() => db.run(`INSERT INTO "${junction}" VALUES (2, 1)`)).toThrow(
      'maxPerTarget reached for "events"'
    )
    expect(() => db.run(`INSERT OR IGNORE INTO "${junction}" VALUES (1, 1)`)).not.toThrow()
  })
})
