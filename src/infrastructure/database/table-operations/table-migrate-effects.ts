/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Migrating a table that already exists: the ALTER path, the causes of a
 * rebuild (run by `rebuild-table.ts`) and the trigger-formula backfill.
 *
 * The create-or-migrate entry is in `table-effects.ts`.
 */

import { Effect } from 'effect'
import { triggerFormulaSignature } from '../formula/formula-trigger-generators'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import {
  findPreviousTableDefinition,
  hasDriftedFormulaColumns,
  syncUniqueConstraints,
  syncForeignKeyConstraints,
  syncCheckConstraints,
  syncIndexes,
} from '../schema-migration'
import { columnsStillTheirFields } from '../schema-migration/column-change-plan'
import {
  executeSQLStatements,
  getExistingColumns,
  SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { type TableDdlOptions } from './create-table-sql'
import { dropLeavingFieldTriggers, leavingTriggerNames } from './leaving-field-triggers'
import { rebuildTable, warnOfKeptColumns, type RebuildParams } from './rebuild-table'
import { guardRequiredColumns } from './required-column-preflight'
import { planStructure, rebuildAfterAlters, type StructurePlan } from './structure-plan'
import {
  applyTableFeaturesWithoutIndexes,
  backfillTriggerFormulas,
  normaliseSqliteDateValues,
} from './table-features'
import { guardUniqueDuplicates } from './unique-constraint-drift'
import { dropValueChanges } from './value-change-copies'
import { prepareRewrites } from './value-rewrites'
import type { LiveColumns } from './rebuild-columns'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * Configuration for table migration operations
 * @public
 */
export type MigrationConfig = {
  readonly tableUsesView?: ReadonlyMap<string, boolean>
  readonly previousSchema?: { readonly tables: readonly object[] }
}

/**
 * What a migration did to a table's structure: created, rebuilt or altered it,
 * left it as it is with a correction still waiting, or had nothing to do.
 */
export type TableOutcome = 'changed' | 'stood-aside' | 'as-declared'

/** One existing table and the edit it goes through, as the helpers below read it. */
type MigrateParams = RebuildParams

/**
 * Run a table's column-level ALTERs. On PostgreSQL a type change over a value
 * it cannot convert is refused by the driver (`invalid input syntax`), which
 * names neither the table nor the field: the rows the same pre-flight as
 * `--check` finds, read before the first ALTER, are added to that refusal.
 */
const runAlters = (
  params: MigrateParams & Pick<StructurePlan, 'statements' | 'refusals'>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { refusals } = params
    yield* executeSQLStatements(params.tx, params.statements).pipe(
      Effect.mapError((error) =>
        refusals.length === 0
          ? error
          : new SQLExecutionError({
              message: [error.message, ...refusals].join('\n\n'),
              ...(error.sql === undefined ? {} : { sql: error.sql }),
              cause: error.cause,
            })
      )
    )
  })

/** Rebuild the table as its plan says, the values the edit rewrites going through the copy. */
const rebuildAsPlanned = (
  params: MigrateParams,
  { workedOut, rewrites }: StructurePlan
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { settled } = rewrites
    const copies = yield* prepareRewrites(params.tx, rewrites)
    yield* rebuildTable({ ...params, workedOut, settled, copies })
    if (copies.size > 0) yield* dropValueChanges(params.tx)
  })

/**
 * Bring one existing table's STRUCTURE up to date: rebuild, ALTER, or skip, as
 * `planStructure` decides it, which the dry run asks too.
 *
 * It decides from EXPLICIT signals, never from an empty ALTER list alone, which
 * may mean a change no ALTER expresses as well as no change at all. A definition
 * with no DDL consequence (byte-identical, or a display-only property) is left
 * alone: recreating it would crash PostgreSQL on its named UNIQUE constraint and
 * orphan SQLite's referencing rows; the caller's constraint and index sync still
 * runs.
 */
const reconcileTableStructure = (
  params: MigrateParams
): Effect.Effect<TableOutcome, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, inputs } = params
    const source = getPhysicalTableName(table)
    const structure = { ...params, ...inputs, source, physicalTableName: source }
    const plan = yield* planStructure(structure)
    const { workedOut, rewrites } = plan
    if (rewrites.refusals.length > 0)
      return yield* new SQLExecutionError({ message: rewrites.refusals.join('\n\n') })
    yield* warnOfKeptColumns(plan.warnings)
    if (plan.road === 'none')
      return plan.stoodAside ? ('stood-aside' as const) : ('as-declared' as const)
    if (plan.road === 'rebuild')
      return yield* rebuildAsPlanned(params, plan).pipe(Effect.as('changed' as const))
    // PostgreSQL's driver refuses a value it cannot convert, in `runAlters`. SQLite
    // would store it as it is, so the plan's refusal is the start's.
    if (tx.dialect === 'sqlite' && plan.refusals.length > 0)
      return yield* new SQLExecutionError({ message: plan.refusals.join('\n\n') })

    yield* runAlters({ ...params, ...plan })
    // Asked again of the table as the ALTERs left it: a renamed column stands
    // under its new name, a withheld drop has left its column.
    const existingColumns = yield* getExistingColumns(tx, source)
    const after = yield* rebuildAfterAlters(
      { ...structure, existingColumns, workedOut, rewrites },
      { withheld: plan.withheld, renames: new Map() }
    )
    if (after.due) yield* rebuildAsPlanned({ ...params, existingColumns }, plan)
    return 'changed' as const
  })

/**
 * Migrate existing table (ALTER statements + constraints + indexes)
 *
 * Every statement addresses the PHYSICAL relation ({@link getPhysicalTableName}):
 * for a view-backed table that is `<name>_base`, and `existingColumns` must have
 * been read from it too — the view's column list includes its computed fields.
 */
export const migrateExistingTableEffect = (
  params: TableDdlOptions & {
    readonly tx: TransactionLike
    readonly table: Table
    readonly existingColumns: LiveColumns
    readonly previousSchema?: { readonly tables: readonly object[] }
  }
): Effect.Effect<TableOutcome, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, existingColumns, tableUsesView, previousSchema } = params
    const inputs: TableDdlOptions = {
      tablePrimaryKeyTypes: params.tablePrimaryKeyTypes,
      tableUsesView,
      skipForeignKeys: params.skipForeignKeys,
      hasAuthConfig: params.hasAuthConfig ?? true,
    }

    const physicalTableName = getPhysicalTableName(table)
    // Read before the rebuild below repairs them: a drifted column is rebuilt
    // without its values, so its trigger formulas are computed again.
    const formulaTypesDrifted = hasDriftedFormulaColumns(table, existingColumns, tx.dialect)
    // Before any DDL: a required field added with no default over existing rows,
    // and a field becoming unique over shared values, are refused. A field that
    // takes the place of a formula of its name is an added one: it starts empty.
    const own = columnsStillTheirFields(existingColumns, params)
    yield* guardRequiredColumns({ tx, table, existingColumns: own, previousSchema })
    yield* guardUniqueDuplicates({ tx, table, existingColumns: own })
    const previousFields = previousFieldsOf(params)
    const formulasChanged = triggerFormulasChanged(tx.dialect, table, previousFields)
    yield* dropLeavingFieldTriggers(
      tx,
      table,
      leavingTriggerNames(table, previousFields, formulasChanged)
    )
    const outcome = yield* reconcileTableStructure({ ...params, inputs })

    // Always add/update unique constraints for existing tables
    yield* syncUniqueConstraints(tx, table, physicalTableName)

    // Always sync foreign key constraints to ensure referential actions are up-to-date
    yield* syncForeignKeyConstraints(tx, table, tableUsesView, physicalTableName)

    // Always sync CHECK constraints for fields with validation requirements
    yield* syncCheckConstraints(tx, table, physicalTableName)

    // Always sync indexes when field indexed property changes or custom indexes are modified
    yield* syncIndexes(tx, table, physicalTableName)

    // Apply table features (triggers, RLS) - indexes handled by syncIndexes above
    yield* applyTableFeaturesWithoutIndexes(tx, table)

    // Datetimes and times written before SQLite stored them in one form are
    // rewritten first, so the formulas below compute from the stored values.
    yield* normaliseSqliteDateValues(tx, table)

    // A trigger-computed formula added or edited since the last migration
    // reaches the rows already in the table, not only the rows written next.
    if (formulaTypesDrifted || formulasChanged) yield* backfillTriggerFormulas(tx, table)
    return outcome
  })

/** The fields the last migration recorded for the table; `undefined` when it recorded none. */
const previousFieldsOf = (
  params: Pick<TableDdlOptions, 'tablePrimaryKeyTypes'> & {
    readonly table: Table
    readonly previousSchema?: { readonly tables: readonly object[] }
  }
): Table['fields'] | undefined => {
  const { table, tablePrimaryKeyTypes, previousSchema } = params
  const previous = findPreviousTableDefinition(table, tablePrimaryKeyTypes, previousSchema) as
    { readonly fields?: unknown } | undefined
  return Array.isArray(previous?.fields) ? (previous.fields as Table['fields']) : undefined
}

/**
 * Whether the table's trigger-computed formulas differ from the previous
 * migration's — added, removed, edited or moved onto the trigger path. With no
 * previous definition to compare, the rows are recomputed: the values are the
 * formulas' own, so recomputing them is always safe, only slower.
 */
const triggerFormulasChanged = (
  dialect: DatabaseDialect,
  table: Table,
  previousFields: Table['fields'] | undefined
): boolean => {
  if (previousFields === undefined) return true
  try {
    return (
      triggerFormulaSignature(dialect, previousFields) !==
      triggerFormulaSignature(dialect, table.fields)
    )
  } catch {
    return true
  }
}
