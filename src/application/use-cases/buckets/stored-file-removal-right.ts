/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * "May this person delete this stored file?", as the files API answers it: the
 * bucket's `delete` permission, the uploader where the bucket declares none,
 * then the bucket's condition on the file. The one answer for every road that
 * removes a file because of something else a person did (a record she changed,
 * a run she started), so no road removes what `DELETE /api/buckets/…` would
 * refuse her.
 */

import { Effect } from 'effect'
import { StorageService } from '@/application/ports/services/storage-service'
import { judgeStoredBucketFile } from '@/application/use-cases/buckets/file-rule-judgement'
import { resolveUploadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { isPrivateAttachmentKey } from '@/domain/kernel/identity/storage-key'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  permitsBucketFileDelete,
  type BucketFileCaller,
} from '@/domain/models/app/buckets/bucket-file-access-validation'
import {
  mayReplaceOrRemoveObject,
  ownershipGovernsAction,
} from '@/domain/models/app/buckets/object-ownership-validation'
import { isSignatureNamespaceKey } from '@/domain/models/app/signatures/signature-capture-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/** A stored file, in the bucket the catalogue records it under. */
export interface JudgedFile {
  readonly key: string
  readonly bucket: string
}

/**
 * Whether the files API's own permission lets `caller` (`userId`) delete
 * `entry` from its declared bucket, its condition on the file left to
 * `judgeStoredBucketFile`. A bucket the app does not declare admits nobody.
 */
export const filesApiMayDelete = (
  app: App,
  userId: string | undefined,
  entry: { readonly bucket: string; readonly uploadedBy: string | undefined },
  caller: BucketFileCaller | undefined
): boolean => {
  const declared = resolveUploadBucket(app, entry.bucket)
  if (declared === undefined || !permitsBucketFileDelete(declared, caller, { app })) return false
  if (!ownershipGovernsAction({ permissions: declared.permissions, action: 'delete' })) return true
  return mayReplaceOrRemoveObject({
    uploadedBy: entry.uploadedBy,
    callerId: userId,
    callerIsAdmin: caller?.role !== undefined && isAdminEquivalent(caller.role, app),
  })
}

/**
 * Whether `userId` (nobody signed in when `undefined`) may delete the stored
 * `file`. A chat upload and a signature's file are never hers to delete, as the
 * files API refuses them. An answer that cannot be read is no: the file stays.
 */
export const mayDeleteStoredFile = (app: App, userId: string | undefined, file: JudgedFile) =>
  Effect.gen(function* () {
    const { key, bucket } = file
    const declared = resolveUploadBucket(app, bucket)
    if (declared === undefined) return false
    if (isPrivateAttachmentKey(key) || isSignatureNamespaceKey(key)) return false
    const account = resolveActorUserId(userId)
    const role = account === undefined ? undefined : yield* getUserRole(account, app)
    const storage = yield* StorageService
    const facts = (yield* storage.catalogFacts([key], bucket)).get(key)
    if (facts === undefined) return false
    const caller =
      account === undefined || role === undefined
        ? undefined
        : { role, held: yield* organizationRolesHeldBy(account) }
    const entry = { bucket, uploadedBy: facts.uploadedBy }
    if (!filesApiMayDelete(app, account, entry, caller)) return false
    return yield* judgeStoredBucketFile(
      { app, bucket: declared, userId: account, role },
      'delete',
      key
    )
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[storage] who may delete a stored file could not be read', cause, {
          'sovrium.storage.key': file.key,
        })
      )
    ),
    // effect-swallow: a right that cannot be read is refused, so the file stays; logged just above.
    Effect.orElseSucceed(() => false),
    Effect.withSpan('buckets.may-delete-stored-file')
  )
