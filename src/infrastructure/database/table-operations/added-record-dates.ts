/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An "added on" or "changed on" field declared on a table that already holds
 * records.
 *
 * Every record already carries both moments, in the table's own `created_at`
 * and `updated_at`. The field starts from them: filled with the moment of the
 * migration, it would date every record to the day somebody added the field.
 * (SQLite could not add it at all: it refuses a column whose default is a
 * function on a table holding rows.)
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { findColumnsToAdd, type ExistingColumnInfo } from '../schema-migration/column-detection'
import { detectFieldRenames } from '../schema-migration/rename-detection'
import { ROW_DATE_OF_TYPE } from '../schema-migration/row-dates'
import type { FillNothing } from './value-change-copies'
import type { Table } from '@/domain/models/app/tables'

/** The date fields this migration adds, each with the table's own column holding that moment. */
export const addedRecordDates = (params: {
  readonly table: Table
  readonly existingColumns: ReadonlyMap<string, ExistingColumnInfo>
  readonly previousSchema?: { readonly tables: readonly object[] } | undefined
}): ReadonlyMap<string, string> => {
  const { table, existingColumns, previousSchema } = params
  const renamed = new Set(detectFieldRenames(table.name, table.fields, previousSchema).values())
  return new Map(
    findColumnsToAdd(table, existingColumns, renamed).flatMap((field) => {
      const source = ROW_DATE_OF_TYPE[field.type]
      return source === undefined || !existingColumns.has(source)
        ? []
        : [[field.name, source] as const]
    })
  )
}

/** How a rebuild fills them: from the row's own column. */
export const recordDateCopies = (
  dates: ReadonlyMap<string, string>
): ReadonlyMap<string, (filled: FillNothing) => string> =>
  new Map([...dates].map(([field, source]) => [field, () => quoteSqlIdentifier(source)]))

/**
 * How PostgreSQL fills them once added, with no rebuild: a rewrite of the column
 * from the row's own, which fires no trigger, so no record reads as changed.
 */
export const recordDateStatements = (
  relation: string,
  dates: ReadonlyMap<string, string>
): readonly string[] =>
  [...dates].map(
    ([field, source]) =>
      `ALTER TABLE ${quoteSqlIdentifier(relation)} ALTER COLUMN ${quoteSqlIdentifier(field)} TYPE TIMESTAMPTZ USING ${quoteSqlIdentifier(source)}`
  )
