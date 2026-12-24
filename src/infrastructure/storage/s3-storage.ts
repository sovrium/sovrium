/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  StorageService,
  storageObjectNotFound,
  uploadContentSize,
  uploadTargetParts,
} from '@/application/ports/services/storage-service'
import { s3StoreIdentity } from '@/domain/kernel/identity/store-identity'
import { logWarning } from '@/infrastructure/logging/logger'
import { boundedDownload } from './bounded-read'
import { type CatalogWrite } from './bytea-adapter'
import { isClaimed, withoutClaimedKeys } from './catalog-claim'
import {
  assertBucketBinding,
  catalogBucketsOf,
  catalogFactsOf,
  findOtherSpellingIn,
  getMetadataFromCatalog,
  withSpellingLock,
} from './catalog-guards'
import { catalogueStoredBytes } from './catalog-totals'
import { createOnlyOutsideCatalog } from './create-only-write'
import { deleteBytesUnlessHeld, keyInFlight } from './owed-delete-guard'
import { deleteOwedBytes, removeCatalogRowOwingBytes } from './owed-deletes'
import { replaceOutsideCatalog } from './replacing-write'
import {
  createS3Client,
  s3Delete,
  s3GetSignedUrl,
  s3Upload,
  s3UploadCreateOnly,
} from './s3-adapter'
import { s3DownloadWithin, s3HashObject } from './s3-bounded-download'
import { s3List, s3ListPage } from './s3-listing'
import { warnIfS3BucketUnreachable } from './s3-reachability'
import { attemptStorage, toStorageError } from './storage-attempt'
import { absentWhileClaimed, s3ObjectIdentity } from './stored-object-identity'
import { s3StoredSize, storedObjectSize } from './stored-object-size'
import type { OwingStore } from './store-identity'
import type { BucketBinding } from '@/application/ports/services/storage-service'
import type { S3StorageEnvConfig } from '@/domain/models/process-env/storage/storage'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Unwrap an S3 listing result, warning when the walk was truncated.
 *
 * The `StorageService` port answers `readonly string[]` / `number`, and
 * widening it to carry a truncation flag would ripple through every quota and
 * dashboard caller for a condition that needs 100 000 objects in one bucket to
 * arise. But dropping the flag silently is what the pre-pagination adapter
 * already did, and the whole point of following `ContinuationToken` was to
 * stop under-reporting without saying so. A warning keeps the port stable
 * while leaving the operator a record that the figure is a lower bound.
 */
const unwrapS3Listing = <A>(value: A, truncated: boolean, operation: string, bucket: string): A => {
  if (truncated) {
    logWarning(
      `[storage] s3 ${operation} truncated at the page ceiling for bucket "${bucket}" — the reported value is a lower bound, not the bucket total`
    )
  }
  return value
}

/**
 * The configured object store: it keeps letter case (normalisation is compared
 * on every store), and its deletes are owed on its endpoint host and bucket.
 */
const s3StoreOf = (config: S3StorageEnvConfig): OwingStore => ({
  caseInsensitive: false,
  provider: 's3',
  identity: s3StoreIdentity(config.endpoint, config.bucket),
})

/** The S3 provider's `upload`: bytes in `s3Bucket`, then the catalog row. */
const s3StorageUpload =
  (
    catalog: PortableDb,
    client: Bun.S3Client,
    s3Bucket: string,
    store: OwingStore
  ): StorageService['Service']['upload'] =>
  (key, content, mimeType, target) => {
    const { bucket, uploadedById, generatedBy, mode, filename } = uploadTargetParts(target)
    const recorded: CatalogWrite = {
      key,
      mimeType,
      size: uploadContentSize(content),
      storageProvider: 's3',
      bucket,
      uploadedById,
      generatedBy,
      ...(filename === undefined ? {} : { filename }),
      store: store.identity,
    }
    const params = { client, bucket: s3Bucket, key, content, mimeType }
    const write =
      mode === 'create-only'
        ? createOnlyOutsideCatalog({
            client: catalog,
            catalog: recorded,
            store,
            writeBytes: (recordSend) => s3UploadCreateOnly({ ...params, recordSend }),
          })
        : replaceOutsideCatalog({
            client: catalog,
            catalog: recorded,
            store,
            writeBytes: s3Upload(params),
          })
    return write.pipe(withSpellingLock(key))
  }

/** The S3 provider's read of an object's bytes, bounded, checking the binding. */
const s3Reads = (
  catalog: PortableDb,
  client: Bun.S3Client,
  s3Bucket: string
): Pick<StorageService['Service'], 'downloadBounded'> => ({
  downloadBounded: (key: string, bucket: BucketBinding, maxBytes: number) =>
    assertBucketBinding(catalog, key, bucket).pipe(
      Effect.andThen(
        boundedDownload(key, maxBytes, s3DownloadWithin(client, s3Bucket, key, maxBytes))
      )
    ),
})

/**
 * The S3 provider's deletes. The row goes with an owed entry for its bytes, in
 * one transaction, and the entry clears once the object is gone
 * (`owed-deletes.ts`). Bytes are deleted only while no row owns them, under a
 * claim on the key (`owed-delete-guard.ts`); a write in flight keeps the
 * delete owed.
 */
const s3Deletes = (
  catalog: PortableDb,
  client: Bun.S3Client,
  s3Bucket: string,
  store: OwingStore
): Pick<StorageService['Service'], 'delete' | 'deleteUncataloguedBytes'> => {
  const guarded = (key: string) =>
    deleteBytesUnlessHeld(catalog, store, key, s3Delete(client, s3Bucket, key))
  return {
    delete: (key: string, bucket: BucketBinding) =>
      removeCatalogRowOwingBytes(catalog, store, key, bucket).pipe(
        Effect.flatMap((removed) => {
          if (removed === undefined) {
            return Effect.fail(toStorageError(storageObjectNotFound(key)))
          }
          // Owed on another store (or on none): this store has nothing to delete.
          if (removed.token === undefined) return Effect.void
          return deleteOwedBytes(catalog, key, removed.token, guarded(key))
        })
      ),
    deleteUncataloguedBytes: (key: string) =>
      guarded(key).pipe(
        Effect.flatMap((outcome) => (outcome === 'busy' ? Effect.fail(keyInFlight()) : Effect.void))
      ),
  }
}

/** The S3 provider: bytes in the configured bucket, metadata in the catalog `catalog` holds. */
export const makeS3Storage = (
  config: S3StorageEnvConfig,
  catalog: PortableDb
): Effect.Effect<StorageService['Service']> =>
  Effect.gen(function* () {
    const client = createS3Client(config)
    const { bucket: s3Bucket } = config
    // ADVISORY, not fatal, and at most once per process — see
    // {@link warnIfS3BucketUnreachable} and ./s3-bucket-probe.
    // effect-promise: total -- `warnIfS3BucketUnreachable` only awaits `probeS3BucketOnce`, which converts every rejection into a value; neither has a failure mode.
    yield* Effect.promise(() => warnIfS3BucketUnreachable(client, config.endpoint, s3Bucket))
    const claimed = (key: string) => isClaimed(catalog, key)
    const store = s3StoreOf(config)
    return StorageService.of({
      upload: s3StorageUpload(catalog, client, s3Bucket, store),
      ...s3Reads(catalog, client, s3Bucket),
      ...s3Deletes(catalog, client, s3Bucket, store),
      getSignedUrl: (key: string, expiresIn: number) =>
        attemptStorage(() => s3GetSignedUrl(client, s3Bucket, key, expiresIn)),
      getMetadata: getMetadataFromCatalog(catalog),
      findOtherSpelling: findOtherSpellingIn(catalog, store),
      statObject: (key: string) => storedObjectSize(key, s3StoredSize(client, s3Bucket, key)),
      objectIdentity: (key: string) =>
        absentWhileClaimed(key, s3ObjectIdentity(client, s3Bucket, key), claimed),
      hashObject: (key: string) => attemptStorage(s3HashObject(client, s3Bucket, key)),
      list: (prefix: string) =>
        attemptStorage(s3List(client, s3Bucket, prefix)).pipe(
          Effect.map((page) => unwrapS3Listing(page.keys, page.truncated, 'list', s3Bucket)),
          Effect.flatMap((keys) => attemptStorage(() => withoutClaimedKeys(catalog, keys)))
        ),
      listPage: (input) =>
        attemptStorage(s3ListPage(client, s3Bucket, input)).pipe(
          Effect.flatMap((page) =>
            attemptStorage(() => withoutClaimedKeys(catalog, page.keys)).pipe(
              Effect.map((keys) => ({ ...page, keys }))
            )
          )
        ),
      catalogBuckets: catalogBucketsOf(catalog),
      catalogFacts: catalogFactsOf(catalog),
      // The catalogue's sizes, as `sovrium usage` reads them: no listing of the
      // bucket per upload, and an object another tool put there does not count.
      getTotalBytes: attemptStorage(() => catalogueStoredBytes(catalog)),
    })
  }).pipe(Effect.withSpan('storage.make-s3-storage'))
