/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The write half of `PUT /api/buckets/:bucketName/signed`, once its token is
 * verified (`signed-urls.ts`): the body received as it arrives, judged, and
 * stored create-only.
 */

import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { readStorageRoom } from '@/application/use-cases/buckets/bucket-file-programs'
import { uploadLinkEnded } from '@/application/use-cases/buckets/file-link-end'
import { uploadTypeAllowed } from '@/application/use-cases/buckets/signed-upload-constraints'
import { checkUploadPath, judgeBucketUpload } from '@/application/use-cases/buckets/upload-policy'
import {
  acquireUploadSpool,
  finishedSpool,
  reservedUploadBytes,
} from '@/application/use-cases/buckets/upload-receiving'
import { canonicalMimeType } from '@/domain/kernel/identity/mime-types'
import { signedUploadResponseSchema } from '@/domain/models/api/buckets/files'
import {
  reachOfNobody,
  reachOfOrganization,
} from '@/domain/models/app/auth/organization-reach-service'
import { objectAlreadyStored, signedUploadFailure } from '@/presentation/api/buckets/file-writes'
import { objectStoredAt } from '@/presentation/api/buckets/signed-link-conditions'
import {
  acquireUploadHolding,
  capPassedByDeclaredLength,
  declaredBodyLength,
  holdingRefusedResponse,
  isReceived,
  receiveRawUpload,
  unreceivedResponse,
  type ReceivedFile,
} from '@/presentation/api/buckets/streamed-upload'
import {
  notFound,
  payloadTooLarge,
  storageErrorBody,
} from '@/presentation/api/runtime/auth-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { storeUnlessCut } from '@/presentation/api/runtime/upload-body'
import type { UploadSpool } from '@/application/ports/services/upload-spools'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { Context } from 'hono'

/** Parameters for a verified signed-upload request. */
export interface SignedUploadParams {
  readonly bucket: string
  readonly path: string
  readonly token: string
  readonly expires: number
  readonly contentType: string
  readonly maxSize: number
  readonly uploadedBy: string | undefined
  readonly organization: string | undefined
}

/**
 * The type a received signed upload is stored as, or the 400 its content earns.
 * The file's claims are checked against its content, as on every upload road:
 * the bucket's list, then the type the URL was signed for must hold.
 */
const judgeSignedFile = (
  c: Context,
  bucketConfig: Bucket,
  claims: { readonly path: string; readonly contentType: string; readonly requestType: string },
  file: ReceivedFile
): string | Response => {
  const { path, contentType, requestType } = claims
  const name = path.split('/').at(-1) ?? path
  const judged = judgeBucketUpload(
    bucketConfig,
    { name, bytes: file.sample, declaredType: requestType },
    requestEnv(c)
  )
  if ('reason' in judged) return c.json(storageErrorBody(judged.message, 'BAD_REQUEST'), 400)
  if (contentType !== '' && !judged.vouched.includes(canonicalMimeType(contentType))) {
    return c.json(
      storageErrorBody(`File '${name}' is not the type this URL was signed for`, 'BAD_REQUEST'),
      400
    )
  }
  return judged.type
}

/** The link says whose organisation its file goes to; the request that presents it is nobody's. */
const reachOfLink = (app: App, organization: string | undefined) =>
  organization === undefined ? reachOfNobody(app) : reachOfOrganization(app, { id: organization })

/** How the signed route words the refusals of a file past its cap. */
const refusals = (c: Context) => ({
  tooLarge: () => payloadTooLarge(c, 'Upload exceeds the maximum allowed size'),
  refused: () => payloadTooLarge(c),
})

/**
 * Enforce the token-bound `contentType` / `maxSize` constraints and write the
 * verified upload to storage. Extracted from {@link createHandleSignedUpload}
 * to keep that handler under the per-function complexity threshold.
 *
 * The body is read as it arrives (`streamed-upload.ts`) and counted against
 * `maxSize` and the room `STORAGE_MAX_TOTAL_SIZE` leaves, so a body past
 * either is refused while it is still arriving, and nothing of it is stored.
 *
 * - A path no upload may name, as signing refuses it → 400
 * - Wrong `Content-Type` vs. the bound constraint, or — when the URL bound
 *   none — a type the bucket's `allowedMimeTypes` refuses → 400
 * - Body larger than the bound `maxSize` → 413
 * - Body past the storage quota → 507
 * - The bucket already holds an object at the path → 409
 * - The link files into an organisation that has closed → 404
 * - Storage write failure → 500
 * - Stored successfully → 200, attributed to the person who signed the URL
 */
export async function storeSignedUpload(
  c: Context,
  target: { readonly app: App; readonly bucket: Bucket },
  params: SignedUploadParams
): Promise<Response> {
  const { app, bucket: bucketConfig } = target
  const { path, contentType, maxSize } = params
  const requestType = c.req.header('content-type')?.split(';')[0]?.trim() ?? ''

  const pathRejection = checkUploadPath(path)
  if (pathRejection) return c.json(storageErrorBody(pathRejection.message, 'BAD_REQUEST'), 400)
  if (!uploadTypeAllowed(bucketConfig, contentType, requestType)) {
    return c.json(storageErrorBody('Content type not allowed', 'BAD_REQUEST'), 400)
  }

  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.scoped(
        Effect.gen(function* () {
          // Asked before any of the body is read, and answered as a path of another bucket is.
          if (yield* uploadLinkEnded(app, params.organization)) return notFound(c, 'File not found')
          const room = yield* readStorageRoom
          // Decided from the headers, before any of the body is read: a declared
          // size past the URL's cap or the quota is refused as the bytes would be.
          const declaredCap = capPassedByDeclaredLength(
            declaredBodyLength(c),
            { maxBytes: maxSize, room },
            yield* reservedUploadBytes
          )
          if (declaredCap !== undefined) return unreceivedResponse(c, declaredCap, refusals(c))
          // Its place among the uploads in progress, refused before its body is read.
          const holding = yield* acquireUploadHolding(c, declaredBodyLength(c))
          if (typeof holding === 'string') return holdingRefusedResponse(c, holding)
          const spool = yield* acquireUploadSpool
          // effect-promise: total -- `receiveRawUpload` answers every failure of the body or the spool as an outcome, never a rejection.
          const file = yield* Effect.promise(() =>
            receiveRawUpload(c, spool, { maxBytes: maxSize, room, holding })
          )
          if (!isReceived(file)) return unreceivedResponse(c, file, refusals(c))
          const mimeType = judgeSignedFile(
            c,
            bucketConfig,
            { path, contentType, requestType },
            file
          )
          if (mimeType instanceof Response) return mimeType

          return yield* storeSignedFile(c, spool, { ...params, mimeType })
        })
      ).pipe(withinReach(reachOfLink(app, params.organization)))
    )
  )
}

/**
 * Store a received signed upload at its path, create-only, attributed to the
 * person who signed the URL: a key taken since signing is a 409, another
 * bucket's key answers like an absent one.
 */
const storeSignedFile = (
  c: Context,
  spool: UploadSpool,
  write: SignedUploadParams & { readonly mimeType: string }
) =>
  Effect.gen(function* () {
    const { path, bucket, uploadedBy, mimeType } = write
    // Signing refused a stored key; the key may have been taken since.
    if (yield* objectStoredAt(path, bucket)) return objectAlreadyStored(c)

    const content = yield* finishedSpool(spool)
    const storage = yield* StorageService
    // Create-only: a file stored at the path since the check above is kept (409).
    // A cut upload is never stored: its caller was already told it failed.
    const result = yield* storeUnlessCut(
      c,
      Effect.result(
        storage.upload(path, content, mimeType, {
          bucket,
          uploadedById: uploadedBy,
          mode: 'create-only',
        })
      )
    )
    if (result instanceof Response) return result
    if (result._tag === 'Failure') {
      // A token names bucket and path independently, so a caller who may sign here
      // can aim one at a key another bucket owns. Storage refuses that write as
      // not-found; answer 404 like an absent key, keeping the boundary hidden (S1).
      return signedUploadFailure(c, (result.failure as { readonly cause?: unknown }).cause)
    }
    return yield* respondWith(
      c,
      Effect.succeed({ success: true, path }),
      signedUploadResponseSchema
    )
  })
