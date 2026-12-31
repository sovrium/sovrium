/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `--dry-run` plan for one config table: created, altered, recreated or
 * unchanged, the refusals the boot would raise, and the Step 5.5 rename that
 * moves its rows first.
 *
 * Split out of `schema-dry-run.ts`, which keeps the read-only connection and
 * the whole-config plan.
 */

import { Cause, Effect } from 'effect'
import * as lookupViewGenerators from '../lookup/lookup-view-generators'
import { type ColumnDrop, type ViewTopologyStep } from '../schema-migration'
import { columnsStillTheirFields } from '../schema-migration/column-change-plan'
import { columnDrop } from '../schema-migration/column-detection'
import { getExistingColumns, tableExists } from '../sql/sql-execution'
import { generateCreateTableSQL } from '../table-operations'
import { requiredColumnRefusals } from '../table-operations/required-column-preflight'
import { planStructure, type StructureParams } from '../table-operations/structure-plan'
import { type RelationPlan } from './schema-dry-run-relations'
import { withLostHandMadeObjects } from './schema-dry-run-sqlite-drops'
import { withUniquePlan } from './schema-dry-run-unique'
import type { SQLExecutionError, TransactionLike } from '../sql/sql-execution'
import type { TableChange } from './schema-dry-run'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** Everything one {@link planTable} call needs, bundled to keep arity low. */
export interface TablePlanInputs {
  readonly tx: TransactionLike
  readonly table: Table
  readonly tablePrimaryKeyTypes: ReadonlyMap<string, string | undefined>
  readonly previousSchema: { readonly tables: readonly object[] } | undefined
  readonly hasAuthConfig: boolean
  /** Which config tables are served by a view, as the migration reads it. */
  readonly tableUsesView: ReadonlyMap<string, boolean>
  /** The relations Steps 3.5 and 5.5 are about to rename, under the name they have today. */
  readonly pendingRelations?: ReadonlySet<string>
  /**
   * The relation that holds the table's rows TODAY, when Step 5.5 is about to
   * rename it: the plain `<name>` of a table becoming view-backed, or the
   * `<name>_base` of one ceasing to be. Its columns are what the column diff
   * reads — never the view's — and the statements are rendered against the
   * relation the rows will be in once the rename has run.
   */
  readonly introspect?: string
}

/** The plan for a table that does not exist yet — computable with no connection. */
export const planNewTable = (
  table: Table,
  tablePrimaryKeyTypes: ReadonlyMap<string, string | undefined>,
  hasAuthConfig: boolean,
  dialect: DatabaseDialect
): TableChange => ({
  table: table.name,
  relation: lookupViewGenerators.getPhysicalTableName(table),
  kind: 'create',
  statements: [
    generateCreateTableSQL(table, {
      dialect,
      tablePrimaryKeyTypes,
      tableUsesView: new Map([[table.name, lookupViewGenerators.shouldUseView(table)]]),
      skipForeignKeys: false,
      hasAuthConfig,
    }),
  ],
  unsimulated: false,
  refusals: [],
})

/** A table's planned change, and the columns it drops. */
interface PlannedTable {
  readonly change: TableChange
  readonly drops: readonly ColumnDrop[]
}

/**
 * The plan for an existing table, from the function the start itself asks
 * (`planStructure`).
 *
 * A rebuild is reported WITHOUT statements, so the plan says it in words: an
 * empty list read as "nothing to do" would silently drop the single most
 * expensive operation the command can perform. What the rebuild does to the
 * values is known ahead of time: the renames it carries, the values it clears,
 * the type changes it refuses, and a removal it refuses, thrown as the start
 * throws it.
 */
const planExistingTable = (
  params: StructureParams
): Effect.Effect<PlannedTable, SQLExecutionError> =>
  planStructure(params).pipe(
    Effect.map((plan) => {
      const rebuilt = plan.road === 'rebuild' || plan.rebuildsAfter
      const { losses, refusals } = plan.rewrites
      const warnings = [...plan.warnings, ...losses]
      const change: TableChange = {
        table: params.table.name,
        relation: params.physicalTableName,
        kind: rebuilt ? 'recreate' : plan.road === 'alter' ? 'alter' : 'unchanged',
        statements: rebuilt ? [] : plan.statements,
        unsimulated: rebuilt,
        refusals: [...plan.refusals, ...refusals],
        renamedFields: [...plan.fieldRenames].map(([from, to]) => ({ from, to })),
        ...(warnings.length === 0 ? {} : { warnings }),
      }
      const drops = plan.columnsToDrop.map((column) =>
        columnDrop(params.tx.dialect, params.source, column)
      )
      return { change, drops }
    })
  )

/**
 * The refusal a plan that could not be computed was refused WITH, if it was
 * refused rather than merely unavailable.
 *
 * `generateAlterTableStatements` states its two refusals by THROWING — an
 * ambiguous field rename, and a column drop without `allowDestructive: true` —
 * so they arrive as DEFECTS in the cause. A `SQLExecutionError` from the
 * introspection arrives as a typed FAILURE instead, and that is not a refusal:
 * it means the plan is unknown, not that it would be rejected. Reading only the
 * defect is what keeps the two apart.
 *
 * Catching the throw and dropping it would hand the table back as an
 * unsimulated `recreate` with an EMPTY refusal list: `sovrium migrate
 * --dry-run` would close with "Re-run without --dry-run to apply this plan"
 * over a plan that cannot be applied, and a `--watch` pre-flight reading
 * `refusals` would see nothing wrong.
 */
const describePlanRefusal = (cause: Cause.Cause<unknown>): readonly string[] => {
  const defect = Cause.findDefect(cause)
  if (defect._tag !== 'Success') return []
  return [defect.success instanceof Error ? defect.success.message : String(defect.success)]
}

/** Plan one table, given the live columns the database reports. */
const planTable = (inputs: TablePlanInputs): Effect.Effect<TableChange, never> =>
  Effect.gen(function* () {
    const { tx, table, tablePrimaryKeyTypes, previousSchema, hasAuthConfig } = inputs
    const physical = lookupViewGenerators.getPhysicalTableName(table)
    const source = inputs.introspect ?? physical

    const exists = yield* tableExists(tx, source)
    if (!exists) return planNewTable(table, tablePrimaryKeyTypes, hasAuthConfig, tx.dialect)

    const existingColumns = yield* getExistingColumns(tx, source)
    const context = { tx, table, source, existingColumns }
    const { change: planned, drops } = yield* planExistingTable({
      ...inputs,
      ...context,
      physicalTableName: physical,
    })
    const change = yield* withLostHandMadeObjects({ ...context, drops, change: planned })
    // A field that takes the place of a formula of its name is an added one.
    const own = { ...context, existingColumns: columnsStillTheirFields(existingColumns, inputs) }
    const unique = yield* withUniquePlan({ ...own, change })
    const required = yield* requiredColumnRefusals({ ...own, previousSchema }).pipe(
      // effect-swallow: a row count that cannot run means "no refusal is PROVEN", not that one was found. This is a dry-run REPORT, so it keeps the plan rather than failing it; the apply path counts the rows again before any DDL and is where the refusal is enforced.
      Effect.orElseSucceed((): readonly string[] => [])
    )
    return required.length === 0
      ? unique
      : { ...unique, refusals: [...unique.refusals, ...required] }
  }).pipe(
    // A table whose plan cannot be computed is reported as unsimulated rather
    // than aborting the report: `generateAlterTableStatements` THROWS on an
    // ambiguous rename or a refused destructive drop, and losing every other
    // table's plan to it would make the mode useless when most needed. The throw
    // is REPORTED as the refusal it is (see `describePlanRefusal`): the sentence
    // naming what to do is the one thing about it knowable ahead of time.
    Effect.catchCause((cause) =>
      Effect.succeed({
        table: inputs.table.name,
        relation: lookupViewGenerators.getPhysicalTableName(inputs.table),
        kind: 'recreate' as const,
        statements: [],
        unsimulated: true,
        refusals: describePlanRefusal(cause),
      })
    )
  )

/** A `rename` change for one Step 5.5 topology step that moves a table's rows. */
const planRename = (
  step: ViewTopologyStep & { readonly rename: NonNullable<ViewTopologyStep['rename']> }
): TableChange => ({
  table: step.table,
  from: step.rename.from,
  relation: step.rename.to,
  kind: 'rename',
  statements: step.statements,
  unsimulated: false,
  refusals: [],
})

/**
 * Plan one config table: the rename that moves its rows first, when Step 5.5
 * would run one, then its column changes against the relation it will have.
 */
export const planTableWithTopology = (
  params: Omit<TablePlanInputs, 'introspect' | 'pendingRelations'>,
  relations: Pick<RelationPlan, 'renames' | 'steps'>
): Effect.Effect<readonly TableChange[], never> => {
  const moves = [...relations.renames, ...relations.steps.flatMap((step) => step.rename ?? [])]
  const inputs = { ...params, pendingRelations: new Set(moves.map((move) => move.from)) }
  // A table Step 3.5 renames still holds its rows under the OLD relation when
  // the planner reads it; the statements are rendered against the new one.
  const before = new Map(relations.renames.map((step) => [step.to, step.from]))
  const step = relations.steps.find((candidate) => candidate.table === inputs.table.name)
  const rename = step?.rename
  if (step === undefined || rename === undefined) {
    const renamedFrom = before.get(lookupViewGenerators.getPhysicalTableName(inputs.table))
    return planTable(
      renamedFrom === undefined ? inputs : { ...inputs, introspect: renamedFrom }
    ).pipe(Effect.map((change) => [change]))
  }
  return planTable({ ...inputs, introspect: before.get(rename.from) ?? rename.from }).pipe(
    Effect.map((change) => [planRename({ ...step, rename }), change])
  )
}
