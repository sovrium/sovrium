/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, index, primaryKey } from 'drizzle-orm/pg-core'
import { aiToolCalls } from './ai'
import { systemSchema } from './migration-audit'

/**
 * The records each MCP tool call of the ledger named or answered
 * (`system.ai_tool_calls`): one row per call and record, by the table's
 * configured name. A record deleted for good clears the input and output of
 * every call listed against it; the rows go with their call.
 */
export const aiToolCallRecords = systemSchema.table(
  'ai_tool_call_records',
  {
    callId: text('call_id')
      .notNull()
      .references(() => aiToolCalls.id, { onDelete: 'cascade' }),
    tableName: text('table_name').notNull(),
    recordId: text('record_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.callId, table.tableName, table.recordId] }),
    index('ai_tool_call_records_record_idx').on(table.tableName, table.recordId),
  ]
)
