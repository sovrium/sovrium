/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  reportCommittedRows,
  type CommittedRowChange,
} from '@/application/ports/services/record-change-feed'
import { BusinessRuleViolationError } from '@/domain/errors'
import { isLanguageMerge } from '@/domain/models/app/tables/translatable-write-service'
import { sealWrittenValue } from '@/infrastructure/crypto/field-encrypt'
import { DatabaseError, type ValidationError, type PortableTx } from '@/infrastructure/database'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { languageMergeSql } from '@/infrastructure/database/sql/sql-translatable-writes'
import { withOutboxTransaction } from '@/infrastructure/webhooks/webhook-outbox-queries'
import { injectUpdateAuthorship } from '../mutation-helpers/authorship-helpers'
import { encodeColumnValue } from '../mutation-helpers/column-value-encoding'
import { fetchRecordsByIds } from '../mutation-helpers/record-fetch-helpers'
import { confirmBatchReferences } from '../mutation-helpers/reference-confirmation'
import { judgeInTransaction, lockRecords } from '../mutation-helpers/rule-judgement'
import { activityEntriesWriter } from '../query-helpers/activity-log-helpers'
import { entriesBeforeCommit } from '../query-helpers/row-change-entries'
import {
  wrapDatabaseErrorWithValidation,
  wrapWriteStatementError,
} from '../statement/error-handling'
import {
  andWritableWithinReach,
  keepingOrganization,
  tenantRelation,
  tenantTarget,
  type TenantDialect,
  type TenantTransactionOn,
} from '../statement/tenant-relation'
import { databaseTableName, validateColumnName } from '../statement/validation'
import { writtenUpdates } from './batch-helpers'
import { announcedOf, NO_BATCH, withBatchLinks, type BatchRecordLinks } from './batch-update-links'
import {
  emptyColumnsGuards,
  excludeFilled,
  filledRefusal,
  type EmptyColumnsGuard,
  type MergedUpdate,
} from './batch-write-once'
import type { InTransactionRuleJudge } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { HeldReference } from '@/application/ports/repositories/tables/record-write-references'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * A batch update as ONE set-based write.
 *
 * Writing record by record cost four to five statements per record (an
 * authorship probe, the before-state read, the UPDATE, the SQLite re-read, the
 * audit entry), so a full batch of 100 issued about 500. Every one of those is
 * a question about the whole batch, so each is now asked once: one authorship
 * probe, one column-type read, one before-state read, one `UPDATE … SET col =
 * CASE id WHEN … END … WHERE id IN (…)`, one re-read on SQLite and one
 * multi-row audit insert — the same statements for 1 record as for 100.
 *
 * Semantics are unchanged: the write is all-or-nothing (one transaction, and a
 * single statement fails as a whole), an id that matches no row is skipped, and
 * the rows are logged and announced only after the commit.
 */

type BatchUpdate = { readonly id: string; readonly fields?: Record<string, unknown> }

/**
 * The updates that write something, one per id. An id named twice is written
 * once with both field sets merged, the later winning — the same result as
 * applying the two in order.
 */
const mergeUpdates = (updates: readonly BatchUpdate[]): readonly MergedUpdate[] => {
  const named = updates.filter((update) => Object.keys(update.fields ?? {}).length > 0)
  return [...Map.groupBy(named, (update) => String(update.id)).entries()].map(([id, entries]) => ({
    id,
    fields: entries.reduce<Readonly<Record<string, unknown>>>(
      (acc, entry) => ({ ...acc, ...entry.fields }),
      {}
    ),
  }))
}

/**
 * PostgreSQL type of each written column, as `format_type` spells it. A `CASE`
 * over bound values takes its type from its branches, so each value is cast to
 * its column's type; a single-row `SET col = $1` got that conversion from the
 * assignment for free. SQLite is typeless and needs none.
 */
const readColumnTypes = async (
  tx: Readonly<PortableTx>,
  dialect: TenantDialect,
  tableName: string,
  columns: readonly string[]
): Promise<Readonly<Record<string, string>>> => {
  if (dialect.kind === 'sqlite' || columns.length === 0) return {}
  const names = sql.join(
    columns.map((column) => sql`${column}`),
    sql.raw(', ')
  )
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT a.attname AS column_name, format_type(a.atttypid, a.atttypmod) AS column_type
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = current_schema()
          AND c.relname = ${databaseTableName(tableName)}
          AND a.attnum > 0 AND NOT a.attisdropped
          AND a.attname IN (${names})`
  )
  return Object.fromEntries(
    rows.map((row) => [String(row['column_name']), String(row['column_type'])])
  )
}

/**
 * One value as it is written to its column: encoded, then cast to the column's
 * type where known. A translatable field's write merges into its stored map.
 */
const typedValue = (
  dialect: DatabaseDialect,
  column: string,
  value: unknown,
  columnType: string | undefined
): Readonly<SQL> => {
  if (isLanguageMerge(value)) return languageMergeSql(dialect, column, value)
  const encoded = encodeColumnValue(
    dialect,
    value,
    columnType?.endsWith('[]') ? 'ARRAY' : undefined
  )
  // sql-literal: keyword -- a type name PostgreSQL's own format_type() returned
  return columnType === undefined ? encoded : sql`CAST(${encoded} AS ${sql.raw(columnType)})`
}

/**
 * `col = CASE id WHEN … THEN … ELSE col END` for every written column. A
 * non-empty value of an `encrypted` write-only column is sealed into its
 * envelope here (ADR-060); `encrypted` is required, as on the other builders.
 */
const buildSetClause = (
  dialect: DatabaseDialect,
  updates: readonly MergedUpdate[],
  columns: readonly string[],
  types: {
    readonly columnTypes: Readonly<Record<string, string>>
    readonly encrypted: EncryptedColumns
  }
): Readonly<SQL> =>
  sql.join(
    columns.map((column) => {
      validateColumnName(column)
      const whens = updates
        .filter((update) => Object.hasOwn(update.fields, column))
        .map(
          (update) =>
            sql`WHEN ${update.id} THEN ${typedValue(dialect, column, sealWrittenValue(update.fields[column], types.encrypted.get(column)), types.columnTypes[column])}`
        )
      const target = sql.identifier(column)
      return sql`${target} = CASE ${sql.identifier('id')} ${sql.join(whens, sql.raw(' '))} ELSE ${target} END`
    }),
    sql.raw(', ')
  )

/** `id IN (…)` over a list of ids, each bound. */
const idList = (ids: readonly unknown[]): Readonly<SQL> =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql.raw(', ')
  )

/**
 * The UPDATE itself, answering the rows as a read right after it sees them.
 * SQLite's `RETURNING` reports a row before its `AFTER` triggers (formulas,
 * `updated_at`) ran, so the batch is read again in one statement there;
 * PostgreSQL's already reflects its `BEFORE` triggers.
 */
const updateRows = async (
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  updates: readonly MergedUpdate[],
  written: { readonly guards: readonly EmptyColumnsGuard[]; readonly encrypted: EncryptedColumns }
): Promise<ReadonlyArray<Record<string, unknown>>> => {
  const { guards, encrypted } = written
  const columns = [...new Set(updates.flatMap((update) => Object.keys(update.fields)))]
  if (columns.length === 0)
    throw new DatabaseError('Cannot update records with no fields', undefined)
  keepingOrganization(dialect, tableName, columns)
  const columnTypes = await readColumnTypes(tx, dialect, tableName, columns)
  const setClause = buildSetClause(dialect.kind, updates, columns, { columnTypes, encrypted })
  const returned = await executeRawOn(
    dialect.kind,
    tx,
    sql`UPDATE ${tenantTarget(dialect, tableName)} SET ${setClause} WHERE id IN (${idList(updates.map((u) => u.id))})${excludeFilled(guards)}${andWritableWithinReach(dialect, tableName)} RETURNING *`
  )
  if (dialect.kind !== 'sqlite' || returned.length === 0) return returned
  return executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT * FROM ${tenantRelation(dialect, tableName)} WHERE id IN (${idList(returned.map((row) => row['id']))})`
  )
}

/** Write every update in one statement and answer the committed changes, in request order. */
const writeBatch = (
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  session: Readonly<Session>,
  batch: {
    readonly merged: readonly MergedUpdate[]
    readonly writeOnce: readonly string[]
    readonly encrypted: EncryptedColumns
  }
): Effect.Effect<readonly CommittedRowChange[], DatabaseError | ValidationError> =>
  Effect.gen(function* () {
    if (batch.merged.length === 0) return []
    const onFailure = wrapWriteStatementError(`Failed to update a batch of records in ${tableName}`)
    const authorship = yield* Effect.tryPromise({
      try: () => injectUpdateAuthorship({}, session.userId, { tx, dialect }, tableName),
      catch: onFailure,
    })
    const before = yield* fetchRecordsByIds(
      { tx, dialect },
      tableName,
      batch.merged.map((update) => update.id)
    )
    const storedById = new Map(before.map((row) => [String(row['id']), row] as const))
    const updates = writtenUpdates(batch.merged, { storedById, authorship, ...batch })
    const guards = emptyColumnsGuards(updates, batch.writeOnce)
    const after = yield* Effect.tryPromise({
      try: () =>
        updateRows({ tx, dialect }, tableName, updates, { guards, encrypted: batch.encrypted }),
      catch: onFailure,
    })
    const refused = filledRefusal(guards, before, after)
    if (refused !== undefined) return yield* Effect.fail(refused)
    const rowById = new Map(after.map((row) => [String(row['id']), { ...row }] as const))
    return updates.flatMap((update): readonly CommittedRowChange[] => {
      const row = rowById.get(update.id)
      return row === undefined
        ? []
        : [
            {
              tableName,
              event: 'update',
              recordId: update.id,
              row,
              previous: storedById.get(update.id),
            },
          ]
    })
  })

/**
 * The table's business rules, judged on every row of the batch as this
 * transaction reads it (`rule-judgement.ts`) — after the references, before any
 * row is written. A refusal fails the whole batch. Without rules it still takes
 * each record's lock, as a single update does: no AI write-back commits between
 * the `previous` it reads next and its UPDATE (an automation would start twice).
 */
const judgedBatch = (
  on: TenantTransactionOn,
  tableName: string,
  updates: readonly BatchUpdate[],
  judge: InTransactionRuleJudge | undefined
): Effect.Effect<void, BusinessRuleViolationError | DatabaseError> => {
  const ids = updates.map((update) => update.id)
  return Effect.tryPromise({
    try: async () => {
      await (judge === undefined
        ? lockRecords(on, tableName, ids)
        : judgeInTransaction(on, tableName, ids, judge))
    },
    catch: (error: unknown) =>
      error instanceof BusinessRuleViolationError
        ? error
        : new DatabaseError(`Failed to lock or read the records of a batch in ${tableName}`, error),
  })
}

/** What a batch update is given beside its rows; `links` is each record's many-to-many changes. */
interface BatchUpdateWritten {
  readonly references?: readonly HeldReference[] | undefined
  readonly judge?: InTransactionRuleJudge | undefined
  /** Columns written only while empty: a batch finding one filled is refused whole. */
  readonly writeOnce?: readonly string[] | undefined
  /** The write-only columns stored encrypted (ADR-060), sealed by the SET builder. */
  readonly encrypted: EncryptedColumns
  /** Per record id, the reviewed AI fields whose proposal the batch accepts: each entry names its own. */
  readonly acceptedProposals?: Readonly<Record<string, readonly string[]>> | undefined
  readonly links?: Readonly<Record<string, BatchRecordLinks>> | undefined
}

/**
 * Updates multiple records in one transaction and one statement. Records the
 * caller may not update never reach here (the route drops them); an id that
 * matches no row is skipped.
 *
 * @param session - Better Auth session
 * @param tableName - Name of the table
 * @param updates - Array of records with id and fields to update (requires nested format)
 * @returns Effect resolving to array of updated records
 */
export const batchUpdateRecords =
  (db: PortableDb, dialect: TenantDialect) =>
  (
    session: Readonly<Session>,
    tableName: string,
    updates: readonly BatchUpdate[],
    written: BatchUpdateWritten
  ): Effect.Effect<
    readonly Record<string, unknown>[],
    DatabaseError | ValidationError | BusinessRuleViolationError
  > => {
    const { references, judge, writeOnce = [], encrypted, links } = written
    const wrap = wrapDatabaseErrorWithValidation(`Failed to batch update records in ${tableName}`)
    return Effect.gen(function* () {
      const merged = mergeUpdates(updates)
      const linked =
        merged.length === 0 && Object.keys(links ?? {}).length === 0
          ? NO_BATCH
          : yield* withOutboxTransaction(
              { client: db, dialect },
              session.userId,
              announcedOf,
              entriesBeforeCommit(
                yield* activityEntriesWriter(dialect),
                session,
                (batch) => batch.written,
                written.acceptedProposals
              )
            )(
              (tx) =>
                Effect.gen(function* () {
                  const on = { tx, dialect }
                  yield* confirmBatchReferences(on, tableName, references)
                  yield* judgedBatch(on, tableName, updates, judge)
                  const columns = { merged, writeOnce, encrypted }
                  const rows = yield* writeBatch(on, tableName, session, columns)
                  return yield* withBatchLinks(on, tableName, { updates, links }, rows)
                }),
              (error) => (error instanceof BusinessRuleViolationError ? error : wrap(error))
            )
      // Reported first, once committed: its tables move before anything else runs.
      yield* reportCommittedRows(linked.announced)
      return linked.answered
    })
  }
