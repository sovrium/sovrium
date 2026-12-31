/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CELL_COLORS_COLUMN } from '@/domain/models/app/tables/cell-colors-service'
import { ownsItsColumn } from '@/domain/models/app/tables/engine-date-name-service'
import { SHEET_SUMMARIES_COLUMN } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import {
  generateCellColorsColumn,
  generateSheetSummariesColumn,
  generateCreatedAtColumn,
  generateDeletedAtColumn,
  generateUpdatedAtColumn,
} from '../table-operations/column-generators'
import {
  computeIdProtection,
  judgeColumnChanges,
  previousTableUnderNewNames,
  type JudgedColumnChanges,
} from './column-change-plan'
import {
  needsIdColumnRecreation,
  findTypeChanges,
  findNullabilityChanges,
  findDefaultValueChanges,
  buildColumnStatements,
  type ColumnDrop,
  type ExistingColumnInfo,
} from './column-detection'
import { translatableFieldsOf } from './column-type-conversion'
import { organizationColumnStatements } from './organization-column'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** Which intrinsic timestamp columns are absent from both the schema and the live table. */
type MissingSpecialFields = {
  readonly created: boolean
  readonly updated: boolean
  readonly deleted: boolean
}

/**
 * SQLite arm of {@link generateSpecialFieldStatements}: the fresh-CREATE generators
 * (`TEXT NOT NULL DEFAULT (strftime(...))`), since SQLite has no `NOW()` or `TIMESTAMPTZ` —
 * the Postgres form crashed schema-init on a database predating an intrinsic timestamp column.
 */
const sqliteSpecialFieldStatements = (
  table: Table,
  missing: MissingSpecialFields,
  physicalTableName: string
): readonly string[] => {
  const addColumns = (defs: readonly string[]): readonly string[] =>
    defs.map((def) => `ALTER TABLE ${physicalTableName} ADD COLUMN ${def}`)
  return [
    ...(missing.created ? addColumns(generateCreatedAtColumn(table, 'sqlite')) : []),
    ...(missing.updated ? addColumns(generateUpdatedAtColumn(table, 'sqlite')) : []),
    ...(missing.deleted ? addColumns(generateDeletedAtColumn(table, 'sqlite')) : []),
  ]
}

/**
 * Statements adding the engine dates an existing table lacks: `TIMESTAMPTZ NOT NULL
 * DEFAULT NOW()` on Postgres, else {@link sqliteSpecialFieldStatements}.
 */
const generateSpecialFieldStatements = (
  table: Table,
  existingColumns: ReadonlyMap<string, ExistingColumnInfo>,
  physicalTableName: string,
  dialect: DatabaseDialect
): readonly string[] => {
  const fieldNames = new Set(table.fields.filter(ownsItsColumn).map((f) => f.name))
  const missing: MissingSpecialFields = {
    created: !fieldNames.has('created_at') && !existingColumns.has('created_at'),
    updated: !fieldNames.has('updated_at') && !existingColumns.has('updated_at'),
    deleted: !fieldNames.has('deleted_at') && !existingColumns.has('deleted_at'),
  }

  if (dialect === 'sqlite') return sqliteSpecialFieldStatements(table, missing, physicalTableName)

  return [
    ...(missing.created
      ? [
          `ALTER TABLE ${physicalTableName} ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
        ]
      : []),
    ...(missing.updated
      ? [
          `ALTER TABLE ${physicalTableName} ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
        ]
      : []),
    ...(missing.deleted
      ? [`ALTER TABLE ${physicalTableName} ADD COLUMN deleted_at TIMESTAMPTZ`]
      : []),
  ]
}

/** The column of a table that starts keeping hand colours; one that stops keeps it, unread. */
const cellColorsColumnStatements = (
  table: Table,
  existingColumns: ReadonlyMap<string, ExistingColumnInfo>,
  physicalTableName: string,
  dialect: DatabaseDialect
): readonly string[] =>
  existingColumns.has(CELL_COLORS_COLUMN)
    ? []
    : generateCellColorsColumn(table, dialect).map(
        (def) => `ALTER TABLE ${physicalTableName} ADD COLUMN ${def}`
      )

/** The column a table gaining a `sheet` field records its summaries in (empty until a batch). */
const sheetSummariesColumnStatements = (
  table: Table,
  existingColumns: ReadonlyMap<string, ExistingColumnInfo>,
  physicalTableName: string,
  dialect: DatabaseDialect
): readonly string[] =>
  existingColumns.has(SHEET_SUMMARIES_COLUMN)
    ? []
    : generateSheetSummariesColumn(table, dialect).map(
        (def) => `ALTER TABLE ${physicalTableName} ADD COLUMN ${def}`
      )

/**
 * Whether an existing table must be FULLY RECREATED (rather than incrementally
 * ALTERed) to reach the target schema.
 *
 * This is the explicit "incompatible change → recreate" signal the migrate path
 * threads to its call site, so a structurally-UNCHANGED table — which also
 * yields no ALTER statements — is NOT mistaken for one needing a recreate. Both cases give an empty
 * `generateAlterTableStatements` result; reading them alike would drop and recreate every unchanged
 * table on each version upgrade, which Postgres refuses, since the temp table would re-create an
 * existing named UNIQUE constraint.
 *
 * The only incompatible change is an `id` column that disagrees with the primary-key type the
 * config DECLARES (see `needsIdColumnRecreation`) — the declared type is the reference, NOT a fixed
 * integer/serial. A table that asks for `primaryKey: { type: 'text' }`, explicitly or implicitly
 * via `auth.scopeTables`, is already correct with a TEXT id and must not be recreated.
 * Dialect-agnostic: the same decision holds on Postgres and SQLite.
 */
export const needsTableRecreation = (
  table: Table,
  existingColumns: ReadonlyMap<string, ExistingColumnInfo>,
  dialect: DatabaseDialect
): boolean => {
  const { shouldProtectIdColumn } = computeIdProtection(table)
  return needsIdColumnRecreation(
    existingColumns,
    shouldProtectIdColumn,
    table.primaryKey?.type,
    dialect
  )
}

/**
 * Per-column `ALTER COLUMN` reshaping (TYPE change, SET/DROP NOT NULL,
 * SET/DROP DEFAULT).
 *
 * PostgreSQL-only — and this is the ONE place the reason is written down, because
 * the obvious reason does not hold.
 *
 * NOT "SQLITE HAS NO `ALTER COLUMN`". Whether SQLite accepts an `ALTER COLUMN`
 * clause is version-dependent, so the engine cannot rely on either answer.
 * Measured:
 *
 *   - SQLite 3.51.0 — rejects every form with `near "ALTER": syntax error`.
 *     This is what a macOS host sees, because `bun:sqlite` links the SYSTEM
 *     library there.
 *   - SQLite 3.53.2 — ACCEPTS `ALTER COLUMN … SET NOT NULL` and `DROP NOT NULL`,
 *     and still rejects `SET DEFAULT` and `TYPE`. This is what Bun bundles on
 *     Linux, which is where the shipped binary and the container run.
 *
 * So the same statement succeeds or fails depending on the host the operator
 * deployed to, and it covers only nullability even where it works.
 *
 * WHY SQLITE ALWAYS RECREATES. Emitting `ALTER COLUMN` on SQLite would
 * buy a partial fast path for one of the three reshapes, on some hosts, while
 * recreate-and-copy still has to exist for the other two and for the hosts that
 * reject it. A reshape path that works on the maintainer's laptop and not on a
 * user's server — or the reverse — is worse than one that behaves identically
 * everywhere, so the engine deliberately never emits `ALTER COLUMN` on SQLite.
 * Do not "restore" it on the strength of a newer SQLite.
 *
 * On SQLite these changes are reconciled by the recreate-and-copy path instead:
 * when a type/nullability/default change is the *only* change to a table, this
 * returns nothing, so `migrateExistingTableEffect` falls through to
 * `needsDefinitionReconciliation → recreateTableWithDataEffect`, which rebuilds
 * the table from the current schema (new column shapes inline) and copies the
 * data across. Renames / column adds / column drops remain expressible as
 * supported SQLite ALTERs and stay on both dialects.
 */
const generateColumnReshapeStatements = (params: {
  readonly dialect: DatabaseDialect
  readonly table: Table
  readonly existingColumns: ReadonlyMap<string, ExistingColumnInfo>
  readonly fieldRenames: ReadonlyMap<string, string>
  readonly primaryKeyFields: readonly string[]
  readonly previousSchema?: { readonly tables: readonly object[] }
  readonly tablePrimaryKeyTypes: ReadonlyMap<string, string | undefined>
  readonly physicalTableName: string
}): readonly string[] => {
  if (params.dialect === 'sqlite') return []
  const {
    table,
    existingColumns,
    fieldRenames,
    primaryKeyFields,
    previousSchema,
    tablePrimaryKeyTypes,
    physicalTableName,
  } = params
  const renamedNewNames = new Set(fieldRenames.values())
  // The type and nullability builders read `table.name` only to NAME the relation
  // they alter, so they get the physical name; the default-value builder keys the
  // previous-schema snapshot by the CONFIG name and takes the physical one apart.
  const physicalTable: Table = { ...table, name: physicalTableName }
  return [
    ...findTypeChanges(physicalTable, existingColumns, fieldRenames, {
      tablePrimaryKeyTypes,
      translatableBefore: translatableFieldsOf(
        previousTableUnderNewNames(table, previousSchema, tablePrimaryKeyTypes)
      ),
    }),
    ...findDefaultValueChanges(table, existingColumns, renamedNewNames, {
      previousSchema,
      physicalTableName,
    }),
    ...findNullabilityChanges(physicalTable, existingColumns, renamedNewNames, primaryKeyFields),
  ]
}

/** The ALTERs of one table, and what they do to its columns. */
export interface AlterStatements extends Pick<JudgedColumnChanges, 'kept' | 'leaving'> {
  readonly statements: readonly string[]
  readonly drops: readonly ColumnDrop[]
}

/**
 * Generate ALTER TABLE statements for schema migrations, and each `DROP COLUMN`
 * among them as its {@link ColumnDrop} (for a caller that may withhold one).
 *
 * @param physicalTableName - the relation the statements ALTER (a view-backed table's
 *   `<name>_base`); refusals and the previous-schema snapshot use the config name.
 * @param emptyColumns - columns no record holds a value in (`findEmptyColumnDrops`).
 * @param untouched - no edit reaches the table: a filled column no field claims is `kept`.
 * @param tablePrimaryKeyTypes - Map of table name → `primaryKey.type`. Required
 *   on any table carrying a `relationship` field: both the ADD COLUMN
 *   definition and the type-drift comparison must size the foreign key to the
 *   REFERENCED table's primary key, not to the hardcoded INTEGER mapping.
 */
export const generateAlterTableStatements = (options: {
  readonly dialect: DatabaseDialect
  readonly table: Table
  readonly existingColumns: ReadonlyMap<string, ExistingColumnInfo>
  readonly previousSchema?: { readonly tables: readonly object[] }
  readonly tablePrimaryKeyTypes: ReadonlyMap<string, string | undefined>
  readonly physicalTableName?: string
  readonly emptyColumns?: ReadonlySet<string>
  readonly untouched?: boolean
}): AlterStatements => {
  const { dialect, table, existingColumns, tablePrimaryKeyTypes } = options
  const physicalTableName = options.physicalTableName ?? table.name
  const { primaryKeyFields } = computeIdProtection(table)

  // A table needing full recreation yields no ALTERs (the migrate path decides
  // that up front; this guard keeps a direct caller off a column being recreated).
  if (needsTableRecreation(table, existingColumns, dialect))
    return { statements: [], drops: [], kept: [], leaving: new Map() }
  const changes = judgeColumnChanges({ ...options, physicalTableName }, options.emptyColumns)
  const { renameStatements, fieldRenames, columnsToAdd, columnsToDrop } = changes
  const { drops, dropStatements, addStatements } = buildColumnStatements({
    dialect,
    tableName: physicalTableName,
    columnsToDrop,
    columnsToAdd,
    primaryKeyFields,
    allFields: table.fields,
    tablePrimaryKeyTypes,
  })

  // ORDER: rename → drop → add → special fields → type changes → defaults → nullability
  const statements = [
    ...renameStatements,
    ...dropStatements,
    ...addStatements,
    ...generateSpecialFieldStatements(table, existingColumns, physicalTableName, dialect),
    ...cellColorsColumnStatements(table, existingColumns, physicalTableName, dialect),
    ...sheetSummariesColumnStatements(table, existingColumns, physicalTableName, dialect),
    ...organizationColumnStatements({ ...options, physicalTableName }),
    ...generateColumnReshapeStatements({
      ...options,
      fieldRenames,
      primaryKeyFields,
      physicalTableName,
    }),
  ]
  return { statements, drops, kept: changes.kept, leaving: changes.leaving }
}
