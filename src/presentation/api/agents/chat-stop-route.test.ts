/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect, Option } from 'effect'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { VISITOR_COOKIE_NAME } from './chat-conversation-store'
import { handleChatStop } from './chat-stop-route'
import { registerStop } from './chat-stream-events'

/**
 * A signed-out stand-in for the streamed chat route: it registers the turn's
 * stop signal the way `buildStreamResponse` does, answers over SSE, and keeps
 * the signal so the test can see whether a stop reached it.
 */
const stopApp = () => {
  const signals = new Map<string, Deferred.Deferred<void>>()
  const app = new Hono()
    .post('/api/ai/chat/stream', async (c) => {
      const { sessionId } = (await c.req.json()) as { readonly sessionId: string }
      const { stop } = registerStop(c, { userId: 'anonymous', sessionId })
      signals.set(sessionId, stop)
      return streamSSE(c, async (stream) => {
        await stream.writeSSE({ data: 'started' })
      })
    })
    .post('/api/ai/chat/stop', (c) => handleChatStop(c))
  return { app, signals }
}

const post = (app: Hono, path: string, sessionId: string, cookie?: string) =>
  app.request(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie !== undefined && { cookie }),
    },
    body: JSON.stringify({ sessionId }),
  })

const cookieOf = (response: Response): string => {
  const pair = (response.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  expect(pair.startsWith(`${VISITOR_COOKIE_NAME}=`)).toBe(true)
  return pair
}

const isStopped = (signal: Deferred.Deferred<void> | undefined): boolean =>
  signal !== undefined && Option.isSome(Effect.runSync(Deferred.poll(signal)))

describe('POST /api/ai/chat/stop for a signed-out caller', () => {
  test("the browser that started a streamed turn stops it, and gets the visitor cookie with the stream's answer", async () => {
    const { app, signals } = stopApp()
    const started = await post(app, '/api/ai/chat/stream', 'stop-own')
    const cookie = cookieOf(started)

    const stopped = await post(app, '/api/ai/chat/stop', 'stop-own', cookie)

    expect(stopped.status).toBe(202)
    expect(isStopped(signals.get('stop-own'))).toBe(true)
  })

  test('a request carrying no visitor cookie finds nothing to stop', async () => {
    const { app, signals } = stopApp()
    await post(app, '/api/ai/chat/stream', 'stop-no-cookie')

    const refused = await post(app, '/api/ai/chat/stop', 'stop-no-cookie')

    expect(refused.status).toBe(404)
    expect(refused.headers.get('set-cookie')).toBeNull()
    expect(isStopped(signals.get('stop-no-cookie'))).toBe(false)
  })

  test("another browser naming the same sessionId does not stop the first one's turn", async () => {
    const { app, signals } = stopApp()
    await post(app, '/api/ai/chat/stream', 'stop-shared')
    const other = cookieOf(await post(app, '/api/ai/chat/stream', 'stop-other-session'))

    const refused = await post(app, '/api/ai/chat/stop', 'stop-shared', other)

    expect(refused.status).toBe(404)
    expect(isStopped(signals.get('stop-shared'))).toBe(false)
  })

  test('a cookie value the server could not have minted finds nothing to stop', async () => {
    const { app } = stopApp()
    await post(app, '/api/ai/chat/stream', 'stop-forged')

    const refused = await post(
      app,
      '/api/ai/chat/stop',
      'stop-forged',
      `${VISITOR_COOKIE_NAME}=anonymous`
    )

    expect(refused.status).toBe(404)
  })
})
