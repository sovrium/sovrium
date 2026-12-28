/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * Hold `key` until the transaction ends. Taken first in it. PostgreSQL: a
 * transaction-scoped advisory lock, so the statements after it read what the
 * holder before it committed. SQLite takes none: its transactions already run
 * one after the other.
 */
const hold = async (
  dialect: Dialect,
  tx: Readonly<PortableTx>,
  key: readonly [string, string]
): Promise<void> => {
  if (dialect.sql.singleWriter) return
  await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(key)}, 0))`
  )
}

/** Let one change of an organisation's people run at a time. */
export const holdOrganizationPeople = (
  dialect: Dialect,
  tx: Readonly<PortableTx>,
  organizationId: string
): Promise<void> => hold(dialect, tx, ['organization.people', organizationId])

/** Let the organisations one person has just opened be judged one at a time. */
export const holdPersonOpenings = (
  dialect: Dialect,
  tx: Readonly<PortableTx>,
  userId: string
): Promise<void> => hold(dialect, tx, ['organization.openings', userId])
