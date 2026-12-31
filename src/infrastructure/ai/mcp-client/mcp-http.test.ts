/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { boundedHttpClientLayer } from '@/infrastructure/egress/bounded-http-client'
import { makeMcpHttpTransport, MCP_HTTP_MAX_BODY_BYTES, type McpHttpRequest } from './mcp-http'

/** A local server with three behaviours: answer, redirect, and stall. */
let server: ReturnType<typeof Bun.serve>
let aborted = false

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      const path = new URL(request.url).pathname
      if (path === '/redirect')
        return new Response(null, { status: 307, headers: { Location: '/mcp' } })
      if (path === '/large') return new Response('x'.repeat(MCP_HTTP_MAX_BODY_BYTES + 1))
      if (path === '/stall') {
        request.signal.addEventListener('abort', () => {
          aborted = true
        })
        await Bun.sleep(3000)
        return new Response('late')
      }
      return new Response('{"ok":true}', {
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's-1' },
      })
    },
  })
})

afterAll(() => {
  void server.stop(true)
})

const base = () => `http://127.0.0.1:${server.port}`
/** Run one POST through the bounded client, as the MCP client does. */
const send = (request: McpHttpRequest, origins: ReadonlySet<string> = new Set([base()])) =>
  Effect.runPromise(
    Effect.flatMap(makeMcpHttpTransport(origins), ({ post }) => post(request)).pipe(
      Effect.provide(boundedHttpClientLayer({ retry: false }))
    )
  )
const sendFailure = (request: McpHttpRequest, origins?: ReadonlySet<string>) =>
  Effect.runPromise(
    Effect.flip(
      Effect.flatMap(makeMcpHttpTransport(origins ?? new Set([base()])), ({ post }) =>
        post(request)
      ).pipe(Effect.provide(boundedHttpClientLayer({ retry: false })))
    )
  )
const request = (path: string, timeoutMs = 2000) => ({
  url: `${base()}${path}`,
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
  timeoutMs,
})

describe('makeMcpHttpTransport post', () => {
  test('reads the answer and the session id', async () => {
    const response = await send(request('/mcp'))
    expect(response).toEqual({
      status: 200,
      contentType: 'application/json',
      sessionId: 's-1',
      body: '{"ok":true}',
    })
  })

  test('never follows a redirect', async () => {
    const failure = await sendFailure(request('/redirect'))
    expect(failure.kind).toBe('redirect')
    expect(failure.message).toContain('307')
  })

  test('abandons a request at the deadline and closes it', async () => {
    const startedAt = Date.now()
    const failure = await sendFailure(request('/stall', 300))
    expect(failure.kind).toBe('timeout')
    expect(Date.now() - startedAt).toBeLessThan(2000)
    await Bun.sleep(100)
    expect(aborted).toBe(true)
  })

  test('refuses an origin that is not a declared server', async () => {
    const failure = await sendFailure(request('/mcp'), new Set(['https://other.example.com']))
    expect(failure.kind).toBe('not-allowed')
  })

  test('stops reading an answer past the size cap', async () => {
    const failure = await sendFailure(request('/large'))
    expect(failure.kind).toBe('too-large')
  })

  test('reports an unreachable server as a network failure', async () => {
    const dead = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') })
    const url = `http://127.0.0.1:${dead.port}`
    await dead.stop(true)
    const failure = await sendFailure({ ...request('/mcp'), url: `${url}/mcp` }, new Set([url]))
    expect(failure.kind).toBe('network')
  })
})
