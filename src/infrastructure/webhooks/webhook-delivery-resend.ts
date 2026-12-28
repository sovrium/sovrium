/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A logged delivery sent once more, on an administrator's request, and the line
 * it adds to the log while what it is about is still there.
 */

import { sql } from 'drizzle-orm'
import { openOrganizationsAmong } from '@/infrastructure/database/organizations/organization-hold'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  attemptDelivery,
  envLookupFor,
  logDelivery,
  type AppEnv,
  type LogDeliveryInput,
  type TableWebhookPayload,
} from './table-webhook-dispatch'
import { outbox } from './webhook-outbox-queries'
import type { Webhook } from '@/domain/models/app/tables/webhooks'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** Log a send about a record of an organisation, unless its erasure has begun; any other is logged. */
const logWhileOpen = async (
  { client, dialect }: DatabaseService,
  input: LogDeliveryInput
): Promise<number | undefined> => {
  const { organization } = input.payload
  if (organization === undefined) return logDelivery({ client, dialect }, input)
  return client.transaction(async (tx) => {
    const open = await openOrganizationsAmong(tx, dialect, [organization])
    return open.has(organization) ? logDelivery({ client: tx, dialect }, input) : undefined
  })
}

/**
 * Log a delivery of the outbox sent once more, while its row is there: an erasure
 * deletes the row, then its log (`account-purge-webhooks.ts`). The row is held to the
 * end, so an erasure comes wholly before this line, or after it and deletes it. A send
 * that settles no delivery of the outbox holds the organisation it is filed under
 * instead, and is always logged when it is about none.
 */
const logWhileOwed = async (
  { client, dialect }: DatabaseService,
  input: LogDeliveryInput
): Promise<number | undefined> => {
  const { deliveryId } = input
  if (deliveryId === undefined) return logWhileOpen({ client, dialect }, input)
  return client.transaction(async (tx) => {
    const held = await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT id FROM ${outbox(dialect)} WHERE id = ${deliveryId}${dialect.sql.byEngine({ postgres: sql` FOR KEY SHARE`, sqlite: sql`` })}`
    )
    return held.length === 0 ? undefined : logDelivery({ client: tx, dialect }, input)
  })
}

/**
 * Deliver a webhook for a pre-built payload and record the attempt in
 * `_webhook_deliveries`. Used by the manual delivery-retry handler — delivers
 * the exact payload exactly once over the wire and persists a single
 * delivery-log row.
 *
 * Returns the inserted delivery-log row id (when logging succeeds) so the
 * retry handler can surface it.
 *
 * @public
 */
export const deliverAndLog = async (
  database: DatabaseService,
  input: {
    readonly webhook: Webhook
    readonly tableName: string
    readonly payload: TableWebhookPayload
    readonly appEnv: AppEnv
    /** The outbox delivery being re-sent: its id rides on the retry, as on every attempt. */
    readonly outboxDeliveryId: string | undefined
  }
): Promise<{ readonly deliveryId: number | undefined; readonly success: boolean }> => {
  const { webhook, tableName, payload } = input
  const requestedAt = new Date().toISOString()
  const outboxDeliveryId = input.outboxDeliveryId ?? crypto.randomUUID()
  const outcome = await attemptDelivery(
    webhook,
    payload,
    envLookupFor(input.appEnv),
    outboxDeliveryId
  )
  const deliveryId = await logWhileOwed(database, {
    webhookName: webhook.name,
    tableName,
    event: payload.event,
    url: webhook.url,
    payload,
    requestedAt,
    completedAt: new Date().toISOString(),
    deliveryId: input.outboxDeliveryId,
    ...outcome,
  })
  return { deliveryId, success: outcome.status === 'success' }
}
