/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { isHeldPath, mayWrite, writeAdmissionMiddleware } from './write-admission'

/** A server whose admission answers once `open` is called, with what it is given. */
const serve = () => {
  const gate: { open?: (admitted: boolean) => void } = {}
  const asked = { count: 0 }
  const waiting = new Promise<boolean>((resolve) => {
    gate.open = resolve
  })
  const admitWrite = Effect.suspend(() => {
    asked.count += 1
    // effect-promise: total -- the test's own promise, which only resolves.
    return Effect.promise(() => waiting)
  })
  const handled: string[] = []
  const hono = new Hono().use('*', writeAdmissionMiddleware({ admitWrite })).all('*', (c) => {
    handled.push(c.req.method)
    return c.text('ok')
  })
  const send = (method: string, path = '/api/tables/orders/records') =>
    hono.fetch(new Request(`http://shop.example${path}`, { method }))
  return { send, handled, asked, open: (admitted: boolean) => gate.open?.(admitted) }
}

describe('writeAdmissionMiddleware', () => {
  test('a read is answered at once, and asks nothing', async () => {
    const { send, handled, asked } = serve()
    expect((await send('GET')).status).toBe(200)
    expect((await send('HEAD')).status).toBe(200)
    expect((await send('OPTIONS')).status).toBe(200)
    expect(handled).toEqual(['GET', 'HEAD', 'OPTIONS'])
    expect(asked.count).toBe(0)
  })

  test('a request that may write waits, then is handled', async () => {
    const { send, handled, open } = serve()
    const pending = send('PATCH')
    await Bun.sleep(20)
    expect(handled).toEqual([])
    open(true)
    expect((await pending).status).toBe(200)
    expect(handled).toEqual(['PATCH'])
  })

  test('a request the server cannot admit is refused, to be sent again', async () => {
    const { send, handled, open } = serve()
    const pending = send('POST')
    open(false)
    const refused = await pending
    expect(refused.status).toBe(503)
    expect(refused.headers.get('retry-after')).toBe('1')
    expect(await refused.json()).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      message:
        'The server is waiting on its database and cannot take a write yet. Try again shortly.',
    })
    expect(handled).toEqual([])
  })

  test('a sign-in request is handled at once, and asks nothing', async () => {
    const { send, handled, asked } = serve()
    expect((await send('POST', '/api/auth/sign-in/email')).status).toBe(200)
    expect((await send('POST', '/api/auth/sign-out')).status).toBe(200)
    expect(handled).toEqual(['POST', 'POST'])
    expect(asked.count).toBe(0)
  })
})

describe('isHeldPath', () => {
  test('every path but the sign-in routes’', () => {
    // What those routes write is asked where it leaves for the database:
    // `database/sql/own-write-admission.test.ts` holds that none of the
    // sign-in library's tables is one an answer is kept about.
    expect(['/api/auth/sign-in/email', '/api/auth/get-session'].map(isHeldPath)).toEqual([
      false,
      false,
    ])
    expect(
      ['/api/tables/orders/records', '/api/authors', '/api/auth', '/fn/hook', '/'].map(isHeldPath)
    ).toEqual([true, true, true, true, true])
  })
})

describe('mayWrite', () => {
  test('every method but the three that only read', () => {
    expect(['GET', 'head', 'OPTIONS'].map(mayWrite)).toEqual([false, false, false])
    expect(['POST', 'PUT', 'patch', 'DELETE'].map(mayWrite)).toEqual([true, true, true, true])
  })
})
