/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { dialectOf } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import {
  followCascades,
  readCascadeClosure,
  type RecordSet,
  type RemovedRows,
} from './record-cascade-closure-sql'
import { STATEMENT_SLICE } from './sql/statement-slices'
import { withPromiseTransaction } from './transaction'
import type { PortableDb } from './drizzle/db'

/**
 * A client register: shipments go with their client and legs with their
 * shipment; an invoice only loses its link; a dock slot is keyed to its
 * client by two columns; a folder goes with its parent folder; a pair of
 * tables cascade to each other; an audit note has no id.
 */
const SCHEMA = [
  'PRAGMA foreign_keys = ON',
  'CREATE TABLE clients (id INTEGER PRIMARY KEY, code TEXT NOT NULL, region TEXT NOT NULL, created_by TEXT, UNIQUE (code, region))',
  'CREATE TABLE shipments (id INTEGER PRIMARY KEY, client INTEGER REFERENCES clients(id) ON DELETE CASCADE)',
  'CREATE TABLE shipment_legs (id INTEGER PRIMARY KEY, shipment INTEGER REFERENCES shipments(id) ON DELETE CASCADE)',
  'CREATE TABLE invoices (id INTEGER PRIMARY KEY, client INTEGER REFERENCES clients(id) ON DELETE SET NULL)',
  'CREATE TABLE holds (id INTEGER PRIMARY KEY, client INTEGER REFERENCES clients(id) ON DELETE RESTRICT)',
  'CREATE TABLE dock_slots (id INTEGER PRIMARY KEY, client_code TEXT, client_region TEXT, FOREIGN KEY (client_code, client_region) REFERENCES clients(code, region) ON DELETE CASCADE)',
  'CREATE TABLE audit_notes (client INTEGER REFERENCES clients(id) ON DELETE CASCADE, note TEXT)',
  'CREATE TABLE folders (id INTEGER PRIMARY KEY, parent INTEGER REFERENCES folders(id) ON DELETE CASCADE)',
  'CREATE TABLE ports (id INTEGER PRIMARY KEY, twin INTEGER REFERENCES harbours(id) ON DELETE CASCADE)',
  'CREATE TABLE harbours (id INTEGER PRIMARY KEY, twin INTEGER REFERENCES ports(id) ON DELETE CASCADE)',
]

const database = () => {
  const sqlite = new SqliteDatabase(':memory:')
  SCHEMA.forEach((statement) => sqlite.run(statement))
  const client = makeSerializedSqliteClient(sqlite, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  return { sqlite, client }
}

/** The closure as a plain object of sorted ids, read on a transaction. */
const closureOf = async (client: PortableDb, tableName: string, rows: RemovedRows) => {
  const exit = await Effect.runPromiseExit(
    withPromiseTransaction(
      client,
      (tx) =>
        readCascadeClosure({ tx: tx as never, dialect: dialectOf('sqlite') }, tableName, rows),
      (cause) => cause
    )
  )
  if (!Exit.isSuccess(exit)) throw new Error('the closure read failed')
  return Object.fromEntries(
    [...exit.value].map(([table, ids]) => [table, [...ids].sort((a, b) => Number(a) - Number(b))])
  )
}

const seedRegister = (sqlite: SqliteDatabase) => {
  sqlite.run(
    "INSERT INTO clients (id, code, region, created_by) VALUES (1, 'QF', 'south', 'u1'), (2, 'MD', 'north', 'u2')"
  )
  sqlite.run('INSERT INTO shipments (id, client) VALUES (10, 1), (11, 1), (12, 2)')
  sqlite.run('INSERT INTO shipment_legs (id, shipment) VALUES (100, 10), (101, 11), (102, 12)')
  sqlite.run('INSERT INTO invoices (id, client) VALUES (20, 1)')
  sqlite.run("INSERT INTO dock_slots (id, client_code, client_region) VALUES (30, 'QF', 'south')")
  sqlite.run("INSERT INTO audit_notes (client, note) VALUES (1, 'first call')")
}

describe('readCascadeClosure', () => {
  test('follows every cascading link down every level, and only cascading links', async () => {
    const { sqlite, client } = database()
    seedRegister(sqlite)
    expect(await closureOf(client, 'clients', { ids: [1] })).toEqual({
      dock_slots: ['30'],
      shipments: ['10', '11'],
      shipment_legs: ['100', '101'],
    })
  })

  test('reaches nothing for a record nothing cascades from', async () => {
    const { sqlite, client } = database()
    seedRegister(sqlite)
    expect(await closureOf(client, 'shipment_legs', { ids: [100] })).toEqual({})
    expect(await closureOf(client, 'clients', { ids: [] })).toEqual({})
  })

  test('selects the removed rows by the columns naming a person', async () => {
    const { sqlite, client } = database()
    seedRegister(sqlite)
    const holding = { columns: ['created_by'], value: 'u2' }
    expect(await closureOf(client, 'clients', { holding })).toEqual({
      shipments: ['12'],
      shipment_legs: ['102'],
    })
  })

  test('reaches the children of every row when the whole table goes', async () => {
    const { sqlite, client } = database()
    seedRegister(sqlite)
    expect(await closureOf(client, 'shipments', { all: true })).toEqual({
      shipment_legs: ['100', '101', '102'],
    })
  })

  test('ends on a table cascading to itself, leaving the removed rows out', async () => {
    const { sqlite, client } = database()
    sqlite.run('INSERT INTO folders (id, parent) VALUES (1, NULL), (2, 1), (3, 2), (4, NULL)')
    expect(await closureOf(client, 'folders', { ids: [1] })).toEqual({ folders: ['2', '3'] })
  })

  test('ends on two tables cascading to each other in a ring', async () => {
    const { sqlite, client } = database()
    sqlite.run('PRAGMA foreign_keys = OFF')
    sqlite.run('INSERT INTO ports (id, twin) VALUES (1, 1)')
    sqlite.run('INSERT INTO harbours (id, twin) VALUES (1, 1)')
    sqlite.run('PRAGMA foreign_keys = ON')
    expect(await closureOf(client, 'ports', { ids: [1] })).toEqual({ harbours: ['1'] })
  })

  test('follows the links of tables read through a view, and names each by its table', async () => {
    const { sqlite, client } = database()
    sqlite.run('CREATE TABLE sites_base (id INTEGER PRIMARY KEY)')
    sqlite.run('CREATE VIEW sites AS SELECT id FROM sites_base')
    sqlite.run(
      'CREATE TABLE rooms_base (id INTEGER PRIMARY KEY, site INTEGER REFERENCES sites_base(id) ON DELETE CASCADE)'
    )
    sqlite.run('CREATE VIEW rooms AS SELECT id, site FROM rooms_base')
    sqlite.run(
      'CREATE TABLE desks (id INTEGER PRIMARY KEY, room INTEGER REFERENCES rooms_base(id) ON DELETE CASCADE)'
    )
    sqlite.run('INSERT INTO sites_base VALUES (1), (2)')
    sqlite.run('INSERT INTO rooms_base VALUES (10, 1), (20, 2)')
    sqlite.run('INSERT INTO desks VALUES (100, 10), (200, 20)')
    expect(await closureOf(client, 'sites', { ids: [1] })).toEqual({
      rooms: ['10'],
      desks: ['100'],
    })
  })

  test('a table only named like the rows behind a view is a table of its own', async () => {
    const { sqlite, client } = database()
    sqlite.run('CREATE TABLE clients_base (id INTEGER PRIMARY KEY)')
    sqlite.run(
      'CREATE TABLE memos (id INTEGER PRIMARY KEY, base INTEGER REFERENCES clients_base(id) ON DELETE CASCADE)'
    )
    sqlite.run('INSERT INTO clients_base VALUES (1)')
    sqlite.run('INSERT INTO memos VALUES (5, 1)')
    expect(await closureOf(client, 'clients', { ids: [1] })).toEqual({})
    expect(await closureOf(client, 'clients_base', { ids: [1] })).toEqual({ memos: ['5'] })
  })

  test('reads more removed ids than one statement binds', async () => {
    const { sqlite, client } = database()
    const count = STATEMENT_SLICE + 5
    const ids = Array.from({ length: count }, (_, i) => i + 1)
    sqlite.run(
      `INSERT INTO clients (id, code, region) VALUES ${ids.map((id) => `(${id}, 'c${id}', 'r')`).join(', ')}`
    )
    sqlite.run(
      `INSERT INTO shipments (id, client) VALUES ${ids.map((id) => `(${id}, ${id})`).join(', ')}`
    )
    const reached = await closureOf(client, 'clients', { ids })
    expect(reached['shipments']).toHaveLength(count)
  })
})

/** Each record links to the next id of its own table. */
const next = (table: string, ids: readonly string[]) =>
  Promise.resolve(ids.map((id) => [table, [String(Number(id) + 1)]] as const))

/** Records 1, 2, 3 of a table linked in a ring. */
const ring = (table: string, ids: readonly string[]) =>
  Promise.resolve(ids.map((id) => [table, [id === '3' ? '1' : String(Number(id) + 1)]] as const))

describe('followCascades', () => {
  const chain: RecordSet = new Map([['a', new Set(['1'])]])

  test('stops after the levels it is allowed', async () => {
    const reached = await followCascades({ start: chain, childrenOf: next, maxDepth: 3 })
    expect([...(reached.get('a') ?? [])]).toEqual(['2', '3', '4'])
  })

  test('visits each record once and ends when nothing new turns up', async () => {
    const reached = await followCascades({ start: chain, childrenOf: ring })
    expect([...(reached.get('a') ?? [])]).toEqual(['2', '3'])
  })

  test('leaves out the records it is told it already knows', async () => {
    const known: RecordSet = new Map([['a', new Set(['3'])]])
    const reached = await followCascades({ start: chain, childrenOf: next, known, maxDepth: 5 })
    expect([...(reached.get('a') ?? [])]).toEqual(['2'])
  })
})
