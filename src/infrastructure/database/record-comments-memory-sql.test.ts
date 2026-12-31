/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { undoRecordWriteIn } from './automation-run-write-undo'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { forgetRecordComments } from './record-comments-memory-sql'
import { STATEMENT_SLICE } from './sql/statement-slices'
import type { PortableTx } from './drizzle/portable-db'
import type { SerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import type { Table } from '@/domain/models/app/tables'

/**
 * What a record deleted for good takes of its comments, on a real SQLite
 * database migrated by the real migrations: a table of suppliers whose
 * contracts go with them, and the visits of another table.
 */

const dialect = dialectOf('sqlite')
const TABLES = [
  { id: 1, name: 'suppliers' },
  { id: 2, name: 'contracts' },
  { id: 3, name: 'visits' },
]

let dir = ''
let sqlite: BunSqlite
let db: SerializedSqliteClient

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-record-comments-'))
  const path = join(dir, 'app.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  sqlite.exec('CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT, created_by TEXT)')
  sqlite.exec(
    'CREATE TABLE contracts (id INTEGER PRIMARY KEY, supplier INTEGER REFERENCES suppliers(id) ON DELETE CASCADE)'
  )
  sqlite.exec('CREATE TABLE visits (id INTEGER PRIMARY KEY, purpose TEXT)')
  sqlite.exec(
    "INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES ('lea', 'Léa', 'lea@purchasing.example', 1, 0, 0)"
  )
  db = makeSerializedSqliteClient(sqlite, { logQuery: () => undefined })
})

afterEach(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A comment named `id` on a record, with one file kept in a folder. */
const commented = (id: string, tableId: string, recordId: string) => {
  sqlite
    .query(
      `INSERT INTO system_record_comments (id, table_id, record_id, user_id, content, created_at, updated_at)
       VALUES (?, ?, ?, 'lea', 'See the file.', 0, 0)`
    )
    .run(id, tableId, recordId)
  sqlite
    .query(
      `INSERT INTO system_file_storage_metadata (id, key, filename, mime_type, size, storage_provider, uploaded_by_id, created_at)
       VALUES (?, ?, 'quote.pdf', 'application/pdf', 4, 'local', 'lea', 0)`
    )
    .run(`file-${id}`, `key-${id}`)
  sqlite
    .query(
      `INSERT INTO system_record_comment_attachments (id, comment_id, user_id, storage_key, name, type, size, position, created_at)
       VALUES (?, ?, 'lea', ?, 'quote.pdf', 'application/pdf', 4, 0, 0)`
    )
    .run(`attached-${id}`, id, `key-${id}`)
}

const column = (query: string) =>
  sqlite
    .query(query)
    .values()
    .map(([value]) => String(value))

/** The comments left, the files they hold, the files the catalogue holds, and the bytes owed. */
const left = () => ({
  comments: column('SELECT id FROM system_record_comments ORDER BY id'),
  files: column('SELECT storage_key FROM system_record_comment_attachments ORDER BY 1'),
  catalogue: column('SELECT key FROM system_file_storage_metadata ORDER BY key'),
  owed: column('SELECT key FROM system_owed_object_deletes ORDER BY key'),
})

/** What is left when only the comments `kept` stay and those `gone` went. */
const only = (kept: readonly string[], gone: readonly string[]) => ({
  comments: [...kept],
  files: kept.map((id) => `key-${id}`),
  catalogue: kept.map((id) => `key-${id}`),
  owed: gone.map((id) => `key-${id}`),
})

const inTransaction = <A>(body: (tx: PortableTx) => Promise<A>): Promise<A> =>
  db.transaction(async (tx) => body(tx as unknown as PortableTx))

describe('forgetRecordComments', () => {
  test('takes the comments posted by the name and by the id of the table, and no other', async () => {
    commented('a-named', 'suppliers', '1')
    commented('b-by-id', '1', '1')
    commented('c-other-record', 'suppliers', '2')
    commented('d-other-table', 'visits', '1')
    const keys = await inTransaction((tx) =>
      forgetRecordComments({ tx, dialect }, { tables: TABLES, tableName: 'suppliers' }, [1])
    )
    expect([...keys].toSorted()).toEqual(['key-a-named', 'key-b-by-id'])
    expect(left()).toEqual(only(['c-other-record', 'd-other-table'], ['a-named', 'b-by-id']))
  })

  test('takes those of the records that went with it, named by their own table', async () => {
    commented('a-contract', '2', '9')
    commented('b-supplier-nine', 'suppliers', '9')
    await inTransaction((tx) =>
      forgetRecordComments(
        { tx, dialect },
        {
          tables: TABLES,
          tableName: 'suppliers',
          cascaded: new Map([['contracts', new Set(['9'])]]),
        },
        [1]
      )
    )
    expect(left()).toEqual(only(['b-supplier-nine'], ['a-contract']))
  })

  test('removes nothing when no record went', async () => {
    commented('a', 'suppliers', '1')
    const keys = await inTransaction((tx) =>
      forgetRecordComments({ tx, dialect }, { tables: TABLES, tableName: 'suppliers' }, [])
    )
    expect(keys).toEqual([])
    expect(left()).toEqual(only(['a'], []))
  })

  test('reads more records than one statement binds', async () => {
    commented('a', 'suppliers', String(STATEMENT_SLICE + 5))
    const ids = Array.from({ length: STATEMENT_SLICE + 5 }, (_, i) => i + 1)
    await inTransaction((tx) =>
      forgetRecordComments({ tx, dialect }, { tables: TABLES, tableName: 'suppliers' }, ids)
    )
    expect(left()).toEqual(only([], ['a']))
  })

  test('a transaction that rolls back keeps the comments, their files and owes nothing', async () => {
    commented('a', 'suppliers', '1')
    const refused = inTransaction(async (tx) => {
      await forgetRecordComments({ tx, dialect }, { tables: TABLES, tableName: 'suppliers' }, [1])
      throw new Error('refused')
    })
    await expect(refused).rejects.toThrow('refused')
    expect(left()).toEqual(only(['a'], []))
  })
})

describe('the comments of a record a stopped run created', () => {
  test('go with it when the run is undone', async () => {
    sqlite.exec("INSERT INTO visits VALUES (1, 'Audit'), (2, 'Delivery')")
    sqlite.exec('PRAGMA foreign_keys = OFF')
    sqlite.exec(
      `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
       VALUES ('w1', 'run-1', 1, 'visits', '1', 'create', '{}', 2, 0)`
    )
    sqlite.exec('PRAGMA foreign_keys = ON')
    commented('a-created', 'visits', '1')
    commented('b-other', 'visits', '2')
    const result = await inTransaction((tx) =>
      undoRecordWriteIn(tx, dialect, {
        ...{ entryId: 'w1', runId: 'run-1', seq: 1, appId: 'register', tableName: 'visits' },
        tables: [{ id: 3, name: 'visits', fields: [] }] as unknown as readonly Table[],
        ...{ recordId: '1', kind: 'create', before: {}, after: { purpose: 'Audit' } },
      })
    )
    expect(result.outcome).toBe('undone')
    expect(result.commentFiles).toEqual(['key-a-created'])
    expect(left()).toEqual(only(['b-other'], ['a-created']))
  })
})
