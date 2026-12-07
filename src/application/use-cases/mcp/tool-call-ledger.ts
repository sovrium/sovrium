/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The tool-call ledger (`system.ai_tool_calls`) as the MCP dispatcher writes
 * and lists it. Each call REPORTS the store's failure: the dispatcher decides
 * that a failed write must not break a live dispatch, and how a failed list is
 * answered.
 */

import { Effect } from 'effect'
import {
  McpAuditRepository,
  type McpToolCallAuditEntry,
} from '@/application/ports/repositories/mcp/mcp-audit-repository'
import type { McpInternalListQuery } from '@/application/ports/repositories/mcp/mcp-internals-repository'

/** Write one tool call to the ledger. */
export const recordMcpToolCall = Effect.fn('mcp.record-tool-call')(function* (
  entry: McpToolCallAuditEntry
) {
  const repository = yield* McpAuditRepository
  yield* repository.recordToolCall(entry)
})

/** One page of the ledger, newest first, for a query the caller has already validated. */
export const listMcpToolCalls = Effect.fn('mcp.list-tool-calls')(function* (
  query: McpInternalListQuery
) {
  const repository = yield* McpAuditRepository
  return yield* repository.listToolCalls(query)
})
