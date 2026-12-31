/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The columns a table rebuild copies, and the expression that copies each.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { retypedColumnConversions } from '../schema-migration/column-type-conversion'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { areTypesCompatible } from './type-compatibility'
import type { TableDdlOptions } from './create-table-sql'
import type { LiveColumns } from './rebuild-columns'
import type { ColumnCopies, FillNothing } from './value-change-copies'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** What the copy needs to know about one column of the table being built. */
export interface NewColumnInfo {
  readonly columnDefault: string | null
  readonly dataType: string
  /** The column refuses NULL. Absent when the catalog was not asked. */
  readonly notNull?: boolean
}

/**
 * Get compatible columns between existing and new table for data migration
 */
export const getCompatibleColumns = (
  existingColumns: ReadonlyMap<
    string,
    { dataType: string; isNullable: string; columnDefault: string | null }
  >,
  newColumnInfo: ReadonlyMap<string, { columnDefault: string | null; dataType: string }>,
  dialect: DatabaseDialect
): readonly string[] => {
  // SQLite uses type affinity: `INSERT INTO temp (col) SELECT col FROM old`
  // copies any stored value into any column without a type error, so column
  // compatibility is name-intersection only. This preserves data across a
  // recreate even when a column's DECLARED type spelling drifted between schema
  // versions (e.g. an isolated field-type change routed through the recreate
  // path) — a strict type-compatibility check could otherwise drop such a
  // column from the copy and lose its data. Postgres enforces column types on
  // `INSERT ... SELECT`, so it keeps the strict check below (byte-for-byte
  // unchanged).
  if (dialect === 'sqlite') {
    return Array.from(existingColumns.keys()).filter((col) => newColumnInfo.has(col))
  }
  return Array.from(existingColumns.keys()).filter((col) => {
    const newColInfo = newColumnInfo.get(col)
    if (!newColInfo) return false
    const oldType = existingColumns.get(col)?.dataType.toLowerCase() ?? ''
    return areTypesCompatible(oldType, newColInfo.dataType.toLowerCase())
  })
}

/** What a copied expression becomes where the new column refuses to hold nothing. */
export const filledExpression =
  (info: NewColumnInfo | undefined): FillNothing =>
  (expression) => {
    const fill = info?.notNull === true ? (info.columnDefault ?? undefined) : undefined
    return fill === undefined || fill.includes('nextval')
      ? expression
      : `COALESCE(${expression}, ${fill})`
  }

/**
 * The expression that copies `column` into the rebuilt table.
 *
 * A column that becomes required WITH a default takes that default where the
 * old row held NULL — the same back-fill PostgreSQL's `ALTER COLUMN` path runs
 * before `SET NOT NULL`. Copied verbatim, the NULL would be rejected by the
 * scratch table and fail the boot on SQLite, where every such change is a
 * rebuild. A required column WITHOUT a default still copies its NULL and is
 * refused: there is no value to put in its place. A sequence default is never a
 * fill.
 */
export const copyExpression = (column: string, info: NewColumnInfo | undefined): string =>
  filledExpression(info)(quoteSqlIdentifier(column))

/**
 * Get column metadata (name / default / declared type) from a table.
 *
 * Dialect-aware: SQLite has no `information_schema`, so it reads the same facts
 * from `pragma_table_info` (aliased to the Postgres column names so the row
 * shape is identical on both engines). Without this, the recreate-and-copy path
 * crashed on SQLite with `no such table: information_schema.columns` — which is
 * why constraint/type evolution on an existing SQLite database could not
 * complete. The Postgres query is unchanged (byte-for-byte).
 */
export const fetchColumnInfo = (
  tx: TransactionLike,
  tableName: string
): Effect.Effect<Map<string, NewColumnInfo>, SQLExecutionError> =>
  Effect.gen(function* () {
    const query =
      tx.dialect === 'sqlite'
        ? `SELECT name AS column_name, dflt_value AS column_default, type AS data_type, "notnull" AS not_null FROM pragma_table_info('${tableName}')`
        : // A generated column computes its own value and refuses one: it is never a copy target.
          `SELECT column_name, column_default, data_type, is_nullable = 'NO' AS not_null FROM information_schema.columns WHERE table_name = '${tableName}' AND is_generated = 'NEVER'`
    const columns = yield* executeSQL(tx, query)
    return new Map(
      (
        columns as readonly {
          column_name: string
          column_default: string | null
          data_type: string
          not_null: unknown
        }[]
      ).map((row) => [
        row.column_name,
        {
          columnDefault: row.column_default,
          dataType: row.data_type,
          // SQLite answers 1/0, PostgreSQL a boolean.
          notNull: row.not_null === true || Number(row.not_null) === 1,
        },
      ])
    )
  })

/**
 * The columns a rebuild copies: every column the two tables share, as it is
 * when its type is unchanged, and on PostgreSQL through its conversion when it
 * changed (`retyped`, by name). SQLite stores any value in any column. A column
 * the migration rewrites (`copies`) is always filled, even one the old table
 * lacks or holds in another type.
 */
export const columnsToCopy = (
  params: TableDdlOptions & {
    readonly tx: TransactionLike
    readonly table: Table
    readonly existingColumns: LiveColumns
    readonly newColumnInfo: ReadonlyMap<string, NewColumnInfo>
    /** The fields whose last definition was translatable: their values are maps by language. */
    readonly translatableBefore: ReadonlySet<string>
    readonly copies?: ColumnCopies | undefined
  }
) => {
  const { tx, table, existingColumns, newColumnInfo } = params
  const retyped =
    tx.dialect === 'sqlite'
      ? undefined
      : retypedColumnConversions({
          fields: table.fields,
          existingColumns,
          newColumns: newColumnInfo,
          tablePrimaryKeyTypes: params.tablePrimaryKeyTypes,
          translatableBefore: params.translatableBefore,
        })
  const rewritten = [...(params.copies?.keys() ?? [])].filter((name) => newColumnInfo.has(name))
  const commonColumns = [
    ...new Set([
      ...getCompatibleColumns(existingColumns, newColumnInfo, tx.dialect),
      ...(retyped?.keys() ?? []),
      ...rewritten,
    ]),
  ]
  return { retyped, commonColumns }
}
