/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  StorageError,
  StorageService,
  storageObjectNotFound,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { readStoredObjectOwner, storeBucketFile } from './bucket-file-programs'
import type { UploadTarget } from '@/application/ports/services/storage-service'

type Metadata = Effect.Success<ReturnType<Effect.Success<typeof StorageService>['getMetadata']>>

/**
 * A storage that records every upload's target and answers the catalog read
 * with `metadata`. The ownership invariant has two halves this file
 * pins at the port: every upload through the bucket program names its writer,
 * and the owner the delete/overwrite gate reads is the one the catalog records.
 */
const fakeStorage = (metadata: Effect.Effect<Metadata, StorageError>) => {
  const uploads: UploadTarget[] = []
  const service = StorageService.of({
    fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
    upload: (_key, _content, _mimeType, target) =>
      Effect.sync(() => {
        uploads.push(target)
      }),
    downloadBounded: () => Effect.die('unexpected downloadBounded'),
    delete: () => Effect.die('unexpected delete'),
    deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
    getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
    getMetadata: () => metadata,
    list: () => Effect.die('unexpected list'),
    objectIdentity: () => Effect.die('unexpected objectIdentity'),
    hashObject: () => Effect.die('unexpected hashObject'),
    statObject: () => Effect.die('unexpected statObject'),
    findOtherSpelling: () => Effect.succeedNone,
    listPage: () => Effect.die('unexpected listPage'),
    catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
    catalogFacts: () => Effect.die('unexpected catalogFacts'),
    getTotalBytes: Effect.die('unexpected getTotalBytes'),
  })
  return { uploads, service }
}

const META: Metadata = {
  key: 'invoice.pdf',
  contentType: 'application/pdf',
  size: 3,
  lastModified: '2026-10-06T10:00:00.000Z',
  bucket: 'attachments',
}

const run = <A, E>(
  program: Effect.Effect<A, E, StorageService | OrganizationBoundary>,
  service: StorageService['Service']
) =>
  Effect.runPromise(
    Effect.result(
      program.pipe(withinReach(NEUTRAL_REACH), Effect.provideService(StorageService, service))
    )
  )

describe('storeBucketFile', () => {
  test('hands the storage port the bucket AND the person behind the write', async () => {
    const { uploads, service } = fakeStorage(Effect.succeed(META))
    await run(
      storeBucketFile({
        key: 'invoice.pdf',
        content: new Uint8Array([1, 2, 3]),
        mimeType: 'application/pdf',
        bucket: 'attachments',
        uploadedById: 'user-anna',
      }),
      service
    )
    expect(uploads).toEqual([{ bucket: 'attachments', uploadedById: 'user-anna' }])
  })
})

describe('readStoredObjectOwner', () => {
  test('answers the uploader the catalog records', async () => {
    const { service } = fakeStorage(Effect.succeed({ ...META, uploadedBy: 'user-anna' }))
    const result = await run(
      readStoredObjectOwner({ key: 'invoice.pdf', bucket: 'attachments' }),
      service
    )
    expect(result._tag === 'Success' && result.success).toEqual({
      stored: true,
      uploadedBy: 'user-anna',
    })
  })

  test('an object with no recorded uploader is stored and owned by nobody', async () => {
    const { service } = fakeStorage(Effect.succeed(META))
    const result = await run(
      readStoredObjectOwner({ key: 'invoice.pdf', bucket: 'attachments' }),
      service
    )
    expect(result._tag === 'Success' && result.success).toEqual({
      stored: true,
      uploadedBy: undefined,
    })
  })

  test('a key the bucket does not hold is not stored', async () => {
    const { service } = fakeStorage(
      Effect.fail(new StorageError({ cause: storageObjectNotFound('invoice.pdf') }))
    )
    const result = await run(
      readStoredObjectOwner({ key: 'invoice.pdf', bucket: 'attachments' }),
      service
    )
    expect(result._tag === 'Success' && result.success).toEqual({ stored: false })
  })

  test('an unreadable catalog is a failure, never "nobody owns it"', async () => {
    const { service } = fakeStorage(Effect.fail(new StorageError({ cause: 'connection reset' })))
    const result = await run(
      readStoredObjectOwner({ key: 'invoice.pdf', bucket: 'attachments' }),
      service
    )
    expect(result._tag).toBe('Failure')
  })
})
