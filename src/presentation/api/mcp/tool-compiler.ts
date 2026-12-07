/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * MCP tool catalog compiler (the AI MCP server discovery requirement, M-1/M-3).
 *
 * Compiles the config's whole catalogue for `tools/list`: five tools for every
 * table the app serves, and one for every automation with a manual trigger.
 * Which of them one caller is OFFERED is decided per caller, by the same
 * table and trigger permissions as the records API (`tool-visibility.ts`).
 *
 * Tool-naming convention:
 *  - Table operations: `{appName}_{tableName}_{operation}` where operation ∈
 *    {read, list, create, update, delete}.
 *  - Manual automations: `{appName}_automation_{automationName}`.
 *
 * An action template is never a tool: it has no permission of its own. A table
 * held in an outside database is none either: this version serves it only
 * through the records API and the pages.
 *
 * Field-input schemas are minimal-but-honest — `tools/call` (M-5/M-6) handles
 * the real validation; the catalog merely needs JSON-Schema-shaped inputs so
 * MCP clients can render the form / argument hints.
 */

import {
  TABLE_TOOL_OPERATIONS,
  buildAutomationToolDescription,
  buildAutomationToolName,
  buildTableToolDescription,
  buildTableToolName,
  type TableToolOperation,
} from '@/domain/models/app/auth/mcp-tool-name-service'
import { triggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import type { App } from '@/domain/models/app'
import type { Automation } from '@/domain/models/app/automations'
import type { Table } from '@/domain/models/app/tables/table'

export interface CompiledToolAnnotations {
  readonly readOnlyHint?: boolean
  readonly destructiveHint?: boolean
  readonly idempotentHint?: boolean
  readonly openWorldHint?: boolean
}

export interface CompiledTool {
  readonly name: string
  readonly title?: string
  readonly description: string
  readonly inputSchema: {
    readonly type: 'object'
    readonly properties: Record<string, unknown>
    readonly required?: ReadonlyArray<string>
  }
  readonly annotations: CompiledToolAnnotations
}

/**
 * Compile MCP tool definitions from the app schema: one tool per
 * `(table, operation)` pair of every table the app serves, then one per
 * automation with a manual trigger. The hints are the engine's, derived from
 * what each tool does; no config value changes them.
 */
export const compileMcpTools = (app: App): ReadonlyArray<CompiledTool> => [
  ...(app.tables ?? [])
    .filter((table) => !isOutsideTable(table))
    .flatMap((table) => compileTableTools(app.name, table)),
  ...(app.automations ?? []).flatMap((automation) => compileAutomationTools(app.name, automation)),
]

const compileTableTools = (appName: string, table: Table): ReadonlyArray<CompiledTool> =>
  TABLE_TOOL_OPERATIONS.map((operation) => ({
    name: buildTableToolName(appName, table.name, operation),
    description: buildTableToolDescription(table.name, operation),
    inputSchema: buildToolInputSchema(operation),
    annotations: buildTableToolAnnotations(operation),
  }))

/**
 * The tool of an automation with a manual trigger, `{appName}_automation_{name}`;
 * none for an automation without one, which starts only on its own events.
 * It is described by the automation's own `description`, and its input schema
 * is the manual trigger's `inputSchema` when it declares one.
 */
const compileAutomationTools = (
  appName: string,
  automation: Automation
): ReadonlyArray<CompiledTool> => {
  if (triggerOfType(automation, 'manual') === undefined) return []
  return [
    {
      name: buildAutomationToolName(appName, automation.name),
      description: buildAutomationToolDescription(automation.name, automation.description),
      inputSchema: buildAutomationInputSchema(automation),
      annotations: AUTOMATION_TOOL_ANNOTATIONS,
    },
  ]
}

/**
 * Build the `inputSchema` for a manual-trigger automation tool. When the
 * trigger declares `inputSchema` (a `Record<string, unknown>` per the
 * `ManualTriggerSchema`), we expose it verbatim — schema authors are
 * responsible for shaping it as a JSON Schema object so MCP clients can
 * render argument hints. When unset, fall back to an empty-object schema
 * so trivial automations (no inputs) can be invoked without a payload.
 */
const buildAutomationInputSchema = (
  automation: Automation
): {
  readonly type: 'object'
  readonly properties: Record<string, unknown>
  readonly required?: ReadonlyArray<string>
} => {
  // The manual entry's input: an AI client starts the automation through it.
  const declared = triggerOfType(automation, 'manual')?.inputSchema
  if (declared === undefined) return { type: 'object', properties: {} }

  // The trigger schema stores `inputSchema` as `Record<string, unknown>`,
  // not a strict JSON Schema. We normalize the wrapper but preserve the
  // author-supplied properties / required slots verbatim — anything else
  // would silently strip valid JSON Schema vocabulary the MCP client may
  // depend on (oneOf, examples, descriptions, etc.).
  const properties =
    typeof declared['properties'] === 'object' && declared['properties'] !== null
      ? (declared['properties'] as Record<string, unknown>)
      : {}
  const required = Array.isArray(declared['required'])
    ? (declared['required'] as ReadonlyArray<string>)
    : undefined
  return required === undefined
    ? { type: 'object', properties }
    : { type: 'object', properties, required }
}

/**
 * A table tool's hints, from its verb:
 * - `read / list`: readOnly, not destructive, idempotent
 * - `create`: writes, not destructive (it only adds), not idempotent
 * - `update`: writes, destructive (it overwrites values), idempotent
 * - `delete`: writes, destructive, idempotent
 */
const buildTableToolAnnotations = (operation: TableToolOperation): CompiledToolAnnotations => ({
  readOnlyHint: operation === 'read' || operation === 'list',
  destructiveHint: operation === 'delete' || operation === 'update',
  idempotentHint: operation !== 'create',
  openWorldHint: false,
})

/**
 * An automation's hints. The engine cannot see what a workflow does, so it is
 * never read-only (a client runs those without asking), always destructive,
 * and never idempotent.
 */
const AUTOMATION_TOOL_ANNOTATIONS: CompiledToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
}

/**
 * A table tool's input schema. Read and delete take an `id`, list takes paging,
 * and create and update take an opaque `data` object.
 *
 * The opaque envelope is the design, not a compatibility shim. The catalog is
 * compiled once per app and the per-connection step only *filters* which tools
 * a caller may see — it never reshapes one — so a single advertised schema has
 * to serve every role. Naming a flat field list here would name fields some
 * callers cannot write, turning the catalog into a column-enumeration side
 * channel. The writable set depends on the caller, and `tools/call` is where it
 * is decided (`findFirstFieldWriteViolation`). The dispatcher's `extractFields`
 * also accepts the fields flat, beside `id`.
 */
const buildToolInputSchema = (
  operation: TableToolOperation
): {
  readonly type: 'object'
  readonly properties: Record<string, unknown>
  readonly required?: ReadonlyArray<string>
} => {
  if (operation === 'list') {
    return {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        offset: { type: 'integer', minimum: 0 },
      },
    }
  }
  if (operation === 'read' || operation === 'delete') {
    return {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    }
  }
  if (operation === 'update') {
    return {
      type: 'object',
      properties: { id: { type: 'string' }, data: { type: 'object' } },
      required: ['id', 'data'],
    }
  }
  return {
    type: 'object',
    properties: { data: { type: 'object' } },
    required: ['data'],
  }
}
