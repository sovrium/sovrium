/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The audit trail's table, as the running engine stores it.
 *
 * The trail lives in the engine's own namespace, which the two engines spell
 * differently: the `system` schema on PostgreSQL (`system.audit_log`), a flat
 * `system_` prefix on SQLite (`system_audit_log`). Every reader and writer of
 * the trail takes the table from here, so none can name it apart from the
 * others.
 *
 * The SQLite side is the SAME pg-core columns under the flat name, not the
 * sqlite-core mirror drizzle-kit reads (`schema-sqlite/audit-log.ts`): the
 * store has always written this table through the pg-core columns on both
 * engines, which decides how an instant and the details are stored on SQLite
 * (ISO text, serialised JSON), and the entries already on disk are read back
 * the same way. Declared here, outside the schema barrels, so drizzle-kit
 * never takes it for a second PostgreSQL table.
 */

import { pgTable } from 'drizzle-orm/pg-core'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  auditLog as auditLogPg,
  auditLogColumns,
} from '@/infrastructure/database/drizzle/schema/audit-log'

const auditLogSqlite = pgTable('system_audit_log', auditLogColumns)

/** The table on the engine running now: for a write made inside another repository's transaction. */
export const auditLogTable = () => resolveDialectSchema(auditLogPg, auditLogSqlite)

export const auditLog = auditLogTable()
