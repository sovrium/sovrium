/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { Cause, Effect, Exit } from 'effect'
import { StorageFileBusy } from '@/application/ports/services/storage-service'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { localDeleteIfPresent, localStageWrite, localUpload } from './local-adapter'
import { makeLocalStorage } from './local-storage'
import { deleteBytesUnlessHeld, type GuardedByteDelete } from './owed-delete-guard'
import { retryOwedDeletes } from './owed-deletes'
import { oweByteDeletes, owedEntriesAmong } from './owed-ledger'
import { replaceOutsideCatalog } from './replacing-write'
import type { OwingStore } from './store-identity'

/**
 * A store is the files it holds, not the path it is reached at: a folder
 * moved with its files is the same store, and no sweep deletes a live file
 * because a store was given a second name. And the owed-delete guard that
 * removes another store's leftover copy never races a replace of that key
 * into losing the file. Pinned against a real catalog (SQLite) and real
 * storage folders.
 */

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

let tempDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-moved-store-'))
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

/** A replacing write of `text` at `key` onto `store`, as the local provider wires it. */
const replaceOn = (
  store: OwingStore,
  dir: string,
  key: string,
  write: { readonly text: string; readonly bytes?: () => Promise<unknown> }
): Effect.Effect<void, unknown> => {
  const { text } = write
  return replaceOutsideCatalog({
    client: getDb(),
    catalog: {
      key,
      mimeType: 'text/plain',
      size: text.length,
      storageProvider: 'local',
      bucket: 'leases',
      store: store.identity,
    },
    store,
    writeBytes: write.bytes ?? (() => localUpload(dir, key, encode(text))),
    stageBytes: () => localStageWrite(dir, key, encode(text)),
  })
}

describe('a local folder moved with its files', () => {
  test('a replace that fails after sending into the moved folder never makes the next sweep delete the live file', async () => {
    // GIVEN: a property manager's lease, uploaded to the folder the server
    // was first configured with
    const firstDir = join(tempDir, 'uploads-first-disk')
    mkdirSync(firstDir, { recursive: true })
    const first = await Effect.runPromise(makeLocalStorage(firstDir, getDb()))
    const key = 'leases/2026-11-lease-apartment-4b.txt'
    await Effect.runPromise(first.upload(key, encode('lease, signed copy'), 'text/plain', 'leases'))
    const before = await recordedStoreOf(key)

    // AND: the operator moves the folder, files included, to a new disk and
    // restarts the server on the new path
    const movedDir = join(tempDir, 'uploads-new-disk')
    renameSync(firstDir, movedDir)
    const moved = await Effect.runPromise(makeLocalStorage(movedDir, getDb()))
    const witnessKey = 'leases/2026-11-inventory-apartment-4b.txt'
    await Effect.runPromise(moved.upload(witnessKey, encode('inventory'), 'text/plain', 'leases'))
    const after = (await recordedStoreOf(witnessKey)) ?? ''
    const configured: OwingStore = {
      caseInsensitive: false,
      provider: 'local',
      identity: recordedStoreIdentity(after),
    }

    // WHEN: a replace of the lease lands its bytes, then fails before its
    // row step (the disk filled up)
    const replaced = await Effect.runPromiseExit(
      replaceOn(configured, movedDir, key, {
        text: 'lease, amended',
        bytes: async () => {
          await localUpload(movedDir, key, encode('lease, amended'))
          throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
        },
      })
    )
    expect(Exit.isFailure(replaced)).toBe(true)

    // AND: the owed-delete sweep of the configured store runs
    await Effect.runPromise(
      retryOwedDeletes(
        getDb(),
        configured.identity,
        (owed) => moved.deleteUncataloguedBytes(owed),
        () => {}
      )
    )

    // THEN: the lease's file is still in the folder, nothing is owed on it,
    // and the folder kept the identity its files were recorded under
    expect(existsSync(join(movedDir, key))).toBe(true)
    expect(await debtsOf(key)).toEqual([])
    expect(after).toBe(before ?? '')
  })
})

describe('the guard removing another store’s leftover copy, and a replace of that key', () => {
  // Two different marks: the configured store A, and B where the file lives now.
  const storeA: OwingStore = {
    caseInsensitive: false,
    provider: 'local',
    identity: recordedStoreIdentity('local:3f1e2d4c-5b6a-4987-8a7b-6c5d4e3f2a1b'),
  }
  const storeB: OwingStore = {
    caseInsensitive: false,
    provider: 'local',
    identity: recordedStoreIdentity('local:7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d'),
  }

  /** A file on B, a leftover copy of it on A, and its delete owed on A. */
  const fileOnBWithLeftoverOnA = async (key: string) => {
    const dirA = join(tempDir, `store-a-${crypto.randomUUID()}`)
    const dirB = join(tempDir, `store-b-${crypto.randomUUID()}`)
    mkdirSync(dirA, { recursive: true })
    mkdirSync(dirB, { recursive: true })
    await Effect.runPromise(replaceOn(storeB, dirB, key, { text: 'lease, second version' }))
    await localUpload(dirA, key, encode('lease, first version'))
    await oweByteDeletes(getDb(), storeA.identity, [key], { organizationId: null })
    expect(await recordedStoreOf(key)).toBe(storeB.identity)
    return { dirA, dirB }
  }

  test('a replace that runs entirely inside the guard’s byte delete is refused before it sends, and the file on its store is intact', async () => {
    // GIVEN: the lease lives on B; A, configured again, keeps a leftover
    // copy whose delete is owed
    const key = 'leases/2026-11-lease-shop-12.txt'
    const { dirA, dirB } = await fileOnBWithLeftoverOnA(key)

    // WHEN: the sweep's guard deletes A's leftover copy, and a replace of
    // the lease onto A runs from start to finish between the guard's last
    // look and its byte delete
    let replaced: Exit.Exit<void, unknown> | undefined
    const outcome = await Effect.runPromise(
      deleteBytesUnlessHeld(getDb(), storeA, key, async () => {
        replaced = await Effect.runPromiseExit(
          replaceOn(storeA, dirA, key, { text: 'lease, third version' })
        )
        return localDeleteIfPresent(dirA, key)
      })
    )

    // THEN: the replace was refused before sending anything, the row still
    // records B, B still holds its bytes, and A's leftover copy is gone
    expect(replaced !== undefined && Exit.isFailure(replaced)).toBe(true)
    const refusal =
      replaced !== undefined && Exit.isFailure(replaced) ? Cause.squash(replaced.cause) : undefined
    expect((refusal as { readonly cause?: unknown } | undefined)?.cause).toBeInstanceOf(
      StorageFileBusy
    )
    expect(outcome).toBe('deleted')
    expect(await recordedStoreOf(key)).toBe(storeB.identity)
    expect(readFileSync(join(dirB, key), 'utf8')).toBe('lease, second version')
    expect(existsSync(join(dirA, key))).toBe(false)
  })

  test('a guard that runs entirely inside a replace’s byte write backs off, and the replace’s bytes stay', async () => {
    // GIVEN: the lease lives on B; A keeps a leftover copy whose delete is owed
    const key = 'leases/2026-11-lease-warehouse-3.txt'
    const { dirA } = await fileOnBWithLeftoverOnA(key)

    // WHEN: a replace of the lease onto A is sending its bytes, and the
    // sweep's guard runs from start to finish just before they land
    let guarded: GuardedByteDelete | undefined
    await Effect.runPromise(
      replaceOn(storeA, dirA, key, {
        text: 'lease, third version',
        bytes: async () => {
          guarded = await Effect.runPromise(
            deleteBytesUnlessHeld(getDb(), storeA, key, () => localDeleteIfPresent(dirA, key))
          )
          return localUpload(dirA, key, encode('lease, third version'))
        },
      })
    )

    // THEN: the guard backed off, the replace's bytes are on A, the row
    // records A, and B's old copy is owed a delete
    expect(guarded).toBe('busy')
    expect(readFileSync(join(dirA, key), 'utf8')).toBe('lease, third version')
    expect(await recordedStoreOf(key)).toBe(storeA.identity)
    expect(await debtsOf(key)).toContain(storeB.identity)
  })
})
