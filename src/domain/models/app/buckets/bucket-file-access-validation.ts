/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  classifyPermissionRung,
  evaluatePermission,
  grantWhenUndeclared,
  isOpenToEveryone,
  permits,
  SESSION_WITH_UNRESOLVED_ROLE,
  type PermissionCaller,
} from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { declaresBucketFileRule } from '@/domain/models/app/buckets/bucket-file-rule-service'
import type { App } from '@/domain/models/app'
import type { PermissionValue } from '@/domain/models/app/auth/permissions'
import type { Bucket } from '@/domain/models/app/buckets'

/**
 * Who acts on a bucket file. `undefined` (wherever a `BucketFileCaller |
 * undefined` appears) is nobody signed in. A caller without a `role` is a
 * session whose role was not looked up: every rung but a role list is decided
 * by session presence alone (see {@link bucketPermissionNeedsRole}), and an
 * unresolved role matches no role list.
 */
export interface BucketFileCaller {
  readonly role?: string
  /** Her roles inside the organisation she works in, as `organization:<role>` entries. */
  readonly held?: readonly string[]
}

/** Whether `permission` is a role list, the one rung that reads the caller's role. */
export const bucketPermissionNeedsRole = (permission: PermissionValue | undefined): boolean =>
  classifyPermissionRung(permission) === 'roles'

/**
 * Whether `caller` may perform a bucket file action whose declared permission
 * is `permission`. An undeclared permission falls back to `undeclaredGrant`,
 * the gate the platform applies by default for that action; an
 * admin-equivalent caller (the built-in `admin`, or the app's top role)
 * passes a declared role list; a caller nobody signed in passes only `'all'`.
 */
export const permitsBucketFileAction = (
  permission: PermissionValue | undefined,
  caller: BucketFileCaller | undefined,
  input: { readonly undeclaredGrant: boolean; readonly app: App }
): boolean => {
  const judged: PermissionCaller | undefined =
    caller === undefined
      ? undefined
      : caller.role === undefined
        ? SESSION_WITH_UNRESOLVED_ROLE
        : {
            role: caller.role,
            groups: caller.held ?? [],
            adminEquivalent: isAdminEquivalent(caller.role, input.app),
          }
  return permits(
    evaluatePermission(permission, judged, {
      whenUndeclared: grantWhenUndeclared(input.undeclaredGrant),
      adminOverride: 'admin-outranks-role-list',
    })
  )
}

/**
 * Whether a stored file is served to anyone: its bucket is public, or its key
 * is (`keyIsPublic`: the operator's `STORAGE_PUBLIC_PATHS` /
 * `STORAGE_DEFAULT_ACCESS` marks it so). A public file skips the `download`
 * permission altogether. A bucket that states a download condition is private
 * for every key: the app's condition wins over the operator's public keys.
 */
export const isPublicBucketFile = (bucket: Bucket, keyIsPublic: boolean): boolean =>
  bucket.public === true || (keyIsPublic && !statesDownloadCondition(bucket))

/** Whether `bucket` narrows its downloads file by file (`fileRules.download`). */
const statesDownloadCondition = (bucket: Bucket | undefined): boolean =>
  bucket !== undefined && declaresBucketFileRule(bucket, 'download')

/**
 * Whether a record's attachment held in `bucket` is addressed by a direct,
 * tokenless URL: the bucket is public, or the operator's
 * `STORAGE_DEFAULT_ACCESS=public` makes every file public, except in a bucket
 * that states a download condition, whose attachments are always signed and
 * judged for their reader.
 */
export const isPublicAttachmentBucket = (
  bucket: Bucket | undefined,
  defaultPublic: boolean
): boolean => bucket?.public === true || (defaultPublic && !statesDownloadCondition(bucket))

/**
 * Whether a downloaded file of `bucket` may be kept by a shared cache: only
 * when nobody is checked before reading it, its bucket being `public: true`
 * or its `download` being `all`. Any other download was answered after an
 * access check, so only the reader's own browser may keep it. A bucket that
 * states a download condition judges every reader file by file, so its
 * downloads are never shared, `download: all` included.
 */
export const isSharedCacheableBucket = (bucket: Bucket): boolean =>
  bucket.public === true ||
  (isOpenToEveryone(bucket.permissions?.download) && !statesDownloadCondition(bucket))

/**
 * THE read rung of a bucket file: whether `caller` may download a file of
 * `bucket`. A public file admits everyone; otherwise the bucket's `download`
 * permission decides, and an undeclared one asks for a session.
 */
export const permitsBucketFileRead = (
  bucket: Bucket,
  caller: BucketFileCaller | undefined,
  input: { readonly app: App; readonly keyIsPublic: boolean }
): boolean =>
  isPublicBucketFile(bucket, input.keyIsPublic) ||
  permitsBucketFileAction(bucket.permissions?.download, caller, {
    undeclaredGrant: caller !== undefined,
    app: input.app,
  })

/**
 * THE delete rung of a bucket file, as the files API judges it: whether
 * `caller` may delete a file of `bucket`. `public` confers no write: an
 * undeclared `delete` asks for a session, on every app. On an app with no
 * `auth` block there is no session to ask for, so an undeclared `delete`
 * admits no visitor at all, and only a bucket that declares `delete: 'all'`
 * lets one delete. The built-in `system` bucket never declares one (it adopts
 * role lists only), so no visitor deletes a form attachment. The per-object
 * rule of an undeclared `delete` (only its uploader, or an admin) is
 * `mayReplaceOrRemoveObject`'s, judged on top.
 */
export const permitsBucketFileDelete = (
  bucket: Bucket,
  caller: BucketFileCaller | undefined,
  input: { readonly app: App }
): boolean =>
  permitsBucketFileAction(bucket.permissions?.delete, caller, {
    undeclaredGrant: caller !== undefined,
    app: input.app,
  })
