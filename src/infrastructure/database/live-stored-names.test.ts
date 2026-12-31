/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { readStoredNames } from './live-stored-names'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

const state = { dir: '' }

const at = (file: string): DatabaseDialectConfig => ({
  dialect: 'sqlite',
  path: join(state.dir, file),
})

const read = async (config: DatabaseDialectConfig) => Effect.runPromise(readStoredNames(config))

/** The app as a migration records it, its tables numbered in order. */
const snapshot = (...tables: readonly string[]): string =>
  JSON.stringify({ tables: tables.map((name, index) => ({ id: index + 1, name })) })

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-stored-names-unit-'))
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('readStoredNames', () => {
  test('answers the columns of each table, and the views without one', async () => {
    const db = new Database(join(state.dir, 'app.db'))
    db.run('CREATE TABLE clients (id INTEGER PRIMARY KEY, Company TEXT)')
    db.run('ALTER TABLE clients ADD COLUMN size INTEGER GENERATED ALWAYS AS (length(Company))')
    db.run('CREATE VIEW Listing AS SELECT id FROM clients')
    // A view over a table that is gone must not stop the reading.
    db.run('CREATE VIEW broken AS SELECT id FROM nowhere')
    db.close()
    const names = await read(at('app.db'))
    expect(names.kind).toBe('read')
    if (names.kind !== 'read') return
    expect(names.relations.get('clients')).toEqual(['id', 'Company', 'size'])
    expect(names.relations.get('listing')).toEqual([])
    expect(names.relations.has('broken')).toBe(true)
    expect(names.recordedTables).toEqual([])
  })

  test('answers every name a table was recorded under, a dropped one included', async () => {
    const db = new Database(join(state.dir, 'app.db'))
    db.run('CREATE TABLE clients (id INTEGER PRIMARY KEY)')
    db.run(
      `CREATE TABLE system_migration_history (id INTEGER PRIMARY KEY, version INTEGER,
        checksum TEXT, schema TEXT, applied_at INTEGER, rolled_back_at INTEGER)`
    )
    const insert = db.query(
      'INSERT INTO system_migration_history (version, checksum, schema, applied_at) VALUES (?, ?, ?, ?)'
    )
    insert.run(1, 'a', snapshot('clients', 'quotes'), 1)
    insert.run(2, 'b', snapshot('clients'), 2)
    db.close()
    const names = await read(at('app.db'))
    expect(names.kind === 'read' && names.recordedTables).toEqual([
      { name: 'clients', number: '1' },
      { name: 'quotes', number: '2' },
    ])
  })

  test('answers unread for a database in a folder that cannot be entered', async () => {
    const shut = join(state.dir, 'shut')
    await mkdir(shut)
    new Database(join(shut, 'app.db')).close()
    await chmod(shut, 0o000)
    try {
      expect(await read(at(join('shut', 'app.db')))).toEqual({ kind: 'unread' })
    } finally {
      await chmod(shut, 0o700)
    }
  })

  test('answers none for a database nothing has created, and creates none', async () => {
    expect(await read(at('missing.db'))).toEqual({ kind: 'none' })
    expect(existsSync(join(state.dir, 'missing.db'))).toBe(false)
    expect(await read({ dialect: 'sqlite', path: ':memory:' })).toEqual({ kind: 'none' })
  })

  test('answers unread for a file that is no database, and a server out of reach', async () => {
    await writeFile(join(state.dir, 'notes.db'), 'not a database, only a text long enough to read')
    expect(await read(at('notes.db'))).toEqual({ kind: 'unread' })
    expect(
      await read({ dialect: 'postgres', databaseUrl: 'postgres://nobody@127.0.0.1:1/none' })
    ).toEqual({ kind: 'unread' })
  })
})
