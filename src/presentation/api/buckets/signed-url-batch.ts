/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  constraintRefusalMessage,
  constraintsForSign,
  judgedUploadType,
  withJudgedType,
  withOrganization,
} from '@/application/use-cases/buckets/signed-upload-constraints'
import {
  resolveExpiresIn,
  resolveSignBucket,
} from '@/application/use-cases/buckets/signed-url-minting'
import { checkBucketUploadPath } from '@/application/use-cases/buckets/upload-policy'
import { filingOrganization } from '@/application/use-cases/tables/caller-reach'
import { unknownNameIn } from '@/domain/kernel/config-parsing/unknown-name'
import {
  signedUrlBatchResponseSchema,
  signBatchRequestSchema,
} from '@/domain/models/api/buckets/files'
import { fileExists } from '@/presentation/api/buckets/signed-download'
import {
  linkAdmittedByFileRule,
  uploadTargetOf,
} from '@/presentation/api/buckets/signed-link-conditions'
import { buildSignedUrl, refuseUnlessSignable } from '@/presentation/api/buckets/signed-urls'
import { denySignature, denyUnknownBucket } from '@/presentation/api/buckets/write-gate'
import { storageErrorBody } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import type { UploadConstraints } from '@/application/use-cases/buckets/signed-upload-constraints'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { Context } from 'hono'

/** Largest batch the `/sign/batch` endpoint accepts. */
const MAX_BATCH_SIZE = 100

/**
 * A single batch entry: download by default, or upload when `operation` is
 * `upload`. An upload entry takes the same `contentType` / `maxSize` as the
 * single form.
 */
interface BatchFileRequest {
  readonly path?: unknown
  readonly expiresIn?: number
  readonly operation?: 'download' | 'upload'
  readonly contentType?: unknown
  readonly maxSize?: unknown
}

type BatchResult =
  | {
      readonly path: string
      readonly signedUrl: string
      readonly expiresAt: string
    }
  | { readonly path: string; readonly error: 'not_found' }
  | { readonly path: string; readonly error: 'conflict' }

/** The signing operation an entry asks for: download unless it says `upload`. */
function operationOf(entry: unknown): 'download' | 'upload' {
  return typeof entry === 'object' && entry !== null && 'operation' in entry
    ? entry.operation === 'upload'
      ? 'upload'
      : 'download'
    : 'download'
}

/**
 * The operations a batch body asks to sign. A body that names none (no array,
 * or an empty one) is judged as a download, as the single form judges a body
 * with no `operation`, so the gate never depends on how well-formed it is.
 */
function batchOperations(files: unknown): readonly ('download' | 'upload')[] {
  const asked = Array.isArray(files) ? [...new Set(files.map(operationOf))] : []
  return asked.length === 0 ? ['download'] : asked
}

/**
 * Handle POST /api/buckets/:bucketName/sign/batch.
 *
 * Generates signed URLs for up to 100 file paths in a single request. Every
 * entry is judged by the grants of the single form (`sign` for downloads,
 * `signUpload` for uploads) BEFORE any file is looked up: one refused entry
 * refuses the whole batch exactly as the single form refuses one file, so a
 * batch never signs more than one-at-a-time requests could, and a refusal
 * says nothing about which files exist. Download entries whose file does not
 * exist are returned with `error: 'not_found'`; upload entries carry their
 * HMAC-bound `contentType` / `maxSize`, clamped to the bucket exactly as the
 * single form clamps them, and an upload entry whose path already holds an
 * object is returned with `error: 'conflict'` — a signed upload writes a new
 * object, never over a stored one. A name the body or an entry does not take
 * refuses the whole batch: nothing is signed.
 */
export function createHandleBatchSign(app: App) {
  return async (c: Context) => {
    const bucketName = c.req.param('bucketName')
    const bucket = resolveSignBucket(app, bucketName)
    if (!bucket || bucketName === undefined) {
      return denyUnknownBucket(c, app, getSessionContext(c), denySignature)
    }

    const body = (await c.req.json().catch(() => ({}))) as { readonly files?: unknown }
    const { files } = body
    return runHandlerEffect(
      c,
      answerFailures(
        c,
        Effect.gen(function* () {
          const refusal = yield* refuseUnlessSignable(c, app, bucket, batchOperations(files))
          if (refusal) return refusal

          if (Array.isArray(files) && files.length > MAX_BATCH_SIZE) {
            return c.json(
              storageErrorBody(
                `Batch size ${files.length} exceeds the ${MAX_BATCH_SIZE}-file limit`,
                'BAD_REQUEST'
              ),
              400
            )
          }
          const unknown = unknownNameIn(signBatchRequestSchema)(body)
          if (unknown) return c.json(storageErrorBody(unknown.message, 'BAD_REQUEST'), 400)
          if (!Array.isArray(files)) {
            return c.json(storageErrorBody('Missing files array', 'BAD_REQUEST'), 400)
          }

          const results = yield* signBatchEntries(
            c,
            { app, bucket },
            files as readonly BatchFileRequest[]
          )
          if (typeof results === 'string') {
            return c.json(storageErrorBody(results, 'BAD_REQUEST'), 400)
          }
          return yield* respondWith(c, Effect.succeed({ results }), signedUrlBatchResponseSchema)
        })
      )
    )
  }
}

/** One batch entry with its lifetime and upload constraints resolved. */
interface ResolvedBatchEntry {
  readonly path: string
  readonly operation: 'download' | 'upload'
  readonly expiresInSeconds: number | undefined
  readonly constraints: UploadConstraints | undefined | 'invalid' | 'type-not-allowed'
}

/**
 * The text path a batch entry names, or `undefined` when it names none: no
 * `path`, an empty one, one that is not text, or an entry that is not an
 * object. Judged as the single form judges its body's `path`.
 */
function pathOf(entry: unknown): string | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined
  const { path } = entry as BatchFileRequest
  return typeof path === 'string' && path.length > 0 ? path : undefined
}

/**
 * Sign every entry in the batch. Returns the 400 message instead when any
 * entry names no text path (`Missing path`, as the single form answers) or has
 * an out-of-range `expiresIn` or `maxSize`: the whole request is then
 * rejected and nothing is signed.
 */
function signBatchEntries(
  c: Context,
  target: { readonly app: App; readonly bucket: Bucket },
  files: readonly BatchFileRequest[]
) {
  const bucketConfig = target.bucket
  const refused = (message: string) => Effect.succeed<readonly BatchResult[] | string>(message)
  if (files.some((file) => pathOf(file) === undefined)) return refused('Missing path')
  // An upload entry names the key it creates, so it is held to the explicit-path rules.
  const pathRejection = files
    .filter((file) => operationOf(file) === 'upload')
    .map((file) => checkBucketUploadPath(bucketConfig, pathOf(file) as string))
    .find((rejection) => rejection !== undefined)
  if (pathRejection) return refused(pathRejection.message)
  const signer = { bucket: bucketConfig, uploadedBy: getSessionContext(c)?.userId }
  const env = requestEnv(c)
  const resolved: readonly ResolvedBatchEntry[] = files.map((file) => {
    const operation = operationOf(file)
    return {
      path: pathOf(file) as string,
      operation,
      expiresInSeconds: resolveExpiresIn(file.expiresIn),
      constraints: constraintsForSign(operation, file, signer, env),
    }
  })
  if (resolved.some((entry) => entry.expiresInSeconds === undefined)) {
    return refused('Invalid expiresIn value')
  }
  // The first refusal in the order the single form checks them: a malformed
  // `maxSize` before a type the bucket does not accept.
  const refusal = (['invalid', 'type-not-allowed'] as const).find((reason) =>
    resolved.some((entry) => entry.constraints === reason)
  )
  if (refusal !== undefined) return refused(constraintRefusalMessage(refusal))

  return Effect.forEach(resolved, (entry) => signBatchEntry(c, target, entry), {
    concurrency: 'unbounded',
  })
}

/**
 * Sign one resolved entry. The bucket's file condition is judged first: an
 * entry it refuses the minter is `not_found`, exactly as the single form
 * answers it, whether or not a file is stored at its path. Then a download of
 * an absent file is `not_found` and an upload over a stored object `conflict`.
 * Under an upload condition, an upload entry binds the type it was judged on.
 */
const signBatchEntry = (
  c: Context,
  target: { readonly app: App; readonly bucket: Bucket },
  { path, operation, expiresInSeconds, constraints: asked }: ResolvedBatchEntry
) =>
  Effect.gen(function* () {
    const bucketConfig = target.bucket
    const bucket = bucketConfig.name
    const resolved = asked as UploadConstraints | undefined
    const organization = yield* filingOrganization
    const constraints =
      resolved === undefined
        ? undefined
        : withOrganization(withJudgedType(resolved, bucketConfig, path), organization)
    const type = constraints === undefined ? undefined : judgedUploadType(constraints, path)
    const link = { app: target.app, bucket: bucketConfig, operation, path, type }
    if (!(yield* linkAdmittedByFileRule(c, link))) {
      return { path, error: 'not_found' } as const
    }
    // Download entries must reference an existing file; upload entries must not.
    if (operation === 'download' && !(yield* fileExists(path, bucket))) {
      return { path, error: 'not_found' } as const
    }
    if (operation === 'upload') {
      // A file the minter's download condition hides is answered as an absent one.
      const stored = yield* uploadTargetOf(c, link)
      if (stored === 'hidden') return { path, error: 'not_found' } as const
      if (stored === 'taken') return { path, error: 'conflict' } as const
    }
    const { signedUrl, expiresAt } = buildSignedUrl({
      c,
      bucket,
      path,
      operation,
      expiresInSeconds: expiresInSeconds as number,
      constraints,
    })
    return { path, signedUrl, expiresAt } satisfies BatchResult
  })
