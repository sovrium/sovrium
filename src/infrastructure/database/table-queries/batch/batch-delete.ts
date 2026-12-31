/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { BatchValidationError } from '@/application/ports/repositories/tables/batch-repository'
import { reportCommittedRows } from '@/application/ports/services/record-change-feed'
import { BusinessRuleViolationError } from '@/domain/errors'
import { DatabaseError } from '@/infrastructure/database'
import { markUpkeep } from '@/infrastructure/database/engine-write'
import { forgetCascadedActivityValues } from '@/infrastructure/database/record-activity-values-sql'
import {
  settleCommentFiles,
  type CommentedTables,
} from '@/infrastructure/database/record-comments-memory-sql'
import {
  endRecordLinks,
  type LinkingTables,
} from '@/infrastructure/database/record-link-tables-sql'
import { forgetRemovedRecords } from '@/infrastructure/database/removed-records-memory'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { columnExists } from '@/infrastructure/database/sql/dialect-introspection'
import { withOutboxTransaction } from '@/infrastructure/webhooks/webhook-outbox-queries'
import { fetchRecordsByIds } from '../mutation-helpers/record-fetch-helpers'
import {
  judgeInTransaction,
  judgePermanentDeleteInTransaction,
} from '../mutation-helpers/rule-judgement'
import { historyOf } from '../query-helpers/write-history'
import {
  passthroughError,
  unwrapPassthrough,
  wrapDatabaseError,
  type PassthroughError,
} from '../statement/error-handling'
import {
  andWritableWithinReach,
  tenantRelation,
  tenantTarget,
  type TenantDialect,
  type TenantTransactionOn,
} from '../statement/tenant-relation'
import { databaseTableName } from '../statement/validation'
import { BATCH_FANOUT_CONCURRENCY, deletedRowChanges } from './batch-helpers'
import type { ActivityEntry } from '../query-helpers/activity-log-helpers'
import type { InTransactionRuleJudge } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { RecordSet } from '@/infrastructure/database/record-cascade-closure-sql'

/**
 * Validate records exist for batch delete.
 *
 * FAN-OUT WIDTH: `BATCH_FANOUT_CONCURRENCY` — one existence probe per
 * `recordId`, so the width is input-size bounded (the caller's batch). Capped
 * rather than left to a raw `Promise.all`; see that constant for why the
 * transaction's single connection makes 2 the right ceiling.
 *
 * ORDER: `Effect.all` preserves array order exactly as `Promise.all` did, so
 * the `recordId` reported below is still the first MISSING id by array
 * position — not whichever probe happened to finish first.
 */
const validateRecordsForDelete = (
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  recordIds: readonly string[]
): Effect.Effect<void, PassthroughError | BatchValidationError> =>
  Effect.forEach(
    recordIds,
    (recordId) =>
      // The `catch` TAGS the rejection into a `PassthroughError` carrier,
      // which `validateRecordsForDeleteWithEffect` unwraps before it
      // composes its message and stores its `cause`. That keeps the error
      // channel TYPED here without changing what the outer handler sees: the
      // final `DatabaseError` still reads its message from the driver error
      // and still points its `cause` AT it, at the chain depth
      // `classifyDriverFailure` is tested against. The plain identity mapper
      // this replaces left the channel `unknown`.
      // A "not found" record is NOT a rejection — it is a returned marker,
      // handled below.
      Effect.tryPromise({
        try: async () => {
          const checkResult = await executeRawOn(
            dialect.kind,
            tx,
            sql`SELECT id FROM ${tenantRelation(dialect, tableName)} WHERE id = ${recordId}${andWritableWithinReach(dialect, tableName)} LIMIT 1`
          )

          return checkResult.length === 0
            ? { recordId, error: 'not found' as string | undefined }
            : { recordId, error: undefined }
        },
        catch: passthroughError,
      }),
    { concurrency: BATCH_FANOUT_CONCURRENCY }
  ).pipe(
    Effect.flatMap((validationResults) => {
      const firstError = validationResults.find((result) => result.error !== undefined)
      // Absence is a FAILURE here. The wording is what the handler below reads
      // to compose `Validation failed: <message>`, and the error itself becomes
      // the `DatabaseError`'s `cause` — where `classifyDriverFailure` walks the
      // chain and finds no driver marker, so it stays `application`-origin
      // (`driver-failure.test.ts` pins that for this very message). A TAGGED
      // error rather than a global one, for the reason `PassthroughError`
      // gives: an untagged `Error` in a failure channel merges with every
      // other.
      return firstError
        ? Effect.fail(
            new BatchValidationError({ message: `Record ${firstError.recordId} not found` })
          )
        : Effect.void
    })
  )

/**
 * Validate records exist for batch delete with Effect error handling
 */
function validateRecordsForDeleteWithEffect(
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  recordIds: readonly string[]
): Effect.Effect<void, DatabaseError> {
  return validateRecordsForDelete({ tx, dialect }, tableName, recordIds).pipe(
    Effect.mapError((error) => {
      // Unwrap FIRST so both the composed message and the stored `cause`
      // refer to the original driver error, not to the carrier the inner
      // probe tagged it with. Depth here is a tested contract — see
      // `PassthroughError`.
      const original = unwrapPassthrough(error)
      const errorMessage = original instanceof Error ? original.message : 'Unknown error'
      return new DatabaseError(`Validation failed: ${errorMessage}`, original)
    })
  )
}

/**
 * Check if table supports soft delete (has deleted_at column)
 */
function checkSoftDeleteSupport(
  { tx, dialect }: TenantTransactionOn,
  tableName: string
): Effect.Effect<boolean, DatabaseError> {
  return Effect.tryPromise({
    try: () => columnExists(dialect.kind, tx, databaseTableName(tableName), 'deleted_at'),
    catch: (error) => new DatabaseError('Failed to check deleted_at column', error),
  })
}

/**
 * Check if table has deleted_by column for authorship tracking
 */
function checkDeletedBySupport(
  { tx, dialect }: TenantTransactionOn,
  tableName: string
): Effect.Effect<boolean, DatabaseError> {
  return Effect.tryPromise({
    try: () => columnExists(dialect.kind, tx, databaseTableName(tableName), 'deleted_by'),
    catch: (error) => new DatabaseError('Failed to check deleted_by column', error),
  })
}

/**
 * Before rows are deleted for good: mark the write as an erasure no declared
 * trigger may stop, on a table whose link to them the database empties
 * included, blank the activity values of the records the database deletes with
 * them while those still exist, and end the many-to-many links of them all.
 * Answers the records that go with them.
 */
async function beforeErasing(
  { tx, dialect }: TenantTransactionOn,
  {
    tables,
    tableName,
    recordIds,
  }: {
    readonly tables: LinkingTables
    readonly tableName: string
    readonly recordIds: readonly string[]
  }
): Promise<RecordSet> {
  await markUpkeep(dialect.kind, tx)
  const ids = recordIds
  const cascaded = await forgetCascadedActivityValues(tx, dialect, tableName, { ids })
  await endRecordLinks({ tx, dialect }, tables, { tableName, ids, cascaded })
  return cascaded
}

/** The rows a batch removed, and the comment files a delete for good owes the bytes of. */
interface BatchDeleted {
  readonly deletedCount: number
  readonly commentFiles: readonly string[]
}

/**
 * Execute delete query (soft or hard delete based on parameters)
 */
function executeDeleteQuery(
  { tx, dialect }: TenantTransactionOn,
  params: {
    readonly tableName: string
    readonly recordIds: readonly string[]
    readonly hasSoftDelete: boolean
    readonly hasDeletedBy: boolean
    readonly permanent: boolean
    readonly userId: string
    readonly appId: string
    readonly tables: CommentedTables & LinkingTables
    readonly erasedForms?: readonly string[] | undefined
  }
): Effect.Effect<BatchDeleted, DatabaseError> {
  return Effect.tryPromise({
    try: async () => {
      const target = tenantTarget(dialect, params.tableName)
      const within = andWritableWithinReach(dialect, params.tableName)
      const idParams = sql.join(
        params.recordIds.map((id) => sql`${id}`),
        sql.raw(', ')
      )

      const erases = params.permanent || !params.hasSoftDelete
      // Determine query type: permanent delete, soft delete, or hard delete (no soft delete support)
      const query = params.permanent
        ? sql`DELETE FROM ${target} WHERE id IN (${idParams})${within} RETURNING id`
        : params.hasSoftDelete
          ? params.hasDeletedBy
            ? sql`UPDATE ${target} SET deleted_at = ${dialect.sql.nowExpr()}, deleted_by = ${params.userId} WHERE id IN (${idParams}) AND deleted_at IS NULL${within} RETURNING id`
            : sql`UPDATE ${target} SET deleted_at = ${dialect.sql.nowExpr()} WHERE id IN (${idParams}) AND deleted_at IS NULL${within} RETURNING id`
          : sql`DELETE FROM ${target} WHERE id IN (${idParams})${within} RETURNING id`

      const { appId, tableName, tables } = params
      const cascaded = erases ? await beforeErasing({ tx, dialect }, params) : undefined
      const result = await executeRawOn(dialect.kind, tx, query)
      // A soft delete keeps all the engine holds of the rows: their restore reads it.
      if (cascaded === undefined) return { deletedCount: result.length, commentFiles: [] }
      // Rows deleted for good take what the engine keeps beside them.
      const erasedForms = params.permanent ? params.erasedForms : undefined
      const commentFiles = await forgetRemovedRecords(
        { tx, dialect },
        { appId, tables, tableName, cascaded, erasedForms },
        result.map((row) => row['id'])
      )
      return { deletedCount: result.length, commentFiles }
    },
    catch: (error) => new DatabaseError(`Failed to delete records in ${params.tableName}`, error),
  })
}

/** What a batch delete answers of the records it took: the rows as they were. */
interface DeletedRecords {
  readonly recordsBefore: readonly Record<string, unknown>[]
}

/** One entry per record a batch deleted. */
const deleteEntries =
  (session: Readonly<Session>, tableName: string) =>
  ({ recordsBefore }: DeletedRecords): readonly ActivityEntry[] =>
    recordsBefore.map((record) => ({
      ...({ session, tableName, action: 'delete', recordId: String(record.id) } as const),
      changes: { before: record },
    }))

/**
 * The table's business rules, judged on every row of the batch as this
 * transaction reads it (`rule-judgement.ts`), before any row is removed. A
 * permanent delete judges a row already in the trash as it judges a live one.
 */
const judgedDeletes = (
  on: TenantTransactionOn,
  tableName: string,
  recordIds: readonly string[],
  rules: { readonly judge: InTransactionRuleJudge | undefined; readonly permanent: boolean }
): Effect.Effect<void, BusinessRuleViolationError | DatabaseError> => {
  const { judge } = rules
  if (judge === undefined) return Effect.void
  const judgeRows = rules.permanent ? judgePermanentDeleteInTransaction : judgeInTransaction
  return Effect.tryPromise({
    try: () => judgeRows(on, tableName, recordIds, judge),
    catch: (error) =>
      error instanceof BusinessRuleViolationError
        ? error
        : new DatabaseError(`Failed to read the records of a batch in ${tableName}`, error),
  })
}

/**
 * Batch delete records
 *
 * Deletes multiple records (soft or hard delete based on parameters).
 * Validates all records exist before deleting any.
 * Rolls back if any record is not found.
 * Permissions applied via application layer.
 *
 * @param session - Better Auth session
 * @param tableName - Name of the table
 * @param recordIds - Array of record IDs to delete
 * @param options - `permanent`: hard delete, else soft delete (if supported);
 *   `judge`: the table's business rules, judged on the rows inside the transaction;
 *   `appId`: the app's name, keying the delete of the rows' AI-field statuses;
 *   `tables`: the app's tables, naming the comments that go with rows deleted for good
 * @returns Effect resolving to number of deleted records
 */
export const batchDeleteRecords =
  (db: PortableDb, dialect: TenantDialect) =>
  (
    session: Readonly<Session>,
    tableName: string,
    recordIds: readonly string[],
    options: {
      readonly permanent?: boolean | undefined
      readonly judge?: InTransactionRuleJudge | undefined
      readonly appId: string
      readonly tables: CommentedTables & LinkingTables
      readonly erasedForms?: readonly string[] | undefined
    }
  ): Effect.Effect<number, DatabaseError | BusinessRuleViolationError> => {
    const { permanent = false, judge, appId, tables, erasedForms } = options
    const wrap = wrapDatabaseError(`Failed to delete records in ${tableName}`)
    const database = { client: db, dialect }
    return Effect.gen(function* () {
      const history = yield* historyOf(database, deleteEntries(session, tableName))
      const deleted = yield* withOutboxTransaction(
        database,
        session.userId,
        ({ recordsBefore }: DeletedRecords) => deletedRowChanges(tableName)(recordsBefore),
        history.beforeCommit
      )(
        (tx) =>
          Effect.gen(function* () {
            yield* judgedDeletes({ tx, dialect }, tableName, recordIds, { judge, permanent })
            yield* validateRecordsForDeleteWithEffect({ tx, dialect }, tableName, recordIds)

            const before = yield* fetchRecordsByIds({ tx, dialect }, tableName, recordIds)
            const hasSoftDelete = yield* checkSoftDeleteSupport({ tx, dialect }, tableName)
            const hasDeletedBy = yield* checkDeletedBySupport({ tx, dialect }, tableName)

            const deleted = yield* executeDeleteQuery(
              { tx, dialect },
              {
                ...{ tableName, recordIds, hasSoftDelete, hasDeletedBy },
                userId: session.userId,
                ...{ permanent, appId, tables, erasedForms },
              }
            )

            return { ...deleted, recordsBefore: before }
          }),
        (error) => (error instanceof BusinessRuleViolationError ? error : wrap(error))
      )

      // Reported first: its tables move before anything else runs after the commit.
      yield* reportCommittedRows(deletedRowChanges(tableName)(deleted.recordsBefore))
      yield* history.afterCommit(deleted)
      yield* settleCommentFiles(database, deleted.commentFiles)

      return deleted.deletedCount
    })
  }
