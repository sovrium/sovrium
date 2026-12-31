/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  readStorageRoom,
  type StorageRoom,
} from '@/application/use-cases/buckets/bucket-file-programs'
import { resolveUploadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import { buildUploadStorageKey } from '@/application/use-cases/buckets/upload-key'
import {
  checkBucketUploadPath,
  checkUploadShape,
  checkUploadSize,
  judgeBucketUpload,
  resolveMaxFileSize,
  type UploadRejection,
} from '@/application/use-cases/buckets/upload-policy'
import { acquireUploadSpool, finishedSpool } from '@/application/use-cases/buckets/upload-receiving'
import { persistUpload, uploadAdmittedByFileRule } from '@/presentation/api/buckets/file-writes'
import { refuseUnlessOwnerOrAdmin } from '@/presentation/api/buckets/object-ownership-gate'
import {
  holdingRefusedResponse,
  acquireUploadHolding,
  isReceived,
  receiveMultipartUpload,
  unreceivedResponse,
  type ReceivedMultipart,
} from '@/presentation/api/buckets/streamed-upload'
import { denyUnknownBucket, denyWrite } from '@/presentation/api/buckets/write-gate'
import { storageErrorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { multipartBoundaryOf } from '@/presentation/api/runtime/multipart-stream'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { storeUnlessCut } from '@/presentation/api/runtime/upload-body'
import { rejectUpload } from '@/presentation/api/runtime/upload-rejection'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { UploadHolding } from '@/application/ports/services/upload-ledger'
import type { UploadSpool } from '@/application/ports/services/upload-spools'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { Context } from 'hono'

/**
 * Whether the caller may upload to the bucket: the route's permission gate,
 * passed in from `routes.ts`, where the drift check pins it.
 */
export type UploadGate = (
  bucket: Bucket,
  session: UserSession | undefined
) => Effect.Effect<boolean, AuthDatabaseError, AuthRepository | OrganizationBoundary>

/** The file of a multipart upload, received whole, or the answer to one that has none. */
type PostedFile = NonNullable<ReceivedMultipart['file']>

/**
 * The refusals a posted file earns before the permission gate, in the order a
 * caller fixes them: its name and size, the type its content shows, then the
 * path it names. The answer is the type it is stored as, or the refusal.
 */
const judgePosted = (
  bucket: Bucket,
  file: PostedFile,
  explicitPath: string | undefined,
  env: ProcessEnvShape
): { readonly mimeType: string } | UploadRejection => {
  const judged = judgeBucketUpload(
    bucket,
    { name: file.name, bytes: file.sample, declaredType: file.declaredType },
    env
  )
  if ('reason' in judged) return judged
  const pathRejection =
    explicitPath === undefined ? undefined : checkBucketUploadPath(bucket, explicitPath)
  return pathRejection ?? { mimeType: judged.type }
}

/** The size refusal when no cap applies: never reached, since a cap is what was passed. */
const tooLargeFallback = (size: number): UploadRejection => ({
  reason: 'file-too-large',
  message: `File size ${size} bytes exceeds the upload limit`,
})

/**
 * Receive the multipart body as it arrives, into `spool` for a caller who may
 * store the file: the received form, or the answer to one that was not.
 */
const receivePosted = (
  c: Context,
  bucket: Bucket,
  spool: UploadSpool | undefined,
  held: { readonly room: StorageRoom | undefined; readonly holding: UploadHolding }
): Effect.Effect<ReceivedMultipart | Response> =>
  // effect-promise: total -- `receiveMultipartUpload` answers every failure of the body or the spool as an outcome, never a rejection.
  Effect.promise(async () => {
    const env = requestEnv(c)
    const receipt = await receiveMultipartUpload(c, {
      spool,
      caps: { maxBytes: resolveMaxFileSize(bucket, env)?.limit, ...held },
      refuseName: (name) => checkUploadShape(bucket, { name, size: 0 }, env),
    })
    if (isReceived(receipt)) return receipt
    return unreceivedResponse(c, receipt, {
      tooLarge: (size) =>
        rejectUpload(c, checkUploadSize(bucket, size, env) ?? tooLargeFallback(size)),
      refused: (rejection) => rejectUpload(c, rejection),
    })
  })

/** The answer to a body that holds no `file` part, or is no multipart form at all. */
const noFileProvided = (c: Context): Response =>
  c.json(storageErrorBody('No file provided', 'BAD_REQUEST'), 400)

/** Everything a write of the posted file needs once it is received, judged and admitted. */
interface PostedWrite {
  readonly app: App
  readonly bucket: Bucket
  readonly session: UserSession | undefined
  readonly spool: UploadSpool
  readonly file: PostedFile
  readonly mimeType: string
  readonly explicitPath: string | undefined
}

/**
 * The write of an admitted caller's file: the bucket's conditions, the
 * ownership of a named path, then the store.
 */
const storePosted = (c: Context, write: PostedWrite) =>
  Effect.gen(function* () {
    const { app, bucket, session, file, mimeType, explicitPath } = write
    // The bucket's conditions come first, so a refused caller is answered
    // alike whether or not a file is stored at the path.
    const key = explicitPath ?? (yield* buildUploadStorageKey(file.name))
    const upload = { app, bucket, session, mimeType, key, replaces: explicitPath !== undefined }
    if (!(yield* uploadAdmittedByFileRule(upload))) return notFound(c, 'Resource not found')

    // An explicit `path` can name a key that already holds somebody's object:
    // replacing it is a write over THAT object, judged per object.
    const refusal = yield* refuseUnlessOwnerOrAdmin(c, {
      app,
      bucket,
      action: 'upload',
      session,
      key: explicitPath,
    })
    if (refusal) return refusal

    const content = yield* finishedSpool(write.spool)
    // A cut upload is never stored: its caller was already told it failed.
    return yield* storeUnlessCut(
      c,
      persistUpload(
        c,
        { content, size: file.size, mimeType, filename: file.name },
        { bucket: bucket.name, session },
        key
      )
    )
  })

/**
 * Handle POST /api/buckets/:bucketName/files - Upload a file to a bucket.
 *
 * The body is read as it arrives (`streamed-upload.ts`): the file is counted
 * against the bucket's size cap and, for a caller who may store it, against
 * the room `STORAGE_MAX_TOTAL_SIZE` leaves, so a file past either is refused
 * (413, 507) while it is still arriving. Rejects filenames containing path
 * traversal sequences (e.g. ../), and judges the type from the content.
 *
 * Gated by `permissions.upload`, decided before any of the body is read, with
 * every other refusal the headers settle (a body that is no multipart form),
 * so a caller the bucket refuses cannot hold the connection with a body it
 * would never keep. `public: true` never widens a write: undeclared, a public
 * bucket admits an admin only; an anonymous write needs `upload: 'all'` (401
 * anonymous / 404 wrong-role). A declared `Content-Length` is not judged here:
 * the body also carries its envelope, its fields and any file part past the
 * first, so only the bytes of the file part are counted, as they arrive.
 */
export function createHandlePostBucketFile(app: App, mayUpload: UploadGate) {
  return async (c: Context): Promise<Response> => {
    const bucket = resolveUploadBucket(app, c.req.param('bucketName'))
    const session = getSessionContext(c)
    const postsForm = multipartBoundaryOf(c.req.header('content-type')) !== undefined
    if (!bucket) return denyUnknownBucket(c, app, session)
    // Everything decidable from the request line, the headers and the session
    // is refused before any of the body is read: a caller who may not upload,
    // whatever she sends, then a body that is no form, which holds no file.
    const program = Effect.gen(function* () {
      if (!(yield* mayUpload(bucket, session))) return denyWrite(c, session)
      if (!postsForm) return noFileProvided(c)
      // Its place among the uploads in progress, refused before its body is read.
      const holding = yield* acquireUploadHolding(c)
      if (typeof holding === 'string') return holdingRefusedResponse(c, holding)
      const spool = yield* acquireUploadSpool
      const room = yield* readStorageRoom
      const received = yield* receivePosted(c, bucket, spool, { room, holding })
      if (received instanceof Response) return received
      const { file, fields } = received
      if (file === undefined) return noFileProvided(c)
      const explicitPath = fields.get('path')
      const judged = judgePosted(bucket, file, explicitPath, requestEnv(c))
      if ('reason' in judged) return rejectUpload(c, judged)
      return yield* storePosted(c, { app, bucket, session, spool, file, explicitPath, ...judged })
    })
    return runHandlerEffect(c, answerFailures(c, Effect.scoped(program)))
  }
}
