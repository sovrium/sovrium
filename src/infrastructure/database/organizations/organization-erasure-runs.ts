/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The automation runs an organisation's erasure empties: those belonging to
 * none, that read it (`automation-run-erased-organizations.ts`). Its own runs go
 * with its rows, and those that read one of its records go with the records.
 *
 * A run that read others besides loses everything too: its log holds one step
 * after the other, and nothing tells the values of one organisation from those
 * of another. So does a run that read them all, or cannot say which ones. One that waits
 * is cancelled. One still going is left to its end, which asks by itself.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  ORGANIZATION_REF,
  type RunPeopleApp,
} from '@/domain/models/app/automations/run-named-people-service'
import { logInfo } from '@/infrastructure/logging/logger'
import { isGone, namesEveryone } from '../automation-run-erased-organizations'
import { emptyRunsWhose } from '../automation-run-index-pages'
import { indexPeopleBeforeErasure } from '../automation-run-people-index'
import { executeRawOn } from '../sql/dialect-execute'
import { inList } from '../sql/statement-slices'
import type { WholeTableReaders } from '../account-purge-runs'
import type { DatabaseService, Dialect } from '../drizzle/layer'

/**
 * Empty every run that read `organizationId`, once its erasure is marked: a run
 * ending from then on finds the mark. The runs nobody indexed are read first, as
 * far as a bound; the run sweep reads the rest, and empties what it finds.
 */
export const forgetRunsThatRead = async (
  database: DatabaseService,
  app: RunPeopleApp,
  organizationId: string
): Promise<void> => {
  const unread = await indexPeopleBeforeErasure(database, app)
  if (unread > 0)
    logInfo(
      `[organization-erasure] ${String(unread)} automation run(s) were not all looked through for the organisation being erased; the run sweep empties those that read it`
    )
  await emptyRunsWhose(
    database,
    ORGANIZATION_REF,
    (held) => sql`(${held} = ${organizationId} OR ${namesEveryone(held)})`
  )
}

/**
 * Of the runs that read a whole table, those that may hold a record of
 * one of `owners`: neither a run belonging to another organisation, which read
 * that one's records alone, nor one whose index names only others. One that
 * says nothing of the organisations it read is reached: it was recorded without.
 */
export const readersOf =
  (owners: readonly string[]): WholeTableReaders =>
  (dialect) => {
    const read = sql`SELECT 1 FROM ${dialect.sql.systemTableRef('automation_run_refs')} AS o
        WHERE o.run_id = n.run_id AND o.table_name = ${ORGANIZATION_REF}`
    return sql`(NOT EXISTS (SELECT 1 FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
        WHERE r.id = n.run_id AND r.organization_id IS NOT NULL AND r.organization_id NOT IN (${inList(owners)}))
      AND (NOT EXISTS (${read})
        OR EXISTS (${read} AND (o.record_id IN (${inList(owners)}) OR ${namesEveryone(sql`o.record_id`)}))))`
  }

/** Whether the organisation `id` a run read is being erased, or is erased. */
const isBeingErased = (dialect: Dialect, id: Readonly<SQL>): SQL =>
  sql`(EXISTS (SELECT 1 FROM ${dialect.sql.systemTableRef('organization_closures')} AS c
      WHERE c.organization_id = ${id} AND c.erased_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef('organization')} AS o
      WHERE o.id = ${id} AND o.erasing_since IS NOT NULL))`

/** Whether any organisation's erasure has begun, ended or not. */
const oneErased = async ({ client, dialect }: DatabaseService): Promise<boolean> => {
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT 1 AS one
        WHERE EXISTS (SELECT 1 FROM ${dialect.sql.systemTableRef('organization_closures')} WHERE erased_at IS NOT NULL)
          OR EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef('organization')} WHERE erasing_since IS NOT NULL)`
  )
  return rows.length > 0
}

/**
 * Hold the erasures of organisations over the runs that ended since, or that an
 * erasure stopped before reaching; answers how many it emptied. A run that read
 * them all is emptied by an erasure under way or one that ended after it began,
 * never by an earlier one.
 */
export const holdErasuresOfOrganizations = async (database: DatabaseService): Promise<number> =>
  (await oneErased(database))
    ? emptyRunsWhose(database, ORGANIZATION_REF, (held) =>
        isGone(database.dialect, held, isBeingErased(database.dialect, held))
      )
    : 0
