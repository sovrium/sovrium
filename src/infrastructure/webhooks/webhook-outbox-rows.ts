/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** A `system.webhook_outbox` row as the delivery engine reads it, from either engine's driver. */

import type { RecordWebhookEvent } from '@/application/ports/services/record-webhook-dispatcher'

/** An outbox row, as the delivery engine reads it. */
export interface OutboxRow {
  readonly id: string
  readonly tableName: string
  readonly webhookName: string
  readonly event: RecordWebhookEvent
  readonly recordId: string
  readonly payload: Readonly<Record<string, unknown>>
  readonly attemptCount: number
}

const asNumber = (value: unknown): number => (typeof value === 'number' ? value : Number(value))

/** A payload as stored: parsed `jsonb` on PostgreSQL, JSON text on SQLite. */
const asPayload = (value: unknown): Readonly<Record<string, unknown>> => {
  if (typeof value === 'string') return JSON.parse(value) as Readonly<Record<string, unknown>>
  return (value ?? {}) as Readonly<Record<string, unknown>>
}

/** One driver row of the outbox, read as an {@link OutboxRow}. */
export const toOutboxRow = (row: Readonly<Record<string, unknown>>): OutboxRow => ({
  id: String(row['id']),
  tableName: String(row['table_name']),
  webhookName: String(row['webhook_name']),
  event: String(row['event']) as RecordWebhookEvent,
  recordId: String(row['record_id']),
  payload: asPayload(row['payload']),
  attemptCount: asNumber(row['attempt_count'] ?? 0),
})
