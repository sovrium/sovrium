/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { ErasedRows } from './account-purge-erased-records'
import type { TransactionOn } from './drizzle/layer'

/**
 * Deleting the rows of the app tables that are hers. Which columns make a row
 * hers, the order the tables are taken in and what is forgotten beside the
 * records belong to the sweep that calls this (`account-purge-authorship.ts`).
 */

/** Where one table keeps the rows that are hers. */
export interface AuthoredRows {
  /** The relation holding the rows: the base table when the table is read through a view. */
  readonly physical: string
  /** The columns whose match makes a row hers. */
  readonly createdBy: readonly string[]
  /** Whether rows are addressed by an `id` column (a composite key has none, and no AI field). */
  readonly hasId: boolean
}

/** The rows of one table that are hers, by any of the columns making a row hers. */
const rowsOfHers = ({ createdBy }: AuthoredRows, userId: string): SQL =>
  sql.join(
    createdBy.map((column) => sql`${sql.identifier(column)} = ${userId}`),
    sql` OR `
  )

/**
 * Delete her rows of one table in one statement, made on the relation holding
 * them: the links between her rows are checked at its end, which a delete
 * through a view, passed on row by row, does not wait for on PostgreSQL.
 */
async function deleteAuthored(
  { tx, dialect }: TransactionOn,
  userId: string,
  tableName: string,
  columns: AuthoredRows
): Promise<ErasedRows> {
  if (columns.createdBy.length === 0) return []
  const returning = columns.hasId ? sql` RETURNING id` : sql``
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${sql.identifier(columns.physical)} WHERE ${rowsOfHers(columns, userId)}${returning}`
  )
  return [{ table: tableName, ids: columns.hasId ? rows.map((row) => row['id']) : [] }]
}

/**
 * Delete her authored rows of the tables of a cycle of links together, so no
 * link is emptied first (a required one cannot be) and the links are checked
 * once every row is gone. On PostgreSQL one statement deletes them all, and
 * its links are checked at its end. On SQLite the transaction checks its links
 * at commit from here on: switching that back off mid-transaction would drop
 * the checks still owed, so it stays on until the erasure commits or rolls
 * back. Either way a row of hers another person's row still requires makes
 * the whole erasure fail, and nothing is kept of it.
 */
async function deleteAuthoredTogether(
  on: TransactionOn,
  userId: string,
  group: ReadonlyArray<readonly [string, AuthoredRows]>
): Promise<ErasedRows> {
  const { tx, dialect } = on
  if (dialect.kind === 'sqlite') {
    await executeRawOn(dialect.kind, tx, sql`PRAGMA defer_foreign_keys = ON`)
    return group.reduce<Promise<ErasedRows>>(
      async (previous, [tableName, columns]) => [
        ...(await previous),
        ...(await deleteAuthored(on, userId, tableName, columns)),
      ],
      Promise.resolve([])
    )
  }
  const deletes = group.filter(([, columns]) => columns.createdBy.length > 0)
  if (deletes.length === 0) return []
  const ctes = sql.join(
    deletes.map(
      ([, columns], index) =>
        sql`${sql.identifier(`erased_${String(index)}`)} AS (DELETE FROM ${sql.identifier(columns.physical)} WHERE ${rowsOfHers(columns, userId)} RETURNING ${columns.hasId ? sql`id::text` : sql`NULL::text`} AS id)`
    ),
    sql`, `
  )
  const selects = sql.join(
    deletes.map(
      (_, index) =>
        sql`SELECT ${index}::int AS step, id FROM ${sql.identifier(`erased_${String(index)}`)}`
    ),
    sql` UNION ALL `
  )
  const rows = await executeRawOn(dialect.kind, tx, sql`WITH ${ctes} ${selects}`)
  return deletes.map(([tableName, { hasId }], index) => ({
    table: tableName,
    ids: hasId ? rows.filter((row) => Number(row['step']) === index).map((row) => row['id']) : [],
  }))
}

/**
 * Delete her rows of one group of tables: a table alone, or the tables of a
 * cycle of links together. Answers the ids it deleted, for the caller to forget
 * what was kept beside them in the same transaction.
 */
export const deleteHerRows = (
  on: TransactionOn,
  userId: string,
  group: ReadonlyArray<readonly [string, AuthoredRows]>
): Promise<ErasedRows> => {
  const [single] = group
  return group.length === 1 && single !== undefined
    ? deleteAuthored(on, userId, single[0], single[1])
    : deleteAuthoredTogether(on, userId, group)
}
