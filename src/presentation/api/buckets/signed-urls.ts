/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  withOrganization,
  withUploader,
  type SignRequestBody,
  type UploadConstraints,
} from '@/application/use-cases/buckets/signed-upload-constraints'
import {
  mintSignedUrl,
  resolveExpiresIn,
  resolveSignBucket,
} from '@/application/use-cases/buckets/signed-url-minting'
import { resolveStorageSigningSecret } from '@/application/use-cases/buckets/signing-secret'
import { checkBucketUploadPath } from '@/application/use-cases/buckets/upload-policy'
import {
  filingOrganization,
  organizationRolesHeldBy,
} from '@/application/use-cases/tables/caller-reach'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { unknownNameIn } from '@/domain/kernel/config-parsing/unknown-name'
import { signedUrlResponseSchema, signRequestSchema } from '@/domain/models/api/buckets/files'
import { canSignBucketUrl } from '@/domain/models/app/buckets/bucket-sign-validation'
import { verifySignedUrl } from '@/domain/models/app/buckets/signed-url-service'
import { boundConstraints, refuseLink } from '@/presentation/api/buckets/signed-link-conditions'
import {
  storeSignedUpload,
  type SignedUploadParams,
} from '@/presentation/api/buckets/signed-upload-store'
import {
  bucketNotFound,
  denySignature,
  denyUnknownBucket,
} from '@/presentation/api/buckets/write-gate'
import { storageErrorBody } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { readRequestQuery } from '@/presentation/api/runtime/request-query'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { SignedUrlClaims } from '@/domain/models/app/buckets/signed-url-service'
import type { Context } from 'hono'

/**
 * Resolve the HMAC secret used to sign storage URL tokens.
 *
 * Delegates to the single resolver shared with the record enricher, so a token
 * minted here always verifies there. See `resolveStorageSigningSecret` for why
 * the previous `'sovrium-signed-url-dev-secret'` fallback had to go. Read off
 * the environment of the server answering `c`.
 */
function signingSecret(c: Context): string {
  return resolveStorageSigningSecret(requestEnv(c))
}

/** Whether `token` is the one minted for these claims (constant-time). */
function tokenVerifies(c: Context, claims: SignedUrlClaims, token: string): boolean {
  return verifySignedUrl(signingSecret(c), claims, token)
}

/** Parameters for {@link buildSignedUrl}. */
interface SignedUrlSpec {
  readonly c: Context
  readonly bucket: string
  readonly path: string
  readonly operation: 'download' | 'upload'
  readonly expiresInSeconds: number
  readonly constraints?: UploadConstraints
}

/**
 * Build the absolute signed URL for one path through the shared minter,
 * deriving the origin from the incoming request so the URL round-trips against
 * the same server.
 */
export function buildSignedUrl(spec: SignedUrlSpec): {
  readonly signedUrl: string
  readonly expiresAt: string
} {
  const { c, ...request } = spec
  return mintSignedUrl(request, {
    secret: signingSecret(c),
    now: Date.now(),
    origin: resolveRequestBaseUrl(c),
  })
}

/** Whom an upload URL names (`by` its signer, `org` her organisation), or `undefined` for none. */
const namedIn = (
  query: Readonly<Record<string, string>>,
  name: 'by' | 'org'
): string | undefined => (query[name] === '' ? undefined : query[name])

/**
 * Parse and HMAC-verify the query string of a PUT against
 * `/api/buckets/:bucketName/signed`. Returns the verified upload parameters,
 * or an error `Response` to send back when the URL is invalid, tampered, or
 * expired.
 */
function verifySignedUpload(c: Context, bucketName: string): SignedUploadParams | Response {
  const query = readRequestQuery(c)
  const { path, token } = query
  const operation = query['op'] === 'upload' ? 'upload' : 'download'
  const expires = Number(query['expires'])
  const contentType = query['ct'] ?? ''
  const maxSize = Number(query['max'])
  const uploadedBy = namedIn(query, 'by')
  const organization = namedIn(query, 'org')

  if (!path || !token || !Number.isFinite(expires)) {
    return c.json(storageErrorBody('Invalid signed URL', 'BAD_REQUEST'), 400)
  }
  // A PUT against a download-only token is an operation mismatch.
  if (operation !== 'upload' || !Number.isFinite(maxSize)) {
    return c.json(storageErrorBody('Operation mismatch', 'FORBIDDEN'), 403)
  }

  const claims: SignedUrlClaims = {
    bucket: bucketName,
    path,
    operation: 'upload',
    expires,
    constraints: withOrganization(withUploader({ contentType, maxSize }, uploadedBy), organization),
  }
  if (!tokenVerifies(c, claims, token)) {
    return c.json(storageErrorBody('Invalid signature', 'FORBIDDEN'), 403)
  }
  if (Date.now() > expires) {
    return c.json(storageErrorBody('Signed URL expired', 'FORBIDDEN'), 403)
  }

  return {
    ...{ bucket: bucketName, path, token, expires, contentType, maxSize, uploadedBy },
    organization,
  }
}

/**
 * Handle PUT /api/buckets/:bucketName/signed.
 *
 * Stores a file uploaded via a signed upload URL. Verifies the HMAC token and
 * expiry, enforces the token-bound `contentType` and `maxSize` constraints,
 * then writes the request body through the `StorageService` — no session is
 * required, the token is the proof of authorization. Without a valid one the
 * answer is the same for any bucket name, whether or not the app has it.
 *
 * - Tampered / expired token → 403
 * - Wrong `Content-Type` vs. the bound constraint → 400
 * - Body larger than the bound `maxSize` → 413
 * - Stored successfully → 200
 */
export function createHandleSignedUpload(app: App) {
  return async (c: Context) => {
    const bucketName = c.req.param('bucketName') ?? ''
    const verified = verifySignedUpload(c, bucketName)
    if (verified instanceof Response) return verified
    // Asked last: only somebody holding a signature this app made learns that the
    // bucket it names is no longer there.
    const bucket = resolveSignBucket(app, bucketName)
    if (!bucket) return bucketNotFound(c)

    return storeSignedUpload(c, { app, bucket }, verified)
  }
}

/**
 * The one sign-permission gate shared by the single and the batch form: the
 * caller must pass {@link canSignBucketUrl} for EVERY operation asked. Returns the
 * refusal to send, or `undefined` when the caller may sign.
 *
 * An anonymous caller has no role — `canSignBucketUrl` admits them only for the
 * literal `'all'`, which is why the session check is a FALLBACK for a
 * permission that cannot be satisfied anonymously and not a precondition for
 * consulting permissions at all. Gating first made the `'all'` branch
 * unreachable.
 *
 * Anonymous → 401 (auth gate). Authenticated but refused → the 404 of a bucket
 * the app does not have, body for body (S1).
 */
export const refuseUnlessSignable = (
  c: Context,
  app: App,
  bucket: Bucket,
  operations: readonly ('download' | 'upload')[]
) =>
  Effect.gen(function* () {
    const session = getSessionContext(c)
    const signer = session
      ? {
          role: yield* getUserRole(session.userId, app),
          held: yield* organizationRolesHeldBy(session.userId),
        }
      : undefined
    if (operations.every((operation) => canSignBucketUrl(bucket, operation, signer, app))) {
      return undefined
    }
    return session ? bucketNotFound(c) : denySignature(c)
  })

/**
 * Build the signed-URL response for an already permission-checked request, or
 * an error response. Extracted from {@link createHandleSign} to keep that
 * handler under the per-function complexity threshold.
 */
const buildSignResponse = (
  c: Context,
  target: { readonly app: App; readonly bucket: Bucket },
  operation: 'download' | 'upload',
  body: SignRequestBody
) =>
  Effect.gen(function* () {
    const { app, bucket } = target
    const bucketName = bucket.name
    const { path } = body
    if (typeof path !== 'string' || path.length === 0) {
      return c.json(storageErrorBody('Missing path', 'BAD_REQUEST'), 400)
    }
    // An upload names the key it creates, so it is held to the explicit-path rules.
    const pathRejection = operation === 'upload' ? checkBucketUploadPath(bucket, path) : undefined
    if (pathRejection) return c.json(storageErrorBody(pathRejection.message, 'BAD_REQUEST'), 400)

    const expiresInSeconds = resolveExpiresIn(body.expiresIn)
    if (expiresInSeconds === undefined) {
      return c.json(storageErrorBody('Invalid expiresIn value', 'BAD_REQUEST'), 400)
    }

    // Upload URLs carry HMAC-bound contentType / maxSize constraints, clamped
    // to the bucket, and the signer the object will be attributed to.
    const organization = yield* filingOrganization
    const bound = boundConstraints(c, { bucket, operation, path, body, organization })
    if (bound instanceof Response) return bound
    const { constraints, type } = bound

    const refusal = yield* refuseLink(c, { app, bucket, operation, path, type })
    if (refusal) return refusal

    const { signedUrl, expiresAt } = buildSignedUrl({
      c,
      bucket: bucketName,
      path,
      operation,
      expiresInSeconds,
      constraints,
    })
    return yield* respondWith(
      c,
      Effect.succeed({ success: true, signedUrl, expiresAt, operation }),
      signedUrlResponseSchema
    )
  })

/**
 * Handle POST /api/buckets/:bucketName/sign.
 *
 * Generates a single signed download or upload URL for one path, gated by the
 * bucket's `permissions.sign` / `permissions.signUpload` RBAC configuration.
 *
 * - Unknown bucket → 404 to a signed-in caller, the refused 401 to anybody else
 * - Caller not matching the bucket's sign permission → 404, never 403 (S1
 *   anti-enumeration: the permission boundary must not be discoverable)
 * - A name the body does not take → 400, and no link is made
 * - `operation: 'upload'` → always 200 (the file need not exist yet)
 * - `operation: 'download'` (default) → 200 when the file exists, 404 when not
 */
export function createHandleSign(app: App) {
  return async (c: Context) => {
    const bucketName = c.req.param('bucketName')
    const bucket = resolveSignBucket(app, bucketName)
    if (!bucket || bucketName === undefined) {
      return denyUnknownBucket(c, app, getSessionContext(c), denySignature)
    }

    const body = (await c.req.json().catch(() => ({}))) as SignRequestBody
    const operation = body.operation === 'upload' ? 'upload' : 'download'

    return runHandlerEffect(
      c,
      answerFailures(
        c,
        Effect.gen(function* () {
          const refusal = yield* refuseUnlessSignable(c, app, bucket, [operation])
          if (refusal) return refusal
          const unknown = unknownNameIn(signRequestSchema)(body)
          if (unknown) return c.json(storageErrorBody(unknown.message, 'BAD_REQUEST'), 400)

          return yield* buildSignResponse(c, { app, bucket }, operation, body)
        })
      )
    )
  }
}
