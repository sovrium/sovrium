/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a page's planned reads are answered as. The reads are dispatched in
 * process through the app with the page's own headers, as the session the
 * page's own lookup resolved and handed over (none of them looks it up again),
 * or as a visitor. Pinned here with a stand-in for the auth library that
 * resolves one user per session cookie and counts lookups.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { authMiddleware } from '@/presentation/api/middleware/auth'
import { callerReadDispatch, callerReadSender } from './caller-read-dispatch'
import type { UserSession } from '@/application/ports/contracts/user-session'

/** The auth library, resolving `better-auth.session_token=<user>` as `<user>`, `none` as no one. */
const cookieAuth = () => {
  const lookups: string[] = []
  return {
    lookups,
    api: {
      getSession: async ({ headers }: { readonly headers: Headers }): Promise<unknown> => {
        const user = /better-auth\.session_token=([^;]+)/.exec(headers.get('cookie') ?? '')?.[1]
        lookups.push(user ?? '')
        await Bun.sleep(2)
        if (user === undefined || user === 'none') return null
        const session = { id: `s-${user}`, userId: user, token: `t-${user}` } as UserSession
        return { session, user: { id: user } }
      },
    },
  }
}

const sessionOf = (user: string) =>
  ({ id: `s-${user}`, userId: user, token: `t-${user}` }) as UserSession

const READS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((t) => `/api/tables/${t}/records`)

/** An app with one read route echoing its caller, and a page answering its planned reads. */
const appWith = (auth: ReturnType<typeof cookieAuth>) => {
  const hono = new Hono()
  hono.use('/api/*', authMiddleware(auth))
  hono.get('/api/tables/:table/records', (c) => {
    if (c.req.param('table') === 'boom') return c.json({ error: 'failed' }, 500)
    return c.json({
      userId: (c.get('session' as never) as UserSession | undefined)?.userId ?? null,
      cookie: c.req.header('cookie') ?? null,
    })
  })
  hono.get('/page', async (c) => {
    // The session the page's own lookup resolved, handed to every read (`planReaderOf`).
    const as = c.req.query('as')
    const handed = as === undefined ? {} : { session: sessionOf(as) }
    const dispatch = callerReadDispatch(c, hono, {
      asVisitor: c.req.query('visitor') === '1',
      ...handed,
    })
    const paths = c.req.query('first') === 'boom' ? ['/api/tables/boom/records', ...READS] : READS
    const answers = await Effect.runPromise(
      Effect.forEach(paths, (path) => dispatch.read(path, {}), { concurrency: 6 })
    )
    return c.json(answers.map(({ status, body }) => ({ status, body })))
  })
  return hono
}

type Answers = readonly {
  readonly status: number
  readonly body: { readonly userId: string | null; readonly cookie: string | null }
}[]

const pageAs = async (hono: Hono, cookie: string, query = ''): Promise<Answers> =>
  (await (await hono.request(`/page${query}`, { headers: { cookie } })).json()) as Answers

const usersIn = (answers: Answers) =>
  answers.filter(({ status }) => status === 200).map(({ body }) => body.userId)

/** What each read of a page carrying every kind of credential was sent with. */
const credentialsSentBy = async (query: string) => {
  const hono = new Hono()
  hono.get('/api/echo', (c) =>
    c.json({
      cookie: c.req.header('cookie') ?? null,
      key: c.req.header('x-api-key') ?? null,
      authorization: c.req.header('authorization') ?? null,
      agent: c.req.header('user-agent') ?? null,
    })
  )
  hono.get('/page', async (c) => {
    const options =
      c.req.query('visitor') === '1' ? { asVisitor: true } : { session: sessionOf('u1') }
    const dispatch = callerReadDispatch(c, hono, options)
    return c.json((await Effect.runPromise(dispatch.read('/api/echo', {}))).body)
  })
  const sent = await hono.request(`/page${query}`, {
    headers: {
      cookie:
        'better-auth.session_token=abc.def; lang=fr; __Secure-better-auth.session_data=xyz; table_unlock=ok',
      'x-api-key': 'key-123',
      authorization: 'Bearer token',
      'user-agent': 'Browser/1.0',
    },
  })
  return (await sent.json()) as Record<'cookie' | 'key' | 'authorization' | 'agent', string | null>
}

describe("a page's planned reads", () => {
  test('are all answered as the session the page handed over, none looking it up again', async () => {
    const auth = cookieAuth()
    const answers = await pageAs(appWith(auth), 'better-auth.session_token=u1', '?as=u1')
    expect(usersIn(answers)).toEqual(READS.map(() => 'u1'))
    expect(auth.lookups).toEqual([])
  })

  test('two pages answered side by side never answer one as the other', async () => {
    const hono = appWith(cookieAuth())
    const [first, second] = await Promise.all([
      pageAs(hono, 'better-auth.session_token=u1', '?as=u1'),
      pageAs(hono, 'better-auth.session_token=u2', '?as=u2'),
    ])
    expect(new Set(usersIn(first))).toEqual(new Set(['u1']))
    expect(new Set(usersIn(second))).toEqual(new Set(['u2']))
  })

  test('with no session handed over, every read looks its own credential up', async () => {
    const auth = cookieAuth()
    const answers = await pageAs(appWith(auth), 'better-auth.session_token=none')
    expect(usersIn(answers)).toEqual(READS.map(() => null))
    expect(auth.lookups).toHaveLength(READS.length)
  })

  test('a first read that fails still leaves the others answered as the page request', async () => {
    const auth = cookieAuth()
    const answers = await pageAs(appWith(auth), 'better-auth.session_token=u1', '?first=boom&as=u1')
    expect(answers[0]?.status).toBe(500)
    expect(usersIn(answers)).toEqual(READS.map(() => 'u1'))
  })

  test('read as a visitor, they carry no credential and look no session up', async () => {
    const auth = cookieAuth()
    const answers = await pageAs(
      appWith(auth),
      'lang=fr; better-auth.session_token=u1; better-auth.session_data=x',
      '?visitor=1'
    )
    expect(usersIn(answers)).toEqual(READS.map(() => null))
    expect(answers.map(({ body }) => body.cookie)).toEqual(READS.map(() => 'lang=fr'))
    expect(auth.lookups).toEqual([])
  })

  test('read as a visitor, they carry no session cookie, no key and no authorization', async () => {
    const sent = await credentialsSentBy('?visitor=1')
    // Every other cookie (a table password typed on a page, the language) is kept as sent.
    expect(sent.cookie).toBe('lang=fr; table_unlock=ok')
    expect(sent.key).toBeNull()
    expect(sent.authorization).toBeNull()
    expect(sent.agent).toBe('Browser/1.0')
  })

  test('read as a visitor, a request carrying only auth cookies sends no cookie at all', async () => {
    const hono = new Hono()
    hono.get('/api/echo', (c) => c.json({ cookie: c.req.header('cookie') ?? null }))
    hono.get('/page', async (c) => {
      const dispatch = callerReadDispatch(c, hono, { asVisitor: true })
      return c.json((await Effect.runPromise(dispatch.read('/api/echo', {}))).body)
    })
    const sent = await hono.request('/page', {
      headers: { cookie: 'better-auth.session_token=abc.def' },
    })
    expect(await sent.json()).toEqual({ cookie: null })
  })

  test('read as the handed reader, they carry the request as it was sent', async () => {
    const sent = await credentialsSentBy('')
    expect(sent.cookie).toContain('better-auth.session_token=abc.def')
    expect(sent.key).toBe('key-123')
    expect(sent.agent).toBe('Browser/1.0')
  })
})

/**
 * An app whose read waits until the test lets it answer, then answers `499`
 * when its own request was given up (as `run-effect.ts` answers a read whose
 * reader left) and its count otherwise.
 */
const slowReadApp = () => {
  const gate = Promise.withResolvers<void>()
  const state = { served: 0 }
  const hono = new Hono()
  hono.get('/api/slow', async (c) => {
    state.served += 1
    await gate.promise
    if (c.req.raw.signal.aborted) return new Response(null, { status: 499 })
    return c.json({ served: state.served })
  })
  return { hono, state, answer: () => gate.resolve() }
}

describe('one page asking one read twice', () => {
  test('a later asker still waiting is not handed the first asker giving up', async () => {
    const { hono, state, answer } = slowReadApp()
    const outcome = Promise.withResolvers<readonly { readonly status: number }[]>()
    hono.get('/page', (c) => {
      const send = callerReadSender(c, hono, { asVisitor: true })
      const first = new AbortController()
      const asked = [send('/api/slow', {}, first.signal), send('/api/slow', {}, undefined)]
      first.abort()
      answer()
      void Promise.all(asked).then(outcome.resolve, outcome.reject)
      return c.text('ok')
    })
    await hono.request('/page')
    const [given, kept] = await outcome.promise
    expect(given?.status).toBe(499)
    // The second asker read again, for herself: the read was sent twice.
    expect(kept?.status).toBe(200)
    expect(state.served).toBe(2)
  })

  test('a later asker that gave up too keeps the giving up, and nothing is sent again', async () => {
    const { hono, state, answer } = slowReadApp()
    const outcome = Promise.withResolvers<readonly { readonly status: number }[]>()
    hono.get('/page', (c) => {
      const send = callerReadSender(c, hono, { asVisitor: true })
      const page = new AbortController()
      const asked = [send('/api/slow', {}, page.signal), send('/api/slow', {}, page.signal)]
      page.abort()
      answer()
      void Promise.all(asked).then(outcome.resolve, outcome.reject)
      return c.text('ok')
    })
    await hono.request('/page')
    const answers = await outcome.promise
    expect(answers.map(({ status }) => status)).toEqual([499, 499])
    expect(state.served).toBe(1)
  })

  test('an answered read is shared: the second asker is answered by the first read', async () => {
    const { hono, state, answer } = slowReadApp()
    const outcome = Promise.withResolvers<readonly { readonly status: number }[]>()
    hono.get('/page', (c) => {
      const send = callerReadSender(c, hono, { asVisitor: true })
      const asked = [send('/api/slow', {}), send('/api/slow', {})]
      answer()
      void Promise.all(asked).then(outcome.resolve, outcome.reject)
      return c.text('ok')
    })
    await hono.request('/page')
    const answers = await outcome.promise
    expect(answers.map(({ status }) => status)).toEqual([200, 200])
    expect(state.served).toBe(1)
  })
})
