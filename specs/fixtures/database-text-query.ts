/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE query that reads every row of a list of tables as text.
 *
 * WHY --- `databaseText` (`./browser`) reads every table at once. Every `executeQuery`
 * call opens its own PostgreSQL connection, so a query per table would open a hundred
 * connections in one burst for a database of a hundred tables, against the container
 * every parallel worker shares. One statement over all the tables costs one connection
 * whatever the table count.
 *
 * Each table contributes one row `(ordinal, text)`; the ordinal keeps the
 * result in the order the tables were listed, as the per-table reads did.
 * Identifiers are quoted with embedded double quotes doubled, so a table name
 * read from `information_schema` cannot break out of its identifier.
 *
 * SQLITE
 * ------
 * SQLite has neither `information_schema` nor a row-to-text cast, so its
 * statement names every column of every table of the file, read from
 * `sqlite_master` and `pragma_table_xinfo`. Same shape otherwise: one
 * statement, one ordinal per table.
 */

import type { ExecuteQueryFn } from './types'

/** A table to read, as `information_schema.tables` names it. */
export interface TableRef {
  readonly table_schema: string
  readonly table_name: string
}

/** `name` as a quoted identifier, on either database. */
const quoteIdentifier = (name: string): string => `"${name.replaceAll('"', '""')}"`

/** The statement, or `undefined` when there is no table to read. */
export const databaseTextQuery = (tables: readonly TableRef[]): string | undefined =>
  tables.length === 0
    ? undefined
    : `${tables
        .map(
          ({ table_schema, table_name }, ordinal) =>
            `SELECT ${ordinal} AS ordinal, coalesce(string_agg(t::text, ' '), '') AS text FROM ${quoteIdentifier(table_schema)}.${quoteIdentifier(table_name)} t`
        )
        .join('\nUNION ALL\n')}\nORDER BY ordinal`

/** A column to read. `column_name` is null for a table that lists none. */
export interface SqliteColumnRef {
  readonly table_name: string
  readonly column_name: string | null
}

/**
 * Every column of every table of the file: the engine's, the app's, the search
 * indexes and the tables behind them, and the generated columns. Only a virtual
 * table's own hidden columns (`hidden = 1`) are left out: they are not data.
 */
const SQLITE_COLUMNS_QUERY = `SELECT m.name AS table_name, c.name AS column_name
FROM sqlite_master m LEFT JOIN pragma_table_xinfo(m.name) c ON c.hidden <> 1
WHERE m.type = 'table'
ORDER BY m.name, c.cid`

/**
 * One column as text. Bytes are read twice: as the characters they spell, and
 * in hexadecimal, which is how PostgreSQL prints a `bytea`.
 */
const sqliteColumnText = (name: string): string => {
  const column = quoteIdentifier(name)
  return `CASE typeof(${column}) WHEN 'null' THEN '' WHEN 'blob' THEN CAST(${column} AS TEXT) || ' ' || lower(hex(${column})) ELSE CAST(${column} AS TEXT) END`
}

/**
 * The SQLite statement. It throws on an empty listing, and on a table without a
 * column: opening a path that does not exist creates an empty file, and "the
 * value is nowhere" must not pass because nothing was read.
 */
export const sqliteDatabaseTextQuery = (columns: readonly SqliteColumnRef[]): string => {
  if (columns.length === 0) throw new Error('The SQLite file of this test holds no table to read')
  const tables = new Map<string, string[]>()
  for (const { table_name, column_name } of columns) {
    if (column_name === null) throw new Error(`SQLite lists no column for table ${table_name}`)
    tables.set(table_name, [...(tables.get(table_name) ?? []), sqliteColumnText(column_name)])
  }
  return `${[...tables]
    .map(
      ([table, texts], ordinal) =>
        `SELECT ${ordinal} AS ordinal, coalesce(group_concat(${texts.join(" || ' ' || ")}, ' '), '') AS text FROM ${quoteIdentifier(table)}`
    )
    .join('\nUNION ALL\n')}\nORDER BY ordinal`
}

/** Every row of every table of the test's SQLite file, as one string. */
export const sqliteDatabaseText = async (executeQuery: ExecuteQueryFn): Promise<string> => {
  const columns = await executeQuery(SQLITE_COLUMNS_QUERY)
  const read = await executeQuery(
    sqliteDatabaseTextQuery(columns.rows as readonly SqliteColumnRef[])
  )
  return (read.rows as readonly { readonly text: string }[]).map((row) => row.text).join('\n')
}
