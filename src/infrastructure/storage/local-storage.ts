/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  StorageService,
  StorageError,
  storageObjectNotFound,
  uploadContentSize,
  uploadTargetParts,
} from '@/application/ports/services/storage-service'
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
import {
  localDelete,
  localDeleteIfPresent,
  localDownloadWithin,
  localHashObject,
  localGetTotalBytes,
  localList,
  localListPage,
  localStageWrite,
  localStoredSize,
  localUpload,
  localValidateDirectory,
} from './local-adapter'
import { probeLocalCaseOnce } from './local-case-probe'
import { localUploadCreateOnly } from './local-create-only'
import { sweepOrphanedStagingOnce } from './local-staging-sweep'
import { identityOnceCatalogReachable } from './local-store-deferral'
import { prepareLocalStoreIdentity } from './local-store-preparation'
import { deleteBytesUnlessHeld, keyInFlight } from './owed-delete-guard'
import { deleteOwedBytes, removeCatalogRowOwingBytes } from './owed-deletes'
import { replaceOutsideCatalog } from './replacing-write'
import { attemptStorage, logThenSwallow, toStorageError } from './storage-attempt'
import { absentWhileClaimed, localObjectIdentity } from './stored-object-identity'
import { storedObjectSize } from './stored-object-size'
import type { SpellingStore } from './catalog-guards'
import type { OwingStore } from './store-identity'
import type { BucketBinding } from '@/application/ports/services/storage-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Remove the bytes of writes that never finished — staged files a stopped
 * process left beside their keys — as the provider starts. Housekeeping: a
 * directory that cannot be swept is logged and served all the same.
 */
const removeOrphanedStaging = (dir: string): Effect.Effect<void> =>
  attemptStorage(() => sweepOrphanedStagingOnce(dir)).pipe(
    Effect.tap((removed) =>
      removed.length === 0
        ? Effect.void
        : Effect.sync(() =>
            logWarning(
              `[storage] removed ${String(removed.length)} unfinished write(s) left in "${dir}"`
            )
          )
    ),
    // effect-swallow: removing staged bytes a stopped write left is housekeeping; a directory that cannot be swept still serves every stored file, and the failure is logged.
    logThenSwallow((cause) =>
      logWarning(`[storage] could not remove unfinished writes in "${dir}": ${String(cause)}`)
    ),
    Effect.withSpan('storage.remove-orphaned-staging')
  )

/** The local store as prepared at start: how it compares keys, and the store its deletes are owed on. */
interface PreparedLocalStore {
  readonly spelling: SpellingStore
  /** Ready at start, or prepared on first use when the database could not be reached then. */
  readonly owing: Effect.Effect<OwingStore, StorageError>
}

/**
 * Make sure the local storage directory is writable, then measure whether its
 * disk ignores letter case — once per process ({@link probeLocalCaseOnce}).
 * A probe that cannot measure is reported and compares keys without case. The
 * store's identity is the mark its folder keeps (`local-store-preparation.ts`):
 * the store its deletes are owed on, wherever the folder is mounted — prepared
 * once the database answers when it cannot be reached yet
 * (`local-store-deferral.ts`).
 */
const prepareLocalDirectory = (
  dir: string,
  client: PortableDb
): Effect.Effect<PreparedLocalStore, StorageError> =>
  Effect.tryPromise({
    try: () => localValidateDirectory(dir),
    catch: (e: unknown) =>
      new StorageError({ message: `Local storage directory "${dir}" is not accessible`, cause: e }),
  }).pipe(
    // effect-promise: total -- `probeLocalCaseOnce` turns a failed probe into a value.
    Effect.andThen(Effect.promise(() => probeLocalCaseOnce(dir))),
    Effect.tap((probed) =>
      probed.cause === undefined
        ? Effect.void
        : Effect.sync(() =>
            logWarning(
              `[storage] could not measure whether "${dir}" ignores letter case; keys are compared without case: ${String(probed.cause)}`
            )
          )
    ),
    Effect.tap(() => removeOrphanedStaging(dir)),
    Effect.flatMap((probed) => {
      const spelling: SpellingStore = { caseInsensitive: probed.caseInsensitive, provider: 'local' }
      return identityOnceCatalogReachable(prepareLocalStoreIdentity(dir, client)).pipe(
        Effect.map((identity): PreparedLocalStore => ({
          spelling,
          owing: Effect.map(identity, (id): OwingStore => ({ ...spelling, identity: id })),
        }))
      )
    }),
    Effect.withSpan('storage.prepare-local-directory')
  )

/** The local provider's `upload`: the file under `dir`, then the catalog row. */
const localStorageUpload =
  (
    client: PortableDb,
    dir: string,
    owing: Effect.Effect<OwingStore, StorageError>
  ): StorageService['Service']['upload'] =>
  (key, content, mimeType, target) =>
    Effect.flatMap(owing, (localStore) =>
      localStoreUpload(client, dir, localStore, key, content, mimeType, target)
    ).pipe(withSpellingLock(key))

/** One upload to the local store, as its identity is known. */
const localStoreUpload = (
  client: PortableDb,
  dir: string,
  localStore: OwingStore,
  ...[key, content, mimeType, target]: Parameters<StorageService['Service']['upload']>
): ReturnType<StorageService['Service']['upload']> => {
  const { bucket, uploadedById, generatedBy, mode, filename } = uploadTargetParts(target)
  const recorded: CatalogWrite = {
    key,
    mimeType,
    size: uploadContentSize(content),
    storageProvider: 'local',
    bucket,
    uploadedById,
    generatedBy,
    ...(filename === undefined ? {} : { filename }),
    store: localStore.identity,
  }
  const write =
    mode === 'create-only'
      ? createOnlyOutsideCatalog({
          client,
          catalog: recorded,
          store: localStore,
          writeBytes: (recordSend) => () => localUploadCreateOnly(dir, key, content, recordSend),
        })
      : replaceOutsideCatalog({
          client,
          catalog: recorded,
          store: localStore,
          writeBytes: () => localUpload(dir, key, content),
          stageBytes: () => localStageWrite(dir, key, content),
        })
  return write
}

/**
 * The local provider's `delete`: the row goes with an owed entry for its
 * bytes, in one transaction, and the entry clears once the file is gone
 * (`owed-deletes.ts`).
 */
const localStorageDelete =
  (
    client: PortableDb,
    dir: string,
    owing: Effect.Effect<OwingStore, StorageError>
  ): StorageService['Service']['delete'] =>
  (key: string, bucket: BucketBinding) =>
    Effect.flatMap(owing, (localStore) =>
      removeCatalogRowOwingBytes(client, localStore, key, bucket).pipe(
        Effect.flatMap((removed) => {
          if (removed === undefined) return Effect.fail(toStorageError(storageObjectNotFound(key)))
          // Owed on another store (or on none): this store has nothing to delete.
          if (removed.token === undefined) return Effect.void
          return deleteOwedBytes(
            client,
            key,
            removed.token,
            deleteBytesUnlessHeld(client, localStore, key, () => localDelete(dir, key))
          )
        })
      )
    )

/**
 * The folder, plus the files whose record names another store (kept in the
 * database, or in S3, before the app moved here): each counted once.
 */
const localTotalBytes = async (client: PortableDb, dir: string): Promise<number> => {
  const [inFolder, elsewhere] = await Promise.all([
    localGetTotalBytes(dir),
    catalogueStoredBytes(client, 'local'),
  ])
  return inFolder + elsewhere
}

/** The local provider: bytes under `dir`, metadata in the catalog `client` holds. */
export const makeLocalStorage = (
  dir: string,
  client: PortableDb
): Effect.Effect<StorageService['Service'], StorageError> =>
  Effect.gen(function* () {
    const { spelling, owing } = yield* prepareLocalDirectory(dir, client)
    return StorageService.of({
      upload: localStorageUpload(client, dir, owing),
      downloadBounded: (key: string, bucket: BucketBinding, maxBytes: number) =>
        assertBucketBinding(client, key, bucket).pipe(
          Effect.andThen(
            boundedDownload(key, maxBytes, () => localDownloadWithin(dir, key, maxBytes))
          )
        ),
      delete: localStorageDelete(client, dir, owing),
      deleteUncataloguedBytes: (key: string) =>
        Effect.flatMap(owing, (localStore) =>
          deleteBytesUnlessHeld(client, localStore, key, () => localDeleteIfPresent(dir, key))
        ).pipe(
          Effect.flatMap((outcome) =>
            outcome === 'busy' ? Effect.fail(keyInFlight()) : Effect.void
          )
        ),
      getSignedUrl: (_key: string, _expiresIn: number) =>
        Effect.fail(new StorageError({ cause: 'Signed URLs not supported for local storage' })),
      getMetadata: getMetadataFromCatalog(client),
      findOtherSpelling: findOtherSpellingIn(client, spelling),
      statObject: (key: string) => storedObjectSize(key, () => localStoredSize(dir, key)),
      objectIdentity: (key: string) =>
        absentWhileClaimed(
          key,
          () => localObjectIdentity(dir, key),
          (claimedKey) => isClaimed(client, claimedKey)
        ),
      hashObject: (key: string) => attemptStorage(() => localHashObject(dir, key)),
      list: (prefix: string) =>
        attemptStorage(() =>
          localList(dir, prefix).then((keys) => withoutClaimedKeys(client, keys))
        ),
      listPage: (input) =>
        attemptStorage(async () => {
          const page = await localListPage(dir, input)
          return { ...page, keys: await withoutClaimedKeys(client, page.keys) }
        }),
      catalogBuckets: catalogBucketsOf(client),
      catalogFacts: catalogFactsOf(client),
      getTotalBytes: attemptStorage(() => localTotalBytes(client, dir)),
    })
  }).pipe(Effect.withSpan('storage.make-local-storage'))
