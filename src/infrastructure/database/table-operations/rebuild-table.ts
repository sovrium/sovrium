/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one way a migration rebuilds a table.
 *
 * A rebuild is a way to apply an edit, not another rule: before the table is
 * created anew, the edit's renames run and its removals are refused, with the
 * detection, the sentence and the `allowDestructive` of a table altered in
 * place (`column-change-plan.ts`). Every rebuild of a migration calls
 * {@link rebuildTable}, whatever asked for it, so none can skip those steps.
 */

import { Effect } from 'effect'
import { logWarning } from '@/infrastructure/logging/logger'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { judgeColumnChanges, type ColumnChanges } from '../schema-migration'
import {
  columnRenameStatements,
  planColumnChanges,
  previousTableUnderNewNames,
  unallowedDrops,
} from '../schema-migration/column-change-plan'
import { keptColumnsWarning } from '../schema-migration/column-change-refusals'
import { columnsAfterRenames } from '../schema-migration/column-detection'
import { translatableFieldsOf } from '../schema-migration/column-type-conversion'
import { findEmptyColumnDrops } from '../schema-migration/empty-column-drops'
import { refuseUnseenCopy } from '../schema-migration/unseen-rows'
import {
  executeSQLStatements,
  getExistingColumns,
  SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { recreateTableWithDataEffect } from './migration-utils'
import {
  columnsAfterWholeMigration,
  settledColumns,
  type LiveColumns,
  type RebuildColumns,
} from './rebuild-columns'
import { rebuildTypeChangeRefusals } from './type-change-refusals'
import type { TableDdlOptions } from './create-table-sql'
import type { ColumnCopies } from './value-change-copies'
import type { Table } from '@/domain/models/app/tables'

/** One existing table, as the migration found it, and the edit it goes through. */
export interface RebuildParams {
  readonly tx: TransactionLike
  readonly table: Table
  readonly existingColumns: LiveColumns
  readonly previousSchema?: { readonly tables: readonly object[] } | undefined
  readonly inputs: TableDdlOptions
  /** The columns the plan found to hold only what their formula works out. */
  readonly workedOut?: ReadonlySet<string> | undefined
  /** The fields whose values the edit rewrites: judged already, and never again as a change of type. */
  readonly settled?: ReadonlySet<string> | undefined
  /** How the copy fills each column whose values the edit rewrites, by the name it has then. */
  readonly copies?: ColumnCopies | undefined
}

/** A table's edit, read where its rows are today. */
type JudgeParams = Omit<RebuildParams, 'inputs' | 'copies'> & {
  /** The relation that holds the rows today. */
  readonly source: string
  readonly tablePrimaryKeyTypes: ReadonlyMap<string, string | undefined>
}

/**
 * The filled columns a rebuild would drop though no edit asks for it: one an
 * earlier version left behind under a worked-out field, one no field claims.
 * None when the table allows it. A repair the engine makes by itself stands
 * aside for them.
 */
export const columnsNoRepairMayDrop = (
  params: JudgeParams
): Effect.Effect<readonly string[], SQLExecutionError> =>
  Effect.gen(function* () {
    const inputs = { ...params, physicalTableName: params.source, rebuilds: true }
    const emptyColumns = yield* findEmptyColumnDrops(inputs)
    return [...unallowedDrops(params.table, planColumnChanges(inputs), emptyColumns)]
      .filter(([, reason]) => reason.kind === 'left-behind' || reason.kind === 'unclaimed')
      .map(([column]) => column)
  })

/**
 * What a rebuild does to the table's columns, and the refusals of the types it
 * changes. Read-only, so the dry run asks it too; an ambiguous rename, a removal
 * nobody allowed or a copy that may leave records behind is thrown, as `generateAlterTableStatements` throws it.
 */
export const judgeRebuild = (
  params: JudgeParams
): Effect.Effect<
  { readonly changes: ColumnChanges; readonly refusals: readonly string[] },
  SQLExecutionError
> =>
  Effect.gen(function* () {
    const { existingColumns, source } = params
    yield* refuseUnseenCopy(params)
    const inputs = { ...params, physicalTableName: source, rebuilds: true }
    const emptyColumns = yield* findEmptyColumnDrops(inputs)
    const judged = judgeColumnChanges(inputs, emptyColumns)
    // A rebuild that follows this table's own ALTERs finds its renames done.
    const fieldRenames = new Map(
      [...judged.fieldRenames].filter(([former]) => existingColumns.has(former))
    )
    const refusals = yield* rebuildTypeChangeRefusals({
      ...params,
      fieldRenames,
      removed: new Set(judged.columnsToDrop),
    })
    return { changes: { ...judged, fieldRenames }, refusals }
  })

/**
 * Judge the edit, then run its renames: what stands between a migration and the
 * first statement of a rebuild. A refusal comes before any of them.
 *
 * A type change that meets a value the new type cannot represent is refused
 * here: SQLite would store it as is, and PostgreSQL's copy would fail on it.
 */
const settleColumnChanges = (
  params: RebuildParams
): Effect.Effect<RebuildColumns, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, existingColumns, inputs } = params
    const source = getPhysicalTableName(table)
    const { changes, refusals } = yield* judgeRebuild({
      ...params,
      source,
      tablePrimaryKeyTypes: inputs.tablePrimaryKeyTypes,
    })
    if (refusals.length > 0) return yield* new SQLExecutionError({ message: refusals.join('\n\n') })
    if (changes.fieldRenames.size > 0)
      yield* executeSQLStatements(tx, columnRenameStatements(source, changes.fieldRenames))
    const previous = previousTableUnderNewNames(
      table,
      params.previousSchema,
      inputs.tablePrimaryKeyTypes
    )
    return settledColumns({
      live: columnsAfterRenames(existingColumns, changes.fieldRenames),
      removed: new Set(changes.columnsToDrop),
      translatableBefore: translatableFieldsOf(previous),
    })
  })

/** Say in the server's log which columns a start left in place, and why. */
export const warnOfKeptColumns = (warnings: readonly string[]): Effect.Effect<void> =>
  Effect.sync(() => warnings.forEach((warning) => logWarning(`[schema] ${warning}`)))

/** Rebuild a table from its definition, its edit settled first, its rows copied. */
export const rebuildTable = (params: RebuildParams): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, inputs, copies } = params
    const columns = yield* settleColumnChanges(params)
    yield* recreateTableWithDataEffect({ tx, table, columns, copies, ...inputs })
  })

/**
 * Rebuild a table the whole migration has gone through, for a repair that runs
 * after it. Every rename has run and every removal was refused or done, so what
 * is live is what the config declares, or a column nobody asked to drop: for a
 * filled one the repair stands aside, saying so.
 *
 * @returns whether the table was rebuilt.
 */
export const repairTable = (
  params: Pick<RebuildParams, 'tx' | 'table' | 'inputs'>
): Effect.Effect<boolean, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, inputs } = params
    // The PHYSICAL relation, never the config name: probing `Report Requests`
    // finds no columns, and a rebuild with nothing in common copies nothing.
    const source = getPhysicalTableName(table)
    const live = yield* getExistingColumns(tx, source)
    const asideFor = yield* columnsNoRepairMayDrop({
      ...{ tx, table, source, existingColumns: live },
      previousSchema: { tables: [table] },
      tablePrimaryKeyTypes: inputs.tablePrimaryKeyTypes,
    })
    if (asideFor.length > 0) {
      yield* warnOfKeptColumns([keptColumnsWarning(table.name, asideFor, true)])
      return false
    }
    const columns = columnsAfterWholeMigration(live)
    yield* recreateTableWithDataEffect({ tx, table, columns, ...inputs })
    return true
  })
