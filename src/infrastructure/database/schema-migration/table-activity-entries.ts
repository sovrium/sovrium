/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The activity entries of a table through a migration, in its transaction.
 *
 * An entry names its table as the app declares it (`table_name` holds the
 * configured name, never the database name), so two migration steps reach it:
 *
 * - **A rename under the table's `id`** (Step 3.5) moves the entries to the new
 *   name, as the table's translation memory and approval requests move: the
 *   record's history, its versions and a later delete for good find them
 *   there. Entries already under the new name are kept as they are: an entry is
 *   never deleted by a migration, whatever table it names.
 * - **A drop of a table the config no longer declares** (Step 4) removes its
 *   records for good, so its entries lose the values they held (`before` and
 *   `after`), as any record removed for good does; each entry stays, naming the
 *   action, the person, the time and the record. A name the config still
 *   declares is never touched.
 *
 * Every value is bound (`$n` placeholders on both engines); the only text in a
 * statement is the system table's own name.
 */

import { Effect } from 'effect'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { getBaseTableName } from '../lookup/lookup-view-generators'
import { qualifiedSystemTable } from '../sql/dialect-ddl'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** A statement and its bound values. */
export interface BoundStatement {
  readonly sql: string
  readonly params: readonly string[]
}

/** The statements moving each renamed table's entries (`old → new`, configured names). */
export const activityRenameStatements = (
  dialect: DatabaseDialect,
  renames: ReadonlyMap<string, string>
): readonly BoundStatement[] =>
  [...renames].map(([from, to]) => ({
    sql: `UPDATE ${qualifiedSystemTable(dialect, 'activity_logs')} SET table_name = $1 WHERE table_name = $2`,
    params: [to, from],
  }))

/** The statement blanking the value sides of every entry of the table `tableName` names. */
export const activityForgetStatement = (
  dialect: DatabaseDialect,
  tableName: string
): BoundStatement => {
  return dialect === 'postgres'
    ? {
        sql: `UPDATE ${qualifiedSystemTable(dialect, 'activity_logs')} SET changes = changes - 'before' - 'after' WHERE table_name = $1 AND (changes -> 'before' IS NOT NULL OR changes -> 'after' IS NOT NULL)`,
        params: [tableName],
      }
    : {
        sql: `UPDATE ${qualifiedSystemTable(dialect, 'activity_logs')} SET changes = json_remove(changes, '$.before', '$.after') WHERE table_name = $1 AND (json_type(changes, '$.before') IS NOT NULL OR json_type(changes, '$.after') IS NOT NULL)`,
        params: [tableName],
      }
}

/**
 * The statement clearing the arguments and answers of the MCP tool calls listed
 * against a record of the table `tableName` names (`system.ai_tool_call_records`);
 * the call stays, naming its tool, caller and time.
 */
export const ledgerForgetStatement = (
  dialect: DatabaseDialect,
  tableName: string
): BoundStatement => ({
  sql: `UPDATE ${qualifiedSystemTable(dialect, 'ai_tool_calls')} SET input = NULL, output = NULL WHERE (input IS NOT NULL OR output IS NOT NULL) AND id IN (SELECT call_id FROM ${qualifiedSystemTable(dialect, 'ai_tool_call_records')} WHERE table_name = $1)`,
  params: [tableName],
})

/**
 * The logged table names whose records a drop removes: a name the config no
 * longer declares whose database relation (`<name>`, or `<name>_base` behind a
 * view-backed table) is among the dropped ones.
 */
export const droppedLoggedNames = (
  logged: readonly string[],
  dropped: readonly string[],
  tables: readonly Table[]
): readonly string[] => {
  const declared = new Set(tables.map((table) => table.name))
  const gone = new Set(dropped)
  return logged.filter((name) => {
    const relation = sanitizeTableName(name)
    return !declared.has(name) && (gone.has(relation) || gone.has(getBaseTableName(relation)))
  })
}

/** Step 3.5: the renamed tables' entries move to the new name. */
export const carryActivityThroughRenames = (
  tx: TransactionLike,
  renames: ReadonlyMap<string, string>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.forEach(
    activityRenameStatements(tx.dialect, renames),
    (statement) => executeSQL(tx, statement.sql, statement.params),
    { discard: true }
  )

/**
 * Step 4, before the drops: the dropped tables' entries lose their values, and
 * so do the MCP tool calls listed against their records (their list rows then
 * go with the table, `table-name-carriers.ts`).
 */
export const forgetDroppedTablesActivity = (
  tx: TransactionLike,
  tables: readonly Table[],
  obsolete: readonly { readonly table: string; readonly engineManaged: boolean }[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const dropped = obsolete.filter((entry) => !entry.engineManaged).map((entry) => entry.table)
    if (dropped.length === 0) return
    const rows = (yield* executeSQL(
      tx,
      `SELECT DISTINCT 'activity' AS source, table_name FROM ${qualifiedSystemTable(tx.dialect, 'activity_logs')}
       UNION SELECT DISTINCT 'trail' AS source, table_name FROM ${qualifiedSystemTable(tx.dialect, 'ai_tool_call_records')}`
    )) as readonly { readonly source: unknown; readonly table_name: unknown }[]
    const namesIn = (source: string) =>
      droppedLoggedNames(
        rows.filter((row) => row.source === source).map((row) => String(row.table_name)),
        dropped,
        tables
      )
    const statements = [
      ...namesIn('activity').map((name) => activityForgetStatement(tx.dialect, name)),
      ...namesIn('trail').map((name) => ledgerForgetStatement(tx.dialect, name)),
    ]
    yield* Effect.forEach(
      statements,
      (statement) => executeSQL(tx, statement.sql, statement.params),
      { discard: true }
    )
  })
