/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import {
  fetchLatestVersion,
  fetchPublishedAdvisories,
  readReleaseStatus,
  readReleaseStatusAnswer,
  releaseVersionOf,
} from './release-status-reads'

/** A `200` answer carrying `body`. */
const okReply = (body: string): Response => new Response(body, { status: 200 })

test('a body that is not a release yields no version', async () => {
  expect(await releaseVersionOf(okReply('<html>Accept the terms</html>'))).toBeUndefined()
  expect(await releaseVersionOf(okReply('null'))).toBeUndefined()
  expect(await releaseVersionOf(okReply('{"tag_name":42}'))).toBeUndefined()
  expect(await releaseVersionOf(okReply('{"tag_name":"v1.2.3"}'))).toBe('1.2.3')
  expect(await releaseVersionOf(okReply('{"tag_name":"1.2.3-rc.1"}'))).toBe('1.2.3-rc.1')
})

test('a tag that is no version, a terminal escape included, yields no version', async () => {
  expect(await releaseVersionOf(okReply('{"tag_name":"latest"}'))).toBeUndefined()
  expect(
    await releaseVersionOf(okReply(JSON.stringify({ tag_name: 'v1.2.3\u001b[2J' })))
  ).toBeUndefined()
})

test('a tag longer than a version is yields no version', async () => {
  const tag = `v1.2.3-${'a'.repeat(100_000)}`
  expect(await releaseVersionOf(okReply(JSON.stringify({ tag_name: tag })))).toBeUndefined()
})

test('a body over the size cap is no answer, and is not read to its end', async () => {
  const pulls = { count: 0 }
  const endless = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      pulls.count += 1
      controller.enqueue(new Uint8Array(1024 * 1024).fill(0x20))
    },
  })
  expect(await releaseVersionOf(new Response(endless))).toBeUndefined()
  expect(pulls.count).toBeLessThan(10)
})

const PUBLISHED = {
  ghsa_id: 'GHSA-r7q2-4m8x-9vfc',
  html_url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-r7q2-4m8x-9vfc',
  summary: 'Session cookie accepted after sign-out',
  severity: 'high',
  state: 'published',
  vulnerabilities: [
    {
      package: { ecosystem: 'npm', name: 'sovrium' },
      vulnerable_version_range: '<= 9.0.0',
      patched_versions: '9.1.0',
    },
  ],
}

describe('against a stand-in GitHub', () => {
  const seen: { path: string; authorization: string | null }[] = []
  const state = {
    limited: false,
    redirect: false,
    portal: false,
    advisoriesPortal: false,
    stall: false,
    hostileType: false,
  }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const { pathname } = new URL(request.url)
      seen.push({ path: pathname, authorization: request.headers.get('authorization') })
      if (state.stall) {
        const stalled = new ReadableStream<Uint8Array>({
          start: (controller) => controller.enqueue(new TextEncoder().encode('[')),
        })
        return new Response(stalled, { headers: { 'content-type': 'application/json' } })
      }
      if (state.hostileType) {
        const type = `text/html\u009b2J; ${'x'.repeat(500)}`
        return new Response('<html/>', { headers: { 'content-type': type } })
      }
      if (pathname.endsWith('/security-advisories') && state.advisoriesPortal) {
        return new Response('<html>Proxy</html>', { headers: { 'content-type': 'text/html' } })
      }
      if (pathname.endsWith('/security-advisories') && state.limited) {
        return new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } })
      }
      if (pathname.endsWith('/security-advisories')) return Response.json([PUBLISHED])
      if (pathname.endsWith('/releases/latest') && state.portal) {
        return new Response('<html>Wi-Fi</html>', { headers: { 'content-type': 'text/html' } })
      }
      if (pathname.endsWith('/releases/latest') && state.limited) {
        return new Response('{}', {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1893506820' },
        })
      }
      if (pathname.endsWith('/releases/latest')) return Response.json({ tag_name: 'v9.1.0' })
      if (pathname.includes('/releases/latest/download/') && state.redirect) {
        return new Response(null, {
          status: 302,
          headers: { location: '/sovrium/sovrium/releases/download/v9.2.0/latest.json' },
        })
      }
      return new Response('missing', { status: 404 })
    },
  })
  const host = `127.0.0.1:${server.port}`
  const env = { SOVRIUM_UPDATE_API_HOST: host, SOVRIUM_UPDATE_DOWNLOAD_HOST: host }

  beforeEach(() => {
    seen.length = 0
    state.limited = false
    state.redirect = false
    state.portal = false
    state.advisoriesPortal = false
    state.stall = false
    state.hostileType = false
  })
  afterAll(() => server.stop(true))

  test('a stand-in API host is asked without the GitHub token', async () => {
    expect(await fetchLatestVersion({ ...env, GITHUB_TOKEN: 'ghp_x' })).toEqual({
      kind: 'ok',
      version: '9.1.0',
      via: 'api',
    })
    expect(seen[0]?.authorization).toBeNull()
  })

  test('on a spent quota, reads the newest version from the download redirect, without the token', async () => {
    state.limited = true
    state.redirect = true
    expect(await fetchLatestVersion({ ...env, GH_TOKEN: 'gho_y' })).toEqual({
      kind: 'ok',
      version: '9.2.0',
      via: 'download',
    })
    expect(seen.find((r) => r.path.includes('/download/'))?.authorization).toBeNull()
  })

  test('on a spent quota with no download road, reports the rate limit and its reset', async () => {
    state.limited = true
    expect(await fetchLatestVersion(env)).toEqual({ kind: 'rate-limited', reset: 1_893_506_820 })
  })

  test('a 200 that is not a release is an unreadable reply, not a network failure', async () => {
    state.portal = true
    expect(await fetchLatestVersion(env)).toEqual({
      kind: 'unreadable',
      status: 200,
      contentType: 'text/html',
    })
  })

  test('the advisories are read on the same host, without the GitHub token', async () => {
    expect(await fetchPublishedAdvisories({ ...env, GITHUB_TOKEN: 'ghp_x' })).toEqual({
      kind: 'ok',
      advisories: [PUBLISHED],
    })
    expect(seen).toEqual([
      { path: '/repos/sovrium/sovrium/security-advisories', authorization: null },
    ])
  })

  test('an advisory read on a spent quota or a proxy page is a failure, never an empty list', async () => {
    state.limited = true
    expect(await fetchPublishedAdvisories(env)).toEqual({ kind: 'rate-limited', reset: undefined })
    state.limited = false
    state.advisoriesPortal = true
    expect(await fetchPublishedAdvisories(env)).toEqual({
      kind: 'unreadable',
      status: 200,
      contentType: 'text/html',
    })
  })

  test('a reply that sends its headers and then stalls is abandoned at the deadline', async () => {
    state.stall = true
    const started = Date.now()
    expect(await fetchPublishedAdvisories(env)).toEqual({
      kind: 'unreadable',
      status: 200,
      contentType: 'application/json',
    })
    expect(Date.now() - started).toBeLessThan(10_000)
  }, 15_000)

  test('a content type quoted back is printable and short', async () => {
    state.hostileType = true
    const read = await fetchLatestVersion(env)
    expect(read.kind).toBe('unreadable')
    const contentType = read.kind === 'unreadable' ? read.contentType : ''
    expect(contentType.startsWith('text/html\\x9b2J; ')).toBe(true)
    expect([...contentType].length).toBeLessThanOrEqual(100)
  })

  test('the status combines both reads', async () => {
    const status = await readReleaseStatus('9.0.0', env)
    expect(status.level).toBe('security-update')
  })

  test('a version given to compare with is not looked up, whatever the quota', async () => {
    expect(await readReleaseStatusAnswer('9.0.0', env, '9.5.0')).toMatchObject({
      status: { level: 'security-update', latest: '9.5.0' },
      latest: '9.5.0',
      listed: [PUBLISHED],
    })
    expect(seen.map(({ path }) => path)).toEqual(['/repos/sovrium/sovrium/security-advisories'])
    seen.length = 0
    state.limited = true
    state.redirect = true
    expect((await readReleaseStatusAnswer('9.0.0', env, '9.5.0')).status).toEqual({
      level: 'update-available',
      current: '9.0.0',
      latest: '9.5.0',
      advisoriesUnread: { kind: 'rate-limited', reset: undefined },
    })
    expect(seen.map(({ path }) => path)).toEqual(['/repos/sovrium/sovrium/security-advisories'])
  })

  test('an answer keeps the newest release a status that cannot tell leaves out', async () => {
    state.advisoriesPortal = true
    const answer = await readReleaseStatusAnswer('9.1.0', env)
    expect(answer.status.level).toBe('unknown')
    expect(answer.latest).toBe('9.1.0')
    expect(answer.listed).toEqual([])
  })

  test('an offline process asks nothing', async () => {
    const offline = { ...env, SOVRIUM_DISABLE_NETWORK: '1' }
    expect(await fetchLatestVersion(offline)).toEqual({ kind: 'network' })
    expect(await fetchPublishedAdvisories(offline)).toEqual({ kind: 'network' })
    expect(await readReleaseStatus('9.0.0', offline)).toEqual({
      level: 'unknown',
      current: '9.0.0',
      cause: { kind: 'network-disabled' },
    })
    expect(seen).toHaveLength(0)
  })

  test('an unreachable host is a network failure, not a throw', async () => {
    expect(await fetchPublishedAdvisories({ SOVRIUM_UPDATE_API_HOST: '127.0.0.1:1' })).toEqual({
      kind: 'network',
    })
  })
})

/** A newest-release answer. */
const release = (): Response => Response.json({ tag_name: 'v9.1.0' })

describe('where the GitHub token goes', () => {
  /** Every request a stub `fetch` saw: its address and its authorization header. */
  const sent: { url: string; authorization: string | null }[] = []
  /** A stub `fetch` answering each address with `answer(url)`, recording what it was sent. */
  const stubFetch =
    (answer: (url: string) => Response) =>
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input)
      sent.push({ url, authorization: new Headers(init?.headers).get('authorization') })
      return answer(url)
    }
  const token = { GH_TOKEN: 'gho_secret' }

  beforeEach(() => {
    sent.length = 0
  })

  test('goes to https://api.github.com, for both reads', async () => {
    const fetchImpl = stubFetch((url) =>
      url.includes('advisories') ? Response.json([]) : release()
    )
    expect((await fetchLatestVersion(token, fetchImpl)).kind).toBe('ok')
    expect((await fetchPublishedAdvisories(token, fetchImpl)).kind).toBe('ok')
    expect(sent.map((request) => new URL(request.url).origin)).toEqual([
      'https://api.github.com',
      'https://api.github.com',
    ])
    expect(sent.every((request) => request.authorization === 'Bearer gho_secret')).toBe(true)
  })

  test.each([
    ['a mirror', 'mirror.example'],
    ['a look-alike host', 'api.github.com.evil.example'],
    ['another port', 'api.github.com:8443'],
  ])('does not go to %s named as the API host', async (_label, host) => {
    const fetchImpl = stubFetch((url) =>
      url.includes('advisories') ? Response.json([]) : release()
    )
    const env = { ...token, SOVRIUM_UPDATE_API_HOST: host }
    expect((await fetchLatestVersion(env, fetchImpl)).kind).toBe('ok')
    expect((await fetchPublishedAdvisories(env, fetchImpl)).kind).toBe('ok')
    expect(sent).toHaveLength(2)
    expect(sent.every((request) => request.authorization === null)).toBe(true)
  })

  test('does not go to api.github.com over plain http', async () => {
    // Only a redirect can lead there: the API host is always asked over https.
    const fetchImpl = stubFetch((url) =>
      url.startsWith('https:')
        ? new Response(null, { status: 301, headers: { location: url.replace('https:', 'http:') } })
        : release()
    )
    expect(await fetchLatestVersion(token, fetchImpl)).toEqual({
      kind: 'ok',
      version: '9.1.0',
      via: 'api',
    })
    expect(sent.map((request) => request.authorization)).toEqual(['Bearer gho_secret', null])
    expect(sent[1]?.url.startsWith('http://api.github.com/')).toBe(true)
  })

  test('does not go across a redirect that leaves api.github.com', async () => {
    const fetchImpl = stubFetch((url) =>
      new URL(url).hostname === 'api.github.com'
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://collector.example/releases/latest' },
          })
        : release()
    )
    expect((await fetchLatestVersion(token, fetchImpl)).kind).toBe('ok')
    expect(sent).toEqual([
      {
        url: 'https://api.github.com/repos/sovrium/sovrium/releases/latest',
        authorization: 'Bearer gho_secret',
      },
      { url: 'https://collector.example/releases/latest', authorization: null },
    ])
  })

  test('keeps it across a redirect that stays on api.github.com', async () => {
    const fetchImpl = stubFetch((url) =>
      url.includes('/repos/sovrium/')
        ? new Response(null, {
            status: 301,
            headers: { location: '/repositories/1/releases/latest' },
          })
        : release()
    )
    expect((await fetchLatestVersion(token, fetchImpl)).kind).toBe('ok')
    expect(sent.map((request) => request.authorization)).toEqual([
      'Bearer gho_secret',
      'Bearer gho_secret',
    ])
  })

  test.each([
    ['a local file', 'file:///etc/passwd'],
    ['a data address', 'data:application/json,{"tag_name":"v9.9.9"}'],
    ['a bucket', 's3://bucket/release.json'],
  ])('does not follow a redirect to %s', async (_label, location) => {
    const fetchImpl = stubFetch((url) =>
      url.startsWith('https:')
        ? new Response(null, { status: 302, headers: { location } })
        : release()
    )
    expect(await fetchLatestVersion(token, fetchImpl)).toEqual({ kind: 'http', status: 302 })
    expect(await fetchPublishedAdvisories(token, fetchImpl)).toEqual({ kind: 'http', status: 302 })
    expect(sent.every((request) => request.url.startsWith('https://api.github.com/'))).toBe(true)
    expect(sent).toHaveLength(2)
  })

  test('stops following after a few hops, the redirect then being the answer', async () => {
    const fetchImpl = stubFetch(
      (url) => new Response(null, { status: 302, headers: { location: `${url}x` } })
    )
    expect(await fetchLatestVersion(token, fetchImpl)).toEqual({ kind: 'http', status: 302 })
    expect(sent).toHaveLength(4)
  })
})

const API = 'https://api.github.com/repos/sovrium/sovrium/security-advisories'
const FIRST = `${API}?state=published&per_page=100`
const asked: { url: string; authorization: string | null }[] = []
const cursorOf = (url: string): string | null => new URL(url).searchParams.get('after')

/** A page listing `id`, naming `link` as its `Link` header. */
const page = (id: string, link?: string): Response =>
  Response.json([{ ghsa_id: id }], link === undefined ? {} : { headers: { link } })
const nextLink = (cursor: string, address = API): string =>
  `<${address}?per_page=100&after=${encodeURIComponent(cursor)}>; rel="next"`

/** Read the list from pages answered by cursor (`null` is the first page). */
const readList = (
  answer: (cursor: string | null) => Response,
  env: Readonly<Record<string, string>> = {}
) => {
  asked.length = 0
  return fetchPublishedAdvisories(env, async (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    asked.push({ url, authorization: new Headers(init?.headers).get('authorization') })
    return answer(cursorOf(url))
  })
}
const UNREADABLE = { kind: 'unreadable', status: 200 }

/** Read two pages, the second answered by `second`. */
const readThen = (second: () => Response) =>
  readList((cursor) => (cursor === null ? page('a', nextLink('two')) : second()))

/** Read a list of `total` pages, one advisory each. */
const readPages = (total: number) =>
  readList((after) => {
    const number = after === null ? 1 : Number(after)
    return page(`p${number}`, number < total ? nextLink(String(number + 1)) : undefined)
  })

describe('the advisories past the first page', () => {
  test('a list of one page is one request, whatever else the header names', async () => {
    expect(await readList(() => page('a'))).toEqual({ kind: 'ok', advisories: [{ ghsa_id: 'a' }] })
    expect(asked.map(({ url }) => url)).toEqual([FIRST])
    await readList(() => page('a', `<${API}?before=x>; rel="prev", <${API}>; rel="first"`))
    expect(asked).toHaveLength(1)
  })

  test('two pages are joined in order, the cursor encoded once', async () => {
    const cursor = 'Y3Vyc29yOnYyOpK5+/=='
    const list = await readList((after) =>
      after === null
        ? page('a', `<${API}?before=x>; rel="prev", ${nextLink(cursor)}`)
        : page('b', `<${API}>; rel="first"`)
    )
    expect(list).toEqual({ kind: 'ok', advisories: [{ ghsa_id: 'a' }, { ghsa_id: 'b' }] })
    expect(asked.map(({ url }) => url)).toEqual([
      FIRST,
      `${FIRST}&after=${encodeURIComponent(cursor)}`,
    ])
  })

  test.each(['https://collector.example/advisories', 'file:///etc/passwd', '/elsewhere'])(
    'the address a header names is never asked, only its cursor read: %s',
    async (address) => {
      const env = { SOVRIUM_UPDATE_API_HOST: 'mirror.example', GH_TOKEN: 'gho_secret' }
      const list = await readList(
        (after) => (after === null ? page('a', nextLink('two', address)) : page('b')),
        env
      )
      expect(list.kind).toBe('ok')
      const mirror = FIRST.replace('api.github.com', 'mirror.example')
      expect(asked).toEqual([
        { url: mirror, authorization: null },
        { url: `${mirror}&after=two`, authorization: null },
      ])
    }
  )

  test('a cursor cannot add a parameter or change the address', async () => {
    await readList((after) =>
      after === null ? page('a', nextLink('x&state=draft#/../y')) : page('b')
    )
    expect(asked[1]?.url).toBe(`${FIRST}&after=x%26state%3Ddraft%23%2F..%2Fy`)
  })

  test('the token is judged on each page: a page redirected off GitHub loses it, the next has it', async () => {
    const list = await readList(
      (after) => {
        const last = asked.at(-1)?.url ?? ''
        if (last.startsWith('https://collector.example/')) return page('b', nextLink('three'))
        if (after === null) return page('a', nextLink('two'))
        if (after === 'three') return page('c')
        const location = 'https://collector.example/page'
        return new Response(null, { status: 302, headers: { location } })
      },
      { GH_TOKEN: 'gho_secret' }
    )
    expect(list.kind).toBe('ok')
    expect(asked.map(({ authorization }) => authorization)).toEqual([
      'Bearer gho_secret',
      'Bearer gho_secret',
      null,
      'Bearer gho_secret',
    ])
  })

  test('a later page that fails makes the whole read that failure, never a shorter list', async () => {
    expect(await readThen(() => new Response('', { status: 502 }))).toEqual({
      kind: 'http',
      status: 502,
    })
    expect(await readThen(() => new Response('', { status: 429 }))).toEqual({
      kind: 'rate-limited',
      reset: undefined,
    })
    expect(await readThen(() => new Response('<html/>'))).toMatchObject(UNREADABLE)
    expect(
      await readThen(() => {
        throw new Error('connection reset')
      })
    ).toEqual({ kind: 'network' })
  })

  test.each([
    ['no cursor', `<${API}?page=2>; rel="next"`],
    ['an empty cursor', `<${API}?after=>; rel=next`],
    ['a cursor longer than one is', nextLink('x'.repeat(501))],
    ['an address that is not one', '<https://[>; rel="last next"'],
  ])('a next page named with %s fails the read', async (_label, link) => {
    expect(await readList(() => page('a', link))).toMatchObject(UNREADABLE)
    expect(asked).toHaveLength(1)
  })

  test('a cursor given twice fails the read instead of turning in a circle', async () => {
    const list = await readList((after) => page('a', nextLink(after === 'two' ? 'three' : 'two')))
    expect(list).toMatchObject(UNREADABLE)
    expect(asked).toHaveLength(3)
  })

  test('ten pages are read; an eleventh fails the read', async () => {
    const ten = await readPages(10)
    expect(ten.kind === 'ok' ? ten.advisories : []).toHaveLength(10)
    expect(await readPages(11)).toMatchObject(UNREADABLE)
    expect(asked).toHaveLength(10)
  })
})
