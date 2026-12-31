/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { lineStreamParts, makeOllamaLanguageModel, OllamaCallConfig } from './ollama-language-model'

const connection = {
  baseUrl: 'http://ollama.test',
  apiKey: undefined,
  defaultModel: 'llama3',
  defaultTemperature: 0,
  defaultMaxTokens: 4096,
}

/** A client that answers every request with `body`, so no daemon is needed. */
const answering = (body: string): HttpClient.HttpClient =>
  HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
      )
    )
  )

const generate = (body: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const model = yield* makeOllamaLanguageModel(connection)
      return yield* Effect.flip(model.generateText({ prompt: 'hi' }))
    }).pipe(Effect.provideService(HttpClient.HttpClient, answering(body)))
  )

describe('makeOllamaLanguageModel — a malformed reply', () => {
  test('a body that is not JSON fails as InvalidResponseError, like the cloud adapter', async () => {
    const error = await generate('not json')
    expect(error.reason._tag).toBe('InvalidResponseError')
  })

  test('a reply with neither text nor a tool call fails as InvalidResponseError', async () => {
    const error = await generate(JSON.stringify({ model: 'llama3', done: true }))
    expect(error.reason._tag).toBe('InvalidResponseError')
  })
})

/** The body of the one request a buffered call sends, the call's settings scoped or not. */
const sentBody = async (settings?: {
  readonly model: string
  readonly temperature: number
  readonly maxTokens: number
  readonly numCtx?: number
  readonly think?: boolean
}): Promise<Record<string, unknown>> => {
  const bodies: Array<Record<string, unknown>> = []
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const body = request.body
      if (body._tag === 'Uint8Array') bodies.push(JSON.parse(new TextDecoder().decode(body.body)))
      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify({ model: 'llama3', message: { content: 'ok' }, done: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    })
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      const model = yield* makeOllamaLanguageModel(connection)
      const call = model.generateText({ prompt: 'hi' })
      return yield* settings === undefined
        ? call
        : Effect.provideService(call, OllamaCallConfig, settings)
    }).pipe(Effect.provideService(HttpClient.HttpClient, client))
  )
  return bodies[0] ?? {}
}

describe('makeOllamaLanguageModel — the answer cap', () => {
  test('a call sends its answer cap as options.num_predict', async () => {
    const body = await sentBody({ model: 'llama3', temperature: 0, maxTokens: 500 })
    expect(body['options']).toEqual({ temperature: 0, num_predict: 500 })
  })

  test("a call with no settings in scope sends the connection's cap", async () => {
    const body = await sentBody()
    expect(body['options']).toEqual({ temperature: 0, num_predict: 4096 })
    expect(body['think']).toBeUndefined()
  })
})

describe('makeOllamaLanguageModel — the context window and thinking', () => {
  test('a call naming a context window and thinking off sends num_ctx and think', async () => {
    const body = await sentBody({
      model: 'llama3',
      temperature: 0.1,
      maxTokens: 500,
      numCtx: 16_384,
      think: false,
    })
    expect(body['options']).toEqual({ temperature: 0.1, num_predict: 500, num_ctx: 16_384 })
    expect(body['think']).toBe(false)
  })
})

/** The params of the one tool call a line carrying `args` yields. */
const paramsOf = (args: unknown): unknown => {
  const part = lineStreamParts(
    { message: { tool_calls: [{ function: { name: 'lookup', arguments: args } }] } },
    { started: true, toolCalls: 0 },
    'llama3'
  ).parts.find((candidate) => candidate.type === 'tool-call')
  return part !== undefined && 'params' in part ? part.params : undefined
}

describe('lineStreamParts — tool-call arguments', () => {
  test('a JSON string is parsed into the call params', () => {
    expect(paramsOf('{"city":"Paris"}')).toEqual({ city: 'Paris' })
  })

  test('a string planting a __proto__ key is refused and reads as no arguments', () => {
    const params = paramsOf('{"__proto__":{"polluted":true},"city":"Paris"}')
    expect(Object.keys(params as object)).toEqual([])
    expect(Object.getPrototypeOf(params)).toBe(Object.prototype)
  })

  test('a string planting constructor.prototype is refused too', () => {
    expect(
      Object.keys(paramsOf('{"constructor":{"prototype":{"polluted":true}}}') as object)
    ).toEqual([])
  })

  test('an unparsable string reads as no arguments', () => {
    expect(paramsOf('{oops')).toEqual({})
  })
})
