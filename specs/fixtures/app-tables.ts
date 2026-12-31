/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Empty every table the app itself owns, keeping the tables.
 *
 * For a multi-step spec that boots an UNRELATED config against the database an
 * earlier step populated. A boot never drops a table that still holds rows once
 * the config stops declaring it — it refuses and names the table — so a step
 * whose subject is not that refusal clears the earlier step's rows first and
 * lets the boot drop the now-empty tables as it always did. The refusal itself
 * is pinned by `MIGRATION-ERROR-011`, never by accident.
 *
 * Engine-owned tables are left alone: on Postgres they live outside `public`,
 * and on SQLite they carry the `auth_` / `system_` prefixes or are drizzle's own
 * journal.
 */

import { defaultDialect } from './default-database'
import type { DatabaseDialect } from './dialect-parameterize'
import type { ExecuteQueryFn } from './types'

export const emptyAppTables = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect = defaultDialect()
): Promise<void> => {
  if (dialect === 'postgres') {
    const listed = await executeQuery(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    )
    const names = listed.rows.map((row) => `"${String(row['tablename']).replaceAll('"', '""')}"`)
    if (names.length > 0) await executeQuery(`TRUNCATE TABLE ${names.join(', ')} CASCADE`)
    return
  }
  const listed = await executeQuery(
    `SELECT name, sql FROM sqlite_master
     WHERE type = 'table'
       AND name NOT LIKE 'sqlite_%'
       AND name NOT LIKE 'auth_%'
       AND name NOT LIKE 'system_%'
       AND name <> '__drizzle_migrations'`
  )
  const rows = listed.rows as readonly { name: string; sql: string | null }[]
  // A virtual table (the command palette's FTS index) and its shadow tables are
  // engine-managed search structures, not app data — and SQLite refuses a
  // direct write to a shadow table.
  const virtual = rows
    .filter((row) => /^CREATE VIRTUAL TABLE/i.test(row.sql ?? ''))
    .map((row) => row.name)
  const names = rows
    .map((row) => row.name)
    .filter((name) => !virtual.some((vt) => name === vt || name.startsWith(`${vt}_`)))
  if (names.length === 0) return
  // One connection for the whole batch, with foreign keys off, so the order the
  // catalog lists the tables in cannot trip a parent-before-child delete.
  await executeQuery([
    'PRAGMA foreign_keys = OFF',
    ...names.map((name) => `DELETE FROM "${name.replaceAll('"', '""')}"`),
  ])
}
