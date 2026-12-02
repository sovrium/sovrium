/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The audit trail's move out of the app's namespace, SQLite half.
 *
 * The engine kept the operator's audit trail in a table named `audit_log`,
 * beside the tables an app declares and under a name nothing reserved. An app
 * that declared a table of that name took it, and every entry written
 * afterwards was dropped. The trail now lives in the engine's own namespace
 * (`system.audit_log` on PostgreSQL, `system_audit_log` on SQLite), which no
 * app table can enter, and the name `audit_log` is the author's to use.
 *
 * An appended migration creates the new table on both engines. On PostgreSQL
 * the same migration carries the entries across, inside a `DO` block that reads
 * the old table's shape. SQLite's SQL cannot branch on a table's shape, so its
 * half is this step, run after the migration set on every start:
 *
 * - the table found under the old name IS the trail ({@link isAuditTrailShape}):
 *   its entries are carried into the new table and it is dropped, in one
 *   transaction. The next start finds no such table and does nothing;
 * - it is anything else: a table the app declared (on a version that let the
 *   app take the name, or since). It is the app's and is left as it stands.
 *   The entries such an instance failed to write were never stored, so there
 *   is nothing to carry and the trail starts empty in its new place.
 *
 * The same reading tells a SQLite backup taken before the move where its
 * `audit_log` rows go when it is restored into PostgreSQL
 * (`sqlite-to-postgres-copy.ts`).
 */

/** The name the trail was kept under, on both engines, before it moved. */
export const LEGACY_AUDIT_TRAIL_TABLE = 'audit_log'

/** Every column of the trail, as both engines name them. */
export const AUDIT_TRAIL_COLUMNS = [
  'id',
  'created_at',
  'action',
  'actor_id',
  'actor_type',
  'actor_role',
  'actor_email',
  'resource_type',
  'resource_id',
  'resource_name',
  'severity',
  'result',
  'transport',
  'metadata',
] as const

/** One column of a table, as `PRAGMA table_info` describes it. */
export interface TableColumnShape {
  readonly name: string
  readonly type: string
}

/**
 * Whether a table found under the trail's old name IS the trail, told by its
 * shape alone: exactly the trail's columns, none missing and none added, its
 * `id` a text. A table an app declares never has that shape: its `id` is a
 * number the engine issues, and a table the app took over from the trail holds
 * the app's own fields. Anything in doubt is the app's, and is kept.
 */
export const isAuditTrailShape = (columns: readonly TableColumnShape[]): boolean => {
  const names = new Set(columns.map((column) => column.name))
  return (
    columns.length === AUDIT_TRAIL_COLUMNS.length &&
    AUDIT_TRAIL_COLUMNS.every((name) => names.has(name)) &&
    columns.some((column) => column.name === 'id' && column.type.toLowerCase() === 'text')
  )
}

/** The part of a `bun:sqlite` database this step uses. */
export interface RelocationClient {
  readonly query: (sql: string) => { readonly all: () => readonly unknown[] }
  readonly exec: (sql: string) => unknown
}

/** Whether `client` holds an ordinary table (not a view) named `name`. */
const holdsTable = (client: RelocationClient, name: string): boolean =>
  client.query(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '${name}'`).all()
    .length > 0

/**
 * Whether the SQLite database holds the trail under its old name: a table
 * named `audit_log` with the trail's shape.
 */
export const holdsLegacyAuditTrail = (client: RelocationClient): boolean =>
  holdsTable(client, LEGACY_AUDIT_TRAIL_TABLE) &&
  isAuditTrailShape(
    client.query(`PRAGMA table_info('${LEGACY_AUDIT_TRAIL_TABLE}')`).all() as TableColumnShape[]
  )

/**
 * Carry the trail's entries from `audit_log` into `system_audit_log` and drop
 * the old table, when the table under the old name is the trail. Answers
 * whether it moved anything; a database with no such table, or with an app's
 * table of that name, is left untouched. Safe to run on every start.
 */
export const relocateSqliteAuditTrail = (client: RelocationClient): boolean => {
  if (!holdsLegacyAuditTrail(client) || !holdsTable(client, 'system_audit_log')) return false
  const columns = AUDIT_TRAIL_COLUMNS.map((name) => `"${name}"`).join(', ')
  // One transaction on this one connection: the entries are in the new table
  // and the old one is gone, or nothing changed and the next start tries again.
  client.exec('BEGIN IMMEDIATE')
  try {
    client.exec(
      `INSERT OR IGNORE INTO "system_audit_log" (${columns}) SELECT ${columns} FROM "${LEGACY_AUDIT_TRAIL_TABLE}"`
    )
    client.exec(`DROP TABLE "${LEGACY_AUDIT_TRAIL_TABLE}"`)
    client.exec('COMMIT')
  } catch (error) {
    client.exec('ROLLBACK')
    throw error
  }
  return true
}
