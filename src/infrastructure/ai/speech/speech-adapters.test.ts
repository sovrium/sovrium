/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { transcribeOverHttp } from './speech-adapters'

describe('transcribeOverHttp: an engine slower than STT_TIMEOUT_MS', () => {
  const engine: { server?: ReturnType<typeof Bun.serve>; aborted: boolean } = { aborted: false }

  beforeAll(() => {
    engine.server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: (request) =>
        new Promise<Response>((resolve) => {
          const answer = setTimeout(() => resolve(Response.json({ text: 'late' })), 3000)
          request.signal.addEventListener('abort', () => {
            engine.aborted = true
            clearTimeout(answer)
            resolve(new Response(null, { status: 499 }))
          })
        }),
    })
  })

  afterAll(() => {
    void engine.server?.stop(true)
  })

  test('is aborted at STT_TIMEOUT_MS and reported as a timeout naming it', async () => {
    const startedAt = Date.now()
    const outcome = await Effect.runPromise(
      Effect.result(
        transcribeOverHttp({
          config: {
            provider: 'openai-compatible',
            baseUrl: `http://127.0.0.1:${String(engine.server?.port)}/v1`,
            timeoutMs: 200,
            maxFileBytes: 25 * 1024 * 1024,
          },
          input: {
            bytes: new Uint8Array([1, 2, 3]),
            fileName: 'dictation.webm',
            mimeType: 'audio/webm',
          },
          model: 'whisper-1',
        })
      )
    )
    expect(Date.now() - startedAt).toBeLessThan(2000)
    expect(outcome._tag).toBe('Failure')
    const failure = outcome._tag === 'Failure' ? outcome.failure : undefined
    expect(failure?._tag).toBe('SpeechTimeoutError')
    expect((failure as { readonly timeoutMs?: number } | undefined)?.timeoutMs).toBe(200)
    // The engine saw the request go: nothing runs on after the caller was answered.
    await Bun.sleep(100)
    expect(engine.aborted).toBe(true)
  })
})
