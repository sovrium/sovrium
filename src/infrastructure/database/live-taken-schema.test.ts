/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { readTakenTables } from './live-taken-schema'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

const state = { dir: '' }

const at = (file: string): DatabaseDialectConfig => ({
  dialect: 'sqlite',
  path: join(state.dir, file),
})

const read = async (config: DatabaseDialectConfig) => Effect.runPromise(readTakenTables(config))

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-taken-schema-unit-'))
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

/** A database that last took `schema`, as the migrations record it. */
const tookLast = (schema: string): void => {
  const db = new Database(join(state.dir, 'app.db'))
  db.run('CREATE TABLE system_schema_checksum (id TEXT PRIMARY KEY, checksum TEXT, schema TEXT)')
  db.query("INSERT INTO system_schema_checksum VALUES ('singleton', 'a', ?)").run(schema)
  db.close()
}

/** The same database, one more migration recorded. */
const migrated = (version: number, appliedAt: number): void => {
  const db = new Database(join(state.dir, 'app.db'))
  db.run('CREATE TABLE IF NOT EXISTS system_migration_history (version INTEGER, applied_at)')
  db.query('INSERT INTO system_migration_history VALUES (?, ?)').run(version, appliedAt)
  db.close()
}

const mark = async () => {
  const taken = await read(at('app.db'))
  return taken.kind === 'read' ? taken.mark : 'not read'
}

describe('readTakenTables', () => {
  const company = { id: 1, name: 'company' }

  test('answers the tables of the last start', async () => {
    const tables = [{ id: 1, name: 'clients', fields: [company] }]
    tookLast(JSON.stringify({ tables }))
    expect(await read(at('app.db'))).toEqual({ kind: 'read', tables } as never)
  })

  test('leaves out an empty entry, and answers the others', async () => {
    tookLast(
      JSON.stringify({
        tables: [
          null,
          { id: 1, name: 'clients', fields: [null, company] },
          { id: 2, name: 'notes' },
        ],
      })
    )
    const tables = [
      { id: 1, name: 'clients', fields: [company] },
      { id: 2, name: 'notes', fields: [] },
    ]
    expect(await read(at('app.db'))).toEqual({ kind: 'read', tables } as never)
  })

  test('marks what it answers with the last migration, another one at each', async () => {
    tookLast(JSON.stringify({ tables: [] }))
    expect(await mark()).toBeUndefined()
    migrated(1, 1000)
    const first = await mark()
    expect(first).toBeString()
    expect(await mark()).toBe(first)
    migrated(2, 1000)
    expect(await mark()).not.toBe(first)
  })

  test('answers unread for a record that is no schema', async () => {
    tookLast('{ "tables": [')
    expect(await read(at('app.db'))).toEqual({ kind: 'unread' })
  })

  test('answers none for a database no app has started on, and creates none', async () => {
    expect(await read(at('missing.db'))).toEqual({ kind: 'none' })
    expect(existsSync(join(state.dir, 'missing.db'))).toBe(false)
    expect(await read({ dialect: 'sqlite', path: ':memory:' })).toEqual({ kind: 'none' })
    new Database(join(state.dir, 'empty.db')).run('CREATE TABLE notes (id INTEGER)')
    expect(await read(at('empty.db'))).toEqual({ kind: 'none' })
  })

  test('answers unread for a file that is no database', async () => {
    await writeFile(join(state.dir, 'broken.db'), 'not a database at all, only some words')
    expect(await read(at('broken.db'))).toEqual({ kind: 'unread' })
  })
})
