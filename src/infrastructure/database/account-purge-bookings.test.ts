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
import { deleteBookingsOf, type ErasedForms } from './account-purge-bookings'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import type { PortableTx } from './drizzle/portable-db'
import type { SerializedSqliteClient } from './drizzle/sqlite-serialized-client'

/**
 * The bookings an erased account made, found through her ledger rows on a real
 * SQLite database migrated by the real migrations: a booking whose link is gone
 * still goes, a form booking into no table deletes no record, and a record of
 * the same id in another table stays.
 */

const SUBJECT = 'user-helena'
const dialect = dialectOf('sqlite')

let dir = ''
let sqlite: BunSqlite
let db: SerializedSqliteClient

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-purge-bookings-'))
  const path = join(dir, 'app.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec('CREATE TABLE bookings (id INTEGER PRIMARY KEY, visitor_name TEXT)')
  sqlite.exec('CREATE TABLE contacts (id INTEGER PRIMARY KEY, visitor_name TEXT)')
  db = makeSerializedSqliteClient(sqlite, { logQuery: () => undefined })
})

afterEach(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A booking form into `bookings`, and an ordinary form into `contacts`. */
const FORMS: ErasedForms = [
  { name: 'consultation', submitTo: { table: 'bookings' }, fields: [{ kind: 'appointment' }] },
  { name: 'contact', submitTo: { table: 'contacts' }, fields: [{ kind: 'text' }] },
]

const TABLES = [
  { name: 'bookings', createdByColumns: [], shedColumns: [] },
  { name: 'contacts', createdByColumns: [], shedColumns: [] },
]

/** A ledger row of `form` naming `recordId` of `table`, submitted by `user`. */
const submitted = (
  form: string,
  recordId: string,
  { user = SUBJECT, table }: { readonly user?: string | null; readonly table: string | null }
) =>
  sqlite
    .query(
      `INSERT INTO system_form_submissions (id, form_name, status, submitter_user_id, linked_record_table, linked_record_id, submitted_at)
       VALUES (?, ?, 'submitted', ?, ?, ?, ?)`
    )
    .run(crypto.randomUUID(), form, user, table, recordId, Date.now())

const erase = (appTables: Parameters<typeof deleteBookingsOf>[2]['appTables'] = TABLES) =>
  db.transaction(async (tx) =>
    deleteBookingsOf({ tx: tx as unknown as PortableTx, dialect }, SUBJECT, {
      appTables,
      appId: 'purge-bookings',
      forms: FORMS,
    })
  )

const names = (table: string) =>
  sqlite
    .query(`SELECT visitor_name FROM ${table} ORDER BY id`)
    .all()
    .map((row) => (row as { visitor_name: string }).visitor_name)

describe('erasing the bookings her submissions made', () => {
  test('a booking whose link is gone is still deleted, with what is left of its links', async () => {
    sqlite.exec(`INSERT INTO bookings (id, visitor_name) VALUES (1, 'Helena'), (2, 'Otto')`)
    sqlite.exec(`INSERT INTO system_booking_links (digest, form_name, question, table_name, record_id, starts_at, created_at)
      VALUES ('d-otto', 'consultation', 'slot', 'bookings', '2', 0, 0)`)
    submitted('consultation', '1', { table: 'bookings' })
    submitted('consultation', '2', { table: 'bookings', user: null })

    await erase()

    expect(names('bookings')).toEqual(['Otto'])
    expect(sqlite.query('SELECT digest FROM system_booking_links').all()).toEqual([
      { digest: 'd-otto' },
    ])
  })

  test('a submission of a form that books into no table deletes no record', async () => {
    sqlite.exec(`INSERT INTO contacts (id, visitor_name) VALUES (1, 'Helena')`)
    submitted('contact', '1', { table: 'contacts' })

    await erase()

    expect(names('contacts')).toEqual(['Helena'])
  })

  test('a record of the same id in another table stays', async () => {
    sqlite.exec(`INSERT INTO bookings (id, visitor_name) VALUES (7, 'Helena')`)
    sqlite.exec(`INSERT INTO contacts (id, visitor_name) VALUES (7, 'Someone else')`)
    submitted('consultation', '7', { table: 'bookings' })

    await erase()

    expect(names('bookings')).toEqual([])
    expect(names('contacts')).toEqual(['Someone else'])
  })

  test('a form that now books into another table: her booking goes from the table it was made in', async () => {
    sqlite.exec(`INSERT INTO contacts (id, visitor_name) VALUES (1, 'Helena'), (2, 'Ines')`)
    sqlite.exec(`INSERT INTO bookings (id, visitor_name) VALUES (1, 'Otto'), (2, 'Helena')`)
    submitted('consultation', '1', { table: 'contacts' })
    submitted('consultation', '2', { table: 'bookings' })

    await erase()

    expect(names('contacts')).toEqual(['Ines'])
    expect(names('bookings')).toEqual(['Otto'])
  })

  test('a submission naming no table deletes no record', async () => {
    sqlite.exec(`INSERT INTO bookings (id, visitor_name) VALUES (1, 'Otto')`)
    submitted('consultation', '1', { table: null })

    await erase()

    expect(names('bookings')).toEqual(['Otto'])
  })

  test('a booking the law still keeps stays, and one whose years are over goes', async () => {
    sqlite.exec('ALTER TABLE bookings ADD COLUMN held_on TEXT')
    sqlite.exec(`INSERT INTO bookings (id, visitor_name, held_on) VALUES
      (1, 'Helena', '${new Date().toISOString().slice(0, 10)}'), (2, 'Helena, long ago', '2009-04-02')`)
    submitted('consultation', '1', { table: 'bookings' })
    submitted('consultation', '2', { table: 'bookings' })

    const plan = { years: 10, column: 'held_on', compare: 'day' } as const
    await erase(TABLES.map((table) => ({ ...table, kept: { plan, links: [] } })))

    expect(names('bookings')).toEqual(['Helena'])
  })
})
