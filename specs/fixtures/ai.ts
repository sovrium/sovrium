/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { awaitMockReady } from './mock-readiness'

/**
 * AI Test Helper for E2E Testing
 *
 * Provides utilities to interact with the mock AI server (OpenAI-compatible API).
 * Each test can seed deterministic responses, query call history, and reset state.
 *
 * The mock AI server runs as an in-process Bun server started in global-setup.ts,
 * implementing the OpenAI `/v1/chat/completions` and `/v1/embeddings` endpoints.
 *
 * @example
 * ```typescript
 * const ai = new AiTestHelper()
 *
 * // Seed a deterministic response for any prompt containing "hello"
 * await ai.seedResponse('hello', 'Hi! I am a test AI assistant.')
 *
 * // ... trigger AI completion in your app ...
 *
 * // Assert on what was sent to the AI
 * const requests = await ai.getRequests()
 * expect(requests).toHaveLength(1)
 * expect(requests[0].body.messages).toBeDefined()
 * ```
 */
export class AiTestHelper {
  private readonly baseUrl: string
  /** Unique test ID for isolation (matches request patterns per test) */
  readonly testId: string

  constructor(options?: { port?: number; testId?: string }) {
    const port = options?.port ?? parseInt(process.env.AI_TEST_PORT ?? '4100', 10)
    this.baseUrl = `http://127.0.0.1:${port}`
    this.testId = options?.testId ?? generateAiTestId()
  }

  /** Common headers for test control requests (includes testId for isolation) */
  private get testHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'X-Test-Id': this.testId,
    }
  }

  /**
   * `fetch` against the mock with a short connection-refused retry.
   *
   * The mock is a single shared subprocess managed by global-setup, which
   * transparently respawns it if it ever exits mid-run (see
   * `startGlobalAiServer`'s exit watchdog). A control request that lands in
   * that brief respawn window would otherwise fail with `ECONNREFUSED` and
   * sink an unrelated spec. We retry a handful of times so a transient
   * unreachable mock is absorbed rather than surfaced as a test failure.
   */
  private async fetchMock(path: string, init: RequestInit): Promise<Response> {
    // Budget ~15s (30 × 500ms) so a caller landing in a respawn window survives
    // a full crash → detect → respawn → health-poll cycle rather than failing an
    // unrelated spec. The fast path (first attempt succeeds) is unchanged — the
    // delay only applies between failed attempts.
    const maxAttempts = 30
    const delayMs = 500
    let lastError: unknown
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await fetch(`${this.baseUrl}${path}`, init)
      } catch (err) {
        // Connection-level failure (mock down / respawning) — retry. A
        // non-fetch error (e.g. bad init) would also land here, but the
        // bounded budget keeps that from hanging.
        lastError = err
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
    throw new Error(
      `AI mock unreachable at ${this.baseUrl}${path} after ${maxAttempts} attempts: ${String(lastError)}`
    )
  }

  /**
   * Seed a deterministic response for prompts matching the pattern.
   * When the mock AI receives a prompt containing this pattern, it returns the specified response.
   *
   * @param pattern - Text pattern to match in the last message content (case-insensitive)
   * @param response - The AI response text to return
   * @param options.once - Answer one request only, then step aside for the next
   *   matching seed: seed a model's turns in order to script an agent loop
   * @param options.delayMs - Answer each matching request only after this many
   *   ms. The request is recorded at once, so {@link waitForChatRequest} sees
   *   it while the caller still waits. Defaults to 0 (immediate).
   */
  async seedResponse(
    pattern: string,
    response: string,
    options: { readonly once?: boolean; readonly delayMs?: number } = {}
  ): Promise<void> {
    const res = await this.fetchMock('/test/responses', {
      method: 'POST',
      headers: this.testHeaders,
      body: JSON.stringify({
        pattern,
        response,
        ...(options.once === true && { once: true }),
        ...replyDelayField(options.delayMs),
      }),
    })
    if (!res.ok) throw new Error(`Failed to seed AI response: ${res.status}`)
  }

  /**
   * Seed a plain text reply whose completion message carries
   * `"tool_calls": null` literally — the shape Mistral answers on EVERY plain
   * reply, where OpenAI omits the key. Any OpenAI-shape route serves it; the
   * point is the value, not the provider.
   *
   * @param pattern - Text pattern to match in the message content (case-insensitive)
   * @param response - The AI response text to return
   */
  async seedResponseWithNullToolCalls(pattern: string, response: string): Promise<void> {
    const res = await this.fetchMock('/test/responses', {
      method: 'POST',
      headers: this.testHeaders,
      body: JSON.stringify({ pattern, response, nullToolCalls: true }),
    })
    if (!res.ok) throw new Error(`Failed to seed AI null-tool_calls response: ${res.status}`)
  }

  /**
   * Seed a streaming response (SSE chunks) for prompts matching the pattern.
   *
   * @param pattern - Text pattern to match in the last message content
   * @param chunks - Array of text chunks to stream back
   * @param options.delayMs - Wait this many ms BEFORE every chunk EXCEPT
   *   the first (the first is always immediate) AND before the trailing
   *   `[DONE]` sentinel. Defaults to 0 (immediate emission of every chunk).
   *   Used by time-sensitive streaming specs (STREAM-011 real-time
   *   forwarding, STREAM-012 time-to-first-chunk timeout) to construct
   *   latency profiles that distinguish a buffered impl from a forwarding
   *   one.
   * @param options.truncate - When `true`, the mock closes the SSE stream
   *   after the last content chunk WITHOUT emitting `data: [DONE]\n\n` —
   *   simulating an upstream provider that hung up mid-turn. The streaming
   *   route observes this as `sawDone === false` and skips persistence
   *   (APP-AI-CHAT-STREAM-010). Defaults to `false`.
   * @param options.firstChunkDelayMs - Wait this many ms before the FIRST
   *   chunk — the gap `delayMs` never covers. Lets a time-to-first-chunk
   *   TIMEOUT spec (APP-AI-CHAT-STREAM-006) make the provider deterministically
   *   slower than `AI_CHAT_STREAM_TIMEOUT` instead of racing a sub-millisecond
   *   deadline against a localhost round-trip. Defaults to 0.
   * @param options.usage - Token counts the stream reports in a closing usage
   *   chunk, as OpenAI does for `stream_options.include_usage`. Omitted, the
   *   stream reports no usage (the default every other spec relies on).
   */
  async seedStreamResponse(
    pattern: string,
    chunks: readonly string[],
    options: {
      readonly delayMs?: number
      readonly truncate?: boolean
      readonly firstChunkDelayMs?: number
      readonly usage?: AiStreamUsage
    } = {}
  ): Promise<void> {
    const res = await this.fetchMock('/test/responses', {
      method: 'POST',
      headers: this.testHeaders,
      body: JSON.stringify({
        pattern,
        response: chunks.join(''),
        streaming: true,
        chunks,
        ...(options.delayMs !== undefined ? { delayMs: options.delayMs } : {}),
        ...(options.truncate === true ? { truncate: true } : {}),
        ...(options.firstChunkDelayMs !== undefined
          ? { firstChunkDelayMs: options.firstChunkDelayMs }
          : {}),
        ...(options.usage !== undefined ? { usage: options.usage } : {}),
      }),
    })
    if (!res.ok) throw new Error(`Failed to seed AI stream response: ${res.status}`)
  }

  /**
   * Seed an embedding response for inputs matching the pattern.
   *
   * @param pattern - Text pattern to match in the embedding input
   * @param vector - The embedding vector to return
   */
  async seedEmbedding(pattern: string, vector: readonly number[]): Promise<void> {
    const res = await this.fetchMock('/test/embeddings', {
      method: 'POST',
      headers: this.testHeaders,
      body: JSON.stringify({ pattern, vector }),
    })
    if (!res.ok) throw new Error(`Failed to seed embedding: ${res.status}`)
  }

  /**
   * Seed the transcript every speech-to-text request of this test receives.
   *
   * Audio carries no text a pattern could match, so — unlike
   * {@link seedResponse} — there is ONE transcript per test and the most recent
   * seed wins. Unseeded requests receive a default French meeting note.
   *
   * @param text - The transcript to return
   * @param options.language - Language to report (defaults to the request's
   *   `language` field, else `fr`)
   * @param options.durationSeconds - Duration to report (defaults to the WAV
   *   header's duration when the upload is a WAV)
   * @param options.segments - Segments for `response_format=verbose_json`
   * @param options.delayMs - Answer only after this many ms (speech timeouts)
   */
  async seedTranscription(
    text: string,
    options: {
      readonly language?: string
      readonly durationSeconds?: number
      readonly segments?: readonly {
        readonly start: number
        readonly end: number
        readonly text: string
      }[]
      readonly delayMs?: number
    } = {}
  ): Promise<void> {
    const res = await this.fetchMock('/test/transcriptions', {
      method: 'POST',
      headers: this.testHeaders,
      body: JSON.stringify({ text, ...options }),
    })
    if (!res.ok) throw new Error(`Failed to seed transcription: ${res.status}`)
  }

  /**
   * Seed an HTTP error for every speech-to-text request of this test.
   *
   * @param statusCode - HTTP status to answer with (e.g. 429, 500, 503)
   * @param body - Optional error body text
   */
  async seedTranscriptionError(statusCode: number, body?: string): Promise<void> {
    const res = await this.fetchMock('/test/transcriptions', {
      method: 'POST',
      headers: this.testHeaders,
      body: JSON.stringify({ text: '', error: true, statusCode, body: body ?? '' }),
    })
    if (!res.ok) throw new Error(`Failed to seed transcription error: ${res.status}`)
  }

  /**
   * Seed an error response for prompts matching the pattern.
   * When the mock AI receives a prompt containing this pattern, it returns an HTTP error.
   *
   * @param pattern - Text pattern to match in the last message content (case-insensitive)
   * @param statusCode - HTTP status code to return (e.g., 500, 503, 429)
   * @param body - Optional error body text
   * @param options.delayMs - Answer each matching request with the error only
   *   after this many ms, so the caller's request stays in flight (and holds
   *   whatever permit or slot the app took for it) for that long. The request
   *   is recorded at once. Defaults to 0 (immediate).
   */
  async seedErrorResponse(
    pattern: string,
    statusCode: number,
    body?: string,
    options: { readonly delayMs?: number } = {}
  ): Promise<void> {
    const res = await this.fetchMock('/test/responses', {
      method: 'POST',
      headers: this.testHeaders,
      body: JSON.stringify({
        pattern,
        error: true,
        statusCode,
        response: body ?? '',
        ...replyDelayField(options.delayMs),
      }),
    })
    if (!res.ok) throw new Error(`Failed to seed AI error response: ${res.status}`)
  }

  /**
   * Seed a tool call response for prompts matching the pattern.
   * When the mock AI receives a prompt containing this pattern, it returns a tool_call
   * response instead of a text response, simulating the AI requesting tool execution.
   *
   * @param pattern - Text pattern to match in the last message content (case-insensitive)
   * @param toolCalls - Array of tool calls the AI wants to make
   * @param options.once - Answer one request only (see {@link seedResponse})
   * @param options.usage - Token counts a STREAMED tool call reports in a
   *   closing usage chunk (see {@link seedStreamResponse}). Omitted: none.
   */
  async seedToolCallResponse(
    pattern: string,
    toolCalls: readonly { readonly name: string; readonly arguments: Record<string, unknown> }[],
    options: { readonly once?: boolean; readonly usage?: AiStreamUsage } = {}
  ): Promise<void> {
    const res = await this.fetchMock('/test/responses', {
      method: 'POST',
      headers: this.testHeaders,
      body: JSON.stringify({
        pattern,
        toolCalls,
        ...(options.once === true && { once: true }),
        ...(options.usage !== undefined && { usage: options.usage }),
      }),
    })
    if (!res.ok) throw new Error(`Failed to seed AI tool call response: ${res.status}`)
  }

  /**
   * Get all requests that were sent to the AI server.
   *
   * @returns Array of recorded requests with timestamps, endpoints, and request bodies
   */
  async getRequests(): Promise<readonly AiTestRequest[]> {
    const res = await this.fetchMock('/test/requests', {
      headers: { 'X-Test-Id': this.testId },
    })
    if (!res.ok) throw new Error(`Failed to get AI requests: ${res.status}`)
    const data = (await res.json()) as { requests: AiTestRequest[] }
    return data.requests
  }

  /**
   * Get the most recent request sent to the AI server.
   */
  async getLastRequest(): Promise<AiTestRequest | undefined> {
    const requests = await this.getRequests()
    return requests[requests.length - 1]
  }

  /**
   * Get only chat completion requests (filter out embedding requests) across
   * ALL provider wire formats.
   */
  async getChatRequests(): Promise<readonly AiTestRequest[]> {
    const requests = await this.getRequests()
    return requests.filter((r) => CHAT_ENDPOINTS.some((p) => r.endpoint.includes(p)))
  }

  /**
   * Poll until at least `minCount` chat-completion requests have been recorded,
   * or the timeout elapses. Returns the recorded requests once the threshold
   * is met.
   *
   * Background: AI compute fields are evaluated via an async pipeline
   * (`pg_notify('sovrium_ai_compute')` → `AiComputeListener.handlePayload()` →
   * `AiService.chat()` → mock-server fetch). When a test reads
   * `getChatRequests()` immediately after the INSERT that triggers the
   * compute, the request may not have arrived at the mock server yet. Use
   * this helper to bridge that gap deterministically without sleeping.
   *
   * @param options.minCount   Minimum number of chat requests to wait for.
   *   Every recorded request counts, so a caller's RETRY of one request counts
   *   again.
   * @param options.minDistinct Minimum number of DISTINCT chat requests to wait
   *   for, two requests being the same when their message lists are equal
   *   ({@link countDistinctChatRequests}). Use it when several callers must
   *   each have called: retries of one caller never satisfy it. Defaults to 0;
   *   when both are given, both must hold.
   * @param options.timeoutMs  Maximum time to wait (ms). Defaults to 3000.
   * @param options.intervalMs Polling interval (ms). Defaults to 50.
   * @throws If the threshold is not met within the timeout.
   */
  async waitForChatRequest(
    options: {
      minCount?: number
      minDistinct?: number
      timeoutMs?: number
      intervalMs?: number
    } = {}
  ): Promise<readonly AiTestRequest[]> {
    const minCount = options.minCount ?? 1
    const minDistinct = options.minDistinct ?? 0
    const timeoutMs = options.timeoutMs ?? 3000
    const intervalMs = options.intervalMs ?? 50
    const deadline = Date.now() + timeoutMs
    const met = (requests: readonly AiTestRequest[]): boolean =>
      requests.length >= minCount && countDistinctChatRequests(requests) >= minDistinct

    // First attempt - avoid an unnecessary wait when the request has already arrived
    const initial = await this.getChatRequests()
    if (met(initial)) return initial

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
      const requests = await this.getChatRequests()
      if (met(requests)) return requests
    }

    const final = await this.getChatRequests()
    if (met(final)) return final
    throw new Error(
      `waitForChatRequest: expected at least ${minCount} chat request(s)` +
        (minDistinct > 0 ? ` and ${minDistinct} distinct` : '') +
        ` within ${timeoutMs}ms, got ${final.length} (${countDistinctChatRequests(final)} distinct)`
    )
  }

  /**
   * Get only speech-to-text requests — the OpenAI-shape
   * `…/audio/transcriptions` routes and whisper.cpp's `/inference`. Their
   * `body` holds the multipart TEXT fields verbatim (`model`, `language`,
   * `prompt`, `response_format`, …) plus `file: { name, type, size }` for the
   * audio part.
   */
  async getTranscriptionRequests(): Promise<readonly AiTestRequest[]> {
    const requests = await this.getRequests()
    return requests.filter((r) => TRANSCRIPTION_ENDPOINTS.some((p) => r.endpoint.endsWith(p)))
  }

  /**
   * Get only embedding requests across ALL provider wire formats.
   */
  async getEmbeddingRequests(): Promise<readonly AiTestRequest[]> {
    const requests = await this.getRequests()
    return requests.filter((r) => r.endpoint.includes('embeddings'))
  }

  /**
   * Get requests scoped to a specific provider — useful when verifying
   * Sovrium's AI service routes to the expected provider per `AI_PROVIDER`.
   */
  async getRequestsByProvider(
    provider: 'openai' | 'anthropic' | 'gemini' | 'mistral' | 'ollama' | 'openai-compatible'
  ): Promise<readonly AiTestRequest[]> {
    const requests = await this.getRequests()
    return requests.filter((r) => r.provider === provider)
  }

  /**
   * Clear all recorded requests (reset between tests).
   */
  async clearRequests(): Promise<void> {
    const res = await this.fetchMock('/test/requests', {
      method: 'DELETE',
      headers: { 'X-Test-Id': this.testId },
    })
    if (!res.ok) throw new Error(`Failed to clear AI requests: ${res.status}`)
  }

  /**
   * Clear all seeded responses and embeddings (reset between tests).
   */
  async clearResponses(): Promise<void> {
    const res = await this.fetchMock('/test/responses', {
      method: 'DELETE',
      headers: { 'X-Test-Id': this.testId },
    })
    if (!res.ok) throw new Error(`Failed to clear AI responses: ${res.status}`)
  }

  /**
   * Reset all state (requests + responses). Call at start of each test.
   */
  async reset(): Promise<void> {
    await Promise.all([this.clearRequests(), this.clearResponses()])
  }

  /**
   * Get environment variables to configure Sovrium to use this mock AI server.
   *
   * AI_API_KEY is set to the testId so the mock server can extract it from
   * the Authorization header (Bearer {testId}) to scope state per test.
   *
   * Per-provider envelope: pass `provider` to target a specific provider's
   * native wire format. The mock server exposes provider-specific endpoints
   * (e.g. `/v1/messages` for Anthropic, `/v1beta/...` for Gemini). The testId
   * is encoded via each provider's native auth header so request-state
   * isolation works uniformly.
   *
   * @param options.provider - AI provider routing target. Defaults to 'openai'.
   * @param options.model    - Model string override. Defaults to a
   *                           provider-appropriate mock model.
   */
  getEnv(
    options: {
      provider?: 'openai' | 'anthropic' | 'gemini' | 'mistral' | 'ollama' | 'openai-compatible'
      model?: string
    } = {}
  ): Record<string, string> {
    const provider = options.provider ?? 'openai'
    const model = options.model ?? DEFAULT_MODELS[provider]

    switch (provider) {
      case 'openai':
        return {
          AI_PROVIDER: 'openai',
          AI_BASE_URL: `${this.baseUrl}/v1`,
          AI_API_KEY: this.testId,
          AI_MODEL: model,
        }
      case 'anthropic':
        return {
          AI_PROVIDER: 'anthropic',
          AI_BASE_URL: this.baseUrl,
          ANTHROPIC_API_KEY: this.testId,
          AI_MODEL: model,
        }
      case 'gemini':
        return {
          AI_PROVIDER: 'gemini',
          AI_BASE_URL: this.baseUrl,
          GOOGLE_API_KEY: this.testId,
          AI_MODEL: model,
        }
      case 'mistral':
        return {
          AI_PROVIDER: 'mistral',
          AI_BASE_URL: `${this.baseUrl}/mistral/v1`,
          MISTRAL_API_KEY: this.testId,
          AI_MODEL: model,
        }
      case 'ollama':
        return {
          AI_PROVIDER: 'ollama',
          AI_BASE_URL: `${this.baseUrl}/ollama`,
          AI_MODEL: model,
        }
      case 'openai-compatible':
        return {
          AI_PROVIDER: 'openai-compatible',
          AI_BASE_URL: `${this.baseUrl}/openai-compat/v1`,
          AI_API_KEY: this.testId,
          AI_MODEL: model,
        }
    }
  }

  /**
   * Environment variables that point Sovrium's speech-to-text client at the mock.
   *
   * Kept apart from {@link getEnv} because speech is its own endpoint
   * (`STT_*`), not a mode of the language-model provider — the two are
   * configured, and fail, independently. Merge it into `env` alongside the
   * default AI env the fixture already injects.
   *
   * @param options.provider - `openai-compatible` (default: Speaches, LocalAI…),
   *   `openai` (cloud), or `whisper-cpp` (whisper.cpp's `/inference` route)
   * @param options.model - `STT_MODEL`, the default tier (default `whisper-large-v3`)
   * @param options.fastModel - `STT_MODEL_FAST`; omitted when undefined
   * @param options.accurateModel - `STT_MODEL_ACCURATE`; omitted when undefined
   * @param options.timeoutMs - `STT_TIMEOUT_MS`; omitted when undefined
   */
  getSpeechEnv(
    options: {
      readonly provider?: 'openai-compatible' | 'openai' | 'whisper-cpp'
      readonly model?: string
      readonly fastModel?: string
      readonly accurateModel?: string
      readonly timeoutMs?: number
    } = {}
  ): Record<string, string> {
    const provider = options.provider ?? 'openai-compatible'
    const endpoint: Record<string, string> =
      provider === 'whisper-cpp'
        ? // whisper.cpp takes no credential, so the testId travels in the path.
          { STT_BASE_URL: `${this.baseUrl}/whisper/${this.testId}` }
        : provider === 'openai'
          ? { STT_BASE_URL: `${this.baseUrl}/v1`, STT_API_KEY: this.testId }
          : { STT_BASE_URL: `${this.baseUrl}/openai-compat/v1`, STT_API_KEY: this.testId }
    return {
      STT_PROVIDER: provider,
      ...endpoint,
      STT_MODEL: options.model ?? 'whisper-large-v3',
      ...(options.fastModel !== undefined && { STT_MODEL_FAST: options.fastModel }),
      ...(options.accurateModel !== undefined && { STT_MODEL_ACCURATE: options.accurateModel }),
      ...(options.timeoutMs !== undefined && { STT_TIMEOUT_MS: String(options.timeoutMs) }),
    }
  }
}

const TRANSCRIPTION_ENDPOINTS = ['/audio/transcriptions', '/inference']

const DEFAULT_MODELS: Record<
  'openai' | 'anthropic' | 'gemini' | 'mistral' | 'ollama' | 'openai-compatible',
  string
> = {
  openai: 'mock-model',
  anthropic: 'claude-mock',
  gemini: 'gemini-mock',
  mistral: 'mistral-mock',
  ollama: 'llama3-mock',
  'openai-compatible': 'mock-model',
}

// ============================================================================
// Types
// ============================================================================

/** Token counts a seeded stream reports, OpenAI's `prompt_tokens` and `completion_tokens`. */
interface AiStreamUsage {
  readonly promptTokens: number
  readonly completionTokens: number
}

export interface AiTestRequest {
  readonly timestamp: string
  readonly endpoint: string
  /** Provider tag recorded server-side per wire format (set by mock server). */
  readonly provider:
    'openai' | 'anthropic' | 'gemini' | 'mistral' | 'ollama' | 'openai-compatible' | 'whisper-cpp'
  /** Convenience accessor: body.model */
  readonly model?: string
  /** Extracted from body.messages (or body.system for Anthropic, body.systemInstruction for Gemini) */
  readonly systemPrompt?: string
  /** Extracted from body.messages: last user message content (normalized across providers) */
  readonly userMessage?: string
  /** Convenience accessor: body.temperature (or generationConfig.temperature for Gemini, options.temperature for Ollama) */
  readonly temperature?: number
  /** Normalized message list — Gemini `contents` and Anthropic content-block arrays are flattened to { role, content } */
  readonly messages?: readonly { readonly role: string; readonly content: string }[]
  /** Convenience accessor: body.tools */
  readonly tools?: readonly unknown[]
  readonly body: {
    readonly model?: string
    readonly messages?: readonly { readonly role: string; readonly content: string }[]
    readonly input?: string | readonly string[]
    readonly stream?: boolean
    readonly temperature?: number
    readonly tools?: readonly unknown[]
    readonly [key: string]: unknown
  }
  /**
   * Every header the provider received, names lower-cased. Assert on it to
   * prove what crosses the wire, e.g. `expect(traceHeaders(request)).toEqual({})`.
   */
  readonly headers: Readonly<Record<string, string>>
}

/**
 * Header names that carry a distributed trace or its baggage: W3C Trace
 * Context and Baggage, B3 (single and multi), Jaeger, Datadog, AWS X-Ray,
 * Google Cloud and Sentry.
 */
export const TRACE_HEADER_NAMES: readonly string[] = [
  'traceparent',
  'tracestate',
  'baggage',
  'b3',
  'x-b3-traceid',
  'x-b3-spanid',
  'x-b3-parentspanid',
  'x-b3-sampled',
  'x-b3-flags',
  'uber-trace-id',
  'x-datadog-trace-id',
  'x-datadog-parent-id',
  'x-amzn-trace-id',
  'x-cloud-trace-context',
  'sentry-trace',
]

/** The trace headers a recorded request carried (an empty object when none did). */
export function traceHeaders(request: AiTestRequest): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(request.headers).filter(
      ([name]) =>
        TRACE_HEADER_NAMES.includes(name.toLowerCase()) || name.toLowerCase().startsWith('uberctx-')
    )
  )
}

const CHAT_ENDPOINTS = [
  '/v1/chat/completions',
  '/v1/messages',
  ':generateContent',
  '/ollama/api/chat',
]

// ============================================================================
// Helpers
// ============================================================================

/**
 * The number of DISTINCT requests in a list: two requests are the same when
 * their normalised message lists are equal (the raw body stands in when a
 * request carries none). A caller retrying one request sends the same
 * messages, so its retries count once.
 */
export function countDistinctChatRequests(requests: readonly AiTestRequest[]): number {
  return new Set(requests.map((r) => JSON.stringify(r.messages ?? r.body))).size
}

/** The wire field carrying a seed's reply delay; nothing when it is 0 or unset. */
function replyDelayField(delayMs: number | undefined): { readonly replyDelayMs?: number } {
  return delayMs !== undefined && delayMs > 0 ? { replyDelayMs: delayMs } : {}
}

export function generateAiTestId(): string {
  const timestamp = Date.now().toString(36)
  const random = Math.random().toString(36).substring(2, 8)
  return `ai${timestamp}${random}`
}

// ============================================================================
// Global AI server lifecycle (called from global-setup.ts)
// ============================================================================

let aiServerProcess: { stop: () => void } | null = null
/** Port the live mock actually bound (differs from the request when it was `0`). */
let aiServerBoundPort: number | null = null
/** Set true by {@link stopGlobalAiServer} so an intentional teardown is NOT respawned. */
let aiServerStopping = false
/**
 * Single in-flight respawn promise. Racing `exit` events (or an exit event
 * overlapping with a still-pending respawn) must NOT spawn concurrent server
 * instances on the same port. While a respawn is running, every additional
 * trigger chains onto this promise instead of starting its own.
 */
let aiServerRespawn: Promise<void> | null = null

/**
 * Rolling restart-rate limiter (defense in depth). A genuinely-flapping mock —
 * or, worse, a child that can NEVER bind because another process owns the port
 * (a leftover mock from an interrupted run, a parallel checkout) — would
 * otherwise respawn in a tight loop, flooding the log hundreds of times/sec.
 * We cap restarts to {@link MAX_RESTARTS_IN_WINDOW} within
 * {@link RESTART_WINDOW_MS}; once the cap is hit we stop respawning and log once.
 */
const restartTimestamps: number[] = []
const MAX_RESTARTS_IN_WINDOW = 5
const RESTART_WINDOW_MS = 10_000
/** Set true once the rate limiter or a port-conflict trips — suppresses further respawns AND further log spam. */
let aiServerGaveUp = false

/**
 * Detect a "port already in use" bind failure in the child's stderr.
 * `Bun.serve` on a busy port THROWS at module top-level; Bun prints the error
 * to stderr but the process still exits with `code=0, signal=null` (verified),
 * which is indistinguishable from a graceful exit by exit code alone. When the
 * port is owned by ANOTHER process, respawning is futile — every retry hits the
 * same busy port and exits 0 again — so we must NOT loop on it.
 */
function isPortInUseFailure(stderr: string): boolean {
  return /port \d+ (is )?in use|EADDRINUSE|Failed to start server/i.test(stderr)
}

/**
 * Spawn the mock AI server subprocess and wire an exit watchdog.
 *
 * Lifecycle robustness: the mock is a SINGLE long-lived subprocess shared by every AI
 * spec in a run, started once in global-setup. If it ever exits unexpectedly mid-run
 * (OOM-kill under CI memory pressure, a stray signal, an unguarded crash), every later
 * `seedResponse` fails with ECONNREFUSED and the failure cascades across unrelated
 * specs. The watchdog detects an unexpected exit, logs it, and transparently respawns
 * the server on the same port so the port stays reachable for the rest of the run. An
 * exit during an intentional {@link stopGlobalAiServer} is ignored (no respawn).
 */
async function spawnAiServer(requestedPort: number): Promise<number> {
  const { spawn } = await import('node:child_process')
  const cwd = process.cwd()

  const child = spawn('bun', ['run', `${cwd}/specs/containers/ai-server/server.ts`], {
    env: { ...process.env, AI_TEST_PORT: requestedPort.toString() },
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd,
  })

  // Read the child's `READY port=<n> instance=<id>` announcement. With
  // `requestedPort === 0` this is the ONLY way to learn the OS-assigned port,
  // and the instance id is what lets the health poll reject a foreign stray.
  let readyResolve: ((value: { port: number; instanceId: string } | undefined) => void) | undefined
  const ready = new Promise<{ port: number; instanceId: string } | undefined>((resolve) => {
    readyResolve = resolve
  })
  let stdoutTail = ''
  child.stdout?.on('data', (chunk: Buffer) => {
    stdoutTail = (stdoutTail + chunk.toString()).slice(-2048)
    const match = stdoutTail.match(/READY port=(\d+) instance=(\S+)/)
    if (match) readyResolve?.({ port: parseInt(match[1]!, 10), instanceId: match[2]! })
  })

  // Capture a bounded tail of stderr so the exit watchdog can tell a real crash
  // (respawn) from a port-bind failure (do NOT loop — another process owns it).
  let stderrTail = ''
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-2048)
  })

  // The port this child actually bound. Until READY arrives we only know what
  // we asked for — which is `0` on CI and therefore useless for respawn.
  let boundPort = requestedPort

  child.on('exit', (code, signal) => {
    // A child that dies before announcing READY must not leave the spawn
    // hanging until the health-poll budget expires with a misleading error.
    readyResolve?.(undefined)
    // Only an intentional teardown (stopping flag set BEFORE kill) is a non-event.
    if (aiServerStopping) return
    // Already gave up (rate-limited or port-owned): stay silent — this guard is
    // what stops the hundreds-of-lines-per-second flood.
    if (aiServerGaveUp) return

    // A child that exited because the port was already bound CANNOT be fixed by
    // respawning — every retry hits the same busy port and exits 0 again (a tight
    // respawn loop: a leftover mock from an interrupted run still holding 4100, or a
    // parallel checkout colliding on the shared port). Log ONCE and stop; the surviving
    // instance keeps serving.
    if (isPortInUseFailure(stderrTail)) {
      aiServerGaveUp = true
      console.error(
        `[ai-mock-server] subprocess could not bind port ${boundPort} (already in use) — ` +
          `another mock instance owns it; NOT respawning. ` +
          `Kill the stray process if this run needs its own mock: ` +
          `lsof -nP -iTCP:${boundPort} -sTCP:LISTEN`
      )
      return
    }

    // A clean code-0 exit mid-run is still an unexpected death, so it must respawn too.
    // Serialized respawn (see {@link respawnAiServer}); fire-and-forget here so the
    // watchdog never throws. The next health-gated fixture call survives the gap thanks
    // to the `fetchMock` retry budget.
    console.error(
      `[ai-mock-server] subprocess exited unexpectedly (code=${code}, signal=${signal}) — respawning`
    )
    // Respawn on the port we ACTUALLY bound, never the requested one: an
    // ephemeral `0` would land the replacement on a different port than the
    // workers were told to use, leaving every AI spec pointed at nothing.
    void respawnAiServer(boundPort)
  })

  aiServerProcess = {
    stop: () => {
      try {
        child.kill()
      } catch {
        // Ignore kill errors
      }
    },
  }

  // A failed spawn must NOT leave `aiServerProcess` pointing at the dead child:
  // `startGlobalAiServer` early-returns when that ref is set, so a retry would report
  // success for a server we never started. It also KILLS the child: a retry spawns a
  // fresh one, and a child left running from a failed attempt is a second mock nobody
  // stops.
  const failSpawn = (message: string): never => {
    aiServerProcess = null
    try {
      child.kill()
    } catch {
      // Already gone
    }
    throw new Error(message)
  }

  // One wall-clock deadline over the READY line and the health probe, each probe
  // aborted after a second (`awaitMockReady`): an unanswered connection cannot hold
  // global setup for the rest of the window.
  const announcement = await awaitMockReady({
    name: 'the AI mock',
    announced: ready,
    requestedPort,
    isOurs: (body, announced) =>
      (body as { instanceId?: unknown }).instanceId === announced.instanceId,
    kill: () => {
      aiServerProcess = null
      child.kill()
    },
  }).catch((err: unknown) =>
    failSpawn(
      `${err instanceof Error ? err.message : String(err)} ` +
        `(requested port ${requestedPort}). stderr tail: ${stderrTail.trim() || '(empty)'}`
    )
  )
  boundPort = announcement.port
  return announcement.port
}

/**
 * Respawn the mock AI server, serialized and retried.
 *
 * - **Serialized**: a single module-level in-flight promise ({@link aiServerRespawn})
 *   ensures racing `exit` events — or an exit that fires while a previous
 *   respawn is still health-polling — never spawn concurrent instances bound to
 *   the same port. Concurrent triggers await the existing respawn instead.
 * - **Health-awaited**: {@link spawnAiServer} only resolves after `/health`
 *   answers, so the respawn is "done" only once the mock is actually reachable.
 * - **Retried**: spawning can itself fail (port still releasing, transient crash);
 *   retry up to 3 times with short backoff, logging each failure. After the final
 *   failure we log and give up — the fixture's retry budget will surface a clear
 *   "unreachable" error rather than hanging.
 */
function respawnAiServer(port: number): Promise<void> {
  if (aiServerRespawn) return aiServerRespawn

  // Defense in depth: even past the port-conflict guard, a server that exits
  // repeatedly in quick succession (for any reason) must not respawn forever.
  // Trip the rate limiter if we've already restarted too many times recently.
  const now = Date.now()
  while (restartTimestamps.length > 0 && now - restartTimestamps[0]! > RESTART_WINDOW_MS) {
    restartTimestamps.shift()
  }
  restartTimestamps.push(now)
  if (restartTimestamps.length > MAX_RESTARTS_IN_WINDOW) {
    aiServerGaveUp = true
    console.error(
      `[ai-mock-server] respawned ${MAX_RESTARTS_IN_WINDOW}+ times in ${RESTART_WINDOW_MS / 1000}s ` +
        `— giving up to avoid a tight respawn loop; mock may be unreachable`
    )
    return Promise.resolve()
  }

  aiServerRespawn = (async () => {
    const maxAttempts = 3
    const backoffMs = 300
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (aiServerStopping) return
      try {
        await spawnAiServer(port)
        return
      } catch (err) {
        console.error(`[ai-mock-server] respawn attempt ${attempt}/${maxAttempts} failed:`, err)
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, backoffMs))
        }
      }
    }
    console.error('[ai-mock-server] respawn exhausted all attempts — mock may be unreachable')
  })().finally(() => {
    aiServerRespawn = null
  })

  return aiServerRespawn
}

/**
 * Start the global AI test server as a Bun subprocess.
 * Uses child_process.spawn because global-setup runs in Playwright's Node.js context.
 *
 * The default port honours `AI_TEST_PORT` (falling back to 4100) so the
 * global-setup spawn and the per-worker `AiTestHelper` fixture resolve the SAME
 * port — required for parallel-worktree port isolation, where each checkout
 * pins a distinct `AI_TEST_PORT` to avoid colliding on the shared 4100 mock.
 * (The sibling webhook / mock servers already read their own `*_PORT` env vars.)
 *
 * Pass `0` to let the OS assign an ephemeral port — what CI does, so concurrent
 * jobs on a shared runner cannot collide. **Returns the port actually bound**,
 * which the caller must publish back to `AI_TEST_PORT` so forked workers
 * resolve it (`AiTestHelper` reads that var).
 */
export async function startGlobalAiServer(
  port: number = parseInt(process.env.AI_TEST_PORT ?? '4100', 10)
): Promise<number> {
  if (aiServerProcess) return aiServerBoundPort ?? port
  aiServerStopping = false
  // Fresh run: clear any give-up / rate-limiter state from a prior lifecycle so
  // the watchdog is armed again for this process's mock.
  aiServerGaveUp = false
  restartTimestamps.length = 0
  aiServerBoundPort = await spawnAiServer(port)
  return aiServerBoundPort
}

/**
 * Stop the global AI test server.
 */
export async function stopGlobalAiServer(): Promise<void> {
  // Flag the intentional teardown and detach the ref BEFORE killing the child,
  // so the exit handler's guard fires even if the exit event races ahead.
  aiServerStopping = true
  const proc = aiServerProcess
  aiServerProcess = null
  aiServerBoundPort = null
  proc?.stop()
}
