/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The columns a migration may drop without `allowDestructive`: those no record
 * holds a value in. Dropping one loses nothing, so it needs no consent, as an
 * empty obsolete table drops without asking (`dropObsoleteTables`): removing a
 * detail nobody filled in, or undoing one just added, must not wedge the app.
 *
 * Read in the migration's own transaction, every record counted, a deleted one
 * included (it can be restored with its values). Only the drops the migration
 * would refuse are read, so a migration that drops nothing, or a table that
 * allows destructive changes, costs no query. A column the read fails on is not
 * empty: the guard then refuses as before.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { executeSQL, type TransactionLike } from '../sql/sql-execution'
import { computeIdProtection, planColumnChanges } from './migration-statements'
import type { ExistingColumnInfo } from './column-detection'
import type { Table } from '@/domain/models/app/tables'

/** Whether no record of `relation` holds a value in `column`; `false` when it cannot be read. */
const holdsNoValue = (
  tx: TransactionLike,
  relation: string,
  column: string
): Effect.Effect<boolean, never> =>
  executeSQL(
    tx,
    `SELECT 1 AS held FROM ${quoteSqlIdentifier(relation)} WHERE ${quoteSqlIdentifier(column)} IS NOT NULL LIMIT 1`
  ).pipe(
    Effect.map((rows) => rows.length === 0),
    Effect.tapCause((cause) =>
      Effect.logWarning('A dropped column could not be read; it counts as holding values', cause)
    ),
    Effect.orElseSucceed(() => false)
  )

/**
 * The columns `table` would drop that no record holds a value in, for
 * `generateAlterTableStatements`' `emptyColumns`.
 */
export const findEmptyColumnDrops = (params: {
  readonly tx: TransactionLike
  readonly table: Table
  readonly existingColumns: ReadonlyMap<string, ExistingColumnInfo>
  readonly previousSchema?: { readonly tables: readonly object[] } | undefined
  /** The relation holding the rows today. */
  readonly source: string
}): Effect.Effect<ReadonlySet<string>, never> => {
  const { tx, table, existingColumns, previousSchema, source } = params
  if (table.allowDestructive === true) return Effect.succeed(new Set())
  const { columnsToDrop } = planColumnChanges({
    table,
    existingColumns,
    shouldProtectIdColumn: computeIdProtection(table).shouldProtectIdColumn,
    physicalTableName: source,
    ...(previousSchema === undefined ? {} : { previousSchema }),
  })
  return Effect.forEach(columnsToDrop, (column) =>
    holdsNoValue(tx, source, column).pipe(Effect.map((empty) => (empty ? [column] : [])))
  ).pipe(Effect.map((found) => new Set(found.flat())))
}
