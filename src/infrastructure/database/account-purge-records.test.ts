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
import { resolvePurgeTableAuthorship } from './account-purge-authorship'
import { eraseRecordsOf } from './account-purge-records'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import type { PortableTx } from './drizzle/portable-db'
import type { SerializedSqliteClient } from './drizzle/sqlite-serialized-client'

/**
 * The comments on the records an erasure removes for good, on a real SQLite
 * database migrated by the real migrations: a colleague's comment on a record
 * the erased person wrote, on a record that went with one, and on a booking
 * she made goes with its files; one on a record that stays is kept.
 */

const SUBJECT = 'user-helena'
const dialect = dialectOf('sqlite')

let dir = ''
let sqlite: BunSqlite
let db: SerializedSqliteClient

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-purge-records-'))
  const path = join(dir, 'app.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  sqlite.exec('CREATE TABLE client_files (id INTEGER PRIMARY KEY, created_by TEXT)')
  sqlite.exec(
    'CREATE TABLE file_notes (id INTEGER PRIMARY KEY, client_file INTEGER REFERENCES client_files(id) ON DELETE CASCADE)'
  )
  sqlite.exec('CREATE TABLE bookings (id INTEGER PRIMARY KEY, visitor_name TEXT)')
  // Two tables whose rows link to each other, deleted together.
  sqlite.exec(
    'CREATE TABLE invoices (id INTEGER PRIMARY KEY, credit_note INTEGER REFERENCES credit_notes(id), created_by TEXT)'
  )
  sqlite.exec(
    'CREATE TABLE credit_notes (id INTEGER PRIMARY KEY, invoice INTEGER REFERENCES invoices(id), created_by TEXT)'
  )
  sqlite.exec(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
     VALUES ('otto', 'Otto', 'otto@clinic.example', 1, 0, 0)`
  )
  db = makeSerializedSqliteClient(sqlite, { logQuery: () => undefined })
})

afterEach(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

const TABLES = [
  { id: 41, name: 'Client files', fields: [{ name: 'created_by', type: 'created-by' }] },
  { id: 42, name: 'file_notes', fields: [] },
  { id: 43, name: 'bookings', fields: [] },
  {
    ...{ id: 44, name: 'invoices' },
    fields: [
      { name: 'credit_note', type: 'relationship', relatedTable: 'credit_notes' },
      { name: 'created_by', type: 'created-by' },
    ],
  },
  {
    ...{ id: 45, name: 'credit_notes' },
    fields: [
      { name: 'invoice', type: 'relationship', relatedTable: 'invoices' },
      { name: 'created_by', type: 'created-by' },
    ],
  },
]

const FORMS = [
  { name: 'consultation', submitTo: { table: 'bookings' }, fields: [{ kind: 'appointment' }] },
]

/** Erase her records in one transaction; the storage keys it answers, sorted. */
const erase = async (): Promise<readonly string[]> => {
  const keys = await db.transaction(async (tx) =>
    eraseRecordsOf(
      { tx: tx as unknown as PortableTx, dialect },
      SUBJECT,
      { email: undefined, appId: 'clinic', forms: FORMS },
      {
        appTables: TABLES.map(({ name }) => resolvePurgeTableAuthorship(TABLES, name)),
        reached: new Map(),
      }
    )
  )
  return [...keys].toSorted()
}

/** Otto's comment named `id` on a record, with one file. */
const commented = (id: string, tableId: string, recordId: string) => {
  sqlite
    .query(
      `INSERT INTO system_record_comments (id, table_id, record_id, user_id, content, created_at, updated_at)
       VALUES (?, ?, ?, 'otto', 'See the referral.', 0, 0)`
    )
    .run(id, tableId, recordId)
  sqlite
    .query(
      `INSERT INTO system_file_storage_metadata (id, key, filename, mime_type, size, storage_provider, uploaded_by_id, created_at)
       VALUES (?, ?, 'referral.pdf', 'application/pdf', 4, 'local', 'otto', 0)`
    )
    .run(`file-${id}`, `key-${id}`)
  sqlite
    .query(
      `INSERT INTO system_record_comment_attachments (id, comment_id, user_id, storage_key, name, type, size, position, created_at)
       VALUES (?, ?, 'otto', ?, 'referral.pdf', 'application/pdf', 4, 0, 0)`
    )
    .run(`attached-${id}`, id, `key-${id}`)
}

const firstColumn = (query: string) =>
  sqlite
    .query(query)
    .values()
    .map(([value]) => String(value))

/** The comments left, the files the catalogue holds, and the bytes owed a delete. */
const left = () => ({
  comments: firstColumn('SELECT id FROM system_record_comments ORDER BY id'),
  catalogue: firstColumn('SELECT key FROM system_file_storage_metadata ORDER BY key'),
  owed: firstColumn('SELECT key FROM system_owed_object_deletes ORDER BY key'),
})

describe('the comments other people left on records an erasure removes', () => {
  test('go with a record she wrote and with the records it took, named by id or by name', async () => {
    sqlite.exec(`INSERT INTO client_files VALUES (1, '${SUBJECT}'), (2, 'otto')`)
    sqlite.exec('INSERT INTO file_notes VALUES (7, 1), (8, 2)')
    commented('by-id', '41', '1')
    commented('by-name', 'Client files', '1')
    commented('cascaded', '42', '7')
    commented('kept', '41', '2')
    commented('kept-note', '42', '8')

    const gone = ['key-by-id', 'key-by-name', 'key-cascaded']
    expect(await erase()).toEqual(gone)
    expect(left()).toEqual({
      comments: ['kept', 'kept-note'],
      catalogue: ['key-kept', 'key-kept-note'],
      owed: gone,
    })
  })

  test('go with records of two tables that link to each other', async () => {
    sqlite.exec(`INSERT INTO invoices VALUES (1, NULL, '${SUBJECT}'), (2, NULL, 'otto')`)
    sqlite.exec(`INSERT INTO credit_notes VALUES (1, 1, '${SUBJECT}')`)
    sqlite.exec('UPDATE invoices SET credit_note = 1 WHERE id = 1')
    commented('invoice', '44', '1')
    commented('credit-note', '45', '1')
    commented('kept', '44', '2')

    expect(await erase()).toEqual(['key-credit-note', 'key-invoice'])
    expect(left().comments).toEqual(['kept'])
  })

  test('go with a booking her submission made, and stay on another visitor’s', async () => {
    sqlite.exec(`INSERT INTO bookings VALUES (1, 'Helena'), (2, 'Noah')`)
    sqlite
      .query(
        `INSERT INTO system_form_submissions (id, form_name, status, submitter_user_id, linked_record_table, linked_record_id, submitted_at)
         VALUES ('s1', 'consultation', 'submitted', ?, 'bookings', '1', 0)`
      )
      .run(SUBJECT)
    commented('booking', '43', '1')
    commented('kept', '43', '2')

    expect(await erase()).toEqual(['key-booking'])
    expect(left()).toEqual({
      comments: ['kept'],
      catalogue: ['key-kept'],
      owed: ['key-booking'],
    })
  })

  test('stay on a record she only edited', async () => {
    sqlite.exec(`ALTER TABLE client_files ADD COLUMN updated_by TEXT`)
    sqlite.exec(`INSERT INTO client_files VALUES (3, 'otto', '${SUBJECT}')`)
    commented('kept', '41', '3')

    expect(await erase()).toEqual([])
    expect(left().comments).toEqual(['kept'])
    expect(firstColumn('SELECT updated_by FROM client_files')).toEqual(['null'])
  })
})
