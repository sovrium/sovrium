/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the run history stands for the pass that indexes whom each run names
 * (`automation-run-people-index.ts`): a page of runs in the order they were
 * created, and the place up to which every run is known to need nothing more.
 *
 * That place is a mark on a run ({@link INDEXED_UP_TO_REF}), so an erasure looks
 * at the runs after it rather than at the whole history. It only ever moves on:
 * a pass that stopped earlier, or one of two at once, never brings it back. When
 * the run holding it is deleted the mark goes with it, and the next pass over
 * the whole history writes it again.
 *
 * The mark is a shortcut and never the proof: a run that takes an older date
 * than it is found by the pass over the whole history, which reads every run's
 * own mark.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  INDEXED_REF,
  INDEXED_UP_TO_REF,
} from '@/domain/models/app/automations/run-named-people-service'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { inList } from './sql/statement-slices'
import type { DatabaseService, Dialect } from './drizzle/layer'

/** The statuses of a run still going: it writes its own index when it ends or waits. */
export const RUN_UNDER_WAY = ['pending', 'queued', 'running'] as const

/** How many runs one page reads: their ids and dates only. */
const PAGE = 2000

/** A run's place in the history: when it was created, as the database writes it, then its id. */
export interface RunPlace {
  readonly at: string
  readonly id: string
}

/** A run as a page answers it. */
export interface PagedRun extends RunPlace {
  /** `due`: to index. `going`: it will index itself. `done`: nothing left to do. */
  readonly state: 'due' | 'going' | 'done'
}

/** The runs created after `place`, as a condition on the alias `r`. */
const beyond = (dialect: Dialect, place: RunPlace): Readonly<SQL> =>
  dialect.kind === 'sqlite'
    ? sql`(r.created_at, r.id) > (CAST(${place.at} AS INTEGER), ${place.id})`
    : sql`(r.created_at, r.id) > (CAST(${place.at} AS timestamptz), ${place.id})`

/** The next page of runs after `after`, oldest first; the last page when it holds fewer than asked. */
export const pageOfRuns = async (
  { client, dialect }: DatabaseService,
  after: RunPlace | undefined
): Promise<{ readonly runs: readonly PagedRun[]; readonly last: boolean }> => {
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT r.id, CAST(r.created_at AS TEXT) AS at, CASE
          WHEN r.trigger_data IS NULL AND r.status NOT IN (${inList(RUN_UNDER_WAY)}) THEN 'done'
          WHEN EXISTS (SELECT 1 FROM ${dialect.sql.systemTableRef('automation_run_refs')} AS m
            WHERE m.run_id = r.id AND m.table_name = ${INDEXED_REF}) THEN 'done'
          WHEN r.status IN (${inList(RUN_UNDER_WAY)}) THEN 'going' ELSE 'due' END AS state
        FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
        ${after === undefined ? sql`` : sql`WHERE ${beyond(dialect, after)}`}
        ORDER BY r.created_at, r.id LIMIT ${PAGE}`
  )
  return {
    runs: rows.map((row) => ({
      id: String(row['id']),
      at: String(row['at']),
      state: row['state'] as PagedRun['state'],
    })),
    last: rows.length < PAGE,
  }
}

/** How many runs were created after `place`. */
export const countRunsBeyond = async (
  { client, dialect }: DatabaseService,
  place: RunPlace
): Promise<number> => {
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT COUNT(*) AS n FROM ${dialect.sql.systemTableRef('automation_runs')} AS r WHERE ${beyond(dialect, place)}`
  )
  return Number(rows[0]?.['n'] ?? 0)
}

/** The marks as rows of the runs `c` that hold them. */
const marked = ({ sql: names }: Dialect): Readonly<SQL> =>
  sql`${names.systemTableRef('automation_run_refs')} AS m JOIN ${names.systemTableRef('automation_runs')} AS c ON c.id = m.run_id AND m.table_name = ${INDEXED_UP_TO_REF}`

/** The place the marks say the history is indexed up to; `undefined` when none does. */
export const indexedUpTo = async ({
  client,
  dialect,
}: DatabaseService): Promise<RunPlace | undefined> => {
  const [row] = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT c.id, CAST(c.created_at AS TEXT) AS at FROM ${marked(dialect)} ORDER BY c.created_at DESC, c.id DESC LIMIT 1`
  )
  return row === undefined ? undefined : { id: String(row['id']), at: String(row['at']) }
}

/**
 * Mark the run at `place` as the one the history is indexed up to, unless one
 * at least as late already is, and drop the earlier marks.
 */
export const markIndexedUpTo = (database: DatabaseService, place: RunPlace): Promise<void> => {
  const { dialect } = database
  const refs = dialect.sql.systemTableRef('automation_run_refs')
  return inReadWriteTransaction(database, async (tx) => {
    await executeRawOn(
      dialect.kind,
      tx,
      sql`INSERT INTO ${refs} (run_id, table_name, record_id)
          SELECT r.id, CAST(${INDEXED_UP_TO_REF} AS TEXT), '' FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
          WHERE r.id = ${place.id} AND NOT EXISTS (
            SELECT 1 FROM ${marked(dialect)} WHERE (c.created_at, c.id) >= (r.created_at, r.id))
          ON CONFLICT DO NOTHING`
    )
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${refs} WHERE table_name = ${INDEXED_UP_TO_REF} AND run_id NOT IN (
            SELECT c.id FROM ${marked(dialect)} ORDER BY c.created_at DESC, c.id DESC LIMIT 1)`
    )
  })
}
