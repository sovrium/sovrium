/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  uploadTargetParts,
  type StorageMembers,
} from '@/application/ports/services/storage-service'
import { accountGoneIn } from '@/domain/errors/account-gone-error'
import { confirmAuthor } from '@/infrastructure/database/account-hold'
import { toStorageError } from './storage-attempt'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * The storage service, saying when an upload failed because the account it is
 * recorded under is gone.
 *
 * An erasure takes the catalog rows of the files its owner sent, one still on
 * its way included, so that upload is refused as if its key were taken, and its
 * bytes are owed a delete. The store is not at fault and trying again changes
 * nothing: the failure then carries the gone account as its cause, which every
 * road answers like any other write of hers. Asked only once an upload failed,
 * so a file that is stored costs no statement.
 */
export const namingErasedUploader = (
  { client, dialect }: Pick<DatabaseService, 'client' | 'dialect'>,
  storage: StorageMembers
): StorageMembers => ({
  ...storage,
  upload: (key, content, mimeType, target) =>
    storage.upload(key, content, mimeType, target).pipe(
      Effect.tapError((failure) =>
        Effect.tryPromise({
          try: () => confirmAuthor({ client, dialect }, uploadTargetParts(target).uploadedById),
          // A database that cannot say leaves the store's own failure to answer.
          catch: (cause) => (accountGoneIn(cause) ? toStorageError(cause) : failure),
        })
      )
    ),
})
