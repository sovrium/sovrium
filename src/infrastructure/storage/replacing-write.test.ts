/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  StorageError,
  isStorageFileRemovedDuringReplace,
  isStorageObjectNotFound,
  storageFileRemovedDuringReplace,
  storageKeyTaken,
  storageObjectNotFound,
} from '@/application/ports/services/storage-service'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  authOrganizationsTable,
  authUsersTable,
  fileStorageMetadataTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { logError } from '@/infrastructure/logging/logger'
import { catalogRowValues, readFileMetadata } from './bytea-adapter'
import {
  CLAIM_STALE_AFTER_MS,
  claimProviderOf,
  isClaimed,
  recordClaimSend,
  sentMarkerOf,
} from './catalog-claim'
import { localDeleteIfPresent, localStageWrite, localUpload } from './local-adapter'
import { releaseStaleClaim } from './owed-claims'
import { deleteBytesUnlessHeld } from './owed-delete-guard'
import { deleteOwedBytes, removeCatalogRowOwingBytes, retryOwedDeletes } from './owed-deletes'
import { owedEntriesAmong, owedKeysAmong, owedKeysOf } from './owed-ledger'
import { replaceOutsideCatalog } from './replacing-write'
import { s3Upload } from './s3-adapter'
import { ABANDONED_UPLOAD_WAIT_MS, S3_DATA_TIMEOUT_MS, s3Deadline } from './s3-call-policy'
import { attemptStorage } from './storage-attempt'

/**
 * A replacing write onto a free key claims it, stores its bytes, then settles
 * the claim. A writer stalled long enough for its claim to go stale, while a
 * newer writer claims, stores and settles the key, must not land its bytes
 * over the newer writer's once it wakes: its settle is refused, and on local
 * disk its bytes never reach the key. Pinned against a real catalog (SQLite)
 * and a real storage directory.
 */

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

let tempDir = ''
let storeDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-replacing-write-'))
  storeDir = join(tempDir, 'store')
  const dbPath = join(tempDir, 'catalog.db')
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  const organizations = ['org-lost', 'org-late', 'org-dead', 'org-moved']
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
  identity: recordedStoreIdentity('local:replacing-test'),
}

const catalog = (key: string, text: string) => ({
  key,
  mimeType: 'text/plain',
  size: text.length,
  storageProvider: 'local',
  bucket: 'handovers',
})

/** The replacing write of `text` at `key`, as the local provider wires it. */
const localReplace = (key: string, text: string, stall: () => Promise<void> = async () => {}) =>
  replaceOutsideCatalog({
    client: getDb(),
    catalog: catalog(key, text),
    store,
    writeBytes: async () => {
      await stall()
      return localUpload(storeDir, key, encode(text))
    },
    stageBytes: async () => {
      await stall()
      return localStageWrite(storeDir, key, encode(text))
    },
  })

describe('local provider — a stalled replacing write', () => {
  test("a writer whose claim was taken over while it stalled leaves the newer writer's bytes", async () => {
    const key = 'handover/rota-week-51.txt'
    // While the slow writer's bytes are on their way, its claim goes stale and
    // a newer writer claims, stores and settles the key.
    const newerWriterSettles = async (): Promise<void> => {
      await Effect.runPromise(
        releaseStaleClaim(getDb(), key, Date.now() + CLAIM_STALE_AFTER_MS + 1000, store)
      )
      await Effect.runPromise(localReplace(key, 'newer copy'))
    }

    const refused = await Effect.runPromise(
      Effect.flip(localReplace(key, 'stalled copy', newerWriterSettles))
    )

    expect(isStorageObjectNotFound(refused as StorageError)).toBe(true)
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('newer copy')
    expect((await readFileMetadata(getDb(), key))?.size).toBe('newer copy'.length)
    // Nothing the stalled writer staged is left beside the key.
    expect(readdirSync(join(storeDir, 'handover'))).toEqual(['rota-week-51.txt'])
  })

  test('an unstalled write onto a free key stores its bytes (control)', async () => {
    const key = 'handover/rota-week-52.txt'
    await Effect.runPromise(localReplace(key, 'first copy'))
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('first copy')
    expect((await readFileMetadata(getDb(), key))?.size).toBe('first copy'.length)
    expect(readdirSync(join(storeDir, 'handover'))).toContain('rota-week-52.txt')
  })
})

/** Whether a directory entry is bytes staged beside a key. */
const isStaged = (name: string): boolean => name.startsWith('.sovrium-staging-')

describe('local provider — a staged write that cannot reach its key', () => {
  test('leaves neither its staged bytes nor a row describing them', async () => {
    const key = 'handover/rota-week-53.txt'
    const stagedNames = { seen: [] as readonly string[] }
    const refused = await Effect.runPromise(
      Effect.flip(
        replaceOutsideCatalog({
          client: getDb(),
          catalog: catalog(key, 'unplaced copy'),
          store,
          writeBytes: async () => localUpload(storeDir, key, encode('unplaced copy')),
          stageBytes: async () => {
            const write = await localStageWrite(storeDir, key, encode('unplaced copy'))
            stagedNames.seen = readdirSync(join(storeDir, 'handover'))
            return {
              commit: async () => {
                throw new Error('the move was refused')
              },
              discard: write.discard,
            }
          },
        })
      )
    )

    expect((refused as StorageError).cause).toBeInstanceOf(Error)
    // The bytes were staged beside the key, then removed with the row.
    expect(stagedNames.seen.some(isStaged)).toBe(true)
    expect(readdirSync(join(storeDir, 'handover')).some(isStaged)).toBe(false)
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
  })
})

describe('object-store write — an ambiguous PUT whose claim is withdrawn', () => {
  test('leaves its key owed, and the retry deletes the bytes that did land', async () => {
    const key = 'handover/rota-week-54.txt'
    // A PUT whose bytes reach the store but whose answer never comes back.
    const refused = await Effect.runPromise(
      Effect.flip(
        replaceOutsideCatalog({
          client: getDb(),
          catalog: catalog(key, 'landed copy'),
          store,
          writeBytes: async () => {
            await localUpload(storeDir, key, encode('landed copy'))
            throw new Error('the connection closed before the store answered')
          },
        })
      )
    )

    expect((refused as StorageError).cause).toBeInstanceOf(Error)
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
    expect(existsSync(join(storeDir, key))).toBe(true)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])

    const retried = await Effect.runPromise(
      retryOwedDeletes(getDb(), store.identity, (owedKey) =>
        attemptStorage(() => localDeleteIfPresent(storeDir, owedKey))
      )
    )

    expect(retried).toMatchObject({ cleared: 1, owed: 0 })
    expect(existsSync(join(storeDir, key))).toBe(false)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })
})

/** Plant the claim a writer that died `ageMs` ago left at `key`, its send recorded or not. */
const plantDeadClaim = async (key: string, sent: boolean, ageMs: number): Promise<void> => {
  const marker = claimProviderOf('local', crypto.randomUUID())
  await getDb()
    .insert(fileStorageMetadataTable())
    .values({
      ...catalogRowValues({
        ...catalog(key, 'dead'),
        storageProvider: sent ? sentMarkerOf(marker) : marker,
      }),
      createdAt: new Date(Date.now() - ageMs),
    })
}

describe('a stale claim released by the next write to its key', () => {
  test('owes its key when its writer recorded the send', async () => {
    const key = 'handover/rota-week-55.txt'
    await plantDeadClaim(key, true, CLAIM_STALE_AFTER_MS + 1000)

    await Effect.runPromise(localReplace(key, 'next copy'))

    // The dead writer's bytes may be at the key: the release owed it a delete
    // on this store, in the same transaction.
    expect(await owedEntriesAmong(getDb(), [key])).toMatchObject([
      { key, store: 'local:replacing-test' },
    ])
    // The next writer's row holds the key now, so the retry keeps its bytes.
    const retried = await Effect.runPromise(
      retryOwedDeletes(getDb(), store.identity, (owedKey) =>
        attemptStorage(() => localDeleteIfPresent(storeDir, owedKey))
      )
    )
    expect(retried).toMatchObject({ cleared: 1, owed: 0 })
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('next copy')
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })

  test('owes nothing when its writer never recorded the send', async () => {
    const key = 'handover/rota-week-56.txt'
    await plantDeadClaim(key, false, CLAIM_STALE_AFTER_MS + 1000)

    await Effect.runPromise(localReplace(key, 'next copy'))

    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('next copy')
  })

  test('a live claim is not released, and a send is recorded only on its own marker', async () => {
    const key = 'handover/rota-week-57.txt'
    await plantDeadClaim(key, true, 1000)
    await Effect.runPromise(releaseStaleClaim(getDb(), key, Date.now(), store))
    expect(await isClaimed(getDb(), key)).toBe(true)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
    // Another writer's marker: nothing to record, so that writer sends nothing.
    expect(
      await recordClaimSend(getDb(), {
        key,
        provider: 'local',
        marker: claimProviderOf('local', 'not-the-owner'),
        organizationId: null,
      })
    ).toBe(false)
  })
})

/*
 * A replace onto a key whose row exists at its check, while a delete or an
 * erasure removes that row: the erasure runs INSIDE the injected byte write, in
 * each ordering it can take against the replace's bytes and its row step.
 */

/** The erasure's first half: the row goes, its bytes owed a delete; answers the token it wrote. */
const removeRow = async (key: string): Promise<string> => {
  const removed = await Effect.runPromise(
    removeCatalogRowOwingBytes(getDb(), store, key, 'handovers')
  )
  return removed?.token ?? ''
}

/** The erasure's second half: its guarded byte delete, clearing its entry while it holds `token`. */
const guardedDelete = (key: string, token: string): Promise<void> =>
  Effect.runPromise(
    deleteOwedBytes(
      getDb(),
      key,
      token,
      deleteBytesUnlessHeld(getDb(), store, key, () => localDeleteIfPresent(storeDir, key))
    )
  )

/** The next retry of this store's owed deletes. */
const retryDeletes = () =>
  Effect.runPromise(
    retryOwedDeletes(getDb(), store.identity, (owedKey) =>
      attemptStorage(() => localDeleteIfPresent(storeDir, owedKey))
    )
  )

/** A replace of `key` whose byte write runs `before` and `after` around storing its bytes. */
const replaceAround = (
  key: string,
  text: string,
  around: { readonly before?: () => Promise<unknown>; readonly after?: () => Promise<unknown> },
  uploadedById?: string
) =>
  replaceOutsideCatalog({
    client: getDb(),
    catalog: { ...catalog(key, text), uploadedById },
    store,
    writeBytes: async () => {
      await around.before?.()
      await localUpload(storeDir, key, encode(text))
      await around.after?.()
    },
  })

/** The refusal a replace answered, failing the test when it succeeded. */
const refusalOf = async (write: ReturnType<typeof replaceAround>): Promise<StorageError> =>
  Effect.runPromise(Effect.flip(write))

/** Store `key` as a settled file, as an earlier upload left it. */
const storeSettled = (key: string, uploadedById?: string) =>
  Effect.runPromise(
    replaceOutsideCatalog({
      client: getDb(),
      catalog: { ...catalog(key, 'original copy'), uploadedById },
      store,
      writeBytes: () => localUpload(storeDir, key, encode('original copy')),
    })
  )

/** What every ordering ends with: no row, and no byte of either copy once retried. */
const expectNothingLeftAfterRetry = async (key: string): Promise<void> => {
  expect(await readFileMetadata(getDb(), key)).toBeUndefined()
  await retryDeletes()
  expect(existsSync(join(storeDir, key))).toBe(false)
  expect(await owedKeysAmong(getDb(), [key])).toEqual([])
}

describe('a replace whose row an erasure removes while its bytes are on their way', () => {
  test('(a) the erasure deletes its bytes before the replace lands: owed, refused, gone on retry', async () => {
    const key = 'handover/erased-a.txt'
    await storeSettled(key)
    const refused = await refusalOf(
      replaceAround(key, 'replacing copy', {
        before: async () => guardedDelete(key, await removeRow(key)),
      })
    )
    expect(isStorageFileRemovedDuringReplace(refused)).toBe(true)
    // The replace's bytes landed after the erasure's delete: the write owed them.
    expect(existsSync(join(storeDir, key))).toBe(true)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
    await expectNothingLeftAfterRetry(key)
  })

  test('(b) the erasure runs between the bytes and the row step, clearing its own token', async () => {
    const key = 'handover/erased-b.txt'
    await storeSettled(key)
    const refused = await refusalOf(
      replaceAround(key, 'replacing copy', {
        after: async () => guardedDelete(key, await removeRow(key)),
      })
    )
    expect(isStorageFileRemovedDuringReplace(refused)).toBe(true)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
    await expectNothingLeftAfterRetry(key)
  })

  test('(c) the erasure deletes after the write owed the key: its older token clears nothing', async () => {
    const key = 'handover/erased-c.txt'
    await storeSettled(key)
    const erasure = { token: '' }
    const refused = await refusalOf(
      replaceAround(key, 'replacing copy', {
        after: async () => {
          erasure.token = await removeRow(key)
        },
      })
    )
    expect(isStorageFileRemovedDuringReplace(refused)).toBe(true)
    // The erasure's byte delete runs now, holding the token the write's owe replaced.
    await guardedDelete(key, erasure.token)
    expect(existsSync(join(storeDir, key))).toBe(false)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
    await expectNothingLeftAfterRetry(key)
  })

  test('the person erased replacing their own file is refused as a conflict, never a driver error', async () => {
    const key = 'handover/erased-own.txt'
    await storeSettled(key)
    // An uploader with no user row left: an insert naming them would fail on its foreign key.
    const refused = await refusalOf(
      replaceAround(
        key,
        'own copy',
        { after: async () => guardedDelete(key, await removeRow(key)) },
        'erased-person'
      )
    )
    expect(isStorageFileRemovedDuringReplace(refused)).toBe(true)
    expect(String((refused.cause as Error).message)).not.toContain('Failed query')
    await expectNothingLeftAfterRetry(key)
  })

  test("another writer's replace never re-creates the row a delete removed", async () => {
    const key = 'handover/erased-other.txt'
    await storeSettled(key)
    await refusalOf(replaceAround(key, 'other copy', { after: async () => removeRow(key) }))
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
  })

  test("a row that became a guarded delete's hold stays a claim, and the key is owed", async () => {
    const key = 'handover/erased-held.txt'
    await storeSettled(key)
    const refused = await refusalOf(
      replaceAround(key, 'held copy', {
        after: async () => {
          await removeRow(key)
          await getDb()
            .insert(fileStorageMetadataTable())
            .values(
              catalogRowValues({
                ...catalog(key, ''),
                storageProvider: claimProviderOf('local', crypto.randomUUID()),
              })
            )
        },
      })
    )
    expect(isStorageFileRemovedDuringReplace(refused)).toBe(true)
    expect(await isClaimed(getDb(), key)).toBe(true)
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
  })

  test('the refusal, and every line logged for it, names neither the key nor the file', async () => {
    const key = 'handover/private-medical-note.txt'
    await storeSettled(key)
    const written: string[] = []
    const capture = (chunk: unknown): boolean => {
      written.push(String(chunk))
      return true
    }
    const stderr = spyOn(process.stderr, 'write').mockImplementation(capture)
    const stdout = spyOn(process.stdout, 'write').mockImplementation(capture)
    try {
      const refused = await refusalOf(
        replaceAround(key, 'note', { after: async () => removeRow(key) })
      )
      // What the bucket route logs for a refused upload.
      logError('[buckets] upload failed', refused)
      const said = [...written, String(refused), JSON.stringify(refused), refused.message].join(
        '\n'
      )
      expect(isStorageFileRemovedDuringReplace(refused)).toBe(true)
      expect(said).not.toContain('private-medical-note')
      expect(said).not.toContain('handover/')
    } finally {
      stderr.mockRestore()
      stdout.mockRestore()
    }
  })

  test('two replaces that both found the row, racing one erasure: both refused, nothing left after the retry', async () => {
    const key = 'handover/erased-twice.txt'
    await storeSettled(key)
    const first = { refusal: undefined as StorageError | undefined }
    // The second replace checks first; the whole first replace, and the
    // erasure inside it, run before the second one's bytes land.
    const second = await refusalOf(
      replaceAround(key, 'second copy', {
        before: async () => {
          first.refusal = await refusalOf(
            replaceAround(key, 'first copy', {
              after: async () => guardedDelete(key, await removeRow(key)),
            })
          )
        },
      })
    )
    expect(first.refusal !== undefined && isStorageFileRemovedDuringReplace(first.refusal)).toBe(
      true
    )
    expect(isStorageFileRemovedDuringReplace(second)).toBe(true)
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('second copy')
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
    await expectNothingLeftAfterRetry(key)
  })

  test("a retry that runs between a replace's bytes and its owe leaves the later owe standing", async () => {
    const key = 'handover/erased-retry.txt'
    await storeSettled(key)
    const refused = await refusalOf(
      replaceAround(key, 'late copy', {
        after: async () => {
          await removeRow(key)
          // The sweep deletes the replace's bytes and clears the erasure's entry.
          await retryDeletes()
        },
      })
    )
    expect(isStorageFileRemovedDuringReplace(refused)).toBe(true)
    expect(existsSync(join(storeDir, key))).toBe(false)
    // The replace owed the key after the sweep: owed until a retry finds nothing.
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
    await expectNothingLeftAfterRetry(key)
  })

  test('with no concurrent delete, the replace updates the row, keeps its uploader, owes nothing (control)', async () => {
    const key = 'handover/kept.txt'
    const uploader = `uploader-${crypto.randomUUID()}`
    await getDb()
      .insert(authUsersTable())
      .values({ id: uploader, name: 'Uploader', email: `${uploader}@example.com` })
    await storeSettled(key, uploader)
    await Effect.runPromise(replaceAround(key, 'second copy', {}, 'someone-else'))
    const row = await readFileMetadata(getDb(), key)
    expect(row?.size).toBe('second copy'.length)
    expect(row?.uploadedBy).toBe(uploader)
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('second copy')
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })
})

/** A storage failure carrying `cause`, as an adapter raises it. */
const asFailure = (cause: unknown) => new StorageError({ cause })

describe('the removed-while-replaced refusal', () => {
  test('is recognised only for itself', () => {
    expect(isStorageFileRemovedDuringReplace(asFailure(storageFileRemovedDuringReplace()))).toBe(
      true
    )
    expect(isStorageFileRemovedDuringReplace(asFailure(storageObjectNotFound('a/b.txt')))).toBe(
      false
    )
    expect(isStorageFileRemovedDuringReplace(asFailure(storageKeyTaken('a/b.txt')))).toBe(false)
    expect(isStorageFileRemovedDuringReplace(asFailure(new Error('removed')))).toBe(false)
  })
})

describe('object-store write — a replace whose row an erasure removes after its PUT', () => {
  test('takes the same branch: the key is owed, the writer refused, and the retry deletes the object', async () => {
    const key = 'handover/erased-s3.txt'
    const s3Store = {
      caseInsensitive: false,
      provider: 's3',
      identity: recordedStoreIdentity('s3:fake-host/handovers'),
    }
    const objects = new Map<string, Uint8Array>()
    const erasure = { during: async (): Promise<void> => {} }
    // The two calls of `Bun.S3Client` the replace and the retry make.
    const client = {
      write: async (objectKey: string, content: Uint8Array) => {
        objects.set(objectKey, content)
        await erasure.during()
      },
    } as unknown as Bun.S3Client
    const s3Catalog = { ...catalog(key, 'scan'), storageProvider: 's3' }
    const s3Replace = () =>
      replaceOutsideCatalog({
        client: getDb(),
        catalog: s3Catalog,
        store: s3Store,
        writeBytes: s3Upload({
          client,
          bucket: 'handovers',
          key,
          content: encode('scan'),
          mimeType: 'text/plain',
        }),
      })
    await Effect.runPromise(s3Replace())
    erasure.during = async () => {
      await Effect.runPromise(removeCatalogRowOwingBytes(getDb(), s3Store, key, 'handovers'))
    }

    const refused = await Effect.runPromise(Effect.flip(s3Replace()))

    expect(isStorageFileRemovedDuringReplace(refused)).toBe(true)
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
    expect(await owedEntriesAmong(getDb(), [key])).toMatchObject([{ key, store: s3Store.identity }])
    await Effect.runPromise(
      retryOwedDeletes(getDb(), s3Store.identity, (owedKey) =>
        Effect.sync(() => {
          objects.delete(owedKey)
        })
      )
    )
    expect(objects.has(key)).toBe(false)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })
})

/** Bytes that reach the store, then the deadline giving up on the request's answer. */
const landThenTimeOut = (key: string, text: string, before?: () => Promise<unknown>) =>
  Effect.tryPromise({
    try: async () => {
      await before?.()
      await localUpload(storeDir, key, encode(text))
    },
    catch: (cause) => new StorageError({ cause }),
  }).pipe(Effect.andThen(s3Deadline('upload', S3_DATA_TIMEOUT_MS).orElse()))

/** The key's owed delete waits ten minutes from the write's failure. */
const expectTenMinuteWait = async (key: string, before: number, after: number) => {
  const [entry] = await owedEntriesAmong(getDb(), [key])
  expect(entry).toMatchObject({ key, store: 'local:replacing-wait-test' })
  const wait = entry?.notBefore?.getTime() ?? 0
  expect(wait).toBeGreaterThanOrEqual(before + ABANDONED_UPLOAD_WAIT_MS)
  expect(wait).toBeLessThanOrEqual(after + ABANDONED_UPLOAD_WAIT_MS)
}

describe('an object-store write whose deadline gave up on its request after the send', () => {
  /** A store of its own, so the waits owed here reach no other test's retry. */
  const waitStore = { ...store, identity: recordedStoreIdentity('local:replacing-wait-test') }

  /** The retry of the wait store's owed deletes, as a sweep runs it now. */
  const retryWaitStore = () =>
    Effect.runPromise(
      retryOwedDeletes(
        getDb(),
        waitStore.identity,
        (owedKey) => attemptStorage(() => localDeleteIfPresent(storeDir, owedKey)),
        () => undefined
      )
    )

  test('a write onto a free key owes its key with a ten-minute wait, which the next retry keeps', async () => {
    const key = 'handover/timed-out-free.txt'
    const before = Date.now()
    const refused = await Effect.runPromise(
      Effect.flip(
        replaceOutsideCatalog({
          client: getDb(),
          catalog: catalog(key, 'late copy'),
          store: waitStore,
          writeBytes: landThenTimeOut(key, 'late copy'),
        })
      )
    )
    const after = Date.now()

    expect(refused).toBeInstanceOf(StorageError)
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
    await expectTenMinuteWait(key, before, after)
    // The next retry runs before the wait is over: the bytes stay, still owed.
    expect(await retryWaitStore()).toMatchObject({ cleared: 0, waiting: 1 })
    expect(existsSync(join(storeDir, key))).toBe(true)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
  })

  test('a replace whose row an erasure removed meanwhile owes its key with the wait, over the erasure', async () => {
    const key = 'handover/timed-out-replace.txt'
    await Effect.runPromise(
      replaceOutsideCatalog({
        client: getDb(),
        catalog: catalog(key, 'original copy'),
        store: waitStore,
        writeBytes: () => localUpload(storeDir, key, encode('original copy')),
      })
    )
    const before = Date.now()
    const refused = await Effect.runPromise(
      Effect.flip(
        replaceOutsideCatalog({
          client: getDb(),
          catalog: catalog(key, 'late copy'),
          store: waitStore,
          // An erasure removes the row (owing the key with no wait) while the bytes are on their way.
          writeBytes: landThenTimeOut(key, 'late copy', () =>
            Effect.runPromise(removeCatalogRowOwingBytes(getDb(), waitStore, key, 'handovers'))
          ),
        })
      )
    )
    const after = Date.now()

    expect(refused).toBeInstanceOf(StorageError)
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
    // The hold's release owed the key again, and the later time stands.
    await expectTenMinuteWait(key, before, after)
    await retryWaitStore()
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('late copy')
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
  })
})

/** A write of `key` straight to the store, for `organizationId`, through `writeBytes`. */
const writeFor = (
  key: string,
  organizationId: string | undefined,
  writeBytes: () => Promise<unknown>
) =>
  Effect.runPromiseExit(
    replaceOutsideCatalog({
      client: getDb(),
      catalog: { ...catalog(key, 'plan'), organizationId },
      store,
      writeBytes,
    })
  )

const owedFor = async (organizationId: string) =>
  (await owedKeysOf(getDb(), organizationId)).map(({ key }) => key)

/*
 * The delete a write owes names the organisation whose file it was, on every
 * road that leaves bytes no row describes: that organisation is not said erased
 * while one is owed.
 */
describe('the bytes a write leaves at a key are owed for the organisation of the file', () => {
  test('a write whose answer was lost', async () => {
    const key = 'plans/lost-answer.pdf'
    const exit = await writeFor(key, 'org-lost', async () => {
      throw new Error('the store stopped answering')
    })
    expect(exit._tag).toBe('Failure')
    expect(await owedFor('org-lost')).toEqual([key])
  })

  test('a write whose claim was released while its bytes were on their way', async () => {
    const key = 'plans/late.pdf'
    const files = fileStorageMetadataTable()
    const exit = await writeFor(key, 'org-late', async () => {
      await getDb().delete(files).where(eq(files.key, key))
    })
    expect(exit._tag).toBe('Failure')
    expect(await owedFor('org-late')).toEqual([key])
  })

  test('a claim left by a writer that died, released by the next write to its key', async () => {
    const key = 'plans/dead-claim.pdf'
    await getDb()
      .insert(fileStorageMetadataTable())
      .values({
        ...catalogRowValues({
          ...catalog(key, 'plan'),
          storageProvider: sentMarkerOf(claimProviderOf('local', crypto.randomUUID())),
          organizationId: 'org-dead',
        }),
        createdAt: new Date(Date.now() - CLAIM_STALE_AFTER_MS - 1000),
      })
    await Effect.runPromise(releaseStaleClaim(getDb(), key, Date.now(), store))
    expect(await owedFor('org-dead')).toEqual([key])
  })

  test('a file replaced on another store, by a write naming no organisation', async () => {
    const key = 'plans/moved.pdf'
    await getDb()
      .insert(fileStorageMetadataTable())
      .values(
        catalogRowValues({
          ...catalog(key, 'plan'),
          store: recordedStoreIdentity('local:replaced-elsewhere'),
          organizationId: 'org-moved',
        })
      )
    expect((await writeFor(key, undefined, async () => {}))._tag).toBe('Success')
    expect(await owedKeysOf(getDb(), 'org-moved')).toEqual([
      { key, store: 'local:replaced-elsewhere' },
    ])
  })
})
