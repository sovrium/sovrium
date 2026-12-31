/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mcpResourceIdentifier, mcpResourcePath } from './mcp-resource-identity'

const KEYS = ['BASE_URL', 'MCP_MOUNT_PATH', 'MCP_RATE_LIMIT_PER_MINUTE'] as const

describe('mcpResourceIdentifier', () => {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]))

  beforeEach(() => {
    process.env.BASE_URL = 'https://crm.example.com'
    delete process.env.MCP_MOUNT_PATH
    delete process.env.MCP_RATE_LIMIT_PER_MINUTE
  })

  afterEach(() => {
    KEYS.forEach((key) => {
      const value = saved[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    })
  })

  test('is the origin plus /mcp when no mount path is set, as tokens already issued name it', () => {
    expect(mcpResourcePath()).toBe('/mcp')
    expect(mcpResourceIdentifier()).toBe('https://crm.example.com/mcp')
  })

  test('follows MCP_MOUNT_PATH', () => {
    process.env.MCP_MOUNT_PATH = '/api/mcp'
    expect(mcpResourcePath()).toBe('/api/mcp')
    expect(mcpResourceIdentifier()).toBe('https://crm.example.com/api/mcp')
  })

  test('falls back to /mcp rather than throwing when the MCP environment does not decode', () => {
    process.env.MCP_MOUNT_PATH = '/api/mcp'
    process.env.MCP_RATE_LIMIT_PER_MINUTE = '-1'
    expect(mcpResourcePath()).toBe('/mcp')
  })
})
