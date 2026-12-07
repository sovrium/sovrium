/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type JSONRPCRequest,
  type Result,
  type ServerContext,
} from '@modelcontextprotocol/server'

/**
 * The MCP `Server` the HTTP mount builds for each request.
 *
 * It differs from the SDK's in one answer. An older client opens with
 * `initialize`, and the SDK validates that request's params before answering
 * it; a `protocolVersion` that is not a string fails that validation as a plain
 * error, which the SDK reports as `-32603` (internal error). It is the client's
 * mistake, not the server's: JSON-RPC names it `-32602` (invalid params), and a
 * client reading `-32603` would retry a request that can never succeed. So the
 * `initialize` handler refuses a non-string version first, in those words.
 *
 * A version that IS a string, known or not, still reaches the SDK, which
 * answers it in that revision or proposes the newest older one it speaks.
 *
 * The hook is `_wrapHandler`, the SDK's own protected seam for subclasses to
 * add validation to a registered handler; the base constructor registers
 * `initialize` through it, so the override is in place from the first request.
 */
export class McpRouteServer extends Server {
  protected override _wrapHandler(
    method: string,
    handler: (request: JSONRPCRequest, ctx: ServerContext) => Promise<Result>
  ): (request: JSONRPCRequest, ctx: ServerContext) => Promise<Result> {
    const wrapped = super._wrapHandler(method, handler)
    if (method !== 'initialize') return wrapped
    return async (request, ctx) => {
      const params = request.params as { readonly protocolVersion?: unknown } | undefined
      if (typeof params?.protocolVersion !== 'string') {
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          'Invalid params for initialize: protocolVersion must be a string'
        )
      }
      return wrapped(request, ctx)
    }
  }
}
