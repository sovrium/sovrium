/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { McpHttpFailure, type McpHttpPost, type McpHttpRequest } from './mcp-http'
import { connectMcpServer, type SessionDeps } from './mcp-session'
import type { McpClientServerConfig } from '@/domain/models/process-env/mcp-client'

/** A scripted transport: records every request, answers by JSON-RPC method. */
const scripted = (
  answer: (method: string, request: McpHttpRequest) => ReturnType<McpHttpPost>
): { readonly post: McpHttpPost; readonly sent: McpHttpRequest[] } => {
  const sent: McpHttpRequest[] = []
  return {
    sent,
    post: (request) => {
      sent.push(request)
      const { method } = JSON.parse(request.body) as { method: string }
      return answer(method, request)
    },
  }
}

const json = (id: number | undefined, result: unknown, sessionId?: string) =>
  Effect.succeed({
    status: id === undefined ? 202 : 200,
    contentType: 'application/json',
    sessionId,
    body: id === undefined ? '' : JSON.stringify({ jsonrpc: '2.0', id, result }),
  })

const idOf = (request: McpHttpRequest): number =>
  (JSON.parse(request.body) as { id?: number }).id ?? -1

const happyServer = (method: string, request: McpHttpRequest): ReturnType<McpHttpPost> => {
  if (method === 'initialize') {
    return json(idOf(request), { protocolVersion: '2025-06-18' }, 'sess-1')
  }
  if (method === 'notifications/initialized') return json(undefined, undefined)
  if (method === 'tools/list') {
    return json(idOf(request), {
      tools: [{ name: 'lookup', description: 'd', inputSchema: { type: 'object' } }],
    })
  }
  return json(idOf(request), { content: [{ type: 'text', text: 'Echo secret-token-1' }] })
}

const server: McpClientServerConfig = {
  name: 'registry',
  url: 'https://registry.example.com/mcp',
  authType: 'bearer',
  token: 'secret-token-1',
}

const depsFor = (post: McpHttpPost): SessionDeps => {
  let id = 0
  return { post, timeoutMs: 1000, nextId: () => ++id, resolve: async () => ['93.184.216.34'] }
}

// The guard reads the opt-out flag from the environment; keep these tests on
// the default (guarded) posture whatever the shell exported.
const saved = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
const savedInsecure = process.env['SOVRIUM_ALLOW_INSECURE']
beforeEach(() => {
  delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
  delete process.env['SOVRIUM_ALLOW_INSECURE']
})
afterEach(() => {
  if (saved !== undefined) process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = saved
  if (savedInsecure !== undefined) process.env['SOVRIUM_ALLOW_INSECURE'] = savedInsecure
})

describe('connectMcpServer', () => {
  test('runs the handshake in protocol order, keeping the session id and the credential', async () => {
    const transport = scripted(happyServer)
    const outcome = await Effect.runPromise(connectMcpServer(depsFor(transport.post), server))
    expect(outcome.state).toBe('connected')
    expect(transport.sent.map((r) => (JSON.parse(r.body) as { method: string }).method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/list',
    ])
    expect(
      transport.sent.every((r) => r.headers['Authorization'] === 'Bearer secret-token-1')
    ).toBe(true)
    expect(transport.sent[0]?.headers['Mcp-Session-Id']).toBeUndefined()
    expect(transport.sent[2]?.headers['Mcp-Session-Id']).toBe('sess-1')
    expect(transport.sent[2]?.headers['MCP-Protocol-Version']).toBe('2025-06-18')
  })

  test('follows nextCursor', async () => {
    const transport = scripted((method, request) => {
      if (method !== 'tools/list') return happyServer(method, request)
      const cursor = (JSON.parse(request.body) as { params?: { cursor?: string } }).params?.cursor
      return cursor === undefined
        ? json(idOf(request), { tools: [{ name: 'a' }], nextCursor: 'p2' })
        : json(idOf(request), { tools: [{ name: 'b' }] })
    })
    const outcome = await Effect.runPromise(connectMcpServer(depsFor(transport.post), server))
    expect(outcome.state === 'connected' && outcome.session.tools.map((t) => t.name)).toEqual([
      'a',
      'b',
    ])
  })

  test('refuses a loopback address before sending anything', async () => {
    const transport = scripted(happyServer)
    const outcome = await Effect.runPromise(
      connectMcpServer(depsFor(transport.post), { ...server, url: 'http://127.0.0.1:9/mcp' })
    )
    expect(outcome).toMatchObject({ state: 'refused' })
    expect(outcome.state !== 'connected' && outcome.reason).toMatch(/loopback/)
    expect(transport.sent).toEqual([])
  })

  test('refuses a public name that resolves inside the network', async () => {
    const transport = scripted(happyServer)
    const outcome = await Effect.runPromise(
      connectMcpServer({ ...depsFor(transport.post), resolve: async () => ['10.0.0.7'] }, server)
    )
    expect(outcome).toMatchObject({ state: 'refused' })
    expect(transport.sent).toEqual([])
  })

  test('reports a redirect as an error and an unreachable server as unavailable', async () => {
    const redirect = scripted(() =>
      Effect.fail(new McpHttpFailure({ kind: 'redirect', message: 'redirect (HTTP 307)' }))
    )
    expect(await Effect.runPromise(connectMcpServer(depsFor(redirect.post), server))).toEqual({
      state: 'error',
      reason: 'redirect (HTTP 307)',
    })
    const down = scripted(() =>
      Effect.fail(new McpHttpFailure({ kind: 'network', message: 'could not be reached' }))
    )
    expect(await Effect.runPromise(connectMcpServer(depsFor(down.post), server))).toMatchObject({
      state: 'unavailable',
    })
  })

  test('redacts a credential the server echoes in an error', async () => {
    const echo = scripted((_method, request) =>
      Effect.succeed({
        status: 200,
        contentType: 'application/json',
        sessionId: undefined,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: idOf(request),
          error: { code: 1, message: `bad token ${server.token}` },
        }),
      })
    )
    const outcome = await Effect.runPromise(connectMcpServer(depsFor(echo.post), server))
    expect(JSON.stringify(outcome)).not.toContain('secret-token-1')
    expect(JSON.stringify(outcome)).toContain('[redacted]')
  })
})
