/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a start does to the structure of one existing table: rebuild it, alter
 * it column by column, or leave it alone.
 *
 * The start and its dry run both ask {@link planStructure}, so an edit the start
 * refuses is one the plan refuses, whatever road would have met it: a rebuild
 * decided first, one that follows the ALTERs, or the ALTERs themselves. It only
 * reads.
 *
 * A rebuild the edit asked for is judged as the edit is. One the engine wants by
 * itself never refuses a start: when it would drop a column some record fills,
 * or copy a table whose records PostgreSQL may hide from this user, the table is
 * left as it is and a warning says so.
 */

import { Effect } from 'effect'
import { generateAlterTableStatements, type ColumnChanges } from '../schema-migration'
import { keptColumnsWarning } from '../schema-migration/column-change-refusals'
import { findEmptyColumnDrops } from '../schema-migration/empty-column-drops'
import { readFormulaResults } from '../schema-migration/formula-results'
import { detectFieldRenames } from '../schema-migration/rename-detection'
import {
  resolvedDefaultStatements,
  staleResolvedDefaults,
} from '../schema-migration/resolved-default-drift'
import {
  mayHideRows,
  refuseUnseenCopy,
  refuseUnseenRemovals,
  uncopiedTableWarning,
} from '../schema-migration/unseen-rows'
import { viewFieldReplacementNotices } from '../schema-migration/view-field-replacements'
import { recordDateStatements } from './added-record-dates'
import {
  constraintsRebuildCause,
  earlyRebuildCause,
  editReachesTable,
  type RebuildCause,
  type RebuildCauseParams,
} from './rebuild-causes'
import { columnsNoRepairMayDrop, judgeRebuild } from './rebuild-table'
import { planSqliteAlters } from './sqlite-column-drop'
import { retypesPastAlters, typeChangeRefusals } from './type-change-refusals'
import {
  mayCopyForValues,
  NO_REWRITES,
  planValueRewrites,
  type ValueRewrites,
} from './value-rewrites'
import type { SQLExecutionError, TransactionLike } from '../sql/sql-execution'

/** One existing table: its rows read from `source`, its statements on `physicalTableName`. */
export interface StructureParams extends RebuildCauseParams {
  readonly tx: TransactionLike
  /** The relation that holds the rows today. */
  readonly source: string
  readonly physicalTableName: string
  /** The relations still to be renamed, under today's names: a plan made before Step 3.5. */
  readonly pendingRelations?: ReadonlySet<string> | undefined
  /** The columns that hold only what their formula works out: read by {@link planStructure}. */
  readonly workedOut?: ReadonlySet<string> | undefined
  /** What the edit writes in the rows already there: read by {@link planStructure}. */
  readonly rewrites?: ValueRewrites | undefined
}

/** What the start does to the table. */
export interface StructurePlan {
  /** `alter` may still end in a rebuild (`rebuildsAfter`). */
  readonly road: 'rebuild' | 'alter' | 'none'
  /** The ALTERs, less a drop SQLite would refuse. */
  readonly statements: readonly string[]
  /** Who asks for the rebuild that drops what the ALTERs could not. */
  readonly withheld: RebuildCause | undefined
  readonly rebuildsAfter: boolean
  readonly fieldRenames: ReadonlyMap<string, string>
  readonly columnsToDrop: readonly string[]
  /** Why the start would refuse a type change. */
  readonly refusals: readonly string[]
  /** What the start says of the columns it leaves in place, and of the fields it starts empty. */
  readonly warnings: readonly string[]
  /**
   * The columns found, before anything was altered, to hold only what their
   * formula works out. A rebuild that follows the ALTERs is judged with it: the
   * formula may read a column that has another name by then.
   */
  readonly workedOut: ReadonlySet<string>
  /** What the edit writes in the rows already there, and why the start would refuse to. */
  readonly rewrites: ValueRewrites
  /** Whether a correction of the table waits on a column that holds values. */
  readonly stoodAside: boolean
}

const NOTHING_TO_DO: StructurePlan = {
  road: 'none',
  statements: [],
  withheld: undefined,
  rebuildsAfter: false,
  fieldRenames: new Map(),
  columnsToDrop: [],
  refusals: [],
  warnings: [],
  workedOut: new Set(),
  rewrites: NO_REWRITES,
  stoodAside: false,
}

/** A rebuild as judged, or the filled columns for which a repair stands aside. */
type JudgedRebuild =
  | { readonly due: true; readonly changes: ColumnChanges; readonly refusals: readonly string[] }
  | {
      readonly due: false
      readonly asideFor: readonly string[]
      /** The repair would copy records it may not see. */
      readonly unseen?: true
    }

const judgedRebuild = (
  params: StructureParams,
  cause: RebuildCause | undefined
): Effect.Effect<JudgedRebuild, SQLExecutionError> =>
  Effect.gen(function* () {
    if (cause === undefined) return { due: false, asideFor: [] } as const
    if (cause === 'repair' && (yield* mayHideRows(params.tx, params.source)))
      return { due: false, asideFor: [], unseen: true } as const
    const asideFor = cause === 'repair' ? yield* columnsNoRepairMayDrop(params) : []
    if (asideFor.length > 0) return { due: false, asideFor } as const
    const { settled } = params.rewrites ?? NO_REWRITES
    return { due: true, ...(yield* judgeRebuild({ ...params, settled })) } as const
  })

const rebuildPlan = (
  { changes, refusals }: Extract<JudgedRebuild, { due: true }>,
  warnings: readonly string[] = []
): StructurePlan => ({
  ...NOTHING_TO_DO,
  road: 'rebuild',
  fieldRenames: changes.fieldRenames,
  columnsToDrop: changes.columnsToDrop,
  refusals,
  warnings,
})

/**
 * The rebuild that follows a table's ALTERs, or its lack of any: SQLite keeps
 * its constraints in the `CREATE TABLE` text, and a withheld drop leaves its
 * column. Asked before the ALTERs run, with the renames they still have to make,
 * and again after, on the table as they left it.
 */
export const rebuildAfterAlters = (
  params: StructureParams,
  pending: {
    readonly withheld: RebuildCause | undefined
    readonly renames: ReadonlyMap<string, string>
  }
): Effect.Effect<JudgedRebuild, SQLExecutionError> =>
  Effect.gen(function* () {
    const constraints =
      pending.withheld === 'edit'
        ? undefined
        : yield* constraintsRebuildCause(params, {
            relation: params.source,
            pendingRenames: pending.renames,
            pendingRelations: params.pendingRelations,
          })
    return yield* judgedRebuild(
      params,
      constraints === 'edit' ? 'edit' : (pending.withheld ?? constraints)
    )
  })

/**
 * The column-level ALTERs, then, on PostgreSQL, the date defaults to set: a
 * column an earlier version gave another default from the same config text.
 * SQLite cannot set one in place, and rebuilds the table for it.
 */
const alterStatementsOf = (params: StructureParams, untouched: boolean) =>
  Effect.map(findEmptyColumnDrops(params), (emptyColumns) => {
    const { tx, table, existingColumns, physicalTableName } = params
    const generated = generateAlterTableStatements({
      ...params,
      dialect: tx.dialect,
      emptyColumns,
      untouched,
    })
    const defaults =
      tx.dialect === 'sqlite'
        ? []
        : [
            ...recordDateStatements(physicalTableName, params.rewrites?.dates ?? new Map()),
            ...resolvedDefaultStatements(
              physicalTableName,
              staleResolvedDefaults(table, existingColumns, tx.dialect)
            ),
          ]
    return { ...generated, statements: [...generated.statements, ...defaults] }
  })

/** The warning for the columns left in place: those a repair met, else those no field claims. */
const keptWarnings = (
  table: string,
  asideFor: readonly string[],
  kept: readonly string[]
): readonly string[] => {
  const columns = [...new Set([...asideFor, ...kept])]
  return columns.length === 0 ? [] : [keptColumnsWarning(table, columns, asideFor.length > 0)]
}

/** The ALTERs of a table, less the drops SQLite would refuse, and who asked for those. */
const withheldAltersOf = (params: StructureParams, untouched: boolean) =>
  Effect.gen(function* () {
    const { tx, table, source } = params
    const { statements, drops, kept, leaving } = yield* alterStatementsOf(params, untouched)
    const plan = yield* planSqliteAlters({ tx, table, alterStatements: statements, drops, source })
    const unasked =
      untouched && drops.every(({ column }) => leaving.get(column)?.kind === 'unclaimed')
    const cause: RebuildCause = unasked ? 'repair' : 'edit'
    return {
      asked: statements.length > 0,
      statements: plan.statements,
      columnsToDrop: drops.map(({ column }) => column),
      withheld: plan.rebuild ? cause : undefined,
      kept,
    }
  })

/** The plan of a table altered column by column, `asideFor` the columns a repair already met. */
const planAlters = (
  params: StructureParams,
  untouched: boolean,
  asideFor: readonly string[]
): Effect.Effect<StructurePlan, SQLExecutionError> =>
  Effect.gen(function* () {
    const { table, previousSchema } = params
    const { asked, statements, withheld, kept, ...alters } = yield* withheldAltersOf(
      params,
      untouched
    )
    if (!asked && !untouched) {
      // A change no ALTER expresses (a constraint added or removed, on SQLite a
      // type, a default or a required field): the table is rebuilt.
      const rebuild = yield* judgedRebuild(params, 'edit')
      if (rebuild.due) return rebuildPlan(rebuild)
    }
    const fieldRenames = asked
      ? detectFieldRenames(table.name, table.fields, previousSchema)
      : new Map<string, string>()
    const after = yield* rebuildAfterAlters(params, { withheld, renames: fieldRenames })
    const aside = after.due ? asideFor : [...asideFor, ...after.asideFor]
    const warnings = keptWarnings(table.name, aside, kept)
    const stoodAside = aside.length > 0
    if (!asked)
      return after.due ? rebuildPlan(after, warnings) : { ...NOTHING_TO_DO, warnings, stoodAside }
    const outcome = after.due
      ? { columnsToDrop: after.changes.columnsToDrop, refusals: after.refusals }
      : { columnsToDrop: alters.columnsToDrop, refusals: [] }
    const changes = { statements, withheld, fieldRenames, warnings, stoodAside, ...outcome }
    return { ...NOTHING_TO_DO, road: 'alter', rebuildsAfter: after.due, ...changes }
  })

/** What the start says of the repair it sets aside before anything else. */
const asideWarnings = (
  params: StructureParams,
  { asideFor, unseen }: Extract<JudgedRebuild, { due: false }>
): readonly string[] =>
  unseen === true ? [uncopiedTableWarning(params)] : keptWarnings(params.table.name, asideFor, [])

const roadOf = (params: StructureParams): Effect.Effect<StructurePlan, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx } = params
    const { settled, isRebuild } = params.rewrites ?? NO_REWRITES
    const first = yield* judgedRebuild(params, isRebuild ? 'edit' : earlyRebuildCause(params))
    if (first.due) return rebuildPlan(first)

    if (retypesPastAlters(params)) {
      const rebuild = yield* judgedRebuild(params, 'edit')
      if (rebuild.due) return rebuildPlan(rebuild)
    }
    const typeRefusals = yield* typeChangeRefusals({ ...params, settled })

    const untouched = !editReachesTable(params)
    const aside = asideWarnings(params, first)
    if (tx.dialect === 'postgres' && untouched && aside.length > 0)
      // The repair set aside is of columns an ALTER would now meet one by one.
      return {
        ...NOTHING_TO_DO,
        warnings: aside,
        stoodAside: true,
      }

    const plan = yield* planAlters(params, untouched, first.asideFor)
    const refusals = [...new Set([...typeRefusals, ...plan.refusals])]
    return first.unseen === true
      ? { ...plan, refusals, warnings: [...aside, ...plan.warnings], stoodAside: true }
      : { ...plan, refusals }
  })

/**
 * Stop, before any record is read, an edit that would copy a table whose records
 * PostgreSQL may hide from this user, or remove a field of it. The copy first:
 * allowing the removal would not let it go through.
 */
const refuseUnseenRows = (params: StructureParams): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (params.tx.dialect === 'sqlite') return
    if (earlyRebuildCause(params) === 'edit' || mayCopyForValues(params))
      yield* refuseUnseenCopy(params)
    yield* refuseUnseenRemovals({ ...params, untouched: !editReachesTable(params) })
  })

/**
 * What the start does to one existing table. An ambiguous rename, a removal
 * nobody allowed, or an edit that would lose records it may not see, is THROWN,
 * as `judgeColumnChanges` throws it.
 */
export const planStructure = (
  params: StructureParams
): Effect.Effect<StructurePlan, SQLExecutionError> =>
  Effect.gen(function* () {
    yield* refuseUnseenRows(params)
    const rewrites = yield* planValueRewrites(params)
    const { workedOut, notices } = yield* readFormulaResults(params)
    const plan = yield* roadOf({ ...params, workedOut, rewrites })
    const replaced = yield* viewFieldReplacementNotices(params)
    return { ...plan, workedOut, rewrites, warnings: [...plan.warnings, ...notices, ...replaced] }
  })
