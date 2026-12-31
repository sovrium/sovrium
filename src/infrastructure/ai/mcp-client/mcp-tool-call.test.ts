/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit, Scope, Stream } from 'effect'
import { makePausedCalls } from './mcp-call-limits'
import { McpHttpFailure, type McpHttpOpen, type McpHttpPost, type McpHttpRequest } from './mcp-http'
import { callMcpTool, type CallOptions } from './mcp-tool-call'
import type { SessionDeps } from './mcp-session'
import type { McpElicitationPolicy } from '@/application/ports/services/mcp-client'
import type { McpClientServerConfig } from '@/domain/models/process-env/mcp-client'

const server: McpClientServerConfig = {
  name: 'registry',
  url: 'https://registry.example.com/mcp',
  authType: 'bearer',
  token: 'secret-token-1',
}

const session = { sessionId: 'sess-1', protocolVersion: '2025-06-18', tools: [] }

const QUESTION = {
  mode: 'form',
  message: 'Which company?',
  requestedSchema: {
    type: 'object',
    properties: { siren: { type: 'string', title: 'Company', enum: ['1', '2'] } },
  },
}

const sse = (...messages: readonly unknown[]): string =>
  messages.map((message) => `event: message\ndata: ${JSON.stringify(message)}\n\n`).join('')

/**
 * A server whose `tools/call` answer is an event stream: a notification, the
 * question (`elicit-1`), then the result. The client's answer is a POST of
 * its own, answered 202.
 */
const elicitingServer = (): { readonly post: McpHttpPost; readonly sent: McpHttpRequest[] } => {
  const sent: McpHttpRequest[] = []
  return {
    sent,
    post: (request) => {
      sent.push(request)
      const message = JSON.parse(request.body) as { id?: number | string; method?: string }
      if (message.method === undefined) {
        return Effect.succeed({ status: 202, contentType: '', sessionId: undefined, body: '' })
      }
      const id = message.id as number
      return Effect.succeed({
        status: 200,
        contentType: 'text/event-stream',
        sessionId: undefined,
        body: sse(
          { jsonrpc: '2.0', method: 'notifications/progress', params: {} },
          { jsonrpc: '2.0', id: 'elicit-1', method: 'elicitation/create', params: QUESTION },
          {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: 'looked up' }] },
          }
        ),
      })
    },
  }
}

const depsFor = (post: McpHttpPost, elicitation = true): SessionDeps => {
  let id = 0
  return { post, timeoutMs: 1000, nextId: () => ++id, elicitation }
}

/** Run one call with `policy`, in a scope that outlives it until `use` is done. */
const withCall = <A, E>(
  deps: SessionDeps,
  policy: McpElicitationPolicy,
  use: (outcome: Effect.Effect<unknown, unknown>) => Effect.Effect<A, E>,
  options: Partial<CallOptions> = {}
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scope = yield* Effect.scope
        return yield* use(
          callMcpTool(
            { deps, server, session },
            { tool: 'lookup', args: { id: 'x' } },
            { policy, scope, ...options }
          )
        )
      })
    )
  )

const scripted = (
  answer: (request: McpHttpRequest) => ReturnType<McpHttpPost>
): { readonly post: McpHttpPost; readonly sent: McpHttpRequest[] } => {
  const sent: McpHttpRequest[] = []
  return {
    sent,
    post: (request) => {
      sent.push(request)
      return answer(request)
    },
  }
}

const relayEverything: McpElicitationPolicy = () => 'relay'

describe('callMcpTool', () => {
  test('sends tools/call once with the arguments and reads the text', async () => {
    const transport = scripted((request) =>
      Effect.succeed({
        status: 200,
        contentType: 'application/json',
        sessionId: undefined,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: (JSON.parse(request.body) as { id: number }).id,
          result: { content: [{ type: 'text', text: 'Echo' }] },
        }),
      })
    )
    const outcome = await withCall(depsFor(transport.post), relayEverything, (call) => call)
    expect(outcome).toEqual({ kind: 'result', result: { text: 'Echo', isError: false } })
    expect(transport.sent).toHaveLength(1)
    expect(JSON.parse(transport.sent[0]!.body)).toMatchObject({
      method: 'tools/call',
      params: { name: 'lookup', arguments: { id: 'x' } },
    })
  })

  test('a timeout is a typed failure, not retried', async () => {
    const transport = scripted(() =>
      Effect.fail(new McpHttpFailure({ kind: 'timeout', message: 'no answer within 1000 ms' }))
    )
    const failure = await withCall(depsFor(transport.post), relayEverything, Effect.flip)
    expect(failure).toMatchObject({
      reason: 'timeout',
      message: expect.stringMatching(/timed out/),
    })
    expect(transport.sent).toHaveLength(1)
  })

  test('a 404 on a session marks it lost', async () => {
    const transport = scripted(() =>
      Effect.succeed({ status: 404, contentType: '', sessionId: undefined, body: '' })
    )
    const failure = await withCall(depsFor(transport.post), relayEverything, Effect.flip)
    expect(failure).toMatchObject({ sessionLost: true })
  })

  test('a question answered at once is POSTed back with the session headers, then the result is read', async () => {
    const transport = elicitingServer()
    const outcome = await withCall(
      depsFor(transport.post),
      () => ({ action: 'cancel' }),
      (call) => call
    )
    expect(transport.sent).toHaveLength(2)
    expect(JSON.parse(transport.sent[1]!.body)).toEqual({
      jsonrpc: '2.0',
      id: 'elicit-1',
      result: { action: 'cancel' },
    })
    expect(transport.sent[1]!.headers).toMatchObject({
      'Mcp-Session-Id': 'sess-1',
      Authorization: 'Bearer secret-token-1',
    })
    expect(outcome).toEqual({ kind: 'result', result: { text: 'looked up', isError: false } })
  })

  test('a refused form is answered with the error the policy gives', async () => {
    const transport = elicitingServer()
    await withCall(
      depsFor(transport.post),
      () => ({ error: { code: -32_602, message: 'not flat' } }),
      (call) => call
    )
    expect(JSON.parse(transport.sent[1]!.body)).toMatchObject({ error: { code: -32_602 } })
  })

  test('a relayed question pauses the call; the answer finishes it', async () => {
    const transport = elicitingServer()
    const result = await withCall(depsFor(transport.post), relayEverything, (call) =>
      Effect.gen(function* () {
        const outcome = (yield* call) as {
          readonly kind: string
          readonly question: unknown
          readonly answer: (reply: unknown) => Effect.Effect<unknown, unknown>
        }
        expect(outcome.kind).toBe('asked')
        expect(outcome.question).toEqual({
          message: 'Which company?',
          requestedSchema: QUESTION.requestedSchema,
        })
        expect(transport.sent).toHaveLength(1)
        return yield* outcome.answer({ action: 'accept', content: { siren: '1' } })
      })
    )
    expect(JSON.parse(transport.sent[1]!.body)).toEqual({
      jsonrpc: '2.0',
      id: 'elicit-1',
      result: { action: 'accept', content: { siren: '1' } },
    })
    expect(result).toEqual({ text: 'looked up', isError: false })
  })

  test('an unanswered relayed question expires: the server is told cancel and the answer fails', async () => {
    const transport = elicitingServer()
    const failure = await withCall(
      depsFor(transport.post),
      relayEverything,
      (call) =>
        Effect.gen(function* () {
          const outcome = (yield* call) as {
            readonly answer: (reply: unknown) => Effect.Effect<unknown, unknown>
          }
          yield* Effect.sleep(50)
          return yield* Effect.flip(outcome.answer({ action: 'accept', content: { siren: '1' } }))
        }),
      { ttlMs: 10 }
    )
    expect(JSON.parse(transport.sent[1]!.body)).toMatchObject({ result: { action: 'cancel' } })
    expect(transport.sent).toHaveLength(2)
    expect(failure).toMatchObject({ message: expect.stringMatching(/waited too long/) })
  })

  test('a client that declared no elicitation refuses the question', async () => {
    const transport = elicitingServer()
    await withCall(depsFor(transport.post, false), relayEverything, (call) => call)
    expect(JSON.parse(transport.sent[1]!.body)).toMatchObject({ error: { code: -32_601 } })
  })

  test('the reader lives in the given scope, past the call that started it', async () => {
    const transport = elicitingServer()
    const scope = await Effect.runPromise(Scope.make())
    const outcome = (await Effect.runPromise(
      callMcpTool(
        { deps: depsFor(transport.post), server, session },
        { tool: 'lookup', args: {} },
        { policy: relayEverything, scope }
      )
    )) as { readonly answer: (reply: unknown) => Effect.Effect<unknown, unknown> }
    const result = await Effect.runPromise(outcome.answer({ action: 'decline' }))
    expect(result).toEqual({ text: 'looked up', isError: false })
    expect(JSON.parse(transport.sent[1]!.body)).toMatchObject({ result: { action: 'decline' } })
    await Effect.runPromise(Scope.close(scope, Exit.void))
  })
})

/** A server whose `tools/call` stream is `messages`; the client's own answers are accepted. */
const streamingServer = (
  messages: Stream.Stream<unknown>
): { readonly deps: SessionDeps; readonly sent: McpHttpRequest[] } => {
  const transport = elicitingServer()
  const open: McpHttpOpen = (request) => {
    transport.sent.push(request)
    return Effect.succeed({
      status: 200,
      contentType: 'text/event-stream',
      sessionId: undefined,
      messages,
    })
  }
  return { deps: { ...depsFor(transport.post), timeoutMs: 100, open }, sent: transport.sent }
}

describe('callMcpTool, against a server that will not stop', () => {
  test('a server that talks without answering is still bounded by the timeout', async () => {
    const chatty = Stream.tick(10).pipe(
      Stream.map(() => ({ jsonrpc: '2.0', method: 'notifications/progress', params: {} }))
    )
    const { deps } = streamingServer(chatty)
    const started = Date.now()
    const failure = await withCall(deps, relayEverything, Effect.flip)
    expect(failure).toMatchObject({ reason: 'timeout' })
    expect(Date.now() - started).toBeLessThan(1000)
  })

  test('a server flooding requests fails the call past the cap', async () => {
    const pings = Stream.fromIterable(
      Array.from({ length: 150 }, (_, index) => ({
        jsonrpc: '2.0',
        id: `p${index}`,
        method: 'ping',
      }))
    )
    const { deps, sent } = streamingServer(pings)
    const failure = await withCall(deps, relayEverything, Effect.flip)
    expect(failure).toMatchObject({ message: expect.stringMatching(/more than 100 requests/) })
    expect(sent).toHaveLength(1 + 100)
  })

  test('past the limit of paused calls, a question is answered cancel', async () => {
    const transport = elicitingServer()
    const outcome = await withCall(depsFor(transport.post), relayEverything, (call) => call, {
      paused: makePausedCalls(0),
    })
    expect(outcome).toEqual({ kind: 'result', result: { text: 'looked up', isError: false } })
    expect(JSON.parse(transport.sent[1]!.body)).toMatchObject({ result: { action: 'cancel' } })
  })

  test('an answered question frees its place among the paused calls', async () => {
    const paused = makePausedCalls(1)
    const ask = () =>
      withCall(
        depsFor(elicitingServer().post),
        relayEverything,
        (call) =>
          Effect.gen(function* () {
            const outcome = (yield* call) as {
              readonly kind: string
              readonly answer: (reply: unknown) => Effect.Effect<unknown, unknown>
            }
            expect(outcome.kind).toBe('asked')
            return yield* outcome.answer({ action: 'decline' })
          }),
        { paused }
      )
    await ask()
    expect(await ask()).toEqual({ text: 'looked up', isError: false })
  })

  test('a paused call whose client shuts down tells whoever answers it', async () => {
    const transport = elicitingServer()
    const scope = await Effect.runPromise(Scope.make())
    const outcome = (await Effect.runPromise(
      callMcpTool(
        { deps: depsFor(transport.post), server, session },
        { tool: 'lookup', args: {} },
        { policy: relayEverything, scope }
      )
    )) as { readonly answer: (reply: unknown) => Effect.Effect<unknown, unknown> }
    await Effect.runPromise(Scope.close(scope, Exit.void))
    const failure = await Effect.runPromise(Effect.flip(outcome.answer({ action: 'decline' })))
    expect(failure).toMatchObject({ message: expect.stringMatching(/shut down/) })
  })
})
