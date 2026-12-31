/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { getBaseTableName } from '@/infrastructure/database/lookup/lookup-field-kinds'
import { executeRawOn, executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import { type RawSqlRunner } from './dialect-execute'
import { sqliteSystemTableName } from './dialect-sql'
import { sharedStatementWork, type SharedStatementWork } from './shared-statement-work'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * Dialect-aware schema introspection for the dynamic records/forms CRUD layer.
 *
 * Why this helper exists
 * ----------------------
 * The CRUD layer repeatedly asks the database "does column X exist on table Y"
 * and "list the columns of table Y" — for soft-delete detection, authorship
 * columns, array-column typing, required-field validation, etc.
 *
 * On PostgreSQL those questions are answered by querying `information_schema`.
 * SQLite has no `information_schema`; the equivalent is the `pragma_table_info`
 * table-valued function (and `sqlite_master` for object listings).
 *
 * This module centralizes the per-dialect branch so every CRUD introspection
 * callsite goes through one portable surface and never hand-writes a
 * dialect-specific catalog query.
 *
 * Normalized column shape
 * -----------------------
 * Both dialects are mapped onto {@link IntrospectedColumn}: a column name plus
 * the raw driver-reported type string and a nullability flag. The Postgres arm
 * preserves the historical `data_type` / `is_nullable` values verbatim; the
 * SQLite arm derives them from `pragma_table_info`'s `type` and `notnull`
 * columns.
 */

/** A single column as reported by dialect-aware introspection. */
export interface IntrospectedColumn {
  /** Column name. */
  readonly name: string
  /**
   * Raw driver-reported type string.
   * - PostgreSQL: `information_schema.columns.data_type` (e.g. `text`, `ARRAY`).
   * - SQLite: `pragma_table_info.type` (e.g. `TEXT`, `INTEGER`).
   */
  readonly dataType: string
  /** Whether the column accepts NULL. */
  readonly isNullable: boolean
  /**
   * Raw driver-reported column default, or `null` when none.
   * - PostgreSQL: `information_schema.columns.column_default`.
   * - SQLite: `pragma_table_info.dflt_value`.
   */
  readonly columnDefault: string | null
}

/** PostgreSQL `information_schema.columns` projection used here. */
interface PgColumnRow {
  readonly column_name: string
  readonly data_type: string
  readonly is_nullable: string
  readonly column_default: string | null
}

/** SQLite `pragma_table_xinfo` projection used here. */
interface SqlitePragmaRow {
  readonly name: string
  readonly type: string
  readonly notnull: number
  readonly dflt_value: string | null
}

/** Ask the catalog, uncached: one round-trip per call. */
const readTableColumns = async (
  runner: Readonly<RawSqlRunner>,
  dialect: 'postgres' | 'sqlite',
  tableName: string
): Promise<ReadonlyArray<IntrospectedColumn>> => {
  if (dialect === 'postgres') {
    const rows = await executeRawTypedOn<PgColumnRow>(
      dialect,
      runner,
      sql`SELECT column_name, data_type, is_nullable, column_default
          FROM information_schema.columns
          WHERE table_name = ${tableName}
            AND table_schema = 'public'`
    )
    return rows.map((row) => ({
      name: row.column_name,
      dataType: row.data_type,
      isNullable: row.is_nullable === 'YES',
      columnDefault: row.column_default,
    }))
  }

  // SQLite — a table-valued pragma; bind the table name. `table_xinfo`, not
  // `table_info`: the latter omits GENERATED columns, which is what a formula
  // field is, while `information_schema.columns` lists them on PostgreSQL.
  // `hidden = 1` marks a virtual table's hidden columns (2 and 3 are the
  // generated ones, which are real columns of the row and must be listed).
  const rows = await executeRawTypedOn<SqlitePragmaRow>(
    dialect,
    runner,
    sql`SELECT name, type, "notnull", dflt_value FROM pragma_table_xinfo(${tableName}) WHERE hidden <> 1`
  )
  return rows.map((row) => ({
    name: row.name,
    dataType: row.type,
    isNullable: row.notnull === 0,
    columnDefault: row.dflt_value,
  }))
}

/**
 * The per-process column cache: which columns a table has, as the database
 * answered the first time it was asked.
 *
 * Only the schema initializer and the migrations change a table's columns, and
 * both call {@link resetTableColumnCache} when they finish (the initializer
 * also when it starts), so an entry can only go stale through DDL issued
 * outside Sovrium, which the engine does not support. Without it, every read
 * outside an HTTP request — a scheduled run, a background listener, a resumed
 * run — asked the catalog again on every call.
 *
 * - Forgotten with the client (`db-bun.ts`), so a process serving another
 *   database next (the in-process test harness) never reads an earlier answer.
 * - Holds the in-flight PROMISE, so concurrent first readers share one lookup,
 *   stopped only once every one of them has left.
 * - An EMPTY answer (an unknown table, or a table not created yet, such as a
 *   config-gated one) is never kept: the next caller asks again, so a table
 *   created later is seen as soon as it exists.
 * - A rejected lookup is evicted, so a transient failure is not remembered.
 */
const columnCache = new Map<string, ColumnLookup>()

/**
 * A lookup in the column cache: its answer, whether it has settled, and the
 * shared work its first reader started, which only stops once every reader
 * waiting on it has left (`statement-abandonment.ts`).
 */
interface ColumnLookup {
  readonly columns: Promise<ReadonlyArray<IntrospectedColumn>>
  readonly work: SharedStatementWork
  settled: boolean
}

/**
 * Forget every cached column list. Called by the schema initializer (before
 * and after it runs) and by the migrations (after they run): the only writers
 * that change a table's columns.
 */
export const resetTableColumnCache = (): void => {
  columnCache.clear()
}

/** Run `effect` — DDL that may change columns — with the column cache reset before and after. */
export const withFreshTableColumns = <A, E, R>(
  effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  Effect.sync(resetTableColumnCache).pipe(
    Effect.andThen(effect),
    Effect.ensuring(Effect.sync(resetTableColumnCache))
  )

/**
 * List every column of `tableName` with its name, type, and nullability.
 *
 * Answered from the per-process column cache after the first lookup (see
 * {@link resetTableColumnCache}).
 *
 * The table name is bound as a query parameter on both dialects — SQLite's
 * `pragma_table_info(?)` accepts a bind, and Postgres binds it into the
 * `information_schema` predicate — so this is injection-safe even without a
 * pre-validated identifier.
 *
 * @param runner - the `db` facade or a `tx` transaction handle
 * @param tableName - the table to introspect
 * @returns one {@link IntrospectedColumn} per column (empty if the table is unknown)
 */
export const listTableColumns = (
  dialect: DatabaseDialect,
  runner: Readonly<RawSqlRunner>,
  tableName: string
): Promise<ReadonlyArray<IntrospectedColumn>> => {
  const key = `${dialect}\u0000${tableName}`
  const hit = columnCache.get(key)
  if (hit !== undefined && (hit.settled || !hit.work.abandoned())) {
    if (!hit.settled) hit.work.join()
    return hit.columns
  }

  // Shared by every concurrent first reader: it stops only once all of them left.
  const work = sharedStatementWork()
  work.join()
  const pending = work.run(() => readTableColumns(runner, dialect, tableName))
  const lookup: ColumnLookup = { columns: pending, work, settled: false }
  columnCache.set(key, lookup)
  pending.then(
    (columns) => {
      lookup.settled = true
      if (columns.length === 0 && columnCache.get(key) === lookup) columnCache.delete(key)
    },
    () => {
      lookup.settled = true
      if (columnCache.get(key) === lookup) columnCache.delete(key)
    }
  )
  return pending
}

/**
 * Resolve which of `columnNames` exist on `tableName`.
 *
 * Replaces the dialect-specific `SELECT column_name FROM information_schema.columns
 * WHERE … AND column_name IN (…)` probes scattered across the CRUD layer.
 *
 * @returns the subset of `columnNames` that exist, as a `Set`
 */
export const getExistingColumnNames = async (
  dialect: DatabaseDialect,
  runner: Readonly<RawSqlRunner>,
  tableName: string,
  columnNames: ReadonlyArray<string>
): Promise<ReadonlySet<string>> => {
  if (columnNames.length === 0) return new Set()
  const wanted = new Set(columnNames)
  const columns = await listTableColumns(dialect, runner, tableName)
  return new Set(columns.map((c) => c.name).filter((name) => wanted.has(name)))
}

/**
 * The relation holding the rows of `relation`, as the catalogue says: the base
 * table when `relation` is the view of a table with a computed field, else
 * itself. A view hands a write to its base table row by row, so a statement
 * that must reach all its rows before the links between them are checked is
 * made on this relation.
 */
export const physicalRelationOn = async (
  dialect: DatabaseDialect,
  runner: Readonly<RawSqlRunner>,
  relation: string
): Promise<string> => {
  const views = await executeRawOn(
    dialect,
    runner,
    dialect === 'postgres'
      ? sql`SELECT 1 AS present FROM pg_class
            WHERE relkind = 'v' AND relnamespace = current_schema()::regnamespace AND relname = ${relation}`
      : sql`SELECT 1 AS present FROM sqlite_master WHERE type = 'view' AND name = ${relation}`
  )
  return views.length > 0 ? getBaseTableName(relation) : relation
}

/**
 * Whether the `system`-namespaced table `name` exists in the database.
 *
 * Some `system` tables are **config-gated**: `user_access` is only materialized
 * when `auth.scopeTables` is declared, `comment_read_state` only when a table
 * opts into `comments.readTracking` (`ensureConditionalSystemTables`). Code that
 * must touch one of those tables unconditionally — the GDPR erasure sweep, which
 * runs inside a single transaction for every app — needs to ask first: a
 * `DELETE FROM` against a table that was never created aborts the transaction and
 * takes the whole erasure down with it.
 *
 * `listTableColumns` cannot answer this: its Postgres arm is pinned to
 * `table_schema = 'public'`, where no `system` table lives.
 *
 * @param runner - the `db` facade or a `tx` transaction handle
 * @param name - the bare system table name (`user_access`, …)
 * @returns `true` if the table exists
 */
export const systemTableExists = async (
  dialect: DatabaseDialect,
  runner: Readonly<RawSqlRunner>,
  name: string
): Promise<boolean> => {
  const rows =
    dialect === 'postgres'
      ? await executeRawOn(
          dialect,
          runner,
          sql`SELECT 1 AS present FROM information_schema.tables
              WHERE table_schema = 'system' AND table_name = ${name} LIMIT 1`
        )
      : await executeRawOn(
          dialect,
          runner,
          sql`SELECT 1 AS present FROM sqlite_master
              WHERE type = 'table' AND name = ${sqliteSystemTableName(name)} LIMIT 1`
        )

  return (rows as readonly unknown[]).length > 0
}

/**
 * Whether `columnName` exists on `tableName`.
 *
 * @returns `true` if the column exists
 */
export const columnExists = async (
  dialect: DatabaseDialect,
  runner: Readonly<RawSqlRunner>,
  tableName: string,
  columnName: string
): Promise<boolean> =>
  (await getExistingColumnNames(dialect, runner, tableName, [columnName])).has(columnName)
