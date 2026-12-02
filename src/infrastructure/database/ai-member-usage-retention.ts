/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lt } from 'drizzle-orm'
import { DateTime } from 'effect'
import { agentBudgetDay } from '@/domain/models/app/agents/agent-daily-budget-service'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { aiAgentDailyUsage as agentDayPg } from '@/infrastructure/database/drizzle/schema/ai-agent-daily-usage'
import { aiMemberUsage as usagePg } from '@/infrastructure/database/drizzle/schema/ai-member-usage'
import { aiAgentDailyUsage as agentDaySqlite } from '@/infrastructure/database/drizzle/schema-sqlite/ai-agent-daily-usage'
import { aiMemberUsage as usageSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/ai-member-usage'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** How long what a member spent in a past period, and an agent on a past day, is kept. */
const MEMBER_USAGE_RETENTION_DAYS = 400

/**
 * Delete what members spent with agents in periods that began more than 400
 * days before `now`: no allowance reads a period that old. Run by the daily
 * activity-log sweep; answers how many rows went.
 */
export const purgeStaleMemberUsage = async (
  database: DatabaseService,
  now: Readonly<Date>
): Promise<number> => {
  const usage = resolveDialectSchema(usagePg, usageSqlite)
  const cutoff = new Date(now.getTime() - MEMBER_USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000)
  const deleted = await inReadWriteTransaction(database, (tx) =>
    tx.delete(usage).where(lt(usage.periodStart, cutoff)).returning({ agent: usage.agent })
  )
  return deleted.length
}

/**
 * Delete what agents spent toward their daily budgets on UTC days more than
 * 400 days before `now`: no budget check reads a day that old. `day` is
 * `YYYY-MM-DD`, so the text comparison is the calendar one. Run by the daily
 * activity-log sweep; answers how many rows went.
 */
export const purgeStaleAgentDailyUsage = async (
  database: DatabaseService,
  now: Readonly<Date>
): Promise<number> => {
  const days = resolveDialectSchema(agentDayPg, agentDaySqlite)
  const cutoff = agentBudgetDay(
    DateTime.makeUnsafe(now.getTime() - MEMBER_USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000)
  )
  const deleted = await inReadWriteTransaction(database, (tx) =>
    tx.delete(days).where(lt(days.day, cutoff)).returning({ agent: days.agent })
  )
  return deleted.length
}
