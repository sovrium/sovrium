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
 *
 * A key limited to some records or automations is held to them here too
 * ({@link credentialAdmitsTool}).
 */

import { adminReadToolNames } from '@/application/use-cases/admin/admin-read-registry'
import { isConfigToolName } from '@/application/use-cases/config/config-mcp-tools'
import { isInternalAuditListTool } from '@/presentation/api/mcp/audit'
import { resolveAutomationTool } from '@/presentation/api/mcp/automation-call'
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
    adminReadToolNames(app).has(toolName) ||
    // Over HTTP only the reading configuration tools exist (`writeEnabled` is stdio's).
    isConfigToolName(app.name, toolName)
  )
}

/**
 * Whether a key's records and automations limits leave it the tool `toolName`.
 * It starts an automation it names, or any when it names none, and changes
 * nothing by another tool. Limited to some records, it reads through the table
 * tools alone, which keep to its records; the other reads answer by no record.
 */
const withinKeyLimits = (
  app: App,
  limits: NonNullable<McpCaller['keyLimits']>,
  toolName: string
): boolean => {
  const automation = resolveAutomationTool(app, toolName)
  if (automation !== undefined) return limits.automations?.includes(automation.name) ?? true
  if (limits.records === undefined) return toolChangesNothing(app, toolName)
  const table = resolveTableTool(app, toolName)
  return table !== undefined && isReadOperation(table.operation)
}

/** Whether the credential `caller` holds leaves it the tool `toolName`, whatever its role. */
export const credentialAdmitsTool = (
  caller: Readonly<Pick<McpCaller, 'readOnly' | 'keyLimits'>>,
  app: App,
  toolName: string
): boolean =>
  (caller.readOnly !== true || toolChangesNothing(app, toolName)) &&
  (caller.keyLimits === undefined || withinKeyLimits(app, caller.keyLimits, toolName))

/**
 * Refuse a read key's call of a tool that changes something, and a limited
 * key's call of a tool outside its limits, before anything runs, as a call of a
 * tool the server does not have.
 */
export const refuseToolOutsideCredential = (
  caller: Readonly<Pick<McpCaller, 'readOnly' | 'keyLimits'>>,
  app: App,
  toolName: string
): void => {
  if (!credentialAdmitsTool(caller, app, toolName)) toolNotFound(toolName)
}
