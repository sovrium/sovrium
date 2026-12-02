/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, sql } from 'drizzle-orm'
import {
  AiMemberUsageDatabaseError,
  AiMemberUsageRepository,
} from '@/application/ports/repositories/ai/ai-member-usage-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { aiMemberUsage as usagePg } from '@/infrastructure/database/drizzle/schema/ai-member-usage'
import { aiMemberUsage as usageSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/ai-member-usage'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

const usage = resolveDialectSchema(usagePg, usageSqlite)

/** Wrap a DB promise, adapting failures to AiMemberUsageDatabaseError. */
const wrap = makeDbWrap((cause) => new AiMemberUsageDatabaseError({ cause }))

const members: MembersOverDatabase<typeof AiMemberUsageRepository> = {
  spent:
    (db) =>
    ({ agent, userId, periodStart }) =>
      wrap(async (): Promise<number> => {
        const [row] = await db
          .select({ tokens: usage.tokens })
          .from(usage)
          .where(
            and(
              eq(usage.agent, agent),
              eq(usage.userId, userId),
              eq(usage.periodStart, periodStart)
            )
          )
        return Number(row?.tokens ?? 0)
      }),

  // One statement: the row is created with the turn's tokens, or the turn's
  // tokens are added to it by the database, so concurrent turns never lose one.
  add:
    (db) =>
    ({ agent, userId, periodStart, tokens }) =>
      wrap((): Promise<void> =>
        db
          .insert(usage)
          .values({ agent, userId, periodStart, tokens })
          .onConflictDoUpdate({
            target: [usage.agent, usage.userId, usage.periodStart],
            set: { tokens: sql`${usage.tokens} + ${tokens}` },
          })
          .then(() => undefined)
      ),
}

/**
 * AI Member Usage Repository Implementation (Drizzle), over
 * `system.ai_member_usage` on both dialects.
 */
export const AiMemberUsageRepositoryLive = layerOverDatabase(AiMemberUsageRepository, members)
