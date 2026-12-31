/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, createHmac } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { readerKeyOf } from '@/presentation/api/pages/page-partial'
import {
  markHeadersFor,
  markWithin,
  mountSessionMark,
  pageMarkOf,
  SECURE_SESSION_MARK_COOKIE,
  SESSION_MARK_COOKIE,
  sessionMarkOf,
} from './session-mark'

const SECRET = Buffer.from('a server secret for the test')
const OTHER_SECRET = Buffer.from('another deployment')
const mark = (value: string): string => sessionMarkOf(value, SECRET)

/** The session cookie as Better Auth writes it: the token, a dot, its signature. */
const ADA_COOKIE = 'adaToken123.c2lnbmF0dXJl'
const BEA_COOKIE = 'beaToken456.b3RoZXJzaWc'

const headersFor = (input: Parameters<typeof markHeadersFor>[0]): readonly string[] =>
  markHeadersFor(input, SECRET)

describe('the session mark', () => {
  test('changes with every session', () => {
    expect(mark(ADA_COOKIE)).not.toBe(mark(BEA_COOKIE))
  })

  test('is the same for one session, in every process holding the secret', () => {
    expect(mark(ADA_COOKIE)).toBe(sessionMarkOf(ADA_COOKIE, Buffer.from(SECRET)))
  })

  test('is the token’s, whatever signature or encoding the cookie carries', () => {
    expect(mark('adaToken123.another')).toBe(mark(ADA_COOKIE))
  })

  test('cannot be derived without the secret', () => {
    const guesses = [
      createHash('sha256').update('adaToken123').digest('base64url').slice(0, 22),
      createHmac('sha256', '').update('adaToken123').digest('base64url').slice(0, 22),
      sessionMarkOf(ADA_COOKIE, OTHER_SECRET),
    ]
    guesses.forEach((guess) => expect(guess).not.toBe(mark(ADA_COOKIE)))
  })

  test('is never the reader key, even of a reader named like the token', () => {
    expect(mark(ADA_COOKIE)).not.toBe(
      readerKeyOf({ userId: 'adaToken123', role: 'member' }, SECRET)
    )
    expect(mark(ADA_COOKIE)).not.toContain('adaToken123')
  })
})

describe('the mark of a reader working in a customer organisation', () => {
  const ada = mark(ADA_COOKIE)

  test('is her session’s mark, then the organisation’s: another one changes it', () => {
    const inAcme = markWithin(ada, 'acme', SECRET)
    expect(inAcme.split('.')).toEqual([ada, expect.stringMatching(/^[\w-]{22}$/)])
    expect(inAcme).not.toBe(markWithin(ada, 'globex', SECRET))
    expect(inAcme).not.toContain('acme')
  })

  test('is her session’s mark alone in no organisation, and none for a visitor', () => {
    expect(markWithin(ada, undefined, SECRET)).toBe(ada)
    expect(markWithin('', 'acme', SECRET)).toBe('')
  })

  test('is kept when an answer renews the same session, and dropped for another session', () => {
    const inAcme = markWithin(ada, 'acme', SECRET)
    const renewing = (value: string) =>
      headersFor({
        requestCookie: undefined,
        responseSetCookies: [`better-auth.session_token=${value}; Path=/; HttpOnly`],
        pageMark: undefined,
        requestMark: inAcme,
      })
    expect(renewing(ADA_COOKIE)[0]).toStartWith(`${SESSION_MARK_COOKIE}=${inAcme};`)
    expect(renewing(BEA_COOKIE)[0]).toStartWith(`${SESSION_MARK_COOKIE}=${mark(BEA_COOKIE)};`)
  })
})

/** A secure session cookie written for a front-end on another site. */
const crossSite = (value: string, lifetime: string): string =>
  `__Secure-better-auth.session_token=${value}; ${lifetime}; Path=/; HttpOnly; Secure; SameSite=None`

describe('the mark follows the session cookie an answer writes', () => {
  test('a sign-in sets it for the session cookie’s own lifetime', () => {
    const [header] = headersFor({
      requestCookie: undefined,
      responseSetCookies: [
        `better-auth.session_token=${encodeURIComponent(ADA_COOKIE)}; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax`,
      ],
      pageMark: undefined,
    })
    expect(header).toBe(
      `${SESSION_MARK_COOKIE}=${mark(ADA_COOKIE)}; Path=/; Max-Age=604800; SameSite=Strict`
    )
    expect(header).not.toContain('HttpOnly')
    expect(header).not.toContain('Domain')
  })

  test('a session that ends with the browser makes a mark that ends with it', () => {
    const [header] = headersFor({
      requestCookie: undefined,
      responseSetCookies: [`better-auth.session_token=${ADA_COOKIE}; Path=/; HttpOnly`],
      pageMark: undefined,
    })
    expect(header).not.toMatch(/max-age|expires/i)
  })

  test('a secure session cookie makes a secure, host-only mark', () => {
    const [header] = headersFor({
      requestCookie: undefined,
      responseSetCookies: [
        `__Secure-better-auth.session_token=${ADA_COOKIE}; Expires=Wed, 03 Dec 2026 10:00:00 GMT; Path=/; HttpOnly; Secure; SameSite=Lax`,
      ],
      pageMark: undefined,
    })
    expect(header).toBe(
      `${SECURE_SESSION_MARK_COOKIE}=${mark(ADA_COOKIE)}; Path=/; Expires=Wed, 03 Dec 2026 10:00:00 GMT; SameSite=Strict; Secure`
    )
  })

  test('a session cookie sent cross-site takes the mark with it, both ways', () => {
    const signIn = headersFor({
      requestCookie: undefined,
      responseSetCookies: [crossSite(ADA_COOKIE, 'Max-Age=600')],
      pageMark: undefined,
    })
    const signOut = headersFor({
      requestCookie: undefined,
      responseSetCookies: [crossSite('', 'Max-Age=0')],
      pageMark: undefined,
    })
    expect(signIn).toEqual([
      `${SECURE_SESSION_MARK_COOKIE}=${mark(ADA_COOKIE)}; Path=/; Max-Age=600; SameSite=None; Secure`,
    ])
    expect(signOut).toEqual([
      `${SECURE_SESSION_MARK_COOKIE}=; Path=/; Max-Age=0; SameSite=None; Secure`,
    ])
  })

  test('a sign-out clears it, symmetrically', () => {
    expect(
      headersFor({
        requestCookie: `better-auth.session_token=${ADA_COOKIE}; ${SESSION_MARK_COOKIE}=${mark(ADA_COOKIE)}`,
        responseSetCookies: ['better-auth.session_token=; Max-Age=0; Path=/; HttpOnly'],
        pageMark: undefined,
      })
    ).toEqual([`${SESSION_MARK_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`])
    expect(
      headersFor({
        requestCookie: undefined,
        responseSetCookies: ['__Secure-better-auth.session_token=; Max-Age=0; Path=/; Secure'],
        pageMark: undefined,
      })
    ).toEqual([`${SECURE_SESSION_MARK_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict; Secure`])
  })

  test('the last write of the session cookie wins: a sign-out then a sign-in sets the new mark', () => {
    expect(
      headersFor({
        requestCookie: undefined,
        responseSetCookies: [
          'better-auth.session_token=; Max-Age=0; Path=/',
          `better-auth.session_token=${BEA_COOKIE}; Max-Age=60; Path=/`,
        ],
        pageMark: mark(ADA_COOKIE),
      })[0]
    ).toContain(`=${mark(BEA_COOKIE)};`)
  })

  test('the other auth cookies do not move it', () => {
    expect(
      headersFor({
        requestCookie: undefined,
        responseSetCookies: ['better-auth.session_data=abc; Path=/', 'theme=dark; Path=/'],
        pageMark: undefined,
      })
    ).toEqual([])
  })
})

describe('a page answer puts its own mark in place', () => {
  const session = `better-auth.session_token=${ADA_COOKIE}`

  test('sets it for a session that has none yet', () => {
    expect(
      headersFor({ requestCookie: session, responseSetCookies: [], pageMark: mark(ADA_COOKIE) })
    ).toEqual([`${SESSION_MARK_COOKIE}=${mark(ADA_COOKIE)}; Path=/; SameSite=Strict`])
  })

  test('leaves a mark that is already right alone', () => {
    expect(
      headersFor({
        requestCookie: `${session}; ${SESSION_MARK_COOKIE}=${mark(ADA_COOKIE)}`,
        responseSetCookies: [],
        pageMark: mark(ADA_COOKIE),
      })
    ).toEqual([])
  })

  test('clears a mark the request carries with no valid session', () => {
    expect(
      headersFor({
        requestCookie: `${session}; ${SESSION_MARK_COOKIE}=${mark(ADA_COOKIE)}`,
        responseSetCookies: [],
        pageMark: '',
      })
    ).toEqual([`${SESSION_MARK_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`])
  })

  test('says nothing to a visitor with no mark', () => {
    expect(
      headersFor({ requestCookie: 'theme=dark', responseSetCookies: [], pageMark: '' })
    ).toEqual([])
  })

  test('replaces two marks with the one it was drawn under', () => {
    const headers = headersFor({
      requestCookie: `__Secure-${session}; ${SESSION_MARK_COOKIE}=x; ${SECURE_SESSION_MARK_COOKIE}=y`,
      responseSetCookies: [],
      pageMark: mark(ADA_COOKIE),
    })
    expect(headers).toEqual([
      `${SECURE_SESSION_MARK_COOKIE}=${mark(ADA_COOKIE)}; Path=/; SameSite=Strict; Secure`,
      `${SESSION_MARK_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`,
    ])
  })

  test('any other answer leaves the mark alone', () => {
    expect(
      headersFor({
        requestCookie: `${SESSION_MARK_COOKIE}=x`,
        responseSetCookies: [],
        pageMark: undefined,
      })
    ).toEqual([])
  })
})

/** The mark a page answer is drawn under, for a request's `Cookie` header. */
const pageMark = (cookie: string): string => pageMarkOf(cookie, SECRET)

/** An app with nothing but the session mark mounted, under the test's key. */
const marked = (): Hono => {
  const app = new Hono()
  mountSessionMark(app, () => SECRET)
  return app
}

const setCookiesOf = (response: Response): readonly string[] => response.headers.getSetCookie()

describe('the mark a page answer is drawn under', () => {
  test('is the session’s own mark when the browser holds one session cookie', () => {
    expect(pageMark(`better-auth.session_token=${ADA_COOKIE}`)).toBe(mark(ADA_COOKIE))
    expect(pageMark(`__Secure-better-auth.session_token=${encodeURIComponent(ADA_COOKIE)}`)).toBe(
      mark(ADA_COOKIE)
    )
    expect(pageMark('theme=dark; better-auth.session_token=')).toBe('')
  })

  test('changes when either of two session cookies the browser holds changes', () => {
    const left = `better-auth.session_token=${ADA_COOKIE}`
    const both = pageMark(`${left}; __Secure-better-auth.session_token=${BEA_COOKIE}`)
    const switched = pageMark(`${left}; __Secure-better-auth.session_token=caraToken789.c2ln`)
    expect(both).not.toBe(mark(ADA_COOKIE))
    expect(both).not.toBe(mark(BEA_COOKIE))
    expect(switched).not.toBe(both)
    // The order the browser sends them in does not matter.
    expect(pageMark(`__Secure-better-auth.session_token=${BEA_COOKIE}; ${left}`)).toBe(both)
  })
})

describe('the middleware, on the answers routes actually give', () => {
  test('follows the session cookie among several a raw answer sets', async () => {
    const app = marked()
    app.get('/callback', () => {
      const headers = new Headers({ Location: '/home' })
      headers.append('Set-Cookie', 'better-auth.state=; Max-Age=0; Path=/')
      headers.append('Set-Cookie', `better-auth.session_token=${ADA_COOKIE}; Max-Age=600; Path=/`)
      return new Response(null, { status: 302, headers })
    })
    const response = await app.request('/callback')
    expect(response.status).toBe(302)
    expect(setCookiesOf(response)).toContain(
      `${SESSION_MARK_COOKIE}=${mark(ADA_COOKIE)}; Path=/; Max-Age=600; SameSite=Strict`
    )
  })

  test('adds the mark to an answer whose own headers cannot be changed', async () => {
    const app = marked()
    app.use('/frozen', async (c, next) => {
      await next()
      c.header('Set-Cookie', 'better-auth.session_token=; Max-Age=0; Path=/', { append: true })
    })
    app.get('/frozen', () => Response.redirect('http://localhost/home', 302))
    const response = await app.request('/frozen')
    expect(response.status).toBe(302)
    expect(setCookiesOf(response)).toContain(
      `${SESSION_MARK_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`
    )
  })

  test('follows a sign-out an error answer carries', async () => {
    const app = marked()
    app.onError((_error, c) => {
      c.header('Set-Cookie', 'better-auth.session_token=; Max-Age=0; Path=/', { append: true })
      return c.text('failed', 500)
    })
    app.get('/boom', () => {
      throw new Error('boom')
    })
    const response = await app.request('/boom')
    expect(response.status).toBe(500)
    expect(setCookiesOf(response)).toContain(
      `${SESSION_MARK_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`
    )
  })

  test('makes an answer it adds a cookie to private, and leaves every other answer shareable', async () => {
    const app = marked()
    app.get('/public', (c) => {
      c.header('Cache-Control', 'public, max-age=300')
      c.header('Set-Cookie', 'better-auth.session_token=; Max-Age=0; Path=/', { append: true })
      return c.html('<main></main>')
    })
    app.get('/visitor', (c) => {
      c.header('Cache-Control', 'public, max-age=300')
      return c.html('<main></main>')
    })
    const cleared = await app.request('/public')
    expect(cleared.headers.get('Cache-Control')).toBe('private, max-age=300')
    const visitor = await app.request('/visitor')
    expect(visitor.headers.get('Cache-Control')).toBe('public, max-age=300')
    expect(setCookiesOf(visitor)).toEqual([])
  })

  test('leaves a WebSocket upgrade alone', async () => {
    const app = marked()
    app.get('/ws', () => new Response(null, { status: 101 }))
    const response = await Promise.resolve(
      app.request('/ws', { headers: { cookie: `${SESSION_MARK_COOKIE}=x` } })
    ).catch(() => undefined)
    expect(response === undefined || setCookiesOf(response).length === 0).toBe(true)
  })
})
