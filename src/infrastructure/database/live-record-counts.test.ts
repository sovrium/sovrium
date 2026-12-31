/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { Effect } from 'effect'
import { kindOfFailure } from './live-database-read'
import {
  boundedCountStatement,
  COUNT_CEILING,
  countLiveRecords,
  withinCeiling,
} from './live-record-counts'

const state = { dir: '' }

const dbPath = (): string => join(state.dir, 'records.db')

const count = async (targets: Parameters<typeof countLiveRecords>[1]) =>
  Effect.runPromise(countLiveRecords({ dialect: 'sqlite', path: dbPath() }, targets))

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-counts-unit-'))
  const db = new Database(dbPath())
  db.run('CREATE TABLE clients (id INTEGER PRIMARY KEY, company TEXT, deleted_at TEXT)')
  db.run("INSERT INTO clients (company) VALUES ('Acme'), ('Globex'), (NULL)")
  db.run("INSERT INTO clients (company, deleted_at) VALUES ('Gone', '2026-01-01')")
  db.close()
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('countLiveRecords', () => {
  test('counts live records, and those holding a value in a detail', async () => {
    expect(await count([{ table: 'clients' }, { table: 'clients', column: 'company' }])).toEqual([
      3, 2,
    ])
  })

  test('leaves blank text out of the values written, counts it among those held', async () => {
    const db = new Database(dbPath())
    db.run("INSERT INTO clients (company) VALUES (''), ('  '), (char(9) || char(10) || char(160))")
    db.close()
    const held = { table: 'clients', column: 'company' }
    expect(await count([{ ...held, written: true }, held])).toEqual([2, 5])
  })

  test('counts the live records whose details equal the values given, compared as text', async () => {
    expect(
      await count([
        { table: 'clients', where: [{ column: 'company', value: 'Acme' }] },
        { table: 'clients', where: [{ column: 'company', value: 'Gone' }] },
        { table: 'clients', where: [{ column: 'region', value: 'North' }] },
      ])
    ).toEqual([1, 0, null])
  })

  test('counts the live records sharing their value with another live one', async () => {
    const db = new Database(dbPath())
    db.run("INSERT INTO clients (company) VALUES ('Acme')")
    db.run("INSERT INTO clients (company, deleted_at) VALUES ('Globex', '2026-01-01')")
    db.close()
    expect(await count([{ table: 'clients', column: 'company', duplicates: true }])).toEqual([2])
  })

  test('counts the accounts signing in with an address, letter case ignored; none without accounts', async () => {
    expect(await count([{ account: 'helene@atelier-lune.example' }])).toEqual([0])
    const db = new Database(dbPath())
    db.run('CREATE TABLE auth_user (id TEXT PRIMARY KEY, email TEXT)')
    db.run("INSERT INTO auth_user (id, email) VALUES ('u1', 'Helene@Atelier-Lune.example')")
    db.close()
    expect(
      await count([
        { account: 'helene@atelier-lune.example' },
        { account: 'compta@cabinet-morel.example' },
      ])
    ).toEqual([1, 0])
  })

  test('counts the records whose value a change loses, deleted ones with the trash only', async () => {
    const before = { type: 'single-select', options: ['Acme', 'Globex', 'Gone'] }
    const after = { type: 'single-select', options: ['acme'], required: true }
    const changing = (that: 'lost' | 'blocked') => ({
      table: 'clients',
      column: 'company',
      changing: { before, after, that },
    })
    const trashed = { trashed: true as const }
    expect(
      await count([
        { ...changing('lost'), ...trashed },
        { ...changing('blocked'), ...trashed },
        changing('lost'),
        changing('blocked'),
      ])
    ).toEqual([2, 2, 1, 1])
    expect(await count([{ table: 'clients', column: 'company', trashed: true }])).toEqual([3])
  })

  test('answers none for a table not created yet', async () => {
    expect(await count([{ table: 'invoices' }])).toEqual([0])
  })

  test('answers unknown for a table kept under the name it had, none for one the database never had', async () => {
    const db = new Database(dbPath())
    db.run('CREATE TABLE system_schema_checksum (id TEXT PRIMARY KEY, schema TEXT)')
    db.run("INSERT INTO system_schema_checksum VALUES ('singleton', ?)", [
      JSON.stringify({ tables: [{ id: 1, name: 'clients' }] }),
    ])
    db.close()
    expect(
      await count([
        { table: 'customers', tableId: 1 },
        { table: 'customers', tableId: 1, column: 'company', written: true },
        { table: 'invoices', tableId: 2, column: 'number' },
        { table: 'invoices' },
        { table: 'clients', tableId: 1 },
      ])
    ).toEqual([null, null, 0, 0, 3])
  })

  test('answers unknown for a detail that is no column of its table', async () => {
    expect(await count([{ table: 'clients', column: 'tags' }])).toEqual([null])
  })

  test('answers unknown for a name that is not a plain identifier', async () => {
    expect(await count([{ table: 'x'.repeat(80) }])).toEqual([null])
  })

  test('answers unknown past the ceiling', async () => {
    const db = new Database(dbPath())
    db.run(
      `INSERT INTO clients (company) SELECT 'n' FROM (WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r WHERE i < ${COUNT_CEILING}) SELECT i FROM r)`
    )
    db.close()
    const held = { table: 'clients', column: 'company' }
    expect(await count([{ table: 'clients' }, held])).toEqual([null, null])
    expect(
      await count([
        { table: 'clients', exact: true },
        { ...held, exact: true },
      ])
    ).toEqual([COUNT_CEILING + 3, COUNT_CEILING + 2])
  })

  test('logs a database it cannot read by the kind of failure alone', async () => {
    const written: string[] = []
    const keep = (chunk: unknown): boolean => {
      written.push(String(chunk))
      return true
    }
    const out = spyOn(process.stdout, 'write').mockImplementation(keep)
    const err = spyOn(process.stderr, 'write').mockImplementation(keep)
    await Bun.write(dbPath(), 'not a database at all: secret-looking words')
    const counted = await count([{ table: 'clients' }])
    out.mockRestore()
    err.mockRestore()
    expect(counted).toEqual([null])
    expect(written.join('')).not.toContain('secret-looking')
    expect(written.join('')).not.toContain('not a database')
  })
})

describe('the bounded statement', () => {
  test('reads at most one record past the ceiling', () => {
    expect(boundedCountStatement('clients', ['deleted_at IS NULL'])).toBe(
      `SELECT count(*) AS n FROM (SELECT 1 FROM clients WHERE deleted_at IS NULL LIMIT ${COUNT_CEILING + 1}) AS bounded`
    )
    expect(withinCeiling(COUNT_CEILING)).toBe(COUNT_CEILING)
    expect(withinCeiling(COUNT_CEILING + 1)).toBeNull()
  })
})

describe('kindOfFailure', () => {
  test("names a failure by its tag or class, never by the driver's words", () => {
    class SQLiteError extends Error {}
    const driver = new SQLiteError('file is not a database: secret-looking words')
    expect(kindOfFailure(driver)).toBe('SQLiteError')
    expect(kindOfFailure({ _tag: 'RecordsDatabaseUnread', cause: driver })).toBe(
      'RecordsDatabaseUnread: SQLiteError'
    )
    expect(kindOfFailure('raw text')).toBe('string')
  })
})
