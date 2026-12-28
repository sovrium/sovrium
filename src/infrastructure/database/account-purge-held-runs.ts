/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Erasure of the runs flood protection held for an erased person (GDPR Art. 17).
 *
 * A held run has run nothing and keeps its whole trigger data until released:
 * the record she wrote, the form she answered. It belongs to the account whose
 * action started it, recorded when it was held, and to the record its trigger
 * names (`flood-admission.ts`). Erasing her discards, in the erasure's
 * transaction, every held run she started and every held run whose trigger
 * record the erasure reaches: `cancelled`, its trigger data cleared, and the
 * pending approval request a burst raised on it cancelled, its message and its
 * approvers cleared. Releasing it later would run on nothing.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { asRunIndexNames } from './account-purge-run-index'
import { ERASED_HELD_RUN_ERROR } from './account-purge-run-scrub'
import { nowEpochMsSqlLiteralOn } from './sql/dialect-ddl'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { ErasedRecords } from './account-purge-runs'
import type { TransactionOn } from './drizzle/layer'

/**
 * The held runs whose trigger record the erasure reaches, table by table and
 * slice by slice of ids, one read at a time. `records` is keyed as the run
 * index names a table (`asRunIndexNames`).
 */
const heldRunsReading = async (
  { tx, dialect }: TransactionOn,
  records: ErasedRecords
): Promise<readonly string[]> => {
  const runs = dialect.sql.systemTableRef('automation_runs')
  const refs = dialect.sql.systemTableRef('automation_run_refs')
  const reads = [...records]
    .filter(([, ids]) => ids.size > 0)
    .flatMap(([table, ids]) => chunksOf([...ids, '*']).map((chunk) => ({ table, chunk })))
  const rows = await inTurn(reads, ({ table, chunk }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT DISTINCT r.id FROM ${runs} r JOIN ${refs} f ON f.run_id = r.id
           WHERE r.status = ${'held'} AND f.table_name = ${table} AND f.record_id IN (${inList(chunk)})`
    )
  )
  return rows.flat().map((row) => String(row['id']))
}

/** Discard the held runs `ids`: their values go, and the request a burst raised on one closes. */
export const discardHeldRuns = async (
  { tx, dialect }: TransactionOn,
  ids: readonly string[]
): Promise<number> => {
  const runs = dialect.sql.systemTableRef('automation_runs')
  if (ids.length === 0) return 0
  await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      // sql-literal: keyword -- the dialect's own clock expression, no caller value
      sql`UPDATE ${runs} SET status = ${'cancelled'}, error = ${ERASED_HELD_RUN_ERROR}, trigger_data = NULL, handed_values = NULL, write_mark = NULL, completed_at = ${sql.raw(nowEpochMsSqlLiteralOn(dialect.kind))} WHERE status = ${'held'} AND id IN (${inList(chunk)})`
    )
  )
  // A burst's approval request, raised on its first held run, has nothing left
  // to release, as when an operator discards the run.
  const requests = dialect.sql.systemTableRef('automation_approval_requests')
  await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${requests} SET status = CASE WHEN status = ${'pending'} THEN ${'cancelled'} ELSE status END, next_reminder_at = NULL, message = NULL, action_payload = NULL, execution = NULL, approvers = NULL WHERE run_id IN (${inList(chunk)})`
    )
  )
  return ids.length
}

/** Discard every held run `userId` started or whose trigger record `records` holds. */
export const discardHeldRunsOfErased = async (
  { tx, dialect }: TransactionOn,
  userId: string,
  records: ErasedRecords
): Promise<number> => {
  const runs = dialect.sql.systemTableRef('automation_runs')
  const started = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${runs} WHERE status = ${'held'} AND triggered_by_user_id = ${userId}`
  )
  const ids = [
    ...new Set([
      ...started.map((row) => String(row['id'])),
      ...(await heldRunsReading({ tx, dialect }, await asRunIndexNames({ tx, dialect }, records))),
    ]),
  ]
  return discardHeldRuns({ tx, dialect }, ids)
}
