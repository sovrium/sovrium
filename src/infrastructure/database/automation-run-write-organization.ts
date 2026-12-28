/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whose records the undo of a run changes back, in an app serving several
 * organisations: those of the organisation the run ran in. The run's own row
 * says which, not who undoes it, since a sweep undoes the runs of them all.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { organizationReadIn } from '@/infrastructure/database/table-queries/statement/owned-rows'
import type { TransactionOn } from '@/infrastructure/database/drizzle/layer'

/**
 * Whether the undo of `run` may change the record `row` back: one of its own
 * organisation, one of a table they all share, or any for a run of no
 * organisation (a job serving them all, whose every write named its own).
 * Always, and at no statement, in an app serving no organisations.
 */
export const isWithinRun = async (
  { tx, dialect }: TransactionOn,
  run: { readonly runId: string; readonly servesOrganizations?: boolean },
  row: Readonly<Record<string, unknown>>
): Promise<boolean> => {
  if (run.servesOrganizations !== true) return true
  const { organizationId } = organizationReadIn(row)
  if (organizationId === undefined) return true
  const runs = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT organization_id FROM ${dialect.sql.systemTableRef('automation_runs')} WHERE id = ${run.runId}`
  )
  const ran = organizationReadIn(runs[0] ?? {}).organizationId
  return ran === undefined || ran === organizationId
}
