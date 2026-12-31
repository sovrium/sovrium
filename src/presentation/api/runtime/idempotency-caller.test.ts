/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { callerScope, IDEMPOTENCY_VISITOR_COOKIE, withVisitorCookie } from './idempotency-caller'

/** The cookie one anonymous visitor's browser carries. */
const MARGOT_BROWSER = `${IDEMPOTENCY_VISITOR_COOKIE}=${'m'.repeat(43)}`

describe('callerScope', () => {
  const scopeApp = new Hono().get('/scope', (c) =>
    c.json({ member: callerScope(c, {}, 'user-1'), visitor: callerScope(c, {}, undefined) })
  )
  const scopes = async (cookie?: string) =>
    (await (
      await scopeApp.request('/scope', cookie === undefined ? {} : { headers: { cookie } })
    ).json()) as Record<string, { scope: string; setCookie?: string; joinScope?: string }>

  test('is the signed-in user, minting nothing', async () => {
    expect((await scopes())['member']).toEqual({ scope: 'user-1' })
  })

  test("is an anonymous visitor's browser id, kept from her cookie", async () => {
    const { visitor } = await scopes(MARGOT_BROWSER)
    expect(visitor).toEqual({ scope: `anonymous:${'m'.repeat(43)}` })
  })

  test('mints a fresh id for a browser that carries none, or one the server never minted', async () => {
    const first = (await scopes())['visitor']
    const forged = (await scopes(`${IDEMPOTENCY_VISITOR_COOKIE}=chosen`))['visitor']
    expect(first?.scope).toStartWith('anonymous:')
    expect(first?.setCookie).toStartWith(`${IDEMPOTENCY_VISITOR_COOKIE}=`)
    expect(first?.setCookie).toContain('HttpOnly')
    expect(forged?.scope).not.toBe('anonymous:chosen')
    expect(forged?.scope).not.toBe(first?.scope)
    expect(first?.joinScope).toStartWith('unidentified@')
  })
})

/** The scope `app` gives the keys of one account, from a session opened as `signInMethod` says. */
const scopeOf = async (app: object, signInMethod?: string): Promise<string> => {
  const probe = new Hono().get('/scope', (c) => {
    c.set('session' as never, { userId: 'user-1', signInMethod } as never)
    return c.text(callerScope(c, app, 'user-1').scope)
  })
  return (await probe.request('/scope')).text()
}

describe('callerScope, by how the session was opened', () => {
  const holding = { auth: { passkeys: { requireForAdmin: true } } }

  test('is the account alone in an app that requires no passkey', async () => {
    const plain = [{}, { auth: { passkeys: true } }]
    const scopes = await Promise.all(
      plain.flatMap((app) => [undefined, 'passkey', 'desktop'].map((how) => scopeOf(app, how)))
    )
    expect(new Set(scopes)).toEqual(new Set(['user-1']))
  })

  test('separates a passkey session, the desktop one and the rest where a passkey is required', async () => {
    const scopes = await Promise.all(
      [undefined, 'passkey', 'desktop'].map((how) => scopeOf(holding, how))
    )
    expect(scopes[0]).toBe('user-1')
    expect(new Set(scopes).size).toBe(3)
  })

  test('keeps every session no passkey opened together, whatever it was opened with', async () => {
    expect(await scopeOf(holding, 'magic-link')).toBe(await scopeOf(holding))
  })
})

describe('withVisitorCookie', () => {
  test('appends the minted cookie and keeps the answer', async () => {
    const response = withVisitorCookie(new Response('ok', { status: 201 }), 'a=b; Path=/api')
    expect(response.status).toBe(201)
    expect(response.headers.getSetCookie()).toEqual(['a=b; Path=/api'])
    expect(await response.text()).toBe('ok')
  })

  test('returns the answer itself when nothing was minted', () => {
    const original = new Response('ok')
    expect(withVisitorCookie(original, undefined)).toBe(original)
  })
})
