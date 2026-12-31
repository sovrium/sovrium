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
import { Effect, Layer } from 'effect'
import { AdminBucketFilesRepository } from '@/application/ports/repositories/buckets/admin-bucket-files-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { catalogRowValues } from '@/infrastructure/storage/bytea-adapter'
import { claimProviderOf } from '@/infrastructure/storage/catalog-claim'
import { AdminBucketFilesRepositoryLive } from './admin-bucket-files-repository-live'
import type { App } from '@/domain/models/app'

/**
 * A replacing write's claim — a catalog row whose bytes are not stored yet —
 * is not a file: the console's listings and every total it shows leave it out
 * until it settles. Pinned against a real SQLite catalog.
 */

const row = (key: string, size: number, storageProvider: string) =>
  catalogRowValues({ key, mimeType: 'text/plain', size, storageProvider, bucket: 'handovers' })

let tempDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-bucket-files-'))
  const dbPath = join(tempDir, 'catalog.db')
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  await getDb()
    .insert(fileStorageMetadataTable())
    .values([
      row('handovers/rota.txt', 10, 'local'),
      row('handovers/pending.txt', 1000, claimProviderOf('local', 'in-flight-writer')),
    ])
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

const read = <A>(
  use: (
    repo: Effect.Success<typeof AdminBucketFilesRepository>
  ) => Effect.Effect<A, unknown, OrganizationBoundary>,
  reach: OrganizationReach = NEUTRAL_REACH
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* AdminBucketFilesRepository)
    }).pipe(
      withinReach(reach),
      Effect.provide(
        Layer.provide(
          AdminBucketFilesRepositoryLive,
          Layer.succeed(Database, Database.of({ client: getDb(), dialect: dialectOf('sqlite') }))
        )
      )
    )
  )

describe('the console bucket reads leave a claimed row out', () => {
  test('the listing and the bucket total', async () => {
    const scope = { bucket: 'handovers' }
    const rows = await read((repo) =>
      repo.listFiles({ scope, sort: 'filename', order: 'asc', limit: 10 })
    )
    expect(rows.map((row) => row.key)).toEqual(['handovers/rota.txt'])
    expect(await read((repo) => repo.sumTotalBytes(scope))).toBe(10)
  })

  test('the per-bucket usage', async () => {
    expect(await read((repo) => repo.usageByBucket)).toEqual([
      { bucket: 'handovers', fileCount: 1, totalBytes: 10 },
    ])
  })

  test('the overview totals and the upload series', async () => {
    const since = new Date(Date.now() - 60_000)
    const to = new Date(Date.now() + 60_000)
    expect(await read((repo) => repo.summariseCatalog)).toEqual({ files: 1, bytes: 10 })
    expect(await read((repo) => repo.summariseUploadsBetween({ from: since, to }))).toEqual({
      files: 1,
      bytes: 10,
    })
    const uploads = await read((repo) => repo.listUploadsSince(since))
    expect(uploads.map((upload) => upload.size)).toEqual([10])
  })
})

/** The keys of the briefs a caller of `reach` lists. */
const listed = async (reach: OrganizationReach) => {
  const rows = await read(
    (repo) =>
      repo.listFiles({
        scope: { bucket: 'briefs' },
        sort: 'filename',
        order: 'asc',
        limit: 10,
      }),
    reach
  )
  return rows.map((file) => file.key)
}

/** One brief of the catalog, filed under an organisation or under none. */
const brief = (key: string, organizationId?: string) =>
  catalogRowValues({
    key,
    mimeType: 'text/plain',
    size: 1,
    storageProvider: 'local',
    bucket: 'briefs',
    organizationId,
  })

describe('the files a caller of one organisation lists', () => {
  const app = { auth: { organizations: {} }, tables: [] } as unknown as App
  beforeAll(async () => {
    await getDb()
      .insert(fileStorageMetadataTable())
      .values([brief('hers.txt', 'org-a'), brief('theirs.txt', 'org-b'), brief('nobodys.txt')])
  })

  test('are her organisation’s alone, and every one for staff', async () => {
    expect(await listed(reachOfOrganization(app, { id: 'org-a' }))).toEqual(['hers.txt'])
    expect(await listed(reachOfStaff(app))).toEqual(['hers.txt', 'nobodys.txt', 'theirs.txt'])
  })

  test('are the ones every figure counts for her', async () => {
    const since = new Date(Date.now() - 60_000)
    const to = new Date(Date.now() + 60_000)
    const figures = async (reach: OrganizationReach) => ({
      bucket: await read((repo) => repo.sumTotalBytes({ bucket: 'briefs' }), reach),
      usage: (await read((repo) => repo.usageByBucket, reach)).find(
        ({ bucket }) => bucket === 'briefs'
      )?.fileCount,
      stored: (await read((repo) => repo.summariseCatalog, reach)).files,
      added: (await read((repo) => repo.summariseUploadsBetween({ from: since, to }), reach)).files,
      series: (await read((repo) => repo.listUploadsSince(since), reach)).length,
    })
    // Staff also count the file of the other bucket this catalog holds.
    const whole = { bucket: 3, usage: 3, stored: 4, added: 4, series: 4 }
    expect(await figures(reachOfOrganization(app, { id: 'org-a' }))).toEqual({
      bucket: 1,
      usage: 1,
      stored: 1,
      added: 1,
      series: 1,
    })
    expect(await figures(reachOfNobody(app))).toEqual({
      bucket: 0,
      usage: undefined,
      stored: 0,
      added: 0,
      series: 0,
    })
    expect(await figures(reachOfStaff(app))).toEqual(whole)
    expect(await figures(NEUTRAL_REACH)).toEqual(whole)
  })

  test('are all of them in an app serving no organisations', async () => {
    expect(await listed(NEUTRAL_REACH)).toEqual(['hers.txt', 'nobodys.txt', 'theirs.txt'])
  })
})

/** One file a page of the contracts bucket, but those of `exceptFolders`. */
const page = (exceptFolders?: readonly string[], cursor?: { value: string; id: string }) =>
  read((repo) =>
    repo.listFiles({
      scope: { bucket: 'contracts' },
      ...{ sort: 'filename', order: 'asc', limit: 1 },
      ...{ exceptFolders, cursor },
    })
  )

const inContracts = (key: string) => ({ ...brief(key), bucket: 'contracts' })

describe('a listing leaving folders out', () => {
  beforeAll(async () => {
    await getDb()
      .insert(fileStorageMetadataTable())
      .values([
        inContracts('annex.txt'),
        inContracts('signature-evidence/requests/r-1/signed.pdf'),
        inContracts('Signature-Evidence/e-1.png'),
        inContracts('zoning.txt'),
      ])
  })

  test('names none of their files, in any letter case, and pages over the others alone', async () => {
    const first = await page(['signature-evidence/'])
    expect(first.map((file) => file.key)).toEqual(['annex.txt', 'zoning.txt'])
    const cursor = { value: 'annex.txt', id: first[0]?.id ?? '' }
    const last = await page(['signature-evidence/'], cursor)
    expect(last.map((file) => file.key)).toEqual(['zoning.txt'])
  })

  test('names them all when none is left out', async () => {
    const names = (await page()).map((file) => file.key)
    expect(names).toEqual(['annex.txt', 'Signature-Evidence/e-1.png'])
  })
})
