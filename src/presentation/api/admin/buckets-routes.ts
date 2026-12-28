/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Admin endpoints for the bucket domain.
 *
 * The three READS — `GET /api/admin/buckets`, `/overview` and
 * `/:bucketName/files` — are admin read-registry entries
 * (`application/use-cases/admin/buckets-read-operations.ts`), mounted here
 * through `chainAdminReadRoutes`: the route, its OpenAPI operation and its MCP
 * admin tool are one entry, each emitting its `bucket.{list|overview|files}.
 * queried` audit entry (canonical `resource.type === 'bucket'`).
 *
 * The console UPLOAD (`POST /api/admin/buckets/:bucketName/files`) is an action
 * and stays hand-written below.
 *
 * Every endpoint is gated upstream by `requireAdminTier()` (admin + operator);
 * unauthenticated and non-admin-tier callers receive 404 per anti-enumeration
 * (S1).
 */

import { Effect } from 'effect'
import { BUCKETS_READ_OPERATIONS } from '@/application/use-cases/admin/admin-read-registry'
import { resolveUploadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import { buildUploadStorageKey } from '@/application/use-cases/buckets/upload-key'
import { judgeBucketUpload } from '@/application/use-cases/buckets/upload-policy'
import { isAnsweredRollback } from '@/domain/errors/answered-before-commit-error'
import { writeOwnerGoneIn } from '@/domain/errors/organization-erasing-error'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { bucketFileUploadResponseSchema } from '@/domain/models/api/admin/buckets/upload'
import { bucketIdForName, declaredBucketNames } from '@/domain/models/app/buckets/bucket-identity'
import { logError } from '@/infrastructure/logging/logger'
import { emitAuditEventAs } from '@/presentation/api/admin/audit-events'
import { storeConsoleUpload } from '@/presentation/api/admin/console-upload-store'
import { chainAdminReadRoutes } from '@/presentation/api/admin/read-operation-routes'
import { acceptsUploadBody } from '@/presentation/api/middleware/request-body-limit'
import { notFound, payloadTooLarge } from '@/presentation/api/runtime/auth-helpers'
import { requestLogAttributes } from '@/presentation/api/runtime/context-helpers'
import { readMultipartFile } from '@/presentation/api/runtime/multipart-file'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
  toErrorResponse,
} from '@/presentation/api/runtime/run-effect'
import { rejectUpload } from '@/presentation/api/runtime/upload-rejection'
import type { App } from '@/domain/models/app'
import type { ContextWithSession } from '@/presentation/api/middleware/auth'
import type { Context, Hono } from 'hono'

/** Whether `name` is a bucket the app exposes — the built-in `system` or a declared one. */
const isExposedBucket = (app: App, name: string | undefined): name is string =>
  name !== undefined && declaredBucketNames(app.buckets).includes(name)

/**
 * The console's frugal size cap (10 MB) for a bucket that declares no
 * `maxFileSize`, mirroring the signed-URL default. A declared cap and
 * `allowedMimeTypes` are the bucket's own rules, applied as the public upload
 * applies them (`judgeBucketUpload`, 413 / 400).
 */
const ADMIN_UPLOAD_MAX_SIZE = 10 * 1024 * 1024

const adminErrorBody = (message: string, code: string) => ({ success: false, message, code })

/**
 * POST /api/admin/buckets/:bucketName/files handler — the admin console's file
 * upload. The write counterpart to {@link handleListBucketFiles}; it wires the
 * file browser's "Ajouter un fichier" modal to a real backend.
 *
 * Consumes a `multipart/form-data` body with a single `file` part (the SAME
 * wire format the public upload route accepts). The file is stored under the
 * shared `<uuid>-<filename>` key convention ({@link buildUploadStorageKey}),
 * then the just-written `system.file_storage_metadata` row is read back so the
 * response carries the canonical, list-consistent `bucketFileItemSchema` shape
 * (`{ key, filename, size, mimeType, createdAt }`) under a `{ success, file }`
 * envelope (S4 — never a raw storage row).
 *
 * The bucket's `maxFileSize` and `allowedMimeTypes` are applied before the
 * storage write with the public upload's statuses (413 / 400); a bucket with no
 * declared cap gets the console's 10 MB default. The endpoint is gated
 * upstream by `requireAdminTier()` (admin + operator); unauthenticated and
 * non-admin-tier callers receive 404 per anti-enumeration (S1) — the gate is
 * the method-agnostic `.use('/api/admin/buckets/*', …)` middleware, so the POST
 * is admin-guarded automatically. One `bucket.file.uploaded` audit entry is
 * emitted on success (canonical `resource.type === 'bucket'`).
 */
async function handleUploadBucketFile(c: Context, app: App): Promise<Response> {
  const bucket = c.req.param('bucketName')
  if (!isExposedBucket(app, bucket)) return notFound(c, 'Not found')
  // The multipart body's `file` part, a binary File or nothing.
  const posted = await readMultipartFile(c, 'file')
  if (posted === undefined) {
    return c.json({ success: false, message: 'No file provided', code: 'BAD_REQUEST' }, 400)
  }

  // The bucket's own rules first (filename, declared size cap, the type its
  // content shows), answered with the public upload's statuses; then the
  // console default cap.
  if (posted.name.length === 0) {
    return c.json(adminErrorBody('Invalid filename', 'BAD_REQUEST'), 400)
  }
  const rules = resolveUploadBucket(app, bucket) ?? { name: bucket }
  const bytes = new Uint8Array(await posted.arrayBuffer())
  const declared = { name: posted.name, bytes, declaredType: posted.type }
  const judged = judgeBucketUpload(rules, declared, requestEnv(c))
  if ('reason' in judged) return rejectUpload(c, judged, adminErrorBody)
  const file = new File([bytes], posted.name, { type: judged.type })
  if (rules.maxFileSize === undefined && file.size > ADMIN_UPLOAD_MAX_SIZE) {
    return payloadTooLarge(
      c,
      `File size ${file.size} bytes exceeds the ${ADMIN_UPLOAD_MAX_SIZE}-byte limit`
    )
  }

  return persistAdminUpload(c, file, bucket)
}

/**
 * Persist a validated admin-console upload via the configured `StorageService`,
 * read back the catalog metadata, validate the response against
 * `bucketFileUploadResponseSchema`, emit the `bucket.file.uploaded` audit entry,
 * and return the 201 response. Extracted from {@link handleUploadBucketFile} to
 * keep that handler under the per-function statement/line thresholds — mirrors
 * the public route's `persistUpload` extraction.
 */
async function persistAdminUpload(c: Context, file: File, bucket: string): Promise<Response> {
  const session = (c as ContextWithSession).var.session!
  const arrayBuffer = await file.arrayBuffer()
  const content = new Uint8Array(arrayBuffer)
  const mimeType = file.type || 'application/octet-stream'

  // Upload, then read back the catalog metadata so the response carries the
  // canonical size/createdAt from `system.file_storage_metadata` (the same
  // source the list endpoint reads) rather than echoing request-side values.
  // A request answered in its handler's place keeps no file (`console-upload-store.ts`).
  const program = Effect.flatMap(buildUploadStorageKey(file.name), (key) =>
    storeConsoleUpload({
      key,
      content,
      mimeType,
      bucket,
      uploadedById: session.userId,
    })
  )

  return runHandlerEffect(c, answerFailures(c, answerAdminUpload(c, program, { file, bucket })))
}

/** What the file list says of a stored object, read off its catalog row. */
const listedFile = (meta: {
  readonly key: string
  readonly size: number
  readonly contentType: string
  readonly lastModified: string
}) => ({
  key: meta.key,
  size: meta.size,
  mimeType: meta.contentType,
  createdAt: meta.lastModified,
})

/** Answer the stored upload through its contract, then write its one audit entry. */
const answerAdminUpload = <E extends object, R>(
  c: Context,
  program: Effect.Effect<Parameters<typeof listedFile>[0], E, R>,
  upload: { readonly file: File; readonly bucket: string }
) =>
  Effect.gen(function* () {
    const session = (c as ContextWithSession).var.session!
    const result = yield* Effect.result(program)
    if (result._tag === 'Failure') {
      // Stopped because the request was answered (logged once where it stopped, never sent),
      // or because the account or the organisation it is recorded under is gone.
      if (isAnsweredRollback(result.failure) || writeOwnerGoneIn(result.failure)) {
        return toErrorResponse(c, result.failure)
      }
      // Logged with its cause; answered with a fixed message, never the store's text.
      logError('[admin] bucket upload failed', result.failure, requestLogAttributes(c))
      return c.json({ success: false, message: 'Upload failed', code: 'STORAGE_ERROR' }, 500)
    }

    const meta = result.success
    const response = yield* respondWith(
      c,
      Effect.succeed({
        success: true,
        file: { ...listedFile(meta), filename: upload.file.name },
      }),
      bucketFileUploadResponseSchema,
      201
    )
    if (!response.ok) return response

    // Emit one audit entry (canonical resource.type 'bucket' — derived by the
    // emit use-case from the ACTION_CATALOG entry for BUCKET_FILE_UPLOADED).
    yield* emitAuditEventAs(session.userId, {
      action: AUDIT_ACTIONS.BUCKET_FILE_UPLOADED,
      resourceId: bucketIdForName(upload.bucket),
      severity: 'info',
      result: 'success',
    })
    return response
  })

/**
 * Chain the admin/buckets routes onto a Hono app.
 *
 * `app` is threaded in because a bucket is a DECLARATION (`app.buckets[]`), not
 * a storage backend: without it the list and the overview could only ever report
 * the one env-resolved backend, contradicting the public upload route and the
 * admin Files sidebar, which both address every declared bucket by name.
 *
 * Auth gating is wired upstream in `createApiRoutes` (authMiddleware +
 * requireAuth + requireAdminTier on the matching paths). The three reads come
 * from the registry; none of their paths overlaps another, and the POST upload
 * never shadows — nor is shadowed by — a GET.
 */
export function chainAdminBucketsRoutes<T extends Hono>(honoApp: T, app: App): T {
  return chainAdminReadRoutes(honoApp, app, BUCKETS_READ_OPERATIONS).post(
    '/api/admin/buckets/:bucketName/files',
    acceptsUploadBody((c: Context) => handleUploadBucketFile(c, app))
  ) as T
}
