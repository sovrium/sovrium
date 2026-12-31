/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The public bucket endpoints: download, upload, delete, and the signed-URL
 * family mounted from `buckets/signed-urls.ts`.
 *
 * What lives here is the HTTP half — which bucket the path names, whether the
 * caller may act on it, what status a refusal earns, and the response cache.
 * What a request DOES lives in `@/application/use-cases/buckets`: the bucket
 * resolution policy, the pre-authentication upload rules, the storage programs
 * and the image transform. An automation `file:*` action reaches the same
 * programs without a status code anywhere in sight.
 *
 * Two things stay on this side that might look like they belong on the other,
 * and both are deliberate:
 *
 *  - the TRANSFORM CACHE (`If-None-Match` -> 304, the hit, the eviction) is an
 *    HTTP response cache keyed by an ETag, so it is response shaping. Keeping
 *    the lookup here also keeps the hot path — every image on every page — free
 *    of a root span and a request log it would otherwise pay on a cache hit;
 *  - the 404-versus-500 split on a storage failure needs `isNotFoundError`,
 *    which is a judgement about a driver's message rather than a property of
 *    the operation.
 */

import { Effect } from 'effect'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { removeBucketFile } from '@/application/use-cases/buckets/bucket-file-programs'
import { engineFileOpensTo } from '@/application/use-cases/buckets/engine-file-owner'
import { publicFileServed } from '@/application/use-cases/buckets/file-link-end'
import { judgeStoredBucketFile } from '@/application/use-cases/buckets/file-rule-judgement'
import { forgetImageVariants } from '@/application/use-cases/buckets/image-variants'
import {
  resolveDownloadBucket,
  resolveUploadBucket,
} from '@/application/use-cases/buckets/resolve-bucket'
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import {
  bucketPermissionNeedsRole,
  isPublicBucketFile,
  isSharedCacheableBucket,
  permitsBucketFileAction,
  type BucketFileCaller,
} from '@/domain/models/app/buckets/bucket-file-access-validation'
import { engineOwnerOf } from '@/domain/models/app/buckets/engine-file-service'
import {
  isFilePublic,
  resolveStoragePublicAccess,
} from '@/domain/models/process-env/storage/storage-public-access'
import { planDownload, type DownloadCacheScope } from '@/presentation/api/buckets/download-response'
import { createHandleListBucketFiles } from '@/presentation/api/buckets/file-listing'
import { fileReaderOf } from '@/presentation/api/buckets/file-reader'
import { deleteFailureResponse } from '@/presentation/api/buckets/file-writes'
import { createHandlePostBucketFile } from '@/presentation/api/buckets/multipart-upload'
import { refuseUnlessOwnerOrAdmin } from '@/presentation/api/buckets/object-ownership-gate'
import { createHandleSignedServe } from '@/presentation/api/buckets/signed-download'
import { createHandleBatchSign } from '@/presentation/api/buckets/signed-url-batch'
import { createHandleSign, createHandleSignedUpload } from '@/presentation/api/buckets/signed-urls'
import {
  bucketNotFound,
  defaultWriteGrant,
  deleteRefusal,
  denyUnknownBucket,
} from '@/presentation/api/buckets/write-gate'
import { acceptsUploadBody, bodyIsTheFile } from '@/presentation/api/middleware/request-body-limit'
import { storageErrorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { BucketFileAction } from '@/domain/models/app/buckets/permissions'
import type { Context, Hono } from 'hono'

/**
 * Handle GET /api/buckets/:bucketName/files/:filename - Download a file from a bucket
 *
 * For public buckets (public: true): serves the file directly (or 404 if not found),
 * except a file a feature of the engine keeps, which that feature opens (`engineFileOpensTo`).
 * For private buckets: gated by `permissions.download`, falling back to
 * "a session is required" when that action is undeclared. Every denial —
 * anonymous or wrong-role — answers 404 (S1 anti-enumeration).
 *
 * The `:filename` path param is the storage key returned by the upload handler
 * (e.g. `<uuid>-<original-filename>`).
 */
function createHandleGetBucketFile(app: App) {
  return (c: Context): Promise<Response> | Response => {
    // The upload resolution, then the engine-owned avatar bucket (`resolveDownloadBucket`).
    const bucket = resolveDownloadBucket(app, c.req.param('bucketName'))
    if (!bucket) return bucketNotFound(c)

    const key = c.req.param('filename')
    if (!key) {
      return c.json(storageErrorBody('Missing filename', 'BAD_REQUEST'), 400)
    }

    // A file is served without auth when the bucket is public, OR when the
    // operator's STORAGE_PUBLIC_PATHS / STORAGE_DEFAULT_ACCESS toggle marks
    // the storage key as public. Either short-circuits the read gate: the
    // documented model associates `permissions.download` with the private row,
    // so a declared `download` does not narrow a public bucket. A file of an
    // engine folder still follows its feature (`answerWhileServed`).
    if (isPublicBucketFile(bucket, isFilePublic(resolveStoragePublicAccess(requestEnv(c)), key))) {
      return answerDownload(c, app, key, bucket)
    }

    // Otherwise the bucket's `permissions.download` decides, falling back to
    // the platform's default "a session is required" gate when the
    // action is undeclared.
    const session = getSessionContext(c)
    return runHandlerEffect(
      c,
      answerFailures(
        c,
        Effect.gen(function* () {
          const allowed = yield* canAct({
            bucket,
            action: 'download',
            session,
            undeclaredGrant: session !== undefined,
            app,
          })
          // 404 for BOTH the anonymous and the wrong-role denial: `GET` is the
          // enumeration surface, so it answers as for a bucket the app does not have
          // (S1 — a buckets bucket spec sets the anonymous half).
          if (!allowed) return bucketNotFound(c)
          // The feature keeping the file, then the bucket's download condition,
          // narrow the permission file by file; a file either refuses is answered
          // as a key the bucket does not hold.
          const caller = { ...{ app, bucket }, ...fileReaderOf(session) }
          if (!(yield* judgeStoredBucketFile(caller, 'download', key))) {
            return notFound(c, 'File not found')
          }
          const forAnyone = (yield* OrganizationBoundary).kind === 'neutral'
          const scope = forAnyone ? downloadCacheScope(bucket, key) : 'reader'
          const download = planDownload(c, key, bucket.name, scope)
          return Effect.isEffect(download) ? yield* download : download
        })
      )
    )
  }
}

/**
 * Who may keep a downloaded file: any cache for a bucket nobody is checked
 * before reading, the reader's browser alone for every other, for a file a
 * feature of the engine opens reader by reader, and for a file read as a member
 * of a customer organisation.
 */
const downloadCacheScope = (bucket: Bucket, key: string): DownloadCacheScope =>
  isSharedCacheableBucket(bucket) && engineOwnerOf(bucket.name, key) === undefined
    ? 'shared'
    : 'reader'

/** Serve a download no gate stands before: only a refusal answers without a program. */
const answerDownload = (
  c: Context,
  app: App,
  key: string,
  bucket: Bucket
): Promise<Response> | Response => {
  if (servesOrganizations(app) || engineOwnerOf(bucket.name, key) !== undefined) {
    return answerWhileServed(c, app, key, bucket)
  }
  const download = planDownload(c, key, bucket.name, downloadCacheScope(bucket, key))
  return Effect.isEffect(download)
    ? runHandlerEffect(c, download.pipe(withinReach(NEUTRAL_REACH)))
    : download
}

/**
 * {@link answerDownload} where something is asked before any cached copy is
 * looked for, and refuses as for a file that is not there. A file a feature of
 * the engine keeps opens to whoever that feature opens it to, however public its
 * bucket. In an app serving organisations, once the file's own has closed it is
 * served to staff alone, and once it is deleted, by whichever process, to nobody;
 * what staff are served stays in their browser, since a shared cache would hand
 * it to everybody else.
 */
const answerWhileServed = (c: Context, app: App, key: string, bucket: Bucket): Promise<Response> =>
  runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const reader = { ...{ app, bucket }, ...fileReaderOf(getSessionContext(c)) }
        if (!(yield* engineFileOpensTo(reader, key))) return notFound(c, 'File not found')
        if (!(yield* publicFileServed(app, key))) return notFound(c, 'File not found')
        const forStaff = (yield* OrganizationBoundary).kind === 'staff'
        const scope = forStaff ? 'reader' : downloadCacheScope(bucket, key)
        const download = planDownload(c, key, bucket.name, scope)
        // Everything that decides was asked above: whose organisation the file is decides nothing more.
        return Effect.isEffect(download)
          ? yield* download.pipe(withinReach(NEUTRAL_REACH))
          : download
      })
    )
  )

/**
 * Decide whether the caller may perform `action` on `bucket`.
 *
 * Mirrors `canSignBucketUrl` (`domain/models/app/buckets/bucket-sign-validation.ts`) with one deliberate inversion:
 * an UNDECLARED permission falls back to `undeclaredGrant` — the gate the
 * platform applies by default — rather than to signing's admin-only default.
 * Inheriting
 * that default here would lock every app that never wrote a `permissions` block
 * out of its own storage, because `createAuthenticatedUser()` resolves to
 * `member` (the bucket-permission enforcement rule; a buckets perm spec is the guard).
 *
 * Admin always passes a declared role list (admin override), exactly as in
 * `canSignBucketUrl`. An anonymous caller passes only the literal `'all'`.
 *
 * The caller's role is resolved ONLY for a role array: `'all'`, `'authenticated'`
 * and undeclared are all decidable from session presence. `GET` on a bucket file
 * backs every image on every page, so a `getUserRole` round-trip on that path
 * would be a per-image database query.
 *
 * This gate stays in the route rather than moving to a use-case with the storage
 * programs, and the reason is mechanical: `Permission Evaluator Drift`
 * (`scripts/drift/check-permission-evaluator-drift.ts`) pins the computed
 * `bucket.permissions?.[action]` read to THIS file by path, deliberately, so
 * that deleting the gate cannot leave the check green. Moving it needs that
 * pin moved in the same change-set.
 */
function canAct(input: {
  readonly bucket: Bucket
  readonly action: BucketFileAction
  readonly session: UserSession | undefined
  readonly undeclaredGrant: boolean
  /** The app's role ladder: its top role outranks a role list like `admin`. */
  readonly app: App
}) {
  const { bucket, action, session, undeclaredGrant, app } = input
  const permission = bucket.permissions?.[action]
  return Effect.map(bucketCaller(permission, session, app), (caller) =>
    permitsBucketFileAction(permission, caller, { undeclaredGrant, app })
  )
}

/**
 * Who `session` is to a bucket rung. Every rung except a declared role array
 * is decidable from session presence alone, so the `getUserRole` round-trip is
 * deferred until the ladder will actually read the role.
 */
function bucketCaller(
  permission: Parameters<typeof bucketPermissionNeedsRole>[0],
  session: UserSession | undefined,
  app: App
): Effect.Effect<
  BucketFileCaller | undefined,
  AuthDatabaseError,
  AuthRepository | OrganizationBoundary
> {
  if (session === undefined) return Effect.undefined
  return bucketPermissionNeedsRole(permission)
    ? Effect.gen(function* () {
        const role = yield* getUserRole(session.userId, app)
        return { role, held: yield* organizationRolesHeldBy(session.userId) }
      })
    : Effect.succeed({})
}

/**
 * Handle DELETE /api/buckets/:bucketName/files/:filename - Delete a file from a bucket
 *
 * Gated by `permissions.delete` (`deleteRefusal`: 401 anonymous, 404 wrong role, and on an
 * app with no `auth` block the unknown key's 404); `public: true` confers no write. An
 * undeclared `delete` admits only the object's uploader or an admin: anyone else gets the
 * unknown key's 404. Returns 204 on successful deletion, 404 if the file does not exist.
 */
function createHandleDeleteBucketFile(app: App) {
  return (c: Context): Promise<Response> | Response => {
    const bucket = resolveUploadBucket(app, c.req.param('bucketName'))
    const session = getSessionContext(c)
    if (!bucket) return denyUnknownBucket(c, app, session)

    return runHandlerEffect(
      c,
      answerFailures(
        c,
        Effect.gen(function* () {
          const caller = yield* bucketCaller(bucket.permissions?.delete, session, app)
          const denied = deleteRefusal(c, { app, bucket, caller, session })
          if (denied !== undefined) return denied

          const key = c.req.param('filename')
          if (!key) {
            return c.json(storageErrorBody('Missing filename', 'BAD_REQUEST'), 400)
          }

          const refusal = yield* refuseUnlessOwnerOrAdmin(c, {
            app,
            bucket,
            action: 'delete',
            session,
            key,
          })
          if (refusal) return refusal
          // The delete condition narrows the permission file by file, and a file it
          // refuses is answered as a key the bucket does not hold. So is a chat or
          // comment file, deleted with its conversation or its comment only, and a
          // signing file, which leaves with its own retention, record or signer.
          const reader = { ...{ app, bucket }, ...fileReaderOf(session) }
          if (!(yield* judgeStoredBucketFile(reader, 'delete', key))) {
            return notFound(c, 'File not found')
          }

          const result = yield* Effect.result(removeBucketFile({ key, bucket: bucket.name }))
          if (result._tag === 'Failure') return deleteFailureResponse(c, result.failure)

          // The file is gone from storage — drop every cached transform derived from
          // its key so a later download (with or without transform params) returns
          // 404 instead of serving stale cached transformed bytes.
          yield* forgetImageVariants(key)

          return c.body(null, 204)
        })
      )
    )
  }
}

/**
 * Chain bucket routes onto a Hono app. Provides:
 * - GET /api/buckets/:bucketName/files - List the files the caller may download
 * - GET /api/buckets/:bucketName/files/:filename - Download a file (auth-gated for private buckets)
 * - POST /api/buckets/:bucketName/files - Upload a file (enforces maxFileSize, auth-gated for private buckets)
 * - DELETE /api/buckets/:bucketName/files/:filename - Delete a file (auth-gated for private buckets)
 * - POST /api/buckets/:bucketName/sign - Generate a signed download/upload URL (RBAC-gated)
 *
 * @param honoApp - Hono instance to chain routes onto
 * @param app - Validated application configuration
 * @returns Hono app with bucket routes chained
 */
export function chainBucketRoutes<T extends Hono>(honoApp: T, app: App): T {
  // Register DELETE via .on() to avoid false positive from drizzle/enforce-delete-with-where ESLint rule
  // `:filename{.+}` matches multi-segment storage keys (e.g. `public/logo.png`)
  // so path-prefixed public files resolve as a single `filename` param.
  const routedApp = honoApp
    // The listing first: the greedy `:filename{.+}` route never matches it, but
    // the order states which of the two a bare `/files` path belongs to.
    .get(
      '/api/buckets/:bucketName/files',
      createHandleListBucketFiles(app, (bucket, session) =>
        canAct({ bucket, action: 'download', session, undeclaredGrant: true, app })
      )
    )
    .get('/api/buckets/:bucketName/files/:filename{.+}', createHandleGetBucketFile(app))
    .post(
      '/api/buckets/:bucketName/files',
      acceptsUploadBody(
        createHandlePostBucketFile(app, (bucket, session) =>
          Effect.flatMap(defaultWriteGrant(app, bucket, session), (undeclaredGrant) =>
            canAct({ bucket, action: 'upload', session, undeclaredGrant, app })
          )
        )
      )
    )
    .on('DELETE', '/api/buckets/:bucketName/files/:filename{.+}', createHandleDeleteBucketFile(app))
    .post('/api/buckets/:bucketName/sign/batch', createHandleBatchSign(app))
    .post('/api/buckets/:bucketName/sign', createHandleSign(app))
    .get('/api/buckets/:bucketName/signed', createHandleSignedServe(app))
    .put('/api/buckets/:bucketName/signed', bodyIsTheFile(createHandleSignedUpload(app)))
  return routedApp as T
}
