/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { dialectOf } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import {
  forgetCascadedActivityValues,
  forgetRecordActivityValues,
  forgetTableActivityValues,
} from './record-activity-values-sql'
import { STATEMENT_SLICE } from './sql/statement-slices'
import { withPromiseTransaction } from './transaction'
import type { PortableDb } from './drizzle/db'

const ENTRIES_TABLE =
  'CREATE TABLE system_activity_logs (id TEXT PRIMARY KEY, action TEXT NOT NULL, user_id TEXT, table_name TEXT NOT NULL, record_id TEXT NOT NULL, changes TEXT)'

/** The runtime SQLite client, whose transactions are atomic, over an in-memory entries table. */
const database = () => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run(ENTRIES_TABLE)
  sqlite.run('CREATE TABLE system_ai_tool_calls (id TEXT PRIMARY KEY, input TEXT, output TEXT)')
  sqlite.run(
    'CREATE TABLE system_ai_tool_call_records (call_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL)'
  )
  const client = makeSerializedSqliteClient(sqlite, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  return { sqlite, client }
}

const insert = (
  sqlite: SqliteDatabase,
  entry: {
    readonly id: string
    readonly action: string
    readonly tableName: string
    readonly recordId: string
    readonly changes: Readonly<Record<string, unknown>> | null
  }
) =>
  sqlite.run(
    'INSERT INTO system_activity_logs (id, action, user_id, table_name, record_id, changes) VALUES (?, ?, ?, ?, ?, ?)',
    [
      entry.id,
      entry.action,
      'user-1',
      entry.tableName,
      entry.recordId,
      entry.changes === null ? null : JSON.stringify(entry.changes),
    ]
  )

const stored = (sqlite: SqliteDatabase) =>
  (
    sqlite
      .query('SELECT id, action, user_id, record_id, changes FROM system_activity_logs ORDER BY id')
      .all() as {
      id: string
      action: string
      user_id: string
      record_id: string
      changes: string | null
    }[]
  ).map((row) => ({ ...row, changes: row.changes === null ? null : JSON.parse(row.changes) }))

/** Run `body` as a delete's transaction does. */
const inWrite = <T>(client: PortableDb, body: (tx: never) => Promise<T>) =>
  Effect.runPromiseExit(
    withPromiseTransaction(
      client,
      (tx) => body(tx as never),
      (cause) => cause
    )
  )

const moved = { before: { city: 'Lyon' }, after: { city: 'Marseille' } }

describe('forgetRecordActivityValues', () => {
  test('blanks the value sides of the removed record and keeps every other key of its entries', async () => {
    const { sqlite, client } = database()
    insert(sqlite, {
      id: 'a',
      action: 'create',
      tableName: 'clients',
      recordId: '7',
      changes: null,
    })
    insert(sqlite, {
      id: 'b',
      action: 'update',
      tableName: 'clients',
      recordId: '7',
      changes: { ...moved, form: 'Change of address' },
    })
    await inWrite(client, (tx) =>
      forgetRecordActivityValues(tx, dialectOf('sqlite'), { tableName: 'clients' }, [7])
    )
    expect(stored(sqlite)).toEqual([
      { id: 'a', action: 'create', user_id: 'user-1', record_id: '7', changes: null },
      {
        id: 'b',
        action: 'update',
        user_id: 'user-1',
        record_id: '7',
        changes: { form: 'Change of address' },
      },
    ])
  })

  test('clears the input and output of every ledger call that touched the record, and only those', async () => {
    const { sqlite, client } = database()
    const call = (id: string, records: readonly (readonly [string, string])[]) => {
      sqlite.run('INSERT INTO system_ai_tool_calls (id, input, output) VALUES (?, ?, ?)', [
        id,
        '{"id":7}',
        '{"full_name":"Lena Brandt"}',
      ])
      records.forEach(([table, record]) =>
        sqlite.run(
          'INSERT INTO system_ai_tool_call_records (call_id, table_name, record_id) VALUES (?, ?, ?)',
          [id, table, record]
        )
      )
    }
    call('read-lena', [['clients', '7']])
    call('list-both', [
      ['clients', '7'],
      ['clients', '8'],
    ])
    call('read-omar', [['clients', '8']])
    call('read-invoice-7', [['invoices', '7']])
    await inWrite(client, (tx) =>
      forgetRecordActivityValues(tx, dialectOf('sqlite'), { tableName: 'clients' }, [7])
    )
    expect(
      sqlite.query('SELECT id, input, output FROM system_ai_tool_calls ORDER BY id').all()
    ).toEqual([
      { id: 'list-both', input: null, output: null },
      { id: 'read-invoice-7', input: '{"id":7}', output: '{"full_name":"Lena Brandt"}' },
      { id: 'read-lena', input: null, output: null },
      { id: 'read-omar', input: '{"id":7}', output: '{"full_name":"Lena Brandt"}' },
    ])
  })

  test('leaves the entries of another record and of another table as written', async () => {
    const { sqlite, client } = database()
    insert(sqlite, {
      id: 'a',
      action: 'update',
      tableName: 'clients',
      recordId: '8',
      changes: moved,
    })
    insert(sqlite, {
      id: 'b',
      action: 'update',
      tableName: 'invoices',
      recordId: '7',
      changes: moved,
    })
    await inWrite(client, (tx) =>
      forgetRecordActivityValues(tx, dialectOf('sqlite'), { tableName: 'clients' }, ['7'])
    )
    expect(stored(sqlite).map((row) => row.changes)).toEqual([moved, moved])
  })

  test('takes more ids than one slice binds', async () => {
    const { sqlite, client } = database()
    const ids = Array.from({ length: STATEMENT_SLICE + 3 }, (_, i) => String(i + 1))
    ids.forEach((id) =>
      insert(sqlite, {
        id: `e${id}`,
        action: 'update',
        tableName: 'clients',
        recordId: id,
        changes: moved,
      })
    )
    await inWrite(client, (tx) =>
      forgetRecordActivityValues(tx, dialectOf('sqlite'), { tableName: 'clients' }, ids)
    )
    expect(stored(sqlite).every((row) => JSON.stringify(row.changes) === '{}')).toBe(true)
  })
})

describe('forgetTableActivityValues', () => {
  test('blanks every entry of the emptied table and only of it', async () => {
    const { sqlite, client } = database()
    insert(sqlite, {
      id: 'a',
      action: 'update',
      tableName: 'clients',
      recordId: '1',
      changes: moved,
    })
    insert(sqlite, {
      id: 'b',
      action: 'update',
      tableName: 'invoices',
      recordId: '1',
      changes: moved,
    })
    await inWrite(client, (tx) => forgetTableActivityValues(tx, dialectOf('sqlite'), 'clients'))
    expect(stored(sqlite).map((row) => row.changes)).toEqual([{}, moved])
  })
})

/** Shipments go with their client, legs with their shipment; an invoice only loses its link. */
const withDependents = () => {
  const { sqlite, client } = database()
  sqlite.run('CREATE TABLE clients (id INTEGER PRIMARY KEY)')
  sqlite.run(
    'CREATE TABLE shipments (id INTEGER PRIMARY KEY, client INTEGER REFERENCES clients(id) ON DELETE CASCADE)'
  )
  sqlite.run(
    'CREATE TABLE shipment_legs (id INTEGER PRIMARY KEY, shipment INTEGER REFERENCES shipments(id) ON DELETE CASCADE)'
  )
  sqlite.run(
    'CREATE TABLE invoices (id INTEGER PRIMARY KEY, client INTEGER REFERENCES clients(id) ON DELETE SET NULL)'
  )
  sqlite.run('INSERT INTO clients (id) VALUES (1), (2)')
  sqlite.run('INSERT INTO shipments (id, client) VALUES (10, 1), (11, 2)')
  sqlite.run('INSERT INTO shipment_legs (id, shipment) VALUES (100, 10)')
  sqlite.run('INSERT INTO invoices (id, client) VALUES (20, 1)')
  const logged: readonly (readonly [string, string, string])[] = [
    ['a', 'shipments', '10'],
    ['b', 'shipment_legs', '100'],
    ['c', 'invoices', '20'],
    ['d', 'shipments', '11'],
    ['e', 'clients', '1'],
  ]
  logged.forEach(([id, tableName, recordId]) =>
    insert(sqlite, { id, action: 'update', tableName, recordId, changes: moved })
  )
  return { sqlite, client }
}

describe('forgetCascadedActivityValues', () => {
  test('blanks the entries of the records the database deletes with the removed one, at every level', async () => {
    const { sqlite, client } = withDependents()
    await inWrite(client, (tx) =>
      forgetCascadedActivityValues(tx, dialectOf('sqlite'), 'clients', { ids: ['1'] })
    )
    expect(stored(sqlite).map((row) => [row.id, row.changes])).toEqual([
      ['a', {}],
      ['b', {}],
      ['c', moved],
      ['d', moved],
      ['e', moved],
    ])
  })

  test('blanks the dependents of every row when the whole table goes', async () => {
    const { sqlite, client } = withDependents()
    await inWrite(client, (tx) =>
      forgetCascadedActivityValues(tx, dialectOf('sqlite'), 'clients', { all: true })
    )
    expect(stored(sqlite).map((row) => row.changes)).toEqual([{}, {}, moved, {}, moved])
  })
})
