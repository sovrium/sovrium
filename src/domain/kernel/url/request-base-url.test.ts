/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { beforeEach, describe, expect, test } from 'bun:test'
import {
  addressedHostOf,
  confineHost,
  isAddressedOrigin,
  resolveRequestBaseUrl as resolveWith,
} from './request-base-url'
import type { RequestOriginSettings } from './request-base-url'

/**
 * The origin every surface that ADVERTISES this instance's address prints.
 *
 * The resolver's own docblock says the structural context type exists precisely
 * so it can be tested "from a literal — no Hono import, no cast". This is that
 * literal.
 *
 * What is worth asserting is the PRECEDENCE, because every branch produces a
 * plausible-looking URL and only the order distinguishes a correct answer from
 * an unreachable one. The proxy branch is the load-bearing case: without it, an
 * operator running behind a reverse proxy without `BASE_URL` advertises the
 * INTERNAL address, which is a URL no outside caller can reach and which no type
 * error and no smoke test would catch.
 */

/** A request context built from literals — the shape the resolver reads. */
const ctx = (url: string, headers: Readonly<Record<string, string>> = {}) => ({
  req: {
    url,
    header: (name: string): string | undefined =>
      Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1],
  },
})

/** The operator's declarations, as each test sets them; reset before each one. */
const UNDECLARED: RequestOriginSettings = { trustedProxyHops: 0, baseUrl: undefined }
let settings: RequestOriginSettings = UNDECLARED

const declare = (next: Partial<RequestOriginSettings>): void => {
  settings = { ...settings, ...next }
}

const resolveRequestBaseUrl = (c: Parameters<typeof resolveWith>[0]): string =>
  resolveWith(c, settings)

describe('resolveRequestBaseUrl', () => {
  beforeEach(() => {
    settings = UNDECLARED
  })

  describe('1. BASE_URL wins', () => {
    test('it beats a Host header, because behind a proxy the request is the INTERNAL one', () => {
      declare({ baseUrl: 'https://app.example.com' })
      const resolved = resolveRequestBaseUrl(
        ctx('http://10.0.0.7:3000/sitemap.xml', { Host: 'internal.local:3000' })
      )
      expect(resolved).toBe('https://app.example.com')
    })

    test('a trailing slash is trimmed, so a caller may append `${path}` safely', () => {
      declare({ baseUrl: 'https://app.example.com/' })
      expect(resolveRequestBaseUrl(ctx('http://localhost:3000/'))).toBe('https://app.example.com')
    })

    test('an EMPTY BASE_URL is not a declaration, and falls through', () => {
      // `''` is falsy, so it must behave as unset rather than as an origin of
      // `''` — which would render `/sitemap.xml` as a bare path.
      declare({ baseUrl: '' })
      expect(resolveRequestBaseUrl(ctx('http://localhost:3000/x', { Host: 'example.com' }))).toBe(
        'http://example.com'
      )
    })
  })

  describe('2. the request headers, when BASE_URL is undeclared', () => {
    test('behind a declared proxy, X-Forwarded-Host is PREFERRED over Host — the proxy knows the public name', () => {
      declare({ trustedProxyHops: 1 })
      const resolved = resolveRequestBaseUrl(
        ctx('http://10.0.0.7:3000/robots.txt', {
          Host: 'internal.local:3000',
          'X-Forwarded-Host': 'app.example.com',
          'X-Forwarded-Proto': 'https',
        })
      )
      expect(resolved).toBe('https://app.example.com')
    })

    test('Host alone is used when the proxy sets no forwarded host', () => {
      expect(
        resolveRequestBaseUrl(ctx('http://10.0.0.7:3000/x', { Host: 'app.example.com' }))
      ).toBe('http://app.example.com')
    })

    test('the scheme defaults to http when X-Forwarded-Proto is absent', () => {
      // Deliberately NOT inherited from the request URL: the request the server
      // sees is the proxy hop, whose scheme says nothing about the public one.
      expect(
        resolveRequestBaseUrl(ctx('https://10.0.0.7:3000/x', { Host: 'app.example.com' }))
      ).toBe('http://app.example.com')
    })

    test('a host carrying a port keeps it', () => {
      expect(
        resolveRequestBaseUrl(ctx('http://127.0.0.1:3000/x', { Host: 'localhost:3000' }))
      ).toBe('http://localhost:3000')
    })
  })

  describe('3. the request URL origin, as the last resort', () => {
    test('no BASE_URL and no Host header falls back to the URL origin', () => {
      expect(resolveRequestBaseUrl(ctx('http://localhost:3000/sitemap.xml'))).toBe(
        'http://localhost:3000'
      )
    })

    test('the origin drops the path, the query and the default port', () => {
      expect(resolveRequestBaseUrl(ctx('https://example.com:443/a/b?c=d#e'))).toBe(
        'https://example.com'
      )
    })
  })

  describe('forwarding headers are believed only behind a declared proxy', () => {
    const forged = {
      Host: 'app.acme.test',
      'X-Forwarded-Host': 'phish.example',
      'X-Forwarded-Proto': 'https',
    }

    test('with TRUSTED_PROXY_HOPS unset, a forged forwarded host and scheme are ignored', () => {
      expect(resolveRequestBaseUrl(ctx('http://10.0.0.7:3000/', forged))).toBe(
        'http://app.acme.test'
      )
    })

    test('TRUSTED_PROXY_HOPS=0 is no proxy', () => {
      declare({ trustedProxyHops: 0 })
      expect(resolveRequestBaseUrl(ctx('http://10.0.0.7:3000/', forged))).toBe(
        'http://app.acme.test'
      )
    })

    test('a hop count the caller could not decode (passed as 0) believes nothing', () => {
      declare({ trustedProxyHops: 0 })
      expect(resolveRequestBaseUrl(ctx('http://10.0.0.7:3000/', forged))).toBe(
        'http://app.acme.test'
      )
    })

    test('a forwarded scheme other than http or https is ignored, even behind a proxy', () => {
      declare({ trustedProxyHops: 1 })
      expect(
        resolveRequestBaseUrl(
          ctx('http://10.0.0.7:3000/', {
            Host: 'status.acme.example',
            'X-Forwarded-Proto': '<img src=x onerror=alert(1)>',
          })
        )
      ).toBe('http://status.acme.example')
    })

    test('a comma-joined forwarded scheme uses the entry the declared hops point at', () => {
      declare({ trustedProxyHops: 2 })
      expect(
        resolveRequestBaseUrl(
          ctx('http://10.0.0.7:3000/', { Host: 'a.example', 'X-Forwarded-Proto': 'HTTPS, http' })
        )
      ).toBe('https://a.example')
    })
  })

  describe('a forwarded list is read by the declared hops, counted from the right', () => {
    const listed = {
      Host: 'internal.local:3000',
      'X-Forwarded-Host': 'mirror.acme.example, status.acme.example',
      'X-Forwarded-Proto': 'http, https',
    }

    test('one hop reads the entry nearest the server', () => {
      declare({ trustedProxyHops: 1 })
      expect(resolveRequestBaseUrl(ctx('http://10.0.0.7:3000/', listed))).toBe(
        'https://status.acme.example'
      )
    })

    test('two hops read the entry the outer proxy wrote', () => {
      declare({ trustedProxyHops: 2 })
      expect(
        resolveRequestBaseUrl(
          ctx('http://10.0.0.7:3000/', {
            Host: 'internal.local:3000',
            'X-Forwarded-Host': 'status.acme.example, edge.internal',
            'X-Forwarded-Proto': 'https, http',
          })
        )
      ).toBe('https://status.acme.example')
    })

    test.each([2, 3, 10])(
      'a single entry is believed at any hop count (%p): the nearest proxy set it',
      (trustedProxyHops) => {
        declare({ trustedProxyHops })
        expect(
          resolveRequestBaseUrl(
            ctx('http://10.0.0.7:3000/', {
              Host: 'internal.local:3000',
              'X-Forwarded-Host': 'status.acme.example',
              'X-Forwarded-Proto': 'https',
            })
          )
        ).toBe('https://status.acme.example')
      }
    )

    test('a list of two entries or more, shorter than the hops, believes no forwarded host or scheme', () => {
      declare({ trustedProxyHops: 3 })
      expect(
        resolveRequestBaseUrl(
          ctx('http://10.0.0.7:3000/', {
            Host: 'internal.local:3000',
            'X-Forwarded-Host': 'mirror.acme.example, status.acme.example',
            'X-Forwarded-Proto': 'https, https',
          })
        )
      ).toBe('http://internal.local:3000')
    })

    test('a single forwarded entry still believes nothing when it is not a host or a scheme', () => {
      declare({ trustedProxyHops: 2 })
      expect(
        resolveRequestBaseUrl(
          ctx('http://10.0.0.7:3000/', {
            Host: 'internal.local:3000',
            'X-Forwarded-Host': 'bad/host',
            'X-Forwarded-Proto': 'gopher',
          })
        )
      ).toBe('http://internal.local:3000')
    })

    test('blank entries are dropped and do not shift the count', () => {
      declare({ trustedProxyHops: 1 })
      expect(
        resolveRequestBaseUrl(
          ctx('http://10.0.0.7:3000/', {
            Host: 'internal.local:3000',
            'X-Forwarded-Host': 'mirror.acme.example, status.acme.example, ',
            'X-Forwarded-Proto': 'https,,',
          })
        )
      ).toBe('https://status.acme.example')
    })

    test('an entry that is not a host believes nothing, never the entry beside it', () => {
      declare({ trustedProxyHops: 1 })
      expect(
        resolveRequestBaseUrl(
          ctx('http://10.0.0.7:3000/', {
            Host: 'internal.local:3000',
            'X-Forwarded-Host': 'status.acme.example, bad/host',
          })
        )
      ).toBe('http://internal.local:3000')
    })
  })

  describe('4. a Host that is not a host is never printed', () => {
    // The server hands a handler whatever `Host` the client typed:
    // `evil.example/<img …>` arrives verbatim, with a RELATIVE `req.url`.
    const hostile = [
      'evil.example/<img src=x onerror=alert(1)>',
      'a@evil.example',
      'evil.example x',
      'https://evil.example',
      'app.example:80"><b',
      'evil.example#frag',
      'evil.example/path',
      '',
    ]

    test.each(hostile)('Host %p is ignored, not concatenated into the origin', (host) => {
      expect(resolveRequestBaseUrl(ctx('http://localhost:3000/x', { Host: host }))).toBe(
        'http://localhost:3000'
      )
    })

    test('with no parseable request URL either, the origin is a fixed local one', () => {
      expect(resolveRequestBaseUrl(ctx('/x', { Host: 'evil.example/<b>' }))).toBe(
        'http://localhost'
      )
    })

    test('a hostile forwarded host is ignored even behind a declared proxy', () => {
      declare({ trustedProxyHops: 1 })
      expect(
        resolveRequestBaseUrl(
          ctx('http://10.0.0.7:3000/', {
            Host: 'app.example.com',
            'X-Forwarded-Host': 'evil.example/"><script>',
          })
        )
      ).toBe('http://app.example.com')
    })

    test.each([
      ['app.example.com', 'app.example.com'],
      ['localhost:3000', 'localhost:3000'],
      ['my_service:8080', 'my_service:8080'],
      ['10.0.0.7:3000', '10.0.0.7:3000'],
      ['[::1]:8080', '[::1]:8080'],
      ['app.example.com.', 'app.example.com.'],
      ['localhost:1', 'localhost:1'],
      ['localhost:65535', 'localhost:65535'],
      ['[::1]:65535', '[::1]:65535'],
    ])('a real host %p is kept as %p', (value, expected) => {
      expect(confineHost(value)).toBe(expected)
    })

    test('a list of hosts is not one host', () => {
      expect(confineHost('public.example, internal.local')).toBeUndefined()
    })

    test.each(['x:99999', 'x:65536', 'x:0', 'x:', 'x:abc', 'x:-1', '[::1]:99999', '[::1]:0'])(
      'a host whose port is absent, out of range or not a number, %p, is ignored',
      (value) => {
        expect(confineHost(value)).toBeUndefined()
      }
    )

    test.each([
      '1.2.3.999',
      '1.2.3.4.5',
      '999999999999',
      'a.0x10',
      '[1:2:3:4:5:6:7:8:9]',
      '[:::]',
      '[1.2.3.4]',
    ])('a host shaped like one that no URL parser reads, %p, is ignored', (value) => {
      expect(confineHost(value)).toBeUndefined()
    })
  })

  test('header lookup is case-insensitive, as HTTP requires', () => {
    declare({ trustedProxyHops: 1 })
    expect(
      resolveRequestBaseUrl(
        ctx('http://10.0.0.7:3000/x', { 'x-forwarded-host': 'app.example.com' })
      )
    ).toBe('http://app.example.com')
  })
})

/** A header reader over literal values, as a request's headers answer. */
const headers =
  (values: Record<string, string>) =>
  (name: string): string | undefined =>
    values[name.toLowerCase()]

const hops = (trustedProxyHops: number, baseUrl?: string): RequestOriginSettings => ({
  trustedProxyHops,
  baseUrl,
})

const SECURE = false
const RELAXED = true

describe('isAddressedOrigin', () => {
  test('compares the Origin with Host when no proxy is declared', () => {
    const header = headers({ host: '127.0.0.1:4000', 'x-forwarded-host': 'app.example.com' })
    expect(addressedHostOf(header, 0)).toBe('127.0.0.1:4000')
    expect(isAddressedOrigin('https://127.0.0.1:4000', header, hops(0), SECURE)).toBe(true)
    expect(isAddressedOrigin('https://app.example.com', header, hops(0), SECURE)).toBe(false)
  })

  test("compares the Origin with the declared proxy's forwarded host and scheme", () => {
    const header = headers({
      host: '127.0.0.1:4000',
      'x-forwarded-host': 'App.Example.com',
      'x-forwarded-proto': 'https',
    })
    expect(isAddressedOrigin('https://app.example.com', header, hops(1), SECURE)).toBe(true)
    expect(isAddressedOrigin('https://evil.example.net', header, hops(1), SECURE)).toBe(false)
  })

  test('an Origin differing only in scheme is another origin', () => {
    const header = headers({ host: 'shop.example', 'x-forwarded-host': 'shop.example' })
    const proxied = headers({
      host: '127.0.0.1:4000',
      'x-forwarded-host': 'shop.example',
      'x-forwarded-proto': 'https',
    })
    expect(isAddressedOrigin('http://shop.example', proxied, hops(1), SECURE)).toBe(false)
    expect(isAddressedOrigin('http://shop.example', header, hops(0), SECURE)).toBe(false)
    expect(isAddressedOrigin('https://shop.example', header, hops(0), SECURE)).toBe(true)
  })

  test("the declared BASE_URL's scheme wins over a forwarded one", () => {
    const header = headers({
      host: '127.0.0.1:4000',
      'x-forwarded-host': 'app.example.com',
      'x-forwarded-proto': 'http',
    })
    const settings = hops(1, 'https://app.example.com')
    expect(isAddressedOrigin('http://app.example.com', header, settings, SECURE)).toBe(false)
    expect(isAddressedOrigin('https://app.example.com', header, settings, SECURE)).toBe(true)
  })

  test('a default port is the same origin as none', () => {
    const header = headers({ host: 'shop.example:443' })
    expect(isAddressedOrigin('https://shop.example', header, hops(0), SECURE)).toBe(true)
  })

  test('refuses an origin that is not http(s) or not a URL', () => {
    const header = headers({ host: 'app.example.com' })
    expect(isAddressedOrigin('ftp://app.example.com', header, hops(0), SECURE)).toBe(false)
    expect(isAddressedOrigin('null', header, hops(0), SECURE)).toBe(false)
  })
})

describe('isAddressedOrigin on a relaxed posture', () => {
  test('accepts the addressed host over http or https, whatever BASE_URL or a forwarded scheme says', () => {
    const proxied = headers({
      host: '127.0.0.1:4000',
      'x-forwarded-host': 'shop.example',
      'x-forwarded-proto': 'https',
    })
    for (const settings of [
      hops(1),
      hops(1, 'https://shop.example'),
      hops(1, 'http://shop.example'),
    ]) {
      expect(isAddressedOrigin('http://shop.example', proxied, settings, RELAXED)).toBe(true)
      expect(isAddressedOrigin('https://shop.example', proxied, settings, RELAXED)).toBe(true)
    }
    const direct = headers({ host: 'localhost:4000' })
    expect(isAddressedOrigin('http://localhost:4000', direct, hops(0), RELAXED)).toBe(true)
    expect(isAddressedOrigin('https://localhost:4000', direct, hops(0), RELAXED)).toBe(true)
  })

  test('still compares the host and the port, and refuses what is not http(s)', () => {
    const header = headers({ host: 'shop.example' })
    expect(isAddressedOrigin('https://other.example', header, hops(0), RELAXED)).toBe(false)
    expect(isAddressedOrigin('https://shop.example:8443', header, hops(0), RELAXED)).toBe(false)
    expect(isAddressedOrigin('ws://shop.example', header, hops(0), RELAXED)).toBe(false)
    expect(isAddressedOrigin('null', header, hops(0), RELAXED)).toBe(false)
  })

  test('a default port is the same origin as none, for either scheme', () => {
    expect(
      isAddressedOrigin(
        'https://shop.example',
        headers({ host: 'shop.example:443' }),
        hops(0),
        RELAXED
      )
    ).toBe(true)
    expect(
      isAddressedOrigin(
        'http://shop.example',
        headers({ host: 'shop.example:80' }),
        hops(0),
        RELAXED
      )
    ).toBe(true)
  })
})
