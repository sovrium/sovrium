/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI-field status writes that must share a transaction with a record
 * write: the `pending` mark a source change leaves, and the `refined` status a
 * refinement's write-back commits with its value. Raw SQL on the caller's
 * transaction handle, every value bound, on both engines.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect, Ref } from 'effect'
import { AiComputeMarkTurns } from '@/application/ports/contracts/ai-compute-marks'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import type { AiComputeMark } from '@/application/ports/contracts/ai-compute-marks'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

const statusTable = (dialect: Dialect): SQL => dialect.sql.systemTableRef('ai_compute_status')

/** Now, as the status table stores it: epoch milliseconds on SQLite, an instant on PostgreSQL. */
const now = (dialect: Dialect): number | string =>
  dialect.kind === 'sqlite' ? Date.now() : new Date().toISOString()

/**
 * The statement of one mark. `cleared` deletes the status; `refined` (an
 * accepted proposal) turns the field `refined` only while the proposal it
 * names still waits, and `skipped` otherwise, answering the status it left;
 * any other mark upserts its status. Every mark ends a waiting proposal.
 */
const markStatement = (dialect: Dialect, mark: AiComputeMark): SQL => {
  const key = sql`${mark.appId}, ${mark.tableName}, ${mark.recordId}, ${mark.fieldName}`
  if (mark.status === 'cleared') {
    return sql`DELETE FROM ${statusTable(dialect)}
              WHERE app_id = ${mark.appId} AND table_name = ${mark.tableName}
                AND record_id = ${mark.recordId} AND field_name = ${mark.fieldName}`
  }
  const insert = sql`INSERT INTO ${statusTable(dialect)}
            (app_id, table_name, record_id, field_name, status, attempt, error, proposal, updated_at)`
  if (mark.status === 'refined') {
    return sql`INSERT INTO ${statusTable(dialect)} AS held
            (app_id, table_name, record_id, field_name, status, attempt, error, proposal, updated_at)
          VALUES (${key}, 'skipped', 0, NULL, NULL, ${now(dialect)})
          ON CONFLICT (app_id, table_name, record_id, field_name)
          DO UPDATE SET status = CASE
              WHEN held.status = 'proposed' AND held.proposal = ${mark.heldProposal ?? null}
              THEN 'refined' ELSE 'skipped' END,
            error = NULL, proposal = NULL, updated_at = excluded.updated_at
          RETURNING status`
  }
  return sql`${insert}
          VALUES (${key}, ${mark.status}, 0, NULL, NULL, ${now(dialect)})
          ON CONFLICT (app_id, table_name, record_id, field_name)
          DO UPDATE SET status = excluded.status, error = NULL, proposal = NULL,
                        updated_at = excluded.updated_at`
}

/**
 * Write each mark on the write's own transaction `tx`, one statement at a
 * time (a transaction handle runs its statements in order). Resolves to the
 * `refined` marks that turned: the accepted proposals still waiting at commit.
 */
export const recordAiComputeMarks = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  marks: readonly AiComputeMark[]
): Promise<readonly AiComputeMark[]> =>
  marks.reduce<Promise<readonly AiComputeMark[]>>(async (previous, mark) => {
    const turned = await previous
    const rows = await executeRawOn(dialect.kind, tx, markStatement(dialect, mark))
    return mark.status === 'refined' && rows[0]?.['status'] === 'refined'
      ? [...turned, mark]
      : turned
  }, Promise.resolve([]))

/** Record `refined` for one field, at `attempt`, on the transaction that wrote its value. */
export const recordRefinedStatus = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  key: Omit<AiComputeMark, 'status'>,
  attempt: number
): Promise<void> => {
  await executeRawOn(
    dialect.kind,
    tx,
    sql`INSERT INTO ${statusTable(dialect)}
          (app_id, table_name, record_id, field_name, status, attempt, error, updated_at)
        VALUES (${key.appId}, ${key.tableName}, ${key.recordId}, ${key.fieldName},
                'refined', ${attempt}, NULL, ${now(dialect)})
        ON CONFLICT (app_id, table_name, record_id, field_name)
        DO UPDATE SET status = 'refined', attempt = excluded.attempt, error = NULL,
                      proposal = NULL, updated_at = excluded.updated_at`
  )
}

/**
 * Delete the statuses of records removed for good (a permanent delete, a purge,
 * a retention sweep), on the transaction that removed them: a status lasts as
 * long as its record. A soft delete keeps them, so a restore reads as before.
 * Keyed by the configured table name, as every status is. The ids go in
 * slices of {@link FORGET_SLICE}: an erasure removes every record a person
 * wrote, and one statement binding them all would pass the driver's parameter
 * limit and fail the erasure.
 *
 * `appId` leads the status table's only index, so every delete binds it and
 * reads the index instead of the whole table.
 */
export const forgetAiComputeStatuses = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  scope: { readonly appId: string; readonly tableName: string },
  recordIds: readonly unknown[]
): Promise<void> => {
  const slices = Array.from({ length: Math.ceil(recordIds.length / FORGET_SLICE) }, (_, i) =>
    recordIds.slice(i * FORGET_SLICE, (i + 1) * FORGET_SLICE)
  )
  await slices.reduce<Promise<void>>(async (previous, slice) => {
    await previous
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${statusTable(dialect)}
          WHERE app_id = ${scope.appId} AND table_name = ${scope.tableName}
            AND record_id IN (${sql.join(
              slice.map((id) => sql`${String(id)}`),
              sql`, `
            )})`
    )
  }, Promise.resolve())
}

/**
 * Delete the statuses of every record of a table, on the transaction that
 * removed every row of it (`sovrium seed --mode replace`): the records are gone
 * for good, so their statuses are not left to the next start's sweep.
 */
export const forgetTableAiComputeStatuses = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  scope: { readonly appId: string; readonly tableName: string }
): Promise<void> => {
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${statusTable(dialect)}
        WHERE app_id = ${scope.appId} AND table_name = ${scope.tableName}`
  )
}

/** How many record ids one status delete binds, well under both drivers' parameter limits. */
export const FORGET_SLICE = 500

/**
 * Of the reviewed fields a write meant to accept on one record, those whose
 * proposal actually turned `refined` at commit: what its activity entry names
 * as `acceptedProposals`. With no mark scope reporting, none.
 */
export const turnedAcceptances = (
  recordId: string,
  candidates: readonly string[] | undefined
): Effect.Effect<readonly string[]> =>
  candidates === undefined || candidates.length === 0
    ? Effect.succeed([])
    : Effect.flatMap(AiComputeMarkTurns, (turns) =>
        turns === undefined
          ? Effect.succeed([])
          : Effect.map(Ref.get(turns), (turned) =>
              candidates.filter((field) =>
                turned.some((mark) => mark.recordId === recordId && mark.fieldName === field)
              )
            )
      )
