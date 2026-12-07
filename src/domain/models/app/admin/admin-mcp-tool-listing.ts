/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure, display-only MCP tool listing for the admin dashboard's **MCP** docs
 * page and `GET /api/admin/mcp/tools`.
 *
 * The MCP server (`/mcp`) compiles the config's whole catalogue: five tools per
 * table (`read`, `list`, `create`, `update`, `delete`) and one per automation
 * with a manual trigger. Which of them one account is OFFERED is decided per
 * caller, by the same table and trigger permissions as the records API; this
 * listing shows the operator the catalogue itself, never one account's view.
 * The authoritative wire-format compiler is `compileMcpTools`
 * (`presentation/api/mcp/tool-compiler.ts`); this domain module re-derives the
 * same names and descriptions through the shared builders of
 * `auth/mcp-tool-name-service`, so the application layer can read it.
 *
 * A table whose rows live in an outside database is no tool, and an action
 * template is never one.
 */

import {
  TABLE_TOOL_OPERATIONS,
  buildAutomationToolDescription,
  buildAutomationToolName,
  buildTableToolDescription,
  buildTableToolName,
  servedToolName,
} from '@/domain/models/app/auth/mcp-tool-name-service'
import type { App } from '@/domain/models/app'

/** The display category a tool belongs to (drives the docs-page grouping). */
export type McpToolCategory = 'table' | 'automation'

/** One config-derived MCP tool, projected for display on the MCP docs page. */
export interface McpToolListing {
  /** The exact tool name the server advertises (`servedToolName` of `{appName}_{...}`). */
  readonly name: string
  /** Which config entity the tool derives from — drives the docs-page grouping. */
  readonly category: McpToolCategory
  /** A short, human-readable description of what the tool does. */
  readonly description: string
}

/** Every table's five tools, as `compileMcpTools` names and describes them. */
const listTableTools = (app: App): ReadonlyArray<McpToolListing> =>
  (app.tables ?? [])
    // A table with a `source` lives in an outside database and offers no tool.
    .filter((table) => table.source === undefined)
    .flatMap((table) =>
      TABLE_TOOL_OPERATIONS.map((operation) => ({
        name: servedToolName(buildTableToolName(app.name, table.name, operation), operation),
        category: 'table' as const,
        description: buildTableToolDescription(table.name, operation),
      }))
    )

/** Every manual automation's tool, as `compileMcpTools` names and describes it. */
const listAutomationTools = (app: App): ReadonlyArray<McpToolListing> =>
  (app.automations ?? [])
    .filter((automation) => automation.triggers.some((trigger) => trigger.type === 'manual'))
    .map((automation) => ({
      name: servedToolName(buildAutomationToolName(app.name, automation.name)),
      category: 'automation' as const,
      description: buildAutomationToolDescription(automation.name, automation.description),
    }))

/**
 * List the MCP tools the running app config compiles, in the order the server
 * compiles them (tables, then automations). Empty for a config with no table
 * and no manual automation: the docs page renders its own empty state then.
 */
export const listMcpTools = (app: App): ReadonlyArray<McpToolListing> => [
  ...listTableTools(app),
  ...listAutomationTools(app),
]
