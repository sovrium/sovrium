/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MCP_ENV_DEFAULTS, parseMcpEnvConfig, resolveMcpEnv } from './mcp'
import { preBindOrigin } from './server'

/**
 * The path the MCP endpoint is mounted at (`MCP_MOUNT_PATH`, default `/mcp`),
 * decoded by the same schema the mount reads, so the route, the OAuth resource
 * identifier and the console's address can never name two different paths.
 *
 * An environment that does not decode falls back to the default: with MCP on,
 * the mount decodes the same variables and refuses to boot on them, so the
 * fallback is only ever read by a server that serves no MCP endpoint.
 */
export const mcpMountPathOf = (env: Readonly<Record<string, string | undefined>>): string => {
  try {
    return resolveMcpEnv(parseMcpEnvConfig(env)).mountPath
  } catch {
    return MCP_ENV_DEFAULTS.mountPath
  }
}

/**
 * The canonical RFC 8707 / RFC 9728 protected-resource identifier of the MCP
 * endpoint: the server's pre-bind origin plus the mount path. It is bound into
 * every issued token's `aud`, so the resource server must expect exactly this
 * string and nothing request-derived.
 */
export const mcpResourceIdentifierOf = (
  env: Readonly<Record<string, string | undefined>>
): string => `${preBindOrigin(env)}${mcpMountPathOf(env)}`

/**
 * The issuer every MCP access token carries: the sign-in library mounts under
 * `/api/auth`, so its `iss` claim is the origin plus that base path, not the
 * bare origin.
 */
export const mcpTokenIssuerOf = (env: Readonly<Record<string, string | undefined>>): string =>
  `${preBindOrigin(env)}/api/auth`
