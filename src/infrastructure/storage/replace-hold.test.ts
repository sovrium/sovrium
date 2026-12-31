/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { Effect, Exit } from 'effect'
import {
  isStorageKeyTaken,
  isStorageObjectNotFound,
  type StorageError,
} from '@/application/ports/services/storage-service'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  authOrganizationsTable,
  fileStorageMetadataTable,
  replaceHoldsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { CLAIM_STALE_AFTER_MS } from './catalog-claim'
import { insertFileMetadataOnly } from './catalog-guards'
import { createOnlyOutsideCatalog } from './create-only-write'
import { localDeleteIfPresent, localUpload } from './local-adapter'
import { localUploadCreateOnly } from './local-create-only'
import { removeCatalogRowOwingBytes, retryOwedDeletes } from './owed-deletes'
import { owedKeysAmong, owedKeysOf } from './owed-ledger'
import {
  recordHoldSend,
  releaseHold,
  releaseStaleHolds,
  releaseStaleHoldsIn,
  takeHold,
} from './replace-hold'
import { replaceOutsideCatalog } from './replacing-write'
import { attemptStorage } from './storage-attempt'

/**
 * The hold a replace takes on a stored file's key (`replace-hold.ts`): what a
 * claim answers while it lives, what its release owes, and how a stale one
 * left by a dead writer is released. Pinned against a real catalog (SQLite)
 * and a real storage directory.
 */

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

let tempDir = ''
let storeDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-replace-hold-'))
  storeDir = join(tempDir, 'store')
  const dbPath = join(tempDir, 'catalog.db')
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  const organizations = ['org-s']
  await getDb()
    .insert(authOrganizationsTable())
    .values(organizations.map((id) => ({ id, name: id, slug: id })))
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
  identity: recordedStoreIdentity('local:replace-hold-test'),
}

/** Bytes at `key` as a writer that died left them. */
const leaveBytes = (key: string, text: string): void => {
  const path = join(storeDir, key)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/** A hold at `key` taken `ageMs` ago, as a replace that died left it. */
const leaveHold = async (
  key: string,
  ageMs: number,
  sent: boolean,
  organizationId: string | null = null
): Promise<void> => {
  await getDb()
    .insert(replaceHoldsTable())
    .values({
      token: crypto.randomUUID(),
      key,
      store: store.identity,
      bucket: 'handovers',
      sent,
      organizationId,
      createdAt: new Date(Date.now() - ageMs),
    })
}

const create = (key: string, bucket: string) =>
  Effect.runPromiseExit(
    createOnlyOutsideCatalog({
      client: getDb(),
      catalog: { key, mimeType: 'text/plain', size: 3, storageProvider: 'local', bucket },
      store,
      writeBytes: (recordSend) => () =>
        localUploadCreateOnly(storeDir, key, encode('new'), recordSend),
    })
  )

const failedWith = (
  exit: Exit.Exit<void, StorageError>,
  is: (error: StorageError) => boolean
): boolean =>
  Exit.isFailure(exit) &&
  exit.cause.reasons.some((reason) => reason._tag === 'Fail' && is(reason.error))

describe('a live hold', () => {
  test('refuses a create of its key in its own bucket as taken, and in another as not found', async () => {
    const key = 'hold/live.txt'
    const hold = await takeHold(getDb(), {
      key,
      store: store.identity,
      organizationId: null,
      bucket: 'handovers',
    })
    expect(failedWith(await create(key, 'handovers'), isStorageKeyTaken)).toBe(true)
    expect(failedWith(await create(key, 'contracts'), isStorageObjectNotFound)).toBe(true)
    expect(existsSync(join(storeDir, key))).toBe(false)
    await Effect.runPromise(releaseHold(getDb(), hold, false))
    expect(Exit.isSuccess(await create(key, 'contracts'))).toBe(true)
  })

  test('never delays a delete of its file', async () => {
    const key = 'hold/delete.txt'
    await Effect.runPromise(
      replaceOutsideCatalog({
        client: getDb(),
        catalog: { key, mimeType: 'text/plain', size: 3, storageProvider: 'local', bucket: 'b' },
        store,
        writeBytes: () => localUpload(storeDir, key, encode('old')),
      })
    )
    await takeHold(getDb(), { key, store: store.identity, organizationId: null, bucket: 'b' })
    const removed = await Effect.runPromise(removeCatalogRowOwingBytes(getDb(), store, key, 'b'))
    expect(removed?.token).toBeDefined()
  })

  test('released with its bytes sent and no row at the key owes the key', async () => {
    const key = 'hold/released-sent.txt'
    const hold = await takeHold(getDb(), {
      key,
      store: store.identity,
      organizationId: null,
      bucket: 'b',
    })
    expect(await recordHoldSend(getDb(), hold)).toBe(true)
    await Effect.runPromise(releaseHold(getDb(), hold, true))
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
  })
})

describe('a stale hold', () => {
  test('is ignored by a create, which releases it and owes its sent bytes first', async () => {
    const key = 'hold/stale-sent.txt'
    leaveBytes(key, 'dead writer')
    await leaveHold(key, CLAIM_STALE_AFTER_MS + 60_000, true)
    const exit = await create(key, 'contracts')
    // The dead writer's bytes are owed, so the create's conditional write finds the key taken.
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
    expect(Exit.isSuccess(exit)).toBe(false)
  })

  test('that sent nothing is released owing nothing', async () => {
    const key = 'hold/stale-unsent.txt'
    await leaveHold(key, CLAIM_STALE_AFTER_MS + 60_000, false)
    expect(Exit.isSuccess(await create(key, 'contracts'))).toBe(true)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })

  test('is released by the owed-delete sweep, which then deletes the bytes it sent', async () => {
    const key = 'hold/swept.txt'
    leaveBytes(key, 'dead writer')
    await leaveHold(key, CLAIM_STALE_AFTER_MS + 60_000, true)
    await leaveHold('hold/fresh.txt', 0, true)
    const released = await Effect.runPromise(releaseStaleHolds(getDb(), Date.now()))
    expect(released).toBeGreaterThanOrEqual(1)
    await Effect.runPromise(
      retryOwedDeletes(getDb(), store.identity, (owedKey) =>
        attemptStorage(() => localDeleteIfPresent(storeDir, owedKey))
      )
    )
    expect(existsSync(join(storeDir, key))).toBe(false)
    expect(await owedKeysAmong(getDb(), [key, 'hold/fresh.txt'])).toEqual([])
  })

  test('left on a file of an organisation owes it for that organisation, with no earlier mark', async () => {
    await leaveHold('hold/of-org.txt', CLAIM_STALE_AFTER_MS + 60_000, true, 'org-h')
    await Effect.runPromise(releaseStaleHolds(getDb(), Date.now()))
    expect((await owedKeysOf(getDb(), 'org-h')).map(({ key }) => key)).toEqual(['hold/of-org.txt'])
  })

  test('is released alone for its own organisation, leaving the others to the sweep', async () => {
    const [hers, other] = ['hold/hers.txt', 'hold/other.txt']
    await leaveHold(hers, CLAIM_STALE_AFTER_MS + 60_000, true, 'org-i')
    await leaveHold(other, CLAIM_STALE_AFTER_MS + 60_000, true, 'org-j')
    expect(await releaseStaleHoldsIn(getDb(), Date.now(), { organizationId: 'org-i' })).toBe(1)
    expect(await owedKeysAmong(getDb(), [hers, other])).toEqual([hers])
  })
})

/** A replace of `key` made for `organizationId`, whose bytes are sent and then fail. */
const failingReplace = (key: string, organizationId: string | undefined) =>
  Effect.runPromiseExit(
    replaceOutsideCatalog({
      client: getDb(),
      catalog: {
        key,
        mimeType: 'text/plain',
        size: 3,
        storageProvider: 'local',
        bucket: 'b',
        organizationId,
      },
      store,
      writeBytes: async () => {
        // The row goes while the bytes are on their way.
        await getDb()
          .delete(fileStorageMetadataTable())
          .where(eq(fileStorageMetadataTable().key, key))
        throw new Error('the store stopped answering')
      },
    })
  )

describe('a replace of a file of an organisation', () => {
  test("owes the bytes for the file's organisation, also when the write names none", async () => {
    const key = 'hold/replaced-by-staff.txt'
    await insertFileMetadataOnly(getDb(), {
      key,
      mimeType: 'text/plain',
      size: 3,
      storageProvider: 'local',
      bucket: 'b',
      store: store.identity,
      organizationId: 'org-s',
    })
    expect(Exit.isFailure(await failingReplace(key, undefined))).toBe(true)
    expect((await owedKeysOf(getDb(), 'org-s')).map((entry) => entry.key)).toEqual([key])
  })
})
