/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Removing a stored file nothing names any more, so that no record is left
 * naming a file that is gone, nor given one back by a run being undone.
 *
 * "Does a record still name it?" has to hold when the file goes, not only when
 * it is asked. On PostgreSQL the removal takes the file's catalogue row FOR
 * UPDATE before asking, and a write that names a file holds that row FOR KEY
 * SHARE until it commits (`reference-confirmation.ts`): the removal waits for
 * such a write and then finds the record it left; a write that comes second
 * waits for the removal, finds no file and is refused. SQLite runs one write
 * transaction at a time, so the question and the removal are never interleaved
 * with a write.
 *
 * The catalogue row goes and the bytes are owed a delete in that one
 * transaction. Each file has a transaction of its own, so two removals of the
 * same files never wait for each other. The bytes of all the files one act
 * removed are deleted once the last of them has committed
 * ({@link settleRemovedFiles}), and a server stopped in between deletes them at
 * its next pass over what is owed.
 */

import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { DatabaseError } from '@/domain/errors'
import { changesFileOf } from '@/domain/models/app/auth/organization-file-service'
import { removeOwedObjects } from './account-purge-bytes'
import { deleteCatalogRowsWhere } from './account-purge-objects'
import { fileStorageMetadataTable } from './drizzle/dialect-schema'
import { isFileStillNamed, surelyNotNamedSql } from './files-runs-may-give-back'
import { withPromiseTransaction } from './transaction'
import type { TenantDatabase } from './table-queries/statement/tenant-relation'
import type {
  FileReferenceExclusion,
  FileRemoval,
  StoredFileAddress,
} from '@/application/ports/repositories/tables/table-file-references'
import type { App } from '@/domain/models/app'

/** The catalogue row of `file`: a file recorded under another bucket is not this one. */
const rowOf = (file: StoredFileAddress) => {
  const files = fileStorageMetadataTable()
  return file.bucket === UNATTRIBUTED_BUCKET
    ? eq(files.key, file.key)
    : and(eq(files.key, file.key), eq(files.bucket, file.bucket))
}

/**
 * The removal's transaction: the file held, the question asked, then its row
 * deleted. A file the caller's organisation does not change answers as one that
 * is not stored, as the storage adapter answers a delete by key. Who names it is
 * asked across every organisation: a record of another one keeps it.
 */
const removeInTransaction = (
  { client, dialect }: TenantDatabase,
  app: App,
  file: StoredFileAddress,
  except: FileReferenceExclusion | undefined
) =>
  withPromiseTransaction(
    client,
    async (tx): Promise<FileRemoval> => {
      const files = fileStorageMetadataTable()
      const read = tx.select({ organization: files.organizationId }).from(files).where(rowOf(file))
      const [held] = await (dialect.sql.singleWriter ? read : read.for('update'))
      if (held === undefined || !changesFileOf(dialect.reach, held.organization)) return 'missing'
      // Nothing contains its key, the common case: asked by the delete itself. A
      // statement of its own after the hold, or it would not see the record of
      // the write the hold waited for.
      const surely = surelyNotNamedSql(dialect, app, file.key, except)
      if (surely !== undefined) {
        const gone = await deleteCatalogRowsWhere(tx, and(rowOf(file), ...surely))
        if (gone.length > 0) return 'removed'
      }
      if (await isFileStillNamed({ client: tx, dialect }, app, file.key, except)) return 'named'
      await deleteCatalogRowsWhere(tx, rowOf(file))
      return 'removed'
    },
    (cause) => new DatabaseError('Failed to remove a stored file no record names', cause)
  )

/** `removeFileUnlessNamed` of the `TableRepository`, on the database it is built over. */
export const removeFileUnlessNamed =
  (database: TenantDatabase) =>
  (
    app: App,
    file: StoredFileAddress,
    except?: FileReferenceExclusion
  ): Effect.Effect<FileRemoval, DatabaseError> =>
    removeInTransaction(database, app, file, except).pipe(
      Effect.withSpan('storage.remove-file-unless-named')
    )

/** `settleRemovedFiles` of the `TableRepository`, on the database it is built over. */
export const settleRemovedFiles =
  (database: TenantDatabase) =>
  (keys: readonly string[]): Effect.Effect<void> =>
    // effect-promise: total -- `removeOwedObjects` never rejects; bytes it cannot remove stay owed.
    Effect.promise(() => removeOwedObjects(database, keys, '[storage]')).pipe(
      Effect.asVoid,
      Effect.withSpan('storage.settle-removed-files')
    )
