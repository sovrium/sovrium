/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the `--url` scan proxy. The forwarding tests run a real
 * loopback upstream on port 0: the proxy's whole contract is what reaches the
 * wire, and a mocked `fetch` would test the mock.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  copyHeadersWithout,
  forwardRequest,
  isDevRoute,
  mergeCookieHeader,
  proxiedScanUrl,
  rewriteLocation,
} from './design-review-proxy'
import type { Server } from 'bun'

describe('pure helpers', () => {
  test('isDevRoute matches the dev namespace only', () => {
    expect(isDevRoute('/__sovrium_dev/reload')).toBe(true)
    expect(isDevRoute('/__sovrium_dev/anything')).toBe(true)
    expect(isDevRoute('/__sovrium_devx')).toBe(false)
    expect(isDevRoute('/assets/dev-reload.js')).toBe(false)
  })

  test('proxiedScanUrl keeps path, query, hash and credentials on the proxy origin', () => {
    expect(proxiedScanUrl('http://localhost:5002/a/b?x=1,2#h', 'http://127.0.0.1:6000')).toBe(
      'http://127.0.0.1:6000/a/b?x=1,2#h'
    )
    expect(proxiedScanUrl('https://u:p@example.test/p', 'http://127.0.0.1:6000')).toBe(
      'http://u:p@127.0.0.1:6000/p'
    )
  })

  test('mergeCookieHeader appends the injected cookies', () => {
    expect(mergeCookieHeader(null, 'a=1')).toBe('a=1')
    expect(mergeCookieHeader('b=2', 'a=1')).toBe('b=2; a=1')
    expect(mergeCookieHeader('b=2', undefined)).toBe('b=2')
    expect(mergeCookieHeader(null, undefined)).toBe('')
  })

  test('rewriteLocation moves upstream redirects onto the proxy only', () => {
    const up = 'http://localhost:5002'
    const px = 'http://127.0.0.1:6000'
    expect(rewriteLocation(`${up}/login?next=/`, up, px)).toBe(`${px}/login?next=/`)
    expect(rewriteLocation('/login', up, px)).toBe('/login')
    expect(rewriteLocation('https://elsewhere.test/', up, px)).toBe('https://elsewhere.test/')
  })
})

describe('forwardRequest', () => {
  let upstream: Server<undefined>
  let origin: string
  // Header values, captured inside the handler: a Request object's headers are
  // not readable after its handler has returned.
  const seen: (string | null)[] = []

  beforeAll(() => {
    upstream = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        seen.push(request.headers.get('cookie'))
        const url = new URL(request.url)
        if (url.pathname === '/redirect') {
          return new Response(null, { status: 302, headers: { location: `${origin}/login` } })
        }
        return new Response(`${request.method} ${url.pathname}${url.search}`, {
          headers: { 'x-upstream': 'yes' },
        })
      },
    })
    origin = `http://127.0.0.1:${upstream.port}`
  })

  afterAll(() => upstream.stop(true))

  test('answers the dev live-reload stream with 204 without touching upstream', async () => {
    const before = seen.length
    const response = await forwardRequest(
      new Request('http://127.0.0.1:6000/__sovrium_dev/reload'),
      {
        upstreamOrigin: origin,
      }
    )
    expect(response.status).toBe(204)
    expect(seen.length).toBe(before)
  })

  test('forwards everything else with path, query and injected cookie', async () => {
    const response = await forwardRequest(
      new Request('http://127.0.0.1:6000/en/tasks?view=board', { headers: { cookie: 'b=2' } }),
      { upstreamOrigin: origin, cookie: 'session=abc' }
    )
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('GET /en/tasks?view=board')
    expect(response.headers.get('x-upstream')).toBe('yes')
    expect(seen.at(-1)).toBe('b=2; session=abc')
  })

  test('keeps a redirect inside the proxy', async () => {
    const response = await forwardRequest(new Request('http://127.0.0.1:6000/redirect'), {
      upstreamOrigin: origin,
    })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('http://127.0.0.1:6000/login')
  })

  test('an unreachable upstream is a 502, never a throw', async () => {
    const response = await forwardRequest(new Request('http://127.0.0.1:6000/'), {
      upstreamOrigin: 'http://127.0.0.1:9',
    })
    expect(response.status).toBe(502)
  })
})

describe('copyHeadersWithout', () => {
  test('drops the named headers, case-insensitively, and keeps every set-cookie', () => {
    const source = new Headers([
      ['Content-Encoding', 'gzip'],
      ['set-cookie', 'a=1'],
      ['set-cookie', 'b=2'],
      ['x-keep', 'yes'],
    ])
    const copy = copyHeadersWithout(source, ['content-encoding'])
    expect(copy.get('content-encoding')).toBeNull()
    expect(copy.get('x-keep')).toBe('yes')
    expect(copy.getSetCookie()).toEqual(['a=1', 'b=2'])
  })
})
