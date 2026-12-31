/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { StorageService, type StorageMembers } from '@/application/ports/services/storage-service'
import {
  parseStorageEnvConfig,
  validateStorageSizeLimits,
} from '@/domain/models/process-env/storage/storage'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { makeByteaStorage } from './bytea-storage'
import { namingErasedUploader } from './erased-uploader'
import { makeLocalStorage } from './local-storage'
import { filesWithinOrganization } from './organization-files'
import { findMissingS3EnvVar } from './s3-reachability'
import { makeS3Storage } from './s3-storage'
import { evictTransformCacheForKey } from './transform-cache'
import { validateUploadSpoolEnv } from './upload-spool'

/**
 * The storage service, forgetting the image variants of every key it deletes
 * or writes over, whichever door the write came through: a route, an
 * automation step, a sweep. The download path answers a variant from the
 * transform cache before it reaches storage, so a variant must go the moment
 * the bytes it was made from do. Forgotten whatever the write's outcome: a
 * failed write may have changed the bytes, and forgetting costs one transform.
 */
/** Forget a key's image variants once the write on it ends, however it ends. */
const forget = (key: string) => Effect.ensuring(Effect.sync(() => evictTransformCacheForKey(key)))

export const forgettingVariantsOnWrite = (storage: StorageMembers): StorageMembers => ({
  ...storage,
  upload: (key, content, mimeType, target) =>
    storage.upload(key, content, mimeType, target).pipe(forget(key)),
  delete: (key, bucket) => storage.delete(key, bucket).pipe(forget(key)),
  deleteUncataloguedBytes: (key) => storage.deleteUncataloguedBytes(key).pipe(forget(key)),
})

/**
 * `parseStorageEnvConfig()` applies the dialect-aware defaults (PostgreSQL with
 * no STORAGE_PROVIDER → bytea; SQLite → local filesystem) and refuses any
 * other value, so file storage always resolves to a backend.
 *
 * Every provider keeps its catalog in the database the composition provides
 * (`Database`): the server runtime's own, or the unowned one where no server owns it.
 */
export const StorageServiceLive = Layer.effect(
  StorageService,
  Effect.gen(function* () {
    // Validate operator-controlled storage size-limit env vars at startup so
    // misconfigured STORAGE_MAX_FILE_SIZE / STORAGE_MAX_TOTAL_SIZE values fail
    // the boot with a descriptive error rather than being silently ignored.
    validateStorageSizeLimits(process.env)
    // UPLOAD_SPOOL_MAX_BYTES and UPLOAD_SPOOL_DIR, refused at the start, naming what is wrong.
    validateUploadSpoolEnv(process.env)
    const missingS3Var = findMissingS3EnvVar()
    if (missingS3Var) {
      // Thrown synchronously so error.message surfaces with the canonical env-var name
      // (matches the existing pattern of Schema.decodeUnknownSync in parseStorageEnvConfig).
      // Effect.fail with a tagged error would lose the message at the top-level catch.
      throw new Error(`Required env var ${missingS3Var} is missing`)
    }
    const config = parseStorageEnvConfig(process.env)
    const database = yield* Database
    const { client } = database
    const provided = Effect.gen(function* () {
      if (config.provider === 's3') return yield* makeS3Storage(config, client)
      if (config.provider === 'local') return yield* makeLocalStorage(config.directory, client)
      // Auto-fallback: bytea (DATABASE_URL is set).
      return yield* makeByteaStorage(database)
    })
    const storage = forgettingVariantsOnWrite(namingErasedUploader(database, yield* provided))
    return StorageService.of(filesWithinOrganization(database, storage))
  })
)
