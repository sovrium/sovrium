/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  AdminBucketFilesDatabaseError,
  AdminBucketFilesRepository,
} from '@/application/ports/repositories/buckets/admin-bucket-files-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { LoggerSilent } from '@/infrastructure/logging/logger'
import { buildBucketItems, buildOverviewTotals } from './buckets-read-projection'

/**
 * The storage overview's totals are one count-and-sum read of the catalog: the
 * store is never listed, however large it is, and an object the app did not
 * store (no catalog row) is never counted.
 */

const app = { name: 'storage-desk', buckets: [{ name: 'invoices' }] }

/** A store whose every read fails the test: the overview must not reach it. */
const untouchableStore = Layer.succeed(
  StorageService,
  StorageService.of({
    fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
    upload: () => Effect.die('unexpected upload'),
    downloadBounded: () => Effect.die('unexpected downloadBounded'),
    delete: () => Effect.die('unexpected delete'),
    deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
    getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
    getMetadata: () => Effect.die('unexpected getMetadata'),
    objectIdentity: () => Effect.die('unexpected objectIdentity'),
    hashObject: () => Effect.die('unexpected hashObject'),
    statObject: () => Effect.die('unexpected statObject'),
    findOtherSpelling: () => Effect.die('unexpected findOtherSpelling'),
    list: () => Effect.die('the overview totals must never list the store'),
    listPage: () => Effect.die('the overview totals must never list the store'),
    catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
    catalogFacts: () => Effect.die('unexpected catalogFacts'),
    getTotalBytes: Effect.die('the overview totals must never sum the store'),
  })
)

const catalogReading = (
  summary: Effect.Effect<
    { readonly files: number; readonly bytes: number },
    AdminBucketFilesDatabaseError
  >
) =>
  Layer.succeed(
    AdminBucketFilesRepository,
    AdminBucketFilesRepository.of({
      listFiles: () => Effect.die('unexpected listFiles'),
      sumTotalBytes: () => Effect.die('unexpected sumTotalBytes'),
      usageByBucket: Effect.die('unexpected usageByBucket'),
      listRecordAttachmentLinks: () => Effect.die('unexpected listRecordAttachmentLinks'),
      listUploadsSince: () => Effect.die('unexpected listUploadsSince'),
      summariseCatalog: summary,
      summariseUploadsBetween: () => Effect.die('unexpected summariseUploadsBetween'),
    })
  )

const totalsWith = (catalog: Layer.Layer<AdminBucketFilesRepository>) =>
  Effect.runPromise(
    buildOverviewTotals(app).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provide(Layer.mergeAll(catalog, untouchableStore, LoggerSilent))
    )
  )

const ORIGINAL = {
  provider: process.env['STORAGE_PROVIDER'],
  directory: process.env['STORAGE_LOCAL_DIRECTORY'],
}

beforeEach(() => {
  process.env['STORAGE_PROVIDER'] = 'local'
  process.env['STORAGE_LOCAL_DIRECTORY'] = '/var/lib/sovrium/storage'
})

afterEach(() => {
  for (const [name, value] of [
    ['STORAGE_PROVIDER', ORIGINAL.provider],
    ['STORAGE_LOCAL_DIRECTORY', ORIGINAL.directory],
  ] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

describe('buildOverviewTotals — the catalog, never the store', () => {
  test('files and bytes are the catalog count and sum, and the store is never read', async () => {
    const totals = await totalsWith(catalogReading(Effect.succeed({ files: 3, bytes: 5248 })))

    expect(totals).toEqual({
      buckets: 2,
      files: 3,
      totalBytes: 5248,
      by_provider: { s3: 0, local: 2, bytea: 0 },
    })
  })

  test('a catalog that cannot be read reports zero files, and still never lists the store', async () => {
    const down = Effect.fail(new AdminBucketFilesDatabaseError({ cause: 'catalog unreachable' }))

    const totals = await totalsWith(catalogReading(down))

    expect(totals.files).toBe(0)
    expect(totals.totalBytes).toBe(0)
    expect(totals.buckets).toBe(2)
  })
})

/** A catalog answering per-bucket usage with no rows, failing every other read. */
const emptyUsage = Layer.succeed(
  AdminBucketFilesRepository,
  AdminBucketFilesRepository.of({
    listFiles: () => Effect.die('unexpected listFiles'),
    sumTotalBytes: () => Effect.die('unexpected sumTotalBytes'),
    usageByBucket: Effect.succeed([]),
    listRecordAttachmentLinks: () => Effect.die('unexpected listRecordAttachmentLinks'),
    listUploadsSince: () => Effect.die('unexpected listUploadsSince'),
    summariseCatalog: Effect.die('unexpected summariseCatalog'),
    summariseUploadsBetween: () => Effect.die('unexpected summariseUploadsBetween'),
  })
)

const labelsIn = async (language: 'en' | 'fr') =>
  (
    await Effect.runPromise(
      buildBucketItems(app, language).pipe(
        withinReach(NEUTRAL_REACH),
        Effect.provide(Layer.mergeAll(emptyUsage, untouchableStore, LoggerSilent))
      )
    )
  ).map(({ name, label }) => [name, label])

describe('buildBucketItems — labels in the console language', () => {
  test('the built-in bucket reads System for an English operator', async () => {
    expect(await labelsIn('en')).toEqual([
      ['system', 'System'],
      ['invoices', 'Invoices'],
    ])
  })

  test('the built-in bucket reads Système for a French operator; a declared one keeps its readable name', async () => {
    expect(await labelsIn('fr')).toEqual([
      ['system', 'Système'],
      ['invoices', 'Invoices'],
    ])
  })
})
