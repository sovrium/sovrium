/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The customer organisations a run ended by somebody else holds something of: a
 * run its server left, one stopped past its time, one cancelled before it began.
 *
 * A run says which organisations it read as it writes its own end
 * (`automation-run-erased-organizations.ts`). One that never wrote it kept that
 * list in memory, and it is gone. Its row still holds what its start and its
 * waits stored, so that is what is read here:
 *
 * - the organisation whose event started it, which its trigger data names;
 * - every one of them, when the row may hold what nobody can place: a value
 *   another run handed it, a step written again after a wait, the message of an
 *   approval it asked for, the total of a whole table.
 *
 * A run belonging to one organisation is not asked about: its row goes with it.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  EVERY_ORGANIZATION,
  INDEXED_REF,
  ORGANIZATION_REF,
  SINCE_UNKNOWN,
} from '@/domain/models/app/automations/run-named-people-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { scrubRuns } from './account-purge-run-scrub'
import { isErased, tellEmptied } from './automation-run-erased-organizations'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { Dialect, TransactionOn } from './drizzle/layer'

/** Whether the row `r` may hold a value nobody can say whose it is. */
const holdsUntold = ({ sql: names }: Dialect): SQL =>
  sql`(${names.jsonTextAt(sql`r.relay`, ['run'])} IS NOT NULL
    OR EXISTS (SELECT 1 FROM ${names.systemTableRef('automation_run_refs')} AS m
      WHERE m.run_id = r.id AND (m.table_name = ${INDEXED_REF} OR m.record_id = '*'))
    OR EXISTS (SELECT 1 FROM ${names.systemTableRef('automation_approval_requests')} AS q
      WHERE q.run_id = r.id OR q.agent_run_id = r.id))`

/** An instant column as the milliseconds an entry of the run index holds. */
const milliseconds = (dialect: Dialect, column: Readonly<SQL>): SQL =>
  dialect.sql.byEngine({
    postgres: sql`FLOOR(EXTRACT(EPOCH FROM ${column}) * 1000)::bigint`,
    sqlite: sql`${column}`,
  })

/**
 * Index the runs `ids` belonging to none by whose data their rows hold. A value
 * nobody can place is as old as the first of the runs that handed it on, each
 * recorded by the relay of the next; when one of them has left the history, its
 * age is unknown.
 */
const indexCutRuns = ({ tx, dialect }: TransactionOn, ids: readonly string[]): Promise<unknown> => {
  const runs = dialect.sql.systemTableRef('automation_runs')
  const started = dialect.sql.jsonTextAt(sql`r.trigger_data`, ['inOrganization'])
  const none = sql`r.id IN (${inList(ids)}) AND r.organization_id IS NULL`
  const fedBy = (row: 'r' | 'p') =>
    dialect.sql.jsonTextAt(sql`${sql.identifier(row)}.relay`, ['run'])
  return executeRawOn(
    dialect.kind,
    tx,
    sql`WITH RECURSIVE handed(run_id, began, fed_by) AS (
          SELECT r.id, r.created_at, ${fedBy('r')} FROM ${runs} AS r
          WHERE ${none} AND ${holdsUntold(dialect)}
          UNION
          SELECT h.run_id, p.created_at, ${fedBy('p')} FROM handed AS h JOIN ${runs} AS p ON p.id = h.fed_by
        )
        INSERT INTO ${dialect.sql.systemTableRef('automation_run_refs')} (run_id, table_name, record_id)
        SELECT r.id, CAST(${ORGANIZATION_REF} AS TEXT), ${started} FROM ${runs} AS r
        WHERE ${none} AND ${started} IS NOT NULL
        UNION ALL
        SELECT h.run_id, CAST(${ORGANIZATION_REF} AS TEXT), CAST(${EVERY_ORGANIZATION} AS TEXT) || CAST(
          CASE WHEN MAX(CASE WHEN h.fed_by IS NOT NULL AND f.id IS NULL THEN 1 ELSE 0 END) = 1
            THEN CAST(${SINCE_UNKNOWN} AS BIGINT) ELSE MIN(${milliseconds(dialect, sql`h.began`)}) END AS TEXT)
        FROM handed AS h LEFT JOIN ${runs} AS f ON f.id = h.fed_by GROUP BY h.run_id
        ON CONFLICT DO NOTHING`
  )
}

/**
 * Hold the table of the runs on PostgreSQL, as writing one does: an erasure
 * waits for it to be let go before it looks over them
 * (`organizations/organization-erasure-wait.ts`). SQLite has one writer.
 */
const holdRuns = async ({ tx, dialect }: TransactionOn): Promise<void> => {
  if (dialect.sql.singleWriter) return
  const runs = dialect.sql.systemTableRef('automation_runs')
  await executeRawOn(dialect.kind, tx, sql`LOCK TABLE ${runs} IN ROW EXCLUSIVE MODE`)
}

/** Those of the runs `ids` whose index names an organisation no longer open. */
const holdingErased = async (
  { tx, dialect }: TransactionOn,
  ids: readonly string[]
): Promise<readonly string[]> =>
  (
    await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT r.id FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
          WHERE r.id IN (${inList(ids)}) AND EXISTS (
            SELECT 1 FROM ${dialect.sql.systemTableRef('automation_run_refs')} AS i
            WHERE i.run_id = r.id AND i.table_name = ${ORGANIZATION_REF}
              AND ${isErased(dialect, sql`i.record_id`)})`
    )
  ).map((row) => String(row['id']))

/**
 * Index the ended runs `runIds` by whose data they hold, then empty those that
 * hold something of an organisation being erased or gone. In that order, in one
 * transaction: either the erasure waits for it and finds the run by its index,
 * or its mark is found here. Asked before a run is marked as indexed, which says
 * of a run that it waited.
 */
export const forgetErasedReadsOf = async (
  on: TransactionOn,
  runIds: readonly string[]
): Promise<void> => {
  if (runIds.length === 0) return
  await holdRuns(on)
  await inTurn(chunksOf(runIds), async (ids) => {
    await indexCutRuns(on, ids)
    const holding = await holdingErased(on, ids)
    await scrubRuns(on, holding)
    for (const id of holding)
      tellEmptied(
        id,
        'whose data it read was not recorded, and it may hold some of a customer organisation that is erased or being erased'
      )
  })
}
