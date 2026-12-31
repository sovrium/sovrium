/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { SESSION_COOKIE_NAME } from '@/domain/models/app/auth/session-cookie'
import { crossSiteRequestGuard, isAppOwnOrigin, isCrossSiteToApp } from './cross-site-request-guard'

const POSTURE_KEYS = ['BASE_URL', 'SOVRIUM_ALLOW_INSECURE'] as const
const saved = Object.fromEntries(POSTURE_KEYS.map((key) => [key, process.env[key]]))

beforeEach(() => {
  process.env['BASE_URL'] = 'https://app.example.com'
  delete process.env['SOVRIUM_ALLOW_INSECURE']
})

afterEach(() => {
  POSTURE_KEYS.forEach((key) => {
    const value = saved[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  })
})

/** A guarded app whose every route answers `ran`, with one declared function endpoint. */
const guardedApp = (): Hono => {
  const app = new Hono()
  app.use('*', crossSiteRequestGuard([], new Map(), new Map([['/fn/checkout', []]])))
  app.all('*', (c) => c.text('ran'))
  return app
}

/** The headers a server render-time read borrows from the visitor: identity, nothing else. */
const renderTimeReadHeaders = {
  cookie: `${SESSION_COOKIE_NAME}=abc`,
  'user-agent': 'Mozilla/5.0',
}

describe('a cookie-carrying read with no sign of its origin', () => {
  test('a webhook read carrying the session with no sign of its origin is refused', async () => {
    const response = await guardedApp().request(
      'https://app.example.com/api/automations/nightly/webhook',
      {
        headers: renderTimeReadHeaders,
      }
    )
    expect(response.status).toBe(403)
  })

  test('a function endpoint read carrying the session with no sign of its origin is refused', async () => {
    const response = await guardedApp().request('https://app.example.com/fn/checkout', {
      headers: renderTimeReadHeaders,
    })
    expect(response.status).toBe(403)
  })

  test('the same read of an ordinary API route is served', async () => {
    const response = await guardedApp().request('https://app.example.com/api/tables/x/records', {
      headers: renderTimeReadHeaders,
    })
    expect(response.status).toBe(200)
  })
})

/** A route answering both predicates, reached behind a proxy that passes its own name as Host. */
const judge = async (origin: string, headers: Readonly<Record<string, string>> = { origin }) => {
  const app = new Hono()
  app.post('*', (c) => c.json({ own: isAppOwnOrigin(c, origin), cross: isCrossSiteToApp(c) }))
  const response = await app.request('http://upstream:3000/api/x', { method: 'POST', headers })
  return (await response.json()) as { readonly own: boolean; readonly cross: boolean }
}

describe("the app's own origin on the routes that judge it on every posture", () => {
  test('the origin BASE_URL declares is accepted, exactly as written', async () => {
    expect(await judge('https://app.example.com')).toEqual({ own: true, cross: false })
  })

  test('another scheme, port or host than the declared one is refused', async () => {
    const origins = [
      'http://app.example.com',
      'https://app.example.com:8443',
      'https://evil.example',
    ]
    const verdicts = await Promise.all(origins.map((origin) => judge(origin)))
    expect(verdicts).toEqual(origins.map(() => ({ own: false, cross: true })))
  })

  test("with no BASE_URL, only the request's own origin is accepted", async () => {
    delete process.env['BASE_URL']
    expect((await judge('https://app.example.com')).own).toBe(false)
  })

  test('BASE_URL is read as a browser writes Origin: path, slash, default port and case dropped', async () => {
    const written = [
      'https://app.example.com/portal/',
      'https://app.example.com:443',
      'HTTPS://App.Example.COM',
    ]
    const verdicts = await written.reduce<Promise<readonly boolean[]>>(async (done, baseUrl) => {
      const before = await done
      process.env['BASE_URL'] = baseUrl
      return [...before, (await judge('https://app.example.com')).own]
    }, Promise.resolve([]))
    expect(verdicts).toEqual([true, true, true])
  })

  test('an internationalised BASE_URL host is compared in the form a browser sends', async () => {
    process.env['BASE_URL'] = 'https://café.example'
    expect((await judge('https://xn--caf-dma.example')).own).toBe(true)
  })

  test('a BASE_URL that is not a URL, or is empty, declares no origin', async () => {
    process.env['BASE_URL'] = 'not a url'
    const malformed = await judge('https://app.example.com')
    process.env['BASE_URL'] = ''
    const empty = await judge('https://app.example.com')
    expect([malformed, empty]).toEqual([
      { own: false, cross: true },
      { own: false, cross: true },
    ])
  })

  test('an origin of null is never the declared one; its Sec-Fetch-Site decides', async () => {
    expect(await judge('null', { origin: 'null', 'sec-fetch-site': 'cross-site' })).toEqual({
      own: false,
      cross: true,
    })
    expect((await judge('null', { origin: 'null', 'sec-fetch-site': 'same-origin' })).cross).toBe(
      false
    )
  })

  test('with no Origin, a Referer naming the declared origin changes nothing', async () => {
    const headers = { referer: 'https://app.example.com/book', 'sec-fetch-site': 'cross-site' }
    expect((await judge('https://app.example.com', headers)).cross).toBe(true)
  })

  test('on the insecure opt-out, the http form of the declared https origin is still refused', async () => {
    process.env['SOVRIUM_ALLOW_INSECURE'] = '1'
    expect(await judge('http://app.example.com')).toEqual({ own: false, cross: true })
    expect(await judge('https://app.example.com')).toEqual({ own: true, cross: false })
  })
})
