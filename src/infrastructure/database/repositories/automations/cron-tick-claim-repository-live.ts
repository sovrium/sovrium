/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import {
  CronTickClaimDatabaseError,
  CronTickClaimRepository,
  type CronTick,
} from '@/application/ports/repositories/automations/cron-tick-claim-repository'
import { layerOverDatabase } from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { MembersOverDatabase } from '@/infrastructure/database/drizzle/layer'

/** How long a claimed tick is kept: a server an hour late on a tick is not waiting for it. */
const KEPT_MS = 60 * 60 * 1000

/** Wrap a DB promise, adapting failures to CronTickClaimDatabaseError. */
const wrap = makeDbWrap((cause) => new CronTickClaimDatabaseError({ cause }))

/**
 * One statement, on PostgreSQL alone: drop the entry's ticks older than an hour,
 * then insert this tick unless another server already has; a row back means the
 * tick is ours.
 */
const claimStatement = (tick: CronTick) => {
  const tickAt = tick.tickAt.toISOString()
  const keptSince = new Date(tick.tickAt.getTime() - KEPT_MS).toISOString()
  return sql`WITH pruned AS (
      DELETE FROM system.automation_cron_ticks
       WHERE automation_name = ${tick.automationName} AND entry = ${tick.entry}
         AND tick_at < ${keptSince}::timestamptz
    )
    INSERT INTO system.automation_cron_ticks (automation_name, entry, tick_at)
    VALUES (${tick.automationName}, ${tick.entry}, ${tickAt}::timestamptz)
    ON CONFLICT DO NOTHING
    RETURNING 1 AS claimed`
}

const members: MembersOverDatabase<typeof CronTickClaimRepository> = {
  // One process on SQLite: the tick is ours, with no statement.
  claim: (db, dialect) => (tick) =>
    dialect.sql.singleWriter
      ? wrap(async () => true)
      : wrap(async () => (await executeRawOn(dialect.kind, db, claimStatement(tick))).length > 0),
}

/**
 * Cron Tick Claim Repository Implementation. Backs `system.automation_cron_ticks`
 * on PostgreSQL: the first server to claim a tick runs it.
 */
export const CronTickClaimRepositoryLive = layerOverDatabase(CronTickClaimRepository, members)
