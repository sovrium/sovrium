/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The tool catalogue an MCP mount may offer: every family compiled once at
 * mount time, with the reserved-name refusals that keep a config's own tools
 * from shadowing the engine's.
 */

import {
  compileConfigTools,
  findConfigToolTableCollision,
} from '@/application/use-cases/config/config-mcp-tools'
import { resolveAnalyticsProfile } from '@/domain/models/app/analytics/analytics-profile-service'
import {
  assertNoAdminReadToolCollision,
  compileAdminReadTools,
} from '@/presentation/api/mcp/admin-reads'
import { compileInternalTools } from '@/presentation/api/mcp/internals'
import { compileMcpTools, type CompiledTool } from '@/presentation/api/mcp/tool-compiler'
import type { App } from '@/domain/models/app'
import type { AnalyticsProfile } from '@/domain/models/app/analytics/analytics-profile-service'
import type { ResolvedMcpEnvConfig } from '@/domain/models/process-env/mcp'

/**
 * Compile every tool family the mount may offer, refusing a config whose own
 * tools would answer to a reserved name. Each family's gate is applied here or
 * downstream in `filterToolsForCaller` (`tool-visibility.ts`).
 */
export const compileToolCatalog = (
  app: App,
  config: ResolvedMcpEnvConfig
): ReadonlyArray<CompiledTool> =>
  compileFamilies(app, {
    exposeInternals: config.exposeInternals,
    analyticsProfile: resolveAnalyticsProfile(app.analytics),
  })

/**
 * Every tool this instance could ever serve: each family compiled as if every
 * switch were on (internals and admin reads exposed, raw analytics events
 * offered). The served-name collision check reads this, never the tools of
 * this boot alone, so turning a switch on can never stop an instance booting.
 */
export const compileEveryServableTool = (app: App): ReadonlyArray<CompiledTool> =>
  compileFamilies(app, {
    exposeInternals: true,
    analyticsProfile: 'full',
  })

/** What decides which tools each family compiles. */
interface FamilySwitches {
  readonly exposeInternals: boolean
  readonly analyticsProfile: AnalyticsProfile
}

const compileFamilies = (app: App, switches: FamilySwitches): ReadonlyArray<CompiledTool> => {
  // Refused at tool-COMPILE time, where the app name and the table names are
  // both in hand — never by letting one resolver win the name and leaving the
  // other silently unreachable. Same reasoning as `isReservedInternalPrefix`,
  // on an exact name rather than a prefix.
  assertNoConfigToolCollision(app)

  const userTools = compileMcpTools(app)
  // Same refusal as the config family's, on the admin read tools' exact names,
  // and regardless of `MCP_EXPOSE_INTERNALS` so the switch never decides a boot.
  assertNoAdminReadToolCollision(app, userTools)
  // M-14: append the full admin-internals surface — every entry in
  // `InternalTableRegistry` becomes a `_list` + `_read` tool pair (incl.
  // `{appName}_system_ai_tool_calls_list`, the M-13 audit-list tool, which
  // the registry-driven generator now emits alongside everything else).
  // The viewer/member role-filter in `filterToolsForRole` strips ALL
  // `_auth_*` / `_system_*` tools downstream regardless of operation.
  const internalTools = compileInternalTools({
    appName: app.name,
    exposeInternals: switches.exposeInternals,
    analyticsProfile: switches.analyticsProfile,
  })
  // There are no config-mutation tools (config-code-only, [internal ref]): config
  // changes ONLY by editing the app config file.
  // A8 surface 9: four static read tools, derived from `app.name` alone and
  // never from `app.tables[]`, so no configuration can add, remove or rename
  // one. The role filter downstream keeps them admin-only.
  const configTools = compileConfigTools(app.name)
  // The admin read tools: the admin API's reads, gated by the same switch as
  // the internals and kept admin-only by the same role filter.
  const adminReadTools = compileAdminReadTools({
    appName: app.name,
    exposeInternals: switches.exposeInternals,
  })
  return [...userTools, ...internalTools, ...configTools, ...adminReadTools]
}

/**
 * Refuse a config whose table names would shadow an A8 config tool.
 *
 * A table called `config` compiles to `{app}_config_read` — the same name the
 * config tool answers to. Refusing loudly, naming the table, is the only
 * option that never silently drops either the operator's data tool or the
 * surface A8 authorised.
 */
const assertNoConfigToolCollision = (app: Readonly<App>): void => {
  const collision = findConfigToolTableCollision((app.tables ?? []).map((table) => table.name))
  if (collision === undefined) return
  throw new Error(
    `MCP tool-name collision: the table '${collision}' compiles to '${app.name}_config_read', ` +
      `which is the name of this instance's configuration read tool. Rename the table — ` +
      `'config' is reserved on the MCP surface for the same reason 'auth_*' and 'system_*' are.`
  )
}
