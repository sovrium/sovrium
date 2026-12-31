/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mcpHttpToolsMountedIn } from '@/domain/models/process-env/mcp-http-tools'
import { isMcpEndpointRequest } from '@/presentation/api/middleware/api-ip-ceiling'
import { resolvedMcpEnvOf } from './mount-env'
import { buildBodyRefusal } from './rate-limit'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { Context } from 'hono'

/**
 * How the MCP endpoint answers a body refused ahead of it (too long, or listing
 * too many objects keyed by high numbers alone): `413` with a JSON-RPC error,
 * the shape its clients read. Nothing for any other request.
 */
export const mcpBodyRefusalFor = (env: ProcessEnvShape): ((c: Context) => Response | undefined) => {
  if (!mcpHttpToolsMountedIn(env)) return () => undefined
  const { mountPath } = resolvedMcpEnvOf(env)
  return (c) => (isMcpEndpointRequest(c, mountPath) ? buildBodyRefusal() : undefined)
}
