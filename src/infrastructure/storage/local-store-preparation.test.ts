/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect, Exit } from 'effect'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  fileStorageMetadataTable,
  replaceHoldsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { catalogRowValues } from './bytea-adapter'
import { prepareLocalStoreIdentity } from './local-store-preparation'
import { oweByteDeletes, owedEntriesAmong } from './owed-ledger'
import { localStoreIdentity } from './store-identity'
import { readLocalMark } from './store-mark'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * A local store is prepared with the mark its folder keeps: read when there,
 * written when not, as the catalog decides; and what was owed under the
 * folder's path is carried to the mark. Pinned against a real catalog.
 */

let tempDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-local-store-preparation-'))
  const dbPath = join(tempDir, 'catalog.db')
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
})

afterAll(() => {
  const client = (getDb() as unknown as { readonly $client?: { readonly close?: () => unknown } })
    .$client
  client?.close?.()
  if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
  else process.env['DATABASE_URL'] = priorDatabaseUrl
  resetDbCache()
  rmSync(tempDir, { recursive: true, force: true })
})

const folder = (name: string): string => {
  const path = join(tempDir, name)
  mkdirSync(path, { recursive: true })
  return path
}

const recordFile = (key: string, store: string) =>
  getDb()
    .insert(fileStorageMetadataTable())
    .values({
      ...catalogRowValues({
        key,
        mimeType: 'application/pdf',
        size: 5,
        storageProvider: 'local',
        bucket: 'leases',
      }),
      store,
    })

const prepare = (dir: string) => Effect.runPromise(prepareLocalStoreIdentity(dir, getDb()))

describe('preparing a local store', () => {
  test('a new folder becomes a new store, and keeps that store on every start', async () => {
    const dir = folder('new')
    const identity = await prepare(dir)
    expect(identity).toMatch(/^local:[0-9a-f-]{36}$/)
    expect(await prepare(dir)).toBe(identity)
  })

  test('a folder copied without its mark is the store whose files it holds', async () => {
    const mark = recordedStoreIdentity('local:2b1a0f9e-8d7c-4b6a-9e5d-4c3b2a1f0e9d')
    await recordFile('leases/lease-7c.pdf', mark)
    const dir = folder('copied')
    mkdirSync(join(dir, 'leases'))
    writeFileSync(join(dir, 'leases', 'lease-7c.pdf'), 'lease')
    expect(await prepare(dir)).toBe(mark)
    expect(readLocalMark(dir)).toEqual({ kind: 'mark', identity: mark })
  })

  test('a folder holding files of two stores refuses to start, naming both, and gets no mark', async () => {
    const first = 'local:3c2b1a0f-9e8d-4c7b-8a6f-5e4d3c2b1a0f'
    const second = 'local:4d3c2b1a-0f9e-4d8c-9b7a-6f5e4d3c2b1a'
    await recordFile('leases/lease-8d.pdf', first)
    await recordFile('leases/lease-9e.pdf', second)
    const dir = folder('mixed')
    mkdirSync(join(dir, 'leases'))
    writeFileSync(join(dir, 'leases', 'lease-8d.pdf'), 'lease')
    writeFileSync(join(dir, 'leases', 'lease-9e.pdf'), 'lease')
    const refused = await Effect.runPromiseExit(prepareLocalStoreIdentity(dir, getDb()))
    expect(Exit.isFailure(refused)).toBe(true)
    const text = JSON.stringify(refused)
    expect(text).toContain(first)
    expect(text).toContain(second)
    expect(readLocalMark(dir)).toEqual({ kind: 'absent' })
  })

  test('a mark that is not a store id refuses to start', async () => {
    const dir = folder('damaged')
    writeFileSync(join(dir, '.sovrium-store'), 'uploads of the agency\n')
    const refused = await Effect.runPromiseExit(prepareLocalStoreIdentity(dir, getDb()))
    expect(Exit.isFailure(refused)).toBe(true)
  })

  test('deletes and holds recorded under the folder’s path are carried to its mark', async () => {
    const dir = folder('legacy')
    const path = localStoreIdentity(dir)
    await oweByteDeletes(getDb(), path, ['leases/old-lease.pdf'], { organizationId: null })
    await getDb()
      .insert(replaceHoldsTable())
      .values({ token: crypto.randomUUID(), key: 'leases/held.pdf', store: path, sent: true })
    const identity = await prepare(dir)
    const owed = await owedEntriesAmong(getDb(), ['leases/old-lease.pdf'])
    expect(owed.map((entry) => entry.store)).toEqual([identity])
    const holds = replaceHoldsTable()
    const held = await getDb()
      .select({ store: holds.store })
      .from(holds)
      .where(eq(holds.key, 'leases/held.pdf'))
    expect(held.map((row) => row.store)).toEqual([identity])
  })

  test('a delete owed under both the path and the mark is owed once, on the mark', async () => {
    const dir = folder('twice')
    const identity = await prepare(dir)
    const path = localStoreIdentity(dir)
    await oweByteDeletes(getDb(), identity, ['leases/twice.pdf'], { organizationId: null })
    await oweByteDeletes(getDb(), path, ['leases/twice.pdf'], { organizationId: null })
    await prepare(dir)
    const owed = await owedEntriesAmong(getDb(), ['leases/twice.pdf'])
    expect(owed.map((entry) => entry.store)).toEqual([identity])
  })
})

describe('preparing a local store before the database is migrated', () => {
  test('a database with no catalog yet records nothing: the folder becomes a new store', async () => {
    // GIVEN: a server's first start, its storage prepared before its schema exists
    const sqlite = new Database(':memory:')
    const unmigrated = drizzle({ client: sqlite }) as unknown as PortableDb
    const dir = folder('first-start')
    try {
      // WHEN: the folder is prepared against the empty database
      const identity = await Effect.runPromise(prepareLocalStoreIdentity(dir, unmigrated))
      // THEN: it is a new store, whose mark is written
      expect(identity).toMatch(/^local:[0-9a-f-]{36}$/)
      expect(readLocalMark(dir)).toEqual({ kind: 'mark', identity })
    } finally {
      sqlite.close()
    }
  })

  test('a ledger that does not name whose file it was yet waits for the migration', async () => {
    // GIVEN: a database one release behind, owing a delete under the folder's path
    const sqlite = new Database(':memory:')
    sqlite.run(
      'CREATE TABLE system_owed_object_deletes (store TEXT NOT NULL, key TEXT NOT NULL, token TEXT NOT NULL, created_at INTEGER NOT NULL, not_before INTEGER, PRIMARY KEY (store, key))'
    )
    const dir = folder('one-release-behind')
    const path = localStoreIdentity(dir)
    sqlite.run(
      "INSERT INTO system_owed_object_deletes VALUES (?, 'leases/old.pdf', 't', 1, NULL)",
      [path]
    )
    try {
      // WHEN: the folder is prepared before that database is migrated
      const behind = drizzle({ client: sqlite }) as unknown as PortableDb
      const identity = await Effect.runPromise(prepareLocalStoreIdentity(dir, behind))
      // THEN: the folder is prepared, and the entry stays for the next preparation
      expect(readLocalMark(dir)).toEqual({ kind: 'mark', identity })
      expect(sqlite.query('SELECT store FROM system_owed_object_deletes').all()).toEqual([
        { store: path },
      ])
    } finally {
      sqlite.close()
    }
  })

  test('any other failure of the database refuses to start, and writes no mark', async () => {
    // GIVEN: a database that cannot be read at all
    const sqlite = new Database(':memory:')
    const unreadable = drizzle({ client: sqlite }) as unknown as PortableDb
    sqlite.close()
    const dir = folder('database-down')
    // WHEN: the folder is prepared
    const refused = await Effect.runPromiseExit(prepareLocalStoreIdentity(dir, unreadable))
    // THEN: the start is refused, rather than the folder taken for a new store
    expect(Exit.isFailure(refused)).toBe(true)
    expect(JSON.stringify(refused)).toContain('StorageError')
    expect(readLocalMark(dir)).toEqual({ kind: 'absent' })
  })

  test('a database that cannot be reached decides nothing: no mark, and the preparation is to be run again', async () => {
    // GIVEN: a database whose connection is refused
    const refusedConnection = Object.assign(new Error('Failed to connect'), {
      code: 'ERR_POSTGRES_CONNECTION_REFUSED',
    })
    const unreachable = {
      selectDistinct: () => ({ from: () => ({ where: () => Promise.reject(refusedConnection) }) }),
    } as unknown as PortableDb
    const dir = folder('database-unreachable')
    // WHEN: the folder is prepared
    const deferred = await Effect.runPromiseExit(prepareLocalStoreIdentity(dir, unreachable))
    // THEN: it fails as an unreachable catalog, and the folder keeps no mark
    expect(Exit.isFailure(deferred)).toBe(true)
    expect(JSON.stringify(deferred)).toContain('StoreCatalogUnreachable')
    expect(readLocalMark(dir)).toEqual({ kind: 'absent' })
  })
})
