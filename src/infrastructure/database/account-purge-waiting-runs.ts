/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs naming an erased person that still wait: held by flood protection,
 * on a delay, on an approval, or on the answer to a call one of their agents
 * holds.
 *
 * They close in the erasure's own transaction, so none goes on once she is
 * erased, whatever stops the server afterwards. Their values, and every other
 * run naming her, are emptied right after it (`account-purge-run-people.ts`):
 * the history can be long, while the runs that wait are few. Both reads start
 * from those that wait, never from the runs that name her.
 */

import { sql, type SQL } from 'drizzle-orm'
import { ACCOUNT_REF, INDEXED_REF } from '@/domain/models/app/automations/run-named-people-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { discardHeldRuns } from './account-purge-held-runs'
import { closeWaits } from './account-purge-run-scrub'
import { inList } from './sql/statement-slices'
import type { DatabaseService, Dialect, TransactionOn } from './drizzle/layer'

/** The statuses of a run that goes on once something happens: a release, a date, an answer. */
export const RUN_WAITS = ['held', 'waiting-delay', 'waiting-approval'] as const

/** Whether the index of the run `run` names the account `userId`. */
const names = (dialect: Dialect, run: Readonly<SQL>, userId: string): Readonly<SQL> =>
  sql`EXISTS (SELECT 1 FROM ${dialect.sql.systemTableRef('automation_run_refs')} AS n
    WHERE n.run_id = ${run} AND n.table_name = ${ACCOUNT_REF} AND n.record_id = ${userId})`

/** The runs naming `userId` that wait, or whose agent does, each with whether it is held. */
export const waitingRunsNaming = async (
  { tx, dialect }: TransactionOn,
  userId: string
): Promise<readonly { readonly id: string; readonly held: boolean }[]> => {
  const waiting = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT r.id, r.status FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
        WHERE r.status IN (${inList(RUN_WAITS)}) AND ${names(dialect, sql`r.id`, userId)}`
  )
  const asking = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT q.agent_run_id AS id FROM ${dialect.sql.systemTableRef('automation_approval_requests')} AS q
        WHERE q.status = ${'pending'} AND q.agent_run_id IS NOT NULL AND ${names(dialect, sql`q.agent_run_id`, userId)}`
  )
  const runs = waiting.map((row) => ({ id: String(row['id']), held: row['status'] === 'held' }))
  const known = new Set(runs.map((run) => run.id))
  return [
    ...runs,
    ...asking
      .map((row) => ({ id: String(row['id']), held: false }))
      .filter((run) => !known.has(run.id)),
  ]
}

/**
 * Close every wait of the runs naming `userId`, inside her erasure's
 * transaction: a held run is discarded, any other cancelled, and what it or its
 * agent asked approval for is rejected.
 */
export const closeRunsWaitingOn = async (on: TransactionOn, userId: string): Promise<void> => {
  const runs = await waitingRunsNaming(on, userId)
  const idsOf = (held: boolean) => runs.filter((run) => run.held === held).map((run) => run.id)
  await discardHeldRuns(on, idsOf(true))
  await closeWaits(on, idsOf(false))
}

/** The runs that wait and were never indexed (an earlier release recorded them). */
export const waitingRunsUnindexed = async ({
  client,
  dialect,
}: DatabaseService): Promise<readonly string[]> =>
  (
    await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT r.id FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
          WHERE r.status IN (${inList(RUN_WAITS)}) AND NOT EXISTS (
            SELECT 1 FROM ${dialect.sql.systemTableRef('automation_run_refs')} AS m
            WHERE m.run_id = r.id AND m.table_name = ${INDEXED_REF})
          ORDER BY r.created_at, r.id`
    )
  ).map((row) => String(row['id']))
