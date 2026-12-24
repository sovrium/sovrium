/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record removed for good takes its comments with it: the comments, whoever
 * wrote them and whatever their status, the rows of their files, and each
 * file's catalogue entry, on the transaction that removed the record; then,
 * once that transaction committed, the files' bytes. The records the database
 * deletes with it, through a link declared to cascade, take theirs the same
 * way. A record in the trash keeps everything: its restore brings it back.
 *
 * A comment names its table by its name or by its id, whichever the address it
 * was posted through used, so the comments of both are deleted.
 *
 * The bytes kept outside the database are owed a delete in the same
 * transaction (`owed-deletes.ts`): one a store refuses is logged, stays owed
 * and is tried again by the next sweep.
 */

import { inArray, sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { insideWriteUnit } from '@/application/ports/contracts/after-commit'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { commentTableKeysOf } from '@/domain/models/app/tables/comment-address-service'
import {
  deleteCatalogRowsWhere,
  removeOwedObjects,
} from '@/infrastructure/database/account-purge-objects'
import { FORGET_SLICE } from '@/infrastructure/database/ai-compute-status-sql'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { DatabaseService, TransactionOn } from '@/infrastructure/database/drizzle/layer'
import type { RecordSet } from '@/infrastructure/database/record-cascade-closure-sql'

/** The app's tables, as far as a comment names them. */
export type CommentedTables =
  ReadonlyArray<{ readonly id?: number | string | undefined; readonly name: string }> | undefined

/** `items` in slices of {@link FORGET_SLICE}. */
const slicesOf = <T>(items: readonly T[]): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / FORGET_SLICE) }, (_, i) =>
    items.slice(i * FORGET_SLICE, (i + 1) * FORGET_SLICE)
  )

/** `each` over `items`, one at a time (the statements share one transaction), its answers joined. */
const inTurn = <T>(
  items: readonly T[],
  each: (item: T) => Promise<readonly string[]>
): Promise<readonly string[]> =>
  items.reduce<Promise<readonly string[]>>(
    async (previous, item) => [...(await previous), ...(await each(item))],
    Promise.resolve([])
  )

const bound = (values: readonly string[]): SQL =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `
  )

/** Delete the comments of one slice of records and their file rows; the files' storage keys. */
const deleteCommentsOn = async (
  { tx, dialect }: TransactionOn,
  tableKeys: readonly string[],
  recordIds: readonly string[]
): Promise<readonly string[]> => {
  const onThem = sql`table_id IN (${bound(tableKeys)}) AND record_id IN (${bound(recordIds)})`
  // Before the comments: the database drops these rows with them, and answers no key.
  const files = await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${dialect.sql.systemTableRef('record_comment_attachments')}
        WHERE comment_id IN (SELECT id FROM ${dialect.sql.systemTableRef('record_comments')} WHERE ${onThem})
        RETURNING storage_key`
  )
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${dialect.sql.systemTableRef('record_comments')} WHERE ${onThem}`
  )
  return files.map((row) => String(row['storage_key']))
}

/**
 * Delete the comments of records removed for good, and of the records that
 * went with them (`cascaded`, read before the delete), on the transaction that
 * removed them. Two statements per table and slice of records, and two more
 * per slice of files when there are any, never one per record. Answers the
 * storage keys of the files, for {@link settleCommentFiles} after the commit.
 */
export const forgetRecordComments = async (
  on: TransactionOn,
  scope: {
    readonly tables: CommentedTables
    readonly tableName: string
    readonly cascaded?: RecordSet
  },
  recordIds: readonly unknown[]
): Promise<readonly string[]> => {
  const removed: ReadonlyArray<readonly [string, readonly string[]]> = [
    [sanitizeTableName(scope.tableName), recordIds.map(String)],
    ...[...(scope.cascaded ?? [])].map(([table, ids]) => [table, [...ids]] as const),
  ]
  const keys = await inTurn(removed, ([relation, ids]) => {
    const table = scope.tables?.find(({ name }) => sanitizeTableName(name) === relation)
    const tableKeys = commentTableKeysOf(table ?? { name: relation })
    return inTurn(slicesOf(ids), (slice) => deleteCommentsOn(on, tableKeys, slice))
  })
  const files = fileStorageMetadataTable()
  await inTurn(slicesOf(keys), (slice) =>
    deleteCatalogRowsWhere(on.tx, inArray(files.key, [...slice]))
  )
  return keys
}

/**
 * Delete the bytes of the files {@link forgetRecordComments} answered, once
 * its transaction committed. A delete made as part of a larger write is not
 * committed yet, so its files' bytes stay owed for the next sweep. Never
 * fails: what a store refuses is logged and stays owed.
 */
export const settleCommentFiles = (
  database: DatabaseService,
  keys: readonly string[]
): Effect.Effect<void> =>
  keys.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        if (yield* insideWriteUnit) return
        // effect-promise: total -- `removeOwedObjects` reads its own exit, logs a refusal and never rejects.
        yield* Effect.promise(() => removeOwedObjects(database, keys, '[comments]'))
      })
