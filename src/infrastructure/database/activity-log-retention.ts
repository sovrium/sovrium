/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { count, lt } from 'drizzle-orm'
import { activityLogRetentionCutoff } from '@/domain/models/app/admin/activity-log-retention'
import {
  purgeStaleAgentDailyUsage,
  purgeStaleMemberUsage,
} from '@/infrastructure/database/ai-member-usage-retention'
import { purgeExpiredToolCalls } from '@/infrastructure/database/ai-tool-call-retention'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { activityLogs as activityLogsPg } from '@/infrastructure/database/drizzle/schema/activity-log'
import { activityLogs as activityLogsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/activity-log'
import {
  RetentionSweepFailure,
  inReadWriteTransaction,
} from '@/infrastructure/database/read-write-sweep'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * The activity-log retention EXECUTOR.
 *
 * `system.activity_logs` documents a one-year retention and the published
 * privacy policy promises the audit log is deleted after a year. Only the READ
 * path implemented it, as a `gte(created_at, oneYearAgo)` filter: expired rows
 * were hidden from the record-history API and kept in the database forever.
 * They are not inert — `changes` holds the before/after field values of the
 * record, and `ip_address` / `user_agent` are available to any writer that
 * chooses to populate them.
 *
 * This is the missing half. The cutoff comes from the same pure
 * `activityLogRetentionCutoff` the read filter now uses, so the boundary that
 * hides and the boundary that deletes are one value.
 *
 * PHYSICAL delete, per standing rule S5 — a `deleted_at` tombstone would retain
 * exactly the data the promise says is gone.
 */

/**
 * The activity-log table for the active dialect — `system.activity_logs` on
 * Postgres, the flat `system_activity_logs` on SQLite.
 *
 * Resolved rather than hard-coded because the shipped default engine is SQLite:
 * a Postgres-spelled name here would throw on every self-hosted instance, and
 * the sweep's error is logged and swallowed, so the retention promise would go
 * back to being unimplemented — silently, and only off the default engine.
 */
const activityLogs = resolveDialectSchema(activityLogsPg, activityLogsSqlite)

/**
 * Delete every activity-log row older than the retention window.
 *
 * Uses the Drizzle query builder rather than raw SQL so the `created_at`
 * comparison is encoded per dialect for free — Postgres `timestamptz` takes the
 * `Date`, while the SQLite column is an INTEGER `timestamp_ms` whose Drizzle
 * decoder converts it. A hand-written `created_at < '<iso>'` would compare a
 * string to an integer on SQLite and silently match nothing, which is the
 * failure mode this executor exists to end.
 *
 * The delete runs in a transaction opened READ WRITE (`read-write-sweep.ts`):
 * a managed PostgreSQL out of disk defaults every transaction to read-only,
 * and this sweep is one of the few things that can free its space. The rows
 * due are counted first so a refusal can say how many it meant to delete, and
 * the outcome is logged every time, zero included, so the journal shows the
 * sweep ran.
 *
 * @param database - the database the sweep reads and deletes in.
 * @param now - the reference instant, injected so the sweep is testable.
 * @returns the number of rows deleted.
 */
export async function purgeExpiredActivityLogs(
  database: DatabaseService,
  now: Date = new Date()
): Promise<number> {
  const cutoff = activityLogRetentionCutoff(now, resolveOperatorTimezone(process.env))
  const expired = lt(activityLogs.createdAt, cutoff)
  const [due] = await database.client.select({ n: count() }).from(activityLogs).where(expired)
  const attempted = Number(due?.n ?? 0)
  const deleted = await inReadWriteTransaction(database, (tx) =>
    tx.delete(activityLogs).where(expired).returning({ id: activityLogs.id })
  ).catch((cause: unknown) => {
    throw new RetentionSweepFailure({ table: 'system.activity_logs', attempted, cause })
  })

  logInfo(
    `[activity-log-retention] Deleted ${String(deleted.length)} activity-log row(s) older than ${cutoff.toISOString()}`
  )
  // What members spent with agents in periods no allowance reads any more (400 days).
  await purgeMemberUsageAlongside(() => purgeStaleMemberUsage(database, now))
  // What agents spent toward their daily budgets on days no check reads any more (400 days).
  await purgeMemberUsageAlongside(
    () => purgeStaleAgentDailyUsage(database, now),
    AGENT_DAILY_USAGE_SWEEP
  )
  // The MCP tool-call ledger keeps the same year (the same cutoff).
  await purgeMemberUsageAlongside(
    () => purgeExpiredToolCalls(database, now, resolveOperatorTimezone(process.env)),
    TOOL_CALL_SWEEP
  )
  return deleted.length
}

/** Which usage table a purge beside the activity-log sweep empties, and its words in the log. */
interface UsageSweep {
  readonly table: string
  readonly rows: string
}

const MEMBER_USAGE_SWEEP: UsageSweep = { table: 'system.ai_member_usage', rows: 'member AI usage' }
const AGENT_DAILY_USAGE_SWEEP: UsageSweep = {
  table: 'system.ai_agent_daily_usage',
  rows: 'agent daily AI usage',
}
const TOOL_CALL_SWEEP: UsageSweep = { table: 'system.ai_tool_calls', rows: 'MCP tool-call ledger' }

/**
 * Run an AI usage purge (what members spent, what agents spent in a day)
 * beside the activity-log sweep without letting it take the sweep down: the
 * activity-log rows are already deleted, so their count is answered whatever
 * happens here. A refused purge is logged as its own `RetentionSweepFailure`
 * (the table and the kind of failure, never a row) and answered rather than
 * thrown; the next daily sweep tries again.
 *
 * @returns the number of usage rows deleted, or the failure that refused them.
 */
export const purgeMemberUsageAlongside = async (
  purge: () => Promise<number>,
  sweep: UsageSweep = MEMBER_USAGE_SWEEP
): Promise<number | RetentionSweepFailure> => {
  try {
    const usage = await purge()
    logInfo(`[activity-log-retention] Deleted ${String(usage)} ${sweep.rows} row(s)`)
    return usage
  } catch (cause: unknown) {
    const failure = new RetentionSweepFailure({ table: sweep.table, attempted: 0, cause })
    logError(`[activity-log-retention] the ${sweep.rows} purge was refused`, failure)
    return failure
  }
}
