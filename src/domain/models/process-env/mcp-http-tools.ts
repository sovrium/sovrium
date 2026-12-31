/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseMcpEnvConfig, resolveMcpEnv, type ResolvedMcpEnvConfig } from './mcp'

/**
 * Whether a resolved MCP configuration mounts the AI tools over HTTP: MCP on,
 * over the `streamable-http` transport. With `stdio` the HTTP route is not
 * mounted, so no client reaches a table or an automation through it.
 *
 * The mount itself (`setupMcpRoutes`) asks this question, so every page that
 * names what the tools reach answers it the same way.
 */
export const servesMcpHttpTools = (
  config: Pick<ResolvedMcpEnvConfig, 'enabled' | 'transport'>
): boolean => config.enabled && config.transport === 'streamable-http'

/**
 * {@link servesMcpHttpTools} read off the environment, through the schema the
 * mount decodes with. Only `MCP_ENABLED` and `MCP_TRANSPORT` are decoded: a
 * stray value in any other variable has no say in whether the route exists.
 *
 * An environment that does not decode answers `false`: the mount decodes the
 * same two variables and refuses to boot on them, so that answer is only ever
 * read by a server that serves no AI tool.
 */
export const mcpHttpToolsMountedIn = (
  env: Readonly<Record<string, string | undefined>>
): boolean => {
  try {
    const decoded = parseMcpEnvConfig({
      MCP_ENABLED: env.MCP_ENABLED,
      MCP_TRANSPORT: env.MCP_TRANSPORT,
    })
    return servesMcpHttpTools(resolveMcpEnv(decoded))
  } catch {
    return false
  }
}
