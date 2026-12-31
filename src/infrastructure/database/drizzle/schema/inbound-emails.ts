/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { boolean, index, integer, jsonb, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * `system.inbound_emails` — the ledger of the messages an email trigger
 * accepted: one row per message, started or skipped.
 *
 * It keeps what deduplication, the per-sender and daily ceilings, the
 * retention sweep and the export and erasure by address need, and nothing
 * else: no body, no header but these, no recipient list, no token. The body
 * lives only in the run's history, as any trigger's data does. `from_address`
 * is lower-cased: the export and the erasure find a sender by it. `file_ids`
 * lists the storage keys of the attachments the message stored, so the files
 * leave with the row.
 */
export const inboundEmails = systemSchema.table(
  'inbound_emails',
  {
    id: text('id').primaryKey(),
    automationName: text('automation_name').notNull(),
    /** Where the message came from: `relay`, the operator's mail server posting it. */
    source: text('source').notNull(),
    messageId: text('message_id').notNull(),
    threadId: text('thread_id').notNull(),
    fromAddress: text('from_address').notNull(),
    subject: text('subject').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    /** `started` | `skipped`. */
    status: text('status').notNull(),
    reason: text('reason'),
    runId: text('run_id'),
    fileIds: jsonb('file_ids').$type<readonly string[]>().notNull().default([]),
    /** Whether the operator's mail server verified the sender's address (a DMARC pass it wrote). */
    senderVerified: boolean('sender_verified').notNull().default(false),
  },
  (table) => [
    uniqueIndex('inbound_emails_automation_message_key').on(table.automationName, table.messageId),
    index('inbound_emails_automation_received_idx').on(table.automationName, table.receivedAt),
    index('inbound_emails_from_address_idx').on(table.fromAddress),
    // Whether the message a run goes back to is still kept.
    index('inbound_emails_runId_idx').on(table.runId),
  ]
)
