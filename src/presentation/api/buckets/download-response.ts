/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Turning a bucket download — or its refusal — into an HTTP response.
 *
 * Everything here is response shaping: headers, the long-lived cache directive,
 * the two total mappings from a program's typed failure onto a status, and the
 * transform cache in front of the one program that produces the bytes. They sit
 * beside `buckets.ts` rather than inside it so the handler file reads as routing
 * and gating, which is all it should be.
 *
 * The 404-versus-500 split is the reason `storageFailureResponse` cannot move
 * to the application layer with the program it serves: it needs
 * `isNotFoundError`, a judgement about a DRIVER's message (S3 `NoSuchKey`,
 * local `ENOENT`, the bytea backend's "File not found"), which is a wire-level
 * concern rather than a property of the read.
 */

import { Effect } from 'effect'
import { produceTransformedFile } from '@/application/use-cases/buckets/bucket-file-programs'
import { keepImageVariant, readImageVariant } from '@/application/use-cases/buckets/image-variants'
import { inferMimeFromKey, isImageKey } from '@/domain/kernel/identity/mime-types'
import { isPrivateAttachmentKey } from '@/domain/kernel/identity/storage-key'
import { buildContentDisposition } from '@/domain/kernel/url/content-disposition'
import {
  buildTransformCacheKey,
  buildTransformETag,
  resolveTransformOutputFormat,
} from '@/domain/models/app/buckets/image-transform-cache-key'
import {
  downloadTransformParams,
  hasTransformParams,
} from '@/domain/models/app/buckets/image-transform-params'
import {
  parsePresetEnv,
  resolvePresetTransform,
} from '@/domain/models/app/buckets/image-transform-presets'
import { logError } from '@/infrastructure/logging/logger'
import { rangedFileResponse } from '@/presentation/api/buckets/ranged-response'
import { storageErrorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { requestLogAttributes } from '@/presentation/api/runtime/context-helpers'
import { isNotFoundError } from '@/presentation/api/runtime/error-sanitizer'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { UNTRUSTED_FILE_CSP } from '@/presentation/api/runtime/untrusted-file-headers'
import type { NegotiatedTransformFailure } from '@/application/ports/services/image-transform-service'
import type { StorageError } from '@/application/ports/services/storage-service'
import type { TransformParams } from '@/domain/models/app/buckets/image-transform-params'
import type { Context } from 'hono'

/** Long-lived cache lifetime of a file anyone may download: one year, by any cache. */
export const TRANSFORM_CACHE_CONTROL = 'public, max-age=31536000, immutable'

/** A file served after an access check: one year, by the reader's own browser only. */
export const PRIVATE_TRANSFORM_CACHE_CONTROL = 'private, max-age=31536000, immutable'

/** Who may keep a downloaded file: any cache, or the reader's browser alone. */
export type DownloadCacheScope = 'shared' | 'reader'

const cacheControlFor = (scope: DownloadCacheScope): string =>
  scope === 'shared' ? TRANSFORM_CACHE_CONTROL : PRIVATE_TRANSFORM_CACHE_CONTROL

/**
 * Build the final HTTP response for a download from the cached bytes +
 * metadata, attaching the long-term `Cache-Control` and content `ETag`
 * headers. The same shape is used whether the bytes came from the transform
 * cache or were just produced. A file sent as stored answers the one byte
 * range its request asks for (`rangeHeader`); a transformed image is always
 * sent whole, so it passes none.
 */
export function buildTransformResponse(
  key: string,
  cached: { readonly bytes: Uint8Array; readonly contentType: string; readonly etag: string },
  options: { readonly scope: DownloadCacheScope; readonly rangeHeader?: string | undefined }
): Response {
  const headers = {
    'Content-Type': cached.contentType,
    'Content-Disposition': buildContentDisposition(stripUuidPrefix(key)),
    'Content-Security-Policy': UNTRUSTED_FILE_CSP,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': cacheControlFor(options.scope),
    ETag: cached.etag,
  }
  if (options.rangeHeader !== undefined) {
    return rangedFileResponse(options.rangeHeader, cached.bytes, headers)
  }
  // Copy bytes into a fresh ArrayBuffer-backed Uint8Array. TypeScript 6's
  // bare `Uint8Array` defaults to `Uint8Array<ArrayBufferLike>`, which is not
  // assignable to `BodyInit` (which requires `Uint8Array<ArrayBuffer>`).
  return new Response(Uint8Array.from(cached.bytes), { status: 200, headers })
}

/**
 * Strip the `<uuid>-` prefix the upload handler prepends, so downloads expose
 * the original filename in the Content-Disposition header.
 */
function stripUuidPrefix(key: string): string {
  const match = key.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(.+)$/i)
  return match?.[1] ?? key
}

/** What a caller is told when the stored file is no image the pipeline can read. */
export const UNDECODABLE_IMAGE_MESSAGE = 'Stored file is not a decodable image'

/** What a caller is told when this build cannot encode the requested format. */
export const UNAVAILABLE_FORMAT_MESSAGE = 'Requested image format is not available on this server'

/**
 * The 422 sentence for an oversized source, composed from the declared
 * dimensions and the engine's own limit: the caller acts on those two numbers.
 */
export const tooLargeImageMessage = (size: {
  readonly width: number
  readonly height: number
  readonly pixelLimit: number
}): string =>
  `Stored image is too large to transform: the image is ${size.width}x${size.height} ` +
  `(${size.width * size.height} pixels), above the ${size.pixelLimit}-pixel limit for ` +
  'transforms. Download the original instead.'

/**
 * Turn a transform failure into HTTP.
 *
 * An undecodable stored file, or an encoder this build does not carry, is a
 * `400`: the caller asked for something this file or this machine cannot
 * produce, and saying so is the entire reason the silent passthrough was
 * removed. A source whose header declares more pixels than the pipeline will
 * decode is a `422`: the request is well-formed, this file cannot honour it,
 * and the original still downloads untouched. Anything else is a genuine server
 * fault and reports as `500`.
 *
 * Every answer is the engine's own text. The pipeline's message describes the
 * server's image stack, not anything the caller can change, so it goes to the
 * server's log under the request id and never into the body.
 */
export function transformFailureResponse(
  c: Context,
  failure: Readonly<NegotiatedTransformFailure>
): Response {
  if (failure.reason === 'failed') {
    logError('[buckets] image transform failed', failure.message, requestLogAttributes(c))
    return c.json(storageErrorBody('Image transform failed', 'TRANSFORM_ERROR'), 500)
  }
  logError(
    `[buckets] image transform refused (${failure.reason})`,
    failure.message,
    requestLogAttributes(c)
  )
  if (failure.reason === 'too-large') {
    return c.json(storageErrorBody(tooLargeImageMessage(failure), 'VALIDATION_ERROR'), 422)
  }
  const error =
    failure.reason === 'undecodable' ? UNDECODABLE_IMAGE_MESSAGE : UNAVAILABLE_FORMAT_MESSAGE
  return c.json(storageErrorBody(error, 'BAD_REQUEST'), 400)
}

/**
 * Turn a storage failure into HTTP.
 *
 * `isNotFoundError` is the single canonical "is 404?" — see it for the patterns
 * covered (S3 NoSuchKey, local ENOENT, bytea "File not found", etc.). A genuine
 * fault is logged; an absent key is not, because that is ordinary traffic.
 */
export function storageFailureResponse(c: Context, failure: StorageError, label: string): Response {
  const { cause } = failure
  const isNotFound = isNotFoundError(cause)
  if (!isNotFound) {
    logError(label, failure, requestLogAttributes(c))
  }
  // A fixed message: the cause, logged above, carries the store's own text
  // (a path on a local disk, a query on the database), never the caller's.
  return isNotFound
    ? notFound(c, 'File not found')
    : c.json(storageErrorBody('Download failed', 'STORAGE_ERROR'), 500)
}

/**
 * What a download answers once it may be served: the response itself when
 * nothing has to be read (a chat attachment, a refused transform), or the
 * program that answers from the variant cache (a matching `If-None-Match`, a
 * cache hit) or produces the bytes.
 */
export const planDownload = (c: Context, key: string, bucket: string, scope: DownloadCacheScope) =>
  // A chat attachment is served by the chat's route alone: here it is absent.
  isPrivateAttachmentKey(key)
    ? notFound(c, 'File not found')
    : serveTransformedDownload(c, key, { bucket, scope })

/** The bucket a download reads from, and who may keep the answer. */
interface DownloadTarget {
  readonly bucket: string
  readonly scope: DownloadCacheScope
  /** The `Range` header to honour, absent when the file is transformed and so sent whole. */
  readonly rangeHeader?: string | undefined
}

/**
 * Resolve any on-the-fly image transform request for a bucket download and
 * stream the result. Handles `?width=&height=&fit=&format=&quality=`
 * plus the named `?preset=` shorthand (resolved from the operator-controlled
 * `STORAGE_TRANSFORM_PRESETS` env var).
 *
 * Invalid transform parameters (the withdrawn `crop`, an unsupported `fit` or
 * `format`, an unknown preset name, or a `?preset=` with no presets configured)
 * are rejected with HTTP 400 before the storage lookup runs. Even without
 * explicit transform params, an image download may still be transcoded by
 * `Accept`-header format negotiation, so the default-params path always runs.
 */
function serveTransformedDownload(c: Context, key: string, target: DownloadTarget) {
  const query = c.req.query()
  const hasPreset = query['preset'] !== undefined && query['preset'] !== ''
  if (!hasPreset && !hasTransformParams(query)) {
    const params = downloadTransformParams(key)
    // A file sent as stored answers a byte range; a negotiated image is sent whole.
    // No header is the empty one: ranges are offered, and the whole file is sent.
    const rangeHeader = params.format === 'origin' ? (c.req.header('Range') ?? '') : undefined
    return serveFileDownload(c, key, params, { ...target, rangeHeader })
  }

  const presets = parsePresetEnv(requestEnv(c)['STORAGE_TRANSFORM_PRESETS'])
  // A preset-env parse error is an operator misconfiguration — the server
  // startup path rejects it, so by the time a
  // request runs the env is known-valid. Defensive 400 keeps types total.
  const parsed = presets.ok
    ? resolvePresetTransform(query, presets.presets)
    : { ok: false as const, error: presets.error }
  if (!parsed.ok) {
    return c.json(storageErrorBody(parsed.error, 'BAD_REQUEST'), 400)
  }
  // Explicit transform params (e.g. `?width=`) only apply to images.
  // Reject non-image files up front with HTTP 400 — a PDF or text file
  // cannot be resized/transcoded, so the request is a client error.
  if (!isImageKey(key)) {
    return c.json(
      storageErrorBody('Transform parameters can only be applied to image files', 'BAD_REQUEST'),
      400
    )
  }
  return serveFileDownload(c, key, parsed.params, target)
}

/**
 * Stream a file's bytes back to the client, transformed if the request asked
 * for it and cached by ETag either way.
 *
 * A matching `If-None-Match` short-circuits to 304 before storage is touched,
 * and a cache hit serves the previously transformed bytes directly; only a miss
 * reads the stored original. The variant cache is read and filled through the
 * `ImageVariantCache` port.
 */
function serveFileDownload(
  c: Context,
  key: string,
  transform: TransformParams,
  target: DownloadTarget
) {
  const { bucket, scope, rangeHeader } = target
  const acceptHeader = c.req.header('Accept')
  const resolvedFormat = resolveTransformOutputFormat(transform, acceptHeader)
  const cacheKey = buildTransformCacheKey(key, transform, resolvedFormat, bucket)
  const etag = buildTransformETag(cacheKey, (input) => Bun.hash(input).toString(16))

  return Effect.flatMap(readImageVariant(cacheKey), (hit) => {
    if (c.req.header('If-None-Match') === etag) {
      // The 304 carries the type its 200 sent (the cached one, else the key's),
      // so the compression step names `Accept-Encoding` in its `Vary` as in the
      // 200's, then drops it. Storage stays untouched.
      return Effect.succeed(
        c.body(null, 304, {
          'Content-Type': hit?.contentType ?? inferMimeFromKey(key),
          'Cache-Control': cacheControlFor(scope),
          ETag: etag,
        })
      )
    }

    if (hit !== undefined) {
      return Effect.succeed(buildTransformResponse(key, hit, { scope, rangeHeader }))
    }

    return produceTransformResponse(c, key, transform, {
      cacheKey,
      etag,
      acceptHeader,
      bucket,
      scope,
      rangeHeader,
    })
  })
}

/**
 * Cache-miss path of {@link serveFileDownload}: produce the transformed bytes,
 * populate the transform cache, and build the HTTP response.
 */
function produceTransformResponse(
  c: Context,
  key: string,
  transform: TransformParams,
  ctx: {
    readonly cacheKey: string
    readonly etag: string
    readonly acceptHeader?: string
    readonly bucket: string
    readonly scope: DownloadCacheScope
    readonly rangeHeader: string | undefined
  }
) {
  return Effect.matchEffect(
    produceTransformedFile({
      key,
      bucket: ctx.bucket,
      transform,
      acceptHeader: ctx.acceptHeader,
    }),
    {
      onFailure: (failure) =>
        Effect.succeed(
          failure._tag === 'ImageTransformRejected'
            ? transformFailureResponse(c, failure.failure)
            : storageFailureResponse(c, failure, '[buckets] download (transform path) failed')
        ),
      onSuccess: (produced) => {
        const cached = { ...produced, etag: ctx.etag }
        // Populate the cache so identical subsequent requests skip the transform.
        return Effect.map(keepImageVariant(ctx.cacheKey, cached), () =>
          buildTransformResponse(key, cached, {
            scope: ctx.scope,
            rangeHeader: ctx.rangeHeader,
          })
        )
      },
    }
  )
}
