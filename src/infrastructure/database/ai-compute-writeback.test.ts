/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { readRefinementSnapshot, writeBackRefinedValue } from './ai-compute-writeback'
import { dialectOf, type DatabaseService } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { generateApprovalLockTriggers } from './generators/approval-lock-triggers'
import type { PortableDb } from './drizzle/db'

/** The status table, as the SQLite schema declares it. */
const STATUS_TABLE =
  'CREATE TABLE system_ai_compute_status (app_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, field_name TEXT NOT NULL, status TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, error TEXT, proposal TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (app_id, table_name, record_id, field_name))'

/**
 * The runtime SQLite client: its transactions are atomic, where the stock
 * `drizzle-orm/bun-sqlite` one commits at an async body's first `await`.
 */
const runtimeClient = (sqlite: SqliteDatabase): PortableDb =>
  makeSerializedSqliteClient(sqlite, { logQuery: () => undefined }) as unknown as PortableDb

/** A SQLite table `notes` with one row, and the status table, in memory. */
const notesDatabase = (): DatabaseService => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT, summary TEXT)')
  sqlite.run(STATUS_TABLE)
  sqlite.run(
    "INSERT INTO notes (id, body, summary) VALUES (1, 'Quarterly notes: revenue grew 12%.', 'Quarterly notes: rev')"
  )
  return {
    client: runtimeClient(sqlite),
    dialect: dialectOf('sqlite'),
  }
}

/** The write-back, run to its answer. */
const runWrite = (...args: Parameters<typeof writeBackRefinedValue>) =>
  Effect.runPromise(writeBackRefinedValue(...args))

const target = { tableName: 'notes', recordId: '1', fieldName: 'summary', sourceFields: ['body'] }

const writeBack = (database: DatabaseService, value: string, expected: never) =>
  runWrite(database.client, database.dialect, {
    appId: 'shop',
    tableName: 'notes',
    recordId: '1',
    fieldName: 'summary',
    value,
    expected,
    attempt: 2,
  })

const summaryOf = async (database: DatabaseService) =>
  (await readRefinementSnapshot(database, target))?.value

describe('the refinement snapshot tells a record in the trash', () => {
  test('a row whose deleted_at is set reads as deleted, a live one does not', async () => {
    const sqlite = new SqliteDatabase(':memory:')
    sqlite.run(
      'CREATE TABLE harbour_logs (id INTEGER PRIMARY KEY, body TEXT, summary TEXT, deleted_at TEXT)'
    )
    sqlite.run(
      "INSERT INTO harbour_logs VALUES (1, 'Tug schedule.', 'Tug', NULL), (2, 'Berths.', 'Berths', '2026-11-12T09:00:00.000Z')"
    )
    const database = { client: runtimeClient(sqlite), dialect: dialectOf('sqlite') }
    const read = (recordId: string) =>
      readRefinementSnapshot(database, { ...target, tableName: 'harbour_logs', recordId })
    expect((await read('1'))?.deleted).toBe(false)
    expect((await read('2'))?.deleted).toBe(true)
  })
})

describe('the refinement write-back is one conditional statement', () => {
  test('it writes while the sources and the value are what the refinement read', async () => {
    const database = notesDatabase()
    const read = await readRefinementSnapshot(database, target)
    expect(read).toEqual({
      deleted: false,
      sources: { body: 'Quarterly notes: revenue grew 12%.' },
      sourceValues: { body: 'Quarterly notes: revenue grew 12%.' },
      value: 'Quarterly notes: rev',
      valueText: 'Quarterly notes: rev',
    })
    expect(await writeBack(database, 'Revenue grew 12%.', read as never)).toBe(true)
    expect(await summaryOf(database)).toBe('Revenue grew 12%.')
  })

  test('it writes nothing once a source changed, even when the baseline is the same', async () => {
    const database = notesDatabase()
    const read = await readRefinementSnapshot(database, target)
    // The rewrite shares the first 20 characters, so the field's value is unchanged.
    await writeBack(database, 'Quarterly notes: rev', read as never)
    const sqlite = (database.client as unknown as { $client: SqliteDatabase }).$client
    sqlite.run("UPDATE notes SET body = 'Quarterly notes: revenue fell 8%.' WHERE id = 1")
    expect(await writeBack(database, 'Revenue grew 12%.', read as never)).toBe(false)
    expect(await summaryOf(database)).toBe('Quarterly notes: rev')
  })

  test('a record frozen by an approval still gets its value, and stays frozen', async () => {
    const database = notesDatabase()
    const sqlite = (database.client as unknown as { $client: SqliteDatabase }).$client
    sqlite.run('CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT)')
    sqlite.run(
      'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER)'
    )
    sqlite.run("INSERT INTO system_automation_runs VALUES ('r1', 'waiting-approval')")
    sqlite.run(
      "INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', 'pending', 'notes', '1', 1)"
    )
    generateApprovalLockTriggers('notes', 'notes', 'sqlite').forEach((statement) =>
      sqlite.run(statement)
    )
    const read = await readRefinementSnapshot(database, target)
    expect(await writeBack(database, 'Revenue grew 12%.', read as never)).toBe(true)
    expect(await summaryOf(database)).toBe('Revenue grew 12%.')
    expect(() => sqlite.run("UPDATE notes SET body = 'x' WHERE id = 1")).toThrow(
      'record awaiting approval'
    )
  })

  test('it writes nothing once a person edited the field', async () => {
    const database = notesDatabase()
    const read = await readRefinementSnapshot(database, target)
    const sqlite = (database.client as unknown as { $client: SqliteDatabase }).$client
    sqlite.run("UPDATE notes SET summary = 'My own words.' WHERE id = 1")
    expect(await writeBack(database, 'Revenue grew 12%.', read as never)).toBe(false)
    expect(await summaryOf(database)).toBe('My own words.')
  })

  test('a number, an empty and a NULL source read and compare alike, so an untouched record is written', async () => {
    const sqlite = new SqliteDatabase(':memory:')
    sqlite.run(
      'CREATE TABLE items (id INTEGER PRIMARY KEY, price REAL, qty INTEGER, note TEXT, label TEXT, summary TEXT)'
    )
    sqlite.run("INSERT INTO items VALUES (1, 3, 2, '', NULL, NULL)")
    sqlite.run(STATUS_TABLE)
    const database: DatabaseService = {
      client: runtimeClient(sqlite),
      dialect: dialectOf('sqlite'),
    }
    const items = { ...target, tableName: 'items', sourceFields: ['price', 'qty', 'note', 'label'] }
    const read = await readRefinementSnapshot(database, items)
    // SQLite's own text form: a REAL 3 reads `3.0`, where JavaScript writes `3`.
    expect(read?.sources).toEqual({ price: '3.0', qty: '2', note: '', label: null })
    expect(read?.valueText).toBeNull()
    const written = await runWrite(database.client, database.dialect, {
      appId: 'shop',
      tableName: 'items',
      recordId: '1',
      fieldName: 'summary',
      value: 'Two at three.',
      expected: read as never,
      attempt: 1,
    })
    expect(written).toBe(true)
  })

  test('on PostgreSQL every source and the value are compared in their text form, bound', async () => {
    const queries: SQL[] = []
    const client = {
      execute: async (query: SQL) => {
        queries.push(query)
        return []
      },
      transaction: async <T>(body: (tx: unknown) => Promise<T>): Promise<T> => body(client),
    }
    const written = await runWrite(client as never, dialectOf('postgres'), {
      appId: 'shop',
      tableName: 'notes',
      recordId: '1',
      fieldName: 'summary',
      value: 'Revenue grew 12%.',
      expected: {
        sources: { body: "it's", title: null },
        sourceValues: {},
        value: 'x',
        valueText: 'x',
      },
      attempt: 1,
    })
    expect(written).toBe(false)
    // The record's write lock first: an update never reads the row before this
    // write and changes it after, so its runs never see this value as its change.
    const lock = new PgDialect().sqlToQuery(queries[0]!)
    expect(lock.sql).toContain('pg_advisory_xact_lock')
    expect(lock.params).toEqual(['sovrium:record:notes:1'])
    // Then the engine-write mark, so a record frozen by an approval is not refused.
    expect(new PgDialect().sqlToQuery(queries[1]!).sql).toContain('set_config')
    const compiled = new PgDialect().sqlToQuery(queries[2]!)
    const text = compiled.sql.replaceAll(/\s+/g, ' ')
    expect(text).toContain(
      'WHERE id = $2 AND "body"::text IS NOT DISTINCT FROM $3::text AND "title"::text IS NOT DISTINCT FROM $4::text AND "summary"::text IS NOT DISTINCT FROM $5::text'
    )
    expect(compiled.params).toEqual(['Revenue grew 12%.', '1', "it's", null, 'x'])
  })
})

/** The status rows of a test database. */
const statusOf = (database: DatabaseService) =>
  (database.client as unknown as { $client: SqliteDatabase }).$client
    .query('SELECT status, attempt FROM system_ai_compute_status')
    .all()

describe('the refinement write-back records refined in the value’s own transaction', () => {
  test('a write that holds records refined with its attempt', async () => {
    const database = notesDatabase()
    const read = await readRefinementSnapshot(database, target)
    expect(await writeBack(database, 'Revenue grew 12%.', read as never)).toBe(true)
    expect(statusOf(database)).toEqual([{ status: 'refined', attempt: 2 }])
  })

  test('a status that cannot be recorded takes the value back with it', async () => {
    const database = notesDatabase()
    const read = await readRefinementSnapshot(database, target)
    const sqlite = (database.client as unknown as { $client: SqliteDatabase }).$client
    sqlite.run('DROP TABLE system_ai_compute_status')
    await expect(writeBack(database, 'Revenue grew 12%.', read as never)).rejects.toBeDefined()
    // One transaction: the refined value never stands without its `refined` status.
    expect(await summaryOf(database)).toBe('Quarterly notes: rev')
  })

  test('a write that does not hold records nothing', async () => {
    const database = notesDatabase()
    const read = await readRefinementSnapshot(database, target)
    const sqlite = (database.client as unknown as { $client: SqliteDatabase }).$client
    sqlite.run("UPDATE notes SET body = 'Quarterly notes: revenue fell 8%.' WHERE id = 1")
    expect(await writeBack(database, 'Revenue grew 12%.', read as never)).toBe(false)
    expect(statusOf(database)).toEqual([])
  })
})

/**
 * `notes` behind a view (as a table with a lookup field is): the rows and the
 * lock live on `notes_base`, the view writes through to it, and record 1 is
 * frozen by a waiting request.
 */
const frozenViewBackedNotes = (): DatabaseService => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE notes_base (id INTEGER PRIMARY KEY, body TEXT, summary TEXT)')
  sqlite.run(
    "INSERT INTO notes_base VALUES (1, 'Quarterly notes: revenue grew 12%.', 'Quarterly notes: rev')"
  )
  sqlite.run("CREATE VIEW notes AS SELECT id, body, summary, 'Northwind' AS client FROM notes_base")
  sqlite.run(
    'CREATE TRIGGER notes_instead_of_update INSTEAD OF UPDATE ON notes BEGIN UPDATE notes_base SET body = NEW.body, summary = NEW.summary WHERE id = OLD.id; END'
  )
  sqlite.run(STATUS_TABLE)
  sqlite.run('CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT)')
  sqlite.run(
    'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER)'
  )
  sqlite.run("INSERT INTO system_automation_runs VALUES ('r1', 'waiting-approval')")
  sqlite.run(
    "INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', 'pending', 'notes', '1', 1)"
  )
  generateApprovalLockTriggers('notes_base', 'notes', 'sqlite').forEach((statement) =>
    sqlite.run(statement)
  )
  return { client: runtimeClient(sqlite), dialect: dialectOf('sqlite') }
}

/** The triggers of a test database, name and statement. */
const triggersOf = (database: DatabaseService) =>
  (database.client as unknown as { $client: SqliteDatabase }).$client
    .query("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
    .all()

describe('the write-back on a view-backed table (sqlite)', () => {
  test('a frozen record still gets its value, and its lock is back afterwards', async () => {
    const database = frozenViewBackedNotes()
    const before = triggersOf(database)
    const read = await readRefinementSnapshot(database, target)
    expect(await writeBack(database, 'Revenue grew 12%.', read as never)).toBe(true)
    expect(await summaryOf(database)).toBe('Revenue grew 12%.')
    expect(triggersOf(database)).toEqual(before)
    const sqlite = (database.client as unknown as { $client: SqliteDatabase }).$client
    expect(() => sqlite.run("UPDATE notes SET body = 'x' WHERE id = 1")).toThrow(
      'record awaiting approval'
    )
  })

  test('a failed write-back leaves the value and every trigger as they were', async () => {
    const database = frozenViewBackedNotes()
    const before = triggersOf(database)
    const read = await readRefinementSnapshot(database, target)
    const sqlite = (database.client as unknown as { $client: SqliteDatabase }).$client
    sqlite.run('DROP TABLE system_ai_compute_status')
    await expect(writeBack(database, 'Revenue grew 12%.', read as never)).rejects.toBeDefined()
    expect(await summaryOf(database)).toBe('Quarterly notes: rev')
    expect(triggersOf(database)).toEqual(before)
  })
})
