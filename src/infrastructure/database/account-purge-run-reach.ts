/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every automation run an account erasure writes to, taken before its first
 * write, in the order every erasure takes them (`account-purge-run-locks.ts`):
 * the runs that read a record it reaches, those waiting for approval on one,
 * those the acts of the person as a signer started, those naming her that wait,
 * those retried from a run she started, and those whose row, or whose request's
 * row, names the account and loses it with the account's own.
 */

import { sql } from 'drizzle-orm'
import { SIGNER_REF, signerKey } from '@/domain/models/app/automations/run-named-people-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { asRunIndexNames } from './account-purge-run-index'
import { lockRuns } from './account-purge-run-locks'
import { runsNaming } from './account-purge-run-people'
import { runsFirstStartedBy } from './account-purge-run-starter'
import { runsReading, type ErasedRecords } from './account-purge-runs'
import { waitingRunsNaming } from './account-purge-waiting-runs'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { TransactionOn } from './drizzle/layer'

/** The runs of the requests the account asked for or decided, and of those waiting on `records`. */
const runsOfRequests = async (
  { tx, dialect }: TransactionOn,
  userId: string,
  records: ErasedRecords
): Promise<readonly string[]> => {
  const requests = dialect.sql.systemTableRef('automation_approval_requests')
  const recordIds = [...new Set([...records.values()].flatMap((ids) => [...ids]))]
  const rows = await inTurn(
    [
      sql`requested_by_id = ${userId} OR approved_by_id = ${userId}`,
      ...chunksOf(recordIds).map(
        (chunk) => sql`status = ${'pending'} AND record_id IN (${inList(chunk)})`
      ),
    ],
    (condition) =>
      executeRawOn(
        dialect.kind,
        tx,
        sql`SELECT COALESCE(run_id, agent_run_id) AS run FROM ${requests}
            WHERE COALESCE(run_id, agent_run_id) IS NOT NULL AND (${condition})`
      )
  )
  return rows.flat().map((row) => String(row['run']))
}

/** The runs the signatures and refusals of the account started. */
const runsOfHerSignatures = async (
  on: TransactionOn,
  userId: string
): Promise<readonly string[]> => {
  const signers = await executeRawOn(
    on.dialect.kind,
    on.tx,
    sql`SELECT request_id, signer_name FROM ${on.dialect.sql.systemTableRef('signature_signers')} WHERE user_id = ${userId}`
  )
  const keys = signers.map((row) =>
    signerKey(String(row['request_id']), String(row['signer_name']))
  )
  return runsNaming(on, SIGNER_REF, keys)
}

/** Take every run the erasure of `userId` writes to. `records` is keyed as the database names a table. */
export const lockRunsOfErasure = async (
  on: TransactionOn,
  userId: string,
  records: ErasedRecords
): Promise<void> => {
  const { tx, dialect } = on
  // Nothing to take where nothing can meet it: the reads below are spared.
  if (dialect.sql.singleWriter) return
  const stamped = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${dialect.sql.systemTableRef('automation_runs')}
        WHERE triggered_by_user_id = ${userId} OR acted_as = ${userId}`
  )
  await lockRuns(on, [
    ...stamped.map((row) => String(row['id'])),
    ...(await runsReading(on, await asRunIndexNames(on, records))),
    ...(await runsOfRequests(on, userId, records)),
    ...(await runsOfHerSignatures(on, userId)),
    ...(await runsFirstStartedBy(on, userId)),
    ...(await waitingRunsNaming(on, userId)).map((run) => run.id),
  ])
}
