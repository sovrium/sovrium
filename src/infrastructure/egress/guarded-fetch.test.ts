/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { classifyEgressFailure } from './egress-failure'
import { MAX_REDIRECT_HOPS } from './follow-redirects'
import { guardedFetch, guardedText } from './guarded-fetch'

/**
 * Two harnesses, for two questions.
 *
 * The REFUSAL cases need a first hop the guard accepts and a second it refuses,
 * and every address a test machine can reach is private — so they stub
 * `globalThis.fetch` (save/restore, no `mock.module`) and answer a public name.
 * The stub records every URL it is asked for, which is the oracle: a refused hop
 * is one that was never requested.
 *
 * The FOLLOW and BODY cases run against a real `Bun.serve` on loopback with the
 * opt-out set, because what they measure — hops actually made, a stream actually
 * cancelled — is a property of real sockets.
 */

const ORIGINAL_FETCH = globalThis.fetch
const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
const ORIGINAL_INSECURE = process.env.SOVRIUM_ALLOW_INSECURE

const restoreEnv = () => {
  if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
  if (ORIGINAL_INSECURE === undefined) delete process.env.SOVRIUM_ALLOW_INSECURE
  else process.env.SOVRIUM_ALLOW_INSECURE = ORIGINAL_INSECURE
}

const OPTIONS = { timeoutMs: 5000, maxBodyBytes: 1024 }
/**
 * The refusal cases answer public NAMES from a stubbed `fetch`, which no real
 * resolver knows: they measure the spelling guard and the redirect rules, so
 * the name is not resolved here. Resolution has its own cases in
 * `host-resolution.test.ts`.
 */
const SPELLING_ONLY = { ...OPTIONS, resolveHost: null } // resolve-host: off -- fetch is stubbed; names are fictional

/** A stubbed 302 pointing at `location`. */
const redirectTo = (location: string) => () =>
  new Response(null, { status: 302, headers: { Location: location } })

/** A resolver that answers a public address only after `answerAfterMs`. */
const slowResolve = (answerAfterMs: number) => () =>
  Bun.sleep(answerAfterMs).then(() => ['93.184.216.34'])

describe('guardedFetch — refusals (guard on, fetch stubbed)', () => {
  let requested: string[] = []
  let sentHeaders: Headers[] = []
  let routes: Record<string, () => Response> = {}

  beforeEach(() => {
    delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
    delete process.env.SOVRIUM_ALLOW_INSECURE
    requested = []
    sentHeaders = []
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      requested = [...requested, url]
      sentHeaders = [...sentHeaders, new Headers(init?.headers)]
      const route = routes[url]
      return Promise.resolve(
        route === undefined ? new Response('missing', { status: 404 }) : route()
      )
    }) as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH
    restoreEnv()
  })

  test('wholeDeadline covers resolving the name: a slow answer rejects as unresolved, sending nothing', async () => {
    routes = { 'https://partner.example/page': () => new Response('ok') }
    const started = performance.now()
    const whole = guardedFetch(
      'https://partner.example/page',
      {},
      { ...OPTIONS, timeoutMs: 200, wholeDeadline: true, resolveHost: slowResolve(2000) }
    )
    const failure = await whole.then(
      () => undefined,
      (error: unknown) => error
    )
    expect(classifyEgressFailure(failure)).toBe('dns')
    expect(performance.now() - started).toBeLessThan(1000)
    expect(requested).toHaveLength(0)
    // Without a whole deadline a hop's bound starts at the send.
    const perHop = await guardedFetch(
      'https://partner.example/page',
      {},
      { ...OPTIONS, timeoutMs: 100, resolveHost: slowResolve(300) }
    )
    expect(perHop.ok).toBe(true)
  })

  test('refuses the first URL when it is private, sending nothing', async () => {
    const result = await guardedFetch('http://[::ffff:127.0.0.1]/', {}, SPELLING_ONLY)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toBe('invalid_outbound_url_localhost')
    expect(requested).toHaveLength(0)
  })

  test('refuses a redirect to a loopback address and does not request it', async () => {
    routes = { 'https://partner.example/entry': redirectTo('http://127.0.0.1:9/internal') }
    const result = await guardedFetch('https://partner.example/entry', {}, SPELLING_ONLY)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('localhost')
      expect(result.message).toMatch(/^invalid_outbound_url_localhost/)
      // The host refused is the hop's, never the first address's.
      expect(result.host).toBe('127.0.0.1')
    }
    expect(requested).toEqual(['https://partner.example/entry'])
  })

  test('names the host of a refused first address, without its path or query', async () => {
    const result = await guardedFetch('http://10.0.0.5/export?token=abc', {}, SPELLING_ONLY)
    expect(result.ok ? undefined : result.host).toBe('10.0.0.5')
  })

  test('refuses a redirect to an IPv4-mapped link-local spelling', async () => {
    routes = { 'https://partner.example/entry': redirectTo('http://[::ffff:a9fe:a9fe]/') }
    const result = await guardedFetch('https://partner.example/entry', {}, SPELLING_ONLY)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('link-local')
    expect(requested).toHaveLength(1)
  })

  test('drops the credentials on a hop to another origin', async () => {
    routes = {
      'https://partner.example/entry': redirectTo('https://cdn.example/landing'),
      'https://cdn.example/landing': () => new Response('ok'),
    }
    const result = await guardedFetch(
      'https://partner.example/entry',
      { headers: { Authorization: 'Bearer secret', Accept: 'application/json' } },
      SPELLING_ONLY
    )
    expect(result.ok).toBe(true)
    expect(sentHeaders[0]?.get('authorization')).toBe('Bearer secret')
    expect(sentHeaders[1]?.get('authorization')).toBeNull()
    expect(sentHeaders[1]?.get('accept')).toBe('application/json')
  })

  /** Follow one redirect from `from` to `to`, sending a caller-named credential header. */
  const followWithApiKey = async (from: string, to: string) => {
    routes = { [from]: redirectTo(to), [to]: () => new Response('ok') }
    const result = await guardedFetch(
      from,
      { headers: { 'X-API-KEY': 'unp_secret', Accept: 'application/json' } },
      { ...SPELLING_ONLY, credentialHeaders: ['X-API-KEY'] }
    )
    expect(result.ok).toBe(true)
    expect(sentHeaders[0]?.get('x-api-key')).toBe('unp_secret')
    return sentHeaders[1]
  }

  test.each([
    ['another host', 'https://files.example/q.txt', 'https://cdn.example/q.txt'],
    ['another port', 'https://files.example/q.txt', 'https://files.example:8443/q.txt'],
    ['another scheme', 'https://files.example/q.txt', 'http://files.example/q.txt'],
  ])('drops a caller-named credential header on a hop to %s', async (_label, from, to) => {
    const hop = await followWithApiKey(from, to)
    expect(hop?.get('x-api-key')).toBeNull()
    expect(hop?.get('accept')).toBe('application/json')
  })

  test('keeps a caller-named credential header on a hop within the same origin', async () => {
    const hop = await followWithApiKey(
      'https://files.example/q.txt',
      'https://files.example/v2/q.txt'
    )
    expect(hop?.get('x-api-key')).toBe('unp_secret')
  })

  test('a header the caller does not name survives a cross-origin hop', async () => {
    routes = {
      'https://files.example/q.txt': redirectTo('https://cdn.example/q.txt'),
      'https://cdn.example/q.txt': () => new Response('ok'),
    }
    await guardedFetch(
      'https://files.example/q.txt',
      { headers: { 'X-API-KEY': 'unp_secret' } },
      SPELLING_ONLY
    )
    expect(sentHeaders[1]?.get('x-api-key')).toBe('unp_secret')
  })

  /** A token-endpoint POST whose body carries a secret, answered with `status` to `to`. */
  const postSecretBody = async (status: number, from: string, to: string) => {
    routes = {
      [from]: () => new Response(null, { status, headers: { Location: to } }),
      [to]: () => new Response('{"access_token":"x"}'),
    }
    return guardedFetch(
      from,
      { method: 'POST', body: 'client_secret=s3cret&refresh_token=r' },
      { ...SPELLING_ONLY, bodyCarriesSecret: true }
    )
  }

  test.each([307, 308])(
    'refuses a %d that would re-send a secret-bearing body to another origin',
    async (status) => {
      const result = await postSecretBody(
        status,
        'https://auth.example/token',
        'https://elsewhere.example/token'
      )
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe('cross-origin-redirect')
        expect(result.message).toBe(
          'invalid_outbound_url_cross-origin-redirect (https://elsewhere.example)'
        )
      }
      expect(requested).toEqual(['https://auth.example/token'])
    }
  )

  test('follows a 307 carrying a secret-bearing body within the same origin', async () => {
    const result = await postSecretBody(
      307,
      'https://auth.example/token',
      'https://auth.example/v2/token'
    )
    expect(result.ok).toBe(true)
    expect(requested).toEqual(['https://auth.example/token', 'https://auth.example/v2/token'])
  })

  test('a 302 to another origin drops the secret-bearing POST body and is followed', async () => {
    const result = await postSecretBody(
      302,
      'https://auth.example/token',
      'https://elsewhere.example/token'
    )
    expect(result.ok).toBe(true)
    expect(requested).toHaveLength(2)
  })

  test('a body not flagged as secret still follows a cross-origin 307', async () => {
    routes = {
      'https://hooks.example/in': () =>
        new Response(null, { status: 307, headers: { Location: 'https://cdn.example/in' } }),
      'https://cdn.example/in': () => new Response('ok'),
    }
    const result = await guardedFetch(
      'https://hooks.example/in',
      { method: 'POST', body: '{"event":"created"}' },
      SPELLING_ONLY
    )
    expect(result.ok).toBe(true)
    expect(requested).toHaveLength(2)
  })
})

describe('guardedFetch — real sockets (opt-out set)', () => {
  let server: ReturnType<typeof Bun.serve> | undefined
  let hits: string[] = []
  let cancelled = false

  const origin = () => `http://127.0.0.1:${String(server?.port ?? 0)}`

  beforeAll(() => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const { pathname } = new URL(req.url)
        hits = [...hits, `${req.method} ${pathname}`]
        const hop = /^\/hop\/(\d+)$/.exec(pathname)
        if (hop) {
          const left = Number(hop[1])
          const location = left === 0 ? '/landing' : `/hop/${String(left - 1)}`
          return new Response('moving', { status: 302, headers: { Location: location } })
        }
        if (pathname === '/post-moved') {
          return new Response(null, { status: 303, headers: { Location: '/landing' } })
        }
        if (pathname === '/endless') {
          const chunk = new Uint8Array(4096).fill(97)
          return new Response(
            new ReadableStream<Uint8Array>({
              pull(controller) {
                controller.enqueue(chunk)
              },
              cancel() {
                cancelled = true
              },
            })
          )
        }
        if (pathname === '/exact') return new Response('x'.repeat(OPTIONS.maxBodyBytes))
        // Two hops of 200 ms each: within a 300 ms bound each, past it together.
        if (pathname === '/slow-hop' || pathname === '/slow-end') {
          const next = pathname === '/slow-hop' ? '/slow-end' : undefined
          return Bun.sleep(200).then(() =>
            next === undefined
              ? new Response('slow')
              : new Response(null, { status: 302, headers: { Location: next } })
          )
        }
        return new Response(`landed:${req.method}`)
      },
    })
  })
  afterAll(() => {
    server?.stop(true)
    restoreEnv()
  })
  beforeEach(() => {
    hits = []
    cancelled = false
  })

  test('follows a chain of permitted hops to the answer', async () => {
    const result = await guardedFetch(`${origin()}/hop/2`, {}, OPTIONS)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(guardedText(result.response)).toBe('landed:GET')
      expect(result.response.url).toBe(`${origin()}/landing`)
    }
    expect(hits).toEqual(['GET /hop/2', 'GET /hop/1', 'GET /hop/0', 'GET /landing'])
  })

  test(`follows ${String(MAX_REDIRECT_HOPS)} redirects and refuses the next one`, async () => {
    const atCap = await guardedFetch(
      `${origin()}/hop/${String(MAX_REDIRECT_HOPS - 1)}`,
      {},
      OPTIONS
    )
    expect(atCap.ok).toBe(true)

    hits = []
    const overCap = await guardedFetch(`${origin()}/hop/${String(MAX_REDIRECT_HOPS)}`, {}, OPTIONS)
    expect(overCap.ok).toBe(false)
    if (!overCap.ok) expect(overCap.reason).toBe('too-many-redirects')
    expect(hits).toHaveLength(MAX_REDIRECT_HOPS + 1)
    expect(hits).not.toContain('GET /landing')
  })

  test('turns a POST answered with 303 into a body-less GET', async () => {
    const result = await guardedFetch(
      `${origin()}/post-moved`,
      { method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json' } },
      OPTIONS
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(guardedText(result.response)).toBe('landed:GET')
  })

  test('stops reading at the cap and cancels the rest of the stream', async () => {
    const result = await guardedFetch(`${origin()}/endless`, {}, OPTIONS)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.response.truncated).toBe(true)
      expect(result.response.body.byteLength).toBe(OPTIONS.maxBodyBytes)
    }
    await Bun.sleep(50)
    expect(cancelled).toBe(true)
  })

  test('a body exactly at the cap is not truncated', async () => {
    const result = await guardedFetch(`${origin()}/exact`, {}, OPTIONS)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.response.truncated).toBe(false)
      expect(result.response.body.byteLength).toBe(OPTIONS.maxBodyBytes)
    }
  })

  test('a cap of zero reads no body', async () => {
    const result = await guardedFetch(`${origin()}/endless`, {}, { ...OPTIONS, maxBodyBytes: 0 })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.response.body.byteLength).toBe(0)
  })

  test('listedPrivateHostsOnly: the opt-out does not lift the private rule, a listed host does', async () => {
    const strict = { ...OPTIONS, listedPrivateHostsOnly: true }
    const refused = await guardedFetch(`${origin()}/landing`, {}, strict)
    expect(refused.ok ? undefined : refused.reason).toBe('localhost')
    expect(hits).toEqual([])
    const listedBefore = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = `127.0.0.1:${String(server?.port ?? 0)}`
    try {
      expect((await guardedFetch(`${origin()}/landing`, {}, strict)).ok).toBe(true)
    } finally {
      if (listedBefore === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
      else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = listedBefore
    }
  })

  test('wholeDeadline: one deadline for every hop and the body, where each hop alone fits its own', async () => {
    const slowHops = { ...OPTIONS, timeoutMs: 300 }
    const started = performance.now()
    const whole = guardedFetch(`${origin()}/slow-hop`, {}, { ...slowHops, wholeDeadline: true })
    await expect(whole).rejects.toThrow()
    expect(performance.now() - started).toBeLessThan(1000)
    const perHop = await guardedFetch(`${origin()}/slow-hop`, {}, slowHops)
    expect(perHop.ok).toBe(true)
  })
})

describe('guardedFetch — the app own origin, answered in process', () => {
  let fetched: string[] = []
  let answered: string[] = []
  const OWN = 'https://app.invalid'
  const inProcess = (answer: (url: URL) => Response | Promise<Response>) => ({
    ...SPELLING_ONLY,
    inProcess: {
      isOwn: (url: URL) => url.origin === OWN,
      send: (url: URL) => {
        answered = [...answered, url.href]
        return Promise.resolve(answer(url))
      },
    },
  })

  beforeEach(() => {
    delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
    delete process.env.SOVRIUM_ALLOW_INSECURE
    fetched = []
    answered = []
    globalThis.fetch = ((input: RequestInfo | URL) => {
      fetched = [...fetched, String(input)]
      return Promise.resolve(new Response('remote'))
    }) as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH
    restoreEnv()
  })

  test('the own origin is answered by the handler, never fetched, whatever its host resolves to', async () => {
    const result = await guardedFetch(
      `${OWN}/api/hook?ref=1`,
      {},
      inProcess(() => new Response('ok'))
    )
    expect(result.ok && guardedText(result.response)).toBe('ok')
    expect(answered).toEqual([`${OWN}/api/hook?ref=1`])
    expect(fetched).toEqual([])
  })

  test('a redirect back to the own origin is answered in process again', async () => {
    const result = await guardedFetch(
      `${OWN}/a`,
      {},
      inProcess((url) =>
        url.pathname === '/a' ? redirectTo(`${OWN}/b`)() : new Response('second')
      )
    )
    expect(result.ok && guardedText(result.response)).toBe('second')
    expect(answered).toEqual([`${OWN}/a`, `${OWN}/b`])
  })

  test('a redirect anywhere else is judged by the guard', async () => {
    const result = await guardedFetch(
      `${OWN}/a`,
      {},
      inProcess(() => redirectTo('http://10.0.0.5/internal')())
    )
    expect(result.ok ? undefined : result.reason).toBe('private-host')
    expect(fetched).toEqual([])
  })

  test('a lookalike of the own origin is judged by the guard as before', async () => {
    const result = await guardedFetch(
      'https://hooks.app.invalid/api',
      {},
      inProcess(() => new Response('never'))
    )
    expect(result.ok).toBe(true)
    expect(answered).toEqual([])
    expect(fetched).toEqual(['https://hooks.app.invalid/api'])
  })

  test('the deadline holds for an answer in process', async () => {
    const never = inProcess(() => new Promise<Response>(() => undefined))
    const rejection = await guardedFetch(`${OWN}/slow`, {}, { ...never, timeoutMs: 20 }).catch(
      (error: unknown) => error
    )
    expect((rejection as Error).name).toBe('TimeoutError')
  })
})
