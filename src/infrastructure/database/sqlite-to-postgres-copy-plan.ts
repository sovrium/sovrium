/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which tables of a SQLite backup are copied into PostgreSQL, read from the
 * backup itself: its table names, and where an engine table goes when the
 * backup still holds it under a name it no longer has.
 */

import { holdsLegacyAuditTrail, LEGACY_AUDIT_TRAIL_TABLE } from './drizzle/audit-trail-relocation'
import {
  LEGACY_AUDIT_TRAIL_TARGET,
  planTableCopies,
  type TableCopyPlan,
} from './sqlite-to-postgres-table-map'
import type { Database } from 'bun:sqlite'

const sqliteTableNames = (sqlite: Database): readonly string[] =>
  sqlite
    .query<{ readonly name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name"
    )
    .all()
    .map((row) => row.name)

/**
 * The copy plan of the backup `sqlite` into the PostgreSQL tables `targets`.
 * A backup taken before the audit trail moved keeps it in `audit_log`: told
 * from an app's table of that name by its shape, its rows go to the trail.
 */
export const planSqliteCopies = (sqlite: Database, targets: ReadonlySet<string>): TableCopyPlan =>
  planTableCopies(
    sqliteTableNames(sqlite),
    targets,
    holdsLegacyAuditTrail(sqlite) ? { [LEGACY_AUDIT_TRAIL_TABLE]: LEGACY_AUDIT_TRAIL_TARGET } : {}
  )
