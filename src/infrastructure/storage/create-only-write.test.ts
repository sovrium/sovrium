/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  isStorageKeyTaken,
  isStorageObjectNotFound,
  UNATTRIBUTED_BUCKET,
  type StorageError,
  type UploadTarget,
} from '@/application/ports/services/storage-service'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  authUsersTable,
  fileStorageMetadataTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { catalogRowValues, readFileMetadata } from './bytea-adapter'
import {
  CLAIM_STALE_AFTER_MS,
  claimProviderOf,
  isClaimed,
  withoutClaimedKeys,
} from './catalog-claim'
import {
  assertBucketBinding,
  getMetadataFromCatalog,
  insertFileMetadataOnly,
} from './catalog-guards'
import { createOnlyInCatalog, createOnlyOutsideCatalog } from './create-only-write'
import { localUpload } from './local-adapter'
import { localUploadCreateOnly } from './local-create-only'
import { makeLocalStorage } from './local-storage'
import { releaseStaleClaim } from './owed-claims'
import { oweByteDeletes, owedEntriesAmong } from './owed-ledger'
import { replaceOutsideCatalog } from './replacing-write'
import { s3UploadCreateOnly as s3UploadCreateOnlyEffect, type S3ConditionalPut } from './s3-adapter'
import { ABANDONED_UPLOAD_WAIT_MS } from './s3-call-policy'
import { storeErrorLabel as storeErrorLabelOf } from './storage-attempt'

/**
 * A write admitted because its key was FREE is create-only: a file stored at
 * the key after that judgement and before the write is kept — its bytes and
 * its catalog row unchanged — and the write is refused. No E2E spec can place
 * a write between two server statements, so each provider is pinned here
 * against a real catalog (SQLite) and its own store.
 */

/** A read of the catalog row at a key: the seam a test places another writer behind. */
type CatalogRowReader = (key: string) => ReturnType<typeof readFileMetadata>

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

let tempDir = ''
let storeDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-create-only-'))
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

const createOnly = (bucket: UploadTarget): UploadTarget =>
  typeof bucket === 'object'
    ? { ...bucket, mode: 'create-only' }
    : { bucket, uploadedById: undefined, mode: 'create-only' }

const failureOf = <A>(effect: Effect.Effect<A, StorageError>) =>
  Effect.runPromise(Effect.flip(effect))

/** A send recorded on a claim that is still there: what a write on a free key sees. */
const sendRecorded = async (): Promise<boolean> => true

/** A store as these tests reach it: no letter folding, and the identity its deletes are owed on. */
const storeOf = (provider: string) => ({
  caseInsensitive: false,
  provider,
  identity: recordedStoreIdentity(`${provider}:create-only-test`),
})

describe('local provider — a create-only write keeps what was stored after the gate', () => {
  test('a file another writer stored at the key is kept, bytes and catalog row alike', async () => {
    const storage = await Effect.runPromise(makeLocalStorage(storeDir, getDb()))
    const key = 'handover/rota-week-42.txt'
    // The gate found the key free; then a person's upload lands there.
    await Effect.runPromise(
      storage.upload(key, encode('rota v1'), 'text/plain', {
        bucket: 'handovers',
        uploadedById: undefined,
      })
    )
    const before = await readFileMetadata(getDb(), key)

    const refused = await failureOf(
      storage.upload(key, encode('run copy'), 'text/plain', createOnly('handovers'))
    )

    expect(isStorageKeyTaken(refused)).toBe(true)
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('rota v1')
    expect(await readFileMetadata(getDb(), key)).toEqual(before)
  })

  test('an object no catalog row records is kept, and no row is created for it', async () => {
    const storage = await Effect.runPromise(makeLocalStorage(storeDir, getDb()))
    const key = 'deployments/crm/r7.tar.gz'
    const path = join(storeDir, key)
    // The control plane wrote it into the shared store; the app's catalog has no row.
    await Bun.write(path, 'bundle')

    const refused = await failureOf(
      storage.upload(key, encode('run copy'), 'application/gzip', createOnly(UNATTRIBUTED_BUCKET))
    )

    expect(isStorageKeyTaken(refused)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('bundle')
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
  })

  test('another bucket file answers as an absent one, never as a taken key', async () => {
    const storage = await Effect.runPromise(makeLocalStorage(storeDir, getDb()))
    const key = 'invoices/2026-10.pdf'
    await Effect.runPromise(
      storage.upload(key, encode('invoice'), 'application/pdf', {
        bucket: 'invoices',
        uploadedById: undefined,
      })
    )

    const refused = await failureOf(
      storage.upload(key, encode('run copy'), 'application/pdf', createOnly('reports'))
    )

    expect(isStorageObjectNotFound(refused)).toBe(true)
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('invoice')
  })

  test('a free key is written, and recorded once', async () => {
    const storage = await Effect.runPromise(makeLocalStorage(storeDir, getDb()))
    const key = 'exports/visitors.csv'
    await Effect.runPromise(
      storage.upload(key, encode('a,b'), 'text/csv', createOnly(UNATTRIBUTED_BUCKET))
    )
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('a,b')
    expect((await readFileMetadata(getDb(), key))?.contentType).toBe('text/csv')
  })
})

/** An S3 store as the create-only write reaches it: `exists`, `presign`, then the signed PUT. */
const fakeS3 = (objects: Map<string, string>, honoursCondition: boolean) => {
  const puts: string[] = []
  const client = {
    exists: async (key: string) => objects.has(key),
    presign: (key: string) => `https://s3.test/bucket/${key}`,
  } as unknown as Bun.S3Client
  const put: S3ConditionalPut = async (url, init) => {
    const key = url.replace('https://s3.test/bucket/', '')
    puts.push(key)
    const headers = new Headers(init.headers)
    if (honoursCondition && headers.get('If-None-Match') === '*' && objects.has(key)) {
      return new Response(null, { status: 412 })
    }
    // The body is a stream the adapter watches for progress.
    objects.set(key, decode(new Uint8Array(await new Response(init.body).arrayBuffer())))
    return new Response(null, { status: 200 })
  }
  return { client, put, puts }
}

const s3UploadCreateOnly = (...args: Parameters<typeof s3UploadCreateOnlyEffect>) =>
  Effect.runPromise(s3UploadCreateOnlyEffect(...args))

describe('S3 provider — a create-only write keeps what was stored after the gate', () => {
  test('an object stored before the write is found by the check and never sent over', async () => {
    const objects = new Map([['badges/visitor-1.png', 'kept']])
    const { client, put, puts } = fakeS3(objects, true)
    const params = { client, bucket: 'bucket', key: 'badges/visitor-1.png', mimeType: 'image/png' }

    const written = await s3UploadCreateOnly(
      { ...params, content: encode('new'), recordSend: sendRecorded },
      put
    )

    expect(written).toBe('taken')
    expect(puts).toEqual([])
    expect(objects.get('badges/visitor-1.png')).toBe('kept')
  })

  test('an object stored between the check and the PUT is kept by If-None-Match', async () => {
    const objects = new Map<string, string>()
    const { client, put } = fakeS3(objects, true)
    const racing: S3ConditionalPut = (url, init) => {
      objects.set('badges/visitor-2.png', 'kept')
      return put(url, init)
    }
    const params = { client, bucket: 'bucket', key: 'badges/visitor-2.png', mimeType: 'image/png' }

    expect(
      await s3UploadCreateOnly(
        { ...params, content: encode('new'), recordSend: sendRecorded },
        racing
      )
    ).toBe('taken')
    expect(objects.get('badges/visitor-2.png')).toBe('kept')
  })

  test('the catalog row and the bytes of a file stored after the gate stay as they were', async () => {
    const key = 'exports/rota.csv'
    const objects = new Map([[key, 'person upload']])
    const { client, put } = fakeS3(objects, true)
    const local = await Effect.runPromise(makeLocalStorage(storeDir, getDb()))
    await Effect.runPromise(
      local.upload(key, encode('person upload'), 'text/csv', UNATTRIBUTED_BUCKET)
    )
    const before = await readFileMetadata(getDb(), key)

    const refused = await failureOf(
      createOnlyOutsideCatalog({
        client: getDb(),
        catalog: {
          key,
          mimeType: 'text/csv',
          size: 3,
          storageProvider: 's3',
          bucket: UNATTRIBUTED_BUCKET,
        },
        store: storeOf('s3'),
        writeBytes: (recordSend) =>
          s3UploadCreateOnlyEffect(
            {
              client,
              bucket: 'bucket',
              key,
              content: encode('run'),
              mimeType: 'text/csv',
              recordSend,
            },
            put
          ),
      })
    )

    expect(isStorageKeyTaken(refused)).toBe(true)
    expect(objects.get(key)).toBe('person upload')
    expect(await readFileMetadata(getDb(), key)).toEqual(before)
  })
})

/** A store whose every removal is recorded, so a test can show none happened. */
class WatchedStore extends Map<string, string> {
  readonly removed: string[] = []
  override delete(key: string): boolean {
    this.removed.push(key)
    return super.delete(key)
  }
}

describe('a create-only write that loses the row race leaves what it finds', () => {
  test("a replacing write's bytes and row stored after ours are kept, and nothing is removed", async () => {
    const key = 'handover/rota-week-43.txt'
    const objects = new WatchedStore()
    const replacing = {
      key,
      mimeType: 'text/plain',
      size: 8,
      storageProvider: 'local',
      bucket: 'handovers',
    } as const

    // Our bytes land on a free key; then our claim goes (released as stale)
    // and a replacing write stores its own bytes and settles its row before
    // our claim settles.
    const landThenOverwrite = async (): Promise<'written'> => {
      objects.set(key, 'run bytes')
      objects.set(key, 'P2 bytes')
      const files = fileStorageMetadataTable()
      await getDb().delete(files).where(eq(files.key, key))
      await insertFileMetadataOnly(getDb(), replacing)
      return 'written'
    }
    const refused = await failureOf(
      createOnlyOutsideCatalog({
        client: getDb(),
        catalog: { ...replacing, size: 7 },
        store: storeOf('local'),
        writeBytes: () => landThenOverwrite,
      })
    )
    const row = await readFileMetadata(getDb(), key)

    expect(isStorageKeyTaken(refused)).toBe(true)
    expect(objects.get(key)).toBe('P2 bytes')
    expect(objects.removed).toEqual([])
    expect(row?.size).toBe(8)
    expect(row?.bucket).toBe('handovers')
  })
})

describe('database provider — a create-only write keeps what was stored after the gate', () => {
  test('an insert that finds a row refuses, and the row stays as it was', async () => {
    const key = 'reports/q3.pdf'
    const local = await Effect.runPromise(makeLocalStorage(storeDir, getDb()))
    await Effect.runPromise(local.upload(key, encode('q3'), 'application/pdf', UNATTRIBUTED_BUCKET))
    const before = await readFileMetadata(getDb(), key)
    const inserts: string[] = []

    const refused = await failureOf(
      createOnlyInCatalog({
        client: getDb(),
        key,
        bucket: UNATTRIBUTED_BUCKET,
        store: { caseInsensitive: false, provider: 'bytea' },
        // `ON CONFLICT (key) DO NOTHING` returns no row: it replaced nothing.
        insert: async () => {
          inserts.push(key)
          return 'taken'
        },
      })
    )

    expect(isStorageKeyTaken(refused)).toBe(true)
    expect(inserts).toEqual([key])
    expect(await readFileMetadata(getDb(), key)).toEqual(before)
  })
})

/** One provider as the replacing-write race reaches it: its store, and its two writes of bytes. */
interface RacedProvider {
  readonly name: string
  readonly provider: string
  readonly bytesAt: (key: string) => string | undefined
  readonly replaceBytes: (key: string, text: string) => Promise<unknown>
  readonly createBytes: (
    key: string,
    text: string,
    recordSend: () => Promise<boolean>
  ) => Promise<'written' | 'taken'>
}

const localRaced = (): RacedProvider => ({
  name: 'local',
  provider: 'local',
  bytesAt: (key) => {
    try {
      return readFileSync(join(storeDir, key), 'utf8')
    } catch {
      return undefined
    }
  },
  replaceBytes: (key, text) => localUpload(storeDir, key, encode(text)),
  createBytes: (key, text, recordSend) =>
    localUploadCreateOnly(storeDir, key, encode(text), recordSend),
})

const s3Raced = (): RacedProvider => {
  const objects = new Map<string, string>()
  const { client, put } = fakeS3(objects, true)
  return {
    name: 'S3',
    provider: 's3',
    bytesAt: (key) => objects.get(key),
    replaceBytes: async (key, text) => {
      objects.set(key, text)
    },
    createBytes: (key, text, recordSend) =>
      s3UploadCreateOnly(
        {
          client,
          bucket: 'bucket',
          key,
          content: encode(text),
          mimeType: 'text/plain',
          recordSend,
        },
        put
      ),
  }
}

const CLAIRE = 'user-claire-replace-race'

/** The person behind the create-only write, so the row it records names an uploader. */
const seedUploader = async (): Promise<void> => {
  await getDb()
    .insert(authUsersTable())
    .values({ id: CLAIRE, name: 'Claire', email: 'claire@replace-race.example' })
    .onConflictDoNothing()
}

/** A catalog write of `text` at `key` in the handovers bucket, as `provider`. */
const handover = (key: string, provider: string, text: string, uploadedById?: string) => ({
  key,
  mimeType: 'text/plain',
  size: text.length,
  storageProvider: provider,
  bucket: 'handovers',
  ...(uploadedById === undefined ? {} : { uploadedById }),
})

/** Plant a claim at `key` made `ageMs` ago, as a writer that died would leave it. */
const plantClaim = async (key: string, provider: string, ageMs: number): Promise<void> => {
  await getDb()
    .insert(fileStorageMetadataTable())
    .values({
      ...catalogRowValues(handover(key, claimProviderOf(provider, 'dead-writer'), 'dead')),
      createdAt: new Date(Date.now() - ageMs),
    })
}

describe.each([localRaced, s3Raced])(
  'a replacing write that loses the row race to a create-only write',
  (make) => {
    const raced = make()
    const store = storeOf(raced.provider)
    const replace = (key: string, text: string, readRow?: CatalogRowReader) =>
      replaceOutsideCatalog({
        client: getDb(),
        catalog: handover(key, raced.provider, text),
        store,
        writeBytes: () => raced.replaceBytes(key, text),
        ...(readRow === undefined ? {} : { readRow }),
      })
    const createOnly = (key: string, text: string) =>
      createOnlyOutsideCatalog({
        client: getDb(),
        catalog: handover(key, raced.provider, text, CLAIRE),
        store,
        writeBytes: (recordSend) => () => raced.createBytes(key, text, recordSend),
      })

    test(`${raced.name}: the refusal keeps the create-only write's row and bytes`, async () => {
      await seedUploader()
      const key = `race/${raced.provider}/rota-week-45.txt`
      // The replacing write's check finds the key free; then a create-only
      // write from another process stores its bytes and its row.
      const checkThenPeer: CatalogRowReader = async (k) => {
        const row = await readFileMetadata(getDb(), k)
        await Effect.runPromise(createOnly(key, 'peer v1'))
        return row
      }

      const refused = await failureOf(replace(key, 'replacing copy', checkThenPeer))
      const row = await readFileMetadata(getDb(), key)

      expect(isStorageObjectNotFound(refused)).toBe(true)
      expect(raced.bytesAt(key)).toBe('peer v1')
      expect(row?.size).toBe('peer v1'.length)
      expect(row?.bucket).toBe('handovers')
      expect(row?.uploadedBy).toBe(CLAIRE)
    })

    test(`${raced.name}: a create-only write racing a claimed key loses it`, async () => {
      const key = `race/${raced.provider}/rota-week-46.txt`
      const peer: { refused?: StorageError } = {}
      await Effect.runPromise(
        replaceOutsideCatalog({
          client: getDb(),
          catalog: handover(key, raced.provider, 'replacing copy'),
          store,
          // The claim is held; the create-only write runs before our bytes land.
          writeBytes: async () => {
            peer.refused = await failureOf(createOnly(key, 'peer v1'))
            return raced.replaceBytes(key, 'replacing copy')
          },
        })
      )

      expect(peer.refused === undefined ? false : isStorageKeyTaken(peer.refused)).toBe(true)
      expect(raced.bytesAt(key)).toBe('replacing copy')
      expect((await readFileMetadata(getDb(), key))?.size).toBe('replacing copy'.length)
    })

    test(`${raced.name}: a replace onto a key whose row existed replaces it (control)`, async () => {
      const key = `race/${raced.provider}/rota-week-47.txt`
      await Effect.runPromise(replace(key, 'v1'))
      await Effect.runPromise(replace(key, 'version two'))

      expect(raced.bytesAt(key)).toBe('version two')
      expect((await readFileMetadata(getDb(), key))?.size).toBe('version two'.length)
    })

    test(`${raced.name}: a claim is invisible until its bytes are stored`, async () => {
      const key = `race/${raced.provider}/rota-week-48.txt`
      const seen: unknown[] = []
      await Effect.runPromise(
        replaceOutsideCatalog({
          client: getDb(),
          catalog: handover(key, raced.provider, 'replacing copy'),
          store,
          writeBytes: async () => {
            await raced.replaceBytes(key, 'replacing copy')
            // Bytes stored, claim not settled yet: still absent everywhere.
            seen.push(await readFileMetadata(getDb(), key))
            seen.push(await withoutClaimedKeys(getDb(), [key, 'other/key.txt']))
            seen.push(await failureOf(getMetadataFromCatalog(getDb())(key, 'handovers')))
            seen.push(await failureOf(assertBucketBinding(getDb(), key, UNATTRIBUTED_BUCKET)))
          },
        })
      )

      expect(seen[0]).toBeUndefined()
      expect(seen[1]).toEqual(['other/key.txt'])
      expect(isStorageObjectNotFound(seen[2] as StorageError)).toBe(true)
      expect(isStorageObjectNotFound(seen[3] as StorageError)).toBe(true)
      expect((await readFileMetadata(getDb(), key))?.size).toBe('replacing copy'.length)
      expect(await withoutClaimedKeys(getDb(), [key])).toEqual([key])
    })

    test(`${raced.name}: bytes left without a row are absent to the bucket that held them`, async () => {
      const key = `race/${raced.provider}/rota-week-52.txt`
      await Effect.runPromise(replace(key, 'v1'))
      await Effect.runPromise(assertBucketBinding(getDb(), key, 'handovers'))
      const files = fileStorageMetadataTable()
      await getDb().delete(files).where(eq(files.key, key))

      expect(raced.bytesAt(key)).toBe('v1')
      const refused = await failureOf(assertBucketBinding(getDb(), key, 'handovers'))
      expect(isStorageObjectNotFound(refused)).toBe(true)
    })

    test(`${raced.name}: bytes that cannot be stored release the claim`, async () => {
      const key = `race/${raced.provider}/rota-week-49.txt`
      const refused = await failureOf(
        replaceOutsideCatalog({
          client: getDb(),
          catalog: handover(key, raced.provider, 'lost'),
          store,
          writeBytes: () => Promise.reject(new Error('disk full')),
        })
      )

      expect(String(refused.cause)).toContain('disk full')
      expect(await isClaimed(getDb(), key)).toBe(false)
      expect(await Effect.runPromise(replace(key, 'retry'))).toBeUndefined()
    })

    test(`${raced.name}: a writer whose claim went stale never settles the next claim`, async () => {
      const key = `race/${raced.provider}/rota-week-50.txt`
      // The slow writer's claim is released as stale while its bytes are being
      // stored, and another writer claims the key before the slow one settles.
      const refused = await failureOf(
        replaceOutsideCatalog({
          client: getDb(),
          catalog: handover(key, raced.provider, 'slow copy'),
          store,
          writeBytes: async () => {
            await Effect.runPromise(
              releaseStaleClaim(getDb(), key, Date.now() + CLAIM_STALE_AFTER_MS + 1000, store)
            )
            await plantClaim(key, raced.provider, 0)
            return raced.replaceBytes(key, 'slow copy')
          },
        })
      )

      expect(isStorageObjectNotFound(refused)).toBe(true)
      // The later writer's claim is still its own, unsettled: still absent.
      expect(await isClaimed(getDb(), key)).toBe(true)
      expect(await readFileMetadata(getDb(), key)).toBeUndefined()
    })

    test(`${raced.name}: a claim its writer left behind is reclaimed once stale`, async () => {
      const fresh = `race/${raced.provider}/fresh-claim.txt`
      const stale = `race/${raced.provider}/stale-claim.txt`
      const staleForCreate = `race/${raced.provider}/stale-claim-create.txt`
      await plantClaim(fresh, raced.provider, 1000)
      await plantClaim(stale, raced.provider, CLAIM_STALE_AFTER_MS + 1000)
      await plantClaim(staleForCreate, raced.provider, CLAIM_STALE_AFTER_MS + 1000)

      // A live claim: another writer is storing the key, so this one is refused.
      expect(isStorageObjectNotFound(await failureOf(replace(fresh, 'mine')))).toBe(true)
      // A stale claim: its writer died, so the key is free again, for either write.
      await Effect.runPromise(replace(stale, 'mine'))
      await Effect.runPromise(createOnly(staleForCreate, 'theirs'))

      expect(raced.bytesAt(stale)).toBe('mine')
      expect((await readFileMetadata(getDb(), stale))?.size).toBe('mine'.length)
      expect((await readFileMetadata(getDb(), staleForCreate))?.uploadedBy).toBe(CLAIRE)
    })

    test.each(['replace', 'create-only'] as const)(
      `${raced.name}: two %s writes of two spellings of one new key, at the same moment, never both land`,
      async (mode) => {
        // Two processes: no in-process lock between them, only the shared catalog.
        const write = mode === 'replace' ? replace : createOnly
        const outcomes = await Promise.all(
          Array.from({ length: 8 }, (_unused, round) => {
            const key = `race/${raced.provider}/${mode}-${String(round)}-café.txt`
            return Promise.all([
              Effect.runPromise(Effect.result(write(key.normalize('NFD'), 'first'))),
              Effect.runPromise(Effect.result(write(key.normalize('NFC'), 'second'))),
            ])
          })
        )

        outcomes.forEach(([first, second]) => {
          expect(first._tag === 'Success' && second._tag === 'Success').toBe(false)
        })
        // A refused writer leaves no claim behind for its own spelling.
        const leftovers = await Promise.all(
          outcomes.flatMap((_pair, round) =>
            ['NFD', 'NFC'].map((form) =>
              isClaimed(
                getDb(),
                `race/${raced.provider}/${mode}-${String(round)}-café.txt`.normalize(form)
              )
            )
          )
        )
        expect(leftovers.every((claimed) => !claimed)).toBe(true)
      }
    )

    test(`${raced.name}: a claim holds another spelling of its key only while its writer may live`, async () => {
      // Two Unicode spellings of one key: NFD (e + combining acute) and NFC (é).
      const live = `race/${raced.provider}/café-live.txt`
      const dead = `race/${raced.provider}/café-dead.txt`
      await plantClaim(live, raced.provider, 1000)
      await plantClaim(dead, raced.provider, CLAIM_STALE_AFTER_MS + 1000)

      // A writer is storing the other spelling right now: the write is refused.
      const refused = await failureOf(replace(live.normalize('NFC'), 'mine'))
      expect((refused.cause as { readonly _tag?: string })._tag).toBe('StorageKeySpellingTaken')
      // Its writer died long ago: nothing holds the other spelling any more.
      await Effect.runPromise(replace(dead.normalize('NFC'), 'mine'))
      expect((await readFileMetadata(getDb(), dead.normalize('NFC')))?.size).toBe('mine'.length)
    })
  }
)

/** A create-only write to an object store whose `PUT` is answered by `put`. */
const s3CreateOnly = (key: string, objects: Map<string, string>, put: S3ConditionalPut) =>
  createOnlyOutsideCatalog({
    client: getDb(),
    catalog: handover(key, 's3', 'scan', CLAIRE),
    store: storeOf('s3'),
    writeBytes: (recordSend) =>
      s3UploadCreateOnlyEffect(
        {
          client: fakeS3(objects, true).client,
          bucket: 'bucket',
          key,
          content: encode('scan'),
          mimeType: 'text/plain',
          recordSend,
        },
        put
      ),
  })

/** A store unreachable at its own check: no request carries the bytes. */
const storeUnreachable = async (): Promise<never> => {
  throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
}

/** A `PUT` the deadline aborted (`withFetchTimeout`): it may still land. */
const abandoned: S3ConditionalPut = async () => {
  throw new DOMException('The operation was aborted.', 'AbortError')
}

/**
 * A `PUT` whose claim an erasure removes while it is on its way, then fails
 * with `fail` once its bytes landed. The erasure owes the key with no wait;
 * `swept`: its sweep already ran that delete (nothing there yet) and cleared
 * the entry before the bytes landed.
 */
const erasedThen =
  (key: string, objects: Map<string, string>, fail: Error, swept: boolean): S3ConditionalPut =>
  async (url, init) => {
    const files = fileStorageMetadataTable()
    await getDb().delete(files).where(eq(files.key, key))
    if (!swept)
      await oweByteDeletes(getDb(), 's3:create-only-test', [key], { organizationId: null })
    await fakeS3(objects, true).put(url, init)
    throw fail
  }

describe('a create-only write whose outcome is unknown owes its key only if it sent bytes', () => {
  test('a write whose answer is lost after its bytes were sent owes its key', async () => {
    await seedUploader()
    const key = 'unknown-outcome/s3/answer-lost.txt'
    const objects = new Map<string, string>()
    // The bytes reach the store; the answer never comes back.
    const lost: S3ConditionalPut = async (url, init) => {
      await fakeS3(objects, true).put(url, init)
      throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
    }

    const refused = await failureOf(s3CreateOnly(key, objects, lost))

    expect(storeErrorLabelOf(refused)).toBe('ECONNRESET')
    expect(objects.get(key)).toBe('scan')
    expect(await isClaimed(getDb(), key)).toBe(false)
    // An answer that came back as a failure: the delete waits for nothing.
    expect(await owedEntriesAmong(getDb(), [key])).toMatchObject([
      { key, store: 's3:create-only-test', notBefore: null },
    ])
  })

  test('a write whose deadline gave up on the request after the send owes its key with a ten-minute wait', async () => {
    await seedUploader()
    const key = 'unknown-outcome/s3/deadline-expired.txt'
    const objects = new Map<string, string>()

    const before = Date.now()
    const refused = await failureOf(s3CreateOnly(key, objects, abandoned))
    const after = Date.now()

    expect(storeErrorLabelOf(refused)).toBe('AbortError')
    expect(await isClaimed(getDb(), key)).toBe(false)
    const [entry] = await owedEntriesAmong(getDb(), [key])
    expect(entry).toMatchObject({ key, store: 's3:create-only-test' })
    const wait = entry?.notBefore?.getTime() ?? 0
    expect(wait).toBeGreaterThanOrEqual(before + ABANDONED_UPLOAD_WAIT_MS)
    expect(wait).toBeLessThanOrEqual(after + ABANDONED_UPLOAD_WAIT_MS)
  })

  test('a write that fails before sending owes nothing', async () => {
    await seedUploader()
    const key = 'unknown-outcome/s3/never-sent.txt'
    const refused = await failureOf(
      createOnlyOutsideCatalog({
        client: getDb(),
        catalog: handover(key, 's3', 'scan', CLAIRE),
        store: storeOf('s3'),
        writeBytes: () => storeUnreachable,
      })
    )

    expect(storeErrorLabelOf(refused)).toBe('ECONNREFUSED')
    expect(await isClaimed(getDb(), key)).toBe(false)
    expect(await owedEntriesAmong(getDb(), [key])).toEqual([])
  })

  test('a store that answers the key is taken owes nothing, even after the send', async () => {
    await seedUploader()
    const key = 'unknown-outcome/s3/taken.txt'
    // An object landed between the check and the PUT: the store answers 412.
    const objects = new Map<string, string>()
    const racing: S3ConditionalPut = (url, init) => {
      objects.set(key, 'kept')
      return fakeS3(objects, true).put(url, init)
    }

    const refused = await failureOf(s3CreateOnly(key, objects, racing))

    expect(isStorageKeyTaken(refused)).toBe(true)
    expect(objects.get(key)).toBe('kept')
    expect(await isClaimed(getDb(), key)).toBe(false)
    expect(await owedEntriesAmong(getDb(), [key])).toEqual([])
  })

  test('on a local disk, a write that fails after the exclusive create owes its key', async () => {
    await seedUploader()
    const key = 'unknown-outcome/local/disk-full.txt'
    const refused = await failureOf(
      createOnlyOutsideCatalog({
        client: getDb(),
        catalog: handover(key, 'local', 'scan', CLAIRE),
        store: storeOf('local'),
        writeBytes: (recordSend) => async () => {
          expect(await recordSend()).toBe(true)
          throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
        },
      })
    )

    expect(storeErrorLabelOf(refused)).toBe('ENOSPC')
    expect(await owedEntriesAmong(getDb(), [key])).toMatchObject([
      { key, store: 'local:create-only-test' },
    ])
  })

  test('on a local disk, a send that cannot be recorded leaves no file behind', async () => {
    const key = 'unknown-outcome/local/catalog-down.txt'
    const failed = localUploadCreateOnly(storeDir, key, encode('scan'), async () => {
      throw new Error('the catalog is unreachable')
    })
    await expect(failed).rejects.toThrow('the catalog is unreachable')
    // The exclusive create found the key free; the empty file it made is gone.
    expect(() => readFileSync(join(storeDir, key))).toThrow()
    // A claim gone before the send: nothing is written, and the key reads as taken.
    expect(await localUploadCreateOnly(storeDir, key, encode('scan'), async () => false)).toBe(
      'taken'
    )
    expect(() => readFileSync(join(storeDir, key))).toThrow()
  })
  test('on a local disk, a lost claim never removes a file a newer writer moved onto the key', async () => {
    const key = 'unknown-outcome/local/moved-over.txt'
    const answer = await localUploadCreateOnly(storeDir, key, encode('scan'), async () => {
      // The claim went stale; a newer writer's staged file replaced the empty one.
      await Bun.write(join(storeDir, `${key}.next`), 'newer')
      renameSync(join(storeDir, `${key}.next`), join(storeDir, key))
      return false
    })

    expect(answer).toBe('taken')
    expect(readFileSync(join(storeDir, key), 'utf8')).toBe('newer')
  })

  test('bytes sent once the claim was taken away (a delete, an erasure) owe their key', async () => {
    await seedUploader()
    const key = 'unknown-outcome/s3/claim-erased.txt'
    const objects = new Map<string, string>()
    // The claim's row goes (an erasure of its uploader) while the PUT is on its way.
    const erasing: S3ConditionalPut = async (url, init) => {
      const files = fileStorageMetadataTable()
      await getDb().delete(files).where(eq(files.key, key))
      return fakeS3(objects, true).put(url, init)
    }

    const refused = await failureOf(s3CreateOnly(key, objects, erasing))

    expect(isStorageKeyTaken(refused)).toBe(true)
    expect(objects.get(key)).toBe('scan')
    expect(await owedEntriesAmong(getDb(), [key])).toMatchObject([
      { key, store: 's3:create-only-test' },
    ])
  })

  test('a write that fails once its claim was taken away and swept still owes its key', async () => {
    await seedUploader()
    const key = 'unknown-outcome/s3/claim-erased-then-reset.txt'
    const objects = new Map<string, string>()
    const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })

    const refused = await failureOf(
      s3CreateOnly(key, objects, erasedThen(key, objects, reset, true))
    )

    expect(storeErrorLabelOf(refused)).toBe('ECONNRESET')
    expect(await owedEntriesAmong(getDb(), [key])).toMatchObject([
      { key, store: 's3:create-only-test', notBefore: null },
    ])
  })

  test('a write whose deadline gave up once its claim was taken away owes its key with the wait', async () => {
    await seedUploader()
    const key = 'unknown-outcome/s3/claim-erased-then-abandoned.txt'
    const objects = new Map<string, string>()
    const aborted = new DOMException('The operation was aborted.', 'AbortError')

    const before = Date.now()
    const refused = await failureOf(
      s3CreateOnly(key, objects, erasedThen(key, objects, aborted, false))
    )
    const after = Date.now()

    expect(storeErrorLabelOf(refused)).toBe('AbortError')
    // The erasure's debt now waits for the abandoned request, as it would have been owed itself.
    const [entry] = await owedEntriesAmong(getDb(), [key])
    expect(entry).toMatchObject({ key, store: 's3:create-only-test' })
    const wait = entry?.notBefore?.getTime() ?? 0
    expect(wait).toBeGreaterThanOrEqual(before + ABANDONED_UPLOAD_WAIT_MS)
    expect(wait).toBeLessThanOrEqual(after + ABANDONED_UPLOAD_WAIT_MS)
  })
})
