/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A seed run emptying a table (`sovrium seed --mode replace`) is the
 * operator emptying it: a record frozen by an approval does not refuse it.
 * Before the rows go, every waiting request raised on a record of the table is
 * closed as `cancelled` and the runs waiting on them are cancelled, so the
 * lock trigger reads no waiting request and no run waits on a record that is
 * no longer there. The waiting requests raised on the whole table are
 * cancelled with them, their runs too: the operator emptying a frozen table
 * ends its freeze.
 *
 * A seed run in any other mode writes into a frozen table like any write, and
 * is refused by its lock; {@link tablesFrozenAmong} lets it see that before it
 * writes anything, rather than at the frozen table's first row.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** The error a run ends with when the table its request was raised on is emptied. */
const EMPTIED_TABLE_ERROR = 'Cancelled: the record this run waited for approval on was removed.'

/**
 * Close the waiting requests raised on the records of `tableName` or on the
 * whole of it, and cancel their runs.
 */
export const cancelRequestsOnTable = async (
  { client, dialect }: DatabaseService,
  tableName: string
): Promise<void> => {
  const requests = dialect.sql.systemTableRef('automation_approval_requests')
  const requestTables = dialect.sql.systemTableRef('automation_approval_tables')
  const runs = dialect.sql.systemTableRef('automation_runs')
  const onTable = sql`(record_table = ${tableName} OR id IN (SELECT request_id FROM ${requestTables} WHERE table_name = ${tableName}))`
  await executeRawOn(
    dialect.kind,
    client,
    sql`UPDATE ${runs} SET status = ${'cancelled'}, error = ${EMPTIED_TABLE_ERROR}, resume_at = NULL, resume_cursor = NULL
         WHERE status = ${'waiting-approval'} AND id IN (SELECT run_id FROM ${requests} WHERE ${onTable} AND status = ${'pending'})`
  )
  await executeRawOn(
    dialect.kind,
    client,
    sql`UPDATE ${requests} SET status = ${'cancelled'}, next_reminder_at = NULL
         WHERE ${onTable} AND status = ${'pending'}`
  )
}

/**
 * The tables among `tableNames` frozen whole by a waiting locking request: a
 * request naming the table with `lock`, still `pending`, its run still waiting
 * on it (the condition the lock trigger refuses a write on). Seeding one
 * organisation, a freeze another one asked for is not hers.
 */
export const tablesFrozenAmong = async (
  { client, dialect }: TenantDatabase,
  tableNames: readonly string[]
): Promise<ReadonlySet<string>> => {
  if (tableNames.length === 0) return new Set()
  const requests = dialect.sql.systemTableRef('automation_approval_requests')
  const requestTables = dialect.sql.systemTableRef('automation_approval_tables')
  const runs = dialect.sql.systemTableRef('automation_runs')
  const locked = dialect.kind === 'postgres' ? sql`t.lock` : sql`t.lock = 1`
  const named = sql.join(
    tableNames.map((name) => sql`${name}`),
    sql`, `
  )
  const hers =
    dialect.reach.kind === 'one'
      ? sql` AND t.freeze_scope IN ('', ${dialect.reach.organizationId})`
      : sql``
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT DISTINCT t.table_name AS name FROM ${requestTables} t
         JOIN ${requests} a ON a.id = t.request_id JOIN ${runs} r ON r.id = a.run_id
         WHERE ${locked} AND a.status = ${'pending'} AND r.status = ${'waiting-approval'}
           AND t.table_name IN (${named})${hers}`
  )
  return new Set(rows.map((row) => String(row.name)))
}
