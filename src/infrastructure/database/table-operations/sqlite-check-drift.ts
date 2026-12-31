/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { diffCheckClauses } from '@/domain/kernel/sql/sql-check-clauses'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { logDebug } from '@/infrastructure/logging/logger'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { generateTableConstraints } from '../sql/sql-generators'
import type { Table } from '@/domain/models/app/tables'

/**
 * SQLite cannot add, drop or replace a CHECK constraint on an existing table:
 * the rule lives in the CREATE TABLE text, and only a rebuild rewrites it. So
 * an edit that reaches the table through `ALTER TABLE … ADD / RENAME COLUMN`
 * — a field added or renamed — leaves every CHECK as it was, while the schema
 * snapshot records the new config. A new single-select option would then be
 * refused on that table for good, the next boot seeing nothing left to change.
 *
 * The question is therefore asked of the DATABASE, not of the snapshot: does
 * the live table enforce the CHECK clauses its definition declares? The
 * clauses compare without their constraint names (see `extractCheckClauses`),
 * so a table rebuilt under a temp-scoped name, or a renamed column's rule,
 * reads as current once its clauses are.
 */

/** The CHECK-bearing part of a table's SQLite DDL, as `generateCreateTableSQL` emits it. */
const declaredConstraintDdl = (table: Table): string =>
  generateTableConstraints(table, 'sqlite', undefined, true).join(',\n')

/** Whether `liveDdl`, a table's stored CREATE TABLE text, enforces other CHECK rules than `table` declares. */
const checkClausesStale = (table: Table, liveDdl: string): boolean => {
  const { missing, unexpected } = diffCheckClauses(liveDdl, declaredConstraintDdl(table))
  return missing.length > 0 || unexpected.length > 0
}

/** `name → CREATE TABLE text` from rows of `sqlite_master` holding `name` and `sql`. */
const tableDdlByName = (rows: readonly unknown[]): ReadonlyMap<string, string> =>
  new Map(
    rows.flatMap((row) => {
      const { name, sql } = row as { readonly name?: unknown; readonly sql?: unknown }
      return typeof name === 'string' && typeof sql === 'string' ? [[name, sql] as const] : []
    })
  )

/**
 * The first declared table whose live CHECK clauses are stale, or `undefined`.
 * A table the database does not hold yet is not stale: creating it is the
 * migration's ordinary work.
 */
const findTableWithStaleChecks = (
  tables: readonly Table[],
  liveDdl: ReadonlyMap<string, string>
): string | undefined =>
  tables.find((table) => {
    const ddl = liveDdl.get(getPhysicalTableName(table))
    return ddl !== undefined && checkClausesStale(table, ddl)
  })?.name

/**
 * Whether every SQLite table enforces the CHECK clauses its definition declares
 * — the boot's fast-path probe. An earlier boot that added or renamed a field
 * with `ALTER TABLE` in the same edit as a new single-select option left the
 * old CHECK in place and stored the new checksum; without this probe such a
 * database would skip the migration on every boot and keep refusing the
 * option. `query` runs one statement on a SQLite connection.
 */
export const sqliteCheckClausesCurrent = async (
  query: (sql: string) => Promise<readonly unknown[]>,
  tables: readonly Table[]
): Promise<boolean> => {
  const rows = await query(`SELECT name, sql FROM sqlite_master WHERE type = 'table'`)
  const stale = findTableWithStaleChecks(tables, tableDdlByName(rows))
  if (stale === undefined) return true
  logDebug(
    '[schema] checksum matches but a table does not enforce the CHECK rules it declares — full migration',
    { table: stale }
  )
  return false
}

/** A quoted string, a quoted identifier, or a bare word: what a rename can meet in DDL. */
const TOKEN = /'(?:[^']|'')*'|"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$]*/g

/**
 * `ddl` as SQLite leaves it once each `old → new` column rename has run: every
 * place that names the column takes the new name, spelled as the rename spells
 * it, and a quoted one stays quoted. A text value is never a name.
 */
export const ddlAfterRenames = (ddl: string, renames: ReadonlyMap<string, string>): string =>
  renames.size === 0
    ? ddl
    : ddl.replace(TOKEN, (token) => {
        if (token.startsWith("'")) return token
        const quoted = token.startsWith('"')
        const to = renames.get(quoted ? token.slice(1, -1).replaceAll('""', '"') : token)
        if (to === undefined) return token
        return quoted ? `"${to.replaceAll('"', '""')}"` : quoteSqlIdentifier(to)
      })

/** Where to read a table that may not stand as the migration will leave it. */
export interface LiveTable {
  /** The relation that holds the rows today. */
  readonly relation: string
  /** The column renames the migration has still to run. */
  readonly pendingRenames: ReadonlyMap<string, string>
  /** The relations the migration has still to rename, under the name they have today. */
  readonly pendingRelations?: ReadonlySet<string> | undefined
}

/**
 * Whether an existing SQLite table must be rebuilt for its CHECK clauses to
 * match its definition. Always `false` on PostgreSQL, where
 * `syncCheckConstraints` replaces each CHECK in place.
 */
export const sqliteCheckClausesStale = (
  tx: TransactionLike,
  table: Table,
  live: LiveTable
): Effect.Effect<boolean, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect !== 'sqlite') return false
    const rows = yield* executeSQL(
      tx,
      `SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name = $1`,
      [live.relation]
    )
    const ddl = tableDdlByName(rows).get(live.relation)
    return ddl !== undefined && checkClausesStale(table, ddlAfterRenames(ddl, live.pendingRenames))
  })
