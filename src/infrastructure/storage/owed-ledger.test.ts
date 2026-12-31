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
import { Effect } from 'effect'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  oweByteDeletes,
  owedEntriesOn,
  owedKeysOf,
  owedPerStore,
  removeOwedEntries,
} from './owed-ledger'
import { rekeyStoreRecords } from './store-rekey'

/**
 * The ledger reads and the removal `sovrium storage forget-owed` runs:
 * counts per store, largest first; one store's entries; and a removal of
 * exactly the entries read, which a delete owed again since survives.
 */

let tempDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-owed-ledger-'))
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

const RETIRED = 's3:minio.example.com/proofs-2025'
const HOME = 'local:/srv/studio/uploads'

describe('the owed-deletes ledger, as an operator trims it', () => {
  test('counts the deletes owed per store, the largest count first', async () => {
    await oweByteDeletes(getDb(), HOME, ['proofs/a.jpg'], { organizationId: null })
    await oweByteDeletes(getDb(), RETIRED, ['proofs/b.jpg', 'proofs/c.jpg'], {
      organizationId: null,
    })
    expect(await owedPerStore(getDb())).toEqual([
      { store: RETIRED, owed: 2 },
      { store: HOME, owed: 1 },
    ])
    expect((await owedEntriesOn(getDb(), RETIRED)).map((entry) => entry.key).toSorted()).toEqual([
      'proofs/b.jpg',
      'proofs/c.jpg',
    ])
  })

  test('removes exactly the entries it read; a delete owed again since stays', async () => {
    const read = await owedEntriesOn(getDb(), RETIRED)
    // Owed again after the read: a newer token.
    await oweByteDeletes(getDb(), RETIRED, ['proofs/c.jpg'], { organizationId: null })
    expect(await removeOwedEntries(getDb(), read)).toBe(1)
    expect((await owedEntriesOn(getDb(), RETIRED)).map((entry) => entry.key)).toEqual([
      'proofs/c.jpg',
    ])
    expect((await owedEntriesOn(getDb(), HOME)).length).toBe(1)
  })
  test('a delete owed for a file of an organisation is found by it, on every store', async () => {
    await oweByteDeletes(getDb(), HOME, ['briefs/a.pdf'], { organizationId: 'org-a' })
    await oweByteDeletes(getDb(), RETIRED, ['briefs/b.pdf'], { organizationId: 'org-a' })
    await oweByteDeletes(getDb(), HOME, ['briefs/c.pdf'], { organizationId: 'org-ab' })
    const owed = await owedKeysOf(getDb(), 'org-a')
    expect(owed.toSorted((a, b) => a.key.localeCompare(b.key))).toEqual([
      { key: 'briefs/a.pdf', store: HOME },
      { key: 'briefs/b.pdf', store: RETIRED },
    ])
    expect(await owedKeysOf(getDb(), 'org-none')).toEqual([])
  })
  test('owed again for nobody, a delete keeps whose file it was; an organisation named later takes its place', async () => {
    const owners = async (key: string) =>
      (
        await Promise.all(
          ['org-k', 'org-l'].map(async (organization) =>
            (await owedKeysOf(getDb(), organization)).some((entry) => entry.key === key)
              ? [organization]
              : []
          )
        )
      ).flat()
    const key = 'briefs/kept.pdf'
    await oweByteDeletes(getDb(), HOME, [key], { organizationId: 'org-k' })
    await oweByteDeletes(getDb(), HOME, [key], { organizationId: null })
    expect(await owners(key)).toEqual(['org-k'])
    await oweByteDeletes(getDb(), HOME, [key], { organizationId: 'org-l' })
    expect(await owners(key)).toEqual(['org-l'])
  })
  test('a store taking another name keeps whose files the deletes are owed for', async () => {
    const [before, after] = ['local:/srv/before', 'local:/srv/after']
    await oweByteDeletes(getDb(), before, ['r/1.pdf', 'r/2.pdf'], { organizationId: 'org-r' })
    await oweByteDeletes(getDb(), after, ['r/2.pdf'], { organizationId: null })
    await rekeyStoreRecords(getDb(), { from: before, to: after, files: false })
    expect((await owedKeysOf(getDb(), 'org-r')).map(({ store }) => store)).toEqual([after, after])
  })
})
