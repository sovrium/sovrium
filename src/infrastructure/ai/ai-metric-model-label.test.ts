/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI request metrics name the model the instance is configured with when a
 * call uses it, and `_OTHER` for any other model: an automation step's model
 * may be filled from a request, and a metric label must stay bounded. A local
 * endpoint answers each adapter's chat.
 */

import { afterAll, describe, expect, test } from 'bun:test'
import { Effect, Metric } from 'effect'
import { AiService } from '@/application/ports/services/ai-service'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { AiServiceLive } from './ai-service-live'

const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: (request) => {
    const path = new URL(request.url).pathname
    if (path === '/api/chat')
      return Response.json({
        model: 'whatever-was-asked',
        message: { role: 'assistant', content: 'ok' },
        done: true,
        done_reason: 'stop',
      })
    if (path.endsWith('/chat/completions'))
      return Response.json({
        id: 'chatcmpl-1',
        object: 'chat.completion',
        created: 1,
        model: 'whatever-was-asked',
        choices: [
          { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      })
    return Response.json({ models: [] })
  },
})

const base = `http://127.0.0.1:${String(server.port)}`

/** A credential assembled at run time, shaped like no real provider's. */
const credential = ['local', 'test', 'credential'].join('-')

afterAll(() => {
  void server.stop(true)
})

/** The `model` labels the AI request counter carries after one chat under `env`. */
const modelLabelsAfterChat = async (
  env: Readonly<Record<string, string>>,
  askedModel: string | undefined
): Promise<readonly string[]> => {
  const snapshots = await Effect.runPromise(
    Effect.flatMap(AiService, (ai) =>
      Effect.andThen(
        ai.chat({
          ...(askedModel === undefined ? {} : { model: askedModel }),
          messages: [{ role: 'user', content: 'hello' }],
        }),
        Metric.snapshot
      )
    ).pipe(
      Effect.provide(AiServiceLive),
      Effect.provideService(ProcessEnv, env),
      Effect.provideService(Metric.MetricRegistry, new Map())
    )
  )
  return snapshots.flatMap((snapshot) =>
    snapshot.id === 'ai.request.count' && snapshot.attributes?.['model'] !== undefined
      ? [snapshot.attributes['model']]
      : []
  )
}

const OLLAMA_ENV = {
  AI_PROVIDER: 'ollama',
  OLLAMA_BASE_URL: base,
  AI_API_KEY: credential,
  AI_MODEL: 'linen',
}

const CLOUD_ENV = {
  AI_PROVIDER: 'openai-compatible',
  AI_BASE_URL: `${base}/v1`,
  AI_API_KEY: credential,
  AI_MODEL: 'linen',
  ECO_AI_PROVIDER_PRECEDENCE: 'cloud-only',
}

describe.each([
  ['Ollama', OLLAMA_ENV],
  ['OpenAI-compatible', CLOUD_ENV],
] as const)('the AI request metrics through the %s adapter', (_adapter, env) => {
  test('a call to the configured model is labelled with it', async () => {
    expect(await modelLabelsAfterChat(env, undefined)).toEqual(['linen'])
    expect(await modelLabelsAfterChat(env, 'linen')).toEqual(['linen'])
  })

  test('a call to another declared model is labelled _OTHER', async () => {
    expect(await modelLabelsAfterChat(env, 'gpt-4o')).toEqual(['_OTHER'])
  })

  test('a model filled in from a request is labelled _OTHER', async () => {
    expect(await modelLabelsAfterChat(env, 'typed-by-a-visitor')).toEqual(['_OTHER'])
  })
})
