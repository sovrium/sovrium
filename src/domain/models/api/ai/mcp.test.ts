/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  mcpServerStatusSchema,
  mcpClientServerSchema,
  mcpClientStatusSchema,
  mcpClientToolSchema,
  mcpClientToolsSchema,
  mcpDisabledSchema,
} from './mcp'

describe('mcpServerStatusSchema', () => {
  test('parses an enabled server status', () => {
    const status = decodeOrThrow(mcpServerStatusSchema)({
      enabled: true,
      transport: 'sse',
      mountPath: '/api/mcp',
    })
    expect(status.enabled).toBe(true)
    expect(status.transport).toBe('sse')
  })

  test('rejects enabled: false', () => {
    expect(() =>
      decodeOrThrow(mcpServerStatusSchema)({
        enabled: false,
        transport: 'sse',
        mountPath: '/api/mcp',
      })
    ).toThrow()
  })

  test('rejects a missing mountPath', () => {
    expect(() =>
      decodeOrThrow(mcpServerStatusSchema)({ enabled: true, transport: 'sse' })
    ).toThrow()
  })
})

describe('mcpClientServerSchema', () => {
  test('keeps a connected server and its tool count, keys in their order', () => {
    const body = {
      name: 'registry',
      url: 'https://mcp.example.com/',
      authType: 'header',
      headerName: 'X-Api-Key',
      status: 'connected',
      toolCount: 2,
    }
    const server = decodeOrThrow(mcpClientServerSchema)(body)
    expect(server).toEqual(body as never)
    expect(Object.keys(server)).toEqual(Object.keys(body))
  })

  test.each(['unavailable', 'refused', 'error'] as const)('keeps why a server is %s', (status) => {
    const server = decodeOrThrow(mcpClientServerSchema)({
      name: 'registry',
      url: 'https://mcp.example.com/',
      authType: 'none',
      status,
      reason: 'the server answered HTTP 502',
    })
    expect(server.status).toBe(status)
    expect(server.reason).toBe('the server answered HTTP 502')
    expect(server.headerName).toBeUndefined()
  })

  test('rejects a state the client never reports', () => {
    expect(() =>
      decodeOrThrow(mcpClientServerSchema)({
        name: 'registry',
        url: 'https://mcp.example.com/',
        authType: 'none',
        status: 'connecting',
      })
    ).toThrow()
  })

  test('rejects an unknown auth type', () => {
    expect(() =>
      decodeOrThrow(mcpClientServerSchema)({
        name: 'registry',
        url: 'https://mcp.example.com/',
        authType: 'oauth',
        status: 'connected',
      })
    ).toThrow()
  })

  test('rejects a server with no name', () => {
    expect(() =>
      decodeOrThrow(mcpClientServerSchema)({
        url: 'https://mcp.example.com/',
        authType: 'none',
        status: 'connected',
      })
    ).toThrow()
  })
})

describe('mcpClientStatusSchema', () => {
  test('keeps an undeclared server with the agents naming it, and no address', () => {
    const body = {
      enabled: true,
      servers: [
        {
          name: 'filings',
          status: 'undeclared',
          agents: ['filings-agent'],
          reason: 'MCP_CLIENT_SERVERS does not declare it',
        },
      ],
    }
    const status = decodeOrThrow(mcpClientStatusSchema)(body)
    expect(status).toEqual(body as never)
    expect('url' in status.servers[0]!).toBe(false)
  })

  test('parses an enabled client with servers', () => {
    const status = decodeOrThrow(mcpClientStatusSchema)({
      enabled: true,
      servers: [
        {
          name: 'registry',
          url: 'https://a.example.com/',
          authType: 'none',
          status: 'connected',
          toolCount: 2,
        },
        {
          name: 'billing',
          url: 'https://b.example.com/',
          authType: 'bearer',
          status: 'unavailable',
          reason: 'connection refused',
        },
      ],
    })
    expect(status.servers).toHaveLength(2)
  })

  test('accepts an empty servers array', () => {
    const status = decodeOrThrow(mcpClientStatusSchema)({ enabled: true, servers: [] })
    expect(status.servers).toEqual([])
  })

  test('keeps client mode off when it lists only servers agents name and nobody declares', () => {
    const body = {
      enabled: false,
      servers: [
        {
          name: 'filings',
          status: 'undeclared',
          agents: ['filings-agent'],
          reason: 'MCP_CLIENT_SERVERS does not declare it',
        },
      ],
    }
    expect(decodeOrThrow(mcpClientStatusSchema)(body)).toEqual(body as never)
  })
})

const lookupTool = {
  server: 'registry',
  name: 'search',
  description: 'Search the knowledge base',
  inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
}

describe('mcpClientToolSchema', () => {
  test('keeps the server and the argument schema, keys in their order', () => {
    const tool = decodeOrThrow(mcpClientToolSchema)(lookupTool)
    expect(tool).toEqual(lookupTool)
    expect(Object.keys(tool)).toEqual(['server', 'name', 'description', 'inputSchema'])
  })

  test('rejects a tool with no argument schema', () => {
    const { inputSchema: _inputSchema, ...partial } = lookupTool
    expect(() => decodeOrThrow(mcpClientToolSchema)(partial)).toThrow()
  })
})

describe('mcpClientToolsSchema', () => {
  test('parses an enabled client with a tool catalog', () => {
    const tools = decodeOrThrow(mcpClientToolsSchema)({
      enabled: true,
      tools: [lookupTool],
    })
    expect(tools.tools).toHaveLength(1)
  })

  test('accepts an empty tool catalog', () => {
    const tools = decodeOrThrow(mcpClientToolsSchema)({ enabled: true, tools: [] })
    expect(tools.tools).toEqual([])
  })

  test('rejects enabled: false', () => {
    expect(() => decodeOrThrow(mcpClientToolsSchema)({ enabled: false, tools: [] })).toThrow()
  })
})

describe('mcpDisabledSchema', () => {
  test('parses a disabled envelope', () => {
    const disabled = decodeOrThrow(mcpDisabledSchema)({
      enabled: false,
      error: 'MCP server mode is disabled',
    })
    expect(disabled.enabled).toBe(false)
    expect(disabled.error).toBe('MCP server mode is disabled')
  })

  test('rejects enabled: true', () => {
    expect(() => decodeOrThrow(mcpDisabledSchema)({ enabled: true, error: 'x' })).toThrow()
  })

  test('rejects a missing error message', () => {
    expect(() => decodeOrThrow(mcpDisabledSchema)({ enabled: false })).toThrow()
  })
})
