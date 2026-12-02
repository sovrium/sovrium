/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, sql } from 'drizzle-orm'
import {
  AiAgentDailyUsageDatabaseError,
  AiAgentDailyUsageRepository,
} from '@/application/ports/repositories/ai/ai-agent-daily-usage-repository'
import {
  layerOverDatabase,
  type Dialect,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { aiAgentDailyUsage as usagePg } from '@/infrastructure/database/drizzle/schema/ai-agent-daily-usage'
import { aiAgentDailyUsage as usageSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/ai-agent-daily-usage'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

/**
 * The table of the engine the layer speaks, chosen from the layer's own
 * dialect rather than once at import, so one process can hold both engines
 * (the reservation's contract is pinned on each).
 */
const usageOn = (dialect: Dialect): typeof usagePg =>
  // eslint-disable-next-line sovrium/no-double-assertion -- the SQLite mirror declares every column of the PostgreSQL table with the same JS type (resolveDialectSchema's own claim), and the queries read only those columns
  dialect.kind === 'sqlite' ? (usageSqlite as unknown as typeof usagePg) : usagePg

/** Wrap a DB promise, adapting failures to AiAgentDailyUsageDatabaseError. */
const wrap = makeDbWrap((cause) => new AiAgentDailyUsageDatabaseError({ cause }))

const members: MembersOverDatabase<typeof AiAgentDailyUsageRepository> = {
  spent:
    (db, dialect) =>
    ({ agent, day }) =>
      wrap(async (): Promise<number> => {
        const usage = usageOn(dialect)
        const [row] = await db
          .select({ tokens: usage.tokens })
          .from(usage)
          .where(and(eq(usage.agent, agent), eq(usage.day, day)))
        return Number(row?.tokens ?? 0)
      }),

  // One conditional statement: the row is created with the estimate, or the
  // estimate is added to it, only while the day stays within the budget. A
  // conflict whose guard is false updates nothing and returns no row, so the
  // database alone decides between concurrent reservations. An estimate above
  // the whole budget can never fit, so no statement is sent for it.
  reserve:
    (db, dialect) =>
    ({ agent, day, tokens, max }) =>
      wrap(async (): Promise<boolean> => {
        if (tokens > max) return false
        const usage = usageOn(dialect)
        const rows = await db
          .insert(usage)
          .values({ agent, day, tokens })
          .onConflictDoUpdate({
            target: [usage.agent, usage.day],
            set: { tokens: sql`${usage.tokens} + ${tokens}` },
            setWhere: sql`${usage.tokens} + ${tokens} <= ${max}`,
          })
          .returning({ tokens: usage.tokens })
        return rows.length > 0
      }),

  // One statement: the row is created with the call's tokens, or the call's
  // tokens are added to it by the database, so concurrent calls never lose one.
  add:
    (db, dialect) =>
    ({ agent, day, tokens }) =>
      wrap((): Promise<void> => {
        const usage = usageOn(dialect)
        return db
          .insert(usage)
          .values({ agent, day, tokens })
          .onConflictDoUpdate({
            target: [usage.agent, usage.day],
            set: { tokens: sql`${usage.tokens} + ${tokens}` },
          })
          .then(() => undefined)
      }),
}

/**
 * AI Agent Daily Usage Repository Implementation (Drizzle), over
 * `system.ai_agent_daily_usage` on both dialects.
 */
export const AiAgentDailyUsageRepositoryLive = layerOverDatabase(
  AiAgentDailyUsageRepository,
  members
)
