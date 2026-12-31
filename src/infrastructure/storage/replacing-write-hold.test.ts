/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import {
  isStorageFileRemovedDuringReplace,
  type StorageError,
} from '@/application/ports/services/storage-service'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { readFileMetadata } from './bytea-adapter'
import { CLAIM_STALE_AFTER_MS } from './catalog-claim'
import { createOnlyOutsideCatalog } from './create-only-write'
import { localDeleteIfPresent, localUpload } from './local-adapter'
import { localUploadCreateOnly } from './local-create-only'
import { deleteBytesUnlessHeld } from './owed-delete-guard'
import { deleteOwedBytes, removeCatalogRowOwingBytes, retryOwedDeletes } from './owed-deletes'
import { owedKeysAmong } from './owed-ledger'
import { releaseStaleHolds } from './replace-hold'
import { replaceOutsideCatalog } from './replacing-write'
import { attemptStorage } from './storage-attempt'

/**
 * A replace onto a stored file holds its key while its bytes are on their way.
 *
 * Keys are one keyspace across buckets. A replace that found the stored row at
 * its check, while a delete (or an erasure) removes that row and another writer
 * creates the same key, must never land its bytes over the newcomer's file, and
 * must never leave a row describing other bytes than the ones at the key. The
 * delete and the create run INSIDE the replace's injected byte write, before
 * and after its bytes land. Pinned against a real catalog (SQLite) and a real
 * storage directory. The replace holds its key until it answers
 * (`replace-hold.ts`), so the create is refused while the hold lives.
 */

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

let tempDir = ''
let storeDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-replacing-hold-'))
  storeDir = join(tempDir, 'store')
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

const store = {
  caseInsensitive: false,
  provider: 'local',
  identity: recordedStoreIdentity('local:replacing-hold-test'),
}

const catalogOf = (key: string, text: string, bucket: string, uploadedById?: string) => ({
  key,
  mimeType: 'text/plain',
  size: text.length,
  storageProvider: 'local',
  bucket,
  uploadedById,
})

/** Store `key` in `bucket` as a settled file, as an earlier upload left it. */
const storeSettled = (key: string, bucket: string, uploadedById?: string) =>
  Effect.runPromise(
    replaceOutsideCatalog({
      client: getDb(),
      catalog: catalogOf(key, 'original copy', bucket, uploadedById),
      store,
      writeBytes: () => localUpload(storeDir, key, encode('original copy')),
    })
  )

/** A whole delete of `key`: its row goes owing the bytes, then its guarded byte delete runs. */
const deleteFile = async (key: string, bucket: string): Promise<void> => {
  const removed = await Effect.runPromise(removeCatalogRowOwingBytes(getDb(), store, key, bucket))
  await Effect.runPromise(
    deleteOwedBytes(
      getDb(),
      key,
      removed?.token ?? '',
      deleteBytesUnlessHeld(getDb(), store, key, () => localDeleteIfPresent(storeDir, key))
    )
  )
}

/** Another writer's create-only upload of `text` at `key` in `bucket`: its outcome, never thrown. */
const createElsewhere = (key: string, text: string, bucket: string) =>
  Effect.runPromiseExit(
    createOnlyOutsideCatalog({
      client: getDb(),
      catalog: catalogOf(key, text, bucket),
      store,
      writeBytes: (recordSend) => () =>
        localUploadCreateOnly(storeDir, key, encode(text), recordSend),
    })
  )

/** A replace of `key` whose byte write runs `before` and `after` around storing its bytes. */
const replaceAround = (
  key: string,
  text: string,
  bucket: string,
  around: {
    readonly before?: () => Promise<unknown>
    readonly after?: () => Promise<unknown>
    readonly uploadedById?: string
  }
) =>
  Effect.runPromiseExit(
    replaceOutsideCatalog({
      client: getDb(),
      catalog: catalogOf(key, text, bucket, around.uploadedById),
      store,
      writeBytes: async () => {
        await around.before?.()
        await localUpload(storeDir, key, encode(text))
        await around.after?.()
      },
    })
  )

/** The next retry of this store's owed deletes. */
const retryDeletes = () =>
  Effect.runPromise(
    retryOwedDeletes(getDb(), store.identity, (owedKey) =>
      attemptStorage(() => localDeleteIfPresent(storeDir, owedKey))
    )
  )

/** What is at rest at `key`: its row (claims read as none) and its bytes. */
const atRest = async (key: string) => ({
  row: await readFileMetadata(getDb(), key),
  bytes: existsSync(join(storeDir, key)) ? readFileSync(join(storeDir, key), 'utf8') : undefined,
})

/** Whether an exit is the removed-while-replaced conflict. */
const isRemovedConflict = (exit: Exit.Exit<void, StorageError>): boolean =>
  Exit.isFailure(exit) &&
  exit.cause.reasons.some(
    (reason) => reason._tag === 'Fail' && isStorageFileRemovedDuringReplace(reason.error)
  )

/**
 * The invariant every ordering ends with. A newcomer whose create succeeded
 * keeps its file: the bytes at the key are its own and its row describes them,
 * and the replace is answered with a refusal. A replace that succeeded means
 * the newcomer is the one refused. Either way the row, when there is one, describes the bytes at the key.
 */
const expectNewcomerKept = async (
  key: string,
  replace: Exit.Exit<void, StorageError>,
  create: Exit.Exit<void, StorageError>,
  newcomer: string
): Promise<void> => {
  const { row, bytes } = await atRest(key)
  if (Exit.isSuccess(create)) {
    expect(bytes).toBe(newcomer)
    expect(row?.size).toBe(newcomer.length)
    expect(Exit.isSuccess(replace)).toBe(false)
  }
  if (Exit.isSuccess(replace)) expect(Exit.isSuccess(create)).toBe(false)
  if (row !== undefined) expect(bytes?.length).toBe(row.size)
}

describe('a replace racing a delete and a create of its key in another bucket', () => {
  test("the newcomer's bytes, created before the replace's land, are never overwritten", async () => {
    const key = 'handover/shared-key-before.txt'
    await storeSettled(key, 'handovers')
    const outcome = { create: Exit.void as Exit.Exit<void, StorageError> }
    const replace = await replaceAround(key, 'replacing copy', 'handovers', {
      before: async () => {
        await deleteFile(key, 'handovers')
        outcome.create = await createElsewhere(key, 'newcomer copy', 'contracts')
      },
    })
    // A delete took the row the replace checked: the replace is refused as a conflict.
    expect(isRemovedConflict(replace)).toBe(true)
    await expectNewcomerKept(key, replace, outcome.create, 'newcomer copy')
  })

  test('a newcomer created after the replace’s bytes landed keeps its own bytes (control)', async () => {
    const key = 'handover/shared-key-after.txt'
    await storeSettled(key, 'handovers')
    const outcome = { create: Exit.void as Exit.Exit<void, StorageError> }
    const replace = await replaceAround(key, 'replacing copy', 'handovers', {
      after: async () => {
        await deleteFile(key, 'handovers')
        outcome.create = await createElsewhere(key, 'newcomer copy', 'contracts')
      },
    })
    expect(isRemovedConflict(replace)).toBe(true)
    await expectNewcomerKept(key, replace, outcome.create, 'newcomer copy')
    // Whoever holds the key, nothing of the refused replace stays at rest after the sweep.
    await retryDeletes()
    expect((await atRest(key)).bytes).not.toBe('replacing copy')
  })
})

describe('a replace racing a delete and a create of its key in the same bucket', () => {
  test('the row and the bytes at the key describe one write, and one of the two writers is refused', async () => {
    const key = 'handover/same-bucket-before.txt'
    await storeSettled(key, 'handovers')
    const outcome = { create: Exit.void as Exit.Exit<void, StorageError> }
    const replace = await replaceAround(key, 'replacing copy', 'handovers', {
      before: async () => {
        await deleteFile(key, 'handovers')
        outcome.create = await createElsewhere(key, 'newcomer copy', 'handovers')
      },
    })
    await expectNewcomerKept(key, replace, outcome.create, 'newcomer copy')
  })

  test('a newcomer created after the replace’s bytes landed is never answered over by the replace', async () => {
    const key = 'handover/same-bucket-after.txt'
    await storeSettled(key, 'handovers')
    const outcome = { create: Exit.void as Exit.Exit<void, StorageError> }
    const replace = await replaceAround(key, 'replacing copy', 'handovers', {
      after: async () => {
        await deleteFile(key, 'handovers')
        outcome.create = await createElsewhere(key, 'newcomer copy', 'handovers')
      },
    })
    await expectNewcomerKept(key, replace, outcome.create, 'newcomer copy')
  })
})

describe('an erased person replacing her own file while she is erased and the key is taken', () => {
  test('nothing of her copy stays at rest once the sweep has run', async () => {
    const key = 'handover/erased-and-taken.txt'
    await storeSettled(key, 'handovers')
    // An uploader with no user row left: the person being erased.
    const replace = await replaceAround(key, 'her own copy', 'handovers', {
      before: async () => {
        await deleteFile(key, 'handovers')
        await createElsewhere(key, 'newcomer copy', 'contracts')
      },
      uploadedById: 'erased-person',
    })
    expect(Exit.isSuccess(replace)).toBe(false)
    await retryDeletes()
    expect((await atRest(key)).bytes).not.toBe('her own copy')
  })

  test('her bytes are owed even when her hold went stale while they were on their way', async () => {
    const key = 'handover/erased-stale-hold.txt'
    await storeSettled(key, 'handovers')
    const replace = await replaceAround(key, 'her own copy', 'handovers', {
      before: async () => {
        // The hold outlived its bound: a pass releases it while the row still
        // holds the key, so that release owes nothing.
        await Effect.runPromise(releaseStaleHolds(getDb(), Date.now() + CLAIM_STALE_AFTER_MS + 1))
        await deleteFile(key, 'handovers')
      },
      uploadedById: 'erased-person',
    })
    expect(isRemovedConflict(replace)).toBe(true)
    await retryDeletes()
    expect((await atRest(key)).bytes).toBeUndefined()
  })
})

describe('the hold ends with the replace', () => {
  test('once a replace has answered, a create of its key in another bucket succeeds (control)', async () => {
    const key = 'handover/released.txt'
    await storeSettled(key, 'handovers')
    const replace = await replaceAround(key, 'second copy', 'handovers', {})
    expect(Exit.isSuccess(replace)).toBe(true)
    await deleteFile(key, 'handovers')
    const create = await createElsewhere(key, 'newcomer copy', 'contracts')
    expect(Exit.isSuccess(create)).toBe(true)
    expect(await atRest(key)).toMatchObject({
      bytes: 'newcomer copy',
      row: { bucket: 'contracts' },
    })
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })

  test('once a replace was refused as a conflict, a later create of its key succeeds (control)', async () => {
    const key = 'handover/released-after-refusal.txt'
    await storeSettled(key, 'handovers')
    const replace = await replaceAround(key, 'replacing copy', 'handovers', {
      after: async () => deleteFile(key, 'handovers'),
    })
    expect(isRemovedConflict(replace)).toBe(true)
    await retryDeletes()
    const create = await createElsewhere(key, 'newcomer copy', 'contracts')
    expect(Exit.isSuccess(create)).toBe(true)
    expect((await atRest(key)).bytes).toBe('newcomer copy')
  })
})
