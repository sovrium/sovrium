/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An app index under a name the engine's migration set is about to take, SQLite
 * half, released before that set runs.
 *
 * SQLite keeps one namespace of index names for the whole database. A database
 * synced by an older engine may name the live-rows unique index of a `unique`
 * field `<table>_<field>_key` whatever the engine's own names are, so an app
 * table `inbound_emails` with a unique `automation_message` holds
 * `inbound_emails_automation_message_key`: the name a later engine migration
 * gives the index of `system_inbound_emails`. That migration's `CREATE UNIQUE
 * INDEX` then fails with "index already exists", and the start with it.
 *
 * The app's derived name steps around every engine name
 * (`liveUniqueIndexName`), so the app's index is dropped here, before the
 * migration set, and the schema sync of the same start builds it again under
 * its new name (the catalog reads the field as not yet enforced). Nothing is
 * served in between, and the rows held the rule until the drop, so the rebuild
 * meets no duplicate.
 *
 * Only an index the app derived is released: one whose name is an engine
 * name, a partial index (`WHERE deleted_at IS NULL`), and named exactly
 * `<its table>_<its first column>_key`. The engine's own index of that name
 * sits on its `system_` table and indexes another column, so it never reads as
 * one, and a start that finds nothing to release changes nothing.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { isWarnedEngineRelationName } from '@/domain/models/app/tables/engine-relation-names'
import type { Database } from 'bun:sqlite'

/** One index of the database, as `sqlite_master` and `pragma_index_info` list it. */
export interface SqliteIndexRow {
  readonly name: unknown
  readonly tbl: unknown
  /** The first indexed column; `null` for an expression. */
  readonly col: unknown
  /** The index's `CREATE` text; `null` for one SQLite made for a constraint. */
  readonly sql: unknown
}

const INDEXES = `SELECT m.name AS name, m.tbl_name AS tbl, m.sql AS sql, (SELECT ii.name FROM pragma_index_info(m.name) AS ii WHERE ii.seqno = 0) AS col FROM sqlite_master AS m WHERE m.type = 'index'`

/** Whether `row` is a live-rows unique index the app derived under an engine name. */
const isAppIndexUnderEngineName = (row: SqliteIndexRow): boolean => {
  if (typeof row.name !== 'string' || typeof row.tbl !== 'string') return false
  if (typeof row.col !== 'string' || typeof row.sql !== 'string') return false
  return (
    isWarnedEngineRelationName(row.name) &&
    /\bwhere\b/i.test(row.sql) &&
    row.name.toLowerCase() === `${row.tbl}_${row.col}_key`.toLowerCase()
  )
}

/**
 * The names of the app indexes that hold an engine index name: the ones
 * {@link releaseEngineIndexNames} drops.
 */
export const appIndexesUnderEngineNames = (rows: readonly SqliteIndexRow[]): readonly string[] =>
  rows.filter(isAppIndexUnderEngineName).map((row) => String(row.name))

/** Drop every app index holding an engine index name, and say which. */
export const releaseEngineIndexNames = (client: Database): readonly string[] => {
  const released = appIndexesUnderEngineNames(client.query(INDEXES).all() as SqliteIndexRow[])
  released.forEach((name) => client.exec(`DROP INDEX IF EXISTS ${quoteSqlIdentifier(name)}`))
  return released
}
