/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { organizationErasingIn } from '@/domain/errors/organization-erasing-error'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  authOrganizationsTable,
  fileStorageMetadataTable,
  replaceHoldsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { markErasing } from '@/infrastructure/database/organizations/organization-hold'
import { catalogRowValues, type CatalogWrite } from './bytea-adapter'
import { createOnlyOutsideCatalog } from './create-only-write'
import { filesWithinOrganization } from './organization-files'
import { replaceOutsideCatalog } from './replacing-write'
import type { StorageMembers } from '@/application/ports/services/storage-service'

/**
 * The files a server sends for two customers of a studio, one of which is being
 * erased. The store is a list of the keys it was sent bytes for.
 */
const STORE = {
  identity: recordedStoreIdentity('local:studio'),
  provider: 'local',
  caseInsensitive: false,
}
const app = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }

let tempDir = ''
let priorDatabaseUrl: string | undefined
let sent: readonly string[] = []

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-filed-write-'))
  const dbPath = join(tempDir, 'catalog.db')
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  await getDb()
    .insert(authOrganizationsTable())
    .values(['leaving', 'staying'].map((id) => ({ id, name: id, slug: id })))
  await getDb()
    .insert(fileStorageMetadataTable())
    .values([catalogRowValues(file('plan.pdf', 'leaving')), catalogRowValues(file('notice.pdf'))])
  await markErasing({ client: getDb(), dialect: dialectOf('sqlite') }, 'leaving', new Date())
})

beforeEach(() => {
  sent = []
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

const file = (key: string, organizationId?: string): CatalogWrite => ({
  ...{ key, organizationId, mimeType: 'application/pdf', size: 1 },
  ...{ storageProvider: 'local', store: STORE.identity, bucket: 'briefs' },
})

const send = (key: string) => {
  sent = [...sent, key]
}

const createOnly = (catalog: CatalogWrite) =>
  createOnlyOutsideCatalog({
    client: getDb(),
    catalog,
    store: STORE,
    writeBytes: (recordSend) => async () => {
      if (await recordSend()) send(catalog.key)
      return 'written'
    },
  })

const replace = (catalog: CatalogWrite) =>
  replaceOutsideCatalog({
    client: getDb(),
    catalog,
    store: STORE,
    writeBytes: async () => send(catalog.key),
  })

const refused = async (write: Effect.Effect<unknown, unknown>) =>
  organizationErasingIn(await Effect.runPromise(Effect.flip(write)))

const keys = async () => {
  const files = fileStorageMetadataTable()
  const rows = await getDb()
    .select({ key: files.key, organization: files.organizationId })
    .from(files)
  return Object.fromEntries(rows.map((row) => [row.key, row.organization] as const))
}

describe('a file of an organisation whose erasure has begun', () => {
  test('is refused before any byte is sent, new or replaced', async () => {
    const before = await keys()
    expect(await refused(createOnly(file('new.pdf', 'leaving')))).toBe(true)
    expect(await refused(replace(file('new.pdf', 'leaving')))).toBe(true)
    expect(await refused(replace(file('plan.pdf', 'leaving')))).toBe(true)
    // Staff, who work in none: the file replaced is still the organisation's.
    expect(await refused(replace(file('plan.pdf')))).toBe(true)
    expect(sent).toEqual([])
    expect(await keys()).toEqual(before)
    expect(await getDb().select().from(replaceHoldsTable())).toEqual([])
  })

  test('is not made of a file nobody held', async () => {
    const filing = filesWithinOrganization(
      { client: getDb(), dialect: dialectOf('sqlite') },
      {} as StorageMembers
    )
      .fileUnderOrganization(['notice.pdf'])
      .pipe(withinReach(reachOfOrganization(app, { id: 'leaving' })))
    expect(await refused(filing)).toBe(true)
    expect((await keys())['notice.pdf']).toBeNull()
  })

  test('leaves the files of the others, and of nobody, as they were taken', async () => {
    await Effect.runPromise(createOnly(file('logo.pdf', 'staying')))
    await Effect.runPromise(replace(file('sign.pdf', 'staying')))
    await Effect.runPromise(replace(file('notice.pdf')))
    expect(sent).toEqual(['logo.pdf', 'sign.pdf', 'notice.pdf'])
    expect(await keys()).toMatchObject({ 'logo.pdf': 'staying', 'sign.pdf': 'staying' })
  })
})
