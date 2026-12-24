/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every system record that names an app table, through a migration that
 * renames or drops that table, in its transaction.
 *
 * Each column below holds a table's configured name (never the database
 * name), so two migration steps reach it, beside the activity entries
 * (`table-activity-entries.ts`):
 *
 * - **A rename under the table's `id`** (Step 3.5) moves every row to the new
 *   name. Where a row is an authority or a one-per-key mark (`replace`), the
 *   rows already under the new name are deleted first: the config did not
 *   declare that name before, so they were left by a table dropped earlier and
 *   their record ids name other records. A history row is kept whatever name
 *   it holds.
 * - **A drop of a table the config no longer declares** (Step 4) removes its
 *   records for good, and each row follows that rule: deleted, unlinked, given
 *   a retention, or kept as it is.
 *
 * A system table a feature creates only when configured is touched only when it exists. Every
 * value is bound (`$n` placeholders); a statement's only text is a table's and a column's name.
 */

import { Effect } from 'effect'
import { qualifiedSystemTable } from '../sql/dialect-ddl'
import {
  executeSQL,
  tableExists,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { frozenRetainOn, schemaTableNames } from './frozen-carrier-drops'
import {
  carryActivityThroughRenames,
  droppedLoggedNames,
  forgetDroppedTablesActivity,
  type BoundStatement,
} from './table-activity-entries'
import { storedTableIdentityFor } from './table-classification'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** What a rename does to the rows naming the renamed table. */
export type CarrierRenameRule =
  /** The rows take the new name; rows already under it are kept. */
  | 'move'
  /** The rows already under the new name are deleted, then the rows take it. */
  | 'replace'
  /**
   * Not moved, read-resolved: the evidence guard refuses any change of the
   * column, so every reader resolves a stored name to the table it names
   * today (`table-name-history-service.ts`), and a drop reaches the rows under
   * any name the dropped table has had (`frozen-carrier-drops.ts`).
   */
  | 'frozen'

/** What a destructive drop does to the rows naming the dropped table. */
export type CarrierDropRule =
  /** The rows go with the records they are about. */
  | 'delete'
  /** The rows stay and lose their link to the table (`linked_record_*` emptied). */
  | 'unlink'
  /** A signing request with no retention yet is let go at the next retention pass. */
  | 'retain'
  /** The rows stay as they are. */
  | 'keep'

/** One column that holds an app table's configured name. */
export interface TableNameCarrier {
  /** The system table's bare name (`record_shares`), or a `public` table's own name. */
  readonly table: string
  readonly column: string
  readonly onRename: CarrierRenameRule
  readonly onDrop: CarrierDropRule
  /** Created only when a feature is configured: touched only when it exists. */
  readonly optional?: true
  /** A `public` table, not a `system` one. */
  readonly publicTable?: true
  /**
   * A deferred constraint trigger on the table (PostgreSQL). Its events are
   * fired as soon as the carrier's rows are written, so a later step of the
   * same migration may still build an index on the table, which PostgreSQL
   * refuses while events are pending.
   */
  readonly deferredTrigger?: string
  /**
   * Rows may name the table by its config `id` (as a request URL spelled it)
   * instead of its name: a drop deletes those too. A rename leaves them, since
   * the id does not change.
   */
  readonly spelledById?: true
}

/** Every column the engine keeps a configured table name in, and how it follows the table. */
export const TABLE_NAME_CARRIERS: readonly TableNameCarrier[] = [
  { table: 'automation_run_refs', column: 'table_name', onRename: 'move', onDrop: 'keep' },
  // The request's table is frozen by `signature_requests_guard_update` (the
  // evidence immutability guard, Drizzle migration `signature_evidence_tables`),
  // which stays: a request keeps the name it was sent under, read-resolved to the
  // table's current name. Its drop rule (`keep_until`, written once from empty)
  // is a write the guard admits, and reaches the requests under any former name.
  { table: 'signature_requests', column: 'table_name', onRename: 'frozen', onDrop: 'retain' },
  { table: 'record_shares', column: 'table_name', onRename: 'replace', onDrop: 'delete' },
  {
    table: 'user_access',
    column: 'table_slug',
    onRename: 'replace',
    onDrop: 'delete',
    optional: true,
    deferredTrigger: 'identity_stamp_system_user_access',
  },
  { table: 'form_submissions', column: 'table_name', onRename: 'move', onDrop: 'delete' },
  {
    table: 'form_submissions',
    column: 'linked_record_table',
    onRename: 'move',
    onDrop: 'unlink',
  },
  { table: 'notifications', column: 'source_table', onRename: 'move', onDrop: 'delete' },
  { table: 'read_state', column: 'table_name', onRename: 'replace', onDrop: 'delete' },
  { table: 'user_favorites', column: 'table_id', onRename: 'move', onDrop: 'delete' },
  { table: 'user_recent_items', column: 'table_id', onRename: 'move', onDrop: 'delete' },
  {
    table: 'record_comments',
    column: 'table_id',
    onRename: 'move',
    onDrop: 'delete',
    spelledById: true,
  },
  {
    table: 'comment_read_state',
    column: 'table_id',
    onRename: 'replace',
    onDrop: 'delete',
    optional: true,
    spelledById: true,
  },
  { table: 'booking_links', column: 'table_name', onRename: 'move', onDrop: 'delete' },
  { table: 'calendar_feed_tokens', column: 'table_name', onRename: 'replace', onDrop: 'delete' },
  { table: 'template_runs', column: 'table_name', onRename: 'replace', onDrop: 'delete' },
  { table: 'ai_compute_status', column: 'table_name', onRename: 'replace', onDrop: 'keep' },
  { table: 'ai_field_cache', column: 'table_name', onRename: 'replace', onDrop: 'delete' },
  { table: 'ai_activity_logs', column: 'target_table', onRename: 'move', onDrop: 'keep' },
  { table: 'webhook_configs', column: 'table_name', onRename: 'move', onDrop: 'keep' },
  { table: 'webhook_outbox', column: 'table_name', onRename: 'move', onDrop: 'keep' },
  {
    table: '_webhook_deliveries',
    column: 'table_name',
    onRename: 'move',
    onDrop: 'keep',
    optional: true,
    publicTable: true,
  },
  { table: 'file_storage_metadata', column: 'table_name', onRename: 'move', onDrop: 'keep' },
  { table: 'automation_run_writes', column: 'table_name', onRename: 'move', onDrop: 'keep' },
  { table: 'ai_tool_call_records', column: 'table_name', onRename: 'move', onDrop: 'delete' },
]

/** The table a carrier's statements address on `dialect`. */
const relationOf = (dialect: DatabaseDialect, carrier: TableNameCarrier): string =>
  carrier.publicTable === true ? carrier.table : qualifiedSystemTable(dialect, carrier.table)

/**
 * The statements moving one carrier's rows through each rename (`old → new`,
 * configured names): for a `replace` carrier the rows under the new name are
 * deleted first, then the old name's rows take it. A `frozen` carrier issues none.
 */
export const carrierRenameStatements = (
  dialect: DatabaseDialect,
  carrier: TableNameCarrier,
  renames: ReadonlyMap<string, string>
): readonly BoundStatement[] => {
  if (carrier.onRename === 'frozen') return []
  const relation = relationOf(dialect, carrier)
  return [...renames].flatMap(([from, to]) => [
    ...(carrier.onRename === 'replace'
      ? [{ sql: `DELETE FROM ${relation} WHERE ${carrier.column} = $1`, params: [to] }]
      : []),
    {
      sql: `UPDATE ${relation} SET ${carrier.column} = $1 WHERE ${carrier.column} = $2`,
      params: [to, from],
    },
  ])
}

/** The database's "now" in the encoding `signature_requests.keep_until` stores. */
const keepUntilNow = (dialect: DatabaseDialect): string =>
  dialect === 'postgres' ? 'now()' : `CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

/** The statements one carrier's drop rule issues for the dropped table `tableName`. */
export const carrierDropStatements = (
  dialect: DatabaseDialect,
  carrier: TableNameCarrier,
  tableName: string
): readonly BoundStatement[] => {
  const relation = relationOf(dialect, carrier)
  const { column } = carrier
  switch (carrier.onDrop) {
    case 'delete':
      return [{ sql: `DELETE FROM ${relation} WHERE ${column} = $1`, params: [tableName] }]
    case 'unlink':
      return [
        {
          sql: `UPDATE ${relation} SET ${column} = NULL, linked_record_id = NULL WHERE ${column} = $1`,
          params: [tableName],
        },
      ]
    case 'retain':
      return [
        {
          sql: `UPDATE ${relation} SET keep_until = ${keepUntilNow(dialect)} WHERE ${column} = $1 AND keep_until IS NULL`,
          params: [tableName],
        },
      ]
    case 'keep':
      return []
  }
}

/**
 * The config ids the dropped relations had in the previous migration's schema,
 * as text, leaving out an id the config still gives a table: rows spelled by
 * such an id name a table that still exists.
 */
export const droppedTableIds = (
  dropped: readonly string[],
  tables: readonly Table[],
  previousSchema: { readonly tables: readonly object[] } | undefined
): readonly string[] => {
  const declared = new Set(
    tables.flatMap((table) => (table.id === undefined ? [] : [String(table.id)]))
  )
  const ids = dropped.flatMap((relation) => {
    const id = storedTableIdentityFor(relation, previousSchema)
    return id === undefined ? [] : [String(id)]
  })
  return [...new Set(ids)].filter((id) => !declared.has(id))
}

/** The SQL listing the bare names of the `system` tables that exist on `dialect`. */
export const systemTableListSql = (dialect: DatabaseDialect): string =>
  dialect === 'postgres'
    ? `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'system'`
    : `SELECT substr(name, 8) AS name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 7) = 'system_'`

/** The carriers whose table exists. */
const presentCarriers = (
  tx: TransactionLike
): Effect.Effect<readonly TableNameCarrier[], SQLExecutionError> =>
  Effect.gen(function* () {
    const rows = yield* executeSQL(tx, systemTableListSql(tx.dialect))
    const system = new Set(
      (rows as readonly { readonly name: unknown }[]).map((row) => String(row.name))
    )
    const publicNames = [
      ...new Set(TABLE_NAME_CARRIERS.filter((c) => c.publicTable === true).map((c) => c.table)),
    ]
    const publicPresent = yield* Effect.forEach(publicNames, (name) =>
      tableExists(tx, name).pipe(Effect.map((exists) => (exists ? [name] : [])))
    )
    const present = new Set(publicPresent.flat())
    return TABLE_NAME_CARRIERS.filter((carrier) =>
      carrier.publicTable === true ? present.has(carrier.table) : system.has(carrier.table)
    )
  })

/**
 * The statements firing the pending events of `carrier`'s deferred trigger now,
 * then deferring it again for the rest of the transaction (PostgreSQL only).
 */
export const deferredTriggerFlushStatements = (
  dialect: DatabaseDialect,
  carrier: TableNameCarrier
): readonly string[] =>
  dialect === 'postgres' && carrier.deferredTrigger !== undefined
    ? [
        `SET CONSTRAINTS system.${carrier.deferredTrigger} IMMEDIATE`,
        `SET CONSTRAINTS system.${carrier.deferredTrigger} DEFERRED`,
      ]
    : []

/** Whether the deferred trigger `name` is installed (PostgreSQL). */
const deferredTriggerInstalled = (
  tx: TransactionLike,
  name: string
): Effect.Effect<boolean, SQLExecutionError> =>
  executeSQL(tx, `SELECT 1 AS present FROM pg_trigger WHERE tgname = $1 AND tgconstraint <> 0`, [
    name,
  ]).pipe(Effect.map((rows) => rows.length > 0))

/** Run one carrier's statements in turn, then fire its deferred trigger's events. */
const runCarrierStatements = (
  tx: TransactionLike,
  carrier: TableNameCarrier,
  statements: readonly BoundStatement[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (statements.length === 0) return
    yield* Effect.forEach(statements, (s) => executeSQL(tx, s.sql, s.params), { discard: true })
    const flush = deferredTriggerFlushStatements(tx.dialect, carrier)
    if (flush.length === 0 || carrier.deferredTrigger === undefined) return
    if (!(yield* deferredTriggerInstalled(tx, carrier.deferredTrigger))) return
    yield* Effect.forEach(flush, (statement) => executeSQL(tx, statement), { discard: true })
  })

/**
 * Step 3.5: the renamed tables' activity entries (`table-activity-entries.ts`),
 * then every carrier's rows, move to each renamed table's new name.
 */
export const carryTableNamesThroughRenames = (
  tx: TransactionLike,
  renames: ReadonlyMap<string, string>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (renames.size === 0) return
    yield* carryActivityThroughRenames(tx, renames)
    const carriers = yield* presentCarriers(tx)
    yield* Effect.forEach(
      carriers,
      (carrier) =>
        runCarrierStatements(tx, carrier, carrierRenameStatements(tx.dialect, carrier, renames)),
      { discard: true }
    )
  })

/** One carrier's drop statements: by name, or a `frozen` one's by its rows read through renames. */
const carrierDropStatementsOn = (
  tx: TransactionLike,
  carrier: TableNameCarrier,
  dropped: {
    readonly gone: readonly string[]
    readonly goneIds: readonly string[]
    readonly goneTables: ReadonlySet<string>
  }
): Effect.Effect<readonly BoundStatement[], SQLExecutionError> =>
  carrier.onRename === 'frozen'
    ? frozenRetainOn(tx, {
        ...{ relation: relationOf(tx.dialect, carrier), column: carrier.column },
        ...{ dropped: dropped.goneTables, now: keepUntilNow(tx.dialect) },
      })
    : Effect.succeed(
        [...dropped.gone, ...(carrier.spelledById === true ? dropped.goneIds : [])].flatMap(
          (name) => carrierDropStatements(tx.dialect, carrier, name)
        )
      )

/**
 * Step 4, before the drops: the dropped tables' activity entries lose their
 * values (`table-activity-entries.ts`), and the rows naming a dropped table
 * follow the rule of a record removed for good. The dropped tables' configured names are the
 * names the carriers hold that the config no longer declares and whose
 * relation is among the dropped ones (`droppedLoggedNames`); a carrier whose
 * rows may spell the table by its id also loses the rows under the id the
 * table had (`droppedTableIds`).
 */
export const forgetDroppedTablesCarriers = (
  tx: TransactionLike,
  tables: readonly Table[],
  obsolete: readonly { readonly table: string; readonly engineManaged: boolean }[],
  previousSchema?: { readonly tables: readonly object[] }
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    yield* forgetDroppedTablesActivity(tx, tables, obsolete)
    const dropped = obsolete.filter((entry) => !entry.engineManaged).map((entry) => entry.table)
    if (dropped.length === 0) return
    const carriers = (yield* presentCarriers(tx)).filter((carrier) => carrier.onDrop !== 'keep')
    const held = yield* Effect.forEach(carriers, (carrier) =>
      executeSQL(
        tx,
        `SELECT DISTINCT ${carrier.column} AS name FROM ${relationOf(tx.dialect, carrier)} WHERE ${carrier.column} IS NOT NULL`
      )
    )
    const names = [
      ...new Set(
        held.flatMap((rows) =>
          (rows as readonly { readonly name: unknown }[]).map((row) => String(row.name))
        )
      ),
    ]
    const gone = droppedLoggedNames(names, dropped, tables)
    const goneIds = droppedTableIds(dropped, tables, previousSchema)
    const goneTables = new Set([
      ...gone,
      ...droppedLoggedNames(schemaTableNames(previousSchema), dropped, tables),
    ])
    yield* Effect.forEach(
      carriers,
      (carrier) =>
        carrierDropStatementsOn(tx, carrier, { gone, goneIds, goneTables }).pipe(
          Effect.flatMap((statements) => runCarrierStatements(tx, carrier, statements))
        ),
      { discard: true }
    )
  })
