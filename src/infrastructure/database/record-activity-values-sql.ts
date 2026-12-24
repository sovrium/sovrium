/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record removed for good takes its values out of the activity log: every
 * path that removes a record for good (a permanent delete of one record or of
 * many, a bulk delete on a table keeping no trash, the trash's purge, a
 * retention sweep, an erasure, an undone run's create, `sovrium seed`
 * replacing a table's rows) blanks `before` and `after` on each entry of that
 * record, on the transaction that removed it. The entries stay, naming the
 * action, the person, the time and the record; every other key of an entry is
 * kept as written. A soft delete keeps the whole trail: its restore reads it.
 * Entries of other records are never touched. Raw SQL on the caller's
 * transaction handle, every value bound, on both engines.
 *
 * The records the database deletes with it, through a link declared to cascade,
 * are removed for good too: {@link forgetCascadedActivityValues} reads them
 * before the delete and blanks their entries the same way. A record whose link
 * is only cleared, or which refuses the delete, keeps its trail.
 *
 * The MCP tool-call ledger forgets them on the same statements' transaction:
 * every call listed against a record removed for good (it named the record or
 * answered it, `system.ai_tool_call_records`) loses its input and output,
 * whatever other records it carried; the call stays, naming the tool, the
 * caller and the time.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { FORGET_SLICE } from '@/infrastructure/database/ai-compute-status-sql'
import {
  readCascadeClosure,
  type RecordSet,
  type RemovedRows,
} from '@/infrastructure/database/record-cascade-closure-sql'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * The statement blanking the value sides of the entries `where` selects. The
 * two keys are written in the statement itself, never a caller's value.
 */
const blankValueSides = (dialect: Dialect, where: SQL): SQL =>
  dialect.kind === 'postgres'
    ? sql`UPDATE ${dialect.sql.systemTableRef('activity_logs')} SET changes = changes - 'before' - 'after'
          WHERE ${where}
            AND (changes -> 'before' IS NOT NULL OR changes -> 'after' IS NOT NULL)`
    : sql`UPDATE ${dialect.sql.systemTableRef('activity_logs')} SET changes = json_remove(changes, '$.before', '$.after')
          WHERE ${where}
            AND (json_type(changes, '$.before') IS NOT NULL
              OR json_type(changes, '$.after') IS NOT NULL)`

/**
 * The statement clearing the input and output of the ledger calls listed
 * against the records `where` selects in `system.ai_tool_call_records`.
 */
const clearLedgerCalls = (dialect: Dialect, where: SQL): SQL =>
  sql`UPDATE ${dialect.sql.systemTableRef('ai_tool_calls')} SET input = NULL, output = NULL
      WHERE (input IS NOT NULL OR output IS NOT NULL)
        AND id IN (SELECT call_id FROM ${dialect.sql.systemTableRef('ai_tool_call_records')}
                   WHERE ${where})`

/**
 * Blank the values the activity entries and the ledger calls of records removed for good hold, on
 * the transaction that removed them. The ids go in slices of
 * {@link FORGET_SLICE}, as the AI-field statuses do, so an erasure's sweep
 * stays under the drivers' parameter limits.
 */
export const forgetRecordActivityValues = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  scope: { readonly tableName: string },
  recordIds: readonly unknown[]
): Promise<void> => {
  const slices = Array.from({ length: Math.ceil(recordIds.length / FORGET_SLICE) }, (_, i) =>
    recordIds.slice(i * FORGET_SLICE, (i + 1) * FORGET_SLICE)
  )
  await slices.reduce<Promise<void>>(async (previous, slice) => {
    await previous
    const records = sql`table_name = ${scope.tableName}
            AND record_id IN (${sql.join(
              slice.map((id) => sql`${String(id)}`),
              sql`, `
            )})`
    await executeRawOn(dialect.kind, tx, blankValueSides(dialect, records))
    await executeRawOn(dialect.kind, tx, clearLedgerCalls(dialect, records))
  }, Promise.resolve())
}

/**
 * Blank the values every activity entry and ledger call of a table holds, on the transaction
 * that removed every row of it (`sovrium seed --mode replace`).
 */
export const forgetTableActivityValues = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  tableName: string
): Promise<void> => {
  await executeRawOn(dialect.kind, tx, blankValueSides(dialect, sql`table_name = ${tableName}`))
  await executeRawOn(dialect.kind, tx, clearLedgerCalls(dialect, sql`table_name = ${tableName}`))
}

/**
 * Blank the values held by the activity entries and the ledger calls of every
 * record the database deletes with the rows of `tableName` that `rows` names,
 * at every level of the cascade. Called on the delete's transaction BEFORE the
 * delete: once it ran, those records are gone and nothing names them. The
 * tables are the cascade's own closure, whether or not their records have an
 * entry (a seeded record has none, yet a call may have read it). An entry or a
 * call names its table as the app does, so each name either holds is matched
 * through the same sanitising the database names go through; a closure table
 * neither names is cleared under its database name. Answers the records it
 * read, so what else the engine keeps of them goes without reading them again.
 */
export const forgetCascadedActivityValues = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  tableName: string,
  rows: RemovedRows
): Promise<RecordSet> => {
  const reached = await readCascadeClosure({ tx, dialect }, tableName, rows)
  if (reached.size === 0) return reached
  const logged = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT table_name FROM ${dialect.sql.systemTableRef('activity_logs')}
        UNION SELECT DISTINCT table_name FROM ${dialect.sql.systemTableRef('ai_tool_call_records')}`
  )
  const named = logged.map((row) => String(row['table_name']))
  const covered = new Set(named.map(sanitizeTableName))
  const targets = [...named, ...[...reached.keys()].filter((name) => !covered.has(name))].flatMap(
    (name) => {
      const ids = reached.get(sanitizeTableName(name))
      return ids === undefined ? [] : [{ name, ids: [...ids] }]
    }
  )
  await targets.reduce<Promise<void>>(async (previous, { name, ids }) => {
    await previous
    await forgetRecordActivityValues(tx, dialect, { tableName: name }, ids)
  }, Promise.resolve())
  return reached
}
