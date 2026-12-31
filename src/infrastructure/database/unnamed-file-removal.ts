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
 * The catalogue rows go and the bytes are owed a delete in that one
 * transaction. Files removed together are held in the order of their keys, as a
 * write holds the ones it names, so two transactions holding several of the
 * same files never wait for each other in a circle. A transaction asks about
 * every file it holds, so its length follows their number: whoever removes many
 * asks for a few at a time. The bytes of all the files one act
 * removed are deleted once the last of them has committed
 * ({@link settleRemovedFiles}), and a server stopped in between deletes them at
 * its next pass over what is owed.
 */

import { and, eq, inArray, or } from 'drizzle-orm'
import { Effect } from 'effect'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { DatabaseError } from '@/domain/errors'
import { changesFileOf } from '@/domain/models/app/auth/organization-file-service'
import { removeOwedObjects } from './account-purge-bytes'
import { deleteCatalogRowsWhere } from './account-purge-objects'
import { fileStorageMetadataTable } from './drizzle/dialect-schema'
import { filesStillNamed, surelyNotNamedSql } from './files-runs-may-give-back'
import { withPromiseTransaction } from './transaction'
import type { TenantDatabase } from './table-queries/statement/tenant-relation'
import type {
  FileReferenceExclusion,
  FileRemoval,
  StoredFileAddress,
} from '@/application/ports/repositories/tables/table-file-references'
import type { App } from '@/domain/models/app'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/** The catalogue row of `file`: a file recorded under another bucket is not this one. */
const rowOf = (file: StoredFileAddress) => {
  const files = fileStorageMetadataTable()
  return file.bucket === UNATTRIBUTED_BUCKET
    ? eq(files.key, file.key)
    : and(eq(files.key, file.key), eq(files.bucket, file.bucket))
}

/** The rows of `asked` that are stored and the caller's organisation changes, each held until the transaction ends. */
const holdRows = async (
  tx: Readonly<PortableTx>,
  { dialect }: TenantDatabase,
  asked: readonly StoredFileAddress[]
) => {
  const files = fileStorageMetadataTable()
  const read = tx
    .select({ key: files.key, bucket: files.bucket, organization: files.organizationId })
    .from(files)
    .where(or(...asked.map(rowOf)))
    .orderBy(files.key)
  const rows = await (dialect.sql.singleWriter ? read : read.for('update'))
  return rows.filter((row) => changesFileOf(dialect.reach, row.organization))
}

/**
 * The removal's transaction: the files held, the question asked of them all,
 * then the rows of those nothing names deleted. A file the caller's
 * organisation does not change answers as one that is not stored, as the
 * storage adapter answers a delete by key. Who names it is asked across every
 * organisation: a record of another one keeps it.
 */
const removeInTransaction = (
  database: TenantDatabase,
  app: App,
  asked: readonly StoredFileAddress[],
  except: FileReferenceExclusion | undefined
) =>
  withPromiseTransaction(
    database.client,
    async (tx): Promise<readonly FileRemoval[]> => {
      const { dialect } = database
      const files = fileStorageMetadataTable()
      const held = await holdRows(tx, database, asked)
      const keys = held.map(({ key }) => key)
      // Nothing contains its key, the common case: asked by the delete itself. A
      // statement of its own after the hold, or it would not see the record of
      // the write the hold waited for.
      const surely = keys.flatMap((key) => {
        const unnamed = surelyNotNamedSql(dialect, app, key, except)
        return unnamed === undefined ? [] : [and(eq(files.key, key), ...unnamed)]
      })
      const gone =
        surely.length === 0
          ? []
          : await deleteCatalogRowsWhere(tx, and(inArray(files.key, keys), or(...surely)))
      const left = keys.filter((key) => !gone.includes(key))
      const named = await filesStillNamed({ client: tx, dialect }, app, left, except)
      const unnamed = left.filter((key) => !named.has(key))
      if (unnamed.length > 0) await deleteCatalogRowsWhere(tx, inArray(files.key, unnamed))
      return asked.map(({ key, bucket }) => {
        const row = held.find((stored) => stored.key === key)
        if (row === undefined) return 'missing'
        if (bucket !== UNATTRIBUTED_BUCKET && row.bucket !== bucket) return 'missing'
        return named.has(key) ? 'named' : 'removed'
      })
    },
    (cause) => new DatabaseError('Failed to remove stored files no record names', cause)
  )

/** `removeFilesUnlessNamed` of the `TableRepository`, on the database it is built over. */
export const removeFilesUnlessNamed =
  (database: TenantDatabase) =>
  (
    app: App,
    files: readonly StoredFileAddress[],
    except?: FileReferenceExclusion
  ): Effect.Effect<readonly FileRemoval[], DatabaseError> =>
    (files.length === 0
      ? Effect.succeed([])
      : removeInTransaction(database, app, files, except)
    ).pipe(Effect.withSpan('storage.remove-files-unless-named'))

/** `removeFileUnlessNamed` of the `TableRepository`: {@link removeFilesUnlessNamed} for one file. */
export const removeFileUnlessNamed =
  (database: TenantDatabase) =>
  (
    app: App,
    file: StoredFileAddress,
    except?: FileReferenceExclusion
  ): Effect.Effect<FileRemoval, DatabaseError> =>
    removeInTransaction(database, app, [file], except).pipe(
      Effect.map(([removal]) => removal ?? 'missing'),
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
