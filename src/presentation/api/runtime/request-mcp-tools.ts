/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mcpHttpToolsMountedIn } from '@/domain/models/process-env/mcp-http-tools'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import type { Context } from 'hono'

/**
 * Whether the server answering this request serves the AI tools over HTTP:
 * the question the MCP mount asks, read off the request's environment
 * ({@link requestEnv}).
 *
 * @param c - the request's context
 * @returns `true` when the MCP route is mounted
 */
export const mcpToolsServedFor = (c: Context): boolean => mcpHttpToolsMountedIn(requestEnv(c))
