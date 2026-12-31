/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The HTTP half of a bucket write once it has been admitted: the stored upload, and a failed delete. */

import { Effect } from 'effect'
import {
  StorageKeySpellingTaken,
  StorageFileBusy,
  StorageKeyTaken,
  isStorageFileRemovedDuringReplace,
} from '@/application/ports/services/storage-service'
import { storeBucketFile } from '@/application/use-cases/buckets/bucket-file-programs'
import {
  judgeBucketFileFacts,
  judgeStoredBucketFile,
} from '@/application/use-cases/buckets/file-rule-judgement'
import { forgetImageVariants } from '@/application/use-cases/buckets/image-variants'
import { writeOwnerGoneIn } from '@/domain/errors/organization-erasing-error'
import { isAbandonedS3Request } from '@/domain/errors/s3-timeout-error'
import { bucketUploadResponseSchema } from '@/domain/models/api/buckets/files'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { fileReaderOf } from '@/presentation/api/buckets/file-reader'
import { spellingTaken } from '@/presentation/api/buckets/object-ownership-gate'
import { storageErrorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { requestLogAttributes } from '@/presentation/api/runtime/context-helpers'
import { isNotFoundError } from '@/presentation/api/runtime/error-sanitizer'
import { respondWith, toErrorResponse } from '@/presentation/api/runtime/run-effect'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { UploadContent } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { Context } from 'hono'

/** An upload received whole and judged: what is stored, its size, its type and its name. */
export interface JudgedUpload {
  /** The spooled upload the store reads as a stream. */
  readonly content: UploadContent
  readonly size: number
  readonly mimeType: string
  readonly filename: string
}

/**
 * Persist a validated upload and return the HTTP response. Its caps, the
 * quota included, were counted while it arrived (`streamed-upload.ts`).
 */
export const persistUpload = (
  c: Context,
  upload: JudgedUpload,
  target: { readonly bucket: string; readonly session: UserSession | undefined },
  /** The key it is stored under: a named path verbatim, or a generated `<uuid>-<filename>`. */
  key: string
) =>
  Effect.gen(function* () {
    const { content, mimeType, size, filename } = upload
    const result = yield* Effect.result(
      storeBucketFile({
        key,
        content,
        mimeType,
        bucket: target.bucket,
        // The signed-in person behind the write is recorded as its uploader.
        uploadedById: target.session?.userId,
      })
    )
    if (result._tag === 'Failure') return uploadFailureResponse(c, result.failure)

    // A write at an explicit path may replace an object already served: drop its
    // cached transforms, or the next download answers the bytes it replaced.
    yield* forgetImageVariants(key)

    return yield* respondWith(
      c,
      Effect.succeed({ success: true, key, size, mimeType, filename }),
      bucketUploadResponseSchema,
      201
    )
  })

/**
 * The 409 a replace earns when its file went (deleted, or its uploader's
 * account erased) while its bytes were on their way: a fixed message, naming
 * neither the key nor the file.
 */
const fileRemovedDuringReplace = (c: Context): Response =>
  c.json(storageErrorBody('The file was removed while it was being replaced', 'CONFLICT'), 409)

/**
 * The 409 a replace earns when another change to its file was in progress (the
 * removal of a leftover copy on another store): it sent nothing, and trying
 * again works. A fixed message, naming neither the key nor the file.
 */
const fileBusy = (c: Context): Response =>
  c.json(
    storageErrorBody('Another change to this file is in progress; try again.', 'CONFLICT'),
    409
  )

/**
 * The 504 a write the store stopped taking earns: it was aborted, so nothing
 * of it is stored.
 */
const storageTimedOut = (c: Context): Response =>
  c.json(storageErrorBody('The storage did not take the file in time', 'GATEWAY_TIMEOUT'), 504)

/**
 * The 4xx an upload the CALLER provoked earns, or `undefined` when the failure
 * is the server's. Each of these is a request anyone can repeat at will, so it
 * is no fault of the server's.
 */
const uploadRefusal = (c: Context, failure: { readonly cause: unknown }): Response | undefined => {
  const { cause } = failure
  // An explicit `path` lets a caller aim an ordinary upload at a key another
  // bucket owns. The storage layer refuses that write as not-found; answer 404
  // with the generic message rather than echoing it inside a 500, so the
  // refusal is indistinguishable from an absent key (S1).
  if (isNotFoundError(cause)) return notFound(c, 'File not found')
  // Another spelling of the key was stored since the route checked it.
  if (cause instanceof StorageKeySpellingTaken) return spellingTaken(c)
  // The file went while this write replaced it; its bytes are owed a delete.
  if (isStorageFileRemovedDuringReplace(failure)) return fileRemovedDuringReplace(c)
  // Another change to the file was in progress; nothing was sent.
  if (cause instanceof StorageFileBusy) return fileBusy(c)
  return undefined
}

/**
 * One line naming a refusal's cause: its tag (or error name) and its message.
 * The refusals above carry fixed messages naming at most the caller's own key,
 * or the store's own not-found text; none carries a file's bytes or a row.
 */
const describeRefusalCause = (cause: unknown): string => {
  if (cause instanceof Error) {
    const tag = (cause as { readonly _tag?: unknown })._tag
    return `${typeof tag === 'string' ? tag : cause.name}: ${cause.message}`
  }
  return String(cause)
}

/** The answer to an upload the store refused. */
export const uploadFailureResponse = (
  c: Context,
  failure: { readonly cause: unknown }
): Response => {
  const refusal = uploadRefusal(c, failure)
  if (refusal !== undefined) {
    // A refusal the caller provoked is a warning: logged at error level, any
    // visitor could fill the operator's error log and bury the real faults.
    logWarning(
      `[buckets] upload refused (${refusal.status}): ${describeRefusalCause(failure.cause)}`,
      requestLogAttributes(c)
    )
    return refusal
  }
  if (writeOwnerGoneIn(failure)) return toErrorResponse(c, failure)
  logError('[buckets] upload failed', failure, requestLogAttributes(c))
  // The store stopped taking the bytes, and the write was aborted.
  if (isAbandonedS3Request(failure)) return storageTimedOut(c)
  // Any other failure is the server's: logged above with its cause, answered
  // with a fixed message. The driver's or the disk's text names the query, the
  // path and the values the write bound, and is never the caller's to read.
  return c.json(storageErrorBody('Upload failed', 'STORAGE_ERROR'), 500)
}

/** The 404 an absent object earns on delete, or the 500 any other storage failure does. */
export function deleteFailureResponse(c: Context, failure: { readonly cause: unknown }): Response {
  const { cause } = failure
  const isNotFound = isNotFoundError(cause)
  if (!isNotFound) {
    logError('[buckets] delete failed', failure, requestLogAttributes(c))
  }
  // A fixed message: the cause is logged above, never sent (see the upload's).
  return isNotFound
    ? notFound(c, 'File not found')
    : c.json(storageErrorBody('Delete failed', 'STORAGE_ERROR'), 500)
}

/** The 409 a signed upload aimed at a stored object earns, at signing and at `PUT`. */
export const objectAlreadyStored = (c: Context): Response =>
  c.json(storageErrorBody('An object is already stored at this path', 'CONFLICT'), 409)

/**
 * The answer to a signed upload the store refused: a second spelling of a key
 * this bucket holds is that object (409), and another bucket's object answers
 * like an absent key (404).
 */
export const signedUploadFailure = (c: Context, cause: unknown): Response => {
  if (cause instanceof StorageKeySpellingTaken || cause instanceof StorageKeyTaken) {
    return objectAlreadyStored(c)
  }
  if (writeOwnerGoneIn(cause)) return toErrorResponse(c, cause)
  if (isAbandonedS3Request(cause)) return storageTimedOut(c)
  return isNotFoundError(cause)
    ? notFound(c, 'File not found')
    : c.json(storageErrorBody('Upload failed', 'STORAGE_ERROR'), 500)
}

/**
 * Whether the bucket's conditions admit an upload: the upload condition on the
 * file as it would be stored (its key, the generated one when no path is
 * named, the caller as its uploader, its type), and, for a write at a named
 * path that already holds a file, the delete condition on that stored file,
 * since replacing it destroys its bytes.
 */
export const uploadAdmittedByFileRule = (upload: {
  readonly app: App
  readonly bucket: Bucket
  readonly session: UserSession | undefined
  /** The type the file is stored as: the one its content was judged. */
  readonly mimeType: string
  readonly key: string
  readonly replaces: boolean
}) =>
  Effect.gen(function* () {
    const caller = {
      ...{ app: upload.app, bucket: upload.bucket },
      ...fileReaderOf(upload.session),
    }
    const facts = { key: upload.key, uploadedBy: caller.userId, mimeType: upload.mimeType }
    if (!(yield* judgeBucketFileFacts(caller, 'upload', facts))) return false
    return !upload.replaces || (yield* judgeStoredBucketFile(caller, 'delete', upload.key))
  })
