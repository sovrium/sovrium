/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The journal side of undoing an update whose stamp a trigger set again
 * (`run-write-restamp-service.ts`): inside the undo's transaction, the older
 * entries of the same run and record are rewritten to expect the stamp left.
 */

import { sql } from 'drizzle-orm'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  afterRestamp,
  journalValueText,
  restampOf,
} from '@/domain/models/app/automations/run-write-restamp-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * Rewrite what the older entries of the run say they left on the record, where
 * they left the stamp this undo could not set back: one read, then one update
 * per entry it changes. Inside the undo's transaction, so the entries an undo
 * resumed later (or another undoer) reads already compare with the stamp left.
 */
export const restampOlderEntries = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  input: {
    readonly runId: string
    readonly seq: number
    readonly tableName: string
    readonly recordId: string
    readonly before: Readonly<Record<string, unknown>>
  },
  restamped: Readonly<Record<string, unknown>>
): Promise<void> => {
  const older = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id, previous FROM ${dialect.sql.systemTableRef('automation_run_writes')}
        WHERE run_id = ${input.runId} AND table_name = ${input.tableName}
          AND record_id = ${input.recordId} AND seq < CAST(${input.seq} AS INTEGER)`
  )
  const restamp = restampOf(restamped, input.before)
  const rewritten = older.flatMap((row) => {
    const previous = parseJsonText(String(row['previous']))
    if (!isRecord(previous) || !isRecord(previous['after'])) return []
    const after = afterRestamp(previous['after'], restamp)
    const text = journalValueText({ ...previous, after })
    return text === String(row['previous']) ? [] : [{ id: String(row['id']), text }]
  })
  // One statement at a time: they share the undo's one transaction.
  await rewritten.reduce(async (done, entry) => {
    await done
    await executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${dialect.sql.systemTableRef('automation_run_writes')} SET previous = ${entry.text},
              bytes = CAST(${new TextEncoder().encode(entry.text).byteLength} AS INTEGER)
            WHERE id = ${entry.id}`
    )
  }, Promise.resolve())
}
