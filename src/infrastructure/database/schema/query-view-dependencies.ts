/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a view written as a query reads, from PostgreSQL's own record of it:
 * the dependencies of the view's rewrite rule in `pg_depend`, one row per
 * relation the query reads and one per column it names. The engine never
 * parses the SQL.
 *
 * One check reads that record, inside the migration transaction, BEFORE the
 * views are dropped: a column an existing view still reads may not be removed
 * or renamed unless the same change rewrites the view's query. Without it the
 * view is dropped, the column goes, and recreating the view fails on a column
 * that no longer exists. PostgreSQL only: SQLite keeps no such record.
 *
 * Also here: the unique index a materialized view naming its key needs.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { executeBlockDdl, refuseBoot } from '../sql/single-statement-execution'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { sqlBackedViews } from '../views/view-generators'
import type { Table } from '@/domain/models/app/tables'

/** One relation or column a view reads, as `pg_depend` records it. */
interface ViewDependency {
  readonly schema: string
  readonly relation: string
  /** `null` for the relation as a whole. */
  readonly column: string | null
}

/** What the view `viewId` (in `public`) reads, from its rewrite rule's dependencies. */
const dependenciesOfView = (
  tx: TransactionLike,
  viewId: string
): Effect.Effect<readonly ViewDependency[], SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT DISTINCT n.nspname AS "schema", c.relname AS "relation", a.attname AS "column"
       FROM pg_rewrite r
       JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid
       JOIN pg_class c ON d.refclassid = 'pg_class'::regclass AND c.oid = d.refobjid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.refobjsubid AND d.refobjsubid > 0
      WHERE r.ev_class = to_regclass($1) AND c.oid <> r.ev_class
      ORDER BY 1, 2, 3`,
    [`public.${quoteSqlIdentifier(viewId)}`]
  ).pipe(Effect.map((rows) => rows as readonly ViewDependency[]))

/** A view written as a query, with its table. */
interface QueryView {
  readonly table: Table
  readonly id: string
  readonly query: string
}

const queryViewsOf = (tables: readonly Table[]): readonly QueryView[] =>
  tables.flatMap((table) =>
    sqlBackedViews(table)
      .filter((view) => typeof view.query === 'string')
      .map((view) => ({ table, id: String(view.id), query: String(view.query) }))
  )

/** A table and its views as the stored snapshot holds them. */
interface StoredTable {
  readonly name?: unknown
  readonly fields?: ReadonlyArray<{ readonly name?: unknown }>
  readonly views?: ReadonlyArray<{ readonly id?: unknown; readonly query?: unknown }>
}

/** The query a view had in the stored snapshot, or `undefined`. */
const previousQueryOf = (previous: readonly StoredTable[], view: QueryView): unknown =>
  previous
    .find((table) => table.name === view.table.name)
    ?.views?.find((stored) => String(stored.id) === view.id)?.query

/**
 * The column a dependency names that the change removes or renames: a field
 * of the table in the stored snapshot that the table no longer declares.
 * `undefined` for anything else (a relation, an engine column, a kept field).
 */
const removedColumn = (
  dependency: ViewDependency,
  previous: readonly StoredTable[],
  tables: readonly Table[]
): { readonly table: string; readonly column: string } | undefined => {
  const { column } = dependency
  if (dependency.schema !== 'public' || column === null) return undefined
  const relation = dependency.relation.replace(/_base$/, '')
  const before = previous.find((table) => sanitizeTableName(String(table.name)) === relation)
  if (before === undefined) return undefined
  const table = String(before.name)
  const wasField = (before.fields ?? []).some((field) => field.name === column)
  const now = tables.find((candidate) => candidate.name === table)
  const isField = (now?.fields ?? []).some((field) => field.name === column)
  return wasField && !isField ? { table, column } : undefined
}

/**
 * Refuse, before any view is dropped, a change that removes or renames a
 * column an existing view's query still reads, when that query is not changed
 * in the same change.
 */
export const refuseRemovedViewColumns = (
  tx: TransactionLike,
  tables: readonly Table[],
  previousSchema: { readonly tables: readonly object[] } | undefined
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect !== 'postgres' || previousSchema === undefined) return
    const previous = previousSchema.tables as readonly StoredTable[]
    for (const view of queryViewsOf(tables)) {
      if (previousQueryOf(previous, view) !== view.query) continue
      const removed = (yield* dependenciesOfView(tx, view.id))
        .map((dependency) => removedColumn(dependency, previous, tables))
        .find((entry) => entry !== undefined)
      if (removed !== undefined) {
        return yield* refuseBoot(
          `The view "${view.id}" reads the column "${removed.column}" of the table "${removed.table}", which this change removes or renames: change the view's query in the same change.`
        )
      }
    }
  })

/**
 * Give each materialized view naming `refresh.key` its unique index on it:
 * PostgreSQL recomputes a view without blocking readers only when one exists.
 */
export const createRefreshKeys = (
  tx: TransactionLike,
  tables: readonly Table[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect !== 'postgres') return
    for (const table of tables) {
      for (const view of sqlBackedViews(table)) {
        const key = view.materialized === true ? view.refresh?.key : undefined
        if (key === undefined || view.query === undefined) continue
        const id = String(view.id)
        const columns = key.map(quoteSqlIdentifier).join(', ')
        yield* executeBlockDdl(
          tx,
          `CREATE UNIQUE INDEX ${quoteSqlIdentifier(`${id}_refresh_key`.slice(0, 63))} ON ${quoteSqlIdentifier(id)} (${columns})`
        )
      }
    }
  })
