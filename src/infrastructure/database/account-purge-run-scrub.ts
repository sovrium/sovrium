/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The statements that empty a set of automation runs, whoever found them: an
 * erasure by the records a run read (`account-purge-runs.ts`) or by whom it
 * names (`account-purge-run-people.ts`).
 */

import { sql, type SQL } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { lockRuns } from './account-purge-run-locks'
import { nowEpochMsSqlLiteralOn } from './sql/dialect-ddl'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { Dialect, TransactionOn } from './drizzle/layer'

/** Run `statement` over `runIds`, a chunk at a time. */
const forRuns = (
  { tx, dialect }: TransactionOn,
  runIds: readonly string[],
  statement: (ids: Readonly<SQL>) => Readonly<SQL>
): Promise<unknown> =>
  inTurn(chunksOf(runIds), (chunk) => executeRawOn(dialect.kind, tx, statement(inList(chunk))))

/** Why a run parked on a long wait was cancelled by an erasure: it names nobody. */
export const ERASED_WAIT_ERROR =
  'Cancelled: the values this run waited with were erased with an account.'

/** Why a held run was discarded by an erasure: it names nobody either. */
export const ERASED_HELD_RUN_ERROR = 'Discarded: the person whose action started it was erased.'

/** The errors an erasure itself writes: they name nobody, so they are not a value to erase. */
export const ERASURE_ERRORS = [ERASED_WAIT_ERROR, ERASED_HELD_RUN_ERROR]

type RunStatement = (ids: Readonly<SQL>) => Readonly<SQL>

/**
 * The two statements that close a set of runs still waiting, given its `IN (…)`
 * list, on a long wait or on an approval, so the step after the wait never acts
 * for an erased person. A request such a run waited on no longer awaits an
 * answer: it is closed `rejected`, as a cancelled run's request is, so an
 * answer in the app or from the email is answered `409` and resumes nothing.
 * So is a call an agent of the run holds for approval, whatever the run's status:
 * the agent's request can outlive the run that raised it.
 * The run's cancel stays LAST: the request's statement finds its run by the
 * `waiting-approval` status the cancel replaces.
 */
const closeStatementsOn = (dialect: Dialect): readonly RunStatement[] => [
  (ids) =>
    // sql-literal: keyword -- the dialect's own clock expression, no caller value
    sql`UPDATE ${dialect.sql.systemTableRef('automation_approval_requests')} SET status = ${'rejected'}, next_reminder_at = NULL, responded_at = ${sql.raw(nowEpochMsSqlLiteralOn(dialect.kind))} WHERE status = ${'pending'} AND (agent_run_id IN (${ids}) OR run_id IN (SELECT id FROM ${dialect.sql.systemTableRef('automation_runs')} WHERE id IN (${ids}) AND status = ${'waiting-approval'}))`,
  (ids) =>
    sql`UPDATE ${dialect.sql.systemTableRef('automation_runs')} SET status = ${'cancelled'}, error = ${ERASED_WAIT_ERROR}, resume_at = NULL, resume_cursor = NULL WHERE id IN (${ids}) AND status IN (${'waiting-delay'}, ${'waiting-approval'})`,
]

/**
 * The seven statements that scrub a set of runs, given its `IN (…)` list. The
 * first empties every run's resume cursor (a loop item's value lives there,
 * and a resumed run that crashed keeps its cursor after it ended) and its error,
 * but for the one an erasure wrote as it closed the run. The last two close
 * those still waiting ({@link closeStatementsOn}): they hold no values to resume
 * with anyway.
 */
const scrubStatementsOn = (dialect: Dialect): readonly RunStatement[] => [
  (ids) =>
    // sql-literal: keyword -- the dialect's own clock expression, no caller value
    sql`UPDATE ${dialect.sql.systemTableRef('automation_runs')} SET trigger_data = NULL, error = CASE WHEN error IN (${inList(ERASURE_ERRORS)}) THEN error END, resume_cursor = NULL, files_ledger = NULL, handed_values = NULL, write_mark = NULL, values_erased_at = COALESCE(values_erased_at, ${sql.raw(nowEpochMsSqlLiteralOn(dialect.kind))}) WHERE id IN (${ids})`,
  (ids) =>
    sql`UPDATE ${dialect.sql.systemTableRef('automation_run_steps')} SET input = NULL, output = NULL, error = NULL, client_error = NULL, logs = NULL, reads = NULL, nested = NULL WHERE run_id IN (${ids})`,
  (ids) =>
    sql`UPDATE ${dialect.sql.systemTableRef('automation_approval_requests')} SET message = NULL, action_payload = NULL, execution = NULL, approvers = NULL WHERE run_id IN (${ids}) OR agent_run_id IN (${ids})`,
  (ids) =>
    sql`DELETE FROM ${dialect.sql.systemTableRef('_admin_search_index')} WHERE type = 'run' AND entity_id IN (${ids})`,
  (ids) =>
    // The record values a run kept to undo its writes: they go with the erased account.
    sql`DELETE FROM ${dialect.sql.systemTableRef('automation_run_writes')} WHERE run_id IN (${ids})`,
  ...closeStatementsOn(dialect),
]

/** Close those of the runs `runIds` that wait, and what they or their agents asked: no value goes. */
export const closeWaits = async (on: TransactionOn, runIds: readonly string[]): Promise<void> => {
  await inTurn(closeStatementsOn(on.dialect), (statement) => forRuns(on, runIds, statement))
}

/**
 * Empty every value the runs `runIds` captured or produced, keep their steps,
 * statuses and timings, mark them erased and drop them from the operator
 * search. Returns how many runs were scrubbed.
 */
export const scrubRuns = async (
  { tx, dialect }: TransactionOn,
  runIds: readonly string[]
): Promise<number> => {
  if (runIds.length === 0) return 0
  await lockRuns({ tx, dialect }, runIds)
  await inTurn(scrubStatementsOn(dialect), (statement) =>
    forRuns({ tx, dialect }, runIds, statement)
  )
  return runIds.length
}
