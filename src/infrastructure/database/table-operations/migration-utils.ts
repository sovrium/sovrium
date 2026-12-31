/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { withKeptCellColorsColumn } from '@/domain/models/app/tables/cell-colors-service'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { runTableDdl } from '../schema/config-sql-statements'
import { executeSQL, SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { sqliteTranslatableCopyExpressions } from '../sql/sql-translatable-columns'
import {
  columnsToCopy,
  copyExpression,
  fetchColumnInfo,
  filledExpression,
  type NewColumnInfo,
} from './column-copies'
import { authorlessColumns, type TableDdlOptions } from './create-table-sql'
import { buildTempTableDDL, type ScopedConstraint } from './scratch-table-ddl'
import {
  planHandMadeReplay,
  readHandMadeObjects,
  replayHandMadeObjects,
} from './sqlite-hand-made-objects'
import type { LiveColumns, RebuildColumns } from './rebuild-columns'
import type { ColumnCopies } from './value-change-copies'
import type { Table } from '@/domain/models/app/tables'

interface CopyDataParams {
  readonly tx: TransactionLike
  readonly tempTableName: string
  readonly physicalTableName: string
  readonly commonColumns: readonly string[]
  readonly newColumnInfo: ReadonlyMap<string, NewColumnInfo>
  /** Columns copied through an expression of their own: a translatable field turned on or off. */
  readonly conversions?: ReadonlyMap<string, string>
  /** Columns whose values the migration rewrites. */
  readonly copies?: ColumnCopies
}

/**
 * Copy data and reset SERIAL sequences for migration
 */
export const copyDataAndResetSequences = (
  params: CopyDataParams
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, tempTableName, physicalTableName, commonColumns, newColumnInfo } = params
    if (commonColumns.length === 0) return

    const columnList = commonColumns.map((column) => quoteSqlIdentifier(column)).join(', ')
    const selectList = commonColumns
      .map(
        (column) =>
          params.copies?.get(column)?.(filledExpression(newColumnInfo.get(column))) ??
          params.conversions?.get(column) ??
          copyExpression(column, newColumnInfo.get(column))
      )
      .join(', ')
    yield* executeSQL(
      tx,
      `INSERT INTO ${tempTableName} (${columnList}) SELECT ${selectList} FROM ${physicalTableName}`
    )

    // Carry each id counter past the largest id it ever issued, not the largest
    // id left: an id is never issued twice, even one deleted for good.
    if (tx.dialect === 'sqlite')
      return yield* carrySqliteSequence(tx, physicalTableName, tempTableName)
    const serialColumns = commonColumns.filter((col) =>
      newColumnInfo.get(col)?.columnDefault?.includes('nextval')
    )
    yield* Effect.forEach(serialColumns, (col) =>
      executeSQL(
        tx,
        `SELECT setval(pg_get_serial_sequence('${tempTableName}', '${col}'), GREATEST(COALESCE((SELECT MAX(${quoteSqlIdentifier(col)}) FROM ${tempTableName}), 1), COALESCE(pg_sequence_last_value(pg_get_serial_sequence('${physicalTableName}', '${col}')::regclass), 1)), true)`
      )
    )
  })

/**
 * SQLite: give `to` the `AUTOINCREMENT` counter of `from` when it is higher.
 * The copy leaves `to`'s counter at the largest id copied, so the id of a
 * record deleted for good would be issued again.
 */
const carrySqliteSequence = (
  tx: TransactionLike,
  from: string,
  to: string
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const kept = yield* executeSQL(
      tx,
      `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'`
    )
    if (kept.length === 0) return
    yield* executeSQL(
      tx,
      `UPDATE sqlite_sequence SET seq = (SELECT MAX(seq) FROM sqlite_sequence WHERE name IN ($1, $2)) WHERE name = $2`,
      [from, to]
    )
    yield* executeSQL(
      tx,
      `INSERT INTO sqlite_sequence (name, seq) SELECT $2, seq FROM sqlite_sequence WHERE name = $1 AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = $2)`,
      [from, to]
    )
  })

/**
 * Finalize table recreation by dropping the old table and renaming the temp
 * table.
 *
 * Dialect-aware:
 * - `DROP TABLE … CASCADE` — `CASCADE` keyword is PG-only; SQLite drops
 *   without it (FK semantics governed by `PRAGMA foreign_keys = ON`).
 * - The constraint renames are PG-only. The temp CREATE scoped every
 *   table-prefixed constraint name to `${tempTableName}_…` (see
 *   {@link buildTempTableDDL}) and Postgres auto-named the primary key
 *   `${tempTableName}_pkey`; renaming the table does NOT rename its
 *   constraints. Each scoped name goes back to EXACTLY the name the generator
 *   emitted — required so `syncUniqueConstraints` (which probes by the
 *   canonical `${table}_${col}_key` name) does not add a DUPLICATE unique
 *   constraint, and so a later recreate does not collide again. A view-backed
 *   table keeps its rows in `<name>_base` but its constraints are named after
 *   `<name>`, so one shared prefix cannot restore both; the list can. What is
 *   left under the temp prefix — the auto-named primary key — takes the
 *   physical table's prefix, as the initial CREATE would have named it.
 *   SQLite's `ALTER TABLE … RENAME TO …` already carries indexes/constraints
 *   with the new table name (and SQLite cannot rename constraints
 *   separately), so the renames are skipped on SQLite.
 */
const finalizeTableRecreation = (
  tx: TransactionLike,
  physicalTableName: string,
  tempTableName: string,
  scopedConstraints: readonly ScopedConstraint[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const cascadeSuffix = tx.dialect === 'sqlite' ? '' : ' CASCADE'
    yield* executeSQL(tx, `DROP TABLE ${physicalTableName}${cascadeSuffix}`)
    yield* executeSQL(tx, `ALTER TABLE ${tempTableName} RENAME TO ${physicalTableName}`)
    if (tx.dialect === 'sqlite') return
    yield* Effect.forEach(
      scopedConstraints,
      ({ canonical, scoped }) =>
        executeSQL(
          tx,
          `ALTER TABLE ${physicalTableName} RENAME CONSTRAINT ${scoped} TO ${canonical}`
        ),
      { discard: true }
    )
    yield* executeSQL(
      tx,
      `DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = '${physicalTableName}'::regclass
      AND position('${tempTableName}_' in conname) = 1
  LOOP
    EXECUTE format(
      'ALTER TABLE ${physicalTableName} RENAME CONSTRAINT %I TO %I',
      r.conname,
      replace(r.conname, '${tempTableName}_', '${physicalTableName}_')
    );
  END LOOP;
END $$`
    )
  })

/**
 * Why a rebuild that would carry NO column of a populated table must stop.
 *
 * Every table has `id` and the timestamp columns, so an empty intersection does
 * not mean "nothing to keep": it means the columns were read from the wrong
 * relation (`Report Requests` instead of `report_requests`). The copy is the
 * only thing standing between the rows and the `DROP TABLE` that follows, so
 * with nothing to copy the rebuild refuses rather than deleting them. An empty
 * table has nothing to lose and rebuilds. `undefined` means proceed.
 */
export const emptyCopyRefusal = (
  tableName: string,
  physicalTableName: string,
  rows: number
): string | undefined =>
  rows === 0
    ? undefined
    : `Refusing to rebuild table ${tableName}: none of the columns of ${physicalTableName} ` +
      `carry over to the rebuilt table, so its ${rows} ${rows === 1 ? 'row' : 'rows'} would be ` +
      `deleted. The rebuild stopped before the original table was dropped.`

/** Stop a rebuild that would copy nothing out of a table that holds rows. */
const guardEmptyCopy = (
  tx: TransactionLike,
  tableName: string,
  physicalTableName: string
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const counted = yield* executeSQL(tx, `SELECT COUNT(*) AS count FROM ${physicalTableName}`)
    const rows = Number((counted as readonly { count: unknown }[])[0]?.count ?? 0)
    const refusal = emptyCopyRefusal(tableName, physicalTableName, rows)
    if (refusal !== undefined) return yield* new SQLExecutionError({ message: refusal })
  })

/** One table's rebuild: the table, its settled columns, and what its DDL needs. */
type RebuildOptions = TableDdlOptions & {
  readonly tx: TransactionLike
  readonly table: Table
  readonly columns: RebuildColumns
  /** The columns whose values the migration rewrites (`value-change-copies.ts`). */
  readonly copies?: ColumnCopies | undefined
}

/** The temp table; one that stopped keeping hand colours keeps their column, unread. */
const scratchTableDdl = (
  options: RebuildOptions & { readonly existingColumns: LiveColumns },
  names: { readonly physicalTableName: string; readonly tempTableName: string }
) =>
  Effect.try({
    try: () => {
      const { table, existingColumns } = options
      const kept = withKeptCellColorsColumn(table, existingColumns)
      return buildTempTableDDL(kept, names.physicalTableName, names.tempTableName, {
        ...options,
        authorless: authorlessColumns(table, existingColumns),
      })
    },
    catch: (error) =>
      new SQLExecutionError({
        message: `Failed to generate CREATE TABLE DDL for migration: ${String(error)}`,
        cause: error,
      }),
  })

/**
 * Recreate table with data preservation when schema changes are incompatible with ALTER TABLE
 * Used when primary key type changes or other incompatible schema modifications occur
 *
 * On SQLite, dropping the original table drops every index and trigger on it.
 * The engine recreates its own afterwards; the ones an operator made by hand
 * are read first and replayed after the swap, less those naming a column the
 * rebuilt table no longer has (`sqlite-hand-made-objects.ts`).
 *
 * The copy matches columns BY NAME, so it is only right once the edit's renames
 * have run and its removals were judged: `columns` is a type only those steps
 * make. A migration calls `rebuildTable`, never this.
 */
export const recreateTableWithDataEffect = (
  options: RebuildOptions
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table } = options
    const { live, removed } = options.columns
    const existingColumns = new Map([...live].filter(([name]) => !removed.has(name)))
    const physicalTableName = getPhysicalTableName(table)
    const tempTableName = `${physicalTableName}_migration_temp`
    const handMade =
      tx.dialect === 'sqlite' ? yield* readHandMadeObjects(tx, table, physicalTableName) : []
    const conversions =
      tx.dialect === 'sqlite'
        ? yield* sqliteTranslatableCopyExpressions(tx, table, physicalTableName)
        : undefined

    const { ddl: createTableSQL, scopedConstraints } = yield* scratchTableDdl(
      { ...options, existingColumns },
      { physicalTableName, tempTableName }
    )
    yield* runTableDdl(tx, table, [createTableSQL])

    // Copy every column the two tables share: as it is when its type is
    // unchanged, through its conversion when it changed (PostgreSQL).
    const newColumnInfo = yield* fetchColumnInfo(tx, tempTableName)
    const { retyped, commonColumns } = columnsToCopy({
      ...options,
      existingColumns,
      newColumnInfo,
      translatableBefore: options.columns.translatableBefore,
    })
    if (commonColumns.length === 0) yield* guardEmptyCopy(tx, table.name, physicalTableName)
    const copyConversions = conversions ?? retyped
    yield* copyDataAndResetSequences({
      tx,
      tempTableName,
      physicalTableName,
      commonColumns,
      newColumnInfo,
      ...(options.copies === undefined ? {} : { copies: options.copies }),
      ...(copyConversions === undefined ? {} : { conversions: copyConversions }),
    })

    // Finalize by dropping old table and renaming temp table
    yield* finalizeTableRecreation(tx, physicalTableName, tempTableName, scopedConstraints)

    if (handMade.length === 0) return
    const removedColumns = [...live.keys()].filter((column) => !newColumnInfo.has(column))
    yield* replayHandMadeObjects(tx, table.name, planHandMadeReplay(handMade, removedColumns))
  })
