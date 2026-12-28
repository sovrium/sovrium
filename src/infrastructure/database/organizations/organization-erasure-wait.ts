/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The wait of an erasure for the automation runs being written as it is marked.
 *
 * A run that read across every organisation names none, so it holds the row of
 * none (`organization-hold.ts`), and the mark does not wait for it. Its end may
 * have read that no erasure was under way just before the mark, and be saved
 * just after the erasure looked over the runs. So the erasure, once its mark is
 * saved, asks for the table of the runs as an index build does: it is given it
 * when every write under way there has ended, and lets it go at once. A run
 * written before is then found by the erasure, and one written after finds the
 * mark, since a statement reads the database once it has its table.
 *
 * The erasure is the side that gives up. While it waits, the writes that follow
 * wait behind it, so it waits a short while, lets them through and asks again. A
 * run's write is never refused: the wait stays under half of any limit the
 * server puts on a statement or on a lock. When it is never given the table the
 * erasure stops there, still marked, and the next one takes it up.
 *
 * SQLite has one writer: a run is written before the mark or after it.
 */

import { sql } from 'drizzle-orm'
import { collectCauseChain, readSqlState } from '@/domain/errors/driver-failure'
import { inReadWriteTransaction } from '../read-write-sweep'
import { executeRawOn } from '../sql/dialect-execute'
import type { DatabaseService } from '../drizzle/layer'

/**
 * How long one request waits, and so the longest a run's write waits behind it.
 * Above the second after which PostgreSQL stops a background vacuum somebody
 * waits for: a shorter one would give up before it, each time.
 */
export const LONGEST_WAIT_MS = 2000

/** How many times it asks, and how long it lets the writes go between two. */
const REQUESTS = 10
const PAUSE_MS = 500

/** PostgreSQL's SQLSTATE for a lock not given in time. */
const LOCK_NOT_AVAILABLE = '55P03'

const wasNotGiven = (error: unknown): boolean =>
  collectCauseChain(error).some((node) => readSqlState(node) === LOCK_NOT_AVAILABLE)

/** Ask for the table of the runs once, in a transaction that does nothing else. */
const askOnce = (database: DatabaseService): Promise<void> =>
  inReadWriteTransaction(database, async (tx) => {
    const { dialect } = database
    await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT set_config('lock_timeout', GREATEST(1, LEAST(${LONGEST_WAIT_MS}::int,
            (SELECT MIN(setting::bigint) / 2 FROM pg_settings
              WHERE name IN ('statement_timeout', 'lock_timeout') AND setting::bigint > 0)))::text, true)`
    )
    await executeRawOn(
      dialect.kind,
      tx,
      sql`LOCK TABLE ${dialect.sql.systemTableRef('automation_runs')} IN SHARE MODE`
    )
  })

/**
 * Settles once every run being written when it was called is saved or undone.
 * Rejects when one of them is still being written after {@link REQUESTS} requests.
 */
export const runsBeingWrittenEnded = async (
  database: DatabaseService,
  request = 1
): Promise<void> => {
  if (database.dialect.sql.singleWriter) return
  try {
    await askOnce(database)
  } catch (error) {
    if (!wasNotGiven(error) || request >= REQUESTS) throw error
    await Bun.sleep(PAUSE_MS)
    await runsBeingWrittenEnded(database, request + 1)
  }
}
