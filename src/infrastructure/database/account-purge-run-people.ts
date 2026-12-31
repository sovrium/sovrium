/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs an erasure reaches by whom they name, rather than by a record they
 * read (`account-purge-runs.ts`). An active person can have started thousands,
 * so they are emptied right after the erasure's transaction, in short ones of
 * their own (`short-transactions.ts`); the run sweep empties what a stop or a
 * failure left, from the erasure the audit log records.
 *
 * - A run whose trigger names her account loses every value, whoever started
 *   it: she started it, wrote or is mentioned in the comment, is the person the
 *   account event is about or sent the invitation, or stands in a person field
 *   or a stamp of the record as it was or as it is. A run it handed a value to
 *   holds the same entry, so it goes with it. One that waits was closed in the
 *   erasure's own transaction (`account-purge-waiting-runs.ts`).
 * - A run her own signature or refusal started does too, by her place in the
 *   signing request.
 * - A run that only lists her among a thread's participants loses her address
 *   and nothing else (`automation-run-participant-removal.ts`).
 *
 * All three read the index the run wrote (`run-named-people-service.ts`), never
 * the text of the history. The runs an earlier release recorded without one are
 * indexed before the erasure, as far as a bound; the run sweep reaches the rest.
 */

import { sql, type SQL } from 'drizzle-orm'
import { isGuestPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  ACCOUNT_REF,
  PARTICIPANT_REF,
  participantKey,
  SIGNER_REF,
  type RunPeopleApp,
} from '@/domain/models/app/automations/run-named-people-service'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import { logError, logInfo, logWarning } from '@/infrastructure/logging/logger'
import { discardHeldRuns } from './account-purge-held-runs'
import { lockRuns } from './account-purge-run-locks'
import { ERASURE_ERRORS, scrubRuns } from './account-purge-run-scrub'
import { RUN_WAITS } from './account-purge-waiting-runs'
import { RUN_UNDER_WAY } from './automation-run-index-place'
import { takeParticipantOut } from './automation-run-participant-removal'
import { indexPeopleBeforeErasure } from './automation-run-people-index'
import { inShortTransactions } from './short-transactions'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { DatabaseService, Dialect, TransactionOn } from './drizzle/layer'

/** The runs whose index holds one of `keys` under `name`. */
export const runsNaming = async (
  { tx, dialect }: { readonly tx: Readonly<RawSqlRunner>; readonly dialect: Dialect },
  name: string,
  keys: readonly string[]
): Promise<readonly string[]> => {
  const rows = await inTurn(chunksOf(keys), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT DISTINCT run_id FROM ${dialect.sql.systemTableRef('automation_run_refs')}
          WHERE table_name = ${name} AND record_id IN (${inList(chunk)})`
    )
  )
  return [...new Set(rows.flat().map((row) => String(row['run_id'])))]
}

/** Whether the approval request `q` still quotes what its run was about. */
const requestHoldsValues = sql`(q.message IS NOT NULL OR q.action_payload IS NOT NULL
  OR q.execution IS NOT NULL OR q.approvers IS NOT NULL)`

/**
 * Whether the run `r` still holds a value, or still waits. One an erasure
 * already emptied does neither: it keeps the reason it was cancelled for. A call
 * one of its agents still holds for approval counts as a wait.
 */
const holdsValues = (dialect: Dialect): Readonly<SQL> =>
  sql`(r.trigger_data IS NOT NULL OR r.resume_cursor IS NOT NULL OR r.files_ledger IS NOT NULL
    OR r.handed_values IS NOT NULL
    OR (r.error IS NOT NULL AND r.error NOT IN (${inList(ERASURE_ERRORS)}))
    OR r.status IN (${inList(RUN_WAITS)})
    OR EXISTS (SELECT 1 FROM ${dialect.sql.systemTableRef('automation_run_steps')} AS s
      WHERE s.run_id = r.id AND (s.input IS NOT NULL OR s.output IS NOT NULL OR s.error IS NOT NULL
        OR s.client_error IS NOT NULL OR s.logs IS NOT NULL OR s.reads IS NOT NULL OR s.nested IS NOT NULL))
    OR EXISTS (SELECT 1 FROM ${dialect.sql.systemTableRef('automation_approval_requests')} AS q
      WHERE q.run_id = r.id AND ${requestHoldsValues})
    OR EXISTS (SELECT 1 FROM ${dialect.sql.systemTableRef('automation_approval_requests')} AS q
      WHERE q.agent_run_id = r.id AND (q.status = ${'pending'} OR ${requestHoldsValues})))`

/** How many runs one page of {@link settledRunsNaming} answers. */
const RUNS_PAGE = 5000

/** What {@link settledRunsNaming} looks for. */
interface NamingSearch {
  /** The index entry's name, and what is asked of the key it holds. */
  readonly name: string
  readonly key: (held: SQL) => SQL
  /** Only the runs that hold a value or wait. */
  readonly holding?: true
  /** Only the runs created before this audit entry. */
  readonly before?: string
}

/**
 * The next page of runs, after the id `after`, that are not under way and whose
 * index holds such a key.
 */
export const settledRunsNaming = async (
  { client, dialect }: DatabaseService,
  { name, key, holding, before }: NamingSearch,
  after: string
): Promise<readonly string[]> => {
  const conditions = [
    ...(holding === true ? [holdsValues(dialect)] : []),
    ...(before === undefined
      ? []
      : [
          sql`r.created_at < (SELECT a.created_at FROM ${dialect.sql.systemTableRef('audit_log')} AS a WHERE a.id = ${before})`,
        ]),
  ].map((condition) => sql` AND ${condition}`)
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT DISTINCT r.id FROM ${dialect.sql.systemTableRef('automation_run_refs')} AS n
        JOIN ${dialect.sql.systemTableRef('automation_runs')} AS r ON r.id = n.run_id
        WHERE n.table_name = ${name} AND ${key(sql`n.record_id`)}
          AND r.status NOT IN (${inList(RUN_UNDER_WAY)}) AND r.id > ${after}${sql.join(conditions)}
        ORDER BY r.id LIMIT ${RUNS_PAGE}`
  )
  return rows.map((row) => String(row['id']))
}

/** The runs among `runIds` that still hold a value, or still wait, each with whether it is held. */
const runsHoldingValues = async (
  { tx, dialect }: TransactionOn,
  runIds: readonly string[]
): Promise<readonly { readonly id: string; readonly held: boolean }[]> => {
  const rows = await inTurn(chunksOf(runIds), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT r.id, r.status FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
          WHERE r.id IN (${inList(chunk)}) AND ${holdsValues(dialect)}`
    )
  )
  return rows.flat().map((row) => ({ id: String(row['id']), held: row['status'] === 'held' }))
}

/**
 * Empty the runs among `runIds` that still hold a value: a held one is
 * discarded, any other is scrubbed. Answers how many were.
 */
export const emptyRuns = async (on: TransactionOn, runIds: readonly string[]): Promise<number> => {
  await lockRuns(on, runIds)
  const holding = await runsHoldingValues(on, runIds)
  const idsOf = (held: boolean) => holding.filter((run) => run.held === held).map((run) => run.id)
  return (await discardHeldRuns(on, idsOf(true))) + (await scrubRuns(on, idsOf(false)))
}

/**
 * Empty every run whose trigger names the erased account `userId`, then take
 * her `address` out of the runs that only list her in a thread, once her
 * erasure is committed. Never rejects: a failure is logged with how many runs
 * it left, and the run sweep empties them.
 */
export const emptyRunsOfErased = async (
  database: DatabaseService,
  userId: string,
  address: string | undefined
): Promise<void> => {
  const { client, dialect } = database
  const listed = address !== undefined && address !== '' && !isGuestPlaceholderAddress(address)
  let left = 0
  try {
    const naming = await runsNaming({ tx: client, dialect }, ACCOUNT_REF, [userId])
    const listing = listed
      ? await runsNaming({ tx: client, dialect }, PARTICIPANT_REF, [participantKey(address)])
      : []
    left = naming.length + listing.length
    await inShortTransactions(database, naming, async (on, slice) => {
      await emptyRuns(on, slice)
      left -= slice.length
    })
    if (!listed) return
    await inShortTransactions(database, listing, async (on, slice) => {
      await takeParticipantOut(on, slice, address)
      left -= slice.length
    })
  } catch (error) {
    logError(
      `[account-purge] ${String(left)} automation run(s) naming an erased person were left as they are; the run sweep empties them`,
      error
    )
  }
}

/** Empty every run the act of one of `signers` started (`signerKey`). */
export const emptyRunsOfSigners = async (
  on: TransactionOn,
  signers: readonly string[]
): Promise<number> => emptyRuns(on, await runsNaming(on, SIGNER_REF, signers))

/**
 * Index the runs that never were, before an erasure looks for the person in
 * the index. Never rejects: a failure is logged, the erasure goes on, and the
 * run sweep reaches later what this one missed. What it leaves is logged too,
 * by its number.
 */
export const indexRunsBeforeErasure = async (
  database: DatabaseService,
  app: RunPeopleApp | undefined
): Promise<void> => {
  if (app === undefined) return
  try {
    const unread = await indexPeopleBeforeErasure(database, app)
    if (unread === 0) return
    logInfo(
      `[account-purge] ${String(unread)} automation run(s) were not all looked through for the person being erased; the run sweep empties those that name her`
    )
  } catch (error) {
    logWarning(
      '[account-purge] the automation runs of an earlier release could not all be indexed before the erasure; the run sweep empties those that name the person',
      { 'error.class': error instanceof Error ? error.name : typeof error }
    )
  }
}
