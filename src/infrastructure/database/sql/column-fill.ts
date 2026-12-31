/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a column that was added filled the records already there with: its
 * default, read from the catalog. It tells a cell nobody wrote in since from
 * one a person did.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import type { TransactionLike } from './sql-execution'

/** The condition that `column` holds what it was filled with, and the value it binds as `$2`. */
export interface ColumnFill {
  readonly condition: string
  readonly value: unknown
}

type Row = Readonly<Record<string, unknown>>

/** On SQLite a column is only ever added with a constant default: the one it declares. */
const fillOnSqlite = async (tx: TransactionLike, table: string, column: string) => {
  const [found] = await tx.unsafe(
    'SELECT dflt_value AS said FROM pragma_table_info(?) WHERE name = ?',
    [table, column]
  )
  const said = (found as Row | undefined)?.['said']
  if (typeof said !== 'string') return undefined
  const [read] = await tx.unsafe(`SELECT (${said}) AS value`)
  return { value: (read as Row)['value'], as: '$2' }
}

/**
 * On PostgreSQL the catalog keeps the very value the records there were given,
 * a moment included, until the table is rewritten: the declared default then.
 */
const fillOnPostgres = async (tx: TransactionLike, table: string, column: string) => {
  const [found] = await tx.unsafe(
    `SELECT (CAST(CAST(a.attmissingval AS TEXT) AS TEXT[]))[1] AS given,
            pg_get_expr(d.adbin, d.adrelid) AS said, format_type(a.atttypid, a.atttypmod) AS type
       FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = to_regclass($1) AND a.attname = $2`,
    [quoteSqlIdentifier(table), column]
  )
  const { given, said, type } = (found ?? {}) as Row
  if (typeof said !== 'string') return undefined
  const as = `CAST(CAST($2 AS TEXT) AS ${String(type)})`
  if (typeof given === 'string') return { value: given, as }
  const [read] = await tx.unsafe(`SELECT CAST((${said}) AS TEXT) AS value`)
  return { value: (read as Row)['value'], as }
}

/** What `column` was filled with when it was added; nothing when it was left empty. */
export const columnFillOf = async (
  tx: TransactionLike,
  table: string,
  column: string
): Promise<ColumnFill | undefined> => {
  const fill = await (tx.dialect === 'sqlite' ? fillOnSqlite : fillOnPostgres)(tx, table, column)
  if (fill === undefined || fill.value === null) return undefined
  const { value, as } = fill
  return { condition: `${quoteSqlIdentifier(table)}.${quoteSqlIdentifier(column)} = ${as}`, value }
}
