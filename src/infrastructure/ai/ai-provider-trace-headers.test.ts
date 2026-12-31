/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * No request to an AI provider carries the instance's trace context: the trace
 * ids are the instance's own correlation data, and a provider is an outside
 * party. Each call is made inside a span, where Effect's HTTP client would
 * otherwise write `traceparent` and `b3`; a local endpoint records the headers
 * every request arrives with.
 *
 * Covered: a chat through the Ollama adapter (native `/api/chat`), a chat
 * through the OpenAI-compatible adapter (`/chat/completions`), an embedding
 * through each (`/api/embeddings`, `/embeddings`) and a speech-to-text request
 * (`postTranscription`). The bounded client with its default is the control.
 */

import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { HttpClient } from 'effect/http'
import { AiService } from '@/application/ports/services/ai-service'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { boundedHttpClientLayer } from '@/infrastructure/egress/bounded-http-client'
import { AiServiceLive } from './ai-service-live'
import { postTranscription } from './speech/speech-request'

/** The headers each request arrived with, by path. */
const arrived: Array<{ readonly path: string; readonly headers: Headers }> = []

const OPENAI_REPLY = {
  id: 'chatcmpl-1',
  object: 'chat.completion',
  created: 1,
  model: 'linen-model',
  choices: [
    {
      index: 0,
      message: { role: 'assistant', content: 'Chemise en lin' },
      finish_reason: 'stop',
    },
  ],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
}

const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: (request) => {
    const path = new URL(request.url).pathname
    arrived.push({ path, headers: request.headers })
    if (path === '/api/chat')
      return Response.json({
        model: 'linen-model',
        message: { role: 'assistant', content: 'Chemise en lin' },
        done: true,
        done_reason: 'stop',
      })
    if (path.endsWith('/chat/completions')) return Response.json(OPENAI_REPLY)
    if (path === '/api/embeddings') return Response.json({ embedding: [0.1, 0.2] })
    if (path.endsWith('/embeddings'))
      return Response.json({ data: [{ embedding: [0.1, 0.2] }], model: 'linen-embed' })
    if (path.endsWith('/audio/transcriptions')) return Response.json({ text: 'Linen shirt' })
    return Response.json({ models: [] })
  },
})

const base = `http://127.0.0.1:${String(server.port)}`

/** A credential assembled at run time, shaped like no real provider's. */
const credential = ['local', 'test', 'credential'].join('-')

afterAll(() => {
  void server.stop(true)
})

beforeEach(() => {
  arrived.length = 0
})

/** The trace context headers among `headers`. */
const traceHeaders = (headers: Headers): readonly string[] =>
  [...headers.keys()].filter(
    (name) =>
      name === 'traceparent' || name === 'tracestate' || name === 'b3' || name.startsWith('x-b3-')
  )

/** The trace context headers of every request that reached `path`. */
const traceHeadersAt = (path: string): readonly string[] =>
  arrived.filter((request) => request.path.endsWith(path)).flatMap((r) => traceHeaders(r.headers))

/** Run `use` against the live AI service under `env`, inside a span of the instance. */
const withAi = <A, E>(
  env: Readonly<Record<string, string>>,
  use: (ai: typeof AiService.Service) => Effect.Effect<A, E>
): Promise<A> =>
  Effect.runPromise(
    Effect.flatMap(AiService, use).pipe(
      Effect.withSpan('instance.request'),
      Effect.provide(AiServiceLive),
      Effect.provideService(ProcessEnv, env)
    )
  )

const ask = { messages: [{ role: 'user' as const, content: 'Linen shirt' }] }

describe('a request to an AI provider carries no trace context', () => {
  test('control: the bounded client, left at its default, writes the trace headers in a span', async () => {
    await Effect.runPromise(
      Effect.flatMap(Effect.service(HttpClient.HttpClient), (client) =>
        client.get(`${base}/control`)
      ).pipe(Effect.withSpan('instance.request'), Effect.provide(boundedHttpClientLayer()))
    )
    expect(traceHeadersAt('/control')).toEqual(expect.arrayContaining(['traceparent', 'b3']))
  })

  test('a chat and an embedding through the Ollama adapter', async () => {
    const env = { AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: base, AI_API_KEY: credential }
    await withAi(env, (ai) => ai.chat(ask))
    await withAi(env, (ai) => ai.embed({ text: 'Linen shirt' }))
    expect(arrived.some((request) => request.path === '/api/chat')).toBe(true)
    expect(traceHeadersAt('/api/chat')).toEqual([])
    expect(traceHeadersAt('/api/embeddings')).toEqual([])
  })

  test('a chat and an embedding through the OpenAI-compatible adapter', async () => {
    const env = {
      AI_PROVIDER: 'openai-compatible',
      AI_BASE_URL: `${base}/v1`,
      AI_API_KEY: credential,
      AI_MODEL: 'linen-model',
      ECO_AI_PROVIDER_PRECEDENCE: 'cloud-only',
    }
    await withAi(env, (ai) => ai.chat(ask))
    await withAi(env, (ai) => ai.embed({ text: 'Linen shirt' }))
    expect(arrived.some((request) => request.path.endsWith('/chat/completions'))).toBe(true)
    expect(traceHeadersAt('/chat/completions')).toEqual([])
    expect(traceHeadersAt('/v1/embeddings')).toEqual([])
  })

  test('a speech-to-text request', async () => {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' }), 'a.webm')
    await Effect.runPromise(
      postTranscription({
        url: `${base}/v1/audio/transcriptions`,
        form,
        apiKey: credential,
        timeoutMs: 5000,
      }).pipe(Effect.withSpan('instance.request'))
    )
    expect(arrived.some((request) => request.path.endsWith('/audio/transcriptions'))).toBe(true)
    expect(traceHeadersAt('/audio/transcriptions')).toEqual([])
  })
})
