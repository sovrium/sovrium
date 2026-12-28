/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The download half of Sovrium's signed storage URLs: `GET
 * /api/buckets/:bucketName/signed` verifies the token and streams the object.
 */

import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService, type BucketBinding } from '@/application/ports/services/storage-service'
import { downloadLinkEnded } from '@/application/use-cases/buckets/file-link-end'
import {
  probeStoredFile,
  readRecordedFile,
} from '@/application/use-cases/buckets/recorded-file-read'
import {
  signedLinkDisplay,
  verifiedDownloadBinding,
} from '@/application/use-cases/buckets/signed-download-binding'
import { resolveSignBucket } from '@/application/use-cases/buckets/signed-url-minting'
import {
  inferMimeFromKey,
  isFramablePreviewKey,
  servedDisposition,
} from '@/domain/kernel/identity/mime-types'
import { isPrivateAttachmentKey } from '@/domain/kernel/identity/storage-key'
import { buildContentDisposition } from '@/domain/kernel/url/content-disposition'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { rangedFileResponse } from '@/presentation/api/buckets/ranged-response'
import { bucketNotFound } from '@/presentation/api/buckets/write-gate'
import { storageErrorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { isNotFoundError } from '@/presentation/api/runtime/error-sanitizer'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { readRequestQuery } from '@/presentation/api/runtime/request-query'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { UNTRUSTED_FILE_CSP } from '@/presentation/api/runtime/untrusted-file-headers'
import type { App } from '@/domain/models/app'
import type { SignedUrlDisplay } from '@/domain/models/app/buckets/signed-url-service'
import type { Context } from 'hono'

/**
 * Check whether a stored object exists as a download would find it, reading at
 * most its first piece. A chat attachment answers as absent: no bucket route
 * signs or serves one.
 */
export const fileExists = (path: string, bucket: string) =>
  isPrivateAttachmentKey(path)
    ? Effect.succeed(false)
    : // effect-swallow: an unreadable object is one no signed URL can serve; the caller answers its 404.
      Effect.map(Effect.result(probeStoredFile(path, bucket)), (read) => read._tag === 'Success')

/**
 * Strip the `<uuid>-` prefix the upload handler prepends, so signed downloads
 * expose the original filename in the Content-Disposition header.
 */
function stripUuidPrefix(key: string): string {
  const match = key.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(.+)$/i)
  return match?.[1] ?? key
}

/**
 * Build the Content-Disposition header value, through the one builder that
 * escapes an uploaded name for a header (`buildContentDisposition`).
 *
 * SECURITY (Finding #2): a file is `inline` only when its STORED type and its
 * name both say a raster image (`servedDisposition`), so markup named `.png`,
 * an SVG or any other type is an `attachment` and never renders in a document
 * context where it could act.
 */
function buildSignedContentDisposition(path: string, storedType: string): string {
  return buildContentDisposition(fileNameOf(path), servedDisposition(path, storedType))
}

/** The name a served object is saved or shown under: its key's last segment, unprefixed. */
function fileNameOf(path: string): string {
  return stripUuidPrefix(path).split('/').at(-1) ?? path
}

/**
 * The headers a served object answers with.
 *
 * Every download keeps the blocking CSP — even if a browser renders the bytes,
 * no embedded script / network / style can execute (Finding #2) — and the
 * platform's refusal to be framed. The one exception is the address a
 * `file-preview` frames: signed with the `inline` display claim AND naming a
 * framable type (a PDF), it is served `inline` and may be framed by this
 * origin's own pages, under the same `default-src 'none'`. A link signed for
 * download, or an inline link to any other type, is never framable.
 */
function servedHeaders(
  path: string,
  display: SignedUrlDisplay | undefined,
  storedType: string
): Readonly<Record<string, string>> {
  const base = { 'Content-Type': storedType, 'X-Content-Type-Options': 'nosniff' }
  // Framed only when the name AND the stored (judged) type say PDF.
  if (display === 'inline' && isFramablePreviewKey(path) && storedType === 'application/pdf') {
    return {
      ...base,
      'Content-Disposition': buildContentDisposition(fileNameOf(path), 'inline'),
      'Content-Security-Policy': `${UNTRUSTED_FILE_CSP}; frame-ancestors 'self'`,
      'X-Frame-Options': 'SAMEORIGIN',
    }
  }
  return {
    ...base,
    'Content-Disposition': buildSignedContentDisposition(path, storedType),
    'Content-Security-Policy': UNTRUSTED_FILE_CSP,
  }
}

/** The type the catalogue recorded for `path` when it was stored; the key's suffix only for a file with no row. */
const storedTypeOf = (path: string, bucket: BucketBinding) =>
  typeof bucket === 'string'
    ? Effect.map(
        Effect.flatMap(StorageService, (storage) => storage.catalogFacts([path], bucket)),
        (facts) => facts.get(path)?.contentType ?? inferMimeFromKey(path)
      )
    : Effect.succeed(inferMimeFromKey(path))

/** The one answer of a link whose file is not there to be read, whatever the reason. */
const fileNotFound = (c: Context): Response => notFound(c, 'File not found')

/** What a verified download link names. */
interface VerifiedDownload {
  readonly path: string
  readonly bucket: BucketBinding
  readonly display: SignedUrlDisplay | undefined
}

/** The stored file, or the answer of a read that failed. */
const servedFile = (c: Context, { path, bucket, display }: VerifiedDownload) =>
  Effect.match(Effect.all([readRecordedFile(path, bucket), storedTypeOf(path, bucket)]), {
    onFailure: (failure) => {
      const { cause } = failure as { readonly cause?: unknown }
      return isNotFoundError(cause)
        ? fileNotFound(c)
        : c.json(storageErrorBody('Download failed', 'STORAGE_ERROR'), 500)
    },
    onSuccess: ([bytes, storedType]) =>
      rangedFileResponse(c.req.header('Range'), bytes, servedHeaders(path, display, storedType)),
    // The link was made by someone who reads the file: it opens for whoever holds it.
  }).pipe(withinReach(NEUTRAL_REACH))

/**
 * Download `path` via the StorageService and stream it back to the client. The
 * link of a file whose organisation has closed answers as a file that is not there.
 */
function streamSignedDownload(
  c: Context,
  app: App,
  link: VerifiedDownload
): Promise<Response> | Response {
  // A chat attachment is served by the chat's own route only, as if absent here.
  if (isPrivateAttachmentKey(link.path)) return fileNotFound(c)
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.flatMap(downloadLinkEnded(app, link.path), (ended) =>
        ended ? Effect.succeed(fileNotFound(c)) : servedFile(c, link)
      )
    )
  )
}

/**
 * Handle GET /api/buckets/:bucketName/signed.
 *
 * Serves a file referenced by a signed download URL. Verifies the HMAC token
 * and expiry before streaming bytes — no session is required, the token is
 * the proof of authorization. Without a valid one the answer is the same for
 * any bucket name, whether or not the app has that bucket.
 */
export function createHandleSignedServe(app: App) {
  return (c: Context): Promise<Response> | Response => {
    const bucketName = c.req.param('bucketName') ?? ''
    const query = readRequestQuery(c)
    const { path, token } = query
    const operation = query['op'] === 'upload' ? 'upload' : 'download'
    const expires = Number(query['expires'])

    if (!path || !token || !Number.isFinite(expires)) {
      return c.json(storageErrorBody('Invalid signed URL', 'BAD_REQUEST'), 400)
    }

    // A download GET against an upload-only token is an operation mismatch.
    if (operation !== 'download') {
      return c.json(storageErrorBody('Operation mismatch', 'FORBIDDEN'), 403)
    }

    const display = signedLinkDisplay(query)
    const claims = { bucket: bucketName, path, expires }
    const binding = verifiedDownloadBinding(query, claims, token, requestEnv(c))
    if (binding === undefined) {
      return c.json(storageErrorBody('Invalid signature', 'FORBIDDEN'), 403)
    }
    if (Date.now() > expires) {
      return c.json(storageErrorBody('Signed URL expired', 'FORBIDDEN'), 403)
    }
    // Asked last: only somebody holding a signature this app made learns that the
    // bucket it names is no longer there.
    if (!resolveSignBucket(app, bucketName)) return bucketNotFound(c)

    return streamSignedDownload(c, app, { path, bucket: binding, display })
  }
}
