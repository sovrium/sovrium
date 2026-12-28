/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * MCP admin-internals tool generator + dispatcher
 * (the AI MCP server internals requirement, M-14).
 *
 * Replaces the M-13 single-tool stub (`compileInternalAuditTool` in
 * `mcp-audit.ts`) with a registry-driven generator that walks the entire
 * `InternalTableRegistry` and emits one `_list` and one `_read` MCP tool
 * per entry. The audit-list tool name (`{appName}_system_ai_tool_calls_list`)
 * is preserved verbatim so M-13's [internal ref] keeps passing — the generator
 * just produces it as one of many internal tools rather than as a
 * hand-rolled exception.
 *
 * Tool naming convention:
 *   - List: `{appName}_{schema}_{table}_list`   (e.g. `crm_auth_user_list`)
 *   - Read: `{appName}_{schema}_{table}_read`   (e.g. `crm_auth_user_read`)
 *
 * No create/update/delete tools are generated for internal tables —
 * the admin's MCP surface over auth + system pgSchemas is strictly
 * observational. The viewer/member role-filter in
 * `filterToolsForRole` (in `mcp-routes.ts`) strips ALL `_auth_*` /
 * `_system_*` tools downstream regardless of operation, so non-admin
 * roles never see internal tools even when `MCP_EXPOSE_INTERNALS=true`
 *.
 *
 * Denylist enforcement: each tool's response strips the
 * `denylistFields` declared on the registry entry (e.g.
 * `auth.account.password`, `auth.session.token`,
 * `system.webhook_configs.secret`). Stripping happens at JSON
 * serialization time AND for both the camelCase Drizzle field name
 * AND the snake_case database column — so no matter which casing the
 * driver returns, the secret never crosses the JSON-RPC wire.
 *
 * Sibling to `mcp-audit.ts`, which keeps its own audit-list dispatcher: that
 * single tool name is special-cased in `mcp-routes.ts` and never reaches this
 * module, because the handler there projects 12 named columns while the
 * generic `_list` below answers `SELECT *` — and `ai_tool_calls` declares
 * `denylistFields: []`, so `session_id` and `request_id` would survive to the
 * wire. An AI MCP audit spec pins the difference.
 *
 * The constraint is data exposure, not recursion: calls to the tools this
 * module handles ARE recorded in the tool-call ledger (`routes.ts` wraps this
 * dispatcher in `auditedToolsCallDispatch`). The audit-list tool alone stays
 * out, so reading the trail does not grow it.
 *
 * Schema source-of-truth: `src/domain/models/app/tables/internal-tables.ts`
 * (`InternalTableRegistry` + per-entry `denylistFields`).
 */

import { answeredRunTables, type RunRow } from '@/application/use-cases/mcp/internal-run-rows'
import {
  internalTableIsWithheld,
  listInternalColumns,
  listInternalRows,
  readInternalRow,
} from '@/application/use-cases/mcp/internal-table-reads'
import { listAsShown } from '@/application/use-cases/mcp/list-as-shown'
import { adminReadToolName } from '@/domain/models/app/admin/admin-mcp-read-tools'
import { servedEngineToolName } from '@/domain/models/app/auth/mcp-tool-name-service'
import {
  InternalTableRegistry,
  type InternalTableEntry,
} from '@/domain/models/app/tables/internal-tables'
import { logError } from '@/infrastructure/logging/logger'
import { runOnDomain } from '@/infrastructure/logging/request-effect'
import { isAdminTierCaller } from '@/presentation/api/mcp/caller-tier'
import {
  isRefusedValue,
  LIST_TOOL_PROPERTIES,
  parseInternalListArguments,
  WHERE_VALUE_REFUSAL,
} from './internal-list-arguments'
import { stripDenylistedColumns } from './internal-row-denylist'
import { isLedgerTable, ledgerRowsAsRead } from './ledger-passwords'
import { toolFailure, toolNotFound, toolSuccess, type McpToolResult } from './tool-call-helpers'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type {
  McpInternalsDatabaseError,
  McpInternalsRepository,
} from '@/application/ports/repositories/mcp/mcp-internals-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import type { App } from '@/domain/models/app'
import type { AnalyticsProfile } from '@/domain/models/app/analytics/analytics-profile-service'
import type { RequestContext } from '@/infrastructure/logging/request-effect'
import type { McpCaller } from '@/presentation/api/mcp/auth'
import type { CompiledTool } from '@/presentation/api/mcp/tool-compiler'
import type { Effect } from 'effect'

// ---------------------------------------------------------------------------
// Tool generator
// ---------------------------------------------------------------------------

/**
 * Compile the full set of admin-internal MCP tools by walking
 * `InternalTableRegistry`. Each registry entry produces TWO tools:
 *
 *   - `{appName}_{schema}_{table}_list` — list rows newest first, with optional
 *     `limit`, `since`, `where` and `after` (see `internal-list-arguments.ts`).
 *   - `{appName}_{schema}_{table}_read` — fetch a single row by primary key.
 *
 * Returns an empty array when `exposeInternals` is false — `MCP_EXPOSE_INTERNALS=false`
 * removes the entire internal surface from `tools/list`, even for admins
 *. The role-based filter in `filterToolsForRole` is the
 * second gate and runs downstream of this generator.
 *
 * No mutating tools (`_create / _update / _delete`) are emitted — the admin
 * MCP surface over auth + system pgSchemas is strictly observational
 *. The internal-table check in `mcp-tool-call.ts` would also
 * reject mutating dispatches at runtime even if a client crafted such a
 * tool name by hand, but we avoid emitting them in the first place so
 * the discovery surface is honest.
 */
export const compileInternalTools = (input: {
  readonly appName: string
  readonly exposeInternals: boolean
  readonly analyticsProfile: AnalyticsProfile
}): ReadonlyArray<CompiledTool> => {
  if (!input.exposeInternals) return []
  return InternalTableRegistry.filter((entry) =>
    isOfferedUnder(entry, input.analyticsProfile)
  ).flatMap((entry) => buildToolsForEntry(input.appName, entry))
}

// Under `audience-only` (the default, no `analytics` block included) raw analytics
// events are not offered: that profile answers aggregates only.
const isOfferedUnder = (entry: InternalTableEntry, profile: AnalyticsProfile): boolean =>
  profile === 'full' || !(entry.schema === 'system' && entry.name === 'analytics_events')

/**
 * The admin read tool that answers the same data better — shaped, redacted,
 * cursored and audited — keyed by registry table. A raw list names it in its
 * description so an assistant reaches for it first.
 */
const PREFERRED_ADMIN_READS: Readonly<Record<string, string>> = {
  'system.automation_runs': 'automation_runs_list',
  'system.automation_run_steps': 'automation_run_read',
}

const listToolDescription = (appName: string, entry: InternalTableEntry): string => {
  const preferred = PREFERRED_ADMIN_READS[`${entry.schema}.${entry.name}`]
  const preference =
    preferred === undefined
      ? ''
      : ` Prefer ${servedEngineToolName(adminReadToolName(appName, preferred))}: it answers this data as the admin API does, redacted and audited.`
  return (
    `List rows from ${entry.schema}.${entry.name} (admin-only, read-only), newest first. ` +
    `${entry.description}${preference}`
  )
}

const buildToolsForEntry = (
  appName: string,
  entry: InternalTableEntry
): ReadonlyArray<CompiledTool> => {
  const baseName = `${appName}_${entry.schema}_${entry.name}`
  const listName = `${baseName}_list`
  return [
    {
      name: listName,
      description: listToolDescription(appName, entry),
      // The ledger's own list tool is answered by its dedicated handler in
      // `audit.ts`, which reads the same four arguments under the same rules.
      inputSchema: { type: 'object', properties: LIST_TOOL_PROPERTIES },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: `${baseName}_read`,
      description: `Read a single row from ${entry.schema}.${entry.name} by id (admin-only, read-only). ${entry.description}`,
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
  ]
}

// ---------------------------------------------------------------------------
// Tool resolver
// ---------------------------------------------------------------------------

export interface ResolvedInternalTool {
  readonly entry: InternalTableEntry
  readonly operation: 'list' | 'read'
}

/**
 * Resolve an MCP tool name back to the `(InternalTableEntry, operation)` pair.
 * Returns `undefined` when the tool name does not match any
 * `{appName}_{auth|system}_{table}_{list|read}` shape — the caller falls
 * back to the user-defined-table dispatcher in `mcp-tool-call.ts`.
 *
 * Resolution is deterministic because the operation is always the trailing
 * token (one of `list` / `read`) AND the schema is always the first token
 * after the appName prefix. We also confirm the resolved
 * `(schema, tableName)` is a known registry entry — a viewer who hand-crafts
 * `crm_auth_made_up_table_list` doesn't accidentally hit the dispatcher and
 * leak a "table does not exist" error message that probes for valid tables.
 */
export const resolveInternalTool = (
  appName: string,
  toolName: string
): ResolvedInternalTool | undefined => {
  const prefix = `${appName}_`
  if (!toolName.startsWith(prefix)) return undefined
  const remainder = toolName.slice(prefix.length)

  // Must start with `auth_` or `system_` — guards against accidentally
  // claiming user-defined tools that happen to have an `_auth_` substring
  // somewhere mid-name (the user-defined-table validator rejects table
  // names with reserved prefixes, so this is belt-and-braces).
  const schema = remainder.startsWith('auth_')
    ? 'auth'
    : remainder.startsWith('system_')
      ? 'system'
      : undefined
  if (schema === undefined) return undefined

  const lastUnderscore = remainder.lastIndexOf('_')
  if (lastUnderscore <= 0) return undefined
  const operationSlice = remainder.slice(lastUnderscore + 1)
  if (operationSlice !== 'list' && operationSlice !== 'read') return undefined

  // Strip the `auth_` / `system_` prefix and the trailing `_list` / `_read`
  // suffix to get the bare table name. The middle slice may itself contain
  // underscores (e.g. `auth_two_factor` → table name `two_factor`).
  const schemaPrefix = `${schema}_`
  const tableName = remainder.slice(schemaPrefix.length, lastUnderscore)
  if (tableName.length === 0) return undefined

  const entry = InternalTableRegistry.find((e) => e.schema === schema && e.name === tableName)
  if (entry === undefined) return undefined

  return { entry, operation: operationSlice }
}

// ---------------------------------------------------------------------------
// Tool dispatcher
// ---------------------------------------------------------------------------

/**
 * Handle a `tools/call` invocation against an admin-internal tool.
 *
 * Admin-only, and only while `MCP_EXPOSE_INTERNALS` is on. Both are enforced
 * HERE, at call time, and not merely by `tools/list`: the tool names are
 * derivable from the app name and the registry, so hiding a tool protects
 * nothing — a hand-crafted call by name is refused with the SAME -32603
 * whichever gate it fails, so the caller cannot tell the switch from its role.
 * A key naming one organisation is told that a table filed with none does not
 * exist, and is given its own rows of every other.
 *
 * The audit-list tool (`_system_ai_tool_calls_list`) is intentionally NOT
 * routed here — `mcp-routes.ts` special-cases it and delegates to
 * `handleAuditListCall` in `mcp-audit.ts`, whose explicit 12-column projection
 * withholds `session_id` and `request_id`. The `SELECT *` below would expose
 * both, since `ai_tool_calls` declares `denylistFields: []`. That is the
 * reason for the ordering, not bookkeeping. This path, unlike that one, is
 * recorded in the tool-call ledger by its caller in `routes.ts`.
 *
 * Errors during the SELECT collapse to a structured -32603 error with
 * the underlying message redacted to `Internal query failed` so we never
 * leak schema-internals (column types, constraint violations) to the
 * caller. The full error is still surfaced via stderr by the calling
 * Hono handler when `c.json` serializes the error envelope.
 */
export const handleInternalToolCall = async (input: {
  readonly caller: McpCaller
  readonly resolved: ResolvedInternalTool
  readonly args: Record<string, unknown>
  /** `MCP_EXPOSE_INTERNALS` — off refuses every internal tool, admins included. */
  readonly exposeInternals: boolean
  readonly domainContext: RequestContext
  readonly analyticsProfile: AnalyticsProfile
  /** What a run row's trigger data is masked by: its automations and write-only fields. */
  readonly app: App
}): Promise<McpToolResult> => {
  const { entry } = input.resolved
  if (!input.exposeInternals || !isAdminTierCaller(input.caller)) {
    return toolFailure(-32_603, `Internal tool ${entry.schema}.${entry.name} is admin-only`)
  }
  if (!isOfferedUnder(entry, input.analyticsProfile)) {
    return toolFailure(-32_603, `Internal tool ${entry.schema}.${entry.name} is not offered`)
  }
  if (await readInternals(input, internalTableIsWithheld(entry))) {
    return toolNotFound(
      `${input.app.name}_${entry.schema}_${entry.name}_${input.resolved.operation}`
    )
  }

  if (input.resolved.operation === 'list') {
    return executeInternalList(input)
  }
  return executeInternalRead(input)
}

/** What reading an internal table, and showing its rows, takes. */
type InternalServices =
  McpInternalsRepository | AutomationRunRepository | OrganizationBoundary | RunHistoryJudge

/** Run one repository read, mapping any failure to the redacted -32603. */
const readInternals = async <A>(
  input: Pick<InternalCall, 'resolved' | 'domainContext'>,
  read: Effect.Effect<A, unknown, InternalServices>
): Promise<A> => {
  const { entry } = input.resolved
  try {
    return await runOnDomain(input.domainContext, read)
  } catch (error) {
    // A value the catalogue check let through and the database refused is
    // still the caller's mistake: invalid params, in the one constant message.
    if (isRefusedValue(error)) return toolFailure(-32_602, WHERE_VALUE_REFUSAL)
    // The caller gets a redacted message; the cause is kept server-side.
    logError(`[mcp-internals] list ${entry.schema}.${entry.name} failed`, error)
    return toolFailure(-32_603, 'Internal query failed')
  }
}

type InternalCall = {
  readonly resolved: ResolvedInternalTool
  readonly args: Record<string, unknown>
  readonly domainContext: RequestContext
  readonly app: App
}

/** The rows as this table answers them: a run, its steps, its requests and a tool call masked as their own reads mask them. */
const answeredRows = (
  { app, resolved: { entry } }: InternalCall,
  rows: ReadonlyArray<RunRow>
): Effect.Effect<ReadonlyArray<RunRow>, McpInternalsDatabaseError, InternalServices> => {
  return isLedgerTable(entry) ? ledgerRowsAsRead(app, rows) : answeredRunTables(app, entry, rows)
}

const executeInternalList = async (input: InternalCall): Promise<McpToolResult> => {
  const { entry } = input.resolved
  // The table's columns come off the engine's catalogue first: `where` and the
  // time column are validated against them, so no name a client typed reaches
  // SQL unless the table really has it and the denylist allows it.
  const columns = await readInternals(input, listInternalColumns(entry))
  // `toolFailure` throws the JSON-RPC error, so the refusal is raised OUTSIDE
  // `readInternals`, whose catch would otherwise turn it into -32603.
  const parsed = parseInternalListArguments(input.args, columns, entry.denylistFields)
  if (parsed._tag === 'Invalid') return toolFailure(-32_602, parsed.message)

  const answered = await readInternals(
    input,
    listAsShown(parsed.query, {
      read: (query) => listInternalRows(entry, query),
      show: (rows) => answeredRows(input, rows),
    })
  )
  return toolSuccess(answered.map((row) => stripDenylistedColumns(row, entry)))
}

const executeInternalRead = async (input: InternalCall): Promise<McpToolResult> => {
  const recordId = String(input.args['id'] ?? '')
  if (recordId.length === 0) {
    return toolFailure(-32_602, "Missing 'id' parameter")
  }

  try {
    // `recordId` is first-order user input (`args.id` off the JSON-RPC
    // envelope). It is bound as a VALUE inside the repository, never spliced as
    // text — quote doubling is not an escaping strategy, it is a coincidence
    // that holds until the first backslash or dollar-quote (S3).
    const row = await runOnDomain(
      input.domainContext,
      readInternalRow(input.resolved.entry, recordId)
    )
    if (row === undefined) {
      return toolSuccess(undefined)
    }
    const [answered] = await readInternals(input, answeredRows(input, [row]))
    return toolSuccess(answered && stripDenylistedColumns(answered, input.resolved.entry))
  } catch (error) {
    // The caller gets a redacted message; the cause is kept server-side.
    logError(
      `[mcp-internals] read ${input.resolved.entry.schema}.${input.resolved.entry.name} failed`,
      error
    )
    return toolFailure(-32_603, 'Internal query failed')
  }
}
