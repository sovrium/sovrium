/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the AI tools would let an account change nothing.
 *
 * Judged by the two rules the tools themselves apply, never by a list of its
 * own: the tools `tools/list` would offer the account on a connection that
 * may read and change ({@link filterToolsForCaller}), and the rule that
 * withholds the tools that change something from a read-only connection
 * ({@link toolChangesNothing}). An account offered none that the second rule
 * withholds changes nothing through them, whichever family would have changed
 * something: a table write, an action, a manual automation, or a family added
 * later.
 *
 * The consent screen asks no question of such an account, and its connection
 * is read only. The consent doors and the screen live in another slug, so the
 * composition root builds this judge and hands it to them.
 */

import { Context as EffectContext } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { servesMcpHttpTools } from '@/domain/models/process-env/mcp-http-tools'
import { loadAutomationStanding } from '@/presentation/api/mcp/automation-call'
import { mapUserRoleToMcpRole } from '@/presentation/api/mcp/caller-tier'
import { resolvedMcpEnvOf } from '@/presentation/api/mcp/mount-env'
import { toolChangesNothing } from '@/presentation/api/mcp/read-key-tools'
import { compileToolCatalog } from '@/presentation/api/mcp/tool-catalog'
import { filterToolsForCaller } from '@/presentation/api/mcp/tool-visibility'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { RequestContext } from '@/infrastructure/logging/request-effect'
import type { CompiledTool } from '@/presentation/api/mcp/tool-compiler'

/** The account judged: its id, and the role its records are read with. */
interface JudgedAccount {
  readonly userId: string
  readonly role: string
}

/**
 * The judge for `app`: answers `true` when the AI tools would let the account
 * change nothing, and `undefined` when no AI tool is served over HTTP (MCP
 * off, or served over stdio only), so there is nothing to judge. The tool
 * catalog is compiled on the first question, from the configuration the mount
 * validated at boot.
 *
 * @param app - the app configuration
 * @param domainContext - the services the MCP mount reads with
 * @returns the judge
 */
export const aiChangeJudgeOf = (app: App, domainContext: RequestContext) => {
  // The catalog, compiled once, on the first question.
  let tools: ReadonlyArray<CompiledTool> | undefined
  return async (account: JudgedAccount, reach: OrganizationReach): Promise<boolean | undefined> => {
    const config = resolvedMcpEnvOf(EffectContext.get(domainContext, ProcessEnv))
    if (!servesMcpHttpTools(config)) return undefined
    const role = mapUserRoleToMcpRole(account.role, app)
    if (role === undefined) return true
    tools ??= compileToolCatalog(app, config)
    const caller = { role, userId: account.userId, accountRole: account.role }
    // Judged in the organisation she works in, where a grant may name her role.
    const inside = EffectContext.add(domainContext, OrganizationBoundary, reach)
    const standing = await loadAutomationStanding(inside, caller)
    const offered = await filterToolsForCaller(
      { tools, app, domainContext: inside },
      caller,
      standing
    )
    return offered.every((tool) => toolChangesNothing(app, tool.name))
  }
}
