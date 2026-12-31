/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/** Reads the address `userId` has now, its row held for a write about to give it another. */
export const heldAddressSql = (dialect: Dialect, userId: string): SQL =>
  sql`SELECT email FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId}${dialect.sql.singleWriter ? sql`` : sql` FOR NO KEY UPDATE`}`

/**
 * Gives the AI activity written for an account the address it now has. Run in the
 * transaction that changes it, once per change.
 *
 * `system.ai_activity_logs` names a person by the address she had when the row was written,
 * and holds no account id. Left there, that address would name nobody, or whoever takes it
 * next; her erasure and her export, which look for her address of the day
 * (`account-purge-steps.ts`), would miss the row. So the rows follow her while the address is
 * still hers alone, and nothing is ever looked for under an address somebody has left.
 *
 * No index holds these columns: a change of address reads the table once, as an erasure does.
 */
export const followAddressSql = (
  dialect: Dialect,
  { from, to }: { readonly from: string; readonly to: string }
): SQL => {
  const wrote = sql`actor_type = ${'user'} AND actor_name = ${from}`
  return sql`UPDATE ${dialect.sql.systemTableRef('ai_activity_logs')}
      SET actor_name = CASE WHEN ${wrote} THEN ${to} ELSE actor_name END,
          user_email = CASE WHEN user_email = ${from} THEN ${to} ELSE user_email END
      WHERE (${wrote}) OR user_email = ${from}`
}
