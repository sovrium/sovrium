/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The MCP tools a read key may use: those that change nothing.
 *
 * Decided by the tool's family rather than by an annotation a config may set: a
 * table's `_list` and `_read`, the engine's internal reads, the admin reads and
 * the read-only configuration tools. Every other tool (a table write, a manual
 * automation, an action) is withheld from `tools/list` and, called by name,
 * answers as a tool the server does not have, so a family added later is
 * closed to a read key until it is named here.
 */

import { adminReadToolNames } from '@/application/use-cases/admin/admin-read-registry'
import { isConfigToolName } from '@/application/use-cases/config/config-mcp-tools'
import { isInternalAuditListTool } from '@/presentation/api/mcp/audit'
import { resolveInternalTool } from '@/presentation/api/mcp/internals'
import { resolveTableTool } from '@/presentation/api/mcp/table-tool-reach'
import { toolNotFound } from '@/presentation/api/mcp/tool-call-helpers'
import { isReadOperation } from '@/presentation/api/runtime/table-tool-authority'
import type { App } from '@/domain/models/app'
import type { McpCaller } from '@/presentation/api/mcp/auth'

/** Whether the tool `toolName` of `app` changes nothing. */
export const toolChangesNothing = (app: App, toolName: string): boolean => {
  const table = resolveTableTool(app, toolName)
  if (table !== undefined) return isReadOperation(table.operation)
  return (
    resolveInternalTool(app.name, toolName) !== undefined ||
    isInternalAuditListTool(toolName, app.name) ||
    adminReadToolNames(app.name).has(toolName) ||
    // Over HTTP only the reading configuration tools exist (`writeEnabled` is stdio's).
    isConfigToolName(app.name, toolName)
  )
}

/**
 * Refuse a read key's call of a tool that changes something, before anything
 * runs, as a call of a tool the server does not have.
 */
export const refuseReadKeyChange = (
  caller: Readonly<Pick<McpCaller, 'readOnly'>>,
  app: App,
  toolName: string
): void => {
  if (caller.readOnly === true && !toolChangesNothing(app, toolName)) {
    toolNotFound(toolName)
  }
}
