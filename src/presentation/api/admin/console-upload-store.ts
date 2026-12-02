/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { StorageService } from '@/application/ports/services/storage-service'
import { stopOnceAnswered } from '@/application/ports/services/write-context'

/** One file the console stores: its fresh key, its bytes and type, its bucket, the operator. */
export interface ConsoleUpload {
  readonly key: string
  readonly content: Uint8Array
  readonly mimeType: string
  readonly bucket: string
  readonly uploadedById: string
}

/**
 * Store a console upload, then read back its catalogue row, so the answer
 * carries the size and date the file list reads.
 *
 * A request already answered in the handler's place (a deadline's `504`)
 * stores nothing. One answered while the store ran has its file removed once
 * the store returns, a delete the store cannot make now being owed: the key
 * is fresh (`<uuid>-<name>`), so no other file is named. Either way the
 * upload fails with the stop, logged once where it stopped.
 */
export const storeConsoleUpload = (upload: ConsoleUpload) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const { key, bucket } = upload
    yield* stopOnceAnswered
    yield* storage.upload(key, upload.content, upload.mimeType, {
      bucket,
      uploadedById: upload.uploadedById,
    })
    yield* Effect.tapError(stopOnceAnswered, () =>
      storage.delete(key, bucket).pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning(`[admin] a stopped upload's file could not be removed: ${key}`, cause)
        ),
        // effect-swallow: logged above; the delete is owed, and the request was answered already
        Effect.ignore
      )
    )
    return yield* storage.getMetadata(key, bucket)
  })
