/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An erasure is never refused by a frozen record (GDPR Art. 17).
 *
 * Before the erasure deletes or empties the records it reaches, it closes, in
 * its own transaction, every waiting approval request raised on one of them:
 * status `cancelled` with no deciding approver, and its run cancelled with the
 * erasure's message, as a run reading an erased record already is, its write
 * journal deleted (a cancelled run keeps its writes, so nothing undoes them). The lock
 * trigger then reads no waiting request on those records, and the deletions
 * that follow pass.
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { lockRuns } from './account-purge-run-locks'
import { nowEpochMsSqlLiteralOn } from './sql/dialect-ddl'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { ErasedRecords } from './account-purge-runs'
import type { TransactionOn } from './drizzle/layer'

/** The error a run waiting on a request an erasure closed ends with. */
const ERASED_RECORD_ERROR =
  'Cancelled: the record this run waited for approval on was erased with an account.'

/** A waiting request raised on a record, as the erasure reads it. */
interface RecordRequestRow {
  readonly id: string
  readonly runId: string | null
  readonly table: string
  readonly recordId: string
}

/**
 * The waiting requests raised on a record `records` holds. `records` is keyed
 * by the physical relation, a request by its app table: both are compared
 * through the relation's name.
 */
export const requestsOnErasedRecords = (
  rows: readonly RecordRequestRow[],
  records: ErasedRecords
): readonly RecordRequestRow[] =>
  rows.filter((row) => records.get(sanitizeTableName(row.table))?.has(row.recordId) === true)

/**
 * Cancel the runs `runIds` names that still wait on an approval, and delete
 * their write journals: a cancelled run keeps its writes, so what it kept to
 * undo them goes with the cancel, read before the cancel replaces the status
 * it is found by.
 */
const cancelWaitingRuns = async (
  { tx, dialect }: TransactionOn,
  runIds: readonly string[]
): Promise<void> => {
  const writes = dialect.sql.systemTableRef('automation_run_writes')
  const runs = dialect.sql.systemTableRef('automation_runs')
  await inTurn(chunksOf(runIds), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${writes} WHERE run_id IN (SELECT id FROM ${runs} WHERE id IN (${inList(chunk)}) AND status = ${'waiting-approval'})`
    )
  )
  await inTurn(chunksOf(runIds), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${runs} SET status = ${'cancelled'}, error = ${ERASED_RECORD_ERROR}, resume_at = NULL, resume_cursor = NULL WHERE id IN (${inList(chunk)}) AND status = ${'waiting-approval'}`
    )
  )
}

/**
 * Close every waiting request raised on a record the erasure reaches, and
 * cancel the runs waiting on them. Resolves how many requests it closed.
 */
export const closeRequestsOnErasedRecords = async (
  { tx, dialect }: TransactionOn,
  records: ErasedRecords
): Promise<number> => {
  const ids = [...new Set([...records.values()].flatMap((set) => [...set]))]
  if (ids.length === 0) return 0
  const requests = dialect.sql.systemTableRef('automation_approval_requests')
  // One statement per slice of ids: a single list past the engine's bound
  // parameters would refuse the erasure.
  const rows = (
    await inTurn(chunksOf(ids), (chunk) =>
      executeRawOn(
        dialect.kind,
        tx,
        sql`SELECT id, run_id, record_table, record_id FROM ${requests}
             WHERE status = ${'pending'} AND record_id IN (${inList(chunk)})`
      )
    )
  ).flat()
  const reached = requestsOnErasedRecords(
    rows.map((row) => ({
      id: String(row['id']),
      runId: row['run_id'] === null || row['run_id'] === undefined ? null : String(row['run_id']),
      table: String(row['record_table'] ?? ''),
      recordId: String(row['record_id'] ?? ''),
    })),
    records
  )
  if (reached.length === 0) return 0
  const runIds = reached.flatMap((row) => (row.runId === null ? [] : [row.runId]))
  await lockRuns({ tx, dialect }, runIds)
  await inTurn(chunksOf(reached.map((row) => row.id)), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      // sql-literal: keyword -- the dialect's own clock expression, no caller value
      sql`UPDATE ${requests} SET status = ${'cancelled'}, approved_by_id = NULL, next_reminder_at = NULL, responded_at = ${sql.raw(nowEpochMsSqlLiteralOn(dialect.kind))} WHERE id IN (${inList(chunk)})`
    )
  )
  await cancelWaitingRuns({ tx, dialect }, runIds)
  return reached.length
}
