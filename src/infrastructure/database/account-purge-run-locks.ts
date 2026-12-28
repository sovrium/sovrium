/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one order in which an erasure takes the rows of automation runs: the runs
 * first, by id, then their steps and their requests. Two transactions emptying
 * the same runs (two erasures, an erasure and the run sweep) then wait for each
 * other, and neither is refused.
 *
 * A transaction that writes to runs in several steps takes all of them here
 * before the first. SQLite has one writer and no row locks: nothing is taken.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { TransactionOn } from './drizzle/layer'

/** Hold the runs `runIds` until the transaction ends. */
export const lockRuns = async (
  { tx, dialect }: TransactionOn,
  runIds: readonly string[]
): Promise<void> => {
  if (dialect.sql.singleWriter) return
  await inTurn(chunksOf([...new Set(runIds)].toSorted()), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      // The database's own collation may order ids otherwise than the slices do.
      sql`SELECT id FROM ${dialect.sql.systemTableRef('automation_runs')}
          WHERE id IN (${inList(chunk)}) ORDER BY id COLLATE "C" FOR NO KEY UPDATE`
    )
  )
}
