/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { StorageError, UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  fileStorageMetadataTable,
  owedObjectDeletesTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { readFileMetadata } from './bytea-adapter'
import { claimProviderOf, sentMarkerOf } from './catalog-claim'
import { insertFileMetadataOnly } from './catalog-guards'
import { deleteBytesUnlessHeld } from './owed-delete-guard'
import {
  keepsBytesOutsideCatalog,
  owesBytesOnRemoval,
  removeCatalogRowOwingBytes,
  retryOwedDeletes,
  settleOwedDeletes,
} from './owed-deletes'
import { clearOwedDelete, oweByteDeletes, owedEntriesAmong, owedKeysAmong } from './owed-ledger'
import { storeErrorLabel } from './storage-attempt'

/**
 * The ledger of owed byte deletes, against a real catalog (SQLite) and a
 * fault-injected store: an entry clears only when the store confirms the
 * delete or finds nothing there, and a refusal leaves it owed, however many
 * times it is refused.
 */

let tempDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-owed-deletes-'))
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

/** A store whose bytes are a set of keys, refusing the first `refusals` deletes. */
const faultyStore = (keys: readonly string[], refusals: number) => {
  const held = new Set(keys)
  let refused = 0
  const deleteBytes = (key: string): Effect.Effect<void, StorageError> =>
    Effect.suspend(() => {
      if (refused < refusals) {
        refused += 1
        return Effect.fail(
          new StorageError({
            cause: Object.assign(new Error(`EISDIR: illegal operation, unlink '/data/${key}'`), {
              code: 'EISDIR',
            }),
          })
        )
      }
      held.delete(key)
      return Effect.void
    })
  return { held, deleteBytes }
}

const silent = (): void => undefined

/** The local store these tests delete on. */
const localStore = {
  caseInsensitive: false,
  provider: 'local',
  identity: recordedStoreIdentity('local:/srv/owed-test'),
}

/** The store these tests run on: the identity its owed deletes carry. */
const HERE = recordedStoreIdentity('local:/srv/owed-test')

describe('retryOwedDeletes — a fault-injected store', () => {
  test('a refused delete stays owed; the retry that succeeds clears it', async () => {
    const key = 'uploads/7f3c/passport-scan.pdf'
    await oweByteDeletes(getDb(), HERE, [key], { organizationId: null })
    const store = faultyStore([key], 1)

    const first = await Effect.runPromise(
      retryOwedDeletes(getDb(), HERE, store.deleteBytes, silent)
    )
    expect(first).toMatchObject({ cleared: 0, owed: 1, error: 'EISDIR' })
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
    expect(store.held.has(key)).toBe(true)

    const second = await Effect.runPromise(
      retryOwedDeletes(getDb(), HERE, store.deleteBytes, silent)
    )
    expect(second).toMatchObject({ cleared: 1, owed: 0 })
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
    expect(store.held.has(key)).toBe(false)
  })

  test('a delete that finds nothing there clears the entry', async () => {
    const key = 'uploads/91ab/already-gone.pdf'
    await oweByteDeletes(getDb(), HERE, [key], { organizationId: null })
    // The store holds nothing at the key: its delete succeeds with nothing to do.
    const store = faultyStore([], 0)
    const outcome = await Effect.runPromise(
      retryOwedDeletes(getDb(), HERE, store.deleteBytes, silent)
    )
    expect(outcome.owed).toBe(0)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })

  test('a delete refused three times stays owed each time; only a confirmed one clears it', async () => {
    const key = 'uploads/c0de/lease-flat-4b.pdf'
    await oweByteDeletes(getDb(), HERE, [key], { organizationId: null })
    const store = faultyStore([key], 3)

    for (const _attempt of [1, 2, 3]) {
      const outcome = await Effect.runPromise(
        retryOwedDeletes(getDb(), HERE, store.deleteBytes, silent)
      )
      expect(outcome.owed).toBe(1)
      expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
    }
    const confirmed = await Effect.runPromise(
      retryOwedDeletes(getDb(), HERE, store.deleteBytes, silent)
    )
    expect(confirmed).toMatchObject({ cleared: 1, owed: 0 })
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
    expect(store.held.has(key)).toBe(false)
  })

  test('a key a live catalog row holds again keeps its bytes, and is no longer owed', async () => {
    const key = 'uploads/5eed/reuploaded.pdf'
    await oweByteDeletes(getDb(), HERE, [key], { organizationId: null })
    await insertFileMetadataOnly(getDb(), {
      key,
      mimeType: 'application/pdf',
      size: 3,
      storageProvider: 'local',
      bucket: 'case-files',
    })
    const store = faultyStore([key], 0)
    await Effect.runPromise(retryOwedDeletes(getDb(), HERE, store.deleteBytes, silent))
    expect(store.held.has(key)).toBe(true)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })

  test('the log line counts what is owed and names neither the key nor the file', async () => {
    const key = 'uploads/beef/medical-note.pdf'
    await oweByteDeletes(getDb(), HERE, [key], { organizationId: null })
    const lines: string[] = []
    await Effect.runPromise(
      retryOwedDeletes(getDb(), HERE, faultyStore([key], 1).deleteBytes, (line) => lines.push(line))
    )
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('1 stored object(s) still owed a delete (EISDIR)')
    expect(lines.join('\n')).not.toContain('medical-note')
    expect(lines.join('\n')).not.toContain('beef')
    await Effect.runPromise(
      retryOwedDeletes(getDb(), HERE, faultyStore([key], 0).deleteBytes, silent)
    )
  })
})

describe('removeCatalogRowOwingBytes', () => {
  test('removes the row and owes its bytes in one step; an absent row owes nothing', async () => {
    const key = 'uploads/abcd/contract.pdf'
    await insertFileMetadataOnly(getDb(), {
      key,
      mimeType: 'application/pdf',
      size: 3,
      storageProvider: 'local',
      bucket: 'case-files',
    })
    const removed = await Effect.runPromise(
      removeCatalogRowOwingBytes(getDb(), localStore, key, 'case-files')
    )
    expect(removed?.token).toBeString()
    expect(await owedEntriesAmong(getDb(), [key])).toEqual([
      { key, store: HERE, token: removed?.token ?? '', notBefore: null },
    ])

    const absent = 'uploads/abcd/never-stored.pdf'
    expect(
      await Effect.runPromise(removeCatalogRowOwingBytes(getDb(), localStore, absent, 'case-files'))
    ).toBeUndefined()
    expect(await owedKeysAmong(getDb(), [absent])).toEqual([])
  })
})

describe('storeErrorLabel', () => {
  test('names the error code along the cause chain, never the message', () => {
    const error = new StorageError({
      cause: Object.assign(new Error("EPERM: operation not permitted, unlink '/srv/a/cv.pdf'"), {
        code: 'EPERM',
      }),
    })
    expect(storeErrorLabel(error)).toBe('EPERM')
  })

  test('falls back to the class name when no code is given', () => {
    expect(storeErrorLabel(new TypeError('cv.pdf'))).toBe('TypeError')
  })
})

describe('keepsBytesOutsideCatalog', () => {
  test('the database-backed provider owes nothing, a claim reads as its provider', () => {
    expect(keepsBytesOutsideCatalog('local')).toBe(true)
    expect(keepsBytesOutsideCatalog('s3')).toBe(true)
    expect(keepsBytesOutsideCatalog('bytea')).toBe(false)
    expect(keepsBytesOutsideCatalog('claim:s3:token')).toBe(true)
    expect(keepsBytesOutsideCatalog('claim:bytea:token')).toBe(false)
  })
})

describe('owesBytesOnRemoval', () => {
  test('a settled row owes its bytes; a claim owes them only once its send is recorded', () => {
    expect(owesBytesOnRemoval('local')).toBe(true)
    expect(owesBytesOnRemoval('s3')).toBe(true)
    expect(owesBytesOnRemoval('bytea')).toBe(false)
    expect(owesBytesOnRemoval(claimProviderOf('s3', 'token'))).toBe(false)
    expect(owesBytesOnRemoval(sentMarkerOf(claimProviderOf('s3', 'token')))).toBe(true)
    expect(owesBytesOnRemoval(sentMarkerOf(claimProviderOf('bytea', 'token')))).toBe(false)
  })

  test('removing a claim that sent nothing owes nothing; one that sent owes its key', async () => {
    const unsent = 'uploads/5e1d/claim-unsent.pdf'
    const sent = 'uploads/5e1d/claim-sent.pdf'
    const marker = claimProviderOf('local', crypto.randomUUID())
    const row = { mimeType: 'application/pdf', size: 3, bucket: UNATTRIBUTED_BUCKET } as const
    await insertFileMetadataOnly(getDb(), { ...row, key: unsent, storageProvider: marker })
    await insertFileMetadataOnly(getDb(), {
      ...row,
      key: sent,
      storageProvider: sentMarkerOf(marker),
    })

    const removedUnsent = await Effect.runPromise(
      removeCatalogRowOwingBytes(getDb(), localStore, unsent, UNATTRIBUTED_BUCKET)
    )
    const removedSent = await Effect.runPromise(
      removeCatalogRowOwingBytes(getDb(), localStore, sent, UNATTRIBUTED_BUCKET)
    )

    expect(removedUnsent).toEqual({})
    expect(removedSent?.token).toBeString()
    expect(await owedKeysAmong(getDb(), [unsent, sent])).toEqual([sent])
  })
})

describe('deleteBytesUnlessHeld — the guard the live stores delete under', () => {
  const foldingStore = { caseInsensitive: true, provider: 'local', identity: HERE } as const

  test('a free key: the bytes go, and no writer can take the key while they do', async () => {
    const key = 'uploads/0a0a/free-key.pdf'
    const attempts: string[] = []
    const outcome = await Effect.runPromise(
      deleteBytesUnlessHeld(getDb(), localStore, key, async () => {
        // A writer arriving mid-delete finds the key held and refuses.
        attempts.push(
          await insertFileMetadataOnly(getDb(), {
            key,
            mimeType: 'application/pdf',
            size: 3,
            storageProvider: claimProviderOf('local', 'writer'),
            bucket: 'case-files',
          })
        )
      })
    )
    expect(outcome).toBe('deleted')
    expect(attempts).toEqual(['taken'])
    // The guard's own hold is gone with the delete.
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
    expect(
      await insertFileMetadataOnly(getDb(), {
        key,
        mimeType: 'application/pdf',
        size: 3,
        storageProvider: 'local',
        bucket: 'case-files',
      })
    ).toBe('written')
  })

  test('a settled row owns the bytes; a claim in flight keeps them, still owed', async () => {
    const settled = 'uploads/1b1b/settled.pdf'
    await insertFileMetadataOnly(getDb(), {
      key: settled,
      mimeType: 'application/pdf',
      size: 3,
      storageProvider: 'local',
      bucket: 'case-files',
    })
    const claimed = 'uploads/1b1b/claimed.pdf'
    await insertFileMetadataOnly(getDb(), {
      key: claimed,
      mimeType: 'application/pdf',
      size: 3,
      storageProvider: claimProviderOf('local', 'in-flight'),
      bucket: 'case-files',
    })
    const deleted: string[] = []
    const run = (key: string) =>
      Effect.runPromise(
        deleteBytesUnlessHeld(getDb(), localStore, key, async () => {
          deleted.push(key)
        })
      )
    expect(await run(settled)).toBe('held')
    expect(await run(claimed)).toBe('busy')
    expect(deleted).toEqual([])
  })

  test('on a store that folds case, a row at another spelling owns the same file', async () => {
    await insertFileMetadataOnly(getDb(), {
      key: 'uploads/2c2c/Brief.txt',
      mimeType: 'text/plain',
      size: 3,
      storageProvider: 'local',
      bucket: 'case-files',
    })
    const deleted: string[] = []
    const run = (store: typeof localStore | typeof foldingStore) =>
      Effect.runPromise(
        deleteBytesUnlessHeld(getDb(), store, 'uploads/2c2c/brief.txt', async () => {
          deleted.push('brief.txt')
        })
      )
    expect(await run(foldingStore)).toBe('held')
    expect(deleted).toEqual([])
    expect(await run(localStore)).toBe('deleted')
    expect(deleted).toEqual(['brief.txt'])
  })
})

describe('settleOwedDeletes — many keys at once', () => {
  test('the keys a store refuses, and one being written, stay owed; every other one is cleared', async () => {
    const keys = Array.from({ length: 205 }, (_, n) => `uploads/5f5f/${String(n)}.pdf`)
    const written = keys[7] ?? ''
    await oweByteDeletes(getDb(), HERE, keys, { organizationId: null })
    await insertFileMetadataOnly(getDb(), {
      key: written,
      mimeType: 'application/pdf',
      size: 3,
      storageProvider: claimProviderOf('local', 'writer'),
      bucket: 'case-files',
    })
    const store = faultyStore(keys, 2)
    const outcome = await Effect.runPromise(
      settleOwedDeletes(getDb(), HERE, keys, store.deleteBytes)
    )
    expect(outcome).toMatchObject({ cleared: 202, owed: 3 })
    const left = await owedKeysAmong(getDb(), keys)
    expect(left).toHaveLength(3)
    expect(left).toContain(written)
    // What stays owed is what the store still holds.
    expect([...store.held].toSorted()).toEqual([...left].toSorted())
    await getDb()
      .delete(fileStorageMetadataTable())
      .where(eq(fileStorageMetadataTable().key, written))
    expect(
      await Effect.runPromise(settleOwedDeletes(getDb(), HERE, keys, store.deleteBytes))
    ).toMatchObject({ cleared: 3, owed: 0 })
  })
})

describe('retryOwedDeletes — a write in flight', () => {
  test('a claim at an owed key keeps the bytes and the entry until it settles or goes', async () => {
    const key = 'uploads/3d3d/in-flight.pdf'
    await oweByteDeletes(getDb(), HERE, [key], { organizationId: null })
    await insertFileMetadataOnly(getDb(), {
      key,
      mimeType: 'application/pdf',
      size: 3,
      storageProvider: claimProviderOf('local', 'writer'),
      bucket: 'case-files',
    })
    const store = faultyStore([key], 0)
    const outcome = await Effect.runPromise(
      retryOwedDeletes(getDb(), HERE, store.deleteBytes, silent)
    )
    expect(outcome).toMatchObject({ owed: 1, error: 'KEY_IN_FLIGHT' })
    expect(store.held.has(key)).toBe(true)
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
  })
})

describe('retryOwedDeletes — a debt owed again during a retry', () => {
  test('a debt owed again while a retry clears it stays owed, with its first date', async () => {
    const key = 'uploads/4e4e/owed-twice.pdf'
    const first = await oweByteDeletes(getDb(), HERE, [key], { organizationId: null })
    const owed = owedObjectDeletesTable()
    const dateOf = async () =>
      (await getDb().select({ createdAt: owed.createdAt }).from(owed).where(eq(owed.key, key)))[0]
        ?.createdAt
    const firstDate = await dateOf()

    // The bytes go; before the retry clears the entry, the key is owed again
    // (the same key removed again by a later delete).
    const reOwed: string[] = []
    await Effect.runPromise(
      retryOwedDeletes(
        getDb(),
        HERE,
        (owedKey) =>
          Effect.promise(async () => {
            if (owedKey !== key) return
            await oweByteDeletes(getDb(), HERE, [key], { organizationId: null })
            reOwed.push(owedKey)
          }),
        silent
      )
    )

    expect(reOwed).toEqual([key])
    // The newer debt is still owed: the retry held the older token.
    const [entry] = await owedEntriesAmong(getDb(), [key])
    expect(entry?.token).toBeString()
    expect(entry?.token).not.toBe(first.get(key))
    expect(await dateOf()).toEqual(firstDate)
    // A clear with the older token changes nothing; with the newer one, it clears.
    await clearOwedDelete(getDb(), key, first.get(key) ?? '')
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
    await clearOwedDelete(getDb(), key, entry?.token ?? '')
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })
})

describe('retryOwedDeletes — a debt owed on another store', () => {
  test("a retry on one store leaves another store's debts untouched, and counts them by store", async () => {
    const elsewhere = 'local:/srv/retired-uploads'
    const key = 'uploads/6f6f/tax-return.pdf'
    await oweByteDeletes(getDb(), elsewhere, [key], { organizationId: null })
    const attempted: string[] = []
    const lines: string[] = []

    const outcome = await Effect.runPromise(
      retryOwedDeletes(
        getDb(),
        HERE,
        (owedKey) =>
          Effect.sync(() => {
            attempted.push(owedKey)
          }),
        (line) => lines.push(line)
      )
    )

    // Nothing was asked of this store for that key, and the debt is still owed there.
    expect(attempted).not.toContain(key)
    expect(outcome.elsewhere).toEqual([{ store: elsewhere, owed: 1 }])
    expect(await owedEntriesAmong(getDb(), [key])).toMatchObject([{ key, store: elsewhere }])
    // The line names the store and its count, never the key or the file.
    // (An earlier test leaves a write in flight on this store: its own line.)
    expect(lines.filter((line) => line.includes('another store'))).toEqual([
      `[storage] 1 stored object(s) owed a delete on another store (${elsewhere}); they are carried out once that store is configured again`,
    ])
    expect(lines.join('\n')).not.toContain('tax-return')
    expect(lines.join('\n')).not.toContain('6f6f')

    // Once that store is configured again, its debt is carried out.
    const home = await Effect.runPromise(
      retryOwedDeletes(getDb(), elsewhere, () => Effect.void, silent)
    )
    expect(home).toMatchObject({ cleared: 1, owed: 0 })
    expect(await owedKeysAmong(getDb(), [key])).toEqual([])
  })

  test('a debt on a store of unknown location is logged as left to the operator, never as carried out later', async () => {
    const unreachable = 's3:unknown-location'
    const key = 'uploads/7a7a/payslip.pdf'
    await oweByteDeletes(getDb(), unreachable, [key], { organizationId: null })
    const lines: string[] = []

    const outcome = await Effect.runPromise(
      retryOwedDeletes(
        getDb(),
        HERE,
        () => Effect.void,
        (line) => lines.push(line)
      )
    )

    expect(outcome.elsewhere).toContainEqual({ store: unreachable, owed: 1 })
    expect(lines.filter((line) => line.includes(unreachable))).toEqual([
      `[storage] 1 stored object(s) owed a delete on a s3 store this server can no longer reach (${unreachable}); they are not carried out automatically: delete them from that store yourself`,
    ])
    expect(lines.join('\n')).not.toContain('configured again')
    expect(lines.join('\n')).not.toContain('payslip')
    expect(lines.join('\n')).not.toContain('7a7a')
    // The debt stays owed: no configured store can clear it.
    expect(await owedEntriesAmong(getDb(), [key])).toMatchObject([{ key, store: unreachable }])
  })
})

/** The time `key`'s owed delete waits for, if any. */
const waitOf = async (key: string): Promise<number | undefined> =>
  (await owedEntriesAmong(getDb(), [key]))[0]?.notBefore?.getTime()

describe('an owed delete that waits for an abandoned upload', () => {
  /** A store of its own, so the waits set here reach no other test's retry. */
  const WAITING = recordedStoreIdentity('local:/srv/owed-wait-test')
  const MINUTE = 60_000

  test('a retry passes over an entry whose time has not come, keeps it owed and counts it', async () => {
    const late = 'uploads/7a7a/passport-scan.pdf'
    const waited = 'uploads/7a7a/proof-of-address.pdf'
    const refused = 'uploads/7a7a/payslip-march.pdf'
    await oweByteDeletes(getDb(), WAITING, [late], {
      organizationId: null,
      notBefore: new Date(Date.now() + 9 * MINUTE),
    })
    await oweByteDeletes(getDb(), WAITING, [waited], {
      organizationId: null,
      notBefore: new Date(Date.now() - 4 * MINUTE),
    })
    await oweByteDeletes(getDb(), WAITING, [refused], { organizationId: null })
    const store = faultyStore([late, waited, refused], 0)
    const lines: string[] = []

    const outcome = await Effect.runPromise(
      retryOwedDeletes(getDb(), WAITING, store.deleteBytes, (line) => lines.push(line))
    )

    expect(outcome).toMatchObject({ cleared: 2, owed: 1, waiting: 1 })
    expect([...store.held]).toEqual([late])
    expect(await owedKeysAmong(getDb(), [late, waited, refused])).toEqual([late])
    // The wait is its own line, and never read as a refusal; other stores have lines of their own.
    expect(lines.filter((line) => line.includes('wait for an upload that timed out'))).toEqual([
      expect.stringContaining('1 stored object(s) owed a delete wait'),
    ])
    expect(lines.some((line) => line.includes('still owed a delete'))).toBe(false)
    expect(lines.join('\n')).not.toContain('passport-scan')
  })

  test('a settle of named keys passes over an entry whose time has not come', async () => {
    const late = 'uploads/7b7b/passport-scan.pdf'
    await oweByteDeletes(getDb(), WAITING, [late], {
      organizationId: null,
      notBefore: new Date(Date.now() + 9 * MINUTE),
    })
    const store = faultyStore([late], 0)

    const outcome = await Effect.runPromise(
      settleOwedDeletes(getDb(), WAITING, [late], store.deleteBytes)
    )

    expect(outcome).toMatchObject({ cleared: 0, owed: 1, waiting: 1 })
    expect([...store.held]).toEqual([late])
    expect(await owedKeysAmong(getDb(), [late])).toEqual([late])
  })

  test('owing a key again keeps the later of the two times; owing it with no wait keeps its wait', async () => {
    const key = 'uploads/7c7c/contract.pdf'
    const first = Date.now() + 10 * MINUTE
    await oweByteDeletes(getDb(), WAITING, [key], {
      organizationId: null,
      notBefore: new Date(first),
    })
    // An erasure owes it with no wait: the abandoned request may still land.
    await oweByteDeletes(getDb(), WAITING, [key], { organizationId: null })
    expect(await waitOf(key)).toBe(first)
    // An earlier time never shortens the wait.
    await oweByteDeletes(getDb(), WAITING, [key], {
      organizationId: null,
      notBefore: new Date(first - 5 * MINUTE),
    })
    expect(await waitOf(key)).toBe(first)
    // A later one extends it.
    await oweByteDeletes(getDb(), WAITING, [key], {
      organizationId: null,
      notBefore: new Date(first + 5 * MINUTE),
    })
    expect(await waitOf(key)).toBe(first + 5 * MINUTE)
  })

  test('a key first owed with no wait takes the wait of a later owe', async () => {
    const key = 'uploads/7d7d/scan.pdf'
    await oweByteDeletes(getDb(), WAITING, [key], { organizationId: null })
    expect(await waitOf(key)).toBeUndefined()
    const wait = Date.now() + 10 * MINUTE
    await oweByteDeletes(getDb(), WAITING, [key], {
      organizationId: null,
      notBefore: new Date(wait),
    })
    expect(await waitOf(key)).toBe(wait)
  })
})
