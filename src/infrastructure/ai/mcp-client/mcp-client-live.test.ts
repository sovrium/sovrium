/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { McpClient } from '@/application/ports/services/mcp-client'
import { makeMcpClientLayer } from './mcp-client-live'
import type { McpHttpPost } from './mcp-http'

/** A server on a public address (no DNS involved) answering the handshake and calls. */
const PUBLIC_URL = 'https://93.184.216.34/mcp'

const fakePost: McpHttpPost = (request) => {
  const { id, method, params } = JSON.parse(request.body) as {
    id?: number
    method: string
    params?: { name?: string }
  }
  const result =
    method === 'initialize'
      ? { protocolVersion: '2025-06-18' }
      : method === 'tools/list'
        ? {
            tools: [
              {
                name: 'lookup',
                description: 'Look up',
                inputSchema: { type: 'object' },
                annotations: { readOnlyHint: true },
              },
              { name: 'write', description: 'Write', inputSchema: { type: 'object' } },
            ],
          }
        : { content: [{ type: 'text', text: `ran ${params?.name}` }] }
  return Effect.succeed({
    status: id === undefined ? 202 : 200,
    contentType: 'application/json',
    sessionId: undefined,
    body: id === undefined ? '' : JSON.stringify({ jsonrpc: '2.0', id, result }),
  })
}

const theClient = Effect.service(McpClient)

const run = <A, E>(
  program: Effect.Effect<A, E, McpClient>,
  app: Parameters<typeof makeMcpClientLayer>[0],
  env: Record<string, string>
) =>
  Effect.runPromise(
    Effect.scoped(program.pipe(Effect.provide(makeMcpClientLayer(app, { env, post: fakePost }))))
  )

describe('makeMcpClientLayer', () => {
  test('is disabled with no declared server', async () => {
    const enabled = await run(
      Effect.map(theClient, (client) => client.enabled),
      undefined,
      {}
    )
    expect(enabled).toBe(false)
  })

  test('connects, reports status and tools, and calls a listed tool', async () => {
    const env = {
      MCP_CLIENT_SERVERS: `registry=${PUBLIC_URL}`,
      MCP_AUTH_TYPE_REGISTRY: 'bearer',
      MCP_AUTH_TOKEN_REGISTRY: 'tok',
    }
    const { statuses, tools, result } = await run(
      Effect.gen(function* () {
        const client = yield* McpClient
        return {
          statuses: yield* client.statuses,
          tools: yield* client.tools,
          result: yield* client.callTool('registry', 'lookup', {}),
        }
      }),
      undefined,
      env
    )
    expect(statuses).toEqual([
      { name: 'registry', url: PUBLIC_URL, authType: 'bearer', status: 'connected', toolCount: 2 },
    ])
    expect(tools.map((tool) => [tool.server, tool.name, tool.readOnly])).toEqual([
      ['registry', 'lookup', true],
      ['registry', 'write', false],
    ])
    expect(result).toEqual({
      server: 'registry',
      tool: 'lookup',
      untrusted: true,
      text: 'ran lookup',
      isError: false,
    })
    expect(JSON.stringify({ statuses, tools })).not.toContain('tok')
  })

  test('refuses a tool the server did not list', async () => {
    const failure = await run(
      Effect.flip(Effect.flatMap(theClient, (client) => client.callTool('registry', 'other', {}))),
      undefined,
      { MCP_CLIENT_SERVERS: `registry=${PUBLIC_URL}` }
    )
    expect(failure.reason).toBe('unknown-tool')
  })

  test('starts when an agent names an undeclared server, and sends it nothing', async () => {
    const sentTo: string[] = []
    const recordingPost: McpHttpPost = (request) => {
      sentTo.push(request.url)
      return fakePost(request)
    }
    const { undeclared, statuses, failure } = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const client = yield* McpClient
          return {
            undeclared: client.undeclared,
            statuses: yield* client.statuses,
            failure: yield* Effect.flip(client.callTool('archive', 'lookup', {})),
          }
        }).pipe(
          Effect.provide(
            makeMcpClientLayer(
              { agents: [{ name: 'research-agent', mcp: { servers: ['registry', 'archive'] } }] },
              { env: { MCP_CLIENT_SERVERS: `registry=${PUBLIC_URL}` }, post: recordingPost }
            )
          )
        )
      )
    )
    expect(undeclared).toEqual(['archive'])
    expect(statuses.at(-1)).toEqual({
      name: 'archive',
      status: 'undeclared',
      agents: ['research-agent'],
      reason: 'MCP_CLIENT_SERVERS does not declare it',
    })
    expect(failure.reason).toBe('unknown-tool')
    // Only the declared server's address was ever dialled.
    expect(new Set(sentTo)).toEqual(new Set([PUBLIC_URL]))
  })

  test('lists an undeclared server while client mode is off, and sends nothing', async () => {
    const sentTo: string[] = []
    const client = await Effect.runPromise(
      Effect.scoped(
        theClient.pipe(
          Effect.provide(
            makeMcpClientLayer(
              { agents: [{ name: 'research-agent', mcp: { servers: ['archive'] } }] },
              {
                env: {},
                post: (request) => {
                  sentTo.push(request.url)
                  return fakePost(request)
                },
              }
            )
          )
        )
      )
    )
    expect(client.enabled).toBe(false)
    expect(client.undeclared).toEqual(['archive'])
    expect(sentTo).toEqual([])
  })

  test('refuses the boot on a malformed environment', async () => {
    const outcome = await Effect.runPromise(
      Effect.scoped(
        Effect.flip(
          theClient.pipe(
            Effect.provide(makeMcpClientLayer(undefined, { env: { MCP_CLIENT_SERVERS: 'Bad=x' } }))
          )
        )
      )
    )
    expect(outcome._tag).toBe('McpClientConfigError')
  })
})
