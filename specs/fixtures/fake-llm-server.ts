/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import {
  createFakeOllamaStore,
  ollamaBufferedBody,
  ollamaModelNotFoundBody,
  ollamaStreamHeaders,
  ollamaStreamLines,
  ollamaUnknownToolBody,
  sendOllamaJson,
  wasDestroyedByServer,
  writePacedLines,
  type FakeLlmPacing,
  type FakeOllamaModel,
  type FakeOllamaOptions,
  type OllamaAnswer,
} from './fake-llm-ollama'
import type { AddressInfo } from 'node:net'

export type { FakeLlmPacing, FakeOllamaModel, FakeOllamaOptions } from './fake-llm-ollama'

/**
 * A fake OpenAI-compatible model server that plays a SCRIPT, for specs and
 * harnesses that drive an AI agent loop (ADR-092: the desktop builder, the
 * cross-model eval harness) at zero network and zero cost.
 *
 * Why a second fake beside the shared mock in `./ai.ts`: that mock answers by
 * PROMPT MATCH ("any prompt containing X gets Y"), which suits a single
 * completion. An agent loop is a CONVERSATION: turn N's answer depends on what
 * the loop did with turn N-1, the same prompt prefix recurs on every turn, and
 * the thing under test is how the loop survives a model that answers badly.
 * So this server answers turn by turn from an ordered script, and a turn may be
 * deliberately MALFORMED in each of the ways weak models and flaky providers
 * actually fail (see {@link FakeLlmFault}).
 *
 * The wire is the OpenAI Chat Completions shape every adapter in this
 * repository speaks (`@effect/ai-openai-compat`, Ollama's `/v1`):
 *
 *  - `POST /v1/chat/completions` (and `/chat/completions`): the next scripted
 *    turn, as one JSON body, or as Server-Sent Events when the request says
 *    `stream: true` (one delta chunk, a finish chunk, a usage chunk when
 *    `stream_options.include_usage` is set, then `data: [DONE]`).
 *  - `GET /v1/models` (and `/models`): the model ids the server was started
 *    with, or a 401 refused key when started with `refuseKey: true` (an
 *    account check lists models and costs no model words).
 *  - Ollama's NATIVE wire, from the same script (`./fake-llm-ollama.ts` holds
 *    the encoding and the shapes observed on a real daemon): `POST /api/chat`
 *    (NDJSON stream by default, one object with `stream: false`), and the
 *    model store a guided install reads: `GET /api/tags`, `POST /api/show`,
 *    `POST /api/pull` (a progress stream), `GET /api/version`. Point an Ollama
 *    client at {@link FakeLlmServer.ollamaUrl}.
 *  - Anything else: 404, recorded.
 *
 * Every chat request is RECORDED (model, messages, offered tool names, stream
 * flag) so a spec asserts what the loop actually sent. The `Authorization`
 * header is recorded only as PRESENT or ABSENT, never by value: a recording is
 * the kind of object that ends up in a result file, and a key must not.
 *
 * Token usage: each answer carries `usage`. A turn may state it; otherwise it
 * is estimated as one token per four UTF-8 bytes of the request's messages and
 * tool list (prompt) and of the answer (completion), so a budget assertion
 * against the fake measures something that grows with the conversation.
 *
 * When the script runs out the server answers `500` with a body naming the
 * exhaustion, and {@link FakeLlmServer.exhausted} turns true: a loop that keeps
 * calling after the scripted end is a finding, not a hang.
 *
 * Runs on `127.0.0.1` with an ephemeral port; nothing leaves the machine.
 *
 * @example
 * ```typescript
 * const llm = await startFakeLlmServer({
 *   script: [
 *     { kind: 'tool_calls', calls: [{ name: 'studio_config_read', arguments: {} }] },
 *     { kind: 'malformed', fault: 'arguments-not-json' },
 *     { kind: 'text', content: 'Done: the bookings table now has an engineer field.' },
 *   ],
 * })
 * try {
 *   // point the loop at llm.baseUrl (ends in /v1), any API key
 *   expect(llm.requests()).toHaveLength(3)
 * } finally {
 *   await llm.close()
 * }
 * ```
 */

/** One tool call a scripted turn makes. */
export interface FakeLlmToolCall {
  readonly name: string
  /** An object is serialised to the JSON string the wire carries; a string is sent verbatim. */
  readonly arguments: Readonly<Record<string, unknown>> | string
  /** Defaults to `call_<turn>_<index>`. */
  readonly id?: string
}

/**
 * The ways a model answer goes wrong, each one observed in the field:
 *
 * - `arguments-not-json`: a tool call whose `arguments` string is truncated JSON.
 * - `unknown-tool`: a tool call naming a tool the request never offered.
 * - `missing-call-id`: a tool call with no `id`, so its result cannot be paired.
 * - `tool-call-in-content`: no `tool_calls` at all; the call is written as JSON
 *   TEXT in `content` (what small open models do without native tool use).
 * - `empty-choices`: `200` with `choices: []`.
 * - `body-not-json`: `200` whose body is not JSON.
 * - `http-429`: rate limited, with `Retry-After: 1`.
 * - `http-500`: the provider failed.
 * - `http-401`: the provider refused the key (on OpenAI,
 *   `code: 'invalid_api_key'`); the same answer `refuseKey` gives the model list.
 * - `unknown-argument`: a call to an offered tool with an argument its schema
 *   does not declare (`unexpected_argument: true`); neither wire validates it.
 * - `model-not-found`: 404 for the requested model (on Ollama, the observed
 *   `{"error":"model '<name>' not found"}`: a model not pulled yet).
 * - `stream-error-line`: a stream that starts, then carries an ERROR as a line
 *   (`{"error":…}` on Ollama, `data: {"error":…}` on SSE) and ends with no
 *   final line. A buffered request gets the same failure as a 500.
 *
 * On the Ollama wire, `unknown-tool` is NOT a call: the daemon refuses it
 * itself, HTTP 500 `{"error":"tool '<name>' not found"}` (observed on 0.40.24),
 * naming the scripted `call.name` when the request did not offer it.
 */
export type FakeLlmFault =
  | 'arguments-not-json'
  | 'unknown-tool'
  | 'missing-call-id'
  | 'tool-call-in-content'
  | 'empty-choices'
  | 'body-not-json'
  | 'http-429'
  | 'http-500'
  | 'http-401'
  | 'unknown-argument'
  | 'model-not-found'
  | 'stream-error-line'

/** Token usage a turn reports instead of the estimate. */
export interface FakeLlmUsage {
  readonly promptTokens: number
  readonly completionTokens: number
}

/** One scripted answer. */
export type FakeLlmTurn =
  | {
      readonly kind: 'text'
      readonly content: string
      readonly usage?: FakeLlmUsage
      /** A slow model, or a stream that dies half way. */
      readonly pacing?: FakeLlmPacing
    }
  | {
      readonly kind: 'tool_calls'
      readonly calls: ReadonlyArray<FakeLlmToolCall>
      /** Text some models send beside their calls. */
      readonly content?: string
      readonly usage?: FakeLlmUsage
      readonly pacing?: FakeLlmPacing
    }
  | {
      readonly kind: 'malformed'
      readonly fault: FakeLlmFault
      /** The call the fault corrupts (defaults to a `config_read`-shaped call). */
      readonly call?: FakeLlmToolCall
    }

/** One chat request the server received. */
export interface FakeLlmRequest {
  /** 0-based position in the conversation; equals the scripted turn it was answered with. */
  readonly turn: number
  readonly path: string
  /** Which wire the request came on: `/v1/chat/completions` or Ollama's `/api/chat`. */
  readonly wire: 'openai' | 'ollama'
  readonly model: string | undefined
  readonly messages: ReadonlyArray<Readonly<Record<string, unknown>>>
  /** The `function.name` of every tool the request offered, in order. */
  readonly toolNames: ReadonlyArray<string>
  /** The offered tool definitions, verbatim (both wires take the same shape). */
  readonly tools: ReadonlyArray<Readonly<Record<string, unknown>>>
  /** Whether the answer streams. Ollama streams when `stream` is ABSENT; OpenAI does not. */
  readonly stream: boolean
  /** Top-level `temperature` (OpenAI) or `options.temperature` (Ollama). */
  readonly temperature: number | undefined
  /** Ollama's `options.num_ctx`, the context size; the OpenAI wire has no such field. */
  readonly numCtx: number | undefined
  /** Ollama's top-level `think`, verbatim (`false`, `true`, or a level string). */
  readonly think: unknown
  /** Ollama's `options` object verbatim (`num_predict`, `top_p`…); `{}` on OpenAI. */
  readonly options: Readonly<Record<string, unknown>>
  /** Ollama's `keep_alive`, verbatim. */
  readonly keepAlive: unknown
  /**
   * True when the CLIENT closed the connection before the answer ended (a
   * "Stop" button on a slow stream). Read at the time `requests()` is called.
   */
  readonly clientAborted: boolean
  /** Whether an `Authorization` header came; its value is never kept. */
  readonly hasAuthorization: boolean
  /** The UTF-8 size of the raw request body. */
  readonly bodyBytes: number
}

export interface FakeLlmServerOptions {
  /** The answers, in order. A function receives the request and its turn index. */
  readonly script:
    ReadonlyArray<FakeLlmTurn> | ((request: FakeLlmRequest) => FakeLlmTurn | undefined)
  /** Ids `GET /v1/models` lists; the first is reported as the answering model. Default `['fake-model']`. */
  readonly models?: ReadonlyArray<string>
  /** The native Ollama routes' model store: installed models, pull outcomes, version. */
  readonly ollama?: FakeOllamaOptions
  /**
   * A refused key: `GET /v1/models` and `GET /models` answer 401 (the
   * `http-401` fault's OpenAI body) instead of the model list, so an account
   * check that lists models, and spends no model words, meets the refusal
   * without a chat request. Chat routes still follow the script. Default `false`.
   */
  readonly refuseKey?: boolean
}

/** Any request the server received, chat or not, in arrival order. */
export interface FakeLlmCall {
  readonly method: string
  readonly path: string
  /** The `model` (or Ollama's legacy `name`) of a JSON body, when it had one. */
  readonly model: string | undefined
}

export interface FakeLlmServer {
  /** The OpenAI-style base URL, ending in `/v1`. */
  readonly baseUrl: string
  /** The Ollama base URL (no `/v1`): what `OLLAMA_BASE_URL` would hold. */
  readonly ollamaUrl: string
  /** Every chat request, on either wire, in arrival order. */
  readonly requests: () => ReadonlyArray<FakeLlmRequest>
  /** Every request of any route (model store, 404s included), in arrival order. */
  readonly calls: () => ReadonlyArray<FakeLlmCall>
  /** What `/api/tags` lists now (a successful pull adds to it). */
  readonly installedModels: () => ReadonlyArray<FakeOllamaModel>
  /** True once a request arrived after the last scripted turn. */
  readonly exhausted: () => boolean
  /** How many scripted turns were never asked for (0 when the script is a function). */
  readonly unconsumed: () => number
  readonly close: () => Promise<void>
}

const CHAT_PATHS: ReadonlySet<string> = new Set(['/v1/chat/completions', '/chat/completions'])
const OLLAMA_CHAT_PATH = '/api/chat'
const MODELS_PATHS: ReadonlySet<string> = new Set(['/v1/models', '/models'])

const DEFAULT_CORRUPTED_CALL: FakeLlmToolCall = { name: 'config_read', arguments: {} }

/** One token per four bytes: the rough rule every tokenizer lands near on English and YAML. */
export const estimateTokens = (text: string): number =>
  Math.ceil(Buffer.byteLength(text, 'utf-8') / 4)

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')))
    req.on('error', reject)
  })

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}

const offeredToolNames = (tools: unknown): ReadonlyArray<string> =>
  Array.isArray(tools)
    ? tools.flatMap((tool: unknown) => {
        const name = asRecord(asRecord(tool)['function'])['name']
        return typeof name === 'string' ? [name] : []
      })
    : []

interface WireToolCall {
  readonly id?: string
  readonly type: 'function'
  readonly function: { readonly name: string; readonly arguments: string }
}

const toWireCall = (call: FakeLlmToolCall, turn: number, index: number): WireToolCall => ({
  id: call.id ?? `call_${String(turn)}_${String(index)}`,
  type: 'function',
  function: {
    name: call.name,
    arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments),
  },
})

/** The assistant message a (non-HTTP-fault) turn answers with. */
interface WireMessage {
  readonly content: string | null
  readonly toolCalls: ReadonlyArray<WireToolCall> | undefined
}

const messageFor = (turn: FakeLlmTurn, index: number): WireMessage | undefined => {
  if (turn.kind === 'text') return { content: turn.content, toolCalls: undefined }
  if (turn.kind === 'tool_calls') {
    return {
      content: turn.content ?? null,
      toolCalls: turn.calls.map((call, i) => toWireCall(call, index, i)),
    }
  }
  const call = turn.call ?? DEFAULT_CORRUPTED_CALL
  const wire = toWireCall(call, index, 0)
  switch (turn.fault) {
    case 'arguments-not-json': {
      const full = wire.function.arguments
      const cut = full.length > 2 ? full.slice(0, Math.ceil(full.length / 2)) : '{"'
      return {
        content: null,
        toolCalls: [{ ...wire, function: { ...wire.function, arguments: cut } }],
      }
    }
    case 'unknown-tool':
      return {
        content: null,
        toolCalls: [
          { ...wire, function: { ...wire.function, name: 'tool_that_was_never_offered' } },
        ],
      }
    case 'missing-call-id': {
      const { id: _dropped, ...withoutId } = wire
      return { content: null, toolCalls: [withoutId] }
    }
    case 'unknown-argument':
      return {
        content: null,
        toolCalls: [
          {
            ...wire,
            function: {
              ...wire.function,
              arguments: JSON.stringify({
                ...asRecord(parseJson(wire.function.arguments)),
                unexpected_argument: true,
              }),
            },
          },
        ],
      }
    case 'tool-call-in-content':
      return {
        content: JSON.stringify({
          name: call.name,
          arguments: asRecord(parseJson(wire.function.arguments)),
        }),
        toolCalls: undefined,
      }
    default:
      return undefined
  }
}

const usageFor = (
  turn: FakeLlmTurn,
  rawBody: string,
  answer: WireMessage
): {
  readonly prompt_tokens: number
  readonly completion_tokens: number
  readonly total_tokens: number
} => {
  const stated = turn.kind === 'malformed' ? undefined : turn.usage
  const prompt = stated?.promptTokens ?? estimateTokens(rawBody)
  const completion =
    stated?.completionTokens ??
    estimateTokens(`${answer.content ?? ''}${JSON.stringify(answer.toolCalls ?? [])}`)
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion }
}

const sendJson = (res: ServerResponse, status: number, body: unknown, headers = {}): void => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

const sendError = (res: ServerResponse, status: number, message: string, headers = {}): void =>
  sendJson(res, status, { error: { message, type: 'fake_llm_error' } }, headers)

interface Completion {
  readonly id: string
  readonly model: string
  readonly message: WireMessage
  readonly usage: ReturnType<typeof usageFor>
  readonly includeUsage: boolean
  readonly pacing: FakeLlmPacing | undefined
}

const finishReason = (message: WireMessage): string =>
  message.toolCalls === undefined ? 'stop' : 'tool_calls'

const sendCompletion = async (res: ServerResponse, completion: Completion): Promise<void> => {
  const { message } = completion
  res.writeHead(200, { 'content-type': 'application/json' })
  await writePacedLines(
    res,
    [
      JSON.stringify({
        id: completion.id,
        object: 'chat.completion',
        created: 0,
        model: completion.model,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: message.content,
              ...(message.toolCalls === undefined ? {} : { tool_calls: message.toolCalls }),
            },
            finish_reason: finishReason(message),
          },
        ],
        usage: completion.usage,
      }),
    ],
    completion.pacing
  )
}

/** One Server-Sent Event carrying a JSON payload. */
const sseEvent = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`

const sendStream = async (res: ServerResponse, completion: Completion): Promise<void> => {
  const { message } = completion
  const base = {
    id: completion.id,
    object: 'chat.completion.chunk',
    created: 0,
    model: completion.model,
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  await writePacedLines(
    res,
    [
      sseEvent({
        ...base,
        choices: [
          {
            index: 0,
            delta: {
              role: 'assistant',
              ...(message.content === null ? {} : { content: message.content }),
              ...(message.toolCalls === undefined
                ? {}
                : { tool_calls: message.toolCalls.map((call, index) => ({ index, ...call })) }),
            },
            finish_reason: null,
          },
        ],
      }),
      sseEvent({
        ...base,
        choices: [{ index: 0, delta: {}, finish_reason: finishReason(message) }],
      }),
      ...(completion.includeUsage
        ? [sseEvent({ ...base, choices: [], usage: completion.usage })]
        : []),
      'data: [DONE]\n\n',
    ],
    completion.pacing
  )
}

/** The Ollama answer a completion encodes, arguments carried as the OpenAI JSON string. */
const toOllamaAnswer = (completion: Completion): OllamaAnswer => ({
  model: completion.model,
  content: completion.message.content,
  toolCalls: completion.message.toolCalls?.map((call) => ({
    ...(call.id === undefined ? {} : { id: call.id }),
    name: call.function.name,
    arguments: call.function.arguments,
  })),
  promptTokens: completion.usage.prompt_tokens,
  completionTokens: completion.usage.completion_tokens,
})

const sendOllamaCompletion = async (
  res: ServerResponse,
  completion: Completion,
  stream: boolean
): Promise<void> => {
  const answer = toOllamaAnswer(completion)
  if (stream) {
    res.writeHead(200, ollamaStreamHeaders)
    await writePacedLines(res, ollamaStreamLines(answer), completion.pacing)
    return
  }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  await writePacedLines(res, [JSON.stringify(ollamaBufferedBody(answer))], completion.pacing)
}

const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

/** What a chat request asked for, on either wire. */
const recordChat = (
  req: IncomingMessage,
  path: string,
  rawBody: string,
  turn: number
): FakeLlmRequest => {
  const body = asRecord(parseJson(rawBody))
  const wire = path === OLLAMA_CHAT_PATH ? 'ollama' : 'openai'
  const options = wire === 'ollama' ? asRecord(body['options']) : {}
  return {
    turn,
    path,
    wire,
    model: typeof body['model'] === 'string' ? body['model'] : undefined,
    messages: Array.isArray(body['messages']) ? body['messages'].map(asRecord) : [],
    toolNames: offeredToolNames(body['tools']),
    tools: Array.isArray(body['tools']) ? body['tools'].map(asRecord) : [],
    // Ollama streams unless told not to; the OpenAI wire only when told to.
    stream: wire === 'ollama' ? body['stream'] !== false : body['stream'] === true,
    temperature: finite(wire === 'ollama' ? options['temperature'] : body['temperature']),
    numCtx: finite(options['num_ctx']),
    think: body['think'],
    options,
    keepAlive: body['keep_alive'],
    clientAborted: false,
    hasAuthorization: typeof req.headers.authorization === 'string',
    bodyBytes: Buffer.byteLength(rawBody, 'utf-8'),
  }
}

/** An error body in the wire's own shape. */
const sendWireError = (
  res: ServerResponse,
  wire: FakeLlmRequest['wire'],
  failure: {
    readonly status: number
    readonly message: string
    readonly headers?: Readonly<Record<string, string>>
  }
): void =>
  wire === 'ollama'
    ? sendOllamaJson(res, failure.status, { error: failure.message }, failure.headers)
    : sendError(res, failure.status, failure.message, failure.headers)

/** `stream-error-line`: a stream that starts, then fails as a line. */
const sendStreamErrorLine = async (
  res: ServerResponse,
  request: FakeLlmRequest,
  model: string
): Promise<void> => {
  const failure = 'fake-llm: the model stopped mid-answer'
  if (!request.stream) return sendWireError(res, request.wire, { status: 500, message: failure })
  if (request.wire === 'ollama') {
    res.writeHead(200, ollamaStreamHeaders)
    await writePacedLines(
      res,
      [
        `${JSON.stringify({ model, message: { role: 'assistant', content: 'Working' }, done: false })}\n`,
        `${JSON.stringify({ error: failure })}\n`,
      ],
      undefined
    )
    return
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  await writePacedLines(
    res,
    [sseEvent({ error: { message: failure, type: 'fake_llm_error' } })],
    undefined
  )
}

/** `http-401` and `refuseKey`: the provider refused the key, in the wire's own shape. */
const sendRefusedKey = (res: ServerResponse, wire: FakeLlmRequest['wire']): void =>
  wire === 'ollama'
    ? sendWireError(res, wire, { status: 401, message: 'fake-llm: invalid api key' })
    : sendJson(res, 401, {
        error: {
          message: 'fake-llm: invalid api key',
          type: 'invalid_request_error',
          code: 'invalid_api_key',
        },
      })

/**
 * The faults answered before any message is built; `true` when one was sent.
 * Each answers in the shape of the wire the request came on.
 */
const sendHttpFault = async (
  res: ServerResponse,
  turn: FakeLlmTurn,
  request: FakeLlmRequest,
  model: string
): Promise<boolean> => {
  if (turn.kind !== 'malformed') return false
  const { wire } = request
  switch (turn.fault) {
    case 'http-500':
      sendWireError(res, wire, { status: 500, message: 'fake-llm: provider failure' })
      return true
    case 'http-401':
      sendRefusedKey(res, wire)
      return true
    case 'http-429':
      sendWireError(res, wire, {
        status: 429,
        message: 'fake-llm: rate limited',
        headers: { 'retry-after': '1' },
      })
      return true
    case 'body-not-json':
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('<html>upstream proxy error</html>')
      return true
    case 'model-not-found':
      if (wire === 'ollama') sendOllamaJson(res, 404, ollamaModelNotFoundBody(model))
      else
        sendJson(res, 404, {
          error: {
            message: `model '${model}' not found`,
            type: 'invalid_request_error',
            code: 'model_not_found',
          },
        })
      return true
    case 'stream-error-line':
      await sendStreamErrorLine(res, request, model)
      return true
    case 'empty-choices':
      if (wire === 'ollama') {
        // No `message` at all: the native counterpart of `choices: []`.
        sendOllamaJson(res, 200, { model, created_at: '2026-01-01T00:00:00Z', done: true })
      } else {
        sendJson(res, 200, {
          id: `fake-${String(request.turn)}`,
          object: 'chat.completion',
          created: 0,
          model,
          choices: [],
        })
      }
      return true
    case 'unknown-tool': {
      if (wire !== 'ollama') return false
      const named = turn.call?.name
      const name =
        named !== undefined && !request.toolNames.includes(named)
          ? named
          : 'tool_that_was_never_offered'
      sendOllamaJson(res, 500, ollamaUnknownToolBody(name))
      return true
    }
    default:
      return false
  }
}

const bodyModel = (rawBody: string): string | undefined => {
  const body = asRecord(parseJson(rawBody))
  const model = body['model'] ?? body['name']
  return typeof model === 'string' ? model : undefined
}

/** Start the server; resolves once it is listening. */
export async function startFakeLlmServer(options: FakeLlmServerOptions): Promise<FakeLlmServer> {
  const models = options.models ?? ['fake-model']
  const recorded: FakeLlmRequest[] = []
  const aborted = new Set<number>()
  const calls: FakeLlmCall[] = []
  const state = { exhausted: false }
  const ollama = createFakeOllamaStore(options.ollama, models)

  const nextTurn = (request: FakeLlmRequest): FakeLlmTurn | undefined =>
    typeof options.script === 'function' ? options.script(request) : options.script[request.turn]

  const answerChat = async (
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    rawBody: string
  ): Promise<void> => {
    const request = recordChat(req, path, rawBody, recorded.length)
    recorded.push(request)
    res.on('close', () => {
      if (!res.writableFinished && !wasDestroyedByServer(res)) aborted.add(request.turn)
    })
    const model = request.model ?? models[0] ?? 'fake-model'

    const turn = nextTurn(request)
    if (turn === undefined) {
      state.exhausted = true
      return sendWireError(res, request.wire, {
        status: 500,
        message: `fake-llm: script exhausted after ${String(request.turn)} turn(s)`,
      })
    }
    if (await sendHttpFault(res, turn, request, model)) return
    const message = messageFor(turn, request.turn)
    if (message === undefined)
      return sendWireError(res, request.wire, {
        status: 500,
        message: 'fake-llm: unscriptable turn',
      })
    const completion: Completion = {
      id: `fake-${String(request.turn)}`,
      model,
      message,
      usage: usageFor(turn, rawBody, message),
      includeUsage:
        asRecord(asRecord(parseJson(rawBody))['stream_options'])['include_usage'] === true,
      pacing: turn.kind === 'malformed' ? undefined : turn.pacing,
    }
    if (request.wire === 'ollama') return sendOllamaCompletion(res, completion, request.stream)
    if (request.stream) return sendStream(res, completion)
    return sendCompletion(res, completion)
  }

  const route = async (
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    rawBody: string
  ): Promise<void> => {
    const method = req.method ?? '?'
    if (method === 'POST' && (CHAT_PATHS.has(path) || path === OLLAMA_CHAT_PATH))
      return answerChat(req, res, path, rawBody)
    if (method === 'GET' && MODELS_PATHS.has(path)) {
      if (options.refuseKey === true) return sendRefusedKey(res, 'openai')
      return sendJson(res, 200, {
        object: 'list',
        data: models.map((id) => ({ id, object: 'model', owned_by: 'fake-llm' })),
      })
    }
    if (method === 'GET' && path === '/api/version')
      return sendOllamaJson(res, 200, { version: ollama.version })
    if (method === 'GET' && path === '/api/tags') return ollama.tags(res)
    if (method === 'POST' && path === '/api/show') return ollama.show(res, bodyModel(rawBody))
    if (method === 'POST' && path === '/api/pull') {
      const stream = asRecord(parseJson(rawBody))['stream'] !== false
      return ollama.pull(res, bodyModel(rawBody), stream)
    }
    return sendError(res, 404, `fake-llm: no route for ${method} ${path}`)
  }

  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    void readBody(req).then(
      (rawBody) => {
        calls.push({ method: req.method ?? '?', path, model: bodyModel(rawBody) })
        return route(req, res, path, rawBody)
      },
      () => sendError(res, 400, 'fake-llm: unreadable request body')
    )
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${String(port)}`

  return {
    baseUrl: `${origin}/v1`,
    ollamaUrl: origin,
    requests: () =>
      recorded.map((request) => ({ ...request, clientAborted: aborted.has(request.turn) })),
    calls: () => [...calls],
    installedModels: () => ollama.installed(),
    exhausted: () => state.exhausted,
    unconsumed: () =>
      typeof options.script === 'function'
        ? 0
        : Math.max(0, options.script.length - recorded.length),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
