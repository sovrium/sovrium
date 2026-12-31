/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { catalogRowValues } from './bytea-adapter'
import { localDeleteIfPresent, localStageWrite, localUpload } from './local-adapter'
import { deleteBytesUnlessHeld, rowAt } from './owed-delete-guard'
import { removeCatalogRowOwingBytes, retryOwedDeletes } from './owed-deletes'
import { owedEntriesAmong } from './owed-ledger'
import { releaseHold, takeHold } from './replace-hold'
import { replaceOutsideCatalog } from './replacing-write'

/**
 * A stored file records the store it was written to: a delete after
 * a change of store is owed where its bytes are, and a replace onto a row of
 * another store owes the bytes it leaves there. Pinned against a real catalog
 * (SQLite) and two real storage directories.
 */

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

let tempDir = ''
let priorDatabaseUrl: string | undefined
let here = { caseInsensitive: false, provider: 'local', identity: recordedStoreIdentity('') }
let away = { caseInsensitive: false, provider: 'local', identity: recordedStoreIdentity('') }
let hereDir = ''
let awayDir = ''

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-recorded-store-'))
  hereDir = join(tempDir, 'here')
  awayDir = join(tempDir, 'away')
  // Two folders' marks: two stores certainly different (a path could be one
  // store under a second name, and is never read as another store).
  here = { ...here, identity: recordedStoreIdentity(`local:${crypto.randomUUID()}`) }
  away = { ...away, identity: recordedStoreIdentity(`local:${crypto.randomUUID()}`) }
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

/** The replacing write of `text` at `key` on `store` (under `dir`), as the local provider wires it. */
const replaceOn = (
  store: typeof here,
  dir: string,
  key: string,
  text: string
): Effect.Effect<void, unknown> =>
  replaceOutsideCatalog({
    client: getDb(),
    catalog: {
      key,
      mimeType: 'text/plain',
      size: text.length,
      storageProvider: 'local',
      bucket: 'handovers',
      store: store.identity,
    },
    store,
    writeBytes: () => localUpload(dir, key, encode(text)),
    stageBytes: () => localStageWrite(dir, key, encode(text)),
  })

const recordedStoreOf = async (key: string): Promise<string | null | undefined> => {
  const files = fileStorageMetadataTable()
  const rows = await getDb()
    .select({ store: files.store })
    .from(files)
    .where(eq(files.key, key))
    .limit(1)
  return rows[0]?.store
}

const debtsOf = async (key: string): Promise<readonly string[]> =>
  (await owedEntriesAmong(getDb(), [key])).map((entry) => entry.store)

describe('a stored file records its store', () => {
  test('a new file records the store its bytes were written to, and never a credential', async () => {
    const key = 'handover/new-rota.txt'
    await Effect.runPromise(replaceOn(here, hereDir, key, 'rota'))
    expect(await recordedStoreOf(key)).toBe(here.identity)
    expect(catalogRowValues({ ...rowInput(key), store: 's3:host:9000/b' }).store).toBe(
      's3:host:9000/b'
    )
  })

  test('a delete after a change of store is owed on the store the file was written to', async () => {
    const key = 'handover/moved-rota.txt'
    await Effect.runPromise(replaceOn(away, awayDir, key, 'rota'))
    const removed = await Effect.runPromise(
      removeCatalogRowOwingBytes(getDb(), here, key, 'handovers')
    )
    // Owed on the other store: nothing is deleted here, so no token comes back.
    expect(removed).toEqual({})
    expect(await debtsOf(key)).toEqual([away.identity])
    expect(existsSync(join(awayDir, key))).toBe(true)
    // Once that store is configured again, the debt is carried out there.
    await Effect.runPromise(
      retryOwedDeletes(
        getDb(),
        away.identity,
        (owed) => Effect.promise(() => localDeleteIfPresent(awayDir, owed)),
        () => {}
      )
    )
    expect(existsSync(join(awayDir, key))).toBe(false)
    expect(await debtsOf(key)).toEqual([])
  })
})

describe('a replace onto a file of another store', () => {
  test('owes the bytes it leaves on that store and re-keys the row, in one step', async () => {
    const key = 'handover/replaced-rota.txt'
    await Effect.runPromise(replaceOn(away, awayDir, key, 'first copy'))
    await Effect.runPromise(replaceOn(here, hereDir, key, 'second copy'))
    expect(await recordedStoreOf(key)).toBe(here.identity)
    expect(await debtsOf(key)).toEqual([away.identity])
    // The other store's retry deletes its stale copy: the row's bytes are here now.
    expect(await rowAt(getDb(), key, away.identity)).toBe('elsewhere')
    expect(await rowAt(getDb(), key, here.identity)).toBe('settled')
    await Effect.runPromise(
      retryOwedDeletes(
        getDb(),
        away.identity,
        (owed) => Effect.promise(() => localDeleteIfPresent(awayDir, owed)),
        () => {}
      )
    )
    expect(existsSync(join(awayDir, key))).toBe(false)
    expect(existsSync(join(hereDir, key))).toBe(true)
    expect(await debtsOf(key)).toEqual([])
  })

  test("the other store's guard deletes its stale copy unless a replace is in flight", async () => {
    const key = 'handover/guarded-rota.txt'
    await Effect.runPromise(replaceOn(away, awayDir, key, 'first copy'))
    await Effect.runPromise(replaceOn(here, hereDir, key, 'second copy'))
    const hold = await takeHold(getDb(), {
      key,
      store: away.identity,
      organizationId: null,
      bucket: 'handovers',
    })
    const guarded = () =>
      Effect.runPromise(
        deleteBytesUnlessHeld(getDb(), away, key, () => localDeleteIfPresent(awayDir, key))
      )
    expect(await guarded()).toBe('busy')
    expect(existsSync(join(awayDir, key))).toBe(true)
    await Effect.runPromise(releaseHold(getDb(), hold, false))
    expect(await guarded()).toBe('deleted')
    expect(existsSync(join(awayDir, key))).toBe(false)
    expect(existsSync(join(hereDir, key))).toBe(true)
  })

  test('a replace onto a file of its own store owes nothing', async () => {
    const key = 'handover/same-store-rota.txt'
    await Effect.runPromise(replaceOn(here, hereDir, key, 'first copy'))
    await Effect.runPromise(replaceOn(here, hereDir, key, 'second copy'))
    expect(await recordedStoreOf(key)).toBe(here.identity)
    expect(await debtsOf(key)).toEqual([])
  })

  test('a row that recorded no store is held on every store, as before', async () => {
    const key = 'handover/legacy-rota.txt'
    await getDb()
      .insert(fileStorageMetadataTable())
      .values({ ...catalogRowValues(rowInput(key)), store: null })
    expect(await rowAt(getDb(), key, here.identity)).toBe('settled')
    expect(await rowAt(getDb(), key, away.identity)).toBe('settled')
  })

  test('a row recorded under a name that may be this store is held, not another store’s', async () => {
    const key = 'handover/renamed-rota.txt'
    await getDb()
      .insert(fileStorageMetadataTable())
      .values({ ...catalogRowValues(rowInput(key)), store: `local:${hereDir}` })
    expect(await rowAt(getDb(), key, here.identity)).toBe('settled')
    expect(await rowAt(getDb(), key, 's3:minio.example.com/handovers')).toBe('settled')
  })
})

function rowInput(key: string) {
  return {
    key,
    mimeType: 'text/plain',
    size: 4,
    storageProvider: 'local',
    bucket: 'handovers',
  }
}
