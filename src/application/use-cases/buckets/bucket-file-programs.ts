/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The four things a bucket endpoint actually DOES: read a file, transform one,
 * write one, and remove one — plus the quota question a write has to ask first.
 *
 * Each declares the `StorageService` port and nothing else. No Hono context, no
 * status codes, no headers: a caller that is not HTTP (the automation `file:*`
 * actions, a CLI, the static build) reaches the same programs and gets the same
 * refusals. Turning a `StorageError` into 404-versus-500, and a transform
 * rejection into 400-versus-500, is the HTTP caller's job — the distinction
 * needs `isNotFoundError`, which is a wire-level judgement about a message, not
 * a property of the operation.
 */

import { Data, Effect, Option } from 'effect'
import {
  ImageTransformService,
  type NegotiatedTransformFailure,
} from '@/application/ports/services/image-transform-service'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  StorageService,
  isStorageObjectNotFound,
} from '@/application/ports/services/storage-service'
import { readRecordedFile } from '@/application/use-cases/buckets/recorded-file-read'
import { inferMimeFromKey } from '@/domain/kernel/identity/mime-types'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type {
  StorageError,
  StoredSpelling,
  UploadContent,
} from '@/application/ports/services/storage-service'
import type { TransformParams } from '@/domain/models/app/buckets/image-transform-params'

/**
 * The requested transform could not be produced.
 *
 * A tagged failure rather than an `{ ok: false }` return, because it is a
 * failure: the caller asked for bytes this file or this build cannot produce,
 * and there is no silent passthrough because answering with the UNtransformed
 * bytes would let an operator believe a transform had run.
 * `failure.reason` distinguishes an undecodable source and a missing encoder
 * (both the caller's problem) from a genuine pipeline fault.
 */
export class ImageTransformRejected extends Data.TaggedError('ImageTransformRejected')<{
  readonly failure: NegotiatedTransformFailure
}> {}

/** Bytes ready to be served, with the content type they are actually in. */
export interface TransformedFile {
  readonly bytes: Uint8Array
  readonly contentType: string
}

/**
 * Read a file's bytes from the bucket it belongs to, no further than the size
 * its catalogue row records: bytes that outgrew the row fail the read rather
 * than being read whole.
 */
export const readBucketFile = (input: {
  readonly key: string
  readonly bucket: string
}): Effect.Effect<Uint8Array, StorageError, StorageService | OrganizationBoundary> =>
  readRecordedFile(input.key, input.bucket).pipe(Effect.withSpan('buckets.read-file'))

/**
 * Read a file and run the on-the-fly image transform over it.
 *
 * The `Accept` header drives format negotiation when no explicit `format` was
 * supplied, which is why an image download with no transform parameters still
 * comes through here — it may still be transcoded.
 *
 * When the transform produced a concrete output format the content type reflects
 * THAT format; otherwise it is the type the catalogue recorded when the file was
 * stored (the type its content was judged to be), and the key's suffix only for
 * a file the catalogue has no row for.
 */
export const produceTransformedFile = (input: {
  readonly key: string
  readonly bucket: string
  readonly transform: TransformParams
  readonly acceptHeader: string | undefined
}): Effect.Effect<
  TransformedFile,
  StorageError | ImageTransformRejected,
  StorageService | OrganizationBoundary | ImageTransformService
> =>
  Effect.gen(function* () {
    const source = yield* readBucketFile({ key: input.key, bucket: input.bucket })
    const transformed = yield* (yield* ImageTransformService).negotiateTransform(
      source,
      input.transform,
      input.acceptHeader
    )
    if (!transformed.ok) return yield* new ImageTransformRejected({ failure: transformed })
    if (transformed.contentType !== undefined) {
      return { bytes: transformed.bytes, contentType: transformed.contentType }
    }
    const facts = yield* (yield* StorageService).catalogFacts([input.key], input.bucket)
    return {
      bytes: transformed.bytes,
      contentType: facts.get(input.key)?.contentType ?? inferMimeFromKey(input.key),
    }
  }).pipe(Effect.withSpan('buckets.produce-transformed-file'))

/**
 * Write a file's bytes into a bucket under an already-resolved key, recording
 * `uploadedById` — the signed-in person behind the write — as its uploader.
 * `content` is the bytes, or an upload spooled as it arrived, which the store
 * reads as a stream.
 */
export const storeBucketFile = (input: {
  readonly key: string
  readonly content: UploadContent
  readonly mimeType: string
  readonly bucket: string
  readonly uploadedById?: string
}): Effect.Effect<void, StorageError, StorageService | OrganizationBoundary> =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    yield* storage.upload(input.key, input.content, input.mimeType, {
      bucket: input.bucket,
      uploadedById: input.uploadedById,
    })
  }).pipe(Effect.withSpan('buckets.store-file'))

/** Whether a bucket holds an object at a key, and who the catalog says uploaded it. */
export type StoredObjectOwner =
  { readonly stored: false } | { readonly stored: true; readonly uploadedBy: string | undefined }

/**
 * Who uploaded the object a bucket holds at `key` — what the owner-or-admin
 * rule reads before a delete or an overwrite. A key the bucket does not hold
 * (absent, or another bucket's) answers `stored: false`; any other storage
 * failure propagates, so an outage is never mistaken for "nobody's".
 */
export const readStoredObjectOwner = (input: {
  readonly key: string
  readonly bucket: string
}): Effect.Effect<StoredObjectOwner, StorageError, StorageService | OrganizationBoundary> =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const found = yield* Effect.result(storage.getMetadata(input.key, input.bucket))
    if (found._tag === 'Success') {
      return { stored: true, uploadedBy: found.success.uploadedBy } as const
    }
    if (isStorageObjectNotFound(found.failure)) return { stored: false } as const
    return yield* found.failure
  }).pipe(Effect.withSpan('buckets.read-object-owner'))

/**
 * The stored object, other than `key` itself and in any bucket, that a write
 * at `key` would land on — what a write door reads to answer a second spelling
 * of a stored key the way the stored key itself would be answered.
 */
export const readOtherSpelling = (input: {
  readonly key: string
}): Effect.Effect<
  StoredSpelling | undefined,
  StorageError,
  StorageService | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    return Option.getOrUndefined(yield* storage.findOtherSpelling(input.key))
  }).pipe(Effect.withSpan('buckets.read-other-spelling'))

/** Remove a file from a bucket. */
export const removeBucketFile = (input: {
  readonly key: string
  readonly bucket: string
}): Effect.Effect<void, StorageError, StorageService | OrganizationBoundary> =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    // Bracket notation: `storage.delete(...)` trips drizzle/enforce-delete-with-where.
    yield* storage['delete'](input.key, input.bucket)
  }).pipe(Effect.withSpan('buckets.remove-file'))

/** What the deployment-wide storage cap has to say about one incoming upload. */
export type QuotaVerdict =
  | { readonly kind: 'allowed' }
  | { readonly kind: 'exceeded'; readonly projected: number; readonly cap: number }

/** How much the deployment-wide storage cap leaves: the cap and what is stored now. */
export interface StorageRoom {
  readonly cap: number
  readonly used: number
}

/**
 * The room `STORAGE_MAX_TOTAL_SIZE` leaves: `undefined` when there is no cap,
 * or when the total cannot be read. Read ONCE before an upload streams in, so
 * the bytes can be counted against it as they arrive ({@link quotaVerdictOf}).
 *
 * The cap is an operator lever, so an unset or unparseable value means "no cap"
 * rather than "no uploads". A probe that FAILS also means no cap: the upload
 * itself is about to touch the same backend and will surface any genuine
 * connectivity problem with a better message than a quota check could — and
 * refusing every upload because the total could not be read would turn a
 * read-side outage into a write-side one.
 */
export const readStorageRoom: Effect.Effect<
  StorageRoom | undefined,
  never,
  StorageService | OrganizationBoundary
> = ProcessEnv.pipe(
  Effect.flatMap((env) => {
    const cap = totalSizeCapOf(env)
    if (cap === undefined) return Effect.undefined
    return Effect.gen(function* () {
      const used = yield* (yield* StorageService).getTotalBytes
      return { cap, used }
    }).pipe(
      // effect-swallow: an unreadable total must not block a write; the store the upload goes to reports a real outage itself (see this constant's doc comment).
      Effect.orElseSucceed(() => undefined),
      Effect.withSpan('buckets.read-storage-room')
    )
  })
)

/** Whether `incomingSize` more bytes fit in `room`; no room read means no cap. */
export const quotaVerdictOf = (
  room: StorageRoom | undefined,
  incomingSize: number
): QuotaVerdict => {
  if (room === undefined) return { kind: 'allowed' }
  const projected = room.used + incomingSize
  return projected > room.cap ? { kind: 'exceeded', projected, cap: room.cap } : { kind: 'allowed' }
}

/** Decide whether one more upload of `incomingSize` bytes fits under `STORAGE_MAX_TOTAL_SIZE`. */
export const checkStorageQuota = (
  incomingSize: number
): Effect.Effect<QuotaVerdict, never, StorageService | OrganizationBoundary> =>
  readStorageRoom.pipe(
    Effect.map((room) => quotaVerdictOf(room, incomingSize)),
    Effect.withSpan('buckets.check-quota')
  )

/** `STORAGE_MAX_TOTAL_SIZE` as a positive byte count, or `undefined` for "no cap". */
const totalSizeCapOf = (env: Readonly<Record<string, string | undefined>>): number | undefined => {
  const maxTotalSizeEnv = env['STORAGE_MAX_TOTAL_SIZE']
  if (maxTotalSizeEnv === undefined || maxTotalSizeEnv === '') return undefined
  const cap = parseInt(maxTotalSizeEnv, 10)
  return Number.isFinite(cap) && cap > 0 ? cap : undefined
}
