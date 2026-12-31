/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { startFakeLlmServer, type FakeLlmServer, type FakeLlmTurn } from './fake-llm-server'

/**
 * Self-test of the fake OpenAI-compatible server: each clause guards one way
 * the fixture could let a loop under test pass while proving nothing — a turn
 * answered out of order, a malformed turn that is in fact well formed, a key
 * kept in a recording, a script overrun that hangs instead of failing.
 */

const servers: FakeLlmServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

const start = async (script: ReadonlyArray<FakeLlmTurn>): Promise<FakeLlmServer> => {
  const server = await startFakeLlmServer({ script })
  servers.push(server)
  return server
}

const TOOLS = [
  { type: 'function', function: { name: 'studio_config_read', parameters: { type: 'object' } } },
]

const chat = async (
  server: FakeLlmServer,
  extra: Record<string, unknown> = {}
): Promise<Response> =>
  fetch(`${server.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer sk-not-a-real-key' },
    body: JSON.stringify({
      model: 'fake-model',
      messages: [{ role: 'user', content: 'Add an engineer field to bookings.' }],
      tools: TOOLS,
      ...extra,
    }),
  })

interface ChoiceMessage {
  readonly content: string | null
  readonly tool_calls?: ReadonlyArray<{
    readonly id?: string
    readonly function: { readonly name: string; readonly arguments: string }
  }>
}

const firstMessage = async (response: Response): Promise<ChoiceMessage> => {
  const body = (await response.json()) as {
    readonly choices: ReadonlyArray<{ readonly message: ChoiceMessage }>
  }
  const choice = body.choices[0]
  if (choice === undefined) throw new Error('no choice in the answer')
  return choice.message
}

describe('startFakeLlmServer — the script plays in order', () => {
  test('a tool call, then text, each with usage; the third request is an exhaustion 500', async () => {
    const server = await start([
      {
        kind: 'tool_calls',
        calls: [{ name: 'studio_config_read', arguments: { path: 'app.yaml' } }],
      },
      { kind: 'text', content: 'Done.' },
    ])

    const first = await chat(server)
    expect(first.status).toBe(200)
    const firstBody = (await first.json()) as {
      choices: Array<{ message: ChoiceMessage; finish_reason: string }>
      usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
    }
    expect(firstBody.choices[0]?.finish_reason).toBe('tool_calls')
    const call = firstBody.choices[0]?.message.tool_calls?.[0]
    expect(call?.id).toBe('call_0_0')
    expect(call?.function.name).toBe('studio_config_read')
    expect(JSON.parse(call?.function.arguments ?? 'null')).toEqual({ path: 'app.yaml' })
    // The usage estimate grows with the request: a non-zero prompt count.
    expect(firstBody.usage.prompt_tokens).toBeGreaterThan(10)
    expect(firstBody.usage.total_tokens).toBe(
      firstBody.usage.prompt_tokens + firstBody.usage.completion_tokens
    )

    expect((await firstMessage(await chat(server))).content).toBe('Done.')
    expect(server.unconsumed()).toBe(0)
    expect(server.exhausted()).toBe(false)

    const third = await chat(server)
    expect(third.status).toBe(500)
    expect(await third.text()).toContain('script exhausted after 2 turn(s)')
    expect(server.exhausted()).toBe(true)
  })

  test('a stated usage replaces the estimate', async () => {
    const server = await start([
      { kind: 'text', content: 'ok', usage: { promptTokens: 1234, completionTokens: 5 } },
    ])
    const body = (await (await chat(server)).json()) as { usage: { total_tokens: number } }
    expect(body.usage.total_tokens).toBe(1239)
  })
})

describe('startFakeLlmServer — recordings', () => {
  test('records model, messages, offered tools and the stream flag, never the key', async () => {
    const server = await start([{ kind: 'text', content: 'ok' }])
    await chat(server)
    const [request] = server.requests()
    expect(request?.turn).toBe(0)
    expect(request?.model).toBe('fake-model')
    expect(request?.toolNames).toEqual(['studio_config_read'])
    expect(request?.stream).toBe(false)
    expect(request?.hasAuthorization).toBe(true)
    expect(JSON.stringify(server.requests())).not.toContain('sk-not-a-real-key')
  })

  test('GET /v1/models lists the configured ids', async () => {
    const server = await startFakeLlmServer({ script: [], models: ['tiny-1', 'tiny-2'] })
    servers.push(server)
    const body = (await (await fetch(`${server.baseUrl}/models`)).json()) as {
      data: Array<{ id: string }>
    }
    expect(body.data.map((model) => model.id)).toEqual(['tiny-1', 'tiny-2'])
  })

  test('refuseKey: both model-list paths answer 401 invalid_api_key, recording no chat', async () => {
    const server = await startFakeLlmServer({ script: [], refuseKey: true })
    servers.push(server)
    const origin = server.baseUrl.replace(/\/v1$/, '')
    for (const url of [`${server.baseUrl}/models`, `${origin}/models`]) {
      const response = await fetch(url)
      expect(response.status).toBe(401)
      const body = (await response.json()) as { error: { code: string; type: string } }
      expect(body.error.code).toBe('invalid_api_key')
      expect(body.error.type).toBe('invalid_request_error')
    }
    expect(server.requests()).toHaveLength(0)
  })
})

describe('startFakeLlmServer — malformed turns are really malformed', () => {
  const call = { name: 'studio_config_read', arguments: { path: 'app.yaml', depth: 2 } }

  test('arguments-not-json: the arguments string does not parse', async () => {
    const server = await start([{ kind: 'malformed', fault: 'arguments-not-json', call }])
    const message = await firstMessage(await chat(server))
    const raw = message.tool_calls?.[0]?.function.arguments ?? ''
    expect(raw.length).toBeGreaterThan(0)
    expect(() => JSON.parse(raw)).toThrow()
  })

  test('unknown-tool: names a tool the request did not offer', async () => {
    const server = await start([{ kind: 'malformed', fault: 'unknown-tool', call }])
    const name = (await firstMessage(await chat(server))).tool_calls?.[0]?.function.name
    expect(server.requests()[0]?.toolNames).not.toContain(name)
  })

  test('missing-call-id: the call carries no id', async () => {
    const server = await start([{ kind: 'malformed', fault: 'missing-call-id', call }])
    const toolCall = (await firstMessage(await chat(server))).tool_calls?.[0]
    expect(toolCall?.function.name).toBe('studio_config_read')
    expect(toolCall !== undefined && 'id' in toolCall).toBe(false)
  })

  test('tool-call-in-content: no tool_calls, the call written as JSON text', async () => {
    const server = await start([{ kind: 'malformed', fault: 'tool-call-in-content', call }])
    const message = await firstMessage(await chat(server))
    expect(message.tool_calls).toBeUndefined()
    expect(JSON.parse(message.content ?? 'null')).toEqual({
      name: 'studio_config_read',
      arguments: { path: 'app.yaml', depth: 2 },
    })
  })

  test('empty-choices, body-not-json, 429 and 500 answer as their names say', async () => {
    const server = await start([
      { kind: 'malformed', fault: 'empty-choices' },
      { kind: 'malformed', fault: 'body-not-json' },
      { kind: 'malformed', fault: 'http-429' },
      { kind: 'malformed', fault: 'http-500' },
    ])
    const empty = (await (await chat(server)).json()) as { choices: unknown[] }
    expect(empty.choices).toEqual([])

    const notJson = await chat(server)
    expect(notJson.status).toBe(200)
    const notJsonText = await notJson.text()
    expect(notJsonText).toStartWith('<html>')
    expect(() => JSON.parse(notJsonText)).toThrow()

    const limited = await chat(server)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('1')

    expect((await chat(server)).status).toBe(500)
  })

  test('http-401: a refused key, in the OpenAI error shape', async () => {
    const server = await start([{ kind: 'malformed', fault: 'http-401' }])
    const response = await chat(server)
    expect(response.status).toBe(401)
    const body = (await response.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('invalid_api_key')
    expect(body.error.message).toBe('fake-llm: invalid api key')
  })
})

describe('startFakeLlmServer — streaming', () => {
  test('stream: true answers SSE with a delta, a finish reason, usage and [DONE]', async () => {
    const server = await start([
      { kind: 'tool_calls', calls: [{ name: 'studio_config_read', arguments: {} }] },
    ])
    const response = await chat(server, { stream: true, stream_options: { include_usage: true } })
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    const events = (await response.text())
      .split('\n\n')
      .filter((block) => block.startsWith('data: '))
      .map((block) => block.slice('data: '.length))
    expect(events.at(-1)).toBe('[DONE]')
    const chunks = events.slice(0, -1).map((event) => JSON.parse(event) as Record<string, unknown>)
    expect(JSON.stringify(chunks[0])).toContain('studio_config_read')
    expect(JSON.stringify(chunks[1])).toContain('"finish_reason":"tool_calls"')
    expect(chunks[2]?.['usage']).toBeDefined()
    expect(server.requests()[0]?.stream).toBe(true)
  })
})
