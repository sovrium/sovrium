/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, index, primaryKey } from 'drizzle-orm/sqlite-core'
import { aiToolCalls } from './ai'
import { systemTable } from './table-helpers'

/**
 * SQLite mirror of `system.ai_tool_call_records` (`schema/ai-tool-call-records.ts`):
 * the records each MCP tool call of the ledger named or answered.
 */
export const aiToolCallRecords = systemTable(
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
