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
 * An "added on" or "changed on" field that only repeats the record's own date
 * holds nothing of its own either.
 *
 * Read in the migration's own transaction, every record counted, a deleted one
 * included (it can be restored with its values). Only the drops the migration
 * would refuse are read, so a migration that drops nothing, or a table that
 * allows destructive changes, costs no query. A column the read fails on is not
 * empty: the guard then refuses the drop.
 *
 * A column SQLite itself generates counts as empty too when an earlier version
 * left it behind under a field now worked out another way: nobody ever typed
 * into it, and what it shows is what its old formula gives. So does the column of
 * a formula a stored field takes the place of, when `formula-results.ts` found
 * that it holds only what the formula works out.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { executeSQL, type TransactionLike } from '../sql/sql-execution'
import { planColumnChanges, recordedFieldsOf, type ColumnChangeInputs } from './column-change-plan'
import { ROW_DATE_OF_TYPE } from './row-dates'
import { mayHideRows } from './unseen-rows'

/**
 * Whether no record of `relation` holds a value of its own in `column`: none at
 * all, or none but the one its `rowDate` column holds; `false` when it cannot
 * be read, or when PostgreSQL may hide records from this user.
 */
export const holdsNoValue = (
  tx: TransactionLike,
  relation: string,
  column: string,
  rowDate?: string
): Effect.Effect<boolean, never> =>
  executeSQL(
    tx,
    `SELECT 1 AS held FROM ${quoteSqlIdentifier(relation)} WHERE ${quoteSqlIdentifier(column)} IS NOT NULL` +
      `${rowDate === undefined ? '' : ` AND ${quoteSqlIdentifier(column)} IS DISTINCT FROM ${quoteSqlIdentifier(rowDate)}`} LIMIT 1`
  ).pipe(
    Effect.flatMap((rows) =>
      rows.length > 0
        ? Effect.succeed(false)
        : mayHideRows(tx, relation).pipe(Effect.map((hidden) => !hidden))
    ),
    Effect.tapCause((cause) =>
      Effect.logWarning('A dropped column could not be read; it counts as holding values', cause)
    ),
    Effect.orElseSucceed(() => false)
  )

/** The generated columns of a table, as each engine's catalog tells them. */
const GENERATED_COLUMN_SQL = {
  sqlite: `SELECT 1 AS generated FROM pragma_table_xinfo($1) WHERE name = $2 AND hidden IN (2, 3)`,
  postgres: `SELECT 1 AS generated FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE c.relname = $1 AND pg_table_is_visible(c.oid) AND a.attname = $2 AND a.attgenerated <> ''`,
} as const

/** Whether the database generates `column` itself (`GENERATED ALWAYS AS`); `false` when it cannot be read. */
export const isGeneratedColumn = (
  tx: TransactionLike,
  relation: string,
  column: string
): Effect.Effect<boolean, never> =>
  executeSQL(tx, GENERATED_COLUMN_SQL[tx.dialect], [relation, column]).pipe(
    Effect.map((rows) => rows.length > 0),
    Effect.tapCause((cause) =>
      Effect.logWarning('A column could not be read; it counts as typed', cause)
    ),
    Effect.orElseSucceed(() => false)
  )

/**
 * The columns `table` would drop that no record holds a value in, for
 * `generateAlterTableStatements`' `emptyColumns`.
 */
export const findEmptyColumnDrops = (
  params: Omit<ColumnChangeInputs, 'physicalTableName'> & {
    readonly tx: TransactionLike
    /** The relation holding the rows today. */
    readonly source: string
  }
): Effect.Effect<ReadonlySet<string>, never> => {
  const { tx, source } = params
  if (params.table.allowDestructive === true) return Effect.succeed(new Set())
  const { columnsToDrop, leaving } = planColumnChanges({
    ...params,
    dialect: tx.dialect,
    physicalTableName: source,
  })
  const recorded = new Map(recordedFieldsOf(params)?.map((field) => [field.name, field.type]))
  const rowDateOf = (column: string): string | undefined => {
    const rowDate = ROW_DATE_OF_TYPE[String(recorded.get(column))]
    return rowDate !== undefined && params.existingColumns.has(rowDate) ? rowDate : undefined
  }
  const holdsNothingTyped = (column: string): Effect.Effect<boolean, never> =>
    Effect.gen(function* () {
      if (params.workedOut?.has(column) === true) return true
      const leftBehind = tx.dialect === 'sqlite' && leaving.get(column)?.kind === 'left-behind'
      if (leftBehind && (yield* isGeneratedColumn(tx, source, column))) return true
      return yield* holdsNoValue(tx, source, column, rowDateOf(column))
    })
  return Effect.forEach(columnsToDrop, (column) =>
    holdsNothingTyped(column).pipe(Effect.map((empty) => (empty ? [column] : [])))
  ).pipe(Effect.map((found) => new Set(found.flat())))
}
