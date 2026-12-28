/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { withoutUnchangedEncrypted } from '@/infrastructure/crypto/field-encrypt'
import { givenEntries } from '../mutation-helpers/column-value-encoding'
import { buildInsertClauses, insertAndResolveRow } from '../mutation-helpers/create-record-helpers'
import { wrapWriteStatementError } from '../statement/error-handling'
import type { TenantTransactionOn } from '../statement/tenant-relation'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'

type Row = Record<string, unknown>

/** The rows a batch inserted — or restored, which reads as an insert — as committed changes. */
export const insertedRowChanges =
  (tableName: string) =>
  (rows: readonly Row[]): readonly CommittedRowChange[] =>
    rows.map((row) => ({ tableName, event: 'insert', recordId: String(row['id']), row }))

/** The rows a batch deleted, as they stood, as committed changes. */
export const deletedRowChanges =
  (tableName: string) =>
  (rows: readonly Row[]): readonly CommittedRowChange[] =>
    rows.map((previous) => ({
      tableName,
      event: 'delete',
      recordId: String(previous['id']),
      previous,
    }))

/**
 * Width of every per-record fan-out inside a batch transaction.
 *
 * Why a ceiling at all — these fan-outs are **input-size bounded**: the width
 * is `recordsData.length` / `recordIds.length`, i.e. a number the CALLER
 * chooses. That is the dangerous class. A raw `Promise.all` over them makes the
 * width unrepresentable (there is no argument to set), so a 500-record batch
 * silently became a 500-wide fan-out.
 *
 * Why 2 and not larger — every statement in these fan-outs runs on the
 * transaction handle (`tx`), which is ONE reserved connection on both dialects
 * (`bun:sql` reserves a pooled connection for `db.transaction`; `bun:sqlite` is
 * a single embedded handle). The driver therefore serialises them regardless,
 * so width beyond a small pipelining window buys no parallelism — only an
 * unbounded queue of in-flight statements held against that one connection for
 * the whole transaction. Two keeps the round-trip pipelining that actually
 * helps and matches the DB-bound precedent in
 * `infrastructure/database/views/view-generators.ts` and
 * `infrastructure/database/repositories/tables/tables-overview-repository-live.ts`.
 *
 * Note this is a DIFFERENT risk from shared-pool exhaustion:
 * because the work rides the transaction's own connection, it cannot starve the
 * shared pool. The bound here is about queue depth and connection hold time.
 *
 * `Effect.all` preserves array order exactly as `Promise.all` does, which the
 * callers rely on — `batch-delete` / `batch-restore` report the FIRST failing
 * `recordId` by array position, not by completion order.
 *
 * @public
 */
export const BATCH_FANOUT_CONCURRENCY = 2

/**
 * How a batch INSERT encodes its values: the array-column types of the table,
 * and the write-only columns it seals into envelopes, both required.
 */
export interface InsertEncoding {
  readonly arrayColumnTypes: Readonly<Record<string, string>>
  readonly encrypted: EncryptedColumns
}

/** The clause pair the shared builder produces, named once for reuse below. */
type InsertClauses = ReturnType<typeof buildInsertClauses>

/**
 * Run the batch INSERT and return the row it wrote, or `undefined` when the
 * statement produced none.
 *
 * The single place the batch INSERT is performed. Upsert's create branch calls
 * it through {@link createSingleRecord}; a batch create inserts many rows per
 * statement instead (`batch-insert.ts`), through the same clause builder.
 *
 * It delegates to `insertAndResolveRow`, the same helper the single-record
 * create path uses, which is what makes the returned row USABLE on a
 * view-backed table. A table carrying a rollup / lookup / count is materialised
 * as a VIEW with an `INSTEAD OF INSERT` trigger, and `RETURNING *` on that view
 * yields the trigger's `NEW` row — whose primary key never materialises. This
 * helper previously ran the raw statement itself, so a batch create with
 * `returnRecords: true` handed back `id: null`, serialised on the wire as the
 * string `"null"`. The batch answered 201 and the rows were written correctly,
 * so nothing looked wrong until an importer used those ids to link the new rows
 * to something and either wrote the text "null" into a foreign key or failed on
 * its next request. Upsert's create branch reaches this same helper and was
 * handing back the same unusable id.
 */
async function executeInsertReturning(
  on: TenantTransactionOn,
  tableName: string,
  clauses: InsertClauses
): Promise<Readonly<Record<string, unknown>> | undefined> {
  const row = await insertAndResolveRow(on, tableName, clauses)
  // `insertAndResolveRow` normalises "no row returned" to `{}`; batch callers
  // treat that case as "nothing was created", so map it back to `undefined`.
  // A successful INSERT always returns every column, so an empty object can
  // only mean the statement produced no row.
  return Object.keys(row).length === 0 ? undefined : row
}

/**
 * Handle a failed batch INSERT.
 *
 * Delegates to the shared write-statement handler, so batch create, batch
 * update and upsert's create branch (which reaches this via
 * {@link createSingleRecord}) all answer a rejected write identically. They
 * previously carried two independent copies of the same wrap, and both echoed
 * the driver's own text to the client — see {@link wrapWriteStatementError} for
 * what that disclosed and why its guards never fired.
 */
const handleInsertError = wrapWriteStatementError('Failed to insert a batch record')

/**
 * Helper to create a single record within a transaction
 */
export async function createSingleRecord(
  on: TenantTransactionOn,
  tableName: string,
  fields: Readonly<Record<string, unknown>>,
  { arrayColumnTypes, encrypted }: InsertEncoding
): Promise<Readonly<Record<string, unknown>> | undefined> {
  const clauses = buildInsertClauses(
    { dialect: on.dialect, tableName },
    fields,
    arrayColumnTypes,
    encrypted
  )

  try {
    return await executeInsertReturning(on, tableName, clauses)
  } catch (error) {
    throw handleInsertError(error)
  }
}

/**
 * What each update writes: its given values (a key whose value is `undefined`
 * is not given, as in every other write path) and the authorship stamps, less
 * the encrypted values it rewrites unchanged, left as stored ([internal ref] D6).
 */
export const writtenUpdates = (
  merged: readonly { readonly id: string; readonly fields: Readonly<Record<string, unknown>> }[],
  context: {
    readonly storedById: ReadonlyMap<string, Readonly<Record<string, unknown>>>
    readonly authorship: Readonly<Record<string, unknown>>
    readonly encrypted: EncryptedColumns
  }
): readonly { readonly id: string; readonly fields: Readonly<Record<string, unknown>> }[] =>
  merged.map((update) => ({
    id: update.id,
    fields: Object.fromEntries(
      givenEntries({
        ...withoutUnchangedEncrypted(
          update.fields,
          context.storedById.get(update.id),
          context.encrypted
        ),
        ...context.authorship,
      })
    ),
  }))
