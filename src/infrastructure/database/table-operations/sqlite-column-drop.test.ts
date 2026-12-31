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
import { getExistingColumns } from '../sql/sql-execution'
import {
  addsWorkedOutDefault,
  columnsSqliteCannotDrop,
  readSqliteDropCatalog,
} from './sqlite-column-drop'
import { migrateExistingTableEffect } from './table-migrate-effects'
import type { Table } from '@/domain/models/app/tables'

/**
 * A table with one column per reason SQLite refuses `DROP COLUMN`, plus columns
 * it drops freely, so the reading can be checked against SQLite itself.
 */
const SCHEMA = [
  `CREATE TABLE projects (id INTEGER PRIMARY KEY, label TEXT)`,
  `CREATE TABLE users (id TEXT PRIMARY KEY)`,
  `CREATE TABLE items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT UNIQUE,
    owner TEXT REFERENCES users(id),
    project INTEGER,
    status TEXT CHECK (status IN ('open', 'done')),
    priority INTEGER,
    code TEXT,
    word_count INTEGER GENERATED ALWAYS AS (length(code)) VIRTUAL,
    flagged INTEGER,
    note TEXT,
    plain TEXT,
    slug TEXT,
    archived INTEGER,
    CONSTRAINT items_project_fkey FOREIGN KEY (project) REFERENCES projects(id),
    CONSTRAINT check_priority_range CHECK (priority BETWEEN 1 AND 5)
  )`,
  `CREATE INDEX idx_items_flagged ON items(flagged)`,
  // Named only in the index text: pragma_index_info has no name for an
  // expression, and a partial index's WHERE column is not an indexed column.
  `CREATE INDEX idx_items_slug ON items(lower(slug))`,
  `CREATE INDEX idx_items_live_titles ON items(title) WHERE archived = 0`,
  `CREATE TRIGGER items_note_touch AFTER UPDATE ON items BEGIN SELECT NEW.note; END`,
]

const COLUMNS = [
  'title',
  'owner',
  'project',
  'status',
  'priority',
  'code',
  'word_count',
  'flagged',
  'note',
  'plain',
  'slug',
  'archived',
]

const open = (): Database => {
  const db = new Database(':memory:')
  SCHEMA.forEach((sql) => db.exec(sql))
  return db
}

/** Whether SQLite itself drops `column`, on a fresh copy of the schema. */
const sqliteDrops = (column: string): boolean => {
  const db = open()
  try {
    db.exec(`ALTER TABLE items DROP COLUMN "${column}"`)
    return true
  } catch {
    return false
  } finally {
    db.close()
  }
}

const catalog = await Effect.runPromise(
  readSqliteDropCatalog(sqliteTransactionLike(open()), 'items')
)

describe('columnsSqliteCannotDrop', () => {
  const refused = columnsSqliteCannotDrop(catalog, COLUMNS)

  test.each(COLUMNS)('flags %s whenever SQLite refuses to drop it', (column) => {
    if (!sqliteDrops(column)) expect(refused.has(column)).toBe(true)
  })

  test('leaves the columns SQLite drops freely to DROP COLUMN', () => {
    expect(refused.has('plain')).toBe(false)
    expect(refused.has('word_count')).toBe(false)
  })

  test('flags the foreign-key, unique, indexed, CHECK, generated, trigger and index-expression cases', () => {
    // `status` is the one over-reading: its own column CHECK names it twice in the
    // text, so it is rebuilt rather than dropped — the same outcome, by a longer road.
    expect([...refused].toSorted()).toEqual(
      [
        'archived',
        'code',
        'flagged',
        'note',
        'owner',
        'priority',
        'project',
        'slug',
        'status',
        'title',
      ].toSorted()
    )
  })

  test('matches column names case-insensitively, as SQLite does', () => {
    expect(columnsSqliteCannotDrop(catalog, ['OWNER']).has('OWNER')).toBe(true)
  })

  test('does not read a longer identifier as the column', () => {
    const reading = columnsSqliteCannotDrop(
      {
        tableSql: `CREATE TABLE t ("plain" TEXT, "plain_copy" TEXT CHECK ("plain_copy" <> ''))`,
        dependentSql: [`CREATE VIEW v AS SELECT "plain_copy", t.plain_copy FROM t`],
        foreignKeyColumns: [],
        indexedColumns: [],
        primaryKeyColumns: [],
      },
      ['plain']
    )
    expect(reading.size).toBe(0)
  })
})

/** Whether SQLite itself adds `column` to a table that holds a row. */
const sqliteAdds = (column: string): boolean => {
  const db = new Database(':memory:')
  try {
    db.exec('CREATE TABLE visits (id INTEGER PRIMARY KEY)')
    db.exec('INSERT INTO visits DEFAULT VALUES')
    db.exec(`ALTER TABLE visits ADD COLUMN ${column}`)
    return true
  } catch {
    return false
  } finally {
    db.close()
  }
}

describe('addsWorkedOutDefault', () => {
  test.each([
    `"noted_at" TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    `"noted_on" TEXT DEFAULT CURRENT_DATE`,
    `"code" TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))))`,
    `"note" TEXT`,
    `"stage" TEXT DEFAULT 'New' CHECK ("stage" IN ('New', 'Won'))`,
    `"hours" REAL DEFAULT -1.5`,
    `"aside" TEXT DEFAULT 'it''s DEFAULT (now), or DEFAULT CURRENT_DATE'`,
    `"DEFAULT (now)" TEXT DEFAULT 'x'`,
  ])('reads %s as SQLite does', (column) => {
    expect(addsWorkedOutDefault(`ALTER TABLE visits ADD COLUMN ${column}`)).toBe(
      !sqliteAdds(column)
    )
  })
})

describe('a table of an earlier version, with no date of its own', () => {
  test('takes them, its rows at the moment of the edit, each new row at its own', async () => {
    const db = new Database(':memory:')
    db.exec('CREATE TABLE visits (id INTEGER PRIMARY KEY AUTOINCREMENT, client TEXT)')
    db.exec("INSERT INTO visits (client) VALUES ('Ada'), ('Ben')")
    const table = {
      id: 1,
      name: 'visits',
      fields: [{ id: 1, name: 'client', type: 'single-line-text' }],
    } as unknown as Table
    const tx = sqliteTransactionLike(db)
    await Effect.runPromise(
      Effect.gen(function* () {
        const existingColumns = yield* getExistingColumns(tx, 'visits')
        yield* migrateExistingTableEffect({
          tx,
          table,
          existingColumns,
          tablePrimaryKeyTypes: new Map([['visits', undefined]]),
        })
      })
    )
    db.exec("INSERT INTO visits (client) VALUES ('Cid')")
    const rows = db.query('SELECT * FROM visits ORDER BY id').all() as readonly Readonly<
      Record<string, string>
    >[]
    expect(rows.map(({ client }) => client)).toEqual(['Ada', 'Ben', 'Cid'])
    expect(new Set(rows.slice(0, 2).map((row) => row['created_at'])).size).toBe(1)
    for (const row of rows)
      for (const moment of [row['created_at'], row['updated_at']])
        expect(Math.abs(Date.parse(moment ?? '') - Date.now())).toBeLessThan(60_000)
    db.close()
  })
})
