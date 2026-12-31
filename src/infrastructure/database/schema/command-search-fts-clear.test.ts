/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { dropCommandSearchFtsObjects } from './command-search-fts-clear'
import { sqliteFtsBackfillStatements, sqliteFtsStatements } from './command-search-fts-ddl'

/**
 * The clearing, run for real on the database a restore produces.
 *
 * A backup is taken with `VACUUM INTO`, and the copy it writes lists an FTS5
 * table's shadow tables (`fts__notes_data`, …) BEFORE the virtual table they
 * belong to. SQLite refuses to drop a shadow table on its own, so a clearing
 * that followed the catalog order would stop at the first one, and fail the
 * first migrating boot after a restore.
 */

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-fts-clear-'))
const savedDatabaseUrl = process.env.DATABASE_URL

beforeAll(() => {
  // The clearing picks its engine from DATABASE_URL; these tests are SQLite's.
  delete process.env.DATABASE_URL
})

afterAll(() => {
  if (savedDatabaseUrl !== undefined) process.env.DATABASE_URL = savedDatabaseUrl
  rmSync(scratch, { recursive: true, force: true })
})

/** A table with its search mirror (text ids, so the key table exists too), vacuumed into a copy. */
const restoredCopy = (name: string): Database => {
  const live = new Database(':memory:')
  live.run(`CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT)`)
  live.run(`INSERT INTO notes (id, title) VALUES ('n1', 'Quarterly review'), ('n2', 'Budget')`)
  const input = { queriedRelation: 'notes', physicalTable: 'notes', columns: ['title'] }
  const mirror = { ...input, idIsRowid: false }
  ;[...sqliteFtsStatements(mirror), ...sqliteFtsBackfillStatements(mirror)].forEach((statement) =>
    live.run(statement)
  )
  const path = join(scratch, `${name}.db`)
  live.run(`VACUUM INTO '${path}'`)
  live.close()
  return new Database(path)
}

/** The `fts__*` tables and triggers, in catalog order. */
const ftsObjects = (db: Database): readonly string[] =>
  (
    db
      .query(
        `SELECT name FROM sqlite_master WHERE name LIKE 'fts\\_\\_%' ESCAPE '\\' ORDER BY rowid`
      )
      .all() as { name: string }[]
  ).map((row) => row.name)

describe('clearing the search mirrors of a restored SQLite database', () => {
  test('the copy lists a shadow table before its virtual table, and refuses to drop it alone', () => {
    const db = restoredCopy('catalog-order')
    const objects = ftsObjects(db)
    expect(objects.indexOf('fts__notes_data')).toBeLessThan(objects.indexOf('fts__notes'))
    expect(() => db.run(`DROP TABLE "fts__notes_data"`)).toThrow(/may not be dropped/)
    db.close()
  })

  test('drops every search object and leaves the table and its rows', async () => {
    const db = restoredCopy('cleared')
    await Effect.runPromise(dropCommandSearchFtsObjects(sqliteTransactionLike(db)))
    expect(ftsObjects(db)).toEqual([])
    expect(db.query(`SELECT COUNT(*) AS n FROM notes`).get()).toEqual({ n: 2 })
    db.close()
  })
})
