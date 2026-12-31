/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  appendConversationTurn,
  getConversationHistory,
  MAX_CONVERSATIONS,
  VISITOR_COOKIE_NAME,
} from './chat-conversation-store'

/**
 * A stand-in turn: reads the conversation, records one exchange as `actorName`,
 * and answers with the history it read.
 */
const turnApp = (actorName: string) =>
  new Hono().post('/api/ai/chat', async (c) => {
    const { sessionId, message } = (await c.req.json()) as {
      readonly sessionId: string
      readonly message: string
    }
    const history = getConversationHistory(c, sessionId)
    appendConversationTurn(c, { actorName, sessionId }, message, `re: ${message}`)
    return c.json({ history })
  })

const send = (
  app: ReturnType<typeof turnApp>,
  body: { readonly sessionId: string; readonly message: string },
  cookie?: string
) =>
  app.request('/api/ai/chat', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie !== undefined && { cookie }),
    },
    body: JSON.stringify(body),
  })

const visitorCookieOf = (response: Response): string => {
  const header = response.headers.get('set-cookie') ?? ''
  const pair = header.split(';')[0] ?? ''
  expect(pair.startsWith(`${VISITOR_COOKIE_NAME}=`)).toBe(true)
  return pair
}

const historyOf = async (response: Response) =>
  ((await response.json()) as { readonly history: ReadonlyArray<{ readonly content: string }> })
    .history

describe('anonymous chat conversation store', () => {
  test('a browser replaying its cookie gets its own earlier messages back', async () => {
    const app = turnApp('anonymous')
    const first = await send(app, { sessionId: 'store-own', message: 'hello' })
    const cookie = visitorCookieOf(first)

    const second = await send(app, { sessionId: 'store-own', message: 'again' }, cookie)

    expect((await historyOf(second)).map((m) => m.content)).toEqual(['hello', 're: hello'])
  })

  test('the visitor cookie is HttpOnly, SameSite=Lax and scoped to the AI routes', async () => {
    const response = await send(turnApp('anonymous'), { sessionId: 'store-flags', message: 'x' })
    const header = response.headers.get('set-cookie') ?? ''

    expect(header).toContain('HttpOnly')
    expect(header).toContain('SameSite=Lax')
    expect(header).toContain('Path=/api/ai')
  })

  test("another browser naming the same sessionId reads none of the first one's messages", async () => {
    const app = turnApp('anonymous')
    const first = await send(app, { sessionId: 'store-shared', message: 'my secret note' })
    visitorCookieOf(first)

    const stranger = await send(app, { sessionId: 'store-shared', message: 'what was said?' })

    expect(await historyOf(stranger)).toEqual([])
  })

  test('a cookie value the server could not have minted is replaced, not trusted', async () => {
    const app = turnApp('anonymous')
    const first = await send(app, { sessionId: 'store-forged', message: 'kept' })
    visitorCookieOf(first)

    const forged = await send(
      app,
      { sessionId: 'store-forged', message: 'peek' },
      `${VISITOR_COOKIE_NAME}=short`
    )

    expect(await historyOf(forged)).toEqual([])
    expect(visitorCookieOf(forged)).not.toBe(`${VISITOR_COOKIE_NAME}=short`)
  })

  test("a signed-in caller's turn is not recorded in the in-memory store", async () => {
    const app = turnApp('user-1')
    const first = await send(app, { sessionId: 'store-signed-in', message: 'hi' })
    const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

    const second = await send(
      turnApp('anonymous'),
      { sessionId: 'store-signed-in', message: 'x' },
      cookie
    )

    expect(await historyOf(second)).toEqual([])
  })

  test('past MAX_CONVERSATIONS, the conversation used least recently is the one dropped', async () => {
    const app = turnApp('anonymous')
    const openFresh = async (count: number) => {
      for (const index of Array.from({ length: count }, (_, i) => i)) {
        await send(app, { sessionId: `lru-filler-${String(index)}`, message: 'x' })
      }
    }
    // Fill the store, so what is evicted next is known whatever earlier tests left.
    await openFresh(MAX_CONVERSATIONS)
    const kept = visitorCookieOf(await send(app, { sessionId: 'lru-kept', message: 'kept' }))
    const dropped = visitorCookieOf(
      await send(app, { sessionId: 'lru-dropped', message: 'dropped' })
    )
    // Using the older conversation makes the newer one the idlest.
    await send(app, { sessionId: 'lru-kept', message: 'again' }, kept)

    await openFresh(MAX_CONVERSATIONS - 1)

    const keptNow = await send(app, { sessionId: 'lru-kept', message: 'still?' }, kept)
    const droppedNow = await send(app, { sessionId: 'lru-dropped', message: 'still?' }, dropped)
    expect((await historyOf(keptNow)).map((m) => m.content)).toEqual([
      'kept',
      're: kept',
      'again',
      're: again',
    ])
    expect(await historyOf(droppedNow)).toEqual([])
  })
})
