/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { index, integer, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/** sqlite-core mirror of `schema/inbound-emails.ts` — physical table `system_inbound_emails`. */
export const inboundEmails = systemTable(
  'inbound_emails',
  {
    id: text('id').primaryKey(),
    automationName: text('automation_name').notNull(),
    source: text('source').notNull(),
    messageId: text('message_id').notNull(),
    threadId: text('thread_id').notNull(),
    fromAddress: text('from_address').notNull(),
    subject: text('subject').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    receivedAt: integer('received_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    status: text('status').notNull(),
    reason: text('reason'),
    runId: text('run_id'),
    fileIds: text('file_ids', { mode: 'json' }).$type<readonly string[]>().notNull().default([]),
    /** Whether the operator's mail server verified the sender's address (a DMARC pass it wrote). */
    senderVerified: integer('sender_verified', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    uniqueIndex('inbound_emails_automation_message_key').on(table.automationName, table.messageId),
    index('inbound_emails_automation_received_idx').on(table.automationName, table.receivedAt),
    index('inbound_emails_from_address_idx').on(table.fromAddress),
    // Whether the message a run goes back to is still kept.
    index('inbound_emails_runId_idx').on(table.runId),
  ]
)
