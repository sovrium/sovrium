/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { ollamaTextChunks } from './fake-llm-ollama'
import {
  startFakeLlmServer,
  type FakeLlmServer,
  type FakeLlmServerOptions,
  type FakeLlmTurn,
} from './fake-llm-server'

/**
 * Self-test of the fake model server's Ollama NATIVE wire (`/api/*`). Each
 * clause guards one way the fixture could let a builder spec pass while
 * proving nothing: a body shape the real daemon never sends, a failure the
 * daemon sends that the fake answers as a success, a recording that drops the
 * `num_ctx` a spec must assert.
 *
 * The OBSERVED vectors below were captured from Ollama 0.40.24 (`ministral-3:3b`,
 * `think: false`, `options: { num_ctx: 16384, temperature: 0.1 }`) and are compared
 * byte for byte.
 */

/** HTTP 500, both stream modes, when the model called `delete_table` and only `config_read` was offered. */
const OBSERVED_UNKNOWN_TOOL_BODY = `{"error":"tool 'delete_table' not found"}`
/** HTTP 404 on `/api/chat` and `/api/show` for a model that is not installed. */
const OBSERVED_MODEL_NOT_FOUND_BODY = `{"error":"model 'no-such-model:1b' not found"}`
/** The two lines (HTTP 200, NDJSON) of a streamed pull of a name the registry lacks. */
const OBSERVED_PULL_NOT_FOUND_LINES = [
  { status: 'pulling manifest' },
  { error: 'pull model manifest: file does not exist' },
]

const servers: FakeLlmServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

const start = async (
  script: FakeLlmServerOptions['script'],
  extra: Omit<FakeLlmServerOptions, 'script'> = {}
): Promise<FakeLlmServer> => {
  const server = await startFakeLlmServer({ script, ...extra })
  servers.push(server)
  return server
}

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'config_read',
      description: 'Read the config',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'table_add',
      description: 'Add a table',
      parameters: { type: 'object', properties: { name: { type: 'string' } } },
    },
  },
]

/** The request the desktop builder sends (ADR-092). */
const chat = (
  server: FakeLlmServer,
  extra: Record<string, unknown> = {},
  init: RequestInit = {}
): Promise<Response> =>
  fetch(`${server.ollamaUrl}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'ministral-3:3b',
      messages: [{ role: 'user', content: 'Add an engineer field to bookings.' }],
      tools: TOOLS,
      think: false,
      keep_alive: '10m',
      options: { num_ctx: 16_384, temperature: 0.1 },
      ...extra,
    }),
    ...init,
  })

type Line = Record<string, unknown> & {
  readonly message?: {
    readonly content?: string
    readonly tool_calls?: ReadonlyArray<{
      readonly id?: string
      readonly function: {
        readonly index: number
        readonly name: string
        readonly arguments: unknown
      }
    }>
  }
  readonly done?: boolean
}

const ndjson = (text: string): ReadonlyArray<Line> =>
  text
    .split('\n')
    .filter((raw) => raw.trim().length > 0)
    .map((raw) => JSON.parse(raw) as Line)

const streamed = async (response: Response): Promise<ReadonlyArray<Line>> => {
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('application/x-ndjson')
  return ndjson(await response.text())
}

const toolCallsOf = (lines: ReadonlyArray<Line>) =>
  lines.flatMap((line) => line.message?.tool_calls ?? [])

const READ_CALL = { name: 'config_read', arguments: { path: 'app.yaml' } }

describe('Ollama /api/chat — answers as 0.40.24 does', () => {
  test('a text turn, stream absent: NDJSON by default, word lines, then one done line', async () => {
    const content = 'Done: the bookings table now has an engineer field.'
    const server = await start([{ kind: 'text', content }])
    const lines = await streamed(await chat(server))

    const last = lines.at(-1)
    expect(last?.done).toBe(true)
    expect(last?.['done_reason']).toBe('stop')
    expect(last?.['prompt_eval_count']).toBeGreaterThan(10)
    expect(last?.['eval_count']).toBeGreaterThan(0)
    const textLines = lines.slice(0, -1)
    expect(textLines).toHaveLength(ollamaTextChunks(content).length)
    expect(textLines.length).toBeGreaterThan(1)
    expect(textLines.every((line) => line.done === false)).toBe(true)
    expect(textLines.map((line) => line.message?.content).join('')).toBe(content)
    expect(server.requests()[0]?.stream).toBe(true)
  })

  test('a text turn, stream: false: one object, done, the whole content', async () => {
    const server = await start([{ kind: 'text', content: 'Hello!' }])
    const response = await chat(server, { stream: false })
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    const body = (await response.json()) as Line
    expect(body.done).toBe(true)
    expect(body['done_reason']).toBe('stop')
    expect(body.message?.content).toBe('Hello!')
    expect(body.message?.tool_calls).toBeUndefined()
    expect(server.requests()[0]?.stream).toBe(false)
  })

  test('one tool call: arguments as an OBJECT, an id, function.index, content ""', async () => {
    const server = await start([{ kind: 'tool_calls', calls: [READ_CALL] }])
    const lines = await streamed(await chat(server))
    expect(lines).toHaveLength(2) // the calls line, then done (as observed)
    expect(lines[0]?.message?.content).toBe('')
    expect(toolCallsOf(lines)).toEqual([
      {
        id: 'call_0_0',
        function: { index: 0, name: 'config_read', arguments: { path: 'app.yaml' } },
      },
    ])
    expect(lines[1]?.done).toBe(true)
    expect(lines[1]?.['done_reason']).toBe('stop') // "stop" even after tool calls
  })

  test('several tool calls in one turn, buffered: indexed 0 and 1', async () => {
    const server = await start([
      {
        kind: 'tool_calls',
        calls: [READ_CALL, { name: 'table_add', arguments: { name: 'engineers' } }],
      },
    ])
    const body = (await (await chat(server, { stream: false })).json()) as Line
    const calls = body.message?.tool_calls ?? []
    expect(calls.map((call) => [call.function.index, call.function.name])).toEqual([
      [0, 'config_read'],
      [1, 'table_add'],
    ])
    expect(calls[1]?.function.arguments).toEqual({ name: 'engineers' })
  })
})

describe('Ollama /api/chat — malformed turns are really malformed', () => {
  test('unknown-tool: HTTP 500 with the OBSERVED body, streamed or not, no NDJSON line', async () => {
    const turn: FakeLlmTurn = {
      kind: 'malformed',
      fault: 'unknown-tool',
      call: { name: 'delete_table', arguments: { name: 'bookings' } },
    }
    const server = await start([turn, turn])
    for (const stream of [true, false]) {
      const response = await chat(server, { stream })
      expect(response.status).toBe(500)
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
      expect(await response.text()).toBe(OBSERVED_UNKNOWN_TOOL_BODY)
    }
  })

  test('unknown-tool naming an OFFERED tool still names one that was not', async () => {
    const server = await start([{ kind: 'malformed', fault: 'unknown-tool', call: READ_CALL }])
    const response = await chat(server)
    expect(response.status).toBe(500)
    const { error } = (await response.json()) as { error: string }
    expect(error).toBe("tool 'tool_that_was_never_offered' not found")
  })

  test('arguments-not-json: the arguments are a string that does not parse', async () => {
    const server = await start([
      { kind: 'malformed', fault: 'arguments-not-json', call: READ_CALL },
    ])
    const [call] = toolCallsOf(await streamed(await chat(server)))
    expect(typeof call?.function.arguments).toBe('string')
    expect(() => JSON.parse(call?.function.arguments as string)).toThrow()
  })

  test('unknown-argument: an offered tool, an argument its schema never declared', async () => {
    const server = await start([{ kind: 'malformed', fault: 'unknown-argument', call: READ_CALL }])
    const [call] = toolCallsOf(await streamed(await chat(server)))
    expect(call?.function.name).toBe('config_read')
    expect(call?.function.arguments).toEqual({ path: 'app.yaml', unexpected_argument: true })
  })

  test('missing-call-id and tool-call-in-content', async () => {
    const server = await start([
      { kind: 'malformed', fault: 'missing-call-id', call: READ_CALL },
      { kind: 'malformed', fault: 'tool-call-in-content', call: READ_CALL },
    ])
    const [noId] = toolCallsOf(await streamed(await chat(server)))
    expect(noId !== undefined && 'id' in noId).toBe(false)

    const body = (await (await chat(server, { stream: false })).json()) as Line
    expect(body.message?.tool_calls).toBeUndefined()
    expect(JSON.parse(body.message?.content ?? 'null')).toEqual({
      name: 'config_read',
      arguments: { path: 'app.yaml' },
    })
  })

  test('model-not-found: HTTP 404 with the OBSERVED body', async () => {
    const server = await start([{ kind: 'malformed', fault: 'model-not-found' }])
    const response = await chat(server, { model: 'no-such-model:1b' })
    expect(response.status).toBe(404)
    expect(await response.text()).toBe(OBSERVED_MODEL_NOT_FOUND_BODY)
  })

  test('stream-error-line: a started stream, an {"error"} line, no done line', async () => {
    const server = await start([
      { kind: 'malformed', fault: 'stream-error-line' },
      { kind: 'malformed', fault: 'stream-error-line' },
    ])
    const lines = await streamed(await chat(server))
    expect(lines[0]?.message?.content).toBe('Working')
    expect(typeof lines[1]?.['error']).toBe('string')
    expect(lines.some((line) => line.done === true)).toBe(false)

    expect((await chat(server, { stream: false })).status).toBe(500)
  })

  test('empty-choices, body-not-json, 429 and 500 in the native shapes', async () => {
    const server = await start([
      { kind: 'malformed', fault: 'empty-choices' },
      { kind: 'malformed', fault: 'body-not-json' },
      { kind: 'malformed', fault: 'http-429' },
      { kind: 'malformed', fault: 'http-500' },
    ])
    const empty = (await (await chat(server)).json()) as Line
    expect(empty.done).toBe(true)
    expect(empty.message).toBeUndefined()

    const notJson = await chat(server)
    const notJsonText = await notJson.text()
    expect(() => JSON.parse(notJsonText)).toThrow()

    const limited = await chat(server)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('1')
    expect(typeof ((await limited.json()) as { error: unknown }).error).toBe('string')

    const failed = await chat(server)
    expect(failed.status).toBe(500)
    expect(typeof ((await failed.json()) as { error: unknown }).error).toBe('string')
  })
})

describe('Ollama /api/chat — pacing', () => {
  test('a slow stream: every line waits chunkDelayMs', async () => {
    const content = 'one two three four'
    const server = await start([{ kind: 'text', content, pacing: { chunkDelayMs: 40 } }])
    const before = performance.now()
    const lines = await streamed(await chat(server))
    const elapsed = performance.now() - before
    expect(lines.at(-1)?.done).toBe(true)
    // four word lines + the done line, 40 ms before each
    expect(elapsed).toBeGreaterThanOrEqual(5 * 40 - 10)
  })

  test('an aborted stream: the fake drops the connection, no done line', async () => {
    const server = await start([
      { kind: 'text', content: 'one two three four', pacing: { abortAfterChunks: 2 } },
    ])
    const response = await chat(server)
    expect(response.status).toBe(200)
    const reader = response.body?.getReader()
    if (reader === undefined) throw new Error('no body')
    const decoder = new TextDecoder()
    const received: string[] = []
    // A reset or an early end, depending on the client: both leave no final line.
    await (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) return
          received.push(decoder.decode(value, { stream: true }))
        }
      } catch {
        // the reset itself
      }
    })()
    const lines = ndjson(received.join(''))
    expect(lines.length).toBeLessThanOrEqual(2)
    expect(lines.some((line) => line.done === true)).toBe(false)
    expect(server.requests()[0]?.clientAborted).toBe(false)
  })

  test('a client that hangs up mid-stream is recorded as clientAborted', async () => {
    const server = await start([
      { kind: 'text', content: 'a b c d e f g h', pacing: { chunkDelayMs: 50 } },
      { kind: 'text', content: 'next' },
    ])
    const controller = new AbortController()
    const response = await chat(server, {}, { signal: controller.signal })
    const reader = response.body?.getReader()
    await reader?.read() // the first line arrived
    controller.abort()
    await (await chat(server, { stream: false })).text()
    // The server learns of the hang-up on another socket, so a second exchange may end
    // before it does: on a busy Linux, most often. Wait for the record itself.
    const deadline = performance.now() + 3000
    while (server.requests()[0]?.clientAborted !== true && performance.now() < deadline) {
      await Bun.sleep(1)
    }
    const [first, second] = server.requests()
    expect(first?.clientAborted).toBe(true)
    expect(second?.clientAborted).toBe(false)
  })
})

describe('Ollama /api/chat — recordings', () => {
  test('records num_ctx, think, temperature, the tools and keep_alive; never a key', async () => {
    const server = await start([{ kind: 'text', content: 'ok' }])
    await (
      await chat(server, {}, { headers: { authorization: 'Bearer sk-not-a-real-key' } })
    ).text()
    const [request] = server.requests()
    expect(request?.wire).toBe('ollama')
    expect(request?.path).toBe('/api/chat')
    expect(request?.model).toBe('ministral-3:3b')
    expect(request?.numCtx).toBe(16_384)
    expect(request?.think).toBe(false)
    expect(request?.temperature).toBe(0.1)
    expect(request?.options).toEqual({ num_ctx: 16_384, temperature: 0.1 })
    expect(request?.keepAlive).toBe('10m')
    expect(request?.toolNames).toEqual(['config_read', 'table_add'])
    expect(request?.tools[0]).toEqual(TOOLS[0] as Record<string, unknown>)
    expect(request?.hasAuthorization).toBe(true)
    expect(JSON.stringify(server.requests())).not.toContain('sk-not-a-real-key')
  })

  test('one script across both wires; the OpenAI wire records no num_ctx', async () => {
    const server = await start([
      { kind: 'text', content: 'from the OpenAI wire' },
      { kind: 'text', content: 'from the native wire' },
    ])
    await fetch(`${server.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'fake-model', messages: [], temperature: 0.3 }),
    })
    const native = (await (await chat(server, { stream: false })).json()) as Line
    expect(native.message?.content).toBe('from the native wire')

    const [openai, ollama] = server.requests()
    expect(openai?.wire).toBe('openai')
    expect(openai?.temperature).toBe(0.3)
    expect(openai?.numCtx).toBeUndefined()
    expect(ollama?.turn).toBe(1)

    const exhausted = await chat(server)
    expect(exhausted.status).toBe(500)
    expect(((await exhausted.json()) as { error: string }).error).toContain('script exhausted')
    expect(server.exhausted()).toBe(true)
  })
})

describe('Ollama model store — /api/version, /api/tags, /api/show, /api/pull', () => {
  test('/api/version answers the version the wire was observed on', async () => {
    const server = await start([])
    expect(await (await fetch(`${server.ollamaUrl}/api/version`)).json()).toEqual({
      version: '0.40.24',
    })
  })

  test('/api/tags lists the installed models; default one per server model id', async () => {
    const server = await start([], { models: ['ministral-3:3b'] })
    const body = (await (await fetch(`${server.ollamaUrl}/api/tags`)).json()) as {
      models: Array<{ name: string; details: { context_length: number }; capabilities: string[] }>
    }
    expect(body.models.map((model) => model.name)).toEqual(['ministral-3:3b'])
    expect(body.models[0]?.capabilities).toContain('tools')

    const fresh = await start([], { ollama: { installed: [] } })
    expect(await (await fetch(`${fresh.ollamaUrl}/api/tags`)).json()).toEqual({ models: [] })
  })

  test('/api/show carries the context length; an unknown model is the OBSERVED 404', async () => {
    const server = await start([], {
      ollama: {
        installed: [{ name: 'ministral-3:3b', family: 'mistral3', contextLength: 262_144 }],
      },
    })
    const show = (name: string) =>
      fetch(`${server.ollamaUrl}/api/show`, {
        method: 'POST',
        body: JSON.stringify({ model: name }),
      })
    const body = (await (await show('ministral-3:3b')).json()) as {
      model_info: Record<string, unknown>
      capabilities: string[]
    }
    expect(body.model_info['general.architecture']).toBe('mistral3')
    expect(body.model_info['mistral3.context_length']).toBe(262_144)
    expect(body.capabilities).toEqual(['completion', 'tools'])

    const missing = await show('no-such-model:1b')
    expect(missing.status).toBe(404)
    expect(await missing.text()).toBe(OBSERVED_MODEL_NOT_FOUND_BODY)
  })

  test('a successful pull streams progress to success, then the model is installed', async () => {
    const server = await start([], { ollama: { installed: [] } })
    const response = await fetch(`${server.ollamaUrl}/api/pull`, {
      method: 'POST',
      body: JSON.stringify({ model: 'ministral-3:3b' }),
    })
    const lines = (await streamed(response)) as ReadonlyArray<Record<string, unknown>>
    expect(lines[0]).toEqual({ status: 'pulling manifest' })
    expect(lines.at(-1)).toEqual({ status: 'success' })
    const progress = lines.filter((line) => typeof line['total'] === 'number')
    expect(progress).toHaveLength(5) // 0, 25, 50, 75, 100 %
    const completed = progress.map((line) => line['completed'] as number)
    expect(completed).toEqual([...completed].sort((a, b) => a - b))
    expect(completed.at(-1)).toBe(progress[0]?.['total'] as number)

    expect(server.installedModels().map((model) => model.name)).toEqual(['ministral-3:3b'])
    expect(server.calls().map((call) => `${call.method} ${call.path} ${call.model ?? ''}`)).toEqual(
      ['POST /api/pull ministral-3:3b']
    )
  })

  test('a pull of an unknown name: the OBSERVED two lines, or a 500 with stream: false', async () => {
    const pulls = { 'nope:1b': { kind: 'not-found' as const } }
    const server = await start([], { ollama: { installed: [], pulls } })
    const pull = (stream?: boolean) =>
      fetch(`${server.ollamaUrl}/api/pull`, {
        method: 'POST',
        body: JSON.stringify({ model: 'nope:1b', ...(stream === undefined ? {} : { stream }) }),
      })
    expect(await streamed(await pull())).toEqual(OBSERVED_PULL_NOT_FOUND_LINES)

    const buffered = await pull(false)
    expect(buffered.status).toBe(500)
    expect(await buffered.json()).toEqual(
      OBSERVED_PULL_NOT_FOUND_LINES[1] as Record<string, unknown>
    )
    expect(server.installedModels()).toEqual([])
  })

  test('a pull cut mid-download ends with no success line and installs nothing', async () => {
    const server = await start([], {
      ollama: { installed: [], pulls: { 'ministral-3:3b': { kind: 'abort', afterLines: 3 } } },
    })
    const response = await fetch(`${server.ollamaUrl}/api/pull`, {
      method: 'POST',
      body: JSON.stringify({ model: 'ministral-3:3b' }),
    })
    const text = await response.text().catch(() => '')
    expect(text).not.toContain('"success"')
    expect(server.installedModels()).toEqual([])
  })

  test('a resumable pull stopped half-way continues from the step it reached, then installs', async () => {
    const pulls = {
      'ministral-3:8b': {
        kind: 'success' as const,
        totalBytes: 1000,
        steps: 10,
        chunkDelayMs: 40,
        resumable: true,
      },
    }
    const server = await start([], { ollama: { installed: [], pulls } })
    const pull = (signal?: AbortSignal) =>
      fetch(`${server.ollamaUrl}/api/pull`, {
        method: 'POST',
        body: JSON.stringify({ model: 'ministral-3:8b' }),
        signal,
      })

    // The first pull: read until 40 % arrived, then hang up (the person's Stop).
    const stop = new AbortController()
    const first = await pull(stop.signal)
    const reader = first.body!.getReader()
    const decoder = new TextDecoder()
    let seen = ''
    let stoppedAt = 0
    while (stoppedAt < 400) {
      const { value, done } = await reader.read()
      if (done) break
      seen += decoder.decode(value, { stream: true })
      const completed = [...seen.matchAll(/"completed":(\d+)/g)].map((m) => Number(m[1]))
      stoppedAt = completed.at(-1) ?? 0
    }
    stop.abort()
    await reader.cancel().catch(() => undefined)
    expect(stoppedAt).toBeGreaterThanOrEqual(400)
    expect(server.installedModels()).toEqual([])

    // The second pull starts where the first stopped, not from zero, and ends installed.
    const lines = (await streamed(await pull())) as ReadonlyArray<Record<string, unknown>>
    const progress = lines
      .filter((line) => typeof line['completed'] === 'number')
      .map((line) => line['completed'] as number)
    expect(progress[0]).toBeGreaterThanOrEqual(stoppedAt)
    expect(progress.at(-1)).toBe(1000)
    expect(lines.at(-1)).toEqual({ status: 'success' })
    expect(server.installedModels().map((model) => model.name)).toEqual(['ministral-3:8b'])

    // Once done, a new pull starts afresh.
    const again = (await streamed(await pull())) as ReadonlyArray<Record<string, unknown>>
    expect(again.find((line) => typeof line['completed'] === 'number')?.['completed']).toBe(0)
  })
})
