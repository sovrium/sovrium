/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Migrating a table that already exists: the ALTER path, the SQLite rebuild
 * and its type-change guard, and the trigger-formula backfill.
 *
 * Split out of `table-effects.ts`, which keeps the create-or-migrate entry.
 */

import { Effect } from 'effect'
import { triggerFormulaSignature } from '../formula/formula-trigger-generators'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import {
  generateAlterTableStatements,
  needsTableRecreation,
  needsDefinitionReconciliation,
  findPreviousTableDefinition,
  formulaColumnsNeedRebuild,
  hasDriftedFormulaColumns,
  syncUniqueConstraints,
  syncForeignKeyConstraints,
  syncCheckConstraints,
  syncIndexes,
} from '../schema-migration'
import { findEmptyColumnDrops } from '../schema-migration/empty-column-drops'
import {
  resolvedDefaultStatements,
  staleResolvedDefaults,
} from '../schema-migration/resolved-default-drift'
import {
  executeSQL,
  executeSQLStatements,
  getExistingColumns,
  SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { type TableDdlOptions } from './create-table-sql'
import { recreateTableWithDataEffect } from './migration-utils'
import { guardRequiredColumns } from './required-column-preflight'
import { planSqliteDrops } from './sqlite-column-drop'
import {
  applyTableFeaturesWithoutIndexes,
  backfillTriggerFormulas,
  normaliseSqliteDateValues,
} from './table-features'
import {
  detectUnconvertibleRows,
  planTypeChangeProbes,
  resolveProbeIdColumn,
} from './type-change-preflight'
import { guardUniqueDuplicates, sqliteConstraintsStale } from './unique-constraint-drift'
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

/** Live-column shape shared by the migrate helpers. */
type ExistingColumns = ReadonlyMap<
  string,
  { dataType: string; isNullable: string; columnDefault: string | null }
>

/** What a field-type change is judged against: the table, its live columns, and the previous schema. */
interface TypeChangeParams {
  readonly tx: TransactionLike
  readonly table: Table
  readonly existingColumns: ExistingColumns
  readonly previousSchema?: { readonly tables: readonly object[] }
}

/** The refusals of a field-type change over the live rows; none when no type changes. */
const typeChangeRefusals = (
  params: TypeChangeParams
): Effect.Effect<readonly string[], SQLExecutionError> => {
  const { tx, table, existingColumns, previousSchema } = params
  const probes = planTypeChangeProbes({ table, existingColumns, previousSchema })
  if (probes.length === 0) return Effect.succeed([])
  return detectUnconvertibleRows({
    query: (sql) => executeSQL(tx, sql),
    tableName: table.name,
    physicalTableName: getPhysicalTableName(table),
    idColumn: resolveProbeIdColumn(existingColumns),
    probes,
  })
}

/**
 * Refuse a rebuild whose field-type change meets a value the new type cannot
 * represent: SQLite would store it as is, and PostgreSQL's copy would fail on it.
 *
 * Runs immediately BEFORE the rebuild's first statement, at the decision site
 * rather than inside `recreateTableWithDataEffect` — by the time that function
 * could scan anything it has already emitted `CREATE TABLE …_migration_temp`,
 * and "Nothing has been changed" would be a claim about a rollback rather than
 * about what ran. Here it is literally true, on both engines, and the message
 * names the table, the field and the rows, as `--check` does.
 *
 * An in-place PostgreSQL `ALTER COLUMN … TYPE` is not refused here: the driver
 * refuses it (`invalid input syntax`), and {@link runAlters} adds the rows to
 * that refusal. A boot that changes no field type plans zero probes, so every
 * other recreate (constraint, primary key, FK, display-only) is unaffected.
 */
const guardRebuildTypeChanges = (
  params: TypeChangeParams
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const refusals = yield* typeChangeRefusals(params)
    if (refusals.length === 0) return

    // `yield*` on the error value directly: a tagged error is yieldable, and
    // wrapping it in `Effect.fail` is what `unnecessaryFailYieldableError` flags.
    return yield* new SQLExecutionError({ message: refusals.join('\n\n') })
  })

/**
 * A date default the config now resolves to a clause the live column does not
 * hold (a column an earlier version wrote from the same config text), migrated
 * once: on PostgreSQL the `SET DEFAULT` statements to run; on SQLite, which
 * cannot set a column's default in place, the table rebuilt from its
 * definition (`'rebuilt'`). None when every column holds its default.
 */
const resolvedDefaultFixes = (params: {
  readonly tx: TransactionLike
  readonly table: Table
  readonly existingColumns: ExistingColumns
  readonly previousSchema?: { readonly tables: readonly object[] }
  readonly inputs: TableDdlOptions
}): Effect.Effect<readonly string[] | 'rebuilt', SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, existingColumns, previousSchema, inputs } = params
    const stale = staleResolvedDefaults(table, existingColumns, tx.dialect)
    if (stale.length === 0) return []
    if (tx.dialect !== 'sqlite')
      return resolvedDefaultStatements(getPhysicalTableName(table), stale)
    yield* guardRebuildTypeChanges({ tx, table, existingColumns, previousSchema })
    yield* recreateTableWithDataEffect({ tx, table, existingColumns, ...inputs })
    return 'rebuilt' as const
  })

/**
 * The column-level ALTERs a table needs, then the date defaults to set, and the drops among
 * them; a column no record fills drops without `allowDestructive`.
 */
const alterPlanOf = (
  params: {
    readonly tx: TransactionLike
    readonly table: Table
    readonly existingColumns: ExistingColumns
    readonly previousSchema?: { readonly tables: readonly object[] }
    readonly inputs: TableDdlOptions
  },
  defaultFixes: readonly string[]
) =>
  Effect.map(
    findEmptyColumnDrops({ ...params, source: getPhysicalTableName(params.table) }),
    (emptyColumns) => {
      const { tx, table, existingColumns, previousSchema, inputs } = params
      const generated = generateAlterTableStatements({
        dialect: tx.dialect,
        table,
        existingColumns,
        previousSchema,
        tablePrimaryKeyTypes: inputs.tablePrimaryKeyTypes,
        hasAuthConfig: inputs.hasAuthConfig,
        physicalTableName: getPhysicalTableName(table),
        emptyColumns,
      })
      return { statements: [...generated.statements, ...defaultFixes], drops: generated.drops }
    }
  )

/**
 * Run a table's column-level ALTERs. On PostgreSQL a type change over a value
 * it cannot convert is refused by the driver (`invalid input syntax`), which
 * names neither the table nor the field: the rows the same pre-flight as
 * `--check` finds, read before the first ALTER, are added to that refusal.
 */
const runAlters = (
  params: TypeChangeParams & { readonly statements: readonly string[] }
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const refusals = params.tx.dialect === 'sqlite' ? [] : yield* typeChangeRefusals(params)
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

/**
 * Bring one existing table's STRUCTURE up to date: recreate, ALTER, or skip.
 *
 * Decides from EXPLICIT signals, never from an empty ALTER list alone
 * — an empty list is ambiguous between "incompatible change → recreate",
 * "constraint-only change → recreate" and "nothing changed → skip".
 */
const reconcileTableStructure = (params: {
  readonly tx: TransactionLike
  readonly table: Table
  readonly existingColumns: ExistingColumns
  readonly previousSchema?: { readonly tables: readonly object[] }
  /**
   * Held as ONE value so the recreate branch, the ALTER branch and the
   * definition-fingerprint comparison below are all driven by the SAME inputs —
   * a generator reached through one branch with a different map than another
   * would emit a different table for the same config.
   */
  readonly inputs: TableDdlOptions
}): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, existingColumns, previousSchema, inputs } = params
    const { tableUsesView, tablePrimaryKeyTypes, hasAuthConfig } = inputs

    const previousTable = findPreviousTableDefinition(table, tablePrimaryKeyTypes, previousSchema)
    if (
      needsTableRecreation(table, existingColumns, tx.dialect) ||
      formulaColumnsNeedRebuild(table, existingColumns, previousTable, tx.dialect)
    ) {
      // Incompatible change (an `id` type disagreeing with the primary key, a
      // formula column changing kind or once converted to TEXT): recreate.
      yield* guardRebuildTypeChanges({ tx, table, existingColumns, previousSchema })
      yield* recreateTableWithDataEffect({ tx, table, existingColumns, ...inputs })
      return
    }

    const defaultFixes = yield* resolvedDefaultFixes(params)
    if (defaultFixes === 'rebuilt') return
    const { statements: alterStatements, drops } = yield* alterPlanOf(params, defaultFixes)
    if (alterStatements.length > 0) {
      // Incremental, column-level migration, less any drop SQLite would refuse.
      const plan = yield* planSqliteDrops({ tx, table, alterStatements, drops })
      yield* runAlters({ ...params, statements: plan.statements })
      // SQLite carries CHECK and UNIQUE only in the CREATE TABLE text, which no
      // ALTER rewrites, and a withheld drop leaves its column: rebuild from the
      // columns as they stand AFTER the ALTERs (a renamed one under its new name).
      yield* rebuildIfSqliteChecksStale({ tx, table, previousSchema, inputs, force: plan.rebuild })
      return
    }

    if (
      needsDefinitionReconciliation({
        dialect: tx.dialect,
        table,
        previousSchema,
        tableUsesView,
        tablePrimaryKeyTypes,
        hasAuthConfig,
      })
    ) {
      // A definition change no ALTER expresses (a CHECK/UNIQUE constraint added
      // or removed): recreate, idempotently — temp-scoped constraint names, so it
      // never collides with the live catalog (idempotent re-initialisation fix #2).
      yield* guardRebuildTypeChanges({ tx, table, existingColumns, previousSchema })
      yield* recreateTableWithDataEffect({ tx, table, existingColumns, ...inputs })
      return
    }
    // No DDL consequence: a byte-identical definition (the idempotent schema
    // re-initialisation rule fix #1) or a display-only property (a currency
    // `thousandsSeparator`). Recreating would crash Postgres on its named UNIQUE
    // constraint (the upgrade-path incident) and orphan SQLite's referencing
    // rows; the caller's idempotent constraint/index sync still runs. The one
    // exception is a SQLite table whose stored CHECK clauses or unique columns
    // an earlier ALTER left stale, which only a rebuild repairs.
    yield* rebuildIfSqliteChecksStale({ tx, table, previousSchema, inputs })
  })

/**
 * Rebuild a SQLite table whose stored CHECK clauses or single-field unique
 * columns differ from its definition (see `unique-constraint-drift.ts`). A no-op
 * on PostgreSQL and on a current table, which is every table after one rebuild.
 */
const rebuildIfSqliteChecksStale = (params: {
  readonly tx: TransactionLike
  readonly table: Table
  readonly previousSchema?: { readonly tables: readonly object[] }
  readonly inputs: TableDdlOptions
  /** Rebuild even when nothing is stale: an ALTER this table needs was withheld. */
  readonly force?: boolean
}): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, previousSchema, inputs } = params
    if (params.force !== true && !(yield* sqliteConstraintsStale(tx, table))) return
    const existingColumns = yield* getExistingColumns(tx, getPhysicalTableName(table))
    yield* guardRebuildTypeChanges({ tx, table, existingColumns, previousSchema })
    yield* recreateTableWithDataEffect({ tx, table, existingColumns, ...inputs })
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
    readonly existingColumns: ExistingColumns
    readonly previousSchema?: { readonly tables: readonly object[] }
  }
): Effect.Effect<void, SQLExecutionError> =>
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
    // and a field becoming unique over shared values, are refused.
    yield* guardRequiredColumns({ tx, table, existingColumns, previousSchema })
    yield* guardUniqueDuplicates({ tx, table, existingColumns })
    yield* reconcileTableStructure({ tx, table, existingColumns, previousSchema, inputs })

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
    if (
      formulaTypesDrifted ||
      triggerFormulasChanged(tx.dialect, table, params.tablePrimaryKeyTypes, previousSchema)
    ) {
      yield* backfillTriggerFormulas(tx, table)
    }
  })

/**
 * Whether the table's trigger-computed formulas differ from the previous
 * migration's — added, removed, edited or moved onto the trigger path. With no
 * previous definition to compare, the rows are recomputed: the values are the
 * formulas' own, so recomputing them is always safe, only slower.
 */
const triggerFormulasChanged = (
  dialect: DatabaseDialect,
  table: Table,
  declared: ReadonlyMap<string, unknown>,
  previousSchema?: { readonly tables: readonly object[] }
): boolean => {
  const previous = findPreviousTableDefinition(table, declared, previousSchema) as
    { readonly fields?: unknown } | undefined
  if (previous === undefined || !Array.isArray(previous.fields)) return true
  try {
    return (
      triggerFormulaSignature(dialect, previous.fields as Table['fields']) !==
      triggerFormulaSignature(dialect, table.fields)
    )
  } catch {
    return true
  }
}
