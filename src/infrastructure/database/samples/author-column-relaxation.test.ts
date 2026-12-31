/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { dialectOf } from '../drizzle/layer'
import { allowNobodyIn, withNullableColumns } from './author-column-relaxation'
import type { PortableDb } from '../drizzle/db'

describe('withNullableColumns', () => {
  const ddl =
    'CREATE TABLE "notes" (id INTEGER PRIMARY KEY, title TEXT NOT NULL, created_by TEXT NOT NULL, "filed_by" TEXT NOT NULL)'

  test('takes NOT NULL off the columns asked for, and off no other', () => {
    expect(withNullableColumns(ddl, ['created_by', 'filed_by'])).toBe(
      'CREATE TABLE "notes" (id INTEGER PRIMARY KEY, title TEXT NOT NULL, created_by TEXT, "filed_by" TEXT)'
    )
  })

  test('answers nothing when a column is not declared as expected', () => {
    expect(withNullableColumns(ddl, ['written_by'])).toBeUndefined()
    expect(withNullableColumns(ddl, ['created_by', 'id'])).toBeUndefined()
  })
})

describe('allowNobodyIn, on SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-author-column-'))
  const saved = process.env['DATABASE_URL']
  afterEach(() => {
    if (saved === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = saved
    rmSync(dir, { recursive: true, force: true })
  })

  test('keeps the rows, the ones linked to them, the indexes, the triggers and the views', async () => {
    const path = join(dir, 'notes.db')
    const sqlite = new SqliteDatabase(path, { create: true })
    const statements = [
      'PRAGMA foreign_keys = ON',
      'CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_by TEXT NOT NULL)',
      'CREATE TABLE lines (id INTEGER PRIMARY KEY, note INTEGER REFERENCES notes(id) ON DELETE CASCADE)',
      'CREATE INDEX notes_title ON notes (title)',
      'CREATE TRIGGER notes_upper AFTER INSERT ON notes BEGIN UPDATE notes SET title = upper(title) WHERE id = NEW.id; END',
      'CREATE VIEW titles AS SELECT title FROM notes',
      "INSERT INTO notes (id, title, created_by) VALUES (7, 'First', 'paul')",
      'INSERT INTO lines VALUES (1, 7)',
    ]
    statements.forEach((statement) => sqlite.run(statement))
    process.env['DATABASE_URL'] = `file:${path}`

    await allowNobodyIn(
      { client: undefined as unknown as PortableDb, dialect: dialectOf('sqlite') },
      [{ relation: 'notes', column: 'created_by' }]
    )

    sqlite.run("INSERT INTO notes (title, created_by) VALUES ('second', NULL)")
    expect(sqlite.query('SELECT * FROM notes ORDER BY id').all()).toEqual([
      { id: 7, title: 'FIRST', created_by: 'paul' },
      { id: 8, title: 'SECOND', created_by: null },
    ])
    expect(sqlite.query('SELECT * FROM lines').all()).toEqual([{ id: 1, note: 7 }])
    expect(sqlite.query('SELECT title FROM titles').all()).toHaveLength(2)
    expect(
      sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'notes'")
        .all()
    ).toEqual([{ name: 'notes_title' }])
    expect(() => sqlite.run('INSERT INTO lines VALUES (2, 99)')).toThrow('FOREIGN KEY')
    sqlite.run('DELETE FROM notes WHERE id = 7')
    expect(sqlite.query('SELECT * FROM lines').all()).toEqual([])
    sqlite.close()
  })
})
