/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { isAutoPopulatedUserField, isPhysicalColumnField } from '../sql/sql-field-predicates'
import { generateColumnDefinition, generateTableConstraints } from '../sql/sql-generators'
import { alwaysNamesItsAuthor, generateOrganizationColumn } from '../sql/sql-organization-column'
import {
  generateIdColumn,
  needsAutomaticIdColumn,
  generateCreatedAtColumn,
  generateUpdatedAtColumn,
  generateCellColorsColumn,
  generateSheetSummariesColumn,
  generateDeletedAtColumn,
} from './column-generators'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * Whether the automatic-id column should declare `PRIMARY KEY` inline on the column.
 *
 * Per ADR-016, the SQLite `INTEGER PRIMARY KEY AUTOINCREMENT` contract requires
 * the PK to be declared inline on the column — a separate table-level
 * `PRIMARY KEY (id)` constraint under a bare `INTEGER` column will not
 * auto-generate values. On Postgres an inline `PRIMARY KEY` is also valid,
 * so this is dialect-agnostic.
 *
 * Two cases require inline-PK:
 *   1. The schema author declared `primaryKey: { fields: ['id'] }` explicitly.
 *   2. The default automatic-id path (no `primaryKey` declared at all) — the
 *      automatic id column gets the inline PK so its `AUTOINCREMENT`/`SERIAL`
 *      default actually fires.
 */
const requiresInlineIdPk = (table: Table, primaryKeyFields: readonly string[]): boolean => {
  const explicitPkOnId = primaryKeyFields.length === 1 && primaryKeyFields[0] === 'id'
  const defaultAutomaticIdPath =
    needsAutomaticIdColumn(table, primaryKeyFields) && primaryKeyFields.length === 0
  return explicitPkOnId || defaultAutomaticIdPath
}

/**
 * Everything the table-DDL generators need beyond the table itself.
 *
 * ONE type for all of them, deliberately. Every field here changes the emitted
 * DDL, and the same table is reached through three different paths — the fresh
 * CREATE, the recreate-and-copy, and the definition fingerprint that decides
 * whether a recreate is needed at all. A path reached with a different value
 * than another emits a DIFFERENT table for the SAME config, so the three cannot
 * be allowed to declare their own near-copies of this shape and drift apart.
 *
 * `tablePrimaryKeyTypes` is REQUIRED, and deliberately so. As a trailing
 * optional argument, any caller stopping short of it would silently produce a
 * table whose `relationship` columns fall back to the hardcoded `INTEGER` — so a
 * foreign key onto a TEXT/UUID-keyed parent could not be built and the boot
 * would die on `foreign key constraint … cannot be implemented`. An optional argument that must always be passed is a comment;
 * a required one is a compile error. Pass `buildTablePrimaryKeyTypesMap(tables)`
 * built from the SAME post-defaults table list the rest of the migration uses.
 *
 * `dialect` is REQUIRED for the same reason: the engine decides the column
 * types, defaults and CHECK clauses, so it is named by the caller rather than
 * re-read from the environment by each generator.
 */
export type TableDdlInputs = {
  /** The engine the DDL is written for. */
  readonly dialect: DatabaseDialect
  /** Map of table name → `primaryKey.type` (post-`applySchemaDefaults`). */
  readonly tablePrimaryKeyTypes: ReadonlyMap<string, string | undefined>
  /** Map of table names to whether they use a VIEW. */
  readonly tableUsesView?: ReadonlyMap<string, boolean>
  /** Skip foreign key constraints (for circular dependencies). */
  readonly skipForeignKeys?: boolean
  /** Whether the app has an auth config (affects NOT NULL on user fields). */
  readonly hasAuthConfig?: boolean
  /** The "added by" columns that may hold nobody (see {@link authorlessColumns}). */
  readonly authorless?: ReadonlySet<string>
}

/**
 * {@link TableDdlInputs} less the engine: what a step holding a migration
 * connection is handed. It reads the engine off that connection.
 */
export type TableDdlOptions = Omit<TableDdlInputs, 'dialect'>

/**
 * The "added by" columns of `table` that hold nobody for some record, or will:
 * one added to a table already holding records, which nobody was named for. A
 * rebuild keeps such a column free to be empty; new records name their author
 * all the same.
 */
export const authorlessColumns = (
  table: Table,
  existingColumns: ReadonlyMap<string, { readonly isNullable: string }>
): ReadonlySet<string> =>
  new Set(
    table.fields
      .filter(isAutoPopulatedUserField)
      .filter((field) => existingColumns.get(field.name)?.isNullable !== 'NO')
      .map((field) => field.name)
  )

/**
 * Generate CREATE TABLE statement
 * When table has lookup fields, creates a base table (_base suffix) and will later create a VIEW
 */
export const generateCreateTableSQL = (table: Table, options: TableDdlInputs): string => {
  const { dialect, tablePrimaryKeyTypes, tableUsesView, skipForeignKeys } = options
  const hasAuthConfig = alwaysNamesItsAuthor(table, options.hasAuthConfig)
  // The physical relation: `<name>_base` when the table is view-backed.
  const tableName = getPhysicalTableName(table)

  // Identify primary key fields
  const primaryKeyFields =
    table.primaryKey?.type === 'composite' ? (table.primaryKey.fields ?? []) : []

  // Generate automatic id column based on primary key type.
  // Per ADR-016, declare PRIMARY KEY inline on the id column whenever the
  // automatic-id path produces it (see `requiresInlineIdPk` helper).
  const primaryKeyOnId = requiresInlineIdPk(table, primaryKeyFields)
  const idColumnDefinition = needsAutomaticIdColumn(table, primaryKeyFields)
    ? [generateIdColumn(table.primaryKey?.type, primaryKeyOnId, dialect)]
    : []

  // Filter out UI-only fields (like button), lookup fields, rollup fields, and
  // view-computed formulas (handled by VIEW). Lookup/rollup fields and formulas
  // that reference them don't exist as columns in the base table — they are
  // computed in the VIEW's CTE instead.
  const columnDefinitions = table.fields
    .filter((field) => isPhysicalColumnField(field, table.fields))
    .map((field) => {
      // Only add inline PRIMARY KEY for single-field composite keys (handled by generateSerialColumn)
      // Multi-field composite keys must have PRIMARY KEY at table level to avoid "multiple primary keys" error
      const isPrimaryKey = primaryKeyFields.includes(field.name) && primaryKeyFields.length === 1
      return generateColumnDefinition(field, {
        dialect,
        isPrimaryKey,
        allFields: table.fields,
        hasAuthConfig: hasAuthConfig && options.authorless?.has(field.name) !== true,
        tablePrimaryKeyTypes,
      })
    })

  // Add PRIMARY KEY constraint on id if no custom primary key is defined
  const tableConstraints = generateTableConstraints(table, dialect, tableUsesView, skipForeignKeys)

  const allDefinitions = [
    ...idColumnDefinition,
    ...generateCreatedAtColumn(table, dialect),
    ...generateUpdatedAtColumn(table, dialect),
    ...generateDeletedAtColumn(table, dialect),
    ...generateCellColorsColumn(table, dialect),
    ...generateSheetSummariesColumn(table, dialect),
    ...generateOrganizationColumn(table),
    ...columnDefinitions,
    ...tableConstraints,
  ]

  return `CREATE TABLE IF NOT EXISTS ${tableName} (
  ${allDefinitions.join(',\n  ')}
)`
}
