/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * MCP tool catalog compiler (the AI MCP server discovery requirement, M-1/M-3).
 *
 * Walks `app.tables[].aiAccess` and `app.actions[].aiAccess` to produce the
 * MCP `tools/list` payload. Extracted from `mcp-routes.ts` to keep both
 * modules under the project-wide 400-line limit (`max-lines` rule).
 *
 * Tool-naming convention:
 *  - Table operations: `{appName}_{tableName}_{operation}` where operation ∈
 *    {read, list, create, update, delete}.
 *  - Action templates: `{appName}_action_{templateName}`.
 *
 * Field-input schemas are minimal-but-honest — `tools/call` (M-5/M-6) handles
 * the real validation; the catalog merely needs JSON-Schema-shaped inputs so
 * MCP clients can render the form / argument hints.
 */

import {
  buildActionToolDescription,
  buildAutomationToolDescription,
  buildTableToolDescription,
  buildTableToolName,
  isAiAccessEnabled,
} from '@/domain/models/app/auth/ai-access'
import { instanceReachIndex } from '@/domain/models/app/automations/ai-instance-reach-service'
import { triggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { isUserListField } from '@/domain/models/app/tables/user-list-field-service'
import type { App } from '@/domain/models/app'
import type { ActionTemplate } from '@/domain/models/app/actions'
import type {
  AiAccess,
  AiAccessOperation,
  ToolAnnotations,
} from '@/domain/models/app/auth/ai-access'
import type { Automation } from '@/domain/models/app/automations'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { Table } from '@/domain/models/app/tables/table'

const DEFAULT_TABLE_OPERATIONS: ReadonlyArray<AiAccessOperation> = [
  'read',
  'list',
  'create',
  'update',
  'delete',
]

export interface CompiledToolAnnotations {
  readonly readOnlyHint?: boolean
  readonly destructiveHint?: boolean
  readonly idempotentHint?: boolean
  readonly openWorldHint?: boolean
}

export interface CompiledTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: {
    readonly type: 'object'
    readonly properties: Record<string, unknown>
    readonly required?: ReadonlyArray<string>
  }
  readonly annotations: CompiledToolAnnotations
}

/**
 * Compile-time switches that operators flip via env vars to tune the catalog.
 *
 * - `confirmDestructive`: When `false`, `requireConfirmation: true` no longer
 *   forces `destructiveHint=true` (operators opt out via
 *   `MCP_CONFIRM_DESTRUCTIVE=false`). Default: `true` (force-confirm is on).
 */
export interface McpCompileOptions {
  readonly confirmDestructive?: boolean
}

/**
 * Compile MCP tool definitions from the app schema.
 *
 * Three tool sources contribute to the catalog:
 *  - One tool per `(table, operation)` pair when the table has `aiAccess`.
 *    Tool name = `{appName}_{tableName}_{operation}`. Operation defaults
 *    follow `aiAccess.operations` (all 5 CRUD verbs when unset).
 *  - One tool per action template, and per manual-trigger automation, that
 *    has `aiAccess`: `{appName}_action_{name}` / `{appName}_automation_{name}`.
 *    Neither is a tool when its steps reach an `instance` action: no AI road
 *    reaches one (the decode refuses it too, `validateNoAiRoadToInstance`).
 */
export const compileMcpTools = (
  app: App,
  options: McpCompileOptions = {}
): ReadonlyArray<CompiledTool> => {
  const confirmDestructive = options.confirmDestructive ?? true
  const tableTools = (app.tables ?? []).flatMap((table) =>
    compileTableTools(app.name, table, confirmDestructive)
  )
  const reachOf = instanceReachIndex(app)
  const actionTools = (app.actions ?? [])
    .filter((t) => reachOf({ kind: 'template', name: t.name }) === undefined)
    .flatMap((template) => compileActionTemplateTools(app.name, template, confirmDestructive))
  const automationTools = (app.automations ?? [])
    .filter((a) => reachOf({ kind: 'automation', name: a.name }) === undefined)
    .flatMap((automation) => compileAutomationTools(app.name, automation, confirmDestructive))
  return [...tableTools, ...actionTools, ...automationTools]
}

const compileTableTools = (
  appName: string,
  table: Table,
  confirmDestructive: boolean
): ReadonlyArray<CompiledTool> => {
  const access = table.aiAccess
  if (!isAiAccessEnabled(access)) return []

  const operations = resolveOperations(access)
  return operations.map((operation) => ({
    name: buildTableToolName(appName, table.name, operation),
    description: buildTableToolDescription(table.name, operation, access),
    inputSchema: buildToolInputSchema(operation, table, access),
    annotations: buildTableToolAnnotations({ operation, operations, access, confirmDestructive }),
  }))
}

const compileActionTemplateTools = (
  appName: string,
  template: ActionTemplate,
  confirmDestructive: boolean
): ReadonlyArray<CompiledTool> => {
  const access = template.aiAccess
  if (!isAiAccessEnabled(access)) return []

  return [
    {
      name: `${appName}_action_${template.name}`,
      description: buildActionToolDescription(template.name, access),
      inputSchema: buildActionTemplateInputSchema(template),
      annotations: buildActionToolAnnotations(access, confirmDestructive),
    },
  ]
}

/**
 * Build the `inputSchema` for an action-template MCP tool. Three sources
 * contribute, in priority order:
 *
 *  1. `aiAccess.fieldExposure: 'whitelist'` + `whitelistFields` — every
 *     whitelisted field becomes a required string property. The cross-
 *     validator `validateAllAiAccessRules` already rejects empty whitelists
 *     at decode time, so this branch is guaranteed to produce a non-empty
 *     `required` array when reached. Whitelist mode is the schema author's
 *     authoritative declaration of which parameters the tool accepts —
 *     `tools/call` enforces the same whitelist as a wire-input gate.
 *  2. `template.variables` — when no whitelist is declared, every declared
 *     variable becomes an optional string property (the variable's
 *     declared default already covers the missing-input case at run time).
 *  3. Otherwise, an empty-object schema is exposed so trivial templates
 *     (no inputs) can be invoked without a payload.
 *
 * The mapping is intentionally coarse — every property is `{ type: 'string' }`
 * — and it is a hint, not a check: `tools/call` does not hold an argument to
 * it. Most props render `{{var}}` as text, so a number or a boolean still
 * works there; but a value that is exactly one `{{var}}` in the object `body`
 * of an `http` or `webhook/send` template keeps the argument's JSON type (a
 * number, a boolean, a list, an object), as run data does there. Future specs
 * can refine this if `template.variables` grows a richer per-variable type.
 */
const buildActionTemplateInputSchema = (
  template: ActionTemplate
): {
  readonly type: 'object'
  readonly properties: Record<string, unknown>
  readonly required?: ReadonlyArray<string>
} => {
  const access = template.aiAccess
  if (typeof access === 'object' && access.fieldExposure === 'whitelist') {
    const whitelist = access.whitelistFields ?? []
    if (whitelist.length === 0) return { type: 'object', properties: {} }
    const properties = Object.fromEntries(whitelist.map((name) => [name, { type: 'string' }]))
    return { type: 'object', properties, required: whitelist }
  }
  const { variables } = template
  if (variables !== undefined) {
    const variableNames = Object.keys(variables)
    if (variableNames.length === 0) return { type: 'object', properties: {} }
    const properties = Object.fromEntries(variableNames.map((name) => [name, { type: 'string' }]))
    return { type: 'object', properties }
  }
  return { type: 'object', properties: {} }
}

/**
 * Compile a single MCP tool for a manual-trigger automation that opted into
 * `aiAccess` (M-8). The cross-validator `validateAllAiAccessRules` already
 * rejected aiAccess on non-manual triggers at decode time, so by the time
 * this function runs every `automation` with declared aiAccess is guaranteed
 * to have `trigger.type === 'manual'`. We still defensively check the trigger
 * type to short-circuit cleanly should the cross-validator's contract ever
 * drift — better to silently omit the tool than emit a tool whose dispatcher
 * cannot honor it.
 *
 * Tool name format: `{appName}_automation_{automationName}`. The automation
 * name is preserved verbatim (kebab-case is the schema-author's chosen
 * identifier; the MCP spec accepts arbitrary tool names).
 *
 * Input schema mirrors the action-template approach — when the manual
 * trigger declares an `inputSchema` it is forwarded verbatim (already
 * JSON-Schema-shaped per the trigger schema's `Record<string, unknown>`
 * definition). When no inputSchema is declared the tool exposes the
 * empty-object shape so MCP clients can invoke without a payload.
 *
 * Annotations follow the action-template defaults (non-readOnly,
 * non-idempotent, non-openWorld) because automations execute side-effecting
 * workflows. `requireConfirmation: true` forces `destructiveHint=true` —
 * the canonical lever for tagging non-reversible side effects (sending
 * emails, charging cards, etc.) even on otherwise-safe-looking automations.
 */
const compileAutomationTools = (
  appName: string,
  automation: Automation,
  confirmDestructive: boolean
): ReadonlyArray<CompiledTool> => {
  const access = automation.aiAccess
  if (!isAiAccessEnabled(access)) return []
  if (triggerOfType(automation, 'manual') === undefined) return []

  return [
    {
      name: `${appName}_automation_${automation.name}`,
      description: buildAutomationToolDescription(automation.name, access),
      inputSchema: buildAutomationInputSchema(automation),
      annotations: buildActionToolAnnotations(access, confirmDestructive),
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

const resolveOperations = (access: AiAccess | undefined): ReadonlyArray<AiAccessOperation> => {
  if (access === undefined || typeof access === 'boolean') return DEFAULT_TABLE_OPERATIONS
  return access.operations ?? DEFAULT_TABLE_OPERATIONS
}

/**
 * Derive MCP tool annotations from operation type and any author-supplied
 * `aiAccess.annotations` overrides.
 *
 * Defaults follow the natural risk profile of each CRUD verb:
 * - `read / list`: readOnly=true, destructive=false, idempotent=true
 * - `create`: readOnly=false, destructive=false, idempotent=false
 * - `update`: readOnly=false, destructive=false, idempotent=true (PUT semantics)
 * - `delete`: readOnly=false, destructive=true, idempotent=true
 *
 * `requireConfirmation: true` from the rich aiAccess form forces
 * `destructiveHint=true` regardless of the operation type — this is the
 * lever for tagging non-reversible side effects (e.g. send-email).
 *
 * `annotations.readOnly` is table-wide but `readOnlyHint` is per tool, and a
 * client may run a read-only tool without asking. So the override is honoured
 * only when every exposed operation is a read: on a table that also exposes
 * writes, the verb decides — read and list stay read-only, create, update and
 * delete never are — because either override value would otherwise mark one
 * half of the table's tools with the opposite of what they do.
 */
const buildTableToolAnnotations = (input: {
  readonly operation: AiAccessOperation
  readonly operations: ReadonlyArray<AiAccessOperation>
  readonly access: AiAccess | undefined
  readonly confirmDestructive: boolean
}): CompiledToolAnnotations => {
  const { operation, operations, access, confirmDestructive } = input
  const authored = typeof access === 'object' ? access.annotations : undefined
  const exposesWrites = operations.some((op) => !isReadOperation(op))
  const overrides =
    exposesWrites && authored !== undefined ? { ...authored, readOnly: undefined } : authored
  const requireConfirmation =
    typeof access === 'object' ? (access.requireConfirmation ?? false) : false
  const isReadOnly = isReadOperation(operation)
  const isDestructive = operation === 'delete'
  const isIdempotent = operation !== 'create'
  const merged = mergeAnnotations(
    {
      readOnlyHint: isReadOnly,
      destructiveHint: isDestructive,
      idempotentHint: isIdempotent,
      openWorldHint: false,
    },
    overrides
  )
  return forceDestructiveOnConfirmation(merged, requireConfirmation, confirmDestructive)
}

const buildActionToolAnnotations = (
  access: AiAccess | undefined,
  confirmDestructive: boolean
): CompiledToolAnnotations => {
  const overrides = typeof access === 'object' ? access.annotations : undefined
  const requireConfirmation =
    typeof access === 'object' ? (access.requireConfirmation ?? false) : false
  // Action templates execute side-effecting workflows; default to non-readOnly
  // and non-idempotent. Schema authors can override per-template via
  // `aiAccess.annotations` when the actual workflow is safe.
  const merged = mergeAnnotations(
    {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    overrides
  )
  return forceDestructiveOnConfirmation(merged, requireConfirmation, confirmDestructive)
}

/**
 * `requireConfirmation: true` is the schema author's strongest signal that
 * the entity is non-reversible (sending email, charging cards, dispatching
 * a quarterly report). It MUST force `destructiveHint=true` regardless of
 * any `annotations.destructive: false` override the same author may have
 * supplied — otherwise a copy-pasted "destructive: false" boilerplate
 * could silently mask the confirmation intent. The asymmetry is
 * intentional: confirmation upgrades the destructive hint, but plain
 * annotation overrides cannot downgrade past it.
 *
 * Operators who fully trust their schema authors (or whose AI client surfaces
 * its own confirmation flow) can disable the force-upgrade with
 * `MCP_CONFIRM_DESTRUCTIVE=false`. When that env switch is off, author
 * `annotations.destructive: false` is honored verbatim and `requireConfirmation`
 * stops asymmetrically upgrading the hint.
 */
const forceDestructiveOnConfirmation = (
  annotations: CompiledToolAnnotations,
  requireConfirmation: boolean,
  confirmDestructive: boolean
): CompiledToolAnnotations => {
  if (!confirmDestructive) return annotations
  if (!requireConfirmation) return annotations
  return { ...annotations, destructiveHint: true }
}

const isReadOperation = (operation: AiAccessOperation): boolean =>
  operation === 'read' || operation === 'list'

const mergeAnnotations = (
  defaults: CompiledToolAnnotations,
  overrides: ToolAnnotations | undefined
): CompiledToolAnnotations => {
  if (overrides === undefined) return defaults
  return {
    readOnlyHint: overrides.readOnly ?? defaults.readOnlyHint,
    destructiveHint: overrides.destructive ?? defaults.destructiveHint,
    idempotentHint: overrides.idempotent ?? defaults.idempotentHint,
    openWorldHint: overrides.openWorld ?? defaults.openWorldHint,
  }
}

const buildToolInputSchema = (
  operation: AiAccessOperation,
  table: Table,
  access: AiAccess | undefined
): {
  readonly type: 'object'
  readonly properties: Record<string, unknown>
  readonly required?: ReadonlyArray<string>
} => {
  // Minimal-but-honest input schemas. Read/list/delete share a stable shape
  // (id-or-pagination); create/update expose per-field properties when the
  // schema author opts into `fieldExposure: 'all'` or `'whitelist'` so MCP
  // clients can render argument hints. The default `'permissioned'` mode
  // advertises the opaque `data: object` shape instead — see
  // `buildWriteInputSchema` for why that is the correct encoding.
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
  return buildWriteInputSchema(operation, table, access)
}

/**
 * Build the inputSchema for create/update tools. When `fieldExposure: 'all'`
 * or `'whitelist'` is set, expose each writable field as a top-level property
 * mapped to a JSON Schema type derived from the field type.
 *
 * The `'permissioned'` default advertises an opaque `data: object` instead.
 * That is the design, not a compatibility shim. The catalog is compiled once
 * per app (`setupMcpRoutes`) and the per-connection step only *filters* which
 * tools a role may see (`filterToolsForRole`) — it never reshapes one — so a
 * single advertised schema has to serve every role. Naming a flat field list
 * here would therefore name fields some callers cannot write, turning the
 * catalog into a column-enumeration side channel and merely deferring the
 * inevitable rejection to `tools/call`. The opaque envelope states the honest
 * thing: the writable set depends on the caller, and `tools/call` is where it
 * is decided (`findFirstFieldWriteViolation` -> -32603, `Resource not found`). Clients cache the
 * catalog and our capabilities advertise `listChanged: false`, so a
 * role-varying schema could not be kept correct mid-session in any case.
 *
 * Update tools always include the `id` property at top level; the field
 * properties are siblings (not nested under `data`) so the MCP wire format
 * stays flat — the tool-call dispatcher's `extractFields` already tolerates
 * either nesting style.
 */
const buildWriteInputSchema = (
  operation: AiAccessOperation,
  table: Table,
  access: AiAccess | undefined
): {
  readonly type: 'object'
  readonly properties: Record<string, unknown>
  readonly required?: ReadonlyArray<string>
} => {
  const exposedFields = resolveExposedFields(table.fields ?? [], access)
  if (exposedFields.length === 0) {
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

  const fieldProperties = Object.fromEntries(
    exposedFields.map((field) => [field.name, mapFieldToJsonSchema(field)])
  )
  if (operation === 'update') {
    return {
      type: 'object',
      properties: { id: { type: 'string' }, ...fieldProperties },
      required: ['id'],
    }
  }
  return { type: 'object', properties: fieldProperties }
}

/**
 * Determine which fields appear in the input schema given the configured
 * `fieldExposure` mode. Returns an empty array for the `'permissioned'`
 * default: that mode deliberately advertises no field names, so the caller
 * emits the opaque `data: object` envelope (rationale in
 * `buildWriteInputSchema`). Filtering actual values by role happens at
 * `tools/call`, not here.
 */
const resolveExposedFields = (
  fields: Fields,
  access: AiAccess | undefined
): ReadonlyArray<Fields[number]> => {
  const exposure = typeof access === 'object' ? access.fieldExposure : undefined
  if (exposure === 'all') return fields
  if (exposure === 'whitelist') {
    const whitelist = (typeof access === 'object' ? access.whitelistFields : undefined) ?? []
    const allowed = new Set(whitelist)
    return fields.filter((field) => allowed.has(field.name))
  }
  return []
}

/**
 * Map a Sovrium field type to a JSON Schema fragment for the MCP tool
 * inputSchema. Deliberately coarse — the records API validates; the
 * inputSchema only gives MCP clients enough hints to render forms.
 */
const mapFieldToJsonSchema = (field: Fields[number]): Readonly<Record<string, unknown>> => {
  const fieldType = field.type
  if (NUMERIC_FIELD_TYPES.has(fieldType)) return { type: 'number' }
  if (BOOLEAN_FIELD_TYPES.has(fieldType)) return { type: 'boolean' }
  if (OBJECT_FIELD_TYPES.has(fieldType)) return { type: 'object' }
  if (fieldType === 'single-select' || fieldType === 'status') {
    return mapEnumStringField(field)
  }
  if (fieldType === 'multi-select' || isUserListField(field)) return mapEnumArrayField(field)
  if (fieldType === 'array') return { type: 'array', items: {} }
  return { type: 'string' }
}

const mapEnumStringField = (field: Fields[number]): Readonly<Record<string, unknown>> => {
  const { options } = field as { readonly options?: ReadonlyArray<string> }
  if (options && options.length > 0) return { type: 'string', enum: [...options] }
  return { type: 'string' }
}

const mapEnumArrayField = (field: Fields[number]): Readonly<Record<string, unknown>> => {
  const { options } = field as { readonly options?: ReadonlyArray<string> }
  if (options && options.length > 0) {
    return { type: 'array', items: { type: 'string', enum: [...options] } }
  }
  return { type: 'array', items: { type: 'string' } }
}

const NUMERIC_FIELD_TYPES: ReadonlySet<string> = new Set([
  'number',
  'integer',
  'decimal',
  'currency',
  'percentage',
  'rating',
  'progress',
  'autonumber',
  'count',
])

const BOOLEAN_FIELD_TYPES: ReadonlySet<string> = new Set(['checkbox', 'boolean'])

const OBJECT_FIELD_TYPES: ReadonlySet<string> = new Set(['json', 'ai-extract', 'ai-tag'])
