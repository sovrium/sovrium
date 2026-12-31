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
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  fileStorageMetadataTable,
  replaceHoldsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { withDbQueryCount } from '@/infrastructure/telemetry/db-query-counter'
import { catalogRowValues, readFileMetadata } from './bytea-adapter'
import { claimProviderOf, CLAIM_STALE_AFTER_MS, sentMarkerOf } from './catalog-claim'
import { deleteBytesUnlessHeld } from './owed-delete-guard'
import { owedKeysAmong } from './owed-ledger'

/**
 * What the guard costs, and what it releases on the way: a stale claim AT the
 * key is in its way and is released (owing its sent bytes), while a free key
 * pays for no stale release at all. Against a real catalog (SQLite).
 */

let tempDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-owed-delete-guard-'))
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

const HERE = recordedStoreIdentity('local:/srv/guard-test')
const localStore = { caseInsensitive: false, provider: 'local', identity: HERE } as const
const STALE_AGE_MS = CLAIM_STALE_AFTER_MS + 60_000

/** The guarded delete of `key`, recording the keys whose bytes it deleted. */
const guardedDelete = (key: string, deleted: string[]) =>
  Effect.runPromise(
    deleteBytesUnlessHeld(getDb(), localStore, key, async () => {
      deleted.push(key)
    })
  )

describe('deleteBytesUnlessHeld — the stale release, only when the key is taken', () => {
  test('a free key costs three statements: take the claim, look for a spelling, release it', async () => {
    const key = 'uploads/3d3d/free.pdf'
    const deleted: string[] = []
    const { value, count } = await withDbQueryCount(() => guardedDelete(key, deleted))
    expect(value).toBe('deleted')
    expect(deleted).toEqual([key])
    expect(count).toBe(3)
  })

  test('a stale hold at a free key blocks nothing, and is left to the owed-delete sweep', async () => {
    const key = 'uploads/4e4e/held-long-ago.pdf'
    await getDb()
      .insert(replaceHoldsTable())
      .values({
        ...{ token: crypto.randomUUID(), key, store: HERE, bucket: 'case-files', sent: false },
        createdAt: new Date(Date.now() - STALE_AGE_MS),
      })
    const deleted: string[] = []
    expect(await guardedDelete(key, deleted)).toBe('deleted')
    expect(deleted).toEqual([key])
    const holds = replaceHoldsTable()
    expect(await getDb().select().from(holds).where(eq(holds.key, key))).toHaveLength(1)
  })

  test('a stale claim at the key is released, its sent bytes owed, and the delete goes ahead', async () => {
    const key = 'uploads/5f5f/dead-writer.pdf'
    await getDb()
      .insert(fileStorageMetadataTable())
      .values({
        ...catalogRowValues({
          key,
          mimeType: 'application/pdf',
          size: 3,
          storageProvider: sentMarkerOf(claimProviderOf('local', 'dead-writer')),
          bucket: 'case-files',
        }),
        createdAt: new Date(Date.now() - STALE_AGE_MS),
      })
    const deleted: string[] = []
    expect(await guardedDelete(key, deleted)).toBe('deleted')
    expect(deleted).toEqual([key])
    // The dead writer's claim is gone, and so is the guard's own.
    expect(await readFileMetadata(getDb(), key)).toBeUndefined()
    expect(await owedKeysAmong(getDb(), [key])).toEqual([key])
  })

  test('a live claim at the key still keeps the bytes, still owed', async () => {
    const key = 'uploads/6a6a/in-flight.pdf'
    await getDb()
      .insert(fileStorageMetadataTable())
      .values(
        catalogRowValues({
          key,
          mimeType: 'application/pdf',
          size: 3,
          storageProvider: claimProviderOf('local', 'live-writer'),
          bucket: 'case-files',
        })
      )
    const deleted: string[] = []
    expect(await guardedDelete(key, deleted)).toBe('busy')
    expect(deleted).toEqual([])
  })
})
