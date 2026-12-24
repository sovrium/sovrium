/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The outbox's due listings: what the minute sweep takes, across webhooks, and
 * what a backlogged webhook's queue refills from. Nothing is claimed here: a
 * delivery is claimed only once its webhook's in-flight bound admits it
 * (`claimDelivery`, `webhook-outbox-queries.ts`).
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { claimable, toCandidate, type OutboxCandidate } from './webhook-outbox-leases'
import { outbox } from './webhook-outbox-queries'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * Up to `limit` deliveries that are due, at most `perWebhook` of any one
 * webhook. Each webhook's oldest come first, taken in turns (every webhook's
 * oldest, then every webhook's second, and so on), so one webhook's backlog
 * never fills the batch ahead of another's due delivery. Nothing is claimed here.
 */
export const listDueDeliveries = async (
  { client, dialect }: DatabaseService,
  limit: number,
  perWebhook: number
): Promise<readonly OutboxCandidate[]> => {
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT id, table_name, webhook_name FROM (
          SELECT id, table_name, webhook_name, next_attempt_at,
                 ROW_NUMBER() OVER (
                   PARTITION BY table_name, webhook_name ORDER BY next_attempt_at, id
                 ) AS webhook_rank
            FROM ${outbox(dialect)}
           WHERE ${claimable(dialect, Date.now())}
        ) due
         WHERE webhook_rank <= ${perWebhook}
         ORDER BY webhook_rank, next_attempt_at
         LIMIT ${limit}`
  )
  return rows.map(toCandidate)
}

/**
 * Up to `limit` of one webhook's deliveries that are due, oldest due first,
 * none of `excludeIds` (the ones this process already holds). What a
 * backlogged webhook's queue refills from. Nothing is claimed here.
 */
export const listDueDeliveriesOf = async (
  { client, dialect }: DatabaseService,
  webhook: { readonly tableName: string; readonly webhookName: string },
  limit: number,
  excludeIds: readonly string[]
): Promise<readonly OutboxCandidate[]> => {
  if (limit <= 0) return []
  const excluded =
    excludeIds.length === 0
      ? sql``
      : sql` AND id NOT IN (${sql.join(
          excludeIds.map((id) => sql`${id}`),
          sql`, `
        )})`
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT id, table_name, webhook_name FROM ${outbox(dialect)}
         WHERE table_name = ${webhook.tableName} AND webhook_name = ${webhook.webhookName}
           AND ${claimable(dialect, Date.now())}${excluded}
         ORDER BY next_attempt_at, created_at, id
         LIMIT ${limit}`
  )
  return rows.map(toCandidate)
}
