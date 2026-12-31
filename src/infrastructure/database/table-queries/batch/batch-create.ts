/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { reportCommittedRows } from '@/application/ports/services/record-change-feed'
import { DatabaseError } from '@/infrastructure/database'
import { withOutboxTransaction } from '@/infrastructure/webhooks/webhook-outbox-queries'
import { injectCreateAuthorship } from '../mutation-helpers/authorship-helpers'
import { resolveArrayColumnTypes } from '../mutation-helpers/column-value-encoding'
import { writeManyToManyLinksInTransaction } from '../mutation-helpers/many-to-many-helpers'
import { confirmBatchReferences } from '../mutation-helpers/reference-confirmation'
import { logCommittedRowChanges } from '../query-helpers/activity-log-helpers'
import { rowChangeEntries } from '../query-helpers/row-change-entries'
import { historyOf } from '../query-helpers/write-history'
import {
  wrapDatabaseError,
  wrapDatabaseErrorWithValidation,
  wrapWriteStatementError,
} from '../statement/error-handling'
import { insertedRowChanges } from './batch-helpers'
import { insertBatchRows } from './batch-insert'
import type {
  TenantDatabase,
  TenantDialect,
  TenantTransactionOn,
} from '../statement/tenant-relation'
import type { BatchCreateLink } from '@/application/ports/repositories/tables/batch-repository'
import type { HeldReference } from '@/application/ports/repositories/tables/record-write-references'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { ValidationError } from '@/infrastructure/database'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** What a batch create writes beside its rows: links, references, the columns it seals (ADR-060). */
interface BatchCreateWritten {
  readonly links?: readonly (readonly BatchCreateLink[])[] | undefined
  readonly references?: readonly HeldReference[]
  readonly encrypted: EncryptedColumns
}

/** Message used for BOTH the per-record and the whole-transaction failure wrap. */
const batchCreateFailure = (tableName: string): string =>
  `Failed to create batch records in ${tableName}`

/**
 * The authorship stamps every record of the batch carries: the table's
 * `created_by` / `updated_by` columns, probed once for the whole batch — the
 * records all land in the same table, so one answer serves each of them.
 */
const authorshipForBatch = (
  on: TenantTransactionOn,
  tableName: string,
  userId: string | undefined
): Effect.Effect<Readonly<Record<string, unknown>>, DatabaseError | ValidationError> =>
  Effect.tryPromise({
    try: () => injectCreateAuthorship({}, userId, on, tableName),
    catch: wrapDatabaseErrorWithValidation(batchCreateFailure(tableName)),
  })

/**
 * Write one created record's many-to-many links on the batch's transaction.
 *
 * Paired with the record by its position in the batch — the insert answers
 * every row at its own position, `undefined` for one that came back empty —
 * and on the same transaction, so a link that cannot be written rolls the whole
 * batch back rather than leaving its records unlinked.
 */
const linkCreatedRecord = (
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  record: Readonly<Record<string, unknown>>,
  links: readonly BatchCreateLink[]
): Effect.Effect<void, DatabaseError> =>
  links.length === 0
    ? Effect.void
    : Effect.tryPromise({
        try: () =>
          writeManyToManyLinksInTransaction(
            { tx, dialect },
            {
              sourceTable: tableName,
              sourceId: record['id'] as string | number,
              links,
            }
          ),
        catch: wrapDatabaseError(`Failed to link many-to-many records for ${tableName}`),
      }).pipe(Effect.asVoid)

/** Why a batch of nothing is refused. */
const emptyBatch = () => new DatabaseError('Cannot create batch with no records', undefined)

/** The history of a batch create: one entry per record, in one multi-row INSERT. */
const createdHistory = (
  database: TenantDatabase,
  session: Readonly<Session>,
  changesOf: ReturnType<typeof insertedRowChanges>
) =>
  historyOf(
    database,
    (created: readonly Record<string, unknown>[]) => rowChangeEntries(session, changesOf(created)),
    (created) => logCommittedRowChanges(database, session, changesOf(created))
  )

/**
 * Batch create records
 *
 * Creates multiple records in a single transaction.
 * Permissions applied via application layer.
 *
 * @param session - Better Auth session
 * @param tableName - Name of the table
 * @param recordsData - Array of field objects to insert
 * @returns Effect resolving to array of created records
 */
export const batchCreateRecords =
  (db: PortableDb, dialect: TenantDialect) =>
  (
    session: Readonly<Session>,
    tableName: string,
    recordsData: readonly Record<string, unknown>[],
    written: BatchCreateWritten
  ): Effect.Effect<readonly Record<string, unknown>[], DatabaseError | ValidationError> =>
    Effect.gen(function* () {
      const onFailure = wrapDatabaseErrorWithValidation(batchCreateFailure(tableName))
      const database = { client: db, dialect }
      const changesOf = insertedRowChanges(tableName)
      const history = yield* createdHistory(database, session, changesOf)
      const createdRecords = yield* withOutboxTransaction(
        database,
        session.userId,
        changesOf,
        history.beforeCommit
      )(
        (tx) =>
          Effect.gen(function* () {
            if (recordsData.length === 0) return yield* Effect.fail(emptyBatch())
            const on = { tx, dialect }
            yield* confirmBatchReferences(on, tableName, written.references)

            // The authorship stamps, probed once and carried by every record.
            const authorship = yield* authorshipForBatch(on, tableName, session.userId)
            const rows = recordsData.map((fields) => ({ ...fields, ...authorship }))

            // Resolve the encoding for every array-shaped column ONCE for the
            // whole batch. The records all land in the same table, so a single
            // introspection round-trip over the union of array column names
            // answers each record's question — and the lookup short-circuits to
            // `{}` when the batch is scalar-only (the common case) or the engine
            // is SQLite (no native array type).
            const arrayColumnTypes = yield* Effect.tryPromise({
              try: () => resolveArrayColumnTypes(on, tableName, rows),
              catch: onFailure,
            })

            // A few multi-row INSERTs for the whole batch (`batch-insert.ts`),
            // then each created record's links, in order.
            const encoding = { arrayColumnTypes, encrypted: written.encrypted }
            const created = yield* Effect.tryPromise({
              try: () => insertBatchRows(on, tableName, rows, encoding),
              catch: wrapWriteStatementError('Failed to insert a batch record'),
            })
            yield* Effect.forEach(created, (record, index) =>
              record === undefined
                ? Effect.void
                : linkCreatedRecord(on, tableName, record, written.links?.[index] ?? [])
            )
            return created.filter((record) => record !== undefined).map((record) => ({ ...record }))
          }),
        onFailure
      )

      // Reported first: its table moves before anything else runs after the commit.
      yield* reportCommittedRows(changesOf(createdRecords))
      yield* history.afterCommit(createdRecords)

      return createdRecords
    })
