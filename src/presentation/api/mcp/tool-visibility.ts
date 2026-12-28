/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which compiled MCP tools a caller is OFFERED over `tools/list`.
 *
 * Offering is not the enforcement — every admin-only family re-checks the
 * caller when it is called by name — but it is what keeps a credential from
 * being told a tool exists that it may not use.
 */

import { Effect } from 'effect'
import {
  adminReadToolNames,
  resolveAdminReadOperation,
} from '@/application/use-cases/admin/admin-read-registry'
import { isOfWholeApp, wholeAppIsWithheld } from '@/application/use-cases/admin/whole-app-read'
import { isConfigToolName } from '@/application/use-cases/config/config-mcp-tools'
import { internalTableIsWithheld } from '@/application/use-cases/mcp/internal-table-reads'
import { MCP_CONSOLE_SCOPE } from '@/domain/models/app/auth/mcp-oauth-scope-service'
import { runOnDomain } from '@/infrastructure/logging/request-effect'
import { type McpCaller } from '@/presentation/api/mcp/auth'
import {
  automationToolIsOffered,
  type AutomationStanding,
} from '@/presentation/api/mcp/automation-call'
import { isAdminTierCaller } from '@/presentation/api/mcp/caller-tier'
import { resolveInternalTool } from '@/presentation/api/mcp/internals'
import { credentialAdmitsTool } from '@/presentation/api/mcp/read-key-tools'
import {
  callerListsTable,
  resolveAuthority,
  resolveTableTool,
} from '@/presentation/api/mcp/table-tool-reach'
import { toolFailure } from '@/presentation/api/mcp/tool-call-helpers'
import {
  authorityOnTable,
  isReadOperation,
  tableToolIsOffered,
} from '@/presentation/api/runtime/table-tool-authority'
import type { App } from '@/domain/models/app'
import type { RequestContext } from '@/infrastructure/logging/request-effect'
import type { CompiledTool } from '@/presentation/api/mcp/tool-compiler'

/**
 * Filter the compiled tool catalog by what needs no table permission — the
 * first of the two filters `tools/list` applies. Every role, a viewer
 * included, is offered a table's tools by that table's own `permissions`
 * afterwards ({@link filterToolsForCaller}), never by tier.
 *
 * Internal tools (`{app}_auth_*`, `{app}_system_*`), the config family and the
 * admin reads are admin-only. The `MCP_EXPOSE_INTERNALS=false` switch upstream
 * removes the internal tools entirely; this filter is the per-role gate for
 * the rest.
 *
 * Manual automations are offered by the run's own role decision rather than by
 * tier ({@link automationToolIsOffered}): a role sees exactly the automations
 * `tools/call` would run for it.
 *
 * A read key is offered only the tools that change nothing, whatever its role,
 * and a limited key only the ones its limits leave it.
 *
 * An OAuth connection is offered the app's tools, not the operator console's:
 * the console tools are listed to it only when its token holds the `console`
 * scope ({@link listsConsoleTools}). Offered is not permitted: an admin-tier
 * token calling one by name is answered as the admin API answers her.
 */
export const filterToolsForRole = (
  tools: ReadonlyArray<CompiledTool>,
  caller: Readonly<McpCaller>,
  app: App,
  standing: AutomationStanding
): ReadonlyArray<CompiledTool> =>
  tools.filter(
    (tool) =>
      (!isInternalTool(tool.name, app) || listsConsoleTools(caller)) &&
      automationToolIsOffered(app, tool.name, caller, standing) &&
      // A read key is offered only what changes nothing, a limited one only
      // what its limits leave it (`read-key-tools.ts`).
      credentialAdmitsTool(caller, app, tool.name)
  )

/**
 * The tools `tools/list` offers `caller`: those her tier may see
 * ({@link filterToolsForRole}), narrowed per table by the permissions the
 * records API applies — her account role and her groups. A table's read tools
 * (`_list`, `_read`) are offered only where the records list would answer her
 * ({@link callerListsTable}); each write tool (`_create`, `_update`, `_delete`)
 * only where the table's `permissions` admit her to that write. A table she may
 * write without reading keeps its write tools; one she may neither read nor
 * write offers her no tool at all. Her permission identity — groups and
 * assignment roles — is looked up once for every table, and each table's list
 * is asked once. A caller held to one organisation is not offered the console
 * tools its key would be refused ({@link withoutWithheldTools}).
 */
export const filterToolsForCaller = async (
  dispatch: {
    readonly tools: ReadonlyArray<CompiledTool>
    readonly app: App
    readonly domainContext: RequestContext
  },
  caller: Readonly<McpCaller>,
  standing: AutomationStanding
): Promise<ReadonlyArray<CompiledTool>> => {
  const { app, domainContext } = dispatch
  const offered = await withoutWithheldTools(
    dispatch,
    filterToolsForRole(dispatch.tools, caller, app, standing)
  )
  const tableTools = offered.flatMap((tool) => {
    const resolved = resolveTableTool(app, tool.name)
    return resolved === undefined ? [] : [resolved]
  })
  if (tableTools.length === 0) return offered
  const tables = [...new Set(tableTools.map((resolved) => resolved.table))]
  const authority = await resolveAuthority(app, caller, tables, domainContext)
  const readTables = [
    ...new Set(
      tableTools
        .filter((resolved) => isReadOperation(resolved.operation))
        .map((resolved) => resolved.table)
    ),
  ]
  const listed = await Promise.all(
    readTables.map((table) =>
      callerListsTable(app, table, caller, {
        domainContext,
        authority: authorityOnTable(authority, table),
      })
    )
  )
  const listedTables = new Set(readTables.filter((_, index) => listed[index] === true))
  return offered.filter((tool) => {
    const resolved = resolveTableTool(app, tool.name)
    if (resolved === undefined) return true
    // The one judgement the consent screen names a table by, too.
    return tableToolIsOffered(app, resolved.table, resolved.operation, {
      authority: authorityOnTable(authority, resolved.table),
      listsTable: listedTables.has(resolved.table),
    })
  })
}

/**
 * `offered` without the console tools withheld from a caller held to one
 * organisation: the reads of what the whole app holds, and the raw tables whose
 * rows belong to no organisation. The two judgements are those a call by name
 * is answered with, so the list never names a tool the call says is unknown.
 * No statement is run; anybody else keeps every tool.
 */
const withoutWithheldTools = async (
  { app, domainContext }: { readonly app: App; readonly domainContext: RequestContext },
  offered: ReadonlyArray<CompiledTool>
): Promise<ReadonlyArray<CompiledTool>> => {
  if (!offered.some((tool) => isInternalTool(tool.name, app))) return offered
  return runOnDomain(
    domainContext,
    Effect.gen(function* () {
      if (!(yield* wholeAppIsWithheld)) return offered
      return yield* Effect.filter(offered, ({ name }) => {
        if (isOfWholeApp(resolveAdminReadOperation(app, name))) return Effect.succeed(false)
        const internal = resolveInternalTool(app.name, name)
        return internal === undefined
          ? Effect.succeed(true)
          : Effect.map(internalTableIsWithheld(internal.entry), (withheld) => !withheld)
      })
    })
  )
}

/**
 * Refuse an admin-only tool called by an admin-tier credential the admin plane
 * holds for a passkey ({@link McpCaller.heldForPasskey}), naming the tool and
 * the requirement — the refusal every admin-only family shares, so the four
 * cannot drift apart. It runs BEFORE the `MCP_EXPOSE_INTERNALS` switch and
 * before any read: a held credential never learns how the switch is set, and
 * no admin audit event is written. Every other caller and tool passes through.
 */
export const refuseHeldAdminTool = (
  caller: Readonly<Pick<McpCaller, 'heldForPasskey'>>,
  app: Pick<App, 'name' | 'auth'>,
  toolName: string
): void => {
  if (caller.heldForPasskey !== true || !isInternalTool(toolName, app)) return
  toolFailure(
    -32_603,
    `Tool ${toolName} requires an administrator passkey: this app requires administrators ` +
      'to sign in with a passkey, and an API key never satisfies it. Authorise this client ' +
      'through OAuth from a session you opened with a passkey.'
  )
}

/**
 * Whether the operator console's tools (internals, admin reads, config reads)
 * are LISTED to `caller`: an admin-tier caller holding an API key, or an OAuth
 * token that asked for the `console` scope. It narrows the list only; every
 * console tool re-checks the caller's tier when it is called.
 */
const listsConsoleTools = (caller: Readonly<McpCaller>): boolean =>
  isAdminTierCaller(caller) &&
  (caller.credential !== 'oauth' || caller.scopes?.includes(MCP_CONSOLE_SCOPE) === true)

const isInternalTool = (toolName: string, app: Pick<App, 'name' | 'auth'>): boolean => {
  // Tool naming convention: `{appName}_auth_{table}_{op}` and
  // `{appName}_system_{table}_{op}`. They are matched as a PREFIX, never as a
  // word anywhere in the name: a user table cannot be named `auth_*` or
  // `system_*` (the cross-validator rejects those at decode time), so the
  // prefix never meets a user table, while a table called `ops_system_notes`
  // compiles to `{app}_ops_system_notes_list` and stays an ordinary data tool.
  //
  // The config family ([internal ref] A8 surface 9) is matched by EXACT NAME for the
  // same reason: only the exact name `config` is refused as a table name, so a
  // table called `config_backup` compiles to `{app}_config_backup_list`, an
  // ordinary data tool.
  return (
    toolName.startsWith(`${app.name}_auth_`) ||
    toolName.startsWith(`${app.name}_system_`) ||
    isConfigToolName(app.name, toolName) ||
    adminReadToolNames(app).has(toolName)
  )
}
