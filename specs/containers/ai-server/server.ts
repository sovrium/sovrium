/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Mock AI Server for E2E Testing — Multi-Provider Wire-Format Verification
 *
 * Provides deterministic responses for tests across 5 LLM provider wire formats.
 * Each provider has its own native endpoint path AND response shape, letting
 * tests verify that Sovrium's AI service routes correctly per `AI_PROVIDER`.
 *
 * ## Endpoints
 *
 * Provider endpoints (wire-format-specific):
 * - POST /v1/chat/completions             — OpenAI Chat Completions
 * - POST /v1/embeddings                   — OpenAI Embeddings
 * - POST /v1/messages                     — Anthropic Messages API
 * - POST /v1beta/models/:model:generateContent — Google Gemini
 * - POST /mistral/v1/chat/completions     — Mistral (OpenAI-shape, distinct base URL)
 * - POST /mistral/v1/embeddings           — Mistral embeddings
 * - POST /ollama/api/chat                 — Ollama Chat
 * - POST /ollama/api/embeddings           — Ollama Embeddings
 * - GET  /ollama/api/tags                 — Ollama reachability probe
 * - POST /openai-compat/v1/chat/completions — Generic OpenAI-compatible (e.g. vLLM)
 *
 * Speech-to-text endpoints (multipart/form-data in, transcript out):
 * - POST /v1/audio/transcriptions               — OpenAI transcription
 * - POST /openai-compat/v1/audio/transcriptions — OpenAI-compatible server (Speaches, LocalAI)
 * - POST /mistral/v1/audio/transcriptions       — Mistral transcription
 * - POST /whisper/:testId/inference             — whisper.cpp server (`/inference` route)
 *
 * Test control endpoints (seed/inspect state):
 * - POST   /test/responses    — Seed deterministic responses (pattern-based)
 * - DELETE /test/responses    — Clear seeded responses
 * - POST   /test/embeddings   — Seed embedding vectors
 * - POST   /test/transcriptions — Seed the transcript the speech endpoints return
 * - GET    /test/requests     — Get all recorded requests (each with the request
 *                               HEADERS as received, names lower-cased, so a spec
 *                               can assert that no trace header reaches a provider)
 * - DELETE /test/requests     — Clear recorded requests
 * - GET    /health            — Health check
 *
 * ## Isolation
 *
 * Per-testId state via provider-native auth headers (so tests don't need to
 * inject a custom header — the auth value Sovrium sends IS the testId):
 *
 * - OpenAI / Mistral / OpenAI-compat: `Authorization: Bearer {testId}`
 * - Anthropic:                        `x-api-key: {testId}`
 * - Gemini:                           `x-goog-api-key: {testId}` OR `?key={testId}`
 * - Ollama (no auth):                 `X-Test-Id: {testId}` (set by Sovrium in test mode)
 * - whisper.cpp (no auth):            the testId is a PATH segment of the base
 *                                     URL (`/whisper/{testId}/inference`), so
 *                                     isolation never depends on the engine
 *                                     sending a header whisper.cpp has no use for
 * - Test control endpoints:           `X-Test-Id: {testId}` (explicit)
 *
 * Usage:
 *   AI_TEST_PORT=4100 bun run specs/containers/ai-server/server.ts
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { messageContentText, partsText, textMessages } from './content-text'

interface SeededResponse {
  readonly pattern: string
  readonly response: string
  readonly streaming?: boolean
  readonly chunks?: readonly string[]
  /**
   * Wait this many ms BEFORE every chunk EXCEPT the first (the first is
   * always emitted immediately) and BEFORE the trailing `[DONE]` sentinel.
   * Drives time-sensitive streaming specs:
   *  - STREAM-011 real-time forwarding (assert inter-chunk gap > N ms)
   *  - STREAM-012 time-to-first-chunk timeout (immediate first chunk +
   *    multi-second gap distinguishes time-to-first-chunk from
   *    whole-exchange timeout semantics)
   * Defaults to 0 so all existing seeds preserve their immediate-emission
   * behaviour.
   */
  readonly delayMs?: number
  /**
   * Wait this many ms BEFORE the FIRST chunk — the one gap `delayMs`
   * deliberately never covers. Drives time-to-first-chunk TIMEOUT specs
   * (APP-AI-CHAT-STREAM-006), which otherwise have no way to make the
   * provider slower than the deadline and end up racing a sub-millisecond
   * `AI_CHAT_STREAM_TIMEOUT` against a localhost round-trip. Defaults to 0,
   * so every existing seed keeps emitting its first chunk immediately.
   */
  readonly firstChunkDelayMs?: number
  /**
   * When `true` for a streaming seed, the mock omits the trailing `[DONE]`
   * sentinel — chunks are emitted normally then the stream closes cleanly.
   * Drives APP-AI-CHAT-STREAM-010 (no incomplete-turn persistence) by
   * exercising the streaming route's `sawDone === false` guard in
   * `buildOnTerminate`. Defaults to `false` so every existing seed still
   * terminates with the OpenAI-spec `[DONE]` marker.
   */
  readonly truncate?: boolean
  readonly error?: boolean
  readonly statusCode?: number
  readonly toolCalls?: readonly {
    readonly name: string
    readonly arguments: Record<string, unknown>
  }[]
  /**
   * When `true` for a plain (non-tool, non-streaming) OpenAI-shape reply, the
   * completion message carries `"tool_calls": null` LITERALLY rather than
   * omitting the key. This is what Mistral answers on every plain reply
   * (measured with a direct call to `/v1/chat/completions`), and a parser that
   * only guards against `undefined` crashes on it. Defaults to `false`, so
   * every existing seed keeps the OpenAI shape with no `tool_calls` key.
   */
  readonly nullToolCalls?: boolean
  /**
   * When `true`, the seed answers ONE request and is then removed, so the next
   * matching seed (in the order they were seeded) answers the next request.
   * Lets a spec script a model's turns in order — an agent loop whose every
   * request carries the same goal text. Defaults to `false`: every existing
   * seed keeps answering every matching request.
   */
  readonly once?: boolean
  /**
   * Token counts a STREAMED answer reports, as OpenAI reports them when a
   * request asks for `stream_options.include_usage`: one last chunk with no
   * choices and a `usage` object, just before `[DONE]`. Opt-in: without it a
   * streamed seed reports no usage, exactly as every existing seed always has.
   * A non-streamed reply always carries its fixed 10 + 10 usage.
   */
  readonly usage?: StreamUsage
  /**
   * Wait this many ms after the request is recorded and BEFORE any status or
   * body is written, on every wire format and for every kind of seeded answer
   * (reply, error, tool call, stream). Lets a spec hold a caller's request in
   * flight for a chosen time: a seeded error answered after 5 s keeps the
   * app's provider permit taken for 5 s. Distinct from `delayMs`, which is the
   * gap BETWEEN stream chunks. Applies to this seed's answers only; defaults to
   * 0, so every existing seed answers immediately.
   */
  readonly replyDelayMs?: number
}

/** The token counts of a streamed answer's closing usage chunk. */
interface StreamUsage {
  readonly promptTokens: number
  readonly completionTokens: number
}

/** OpenAI's closing usage chunk of a stream: no choices, the turn's token counts. */
function usageChunk(model: string, usage: StreamUsage): string {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-mock',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [],
    usage: {
      prompt_tokens: usage.promptTokens,
      completion_tokens: usage.completionTokens,
      total_tokens: usage.promptTokens + usage.completionTokens,
    },
  })}\n\n`
}

/**
 * The transcript the speech endpoints answer with for one test. Audio carries
 * no text to pattern-match against, so a test seeds ONE transcript and every
 * transcription request under its testId receives it (the most recent seed
 * wins). Unseeded requests get {@link DEFAULT_TRANSCRIPT}.
 */
interface SeededTranscription {
  readonly text: string
  /** Language to report; defaults to the request's `language`, else `fr`. */
  readonly language?: string
  /** Duration to report; defaults to the WAV header's duration when the upload is a WAV. */
  readonly durationSeconds?: number
  /** Segments returned for `response_format=verbose_json`. */
  readonly segments?: readonly {
    readonly start: number
    readonly end: number
    readonly text: string
  }[]
  /** Wait this many ms before answering — drives speech-timeout specs. */
  readonly delayMs?: number
  /** Answer with an HTTP error instead of a transcript. */
  readonly error?: boolean
  readonly statusCode?: number
  readonly body?: string
}

interface SeededEmbedding {
  readonly pattern: string
  readonly vector: readonly number[]
}

interface RecordedRequest {
  readonly timestamp: string
  readonly endpoint: string
  readonly provider:
    'openai' | 'anthropic' | 'gemini' | 'mistral' | 'ollama' | 'openai-compatible' | 'whisper-cpp'
  readonly model?: string
  readonly systemPrompt?: string
  readonly userMessage?: string
  readonly temperature?: number
  readonly messages?: readonly { readonly role: string; readonly content: string }[]
  readonly tools?: readonly unknown[]
  readonly body: Record<string, unknown>
  /** Every request header as received, names lower-cased (`Headers` iteration order). */
  readonly headers: Readonly<Record<string, string>>
}

// Per-testId state (shared across providers — a single seed responds to any
// matching prompt regardless of which provider endpoint hit). Per-provider
// isolation comes from the request `provider` tag on RecordedRequest.
//
// These Maps are keyed by testId and grow once per test. Across a full regression run
// that is thousands of distinct testIds; specs are expected to `reset()` and delete
// their own key, but a crashing/aborted spec can leave its entry behind. To keep the
// long-lived shared mock from accumulating unbounded state (a slow memory leak), each
// Map is bounded with simple FIFO eviction at a fixed cap.
const seededResponses = new Map<string, SeededResponse[]>()
const seededEmbeddings = new Map<string, SeededEmbedding[]>()
const seededTranscriptions = new Map<string, SeededTranscription>()
const recordedRequests = new Map<string, RecordedRequest[]>()

/** Max distinct testId entries retained per Map before FIFO eviction. */
const MAX_TESTID_ENTRIES = 500

/**
 * Insert/refresh a testId entry with FIFO eviction. When the Map exceeds
 * {@link MAX_TESTID_ENTRIES}, the oldest-inserted key is dropped. Map iteration
 * order is insertion order, so the first key is the oldest.
 */
function setBounded<V>(map: Map<string, V>, testId: string, value: V): void {
  map.set(testId, value)
  if (map.size > MAX_TESTID_ENTRIES) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

/**
 * Last-resort reply for an unseeded request that carries neither a category
 * list nor any user text to echo (see {@link deriveDefaultResponse}).
 */
const DEFAULT_CATEGORY_RESPONSE = 'billing'

// ─── testId extraction ───────────────────────────────────────────────────────

function extractTestId(request: Request, url: URL): string {
  // 1. Explicit test header (test control endpoints + Ollama)
  const header = request.headers.get('X-Test-Id')
  if (header) return header

  // 2. Authorization Bearer (OpenAI, Mistral, OpenAI-compatible)
  const auth = request.headers.get('Authorization')
  if (auth?.startsWith('Bearer ')) {
    return auth.slice(7)
  }

  // 3. Anthropic x-api-key header
  const anthropicKey = request.headers.get('x-api-key')
  if (anthropicKey) return anthropicKey

  // 4. Gemini x-goog-api-key header or ?key= query param
  const goog = request.headers.get('x-goog-api-key')
  if (goog) return goog
  const queryKey = url.searchParams.get('key')
  if (queryKey) return queryKey

  return 'default'
}

// ─── Seed matching helpers ───────────────────────────────────────────────────

function findMatch<T extends { pattern: string }>(
  items: readonly T[] | undefined,
  haystack: string
): T | undefined {
  if (!items) return undefined
  const lower = haystack.toLowerCase()
  return items.find((item) => lower.includes(item.pattern.toLowerCase()))
}

/**
 * The seeded response answering a chat request: the first seed whose pattern
 * the request contains, in seed order. A `once` seed is consumed by the answer.
 */
function takeSeededResponse(testId: string, haystack: string): SeededResponse | undefined {
  const list = seededResponses.get(testId)
  const seeded = findMatch(list, haystack)
  if (seeded?.once === true && list !== undefined) list.splice(list.indexOf(seeded), 1)
  return seeded
}

/**
 * Hold the answer for the seed's `replyDelayMs`. Called after the request is
 * recorded, so `GET /test/requests` sees the request at once while its caller
 * still waits for the reply.
 */
async function awaitReplyDelay(seeded: SeededResponse | undefined): Promise<void> {
  const delay = seeded?.replyDelayMs ?? 0
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
}

/**
 * The category an unseeded classification request is answered with, or
 * `undefined` when the request carries no recognisable category list (it is
 * then not a classification request at all).
 */
function deriveCategoryResponse(messages: readonly { content: string }[]): string | undefined {
  const joined = messages
    .map((m) => m.content ?? '')
    .join('\n')
    .toLowerCase()
  const patterns = [
    /categories?\s*[:=]\s*\[([^\]]+)\]/,
    /one of\s+\[([^\]]+)\]/,
    /choose(?:\s+one)?\s+from\s*\[([^\]]+)\]/,
    /"categories"\s*:\s*\[([^\]]+)\]/,
  ]
  let categories: string[] = []
  for (const re of patterns) {
    const match = joined.match(re)
    if (match && match[1]) {
      categories = match[1]
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean)
      break
    }
  }
  if (categories.length === 0) return undefined
  const firstCategory = categories[0] ?? DEFAULT_CATEGORY_RESPONSE
  for (const category of categories) {
    if (joined.includes(category.toLowerCase())) return category
  }
  if (/charg|refund|payment|subscription|invoice|billing/.test(joined)) {
    const billing = categories.find((c) => /bill|paym|financ/i.test(c))
    if (billing) return billing
  }
  if (/crash|error|500|bug|down|server|api/.test(joined)) {
    const technical = categories.find((c) => /tech|bug|error/i.test(c))
    if (technical) return technical
  }
  return firstCategory
}

/** The leading label AI-compute prompts put before the source text. */
const SOURCE_CONTENT_LABEL = /^source content:\s*/i

/**
 * The reply to a chat request no seed matched. Deterministic and derived from
 * the request alone, so it holds no state and two tests can never see each
 * other's default:
 *
 * 1. A classification request (it lists categories) gets a category from that
 *    list, chosen by keyword ({@link deriveCategoryResponse}).
 * 2. Anything else ECHOES the last user message, without a leading `Source content:`
 *    label and trimmed. For the AI-compute prompts that message is the field's source
 *    text, so an unseeded refinement writes back the very value the synchronous
 *    baseline already holds for ai-translate (the trimmed source) and a value that
 *    follows the source for ai-summary: a spec asserting on the baseline, or on a
 *    recompute after an update, reads the same thing whether or not the refinement has
 *    landed yet. A constant reply for every prompt would make a recomputed field equal
 *    to its previous value, or not, depending on how fast the refinement raced the
 *    spec's SELECT.
 * 3. No user text at all falls back to {@link DEFAULT_CATEGORY_RESPONSE}.
 *
 * A spec that needs a specific answer still seeds one; this only decides what
 * an unseeded request reads.
 */
function deriveDefaultResponse(
  messages: readonly { readonly role?: string; readonly content: string }[]
): string {
  const category = deriveCategoryResponse(messages)
  if (category !== undefined) return category
  const lastUser = messages.filter((m) => m.role === undefined || m.role === 'user').at(-1)
  const echo = (lastUser?.content ?? '').replace(SOURCE_CONTENT_LABEL, '').trim()
  return echo === '' ? DEFAULT_CATEGORY_RESPONSE : echo
}

/**
 * The headers of the request being handled. Set once per request in
 * {@link handler}, so every provider handler records them without threading
 * the `Request` through each `recordRequest` call; the store is per async
 * context, so concurrent requests never see each other's headers.
 */
const currentHeaders = new AsyncLocalStorage<Readonly<Record<string, string>>>()

/** A request's headers as a plain object, names lower-cased by `Headers`. */
function headersRecord(headers: Headers): Readonly<Record<string, string>> {
  return Object.fromEntries(headers.entries())
}

function recordRequest(testId: string, request: Omit<RecordedRequest, 'headers'>): void {
  const list = recordedRequests.get(testId) ?? []
  list.push({ ...request, headers: currentHeaders.getStore() ?? {} })
  setBounded(recordedRequests, testId, list)
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * The 400 the mock answers a request it cannot read, with the reason. It is logged too,
 * so a spec failing on it shows why in the server output. Without it, a shape the
 * handler does not expect would throw into a 500, which the engine reports as an opaque
 * 502.
 */
function unreadableRequest(endpoint: string, reason: string): Response {
  console.error(`[ai-mock-server] 400 on ${endpoint}: ${reason}`)
  return jsonResponse(
    { error: { type: 'invalid_request_error', message: `[ai-mock-server] ${reason}` } },
    400
  )
}

/** A request's JSON body when it is an object, or the reason it is not. */
async function readJsonObject(
  req: Request
): Promise<
  | { readonly ok: true; readonly body: Record<string, unknown> }
  | { readonly ok: false; readonly reason: string }
> {
  const text = await req.text()
  try {
    const body: unknown = JSON.parse(text)
    if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
      return { ok: true, body: body as Record<string, unknown> }
    }
    return { ok: false, reason: 'the request body must be a JSON object' }
  } catch {
    return { ok: false, reason: 'the request body is not valid JSON' }
  }
}

function defaultEmbedding(text: string): readonly number[] {
  const dims = 8
  const vector: number[] = Array.from({ length: dims }, (_, i) => {
    const code = text.charCodeAt(i % Math.max(1, text.length)) || 0
    return ((code * (i + 1)) % 1000) / 1000
  })
  return vector
}

// ─── OpenAI ──────────────────────────────────────────────────────────────────

function buildOpenAiChatCompletion(
  model: string,
  content: string,
  options: { readonly nullToolCalls?: boolean } = {}
): Record<string, unknown> {
  return {
    id: `chatcmpl-mock-${Math.random().toString(36).slice(2, 10)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content,
          ...(options.nullToolCalls === true ? { tool_calls: null } : {}),
        },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  }
}

function buildOpenAiToolCallCompletion(
  model: string,
  toolCalls: readonly { readonly name: string; readonly arguments: Record<string, unknown> }[]
): Record<string, unknown> {
  return {
    id: `chatcmpl-mock-${Math.random().toString(36).slice(2, 10)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: null,
          tool_calls: toolCalls.map((t, i) => ({
            id: `call_${i}`,
            type: 'function',
            function: { name: t.name, arguments: JSON.stringify(t.arguments) },
          })),
        },
        finish_reason: 'tool_calls',
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  }
}

/**
 * A tool-call answer to a STREAMED request, as OpenAI streams it: one SSE
 * chunk carrying the calls as `delta.tool_calls`, one closing it with
 * `finish_reason: 'tool_calls'`, then `[DONE]`. A real provider never answers
 * a streamed request with a JSON body, so neither does the mock.
 */
function buildOpenAiToolCallStream(
  model: string,
  toolCalls: readonly { readonly name: string; readonly arguments: Record<string, unknown> }[],
  usage: StreamUsage | undefined
): Response {
  const chunk = (delta: Record<string, unknown>, finishReason: string | null) =>
    `data: ${JSON.stringify({
      id: 'chatcmpl-mock',
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    })}\n\n`
  const body = [
    chunk(
      {
        role: 'assistant',
        tool_calls: toolCalls.map((t, i) => ({
          index: i,
          id: `call_${i}`,
          type: 'function',
          function: { name: t.name, arguments: JSON.stringify(t.arguments) },
        })),
      },
      null
    ),
    chunk({}, 'tool_calls'),
    ...(usage !== undefined ? [usageChunk(model, usage)] : []),
    'data: [DONE]\n\n',
  ].join('')
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
}

/**
 * Mistral's verbatim 422 body for a `response_format.json_schema` that carries no
 * `name` (as `api.mistral.ai` answers it).
 */
const MISTRAL_MISSING_SCHEMA_NAME_BODY = {
  detail: [{ type: 'missing', loc: ['body', 'response_format', 'json_schema', 'name'] }],
} as const

async function handleOpenAiChatCompletions(
  req: Request,
  testId: string,
  endpoint: string,
  provider: RecordedRequest['provider']
): Promise<Response> {
  const read = await readJsonObject(req)
  if (!read.ok) return unreadableRequest(endpoint, read.reason)
  const body = read.body as {
    model?: string
    messages?: unknown
    temperature?: number
    stream?: boolean
    tools?: readonly unknown[]
    response_format?: { type?: string; json_schema?: { name?: unknown } }
  }

  // `content` is a string, `null` (an assistant turn that only calls tools) or
  // an array of `text` / `image_url` / `input_audio` / `file` parts: matched and
  // recorded by its text, every other key (`tool_calls`, `tool_call_id`) kept.
  // The raw parts stay on `body` for specs to assert on.
  const parsed = textMessages(body.messages)
  if (!parsed.ok) return unreadableRequest(endpoint, parsed.reason)
  const messages = parsed.messages
  const systemPrompt = messages.find((m) => m.role === 'system')?.content
  const userMessage = messages.filter((m) => m.role === 'user').at(-1)?.content ?? ''
  const model = body.model ?? 'mock-model'

  recordRequest(testId, {
    timestamp: new Date().toISOString(),
    endpoint,
    provider,
    model,
    systemPrompt,
    userMessage,
    temperature: body.temperature,
    messages,
    tools: body.tools,
    body: body as Record<string, unknown>,
  })

  // Mistral validates `response_format` strictly: a `json_schema` constraint
  // without a `name` is refused before any generation, with exactly this body
  // (measured against the real API). The request is recorded above first, so
  // a spec can still inspect what was sent. Other routes keep the lenient
  // behaviour every existing seed relies on.
  if (
    provider === 'mistral' &&
    body.response_format?.type === 'json_schema' &&
    (typeof body.response_format.json_schema?.name !== 'string' ||
      body.response_format.json_schema.name === '')
  ) {
    return jsonResponse(MISTRAL_MISSING_SCHEMA_NAME_BODY, 422)
  }

  const allContent = messages.map((m) => m.content ?? '').join('\n')
  const seeded = takeSeededResponse(testId, allContent)
  await awaitReplyDelay(seeded)

  if (seeded) {
    if (seeded.error) {
      return new Response(seeded.response || 'Error', { status: seeded.statusCode ?? 500 })
    }
    if (seeded.toolCalls && seeded.toolCalls.length > 0) {
      return body.stream
        ? buildOpenAiToolCallStream(model, seeded.toolCalls, seeded.usage)
        : jsonResponse(buildOpenAiToolCallCompletion(model, seeded.toolCalls))
    }
    if (body.stream && seeded.streaming && seeded.chunks) {
      return buildOpenAiStream(model, seeded.chunks, {
        delayMs: seeded.delayMs ?? 0,
        truncate: seeded.truncate ?? false,
        firstChunkDelayMs: seeded.firstChunkDelayMs ?? 0,
        usage: seeded.usage,
      })
    }
    if (body.stream) return buildPlainOpenAiStream(model, seeded.response, seeded.usage)
    return jsonResponse(
      buildOpenAiChatCompletion(model, seeded.response, { nullToolCalls: seeded.nullToolCalls })
    )
  }

  const defaultContent = deriveDefaultResponse(messages)
  return body.stream
    ? buildPlainOpenAiStream(model, defaultContent, undefined)
    : jsonResponse(buildOpenAiChatCompletion(model, defaultContent))
}

/**
 * A plain text answer to a STREAMED request, as OpenAI streams it: one chunk carrying
 * the whole content, a closing chunk with `finish_reason: "stop"`, the usage chunk when
 * the seed declares one, then `[DONE]`. A real provider never answers `"stream": true`
 * with a JSON `chat.completion`, and the streaming route reads such a body as an empty
 * stream (502).
 */
function buildPlainOpenAiStream(
  model: string,
  content: string,
  usage: StreamUsage | undefined
): Response {
  return buildOpenAiStream(model, [content], {
    delayMs: 0,
    truncate: false,
    firstChunkDelayMs: 0,
    usage,
    stopChunk: true,
  })
}

function buildOpenAiStream(
  model: string,
  chunks: readonly string[],
  timing: {
    readonly delayMs: number
    readonly truncate: boolean
    readonly firstChunkDelayMs: number
    readonly usage?: StreamUsage | undefined
    /** Emit a `finish_reason: "stop"` chunk after the content, as OpenAI does. */
    readonly stopChunk?: boolean
  }
): Response {
  const { delayMs, truncate, firstChunkDelayMs, usage, stopChunk = false } = timing
  const encoder = new TextEncoder()
  // `start` runs synchronously when the stream is created; `pull` runs each
  // time the consumer wants the next chunk. Using `pull` (async-capable)
  // lets us interleave `await new Promise(...setTimeout)` between chunks
  // so STREAM-011 (real-time forwarding) and STREAM-012 (time-to-first-
  // chunk timeout) can construct latency profiles that distinguish a
  // buffered impl from a forwarding one.
  //
  // The first chunk is emitted WITHOUT delay so STREAM-012 can assert
  // "first byte is immediate, then a multi-second gap before [DONE]" —
  // the precise pattern that distinguishes time-to-first-chunk from
  // whole-exchange timeout semantics.
  //
  // When `truncate` is true the stream closes after the last content chunk
  // WITHOUT emitting `data: [DONE]\n\n` — simulating an upstream provider
  // that hung up mid-turn. The streaming route observes this as `sawDone ===
  // false` in `buildOnTerminate` and skips persistence (APP-AI-CHAT-STREAM-
  // 010).
  let index = 0
  const stream = new ReadableStream({
    async pull(controller) {
      if (firstChunkDelayMs > 0 && index === 0) {
        await new Promise((resolve) => setTimeout(resolve, firstChunkDelayMs))
      }
      if (delayMs > 0 && index > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
      if (index < chunks.length) {
        const event = {
          id: `chatcmpl-mock`,
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [{ index: 0, delta: { content: chunks[index] }, finish_reason: null }],
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
        index += 1
        return
      }
      if (!truncate) {
        if (stopChunk) {
          const stop = {
            id: `chatcmpl-mock`,
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          }
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(stop)}\n\n`))
        }
        if (usage !== undefined) controller.enqueue(encoder.encode(usageChunk(model, usage)))
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      }
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
}

async function handleOpenAiEmbeddings(
  req: Request,
  testId: string,
  endpoint: string,
  provider: RecordedRequest['provider']
): Promise<Response> {
  const body = (await req.json()) as {
    model?: string
    input?: string | readonly string[]
  }
  const inputs = Array.isArray(body.input) ? body.input : [body.input ?? '']
  const model = body.model ?? 'mock-embedding'

  recordRequest(testId, {
    timestamp: new Date().toISOString(),
    endpoint,
    provider,
    model,
    body: body as Record<string, unknown>,
  })

  const seededVectors = seededEmbeddings.get(testId)
  const data = inputs.map((text, index) => {
    const match = findMatch(seededVectors, String(text))
    const vector = match ? match.vector : defaultEmbedding(String(text))
    return { object: 'embedding', index, embedding: vector }
  })

  return jsonResponse({
    object: 'list',
    data,
    model,
    usage: { prompt_tokens: 10, total_tokens: 10 },
  })
}

// ─── Anthropic Messages API ──────────────────────────────────────────────────

function buildAnthropicMessage(
  model: string,
  content: string,
  toolCalls?: readonly { readonly name: string; readonly arguments: Record<string, unknown> }[]
): Record<string, unknown> {
  if (toolCalls && toolCalls.length > 0) {
    return {
      id: `msg_mock_${Math.random().toString(36).slice(2, 10)}`,
      type: 'message',
      role: 'assistant',
      model,
      content: toolCalls.map((t, i) => ({
        type: 'tool_use',
        id: `toolu_${i}`,
        name: t.name,
        input: t.arguments,
      })),
      stop_reason: 'tool_use',
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    }
  }
  return {
    id: `msg_mock_${Math.random().toString(36).slice(2, 10)}`,
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text: content }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  }
}

async function handleAnthropicMessages(req: Request, testId: string): Promise<Response> {
  // Anthropic Messages API: `system` is a top-level field, `messages` carries user/assistant turns
  const read = await readJsonObject(req)
  if (!read.ok) return unreadableRequest('/v1/messages', read.reason)
  const body = read.body as {
    model?: string
    system?: unknown
    messages?: unknown
    max_tokens?: number
    temperature?: number
    stream?: boolean
    tools?: readonly unknown[]
  }

  const model = body.model ?? 'claude-mock'

  // Anthropic content is a string or an array of blocks; `system` is the same
  // (a string or an array of text blocks).
  const parsed = textMessages(body.messages)
  if (!parsed.ok) return unreadableRequest('/v1/messages', parsed.reason)
  const system = messageContentText(body.system, 'system')
  if (!system.ok) return unreadableRequest('/v1/messages', system.reason)
  const normalizedMessages = parsed.messages.map((m) => ({ role: m.role, content: m.content }))
  const systemPrompt = body.system === undefined ? undefined : system.text

  const userMessage = normalizedMessages.filter((m) => m.role === 'user').at(-1)?.content ?? ''

  recordRequest(testId, {
    timestamp: new Date().toISOString(),
    endpoint: '/v1/messages',
    provider: 'anthropic',
    model,
    systemPrompt,
    userMessage,
    temperature: body.temperature,
    messages: normalizedMessages,
    tools: body.tools,
    body: body as Record<string, unknown>,
  })

  const haystack = [systemPrompt ?? '', ...normalizedMessages.map((m) => m.content)].join('\n')
  const seeded = takeSeededResponse(testId, haystack)
  await awaitReplyDelay(seeded)

  if (seeded) {
    if (seeded.error) {
      return new Response(
        JSON.stringify({
          type: 'error',
          error: { type: 'api_error', message: seeded.response || 'Error' },
        }),
        { status: seeded.statusCode ?? 500, headers: { 'Content-Type': 'application/json' } }
      )
    }
    return jsonResponse(buildAnthropicMessage(model, seeded.response, seeded.toolCalls))
  }

  return jsonResponse(buildAnthropicMessage(model, deriveDefaultResponse(normalizedMessages)))
}

// ─── Google Gemini ───────────────────────────────────────────────────────────

function buildGeminiResponse(content: string): Record<string, unknown> {
  return {
    candidates: [
      {
        content: {
          parts: [{ text: content }],
          role: 'model',
        },
        finishReason: 'STOP',
        index: 0,
        safetyRatings: [],
      },
    ],
    usageMetadata: {
      promptTokenCount: 10,
      candidatesTokenCount: 10,
      totalTokenCount: 20,
    },
  }
}

function buildGeminiToolCall(
  toolCalls: readonly { readonly name: string; readonly arguments: Record<string, unknown> }[]
): Record<string, unknown> {
  return {
    candidates: [
      {
        content: {
          parts: toolCalls.map((t) => ({
            functionCall: { name: t.name, args: t.arguments },
          })),
          role: 'model',
        },
        finishReason: 'STOP',
        index: 0,
      },
    ],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
  }
}

/** The parts of a Gemini `Content` (a turn, or `systemInstruction`) as text. */
function geminiContentText(
  content: unknown,
  where: string
):
  | { readonly ok: true; readonly role: unknown; readonly text: string }
  | { readonly ok: false; readonly reason: string } {
  if (content === null || typeof content !== 'object' || Array.isArray(content)) {
    return { ok: false, reason: `${where} must be an object` }
  }
  const { role, parts } = content as { readonly role?: unknown; readonly parts?: unknown }
  if (parts === undefined) return { ok: true, role, text: '' }
  if (!Array.isArray(parts)) return { ok: false, reason: `${where}.parts must be an array` }
  const text = partsText(parts, `${where}.parts`)
  return text.ok ? { ok: true, role, text: text.text } : text
}

/** Gemini `contents` + `systemInstruction` as text messages and a system prompt. */
function geminiTurns(
  contents: unknown,
  systemInstruction: unknown
):
  | {
      readonly ok: true
      readonly messages: readonly { readonly role: string; readonly content: string }[]
      readonly systemPrompt: string | undefined
    }
  | { readonly ok: false; readonly reason: string } {
  if (contents !== undefined && !Array.isArray(contents)) {
    return { ok: false, reason: 'contents must be an array' }
  }
  const messages: { role: string; content: string }[] = []
  for (const [index, turn] of (contents ?? []).entries()) {
    const read = geminiContentText(turn, `contents[${index}]`)
    if (!read.ok) return read
    const role =
      read.role === 'model' ? 'assistant' : typeof read.role === 'string' ? read.role : 'user'
    messages.push({ role, content: read.text })
  }
  if (systemInstruction === undefined) return { ok: true, messages, systemPrompt: undefined }
  const system = geminiContentText(systemInstruction, 'systemInstruction')
  return system.ok ? { ok: true, messages, systemPrompt: system.text } : system
}

async function handleGeminiGenerateContent(
  req: Request,
  testId: string,
  modelFromUrl: string
): Promise<Response> {
  const endpoint = `/v1beta/models/${modelFromUrl}:generateContent`
  const read = await readJsonObject(req)
  if (!read.ok) return unreadableRequest(endpoint, read.reason)
  const body = read.body as {
    contents?: unknown
    generationConfig?: { temperature?: number; maxOutputTokens?: number }
    systemInstruction?: unknown
    tools?: readonly unknown[]
  }

  // Gemini contents → messages-like shape. A turn's `parts` mix `{ text }` with
  // `{ inlineData }`, `{ fileData }`, `{ functionCall }`, `{ functionResponse }`;
  // only the text is matched on.
  const normalized = geminiTurns(body.contents, body.systemInstruction)
  if (!normalized.ok) return unreadableRequest(endpoint, normalized.reason)
  const { messages: normalizedMessages, systemPrompt } = normalized

  const userMessage = normalizedMessages.filter((m) => m.role === 'user').at(-1)?.content ?? ''

  recordRequest(testId, {
    timestamp: new Date().toISOString(),
    endpoint,
    provider: 'gemini',
    model: modelFromUrl,
    systemPrompt,
    userMessage,
    temperature: body.generationConfig?.temperature,
    messages: normalizedMessages,
    tools: body.tools,
    body: body as Record<string, unknown>,
  })

  const haystack = [systemPrompt ?? '', ...normalizedMessages.map((m) => m.content)].join('\n')
  const seeded = takeSeededResponse(testId, haystack)
  await awaitReplyDelay(seeded)

  if (seeded) {
    if (seeded.error) {
      return new Response(
        JSON.stringify({
          error: { code: seeded.statusCode ?? 500, message: seeded.response || 'Error' },
        }),
        { status: seeded.statusCode ?? 500, headers: { 'Content-Type': 'application/json' } }
      )
    }
    if (seeded.toolCalls && seeded.toolCalls.length > 0) {
      return jsonResponse(buildGeminiToolCall(seeded.toolCalls))
    }
    return jsonResponse(buildGeminiResponse(seeded.response))
  }

  return jsonResponse(buildGeminiResponse(deriveDefaultResponse(normalizedMessages)))
}

// ─── Ollama ──────────────────────────────────────────────────────────────────

function buildOllamaChatResponse(model: string, content: string): Record<string, unknown> {
  return {
    model,
    created_at: new Date().toISOString(),
    message: { role: 'assistant', content },
    done: true,
    total_duration: 1_000_000,
    load_duration: 100_000,
    prompt_eval_count: 10,
    eval_count: 10,
  }
}

function buildOllamaToolCall(
  model: string,
  toolCalls: readonly { readonly name: string; readonly arguments: Record<string, unknown> }[]
): Record<string, unknown> {
  return {
    model,
    created_at: new Date().toISOString(),
    message: {
      role: 'assistant',
      content: '',
      tool_calls: toolCalls.map((t) => ({
        function: { name: t.name, arguments: t.arguments },
      })),
    },
    done: true,
  }
}

async function handleOllamaChat(req: Request, testId: string): Promise<Response> {
  const read = await readJsonObject(req)
  if (!read.ok) return unreadableRequest('/ollama/api/chat', read.reason)
  const body = read.body as {
    model?: string
    messages?: unknown
    options?: { temperature?: number }
    stream?: boolean
    tools?: readonly unknown[]
  }
  // Ollama native content is a string and images ride in a separate `images`
  // field (kept on the message and on `body`); anything else is refused with
  // a reason rather than thrown into a 500.
  const parsed = textMessages(body.messages)
  if (!parsed.ok) return unreadableRequest('/ollama/api/chat', parsed.reason)
  const messages = parsed.messages
  const model = body.model ?? 'llama3-mock'
  const systemPrompt = messages.find((m) => m.role === 'system')?.content
  const userMessage = messages.filter((m) => m.role === 'user').at(-1)?.content ?? ''

  recordRequest(testId, {
    timestamp: new Date().toISOString(),
    endpoint: '/ollama/api/chat',
    provider: 'ollama',
    model,
    systemPrompt,
    userMessage,
    temperature: body.options?.temperature,
    messages,
    tools: body.tools,
    body: body as Record<string, unknown>,
  })

  const haystack = messages.map((m) => m.content ?? '').join('\n')
  const seeded = takeSeededResponse(testId, haystack)
  await awaitReplyDelay(seeded)

  if (seeded) {
    if (seeded.error) {
      return new Response(JSON.stringify({ error: seeded.response || 'Error' }), {
        status: seeded.statusCode ?? 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (seeded.toolCalls && seeded.toolCalls.length > 0) {
      return jsonResponse(buildOllamaToolCall(model, seeded.toolCalls))
    }
    return jsonResponse(buildOllamaChatResponse(model, seeded.response))
  }

  return jsonResponse(buildOllamaChatResponse(model, deriveDefaultResponse(messages)))
}

async function handleOllamaEmbeddings(req: Request, testId: string): Promise<Response> {
  const body = (await req.json()) as { model?: string; prompt?: string }
  const text = body.prompt ?? ''
  const model = body.model ?? 'mock-embedding'

  recordRequest(testId, {
    timestamp: new Date().toISOString(),
    endpoint: '/ollama/api/embeddings',
    provider: 'ollama',
    model,
    body: body as Record<string, unknown>,
  })

  const seededVectors = seededEmbeddings.get(testId)
  const match = findMatch(seededVectors, text)
  const vector = match ? match.vector : defaultEmbedding(text)
  return jsonResponse({ embedding: vector })
}

function ollamaTagsResponse(): Response {
  // Reachability probe target. Returns an empty model list — sufficient to
  // signal "Ollama is up" to the eco-precedence resolver.
  return jsonResponse({ models: [] })
}

// ─── Speech-to-text (OpenAI transcription + whisper.cpp /inference) ─────────

/** What an unseeded transcription request answers with — a short French meeting note. */
const DEFAULT_TRANSCRIPT =
  "Bonjour, ceci est le compte rendu de la réunion de lundi avec l'équipe commerciale."

/**
 * Duration of a PCM WAV upload, read from its header (`byteRate` at offset 28,
 * the `data` chunk size after it). Returns `undefined` for anything that is not
 * a RIFF/WAVE file, so a non-WAV upload reports no duration rather than a
 * made-up one.
 */
function wavDurationSeconds(bytes: Uint8Array): number | undefined {
  if (bytes.length < 44) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (offset: number): string =>
    String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!)
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return undefined
  const byteRate = view.getUint32(28, true)
  if (byteRate === 0) return undefined
  // Walk the chunks after `fmt ` to find `data` (a writer may insert `LIST`).
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const chunkSize = view.getUint32(offset + 4, true)
    if (tag(offset) === 'data') return Math.round((chunkSize / byteRate) * 100) / 100
    offset += 8 + chunkSize + (chunkSize % 2)
  }
  return undefined
}

/** One form field as a string, or `undefined` when absent or a file part. */
function formString(form: FormData, key: string): string | undefined {
  const value = form.get(key)
  return typeof value === 'string' ? value : undefined
}

/**
 * The `Content-Type` a multipart part DECLARES on the wire, or `undefined`
 * when the body is not multipart, the part is absent, or it declares none.
 *
 * Bun's multipart parser (`Request.formData()`) ignores a file part's declared
 * `Content-Type` and re-infers the type from the filename extension: a part
 * sent as `filename="x.webm"` + `Content-Type: audio/webm` parses back with
 * `File.type === 'video/webm'` (while `x.weba` parses as `audio/webm`). A real
 * OpenAI-compatible engine reads the declared header, so the mock reads it
 * from the raw bytes too — otherwise a correct upload is recorded with the
 * wrong type and refused as "not audio" by a mock artefact.
 */
async function declaredMultipartPartType(
  req: Request,
  partName: string
): Promise<string | undefined> {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(req.headers.get('content-type') ?? '')
  const delimiter = boundary?.[1] ?? boundary?.[2]
  if (!delimiter) return undefined
  // latin1 maps every byte to one code unit, so binary audio cannot corrupt the header text.
  const raw = new TextDecoder('latin1').decode(await req.arrayBuffer())
  const parts = raw.split(`--${delimiter}`)
  for (const part of parts) {
    const headerEnd = part.indexOf('\r\n\r\n')
    if (headerEnd === -1) continue
    const headers = part.slice(0, headerEnd).split('\r\n')
    const disposition = headers.find((line) => /^content-disposition:/i.test(line))
    if (!disposition || !new RegExp(`;\\s*name="${partName}"`, 'i').test(disposition)) continue
    const contentType = headers.find((line) => /^content-type:/i.test(line))
    const value = contentType?.slice(contentType.indexOf(':') + 1).trim()
    return value ? value : undefined
  }
  return undefined
}

/**
 * Shared handler for every speech endpoint. Records the request — the text
 * fields verbatim, the audio part as `{ name, type, size }` (the bytes are not
 * kept, to keep the long-lived mock's memory flat) — then answers in the shape
 * `response_format` asks for: `json` (default) → `{ text }`, `verbose_json` →
 * `{ task, language, duration, text, segments }`, `text` → plain text.
 *
 * A request whose `file` part is missing, or is not `audio/*`, is answered with
 * 400 the way a real engine refuses an unreadable upload — but it is STILL
 * recorded, so a spec can assert that Sovrium never sent one in the first place.
 */
async function handleSpeechTranscription(
  req: Request,
  testId: string,
  endpoint: string,
  provider: RecordedRequest['provider']
): Promise<Response> {
  const declaredFileType = await declaredMultipartPartType(req.clone(), 'file')
  const form = await req.formData()
  const file = form.get('file')
  const audio = file instanceof Blob ? file : undefined
  const fileName = audio instanceof File ? audio.name : undefined
  const audioType = declaredFileType ?? audio?.type ?? ''
  const bytes = audio ? new Uint8Array(await audio.arrayBuffer()) : new Uint8Array(0)

  const fields: Record<string, unknown> = {}
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') fields[key] = value
  }
  const model = formString(form, 'model')
  const language = formString(form, 'language')
  const responseFormat = formString(form, 'response_format') ?? 'json'

  recordRequest(testId, {
    timestamp: new Date().toISOString(),
    endpoint,
    provider,
    model,
    body: {
      ...fields,
      file: audio ? { name: fileName, type: audioType, size: audio.size } : undefined,
    },
  })

  const seeded = seededTranscriptions.get(testId)
  if (seeded?.delayMs) {
    await new Promise((resolve) => setTimeout(resolve, seeded.delayMs))
  }
  if (seeded?.error) {
    return new Response(seeded.body ?? 'Error', { status: seeded.statusCode ?? 500 })
  }
  if (!audio || audio.size === 0) {
    return jsonResponse(
      { error: { message: 'No audio file provided', type: 'invalid_request_error' } },
      400
    )
  }
  if (audioType !== '' && !audioType.startsWith('audio/')) {
    return jsonResponse(
      {
        error: {
          message: `Unsupported file type ${audioType}; expected an audio file`,
          type: 'invalid_request_error',
        },
      },
      400
    )
  }

  const text = seeded?.text ?? DEFAULT_TRANSCRIPT
  const reportedLanguage = seeded?.language ?? language ?? 'fr'
  const duration = seeded?.durationSeconds ?? wavDurationSeconds(bytes)
  const segments = seeded?.segments ?? [{ start: 0, end: duration ?? 0, text }]

  if (responseFormat === 'text') {
    return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
  if (responseFormat === 'verbose_json') {
    return jsonResponse({
      task: 'transcribe',
      language: reportedLanguage,
      duration,
      text,
      segments: segments.map((segment, id) => ({ id, ...segment })),
    })
  }
  return jsonResponse({ text })
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const pathname = url.pathname
  const method = req.method

  if (pathname === '/health' && method === 'GET') {
    // `instanceId` lets the spawner tell ITS child apart from a foreign stray still
    // holding the port. Without it a health poll that hits a leftover mock from an
    // interrupted run answers 200, the spawner silently adopts a process it does not
    // control, and a bind failure is reported as a successful start.
    return jsonResponse({ status: 'ok', instanceId: INSTANCE_ID, pid: process.pid })
  }

  const testId = extractTestId(req, url)

  // Test control endpoints
  if (pathname === '/test/responses' && method === 'POST') {
    const body = (await req.json()) as SeededResponse
    const list = seededResponses.get(testId) ?? []
    list.push(body)
    setBounded(seededResponses, testId, list)
    return jsonResponse({ ok: true })
  }
  if (pathname === '/test/responses' && method === 'DELETE') {
    seededResponses.delete(testId)
    seededEmbeddings.delete(testId)
    seededTranscriptions.delete(testId)
    return jsonResponse({ ok: true })
  }
  if (pathname === '/test/transcriptions' && method === 'POST') {
    const body = (await req.json()) as SeededTranscription
    setBounded(seededTranscriptions, testId, body)
    return jsonResponse({ ok: true })
  }
  if (pathname === '/test/embeddings' && method === 'POST') {
    const body = (await req.json()) as SeededEmbedding
    const list = seededEmbeddings.get(testId) ?? []
    list.push(body)
    setBounded(seededEmbeddings, testId, list)
    return jsonResponse({ ok: true })
  }
  if (pathname === '/test/requests' && method === 'GET') {
    const requests = recordedRequests.get(testId) ?? []
    return jsonResponse({ requests })
  }
  if (pathname === '/test/requests' && method === 'DELETE') {
    recordedRequests.delete(testId)
    return jsonResponse({ ok: true })
  }

  // OpenAI (default provider — wire format is the implicit baseline)
  if (pathname === '/v1/chat/completions' && method === 'POST') {
    return handleOpenAiChatCompletions(req, testId, '/v1/chat/completions', 'openai')
  }
  if (pathname === '/v1/embeddings' && method === 'POST') {
    return handleOpenAiEmbeddings(req, testId, '/v1/embeddings', 'openai')
  }

  // Anthropic Messages API
  if (pathname === '/v1/messages' && method === 'POST') {
    return handleAnthropicMessages(req, testId)
  }

  // Google Gemini — URL shape: /v1beta/models/<model>:generateContent
  // (The colon in `:generateContent` is part of Google's URL grammar.)
  const geminiMatch = pathname.match(
    /^\/v1beta\/models\/([^:/]+):(generateContent|streamGenerateContent)$/
  )
  if (geminiMatch && method === 'POST') {
    return handleGeminiGenerateContent(req, testId, geminiMatch[1]!)
  }

  // Mistral (OpenAI-shape wire format, distinct base URL)
  if (pathname === '/mistral/v1/chat/completions' && method === 'POST') {
    return handleOpenAiChatCompletions(req, testId, '/mistral/v1/chat/completions', 'mistral')
  }
  if (pathname === '/mistral/v1/embeddings' && method === 'POST') {
    return handleOpenAiEmbeddings(req, testId, '/mistral/v1/embeddings', 'mistral')
  }

  // Ollama
  if (pathname === '/ollama/api/chat' && method === 'POST') {
    return handleOllamaChat(req, testId)
  }
  if (pathname === '/ollama/api/embeddings' && method === 'POST') {
    return handleOllamaEmbeddings(req, testId)
  }
  if (pathname === '/ollama/api/tags' && method === 'GET') {
    return ollamaTagsResponse()
  }

  // Generic OpenAI-compatible (e.g. vLLM, Groq, etc.)
  if (pathname === '/openai-compat/v1/chat/completions' && method === 'POST') {
    return handleOpenAiChatCompletions(
      req,
      testId,
      '/openai-compat/v1/chat/completions',
      'openai-compatible'
    )
  }
  if (pathname === '/openai-compat/v1/embeddings' && method === 'POST') {
    return handleOpenAiEmbeddings(req, testId, '/openai-compat/v1/embeddings', 'openai-compatible')
  }

  // Speech-to-text. The whisper.cpp route carries its testId in the PATH
  // (`/whisper/<testId>/inference`) because whisper.cpp takes no credential,
  // so there is no header a real engine would send that could carry it.
  if (pathname === '/v1/audio/transcriptions' && method === 'POST') {
    return handleSpeechTranscription(req, testId, '/v1/audio/transcriptions', 'openai')
  }
  if (pathname === '/openai-compat/v1/audio/transcriptions' && method === 'POST') {
    return handleSpeechTranscription(
      req,
      testId,
      '/openai-compat/v1/audio/transcriptions',
      'openai-compatible'
    )
  }
  if (pathname === '/mistral/v1/audio/transcriptions' && method === 'POST') {
    return handleSpeechTranscription(req, testId, '/mistral/v1/audio/transcriptions', 'mistral')
  }
  const whisperMatch = pathname.match(/^\/whisper\/([^/]+)\/inference$/)
  if (whisperMatch && method === 'POST') {
    return handleSpeechTranscription(req, whisperMatch[1]!, '/inference', 'whisper-cpp')
  }

  return jsonResponse({ error: 'Not found', path: pathname, method }, 404)
}

/**
 * Requested port. `0` asks the OS for an ephemeral port — the mode that keeps
 * concurrent runs sharing a machine from colliding on a fixed port. The ACTUAL bound
 * port is only known after `Bun.serve` returns, and is announced on stdout below for
 * the spawner to read back.
 */
const port = parseInt(process.env.AI_TEST_PORT ?? '4100', 10)

/**
 * Identifies this specific mock process. Echoed from `/health` so the spawner
 * can verify the server answering on the port is the child it just started
 * rather than a stray from a previous run.
 */
const INSTANCE_ID = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

// Crash-resilience: this mock is a long-lived subprocess shared by EVERY AI
// spec in a run. If it dies mid-run, every later `seedResponse` fails with
// ECONNREFUSED and the failure cascades across unrelated specs (an entire
// suite's worth of false negatives). A single malformed request body
// (`req.json()` on a non-JSON payload) or any unexpected throw inside the
// handler must NOT take the whole server down — so we never let an unhandled
// error or rejection terminate the process, and `Bun.serve`'s `error` hook
// turns a thrown handler into a 500 instead of a dropped connection.
process.on('uncaughtException', (err) => {
  console.error('[ai-mock-server] uncaughtException (kept alive):', err)
})
process.on('unhandledRejection', (reason) => {
  console.error('[ai-mock-server] unhandledRejection (kept alive):', reason)
})

// Bound to 127.0.0.1, the address every spec and the spawner dial. With no hostname Bun
// opens a dual-stack `[::]` socket, and a peer process holding the same port number on
// 127.0.0.1 then receives the IPv4 connections instead, so global setup's health probe
// could hang on a stalled peer.
const server = Bun.serve({
  port,
  hostname: '127.0.0.1',
  fetch: (req) => currentHeaders.run(headersRecord(req.headers), () => handler(req)),
  error(err) {
    console.error('[ai-mock-server] handler error (returned 500):', err)
    return new Response(JSON.stringify({ error: 'mock-server-internal-error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  },
})

// Machine-readable first, human-readable second. The spawner parses the
// `READY` line to learn the OS-assigned port when it requested port 0; it
// cannot infer that from the requested value.
console.log(`[ai-mock-server] READY port=${server.port} instance=${INSTANCE_ID}`)
console.log(`[ai-mock-server] listening on port ${server.port}`)
