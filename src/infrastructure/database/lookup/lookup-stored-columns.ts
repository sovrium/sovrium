/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stored columns a table's view shows beside the ones it works out.
 *
 * Usually every one: `base.*`. On SQLite the table under a view can also hold a
 * column named like a field the view works out. `base.*` would then give that
 * name twice and SQLite reads the first, so the field would show the column
 * instead of its own value. The view lists the other columns by name in that
 * case, and each declared name is given once. PostgreSQL refuses a view that
 * gives a name twice, so the start stops there, its view not written.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { getViewComputedFormulaFields } from '../formula/formula-utils'
import {
  getBaseTableName,
  isCountField,
  isLookupField,
  isRollupField,
  shouldUseView,
} from './lookup-field-kinds'
import type { TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

type Field = Table['fields'][number]

/** The columns SQLite holds in each table under a view, by the name of that table. */
export type StoredColumns = ReadonlyMap<string, readonly string[]>

/** Whether `field` of `table` is worked out by the table's view. */
export const isWorkedOutByView = (table: Table, field: Field): boolean =>
  isLookupField(field) ||
  isRollupField(field) ||
  isCountField(field) ||
  getViewComputedFormulaFields(table.fields).has(field.name)

/** The relation under the view of `table`, as {@link StoredColumns} names it. */
const relationUnder = (table: Table): string => getBaseTableName(sanitizeTableName(table.name))

/**
 * What the view of `table` selects of its stored columns: `base.*`, or, when one
 * of them is named like a field the view works out, every other one by name.
 */
export const storedColumnsClause = (table: Table, stored: StoredColumns): string => {
  const live = stored.get(relationUnder(table)) ?? []
  const workedOut = new Set(
    table.fields
      .filter((field) => isWorkedOutByView(table, field))
      .map((field) => field.name.toLowerCase())
  )
  const shown = live.filter((column) => !workedOut.has(column.toLowerCase()))
  return shown.length === live.length
    ? 'base.*'
    : shown.map((column) => `base.${quoteSqlIdentifier(column)}`).join(', ')
}

/**
 * The columns of every table under a view of `tables`, in one catalog read; no
 * read at all on PostgreSQL, or when no table has a view.
 */
export const readStoredColumns = async (
  tx: TransactionLike,
  tables: readonly Table[],
  dialect: DatabaseDialect
): Promise<StoredColumns> => {
  const relations = dialect === 'sqlite' ? tables.filter(shouldUseView).map(relationUnder) : []
  if (relations.length === 0) return new Map()
  const placeholders = relations.map((_, index) => `$${index + 1}`).join(', ')
  const rows = (await tx.unsafe(
    `SELECT m.name AS relation, c.name AS name FROM sqlite_master AS m JOIN pragma_table_xinfo(m.name) AS c WHERE m.type = 'table' AND m.name IN (${placeholders}) ORDER BY m.name, c.cid`,
    relations
  )) as readonly { readonly relation: string; readonly name: string }[]
  return new Map(
    [...Map.groupBy(rows, (row) => row.relation)].map(([relation, columns]) => [
      relation,
      columns.map((column) => column.name),
    ])
  )
}
