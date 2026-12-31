/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The erasure's reach into who first started a retried run (GDPR Art. 17).
 *
 * In an app serving customer organisations, the retry of a run started from
 * none of them keeps the account that started the first one in its trigger data
 * (`replay-automation-run.ts`): its own row names whoever retried it, and what
 * it reads is judged on her. No foreign key reaches that account there, so the
 * erasure removes it itself. Everything else the trigger handed the run stays,
 * and the next retry, started by nobody it can judge, reads no record.
 */

import { sql, type SQL } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { jsonTextAtOn } from '@/infrastructure/database/sql/dialect-sql'
import type { TransactionOn } from './drizzle/layer'

/** The runs of no organisation whose trigger data names `userId` as who first started them. */
const firstStartedBy = ({ dialect }: TransactionOn, userId: string): SQL =>
  // Only a run of no organisation keeps one: one of an organisation is judged as it ran.
  sql`organization_id IS NULL
      AND ${jsonTextAtOn(dialect.kind, sql`${sql.identifier('trigger_data')}`, ['firstStartedBy'])} = ${userId}`

/** The ids of the runs {@link forgetFirstStarter} writes to, for the erasure to take first. */
export const runsFirstStartedBy = async (
  on: TransactionOn,
  userId: string
): Promise<readonly string[]> => {
  const { tx, dialect } = on
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${dialect.sql.systemTableRef('automation_runs')} WHERE ${firstStartedBy(on, userId)}`
  )
  return rows.map((row) => String(row['id']))
}

/** Remove `userId` as who first started the runs retried since; answers how many named her. */
export const forgetFirstStarter = async (on: TransactionOn, userId: string): Promise<number> => {
  const { tx, dialect } = on
  const data = sql.identifier('trigger_data')
  const without =
    dialect.kind === 'sqlite'
      ? sql`json_remove(${data}, '$.firstStartedBy')`
      : sql`${data} - 'firstStartedBy'`
  const forgotten = await executeRawOn(
    dialect.kind,
    tx,
    sql`UPDATE ${dialect.sql.systemTableRef('automation_runs')} SET ${data} = ${without}
         WHERE ${firstStartedBy(on, userId)}
         RETURNING id`
  )
  return forgotten.length
}
