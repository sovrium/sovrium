/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mcpHttpToolsMountedIn, servesMcpHttpTools } from './mcp-http-tools'

describe('servesMcpHttpTools()', () => {
  test('serves the tools only when MCP is on over streamable-http', () => {
    expect(servesMcpHttpTools({ enabled: true, transport: 'streamable-http' })).toBe(true)
    expect(servesMcpHttpTools({ enabled: true, transport: 'stdio' })).toBe(false)
    expect(servesMcpHttpTools({ enabled: false, transport: 'streamable-http' })).toBe(false)
  })
})

describe('mcpHttpToolsMountedIn()', () => {
  test('is off by default', () => {
    expect(mcpHttpToolsMountedIn({})).toBe(false)
  })

  test('is on when MCP is enabled and the transport is left to its default', () => {
    expect(mcpHttpToolsMountedIn({ MCP_ENABLED: 'true' })).toBe(true)
    expect(mcpHttpToolsMountedIn({ MCP_ENABLED: '1', MCP_TRANSPORT: 'streamable-http' })).toBe(true)
  })

  test('is off when MCP is enabled over stdio', () => {
    expect(mcpHttpToolsMountedIn({ MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' })).toBe(false)
  })

  test('is off when the switch or the transport does not decode', () => {
    expect(mcpHttpToolsMountedIn({ MCP_ENABLED: 'yes' })).toBe(false)
    expect(mcpHttpToolsMountedIn({ MCP_ENABLED: 'true', MCP_TRANSPORT: 'tcp' })).toBe(false)
  })

  test('ignores a value the mount does not decode for this question', () => {
    expect(mcpHttpToolsMountedIn({ MCP_ENABLED: 'true', MCP_RATE_LIMIT_PER_MINUTE: 'lots' })).toBe(
      true
    )
  })
})
