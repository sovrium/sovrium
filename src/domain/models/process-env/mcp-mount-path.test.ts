/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mcpMountPathOf, mcpResourceIdentifierOf, mcpTokenIssuerOf } from './mcp-mount-path'

describe('mcpMountPathOf', () => {
  test('reads the default mount when MCP_MOUNT_PATH is unset', () => {
    expect(mcpMountPathOf({})).toBe('/mcp')
  })

  test('reads the mount path the operator set', () => {
    expect(mcpMountPathOf({ MCP_MOUNT_PATH: '/api/mcp' })).toBe('/api/mcp')
  })

  test('falls back to the default on an environment that does not decode', () => {
    expect(mcpMountPathOf({ MCP_RATE_LIMIT_PER_MINUTE: 'lots' })).toBe('/mcp')
  })
})

describe('mcpResourceIdentifierOf', () => {
  test('joins the declared origin and the default mount', () => {
    expect(mcpResourceIdentifierOf({ BASE_URL: 'https://app.example.com' })).toBe(
      'https://app.example.com/mcp'
    )
  })

  test('follows the mount path the operator set', () => {
    expect(
      mcpResourceIdentifierOf({ BASE_URL: 'https://app.example.com', MCP_MOUNT_PATH: '/api/mcp' })
    ).toBe('https://app.example.com/api/mcp')
  })
})

describe('mcpTokenIssuerOf', () => {
  test('is the origin under the sign-in base path', () => {
    expect(mcpTokenIssuerOf({ BASE_URL: 'https://app.example.com' })).toBe(
      'https://app.example.com/api/auth'
    )
  })
})
