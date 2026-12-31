/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { listNamesUser } from './account-purge-user-lists'
import type { TransactionOn } from './drizzle/layer'

/**
 * The run scrub's side of a table keyed by several fields, which has no `id`.
 * No run reference names one of its records, since a reference to one record
 * always carries an `id`; but a run that read the whole table (a `'*'`
 * reference) read her rows too. So a table holding a row that names her stays
 * in the scrub's record map, with no ids, and its whole-table references are
 * still found.
 */

/**
 * Whether `table` holds a row any of `columns` names `userId` in, or any of
 * its several-person `lists` lists her among others.
 */
export const holdsRowNaming = async (
  { tx, dialect }: TransactionOn,
  table: string,
  columns: { readonly naming: readonly string[]; readonly lists: readonly string[] },
  userId: string
): Promise<boolean> => {
  const conditions = [
    ...columns.naming.map((column) => sql`CAST(${sql.identifier(column)} AS TEXT) = ${userId}`),
    ...columns.lists.map((column) => listNamesUser(dialect, column, userId)),
  ]
  if (conditions.length === 0) return false
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT 1 AS hit FROM ${sql.identifier(table)} WHERE ${sql.join(conditions, sql` OR `)} LIMIT 1`
  )
  return rows.length > 0
}

/** `records`, with each of `tables` present, and no id added. */
export const withWholeTables = (
  records: ReadonlyMap<string, ReadonlySet<string>>,
  tables: readonly string[]
): ReadonlyMap<string, ReadonlySet<string>> =>
  tables.reduce<ReadonlyMap<string, ReadonlySet<string>>>(
    (acc, table) => new Map([...acc, [table, acc.get(table) ?? new Set<string>()]]),
    records
  )
