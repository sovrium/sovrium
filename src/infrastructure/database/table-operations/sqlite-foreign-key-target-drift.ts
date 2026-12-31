/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import type { LiveTable } from './sqlite-check-drift'

/**
 * Whether an existing SQLite table holds a foreign key naming a relation that is
 * no longer the table holding the rows it references.
 *
 * A table gains or loses a computed field (`count`, `rollup`, `lookup`) by a
 * RENAME between `<name>` and `<name>_base` (Step 5.5). The schema step runs
 * with foreign keys off and `legacy_alter_table` pinned ON on every platform
 * (`applySqlitePragmas`), where a rename rewrites no other table's `REFERENCES`: a table linking to
 * the renamed one keeps naming the old relation — a `<name>_base` that no longer exists, or a
 * `<name>` that is now a view — and every insert into it fails. Only a rebuild rewrites the stored
 * `CREATE TABLE` text, and the rebuild generates the key against the relation the config now
 * implies. Always `false` on PostgreSQL, whose keys follow the renamed table.
 */
export const sqliteForeignKeyTargetsStale = (
  tx: TransactionLike,
  { relation, pendingRelations }: LiveTable
): Effect.Effect<boolean, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect !== 'sqlite') return false
    const rows = yield* executeSQL(
      tx,
      `SELECT DISTINCT fk."table" AS target, m.type AS kind FROM pragma_foreign_key_list($1) AS fk
       LEFT JOIN sqlite_master AS m ON m.name = fk."table"`,
      [relation]
    )
    return (rows as readonly { readonly target: string; readonly kind: unknown }[]).some(
      ({ target, kind }) => kind !== 'table' || pendingRelations?.has(target) === true
    )
  })
